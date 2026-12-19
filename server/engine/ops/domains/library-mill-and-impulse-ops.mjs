// Comprehensive Rules domain effect operations: library-draw-mill.

import { getCardRuleDefinition } from '../../../card-rules.mjs'
import { findBattlefieldCard } from '../../../rules-characteristics.mjs'
import { getManaPayment, spendManaPayment } from '../../../rules-mana.mjs'
import { putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import { changeLifeTotalForRules } from '../../../rules-state.mjs'
import { putCardIntoGraveyard } from '../../../rules-state/graveyard-moves.mjs'
import { millForRules } from '../../../rules-state/rules-mill.mjs'
import { moveCardToExile } from '../../../table/card-movement.mjs'
import { hasNonbasicLandType } from '../../domains/choices-and-players.mjs'
import { canPayLifeWithReplacement, payLifeWithReplacement } from '../../domains/combat-runtime.mjs'
import { getDrawnInHandCardIdsThisTurn } from '../../domains/trigger-and-counter-statics.mjs'
import { evaluateQuantity, QUANTITY } from '../../quantities.mjs'
import { randomInt } from '../../random.mjs'
import { BINDING_NAME, PLAYER_REF, resolvePlayer } from '../../refs.mjs'
import { runResumableDrawBatch } from '../../resumable-events.mjs'
import { integer, optional, string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import {
  CARD_TYPES,
  extractCardTypes,
  isCreatureTypeLine,
  pickCardId,
  seatTotalMana,
  sharesCardType,
  typeHead,
} from './op-context-helpers.mjs'
import {
  discardOne,
  findExileCard,
  putCardInExile,
  putCardInHand,
  putCardsOnLibraryBottomRandom,
  syncCounts,
} from './op-zone-helpers.mjs'
import { randomUUID } from 'node:crypto'

function askNextSylvanPayOrTop(ctx, seat, cardIds, index) {
  while (index < cardIds.length) {
    const cid = cardIds[index]
    const card = (seat.handCards ?? []).find((c) => c.id === cid)
    if (!card) { index += 1; continue }
    const seatLife = seat.lifeTotal ?? seat.life ?? 0
    if (seatLife < 4) {
      const hIdx = seat.handCards.indexOf(card)
      seat.handCards.splice(hIdx, 1)
      seat.handCount = seat.handCards.length
      seat.mainDeck ??= []
      seat.mainDeck.push(card)
      seat.libraryCount = seat.mainDeck.length
      ctx.events.push({ type: 'card-moved', seatId: seat.id, cardId: card.id, cardName: card.name, from: 'hand', to: 'libraryTop' })
      index += 1
      continue
    }
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: seat.id,
        prompt: `Sylvan Library: Pay 4 life to keep ${card.name}, or put it on top of your library?`,
        options: [
          { value: 'pay4', label: `Pay 4 life (keep ${card.name})` },
          { value: 'top', label: `Put ${card.name} on top of library` },
        ],
      },
      state: { phase: 'payOrTop', cardIds, index },
    }
  }
  return undefined
}

// ---------------------------------------------------------------------------
// 50. Tazri, Stalwart Survivor (#80): mill 5, put creature cards with non-mana activated abilities into hand
// ---------------------------------------------------------------------------
export function hasNonManaActivatedAbilityCard(card) {
  if (!card) return false
  const def = getCardRuleDefinition(card)
  const abilities = [
    ...(def?.activatedAbilities ?? []),
    ...(def?.face?.abilities ?? []).filter((a) => a?.kind === 'activated'),
    ...(def?.abilities ?? []).filter((a) => a?.kind === 'activated'),
  ]
  for (const ab of abilities) {
    if (ab?.isManaAbility === true || ab?.manaAbility === true) continue
    const hasTargets = Array.isArray(ab?.targets) && ab.targets.length > 0
    const instructions = ab?.instructions ?? ab?.effect ?? []
    const isPureMana = !hasTargets && instructions.length > 0 && instructions.every((inst) => {
      if (inst?.type === 'addMana') return true
      if (inst?.type === 'effectProgram' && Array.isArray(inst.program) && inst.program.length > 0) {
        return inst.program.every((s) => s?.op === 'addMana')
      }
      return false
    })
    if (!isPureMana) return true
  }
  const oracle = String(card.oracle_text ?? '')
  for (const line of oracle.split('\n')) {
    const colon = line.indexOf(':')
    if (colon <= 0) continue
    const before = line.slice(0, colon)
    const after = line.slice(colon + 1)
    if (/^(?:When|Whenever|At)\b/i.test(before.trim())) continue
    if (/\btarget\b/i.test(after) || !/\bAdd\b/i.test(after)) return true
  }
  return false
}

