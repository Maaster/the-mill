// Comprehensive Rules domain effect operations: library-scry-surveil.

import { deriveCardCharacteristics, findBattlefieldCard } from '../../../rules-characteristics.mjs'
import { putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import { changeLifeTotalForRules } from '../../../rules-state.mjs'
import { putCardIntoGraveyard } from '../../../rules-state/graveyard-moves.mjs'
import { shuffleCards, shuffleLibraryForEffect } from '../../../table/library-actions.mjs'
import { notePublicReveals } from '../../damage-history.mjs'
import { evaluateQuantity, QUANTITY } from '../../quantities.mjs'
import { randomInt } from '../../random.mjs'
import { BINDING_NAME, PLAYER_REF, resolvePlayer } from '../../refs.mjs'
import { integer, literal, optional } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import { getTempStash, isCreatureTypeLine, isLandTypeLine, pickCardId, TEMP_CARDS_SYM } from './op-context-helpers.mjs'
import { putCardInExile, putCardInHand } from './op-zone-helpers.mjs'
import { randomUUID } from 'node:crypto'

// #64 Niv-Mizzet Reborn: Reveal top 10, for each color pair choose a card that's exactly those colors, rest bottom random.
const COLOR_PAIRS = [
  ['W', 'U'], ['U', 'B'], ['B', 'R'], ['R', 'G'], ['G', 'W'],
  ['W', 'B'], ['U', 'R'], ['B', 'G'], ['R', 'W'], ['G', 'U'],
]

const pairKey = (colors) => {
  if (!Array.isArray(colors)) return null
  const uniq = [...new Set(colors.filter((c) => ['W', 'U', 'B', 'R', 'G'].includes(c)))]
  if (uniq.length !== 2) return null
  return uniq.sort().join('')
}

// ============================================================================
// 18. Hoarder's Greed (#9): Lose 2 life, draw 2, clash with opponent, repeat if win
// ============================================================================
export const hoardersGreedLoop = defineOp({
  op: 'hoardersGreedLoop',
  decides: true,
  fields: {},
  execute(ctx, step, resume = {}) {
    const you = resolvePlayer(ctx, 'you')
    if (!you) return undefined
    const opponents = (ctx.seats ?? []).filter((s) => s.id !== you.id && s.resumeToken && !s.isEliminated)
    let state = resume.state

    if (!state) {
      state = { stage: 'startRound', iterations: 0 }
    }

    let guard = 0
    while (guard < 200) {
      guard += 1
      if (state.stage === 'startRound') {
        if (state.iterations >= 50) return undefined
        // Lose 2 life
        you.lifeTotal = (you.lifeTotal ?? 0) - 2
        ctx.events.push({ type: 'life-changed', seatId: you.id, delta: -2, lifeTotal: you.lifeTotal })
        // Draw 2 cards
        for (let i = 0; i < 2; i += 1) {
          if (Array.isArray(you.mainDeck) && you.mainDeck.length > 0) {
            const c = you.mainDeck.pop()
            you.handCards.push(c)
            you.deckCount = you.mainDeck.length
            you.handCount = you.handCards.length
            ctx.events.push({ type: 'card-drawn', seatId: you.id, cardId: c.id })
          }
        }
        if (opponents.length === 0) return undefined
        if (opponents.length === 1) {
          state = { stage: 'doClash', opponentSeatId: opponents[0].id, iterations: state.iterations + 1 }
          continue
        }
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: you.id,
            prompt: "Hoarder's Greed: choose an opponent to clash with.",
            options: opponents.map((o) => ({ value: String(o.id), label: o.playerName || `Player ${o.id}` })),
          },
          state: { stage: 'pickedOpponent', iterations: state.iterations + 1 },
        }
      }

      if (state.stage === 'pickedOpponent') {
        const oppId = Number(resume.answer?.value)
        const opp = opponents.find((o) => o.id === oppId) ?? opponents[0]
        state = { stage: 'doClash', opponentSeatId: opp.id, iterations: state.iterations }
        continue
      }

      if (state.stage === 'doClash') {
        const opp = ctx.seats.find((s) => s.id === state.opponentSeatId)
        const mine = you.mainDeck?.at(-1) ?? null
        const theirs = opp?.mainDeck?.at(-1) ?? null
        const mv = (c) => (Number.isSafeInteger(c?.cmc) ? c.cmc : 0)
        const won = Boolean(mine) && (!theirs || mv(mine) > mv(theirs))
        const oppWon = Boolean(theirs) && (!mine || mv(theirs) > mv(mine))
        if (mine) ctx.events.push({ type: 'cards-revealed', seatId: you.id, sourceCardId: ctx.stackObject.sourceCardId, cardIds: [mine.id] })
        if (theirs && opp) ctx.events.push({ type: 'cards-revealed', seatId: opp.id, sourceCardId: ctx.stackObject.sourceCardId, cardIds: [theirs.id] })
        ctx.events.push({ type: 'clashed', seatId: you.id, won })
        if (opp) ctx.events.push({ type: 'clashed', seatId: opp.id, won: oppWon })
        state = {
          stage: 'yourTopBottom',
          opponentSeatId: state.opponentSeatId,
          won,
          hasMine: Boolean(mine),
          hasTheirs: Boolean(theirs),
          mineName: mine?.name ?? 'card',
          theirsName: theirs?.name ?? 'card',
          iterations: state.iterations,
        }
        continue
      }

      if (state.stage === 'yourTopBottom') {
        if (!state.hasMine) {
          state = { ...state, stage: 'oppTopBottom' }
          continue
        }
        if (resume.state?.stage === 'yourTopBottom') {
          if (resume.answer?.value === 'bottom' && you.mainDeck?.length > 1) {
            const top = you.mainDeck.pop()
            you.mainDeck.unshift(top)
          }
          state = { ...state, stage: 'oppTopBottom' }
          continue
        }
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: you.id,
            prompt: `Clash: put ${state.mineName} on the top or bottom of your library?`,
            options: [{ value: 'top', label: 'Top' }, { value: 'bottom', label: 'Bottom' }],
          },
          state,
        }
      }

      if (state.stage === 'oppTopBottom') {
        const opp = ctx.seats.find((s) => s.id === state.opponentSeatId)
        if (!state.hasTheirs || !opp) {
          if (state.won) {
            state = { stage: 'startRound', iterations: state.iterations }
            continue
          }
          return undefined
        }
        if (resume.state?.stage === 'oppTopBottom') {
          if (resume.answer?.value === 'bottom' && opp.mainDeck?.length > 1) {
            const top = opp.mainDeck.pop()
            opp.mainDeck.unshift(top)
          }
          if (state.won) {
            state = { stage: 'startRound', iterations: state.iterations }
            continue
          }
          return undefined
        }
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: opp.id,
            prompt: `Clash: put ${state.theirsName} on the top or bottom of your library?`,
            options: [{ value: 'top', label: 'Top' }, { value: 'bottom', label: 'Bottom' }],
          },
          state,
        }
      }
      return undefined
    }
    return undefined
  },
  describe: () => 'lose 2 life, draw 2 cards, clash with an opponent, repeat while winning',
})