function shuffleInPlace_2(arr) {
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1)
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
}

// ============================================================================
// #87 Sylvan Library: At the beginning of your draw step, you may draw two
//     additional cards. If you do, choose two cards in your hand drawn this
//     turn. For each of those cards, pay 4 life or put the card on top of your
//     library.
// ============================================================================
const p65aSylvanLibraryDrawStep = defineOp({
  op: 'p65aSylvanLibraryDrawStep',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat) return undefined

    if (!resume?.state) {
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: seat.id,
          prompt: 'Sylvan Library: Draw two additional cards?',
          options: [
            { value: 'yes', label: 'Draw two additional cards' },
            { value: 'no', label: 'Decline' },
          ],
        },
        state: { phase: 'mayDraw' },
      }
    }

    const state = resume.state
    if (state.phase === 'mayDraw' || state.phase === 'drawing') {
      let drawRes
      if (state.phase === 'mayDraw') {
        const choice = resume.answer?.value ?? resume.answer?.selectedValues?.[0]
        if (choice !== 'yes') return undefined
        drawRes = runResumableDrawBatch(ctx, [{ seatId: seat.id, amount: 2 }], {}, { outerState: { phase: 'drawing' } })
      } else {
        drawRes = runResumableDrawBatch(ctx, [], resume, { outerState: { phase: 'drawing' } })
      }
      if (drawRes.decision) return drawRes
      // Record drawn cards from ctx.events as well as turn bucket so immediate draws are visible.
      const drawnIds = new Set(getDrawnInHandCardIdsThisTurn(ctx.turnState, seat.id))
      for (const ev of ctx.events) {
        if (ev?.type === 'card-drawn' && ev.seatId === seat.id && typeof ev.cardId === 'string') {
          drawnIds.add(ev.cardId)
        }
      }
      for (const id of drawRes.drawnCardIds ?? []) drawnIds.add(id)
      const inHandDrawn = (seat.handCards ?? []).filter((c) => drawnIds.has(c.id))
      if (inHandDrawn.length === 0) return undefined
      const pickCount = Math.min(2, inHandDrawn.length)
      if (inHandDrawn.length <= pickCount) {
        return askNextSylvanPayOrTop(ctx, seat, inHandDrawn.map((c) => c.id), 0)
      }
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: seat.id,
          prompt: `Sylvan Library: Choose ${pickCount} cards in your hand drawn this turn.`,
          min: pickCount,
          max: pickCount,
          options: inHandDrawn.map((c) => ({ id: c.id, name: c.name, seatId: seat.id })),
        },
        state: { phase: 'chooseCards' },
      }
    }

    if (state.phase === 'chooseCards') {
      const picked = Array.isArray(resume.answer?.cardIds)
        ? resume.answer.cardIds
        : Array.isArray(resume.answer?.selectedCardIds)
          ? resume.answer.selectedCardIds
        : (typeof resume.answer?.value === 'string' ? [resume.answer.value] : [])
      if (picked.length === 0) return undefined
      return askNextSylvanPayOrTop(ctx, seat, picked.slice(0, 2), 0)
    }

    if (state.phase === 'payOrTop') {
      const { cardIds, index } = state
      const cardId = cardIds[index]
      const choice = resume.answer?.value ?? resume.answer?.selectedValues?.[0]
      const seatLife = seat.lifeTotal ?? seat.life ?? 0
      if (choice === 'pay4' && seatLife >= 4) {
        changeLifeTotalForRules(ctx.seats, ctx.turnState, seat.id, -4, ctx.events, { reason: 'lifeCost' })
        ctx.events.push({ type: 'life-paid', seatId: seat.id, amount: 4 })
      } else {
        const hIdx = (seat.handCards ?? []).findIndex((c) => c.id === cardId)
        if (hIdx >= 0) {
          const [card] = seat.handCards.splice(hIdx, 1)
          seat.handCount = seat.handCards.length
          seat.mainDeck ??= []
          seat.mainDeck.push(card)
          seat.libraryCount = seat.mainDeck.length
          ctx.events.push({ type: 'card-moved', seatId: seat.id, cardId: card.id, cardName: card.name, from: 'hand', to: 'libraryTop' })
        }
      }
      return askNextSylvanPayOrTop(ctx, seat, cardIds, index + 1)
    }

    return undefined
  },
})