// #64 Jadzi, Oracle of Arcavios: reveal top card of library; if land -> put onto BF; if nonland -> bind for {1} cast offer.
export const jadziRevealTop = defineOp({
  op: 'jadziRevealTop',
  fields: {
    bind: BINDING_NAME,
  },
  execute(ctx, step) {
    ctx.bindings[step.bind] = []
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller || !Array.isArray(controller.mainDeck) || controller.mainDeck.length === 0) return undefined
    const top = controller.mainDeck[controller.mainDeck.length - 1]
    ctx.events.push({
      type: 'cards-revealed',
      seatId: controller.id,
      cardIds: [top.id],
      cardNames: [top.name],
    })
    const frontTypes = (top.type_line ?? '').split('//', 1)[0]
    if (/\bLand\b/i.test(frontTypes)) {
      controller.mainDeck.pop()
      controller.deckCount = controller.mainDeck.length
      top.ownerSeatId = controller.id
      const beforeLen = ctx.events.length
      const placed = putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, top, ctx.events, 'library')
      if (placed.ok && placed.entered) {
        const ev = ctx.events.slice(beforeLen).find((e) => e?.type === 'permanent-entered' && e.cardId === top.id)
        if (ev) { ev.wasCast = false; ev.enteredFromZone = 'library'; ev.enteredFromSeatId = controller.id }
      }
      return undefined
    }
    ctx.bindings[step.bind] = [{ cardId: top.id, seatId: controller.id }]
    return undefined
  },
  describe: () => 'reveal top card for Jadzi magecraft',
})