// ---------------------------------------------------------------------------
// 23. Possibility Technician (#40): exile top card of library; playable while you control a Kavu
// ---------------------------------------------------------------------------
const p65bExileTopPlayIfSubtype = defineOp({
  op: 'p65bExileTopPlayIfSubtype',
  fields: {
    subtype: string({ maxLength: 40 }),
  },
  execute(ctx, step) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat || !(seat.mainDeck?.length > 0)) return undefined
    const top = seat.mainDeck.pop()
    seat.deckCount = seat.mainDeck.length
    top.p65bPlayIfControlsSubtype = { seatId: seat.id, subtype: step.subtype }
    putCardInExile(seat, top)
    ctx.events.push({ type: 'card-exiled', seatId: seat.id, cardId: top.id, from: 'library', sourceCardId: ctx.stackObject.sourceCardId })
    return undefined
  },
  describe: (step) => `exile top card of library; playable as long as you control a ${step.subtype}`,
})

// ---------------------------------------------------------------------------
// 21. Gix, Yawgmoth Praetor (#86): exile top X of target opponent's library,
//     let controller play lands (if land drop & own turn) and bind remaining for free cast
// ---------------------------------------------------------------------------
const p65bGixExileAndPlay = defineOp({
  op: 'p65bGixExileAndPlay',
  decides: true,
  fields: {
    player: PLAYER_REF,
    amount: QUANTITY,
    bindSpells: BINDING_NAME,
  },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const opp = resolvePlayer(ctx, step.player)
    if (!controller || !opp) return undefined
    let state
    if (!resume.state) {
      const x = Math.max(0, evaluateQuantity(ctx, step.amount))
      const deck = opp.mainDeck ?? []
      const exiledIds = []
      for (let i = 0; i < x && deck.length > 0; i += 1) {
        const card = deck.pop()
        putCardInExile(opp, card)
        exiledIds.push(card.id)
      }
      opp.deckCount = deck.length
      state = { oppSeatId: opp.id, exiledIds }
    } else {
      state = structuredClone(resume.state)
      const chosenLandId = pickCardId(resume.answer)
      if (chosenLandId) {
        const oppSeat = ctx.seats.find((s) => s.id === state.oppSeatId)
        const idx = (oppSeat?.exileCards ?? []).findIndex((c) => c.id === chosenLandId)
        if (idx >= 0) {
          const [landCard] = oppSeat.exileCards.splice(idx, 1)
          oppSeat.exileCount = oppSeat.exileCards.length
          controller.playedLandCount = (controller.playedLandCount ?? 0) + 1
          putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, landCard, ctx.events, 'exile')
          ctx.events.push({ type: 'land-played', seatId: controller.id, cardId: landCard.id, ownerSeatId: landCard.ownerSeatId ?? oppSeat.id, cardName: landCard.name, fromZone: 'exile' })
          state.exiledIds = state.exiledIds.filter((id) => id !== chosenLandId)
        }
      } else {
        // Done playing lands; bind remaining spells for offerCast
        const oppSeat = ctx.seats.find((s) => s.id === state.oppSeatId)
        const remainingSpells = state.exiledIds
          .map((id) => (oppSeat?.exileCards ?? []).find((c) => c.id === id))
          .filter((c) => c && !/\bLand\b/i.test(String(c.type_line ?? '').split('//', 1)[0]))
        ctx.bindings[step.bindSpells] = remainingSpells.map((c) => ({ cardId: c.id, seatId: state.oppSeatId }))
        return undefined
      }
    }

    // Check if controller can play a land right now (own turn and land plays remaining)
    const maxLands = Math.max(1, controller.landPlaysPerTurn ?? 1)
    const canPlayLand = ctx.turnState.activeSeatId === controller.id && (controller.playedLandCount ?? 0) < maxLands
    const oppSeat = ctx.seats.find((s) => s.id === state.oppSeatId)
    const exiledLands = canPlayLand
      ? state.exiledIds.map((id) => (oppSeat?.exileCards ?? []).find((c) => c.id === id))
        .filter((c) => c && /\bLand\b/i.test(String(c.type_line ?? '').split('//', 1)[0]))
      : []

    if (exiledLands.length > 0) {
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: controller.id,
          prompt: 'You may play a land exiled with Gix (or choose none to move on to casting spells).',
          min: 0,
          max: 1,
          options: exiledLands.map((c) => ({
            id: c.id,
            cardName: c.name,
            name: c.name,
            seatId: state.oppSeatId,
            zone: 'exile',
            manaValue: 0,
          })),
        },
        state,
      }
    }

    const remainingSpells = state.exiledIds
      .map((id) => (oppSeat?.exileCards ?? []).find((c) => c.id === id))
      .filter((c) => c && !/\bLand\b/i.test(String(c.type_line ?? '').split('//', 1)[0]))
    ctx.bindings[step.bindSpells] = remainingSpells.map((c) => ({ cardId: c.id, seatId: state.oppSeatId }))
    return undefined
  },
  describe: () => 'exile top X cards of target opponent\'s library, allow playing lands and bind spells to cast free',
})

// ---------------------------------------------------------------------------
// 1. Elenda and Azor (#7): "you may pay {X}{W}{U}{B}. If you do, draw X cards."
// ---------------------------------------------------------------------------
const p65bMayPayXManaDrawX = defineOp({
  op: 'p65bMayPayXManaDrawX',
  decides: true,
  fields: {
    white: optional(integer({ min: 0, max: 5 })),
    blue: optional(integer({ min: 0, max: 5 })),
    black: optional(integer({ min: 0, max: 5 })),
    red: optional(integer({ min: 0, max: 5 })),
    green: optional(integer({ min: 0, max: 5 })),
  },
  execute(ctx, step, resume = {}) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat) return undefined
    const fixed = {
      generic: 0,
      white: step.white ?? 0,
      blue: step.blue ?? 0,
      black: step.black ?? 0,
      red: step.red ?? 0,
      green: step.green ?? 0,
      colorless: 0,
    }
    const basePayment = getManaPayment(seat, fixed)
    if (!basePayment) return undefined
    const fixedTotal = fixed.white + fixed.blue + fixed.black + fixed.red + fixed.green
    const maxX = Math.max(0, Math.min(20, seatTotalMana(seat) - fixedTotal))

    if (!resume.state) {
      const options = [
        { value: 'decline', label: 'Decline to pay' },
        ...Array.from({ length: maxX + 1 }, (_, x) => ({
          value: String(x),
          label: `Pay X=${x} (+ fixed mana) and draw ${x} card${x === 1 ? '' : 's'}`,
        })),
      ]
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: seat.id,
          prompt: 'You may pay {X}{W}{U}{B}. Choose X (or decline).',
          options,
        },
        state: { step: 'chooseX' },
      }
    }
    const val = resume.answer?.value
    if (val === 'decline' || val === undefined) return undefined
    const x = Number.parseInt(String(val), 10)
    if (!Number.isSafeInteger(x) || x < 0 || x > maxX) return undefined
    const fullCost = { ...fixed, generic: x }
    const payment = getManaPayment(seat, fullCost)
    if (!payment) return undefined
    spendManaPayment(seat, payment)
    if (x > 0) {
      return { branch: [{ op: 'draw', players: { seat: seat.id }, amount: x }] }
    }
    return undefined
  },
  describe: () => 'optionally pay {X} plus colored mana and draw X cards',
})