// #8 Lim-Dûl's Vault: repeated look-top-5 paying 1 life to put on bottom and look at next 5,
// then shuffle and put the last looked-at cards on top in any order.
export const limDulsVaultLoop = defineOp({
  op: 'limDulsVaultLoop',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller || !Array.isArray(controller.mainDeck)) return undefined
    const deck = controller.mainDeck
    if (deck.length === 0) {
      shuffleLibraryForEffect(controller, ctx.events)
      return undefined
    }
    const state = resume.state ? { ...resume.state } : { phase: 'decide', lookedIds: deck.slice(-Math.min(5, deck.length)).reverse().map((c) => c.id) }
    const answer = resume.answer

    if (answer && state.phase === 'decide') {
      if (answer.value === 'pay') {
        const lifeTotal = Number.isSafeInteger(controller.lifeTotal) ? controller.lifeTotal : 20
        if (lifeTotal >= 1) {
          changeLifeTotalForRules(ctx.seats, ctx.turnState, controller.id, -1, ctx.events, { reason: "Lim-Dûl's Vault", isLifePayment: true })
          const count = Math.min(state.lookedIds.length, deck.length)
          const moved = deck.splice(deck.length - count, count)
          deck.unshift(...moved)
          controller.deckCount = deck.length
          state.lookedIds = deck.slice(-Math.min(5, deck.length)).reverse().map((c) => c.id)
        }
      } else if (answer.value === 'keep') {
        const lookedSet = new Set(state.lookedIds)
        const kept = []
        for (let i = deck.length - 1; i >= 0; i -= 1) {
          if (lookedSet.has(deck[i].id)) {
            kept.push(deck.splice(i, 1)[0])
          }
        }
        controller.deckCount = deck.length
        shuffleLibraryForEffect(controller, ctx.events)
        if (kept.length <= 1) {
          deck.push(...kept)
          controller.deckCount = deck.length
          return undefined
        }
        state.phase = 'orderTop'
        state.keptCards = kept.map((c) => c.id)
        // Temporarily stash kept cards back on top so they are never lost if serialized, then reorder on answer.
        deck.push(...kept)
        controller.deckCount = deck.length
        return {
          decision: {
            type: 'orderObjects',
            chooserSeatId: controller.id,
            prompt: "Put the last cards you looked at on top of your library in any order (first listed is on top).",
            options: kept.map((c) => ({ id: c.id, name: c.name ?? 'Card' })),
          },
          state,
        }
      }
    } else if (answer && state.phase === 'orderTop') {
      const order = Array.isArray(answer.cardIds) ? answer.cardIds : Array.isArray(answer.order) ? answer.order : state.keptCards ?? []
      const keptSet = new Set(state.keptCards ?? [])
      const byId = new Map()
      for (let i = deck.length - 1; i >= 0; i -= 1) {
        if (keptSet.has(deck[i].id)) {
          const [c] = deck.splice(i, 1)
          byId.set(c.id, c)
        }
      }
      // First element of `order` goes on the very top (end of deck array).
      const ordered = order.map((id) => byId.get(id)).filter(Boolean)
      for (const c of byId.values()) {
        if (!ordered.includes(c)) ordered.push(c)
      }
      deck.push(...ordered.reverse())
      controller.deckCount = deck.length
      return undefined
    }

    const lookedNames = state.lookedIds
      .map((id) => deck.find((c) => c.id === id)?.name ?? 'Card')
      .join(', ')
    const canPay = (Number.isSafeInteger(controller.lifeTotal) ? controller.lifeTotal : 20) >= 1
    const options = [
      ...(canPay ? [{ value: 'pay', label: 'Pay 1 life, put these on bottom, look at next 5' }] : []),
      { value: 'keep', label: 'Stop, shuffle, and put these on top' },
    ]
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: controller.id,
        prompt: `Lim-Dûl's Vault — Top cards: ${lookedNames}.`,
        options,
      },
      state,
    }
  },
  describe: () => "resolve Lim-Dûl's Vault look-five loop",
})