// ---------------------------------------------------------------------------
// 13. Moonlight Bargain (#57): look at top 5, for each put in graveyard unless pay 2 life, rest to hand
// ---------------------------------------------------------------------------
const p65bMoonlightBargain = defineOp({
  op: 'p65bMoonlightBargain',
  decides: true,
  fields: {
    count: optional(integer({ min: 1, max: 20 })),
    lifeCost: optional(integer({ min: 1, max: 20 })),
  },
  execute(ctx, step, resume = {}) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat) return undefined
    const count = step.count ?? 5
    const lifeCost = step.lifeCost ?? 2
    let state
    if (!resume.state) {
      const deck = seat.mainDeck ?? []
      const cards = []
      for (let i = 0; i < count && deck.length > 0; i += 1) {
        cards.push(deck.pop())
      }
      seat.deckCount = deck.length
      if (cards.length === 0) return undefined
      state = { cards, index: 0, keep: [] }
    } else {
      state = structuredClone(resume.state)
      const card = state.cards[state.index]
      if (card) {
        if (resume.answer?.value === 'pay' && canPayLifeWithReplacement(ctx.seats, ctx.turnState, seat, lifeCost)) {
          payLifeWithReplacement(ctx.seats, ctx.turnState, seat, lifeCost, ctx.events, { reason: 'Moonlight Bargain' })
          state.keep.push(card)
        } else {
          putCardIntoGraveyard(seat, card, { from: 'library', seats: ctx.seats, turnState: ctx.turnState })
        }
      }
      state.index += 1
    }

    while (state.index < state.cards.length) {
      const next = state.cards[state.index]
      if (!canPayLifeWithReplacement(ctx.seats, ctx.turnState, seat, lifeCost)) {
        putCardIntoGraveyard(seat, next, { from: 'library', seats: ctx.seats, turnState: ctx.turnState })
        state.index += 1
        continue
      }
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: seat.id,
          prompt: `Moonlight Bargain (${state.index + 1}/${state.cards.length}): Pay ${lifeCost} life to keep ${next.name} for your hand, or put it into your graveyard?`,
          options: [
            { value: 'pay', label: `Pay ${lifeCost} life (keep ${next.name})` },
            { value: 'graveyard', label: `Put ${next.name} into your graveyard` },
          ],
        },
        state,
      }
    }

    for (const kept of state.keep) {
      putCardInHand(seat, kept)
    }
    return undefined
  },
  describe: () => 'look at top cards, put each into graveyard unless you pay 2 life, put rest into hand',
})

// ============================================================================
// 28. p65cScheduleBattleFrostAndFire — Battle of Frost and Fire Ch. III
// ============================================================================
const p65cScheduleBattleFrostAndFire = defineOp({
  op: 'p65cScheduleBattleFrostAndFire',
  fields: {},
  execute(ctx) {
    ctx.turnState.delayedTriggers ??= []
    ctx.turnState.delayedTriggers.push({
      id: randomUUID(),
      controllerSeatId: ctx.stackObject.controllerSeatId,
      sourceCardId: ctx.stackObject.sourceCardId,
      sourceName: 'Battle of Frost and Fire',
      label: 'Whenever you cast a spell with mana value 5 or greater this turn, draw two cards, then discard a card.',
      when: {
        events: ['spell-cast'],
        seatId: ctx.stackObject.controllerSeatId,
        where: { statCompare: { stat: 'manaValue', compare: 'gte', to: 5 } },
      },
      repeat: 'thisTurn',
      expires: 'endOfTurn',
      bindings: {},
      program: [
        { op: 'draw', players: 'you', amount: 2 },
        { op: 'discard', player: 'you', amount: 1 },
      ],
      createdTurnNumber: ctx.turnState.turnNumber ?? 1,
    })
    return undefined
  },
  describe: () => 'schedule draw 2 discard 1 whenever you cast a spell with MV 5+ this turn',
})

// ============================================================================
// 22. p65cTamiyoMillLoop — The Tale of Tamiyo Ch. I-III: mill 2, if two milled
//     cards share a card type draw a card and repeat
// ============================================================================
const p65cTamiyoMillLoop = defineOp({
  op: 'p65cTamiyoMillLoop',
  fields: {},
  execute(ctx) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    for (let guard = 0; guard < 100; guard += 1) {
      const deck = controller.mainDeck ?? []
      const milled = []
      for (let i = 0; i < 2 && deck.length > 0; i += 1) {
        const card = deck.pop()
        if (card) {
          putCardIntoGraveyard(controller, card, { from: 'library', seats: ctx.seats, turnState: ctx.turnState })
          milled.push(card)
        }
      }
      controller.deckCount = deck.length
      if (milled.length > 0) {
        ctx.events.push({ type: 'cards-milled', seatId: controller.id, count: milled.length, milledCardIds: milled.map((c) => c.id) })
      }
      if (milled.length < 2 || !sharesCardType(milled[0].type_line, milled[1].type_line)) break
      // Draw a card
      if (deck.length > 0) {
        const drawn = deck.pop()
        controller.deckCount = deck.length
        controller.handCards ??= []
        controller.handCards.push(drawn)
        controller.handCount = controller.handCards.length
        ctx.events.push({ type: 'card-drawn', seatId: controller.id, cardId: drawn.id, cardName: drawn.name })
      }
    }
    return undefined
  },
  describe: () => 'mill two cards; if two share a card type draw a card and repeat',
})

// ---------------------------------------------------------------------------
// 18. Scalpelexis (#27): damaged player exiles top 4; if 2+ share a name, repeat
// ---------------------------------------------------------------------------
const p65dScalpelexisExile = defineOp({
  op: 'p65dScalpelexisExile',
  fields: { player: PLAYER_REF },
  execute(ctx, step) {
    const player = resolvePlayer(ctx, step.player)
    if (!player) return undefined
    let guard = 0
    while (guard < 100) {
      guard += 1
      const deck = player.mainDeck ?? []
      const take = Math.min(4, deck.length)
      if (take === 0) break
      const exiled = deck.splice(deck.length - take, take).reverse()
      player.deckCount = deck.length
      const seen = new Set()
      let hasDup = false
      for (const c of exiled) {
        putCardInExile(player, c)
        const k = String(c.name ?? '').trim().toLowerCase()
        if (k) {
          if (seen.has(k)) hasDup = true
          else seen.add(k)
        }
      }
      if (!hasDup) break
    }
    return undefined
  },
  describe: () => 'exile top 4 cards of library, repeating if two or more share a name',
})

// ---------------------------------------------------------------------------
// 51. Wonderscape Sage (#81): draw a card, then discard unless returned land had a nonbasic land type
// ---------------------------------------------------------------------------
const p65dWonderscapeResolve = defineOp({
  op: 'p65dWonderscapeResolve',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    if (resume.state?.phase === 'discard') {
      const cardId = resume.answer?.value
      if (typeof cardId === 'string') {
        discardOne(ctx, controller, cardId)
      }
      return undefined
    }
    const drawRes = runResumableDrawBatch(ctx, [{ seatId: controller.id, amount: 1 }], resume, {
      outerState: { phase: 'draw' },
    })
    if (drawRes.decision) return drawRes

    const returnedEntry = (ctx.stackObject?.paidCosts ?? []).find((e) => e?.kind === 'returnToHand' && Array.isArray(e.cards) && e.cards.length > 0)
    const returnedCard = returnedEntry?.cards?.[0]
    const hadNonbasic = returnedCard ? hasNonbasicLandType(returnedCard, null) : false
    if (hadNonbasic) return undefined

    const hand = controller.handCards ?? []
    if (hand.length === 0) return undefined
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: controller.id,
        prompt: 'Discard a card for Wonderscape Sage.',
        options: hand.map((c) => ({ value: c.id, label: c.name })),
      },
      state: { phase: 'discard' },
    }
  },
  describe: () => 'draw a card, then discard a card unless the returned land had a nonbasic land type',
})