// ---------------------------------------------------------------------------
// 1. Enlightened Confidant (#3): Surveil 1; if put into graveyard with MV <= life gained, put into hand.
// ---------------------------------------------------------------------------
const p64aSurveilTakeIfMvLeLifeGained = defineOp({
  op: 'p64aSurveilTakeIfMvLeLifeGained',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat) return undefined
    if (resume?.state) {
      const answer = resume.answer
      const state = resume.state
      const choice = answer?.value ?? answer?.selectedValues?.[0] ?? 'top'
      seat.lastCardsLookedAt = 1
      ctx.events.push({ type: 'surveil-completed', seatId: seat.id, cardsLookedAt: 1 })
      if (choice === 'graveyard' && Array.isArray(seat.mainDeck)) {
        const idx = seat.mainDeck.findIndex((c) => c.id === state.cardId)
        if (idx >= 0) {
          const [card] = seat.mainDeck.splice(idx, 1)
          seat.libraryCount = seat.mainDeck.length
          putCardIntoGraveyard(seat, card, { from: 'library', seats: ctx.seats, turnState: ctx.turnState, events: ctx.events })
          const lifeGained = Number(ctx.turnState?.lifeGainedBySeatThisTurn?.[seat.id] ?? 0)
          const mv = Number.isSafeInteger(card.cmc) ? card.cmc : 0
          if (mv <= lifeGained) {
            const gyIdx = (seat.graveyardCards ?? []).findIndex((c) => c.id === card.id)
            if (gyIdx >= 0) {
              const [moved] = seat.graveyardCards.splice(gyIdx, 1)
              seat.graveyardCount = seat.graveyardCards.length
              seat.handCards ??= []
              seat.handCards.push(moved)
              seat.handCount = seat.handCards.length
              ctx.events.push({ type: 'card-moved', seatId: seat.id, cardId: moved.id, cardName: moved.name, from: 'graveyard', to: 'hand' })
            }
          }
        }
      }
      return undefined
    }
    if (!Array.isArray(seat.mainDeck) || seat.mainDeck.length === 0) return undefined
    const topCard = seat.mainDeck[seat.mainDeck.length - 1]
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: seat.id,
        prompt: `Surveil 1: Put ${topCard.name} into your graveyard or leave it on top of your library?`,
        options: [
          { value: 'graveyard', label: `Put ${topCard.name} into graveyard` },
          { value: 'top', label: `Keep ${topCard.name} on top of library` },
        ],
      },
      state: { cardId: topCard.id },
    }
  },
})

// ============================================================================
// #91 Curse of Surveillance: Any number of target players other than enchanted
//     player each draw cards equal to the number of Curses attached to that player.
// ============================================================================
const p65aCurseOfSurveillanceDraw = defineOp({
  op: 'p65aCurseOfSurveillanceDraw',
  fields: {},
  execute(ctx) {
    const aura = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    const enchantedSeatId = aura?.card?.attachedToSeatId
      ?? (ctx.turnState.lastKnownInformation ?? []).findLast((e) => e.cardId === ctx.stackObject.sourceCardId)?.card?.attachedToSeatId
      ?? ctx.stackObject.eventSeatId
    if (!Number.isSafeInteger(enchantedSeatId)) return undefined
    let curseCount = 0
    for (const s of ctx.seats) {
      for (const p of s.battlefieldCards ?? []) {
        if (p.attachedToSeatId !== enchantedSeatId) continue
        const chars = deriveCardCharacteristics(p, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        if (/\bCurse\b/i.test(String(chars?.typeLine ?? p.type_line ?? ''))) curseCount += 1
      }
    }
    if (curseCount <= 0) return undefined
    const instrSeatIds = (ctx.stackObject.instructions ?? []).find((i) => Array.isArray(i?.targetSeatIds))?.targetSeatIds
    const instrSeatId = (ctx.stackObject.instructions ?? []).find((i) => Number.isSafeInteger(i?.targetSeatId))?.targetSeatId
    const targetSeatIds = Array.isArray(instrSeatIds)
      ? instrSeatIds
      : Array.isArray(ctx.stackObject.targetSeatIds)
        ? ctx.stackObject.targetSeatIds
        : (Number.isSafeInteger(instrSeatId) ? [instrSeatId]
          : (Number.isSafeInteger(ctx.stackObject.targetSeatId) ? [ctx.stackObject.targetSeatId] : []))
    const drawSteps = []
    for (const sid of targetSeatIds) {
      if (sid === enchantedSeatId) continue
      drawSteps.push({ op: 'draw', players: { seat: sid }, amount: curseCount })
    }
    return drawSteps.length > 0 ? { branch: drawSteps } : undefined
  },
})

// ---------------------------------------------------------------------------
// 35. Diviner's Portent (#53): roll d20 + hand size; 1-14 draw X, 15+ scry X then draw X
// ---------------------------------------------------------------------------
const p65dDivinersPortent = defineOp({
  op: 'p65dDivinersPortent',
  decides: true,
  fields: { xAmount: QUANTITY },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const stash = getTempStash(ctx.turnState)
    const st = resume.state ? structuredClone(resume.state) : null
    if (!st) {
      const xVal = Math.max(0, evaluateQuantity(ctx, step.xAmount) || 0)
      const roll = randomInt(20) + 1
      ctx.events.push({
        type: 'die-rolled',
        seatId: controller.id,
        sourceCardId: ctx.stackObject.sourceCardId,
        sides: 20,
        result: roll,
      })
      const total = roll + (controller.handCards?.length ?? 0)
      if (total >= 15 && xVal > 0 && (controller.mainDeck?.length ?? 0) > 0) {
        const take = Math.min(xVal, controller.mainDeck.length)
        const topCards = controller.mainDeck.splice(controller.mainDeck.length - take, take).reverse()
        controller.deckCount = controller.mainDeck.length
        const stashId = randomUUID()
        stash[stashId] = topCards
        return {
          decision: {
            type: 'chooseObjects',
            chooserSeatId: controller.id,
            prompt: `Scry ${take}: choose cards to put on the bottom of your library (the rest stay on top).`,
            min: 0,
            max: topCards.length,
            options: topCards.map((c) => ({ id: c.id, name: c.name, seatId: controller.id })),
          },
          state: { stashId, xVal },
        }
      }
      if (xVal > 0) {
        return { branch: [{ op: 'draw', players: { seat: controller.id }, amount: xVal }] }
      }
      return undefined
    }
    const cards = stash[st.stashId] ?? []
    delete stash[st.stashId]
    const bottomSet = new Set(Array.isArray(resume.answer?.cardIds) ? resume.answer.cardIds : [])
    const toBottom = cards.filter((c) => bottomSet.has(c.id))
    const toTop = cards.filter((c) => !bottomSet.has(c.id))
    for (const c of toBottom) controller.mainDeck.unshift(c)
    for (let i = toTop.length - 1; i >= 0; i -= 1) controller.mainDeck.push(toTop[i])
    controller.deckCount = controller.mainDeck.length
    ctx.events.push({ type: 'player-scried', seatId: controller.id, count: cards.length, bottomCount: toBottom.length })
    if (st.xVal > 0) {
      return { branch: [{ op: 'draw', players: { seat: controller.id }, amount: st.xVal }] }
    }
    return undefined
  },
  describe: () => 'roll d20 + hand size; 15+ scry X then draw X, else draw X',
})

// ---------------------------------------------------------------------------
// 6. Desperate Research (#10) & Wood Sage (#34): reveal top N, take named to hand, rest to exile/GY
// ---------------------------------------------------------------------------
const p65dRevealTopTakeNamed = defineOp({
  op: 'p65dRevealTopTakeNamed',
  fields: {
    count: integer({ min: 1, max: 50 }),
    nameFrom: BINDING_NAME,
    restDestination: literal('exile', 'graveyard'),
  },
  execute(ctx, step) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const rawName = ctx.bindings?.[step.nameFrom]?.value ?? ctx.bindings?.[step.nameFrom]
    const chosenName = typeof rawName === 'string' ? rawName.trim().toLowerCase() : ''
    const deck = controller.mainDeck ?? []
    const take = Math.min(step.count, deck.length)
    if (take === 0) return undefined
    const topCards = deck.splice(deck.length - take, take).reverse()
    controller.deckCount = deck.length
    notePublicReveals(ctx.turnState, controller.id, topCards)
    ctx.events.push({ type: 'cards-revealed', seatId: controller.id, cardIds: topCards.map((c) => c.id) })
    for (const card of topCards) {
      if (chosenName && String(card.name ?? '').trim().toLowerCase() === chosenName) {
        putCardInHand(controller, card)
      } else if (step.restDestination === 'exile') {
        putCardInExile(controller, card)
      } else {
        putCardIntoGraveyard(controller, card, { from: 'library', seats: ctx.seats, turnState: ctx.turnState })
      }
    }
    return undefined
  },
  describe: (step) => `reveal top ${step.count}, put named cards into hand, rest to ${step.restDestination}`,
})