// ============================================================================
// #13 Fblthp, the Lost:
//     When Fblthp enters, draw a card. If it entered from your library or was
//     cast from your library, draw two cards instead.
// ============================================================================
const p65eFblthpDraw = defineOp({
  op: 'p65eFblthpDraw',
  fields: {},
  execute(ctx) {
    const source = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card
    const fromLib = source?.[Symbol.for('mtg.p65e.enteredFromLibrary')] === true
      || source?.p65eEnteredOrCastFromLibrary === true
      || ctx.stackObject?.triggerEvent?.fromZone === 'library'
      || ctx.stackObject?.triggerEvent?.castFromLibrary === true
    ctx.bindings.fblthpDrawCount = { value: fromLib ? 2 : 1 }
    return undefined
  },
  describe: () => 'bind 2 if Fblthp entered or was cast from library else 1',
})

// ============================================================================
// #88 Guiding Spirit:
//     If the top card of target player's graveyard is a creature card, put that
//     card on top of that player's library.
// ============================================================================
const p65eGuidingSpirit = defineOp({
  op: 'p65eGuidingSpirit',
  fields: { player: PLAYER_REF },
  execute(ctx, step) {
    const target = resolvePlayer(ctx, step.player)
    if (!target || target.isEliminated) return undefined
    const top = (target.graveyardCards ?? []).at(-1)
    if (!top || !/\bCreature\b/i.test(typeHead(top))) return undefined
    target.graveyardCards.pop()
    target.mainDeck.unshift(top)
    syncCounts(target)
    return undefined
  },
  describe: () => 'if top card of target player graveyard is a creature, put it on top of their library',
})

const p65eMonkClassExile = defineOp({
  op: 'p65eMonkClassExile',
  fields: {},
  execute(ctx) {
    const you = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!you) return undefined
    const top = you.mainDeck?.[0]
    if (!top) return undefined
    const moved = moveCardToExile(ctx.seats, { id: top.id, sourceZone: 'library', sourceSeatId: you.id, targetSeatId: you.id })
    if (!moved.ok) return undefined
    const inExile = (you.exileCards ?? []).find((c) => c.id === top.id)
    if (inExile) {
      inExile.landImpulsePermission = {
        controllerSeatId: you.id,
        sourceCardId: ctx.stackObject.sourceCardId,
        kind: 'castNonland',
        duration: 'game',
        allowNormalMana: true,
        grantedAtTurnNumber: ctx.turnState.turnNumber,
        condition: { compare: { spellsCastThisTurn: { players: 'you' } }, is: 'gte', to: 1 },
      }
    }
    ctx.events.push({ type: 'card-exiled', seatId: you.id, cardId: top.id, fromZone: 'library' })
    syncCounts(you)
    return undefined
  },
  describe: () => 'exile top card of library with Monk Class conditional cast permission',
})

export const LIBRARY_MILL_AND_IMPULSE_OPS = [
  p65aSylvanLibraryDrawStep,
  p65bExileTopPlayIfSubtype,
  p65bGixExileAndPlay,
  p65bMayPayXManaDrawX,
  p65bMoonlightBargain,
  p65cScheduleBattleFrostAndFire,
  p65cTamiyoMillLoop,
  p65dScalpelexisExile,
  p65dWonderscapeResolve,
  p65eFblthpDraw,
  p65eGuidingSpirit,
  p65eMonkClassExile,
]