// ---------------------------------------------------------------------------
// 29. Search for Survivors (#44): shuffle GY, pick random card -> creature to BF else exile
// ---------------------------------------------------------------------------
const p65dSearchForSurvivors = defineOp({
  op: 'p65dSearchForSurvivors',
  fields: {},
  execute(ctx) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const gy = controller.graveyardCards ?? []
    if (gy.length === 0) return undefined
    for (let i = gy.length - 1; i > 0; i -= 1) {
      const j = randomInt(i + 1)
      ;[gy[i], gy[j]] = [gy[j], gy[i]]
    }
    const pickIdx = randomInt(gy.length)
    const [picked] = gy.splice(pickIdx, 1)
    controller.graveyardCount = gy.length
    if (isCreatureTypeLine(picked.type_line)) {
      putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, picked, ctx.events, 'graveyard')
    } else {
      putCardInExile(controller, picked)
    }
    return undefined
  },
  describe: () => 'reorder graveyard at random, choose a random card: creature to battlefield, else exile',
})

export const revealTopChoosePerColorPair = defineOp({
  op: 'revealTopChoosePerColorPair',
  decides: true,
  fields: {
    player: PLAYER_REF,
    count: optional(QUANTITY),
  },
  execute(ctx, step, resume = {}) {
    const seat = resolvePlayer(ctx, step.player)
    if (!seat || !Array.isArray(seat.mainDeck)) return undefined
    const amount = step.count !== undefined ? Math.max(0, evaluateQuantity(ctx, step.count)) : 10

    let state = resume.state
    if (!state) {
      const revealed = []
      for (let i = 0; i < amount && seat.mainDeck.length > 0; i += 1) {
        revealed.push(seat.mainDeck.pop())
      }
      seat.deckCount = seat.mainDeck.length
      if (revealed.length === 0) return undefined
      state = { revealed, chosenIds: [], pairIndex: 0 }
    } else if (resume.answer?.value && resume.answer.value !== 'none') {
      state = { ...state, chosenIds: [...state.chosenIds, resume.answer.value] }
    }

    while (state.pairIndex < COLOR_PAIRS.length) {
      const pair = COLOR_PAIRS[state.pairIndex]
      const key = [...pair].sort().join('')
      state = { ...state, pairIndex: state.pairIndex + 1 }
      const matching = state.revealed.filter((c) => !state.chosenIds.includes(c.id) && pairKey(c.colors) === key)
      if (matching.length === 0) continue
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: seat.id,
          prompt: `Choose a ${pair.join('/')} card to put into your hand (or skip).`,
          options: [
            ...matching.map((c) => ({ value: c.id, label: String(c.name ?? 'Card').slice(0, 200) })),
            { value: 'none', label: 'Skip this color pair' },
          ],
        },
        state,
      }
    }

    const chosenSet = new Set(state.chosenIds)
    const rest = []
    for (const c of state.revealed) {
      if (chosenSet.has(c.id)) seat.handCards.push(c)
      else rest.push(c)
    }
    seat.handCount = seat.handCards.length
    shuffleCards(rest)
    seat.mainDeck.unshift(...rest)
    seat.deckCount = seat.mainDeck.length
    return undefined
  },
  describe: () => 'reveal top cards and choose one of each color pair to hand',
})

// #69 Starving Revenant: for each card put on top during surveil, draw a card and lose 3 life.
export const starvingRevenantDrawAndLose = defineOp({
  op: 'starvingRevenantDrawAndLose',
  fields: {},
  execute(ctx) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const topCount = Number.isSafeInteger(controller.lastSurveilTopCount) ? controller.lastSurveilTopCount : 0
    controller.lastSurveilTopCount = 0
    if (topCount <= 0) return undefined
    const steps = []
    for (let i = 0; i < topCount; i += 1) {
      steps.push(
        { op: 'draw', players: { seat: controller.id }, amount: 1 },
        { op: 'loseLife', players: { seat: controller.id }, amount: 3, failSilently: true },
      )
    }
    return { branch: steps }
  },
  describe: () => 'draw a card and lose 3 life for each card surveilled on top',
})

export const LIBRARY_SCRY_SURVEIL_OPS = [
  hoardersGreedLoop,
  jadziRevealTop,
  limDulsVaultLoop,
  p64aSurveilTakeIfMvLeLifeGained,
  p65aCurseOfSurveillanceDraw,
  p65dDivinersPortent,
  p65dRevealTopTakeNamed,
  p65dSearchForSurvivors,
  revealTopChoosePerColorPair,
  starvingRevenantDrawAndLose,
]
