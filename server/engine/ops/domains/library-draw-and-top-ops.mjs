// Comprehensive Rules domain effect operations: library-draw-mill.

import { restoreSpellFaceCard } from '../../../faces/spell-faces.mjs'
import { findBattlefieldCard } from '../../../rules-characteristics.mjs'
import { getManaPayment, spendManaPayment } from '../../../rules-mana.mjs'
import { copySpellForRules } from '../../../rules-stack/rules-stack-copies.mjs'
import { getRuntimeArray, recordLastKnownSpell } from '../../../rules-state.mjs'
import { putCardIntoGraveyard } from '../../../rules-state/graveyard-moves.mjs'
import { addPlayerEffect } from '../../../rules-state/player-effects.mjs'
import { millForRules } from '../../../rules-state/rules-mill.mjs'
import { moveCardToHand, moveCardToLibrary } from '../../../table/card-movement.mjs'
import { notePublicReveals } from '../../damage-history.mjs'
import { cardsShareCardType } from '../../domains/combat-statics.mjs'
import { countColoredManaSymbols, extractColorsFromManaCost } from '../../domains/mana-rules.mjs'
import { recordGuessOrPileAction } from '../../domains/zone-and-target-rules.mjs'
import { cardTypeLineInZone } from '../../object-characteristics.mjs'
import { randomInt } from '../../random.mjs'
import { BINDING_NAME, OBJECT_SET, PLAYER_REF, resolveObjects, resolvePlayer } from '../../refs.mjs'
import { runResumableDrawBatch } from '../../resumable-events.mjs'
import { literal, optional, string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import {
  adaptP64fDecision,
  apnapSeats,
  defineAdaptedOp,
  getSourceLki,
  normalizeP64fAnswer,
  opponentsInTurnOrder,
  readBoundString,
  seatsInTurnOrder,
  slotSeatId,
  slotVal,
} from './op-context-helpers.mjs'
import { lookupCardAcrossZones } from './op-zone-helpers.mjs'

export const exileThreeZonesForFreeCast = defineOp({
  op: 'exileThreeZonesForFreeCast',
  decides: true,
  fields: {
    targetPlayer: PLAYER_REF,
    caster: PLAYER_REF,
  },
  execute(ctx, step, resume = {}) {
    const targetSeat = resolvePlayer(ctx, step.targetPlayer)
    const casterSeat = resolvePlayer(ctx, step.caster)
    if (!targetSeat || !casterSeat) return undefined
    if (!resume.state) {
      const exiled = []
      targetSeat.exileCards ??= []
      if (Array.isArray(targetSeat.mainDeck) && targetSeat.mainDeck.length > 0) {
        const top = targetSeat.mainDeck.pop()
        targetSeat.deckCount = targetSeat.mainDeck.length
        targetSeat.exileCards.push(top)
        exiled.push(top)
        ctx.events.push({ type: 'card-exiled', cardId: top.id, seatId: targetSeat.id, cardName: top.name, from: 'library' })
      }
      if (Array.isArray(targetSeat.graveyardCards) && targetSeat.graveyardCards.length > 0) {
        const idx = randomInt(targetSeat.graveyardCards.length)
        const [card] = targetSeat.graveyardCards.splice(idx, 1)
        targetSeat.graveyardCount = targetSeat.graveyardCards.length
        targetSeat.exileCards.push(card)
        exiled.push(card)
        ctx.events.push({ type: 'card-exiled', cardId: card.id, seatId: targetSeat.id, cardName: card.name, from: 'graveyard' })
      }
      if (Array.isArray(targetSeat.handCards) && targetSeat.handCards.length > 0) {
        const idx = randomInt(targetSeat.handCards.length)
        const [card] = targetSeat.handCards.splice(idx, 1)
        targetSeat.handCount = targetSeat.handCards.length
        targetSeat.exileCards.push(card)
        exiled.push(card)
        ctx.events.push({ type: 'card-exiled', cardId: card.id, seatId: targetSeat.id, cardName: card.name, from: 'hand' })
      }
      targetSeat.exileCount = targetSeat.exileCards.length
      const castable = exiled.filter((c) => !/\bLand\b/i.test(cardTypeLineInZone(c)))
      if (castable.length === 0) return undefined
      return {
        decision: {
          type: 'castOffer',
          chooserSeatId: casterSeat.id,
          sourceZone: 'effect',
          prompt: 'You may cast a spell from among the exiled cards without paying its mana cost.',
          options: castable.map((c) => ({
            id: c.id,
            name: String(c.name ?? 'Card').slice(0, 200),
            seatId: targetSeat.id,
            spellCard: structuredClone(c),
            zone: 'exile',
            free: true,
          })),
        },
        state: { offered: true },
      }
    }
    return undefined
  },
  describe: () => 'exile top of library, random graveyard card, and random hand card, then offer free cast',
})

// ============================================================================
// 13. Ulamog, the Defiler (#72): Target opponent exiles top half of library rounded up
// ============================================================================
export const exileTopHalfRoundedUp = defineOp({
  op: 'exileTopHalfRoundedUp',
  fields: {
    player: PLAYER_REF,
  },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.player)
    if (!seat || !Array.isArray(seat.mainDeck) || seat.mainDeck.length === 0) return undefined
    const count = Math.ceil(seat.mainDeck.length / 2)
    seat.exileCards ??= []
    for (let i = 0; i < count && seat.mainDeck.length > 0; i += 1) {
      const card = seat.mainDeck.pop()
      seat.exileCards.push(card)
      ctx.events.push({ type: 'card-exiled', seatId: seat.id, cardId: card.id, sourceCardId: ctx.stackObject.sourceCardId, from: 'library' })
    }
    seat.deckCount = seat.mainDeck.length
    seat.exileCount = seat.exileCards.length
    return undefined
  },
  describe: () => 'exile the top half of target player\'s library, rounded up',
})

// #7 Gollum, Scheming Guide: reveal top card and check whether opponent guessed right.
export const gollumRevealAndCheck = defineOp({
  op: 'gollumRevealAndCheck',
  fields: {
    chosenKindFrom: BINDING_NAME,
    guessFrom: BINDING_NAME,
    bind: BINDING_NAME,
  },
  execute(ctx, step) {
    recordGuessOrPileAction(ctx.turnState, ctx.stackObject?.id)
    const chosenKind = readBoundString(ctx, step.chosenKindFrom) // 'land' | 'nonland'
    const guess = readBoundString(ctx, step.guessFrom) // 'yes' | 'no'
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const deck = controller?.mainDeck ?? []
    const top = deck.length > 0 ? deck[deck.length - 1] : null
    if (top) {
      ctx.events.push({
        type: 'cards-revealed',
        seatId: controller.id,
        cardIds: [top.id],
        cardNames: [top.name],
      })
    }
    const topIsLand = top ? /\bLand\b/i.test((top.type_line ?? '').split('//', 1)[0]) : false
    const topMatchesKind = top !== null && (chosenKind === 'land' ? topIsLand : !topIsLand)
    const guessedRight = (guess === 'yes' && topMatchesKind) || (guess === 'no' && !topMatchesKind)
    ctx.bindings[step.bind] = [{ value: guessedRight ? 'right' : 'wrong' }]
    return undefined
  },
  describe: () => 'reveal top card and check opponent guess',
})

// ---------------------------------------------------------------------------
// 27. Karn, Living Legacy (-1): Pay any amount of mana; look at that many
//     cards from top of library, put one into hand, rest on bottom randomly.
// ---------------------------------------------------------------------------
export const karnPayManaLookTop = defineOp({
  op: 'karnPayManaLookTop',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const pool = controller.manaCounters ?? {}
    const totalMana = Object.values(pool).reduce((sum, n) => sum + (Number.isSafeInteger(n) ? n : 0), 0)
    if (!resume.state) {
      const maxPay = Math.min(totalMana, 30)
      const options = Array.from({ length: maxPay + 1 }, (_, i) => ({ value: String(i), label: `Pay {${i}}` }))
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controller.id,
          prompt: 'Karn, Living Legacy: choose an amount of mana to pay.',
          options,
        },
        state: { stage: 'amount' },
      }
    }
    if (resume.state.stage === 'amount') {
      const amount = Math.max(0, Math.min(totalMana, Number.parseInt(resume.answer?.value ?? '0', 10) || 0))
      if (amount <= 0) return undefined
      const payment = getManaPayment(controller, { generic: amount }, undefined, false, false, ctx.seats)
      if (!payment) return undefined
      spendManaPayment(controller, payment)
      const deck = controller.mainDeck ?? []
      const count = Math.min(amount, deck.length)
      if (count <= 0) return undefined
      const topCards = deck.slice(deck.length - count).reverse()
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controller.id,
          prompt: `Put one of the top ${count} cards into your hand; the rest go to the bottom of your library in a random order.`,
          options: topCards.map((c) => ({ value: c.id, label: c.name })),
        },
        state: { stage: 'pick', lookedIds: topCards.map((c) => c.id) },
      }
    }
    if (resume.state.stage === 'pick') {
      const chosenId = resume.answer?.value
      const lookedSet = new Set(resume.state.lookedIds ?? [])
      const deck = controller.mainDeck ?? []
      const rest = []
      for (const id of lookedSet) {
        const idx = deck.findIndex((c) => c.id === id)
        if (idx < 0) continue
        if (id === chosenId) {
          moveCardToHand(ctx.seats, { id, sourceZone: 'library', sourceSeatId: controller.id, targetSeatId: controller.id })
        } else {
          const [removed] = deck.splice(idx, 1)
          rest.push(removed)
        }
      }
      // Shuffle rest and put on bottom (index 0)
      for (let i = rest.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[rest[i], rest[j]] = [rest[j], rest[i]]
      }
      deck.unshift(...rest)
      controller.deckCount = deck.length
    }
    return undefined
  },
  describe: () => 'pay any amount of mana, look at that many top cards, put one in hand and rest on bottom randomly',
})

export const moveSpellToLibrary = defineOp({
  op: 'moveSpellToLibrary',
  fields: {
    stackObject: string({ maxLength: 64 }),
    libraryPosition: optional(literal('top', 'bottom', 'secondFromTop')),
  },
  execute(ctx, step) {
    if (typeof step.stackObject !== 'string' || !step.stackObject) return undefined
    const stack = getRuntimeArray(ctx.turnState, 'stack')
    const index = stack.findIndex((item) => item.id === step.stackObject && item.kind === 'spell')
    if (index < 0) return undefined
    const [spell] = stack.splice(index, 1)
    recordLastKnownSpell(ctx.turnState, spell)
    if (spell.spellCopy === true) {
      ctx.events.push({ type: 'spell-moved-to-library', stackObjectId: spell.id, seatId: spell.ownerSeatId, copy: true })
      return undefined
    }
    const owner = (ctx.seats ?? []).find((seat) => seat.id === spell.ownerSeatId)
    if (owner && !owner.isEliminated && spell.cardSnapshot) {
      const card = restoreSpellFaceCard(structuredClone(spell.cardSnapshot))
      if (step.libraryPosition === 'secondFromTop') {
        owner.mainDeck ??= []
        owner.mainDeck.splice(Math.max(0, owner.mainDeck.length - 1), 0, card)
        owner.libraryCount = owner.mainDeck.length
      } else {
        moveCardToLibrary(owner, card, step.libraryPosition === 'bottom' ? 'bottom' : 'top')
      }
      ctx.events.push({ type: 'spell-moved-to-library', stackObjectId: spell.id, cardId: card.id, seatId: owner.id })
    }
    return undefined
  },
  describe: (step) => `put spell into owner's library (${step.libraryPosition ?? 'top'})`,
})

// ============================================================================
// 12. Omnath, Locus of All (#70): First main phase top card reveal + 3 mana in its colors
// ============================================================================
export const omnathFirstMainReveal = defineOp({
  op: 'omnathFirstMainReveal',
  decides: true,
  fields: {},
  execute(ctx, step, resume = {}) {
    const seat = resolvePlayer(ctx, 'you')
    if (!seat || !Array.isArray(seat.mainDeck) || seat.mainDeck.length === 0) return undefined
    let state = resume.state
    if (!state) {
      const top = seat.mainDeck.at(-1)
      if (!top) return undefined
      const manaCostText = top.mana_cost || top.card_faces?.[0]?.mana_cost || ''
      const coloredCount = countColoredManaSymbols(manaCostText)
      const colors = extractColorsFromManaCost(manaCostText)
      if (coloredCount < 3 || colors.length === 0) {
        const drawn = seat.mainDeck.pop()
        seat.deckCount = seat.mainDeck.length
        seat.handCards.push(drawn)
        seat.handCount = seat.handCards.length
        return undefined
      }
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: seat.id,
          prompt: `Omnath: reveal ${top.name} (has ${coloredCount} colored mana symbols) to add three mana in its colors?`,
          options: [
            { value: 'reveal', label: `Reveal ${String(top.name ?? 'card').slice(0, 120)}` },
            { value: 'keepHidden', label: 'Put into hand without revealing' },
          ],
        },
        state: { stage: 'reveal', cardId: top.id, colors, manaLeft: 3 },
      }
    }

    if (state.stage === 'reveal') {
      const revealed = resume.answer?.value === 'reveal'
      if (!revealed) {
        const drawn = seat.mainDeck.pop()
        seat.deckCount = seat.mainDeck.length
        if (drawn) {
          seat.handCards.push(drawn)
          seat.handCount = seat.handCards.length
        }
        return undefined
      }
      ctx.events.push({ type: 'cards-revealed', seatId: seat.id, sourceCardId: ctx.stackObject.sourceCardId, cardIds: [state.cardId] })
      state = { ...state, stage: 'pickMana', manaLeft: 3 }
    } else if (state.stage === 'pickMana') {
      const picked = resume.answer?.value
      const color = state.colors.includes(picked) ? picked : state.colors[0]
      seat.manaCounters ??= { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      seat.manaCounters[color] = (seat.manaCounters[color] ?? 0) + 1
      state = { ...state, manaLeft: state.manaLeft - 1 }
    }

    if (state.stage === 'pickMana' && state.manaLeft > 0) {
      if (state.colors.length === 1) {
        seat.manaCounters ??= { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
        seat.manaCounters[state.colors[0]] = (seat.manaCounters[state.colors[0]] ?? 0) + state.manaLeft
        state = { ...state, manaLeft: 0 }
      } else {
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: seat.id,
            prompt: `Omnath: choose a mana color (${state.manaLeft} remaining).`,
            options: state.colors.map((c) => ({ value: c, label: c[0].toUpperCase() + c.slice(1) })),
          },
          state,
        }
      }
    }

    const drawn = seat.mainDeck.pop()
    seat.deckCount = seat.mainDeck.length
    if (drawn) {
      seat.handCards.push(drawn)
      seat.handCount = seat.handCards.length
    }
    return undefined
  },
  describe: () => 'look at top card, optionally reveal if 3+ colored symbols to add 3 mana, then put into hand',
})

// ---------------------------------------------------------------------------
// 29. Gandalf, Westward Voyager (#75): Each opponent reveals top card of library.
//     If any shares a card type with the cast spell, copy that spell (choose new
//     targets) and each opponent draws a card. Otherwise, you draw a card.
// ---------------------------------------------------------------------------
const p64dGandalfWestwardVoyager = defineOp({
  op: 'p64dGandalfWestwardVoyager',
  fields: { spellBinding: BINDING_NAME },
  execute(ctx, step) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const spellInfo = ctx.bindings[step.spellBinding]
    const spellStackId = spellInfo?.stackObjectId ?? spellInfo?.cardId ?? ctx.stackObject?.eventSpellStackId
    const stackObj = (ctx.turnState?.stack ?? []).find((s) => s.id === spellStackId)
    const spellTypeLine = stackObj?.cardSnapshot?.type_line
      ?? spellInfo?.typeLine
      ?? ctx.stackObject?.eventSpellTypeLine
      ?? ''
    const opponents = opponentsInTurnOrder(ctx, controller.id)
    let matched = false
    for (const opp of opponents) {
      const top = (opp.mainDeck ?? []).at(-1)
      if (!top) continue
      notePublicReveals(ctx.turnState, opp.id, [top], ctx.events)
      const topTypeLine = top.card_faces?.[0]?.type_line ?? top.type_line ?? ''
      if (cardsShareCardType(spellTypeLine, topTypeLine)) matched = true
    }
    if (matched) {
      if (stackObj) {
        copySpellForRules(ctx.seats, ctx.turnState, ctx.stackObject, {
          sourceStackObjectId: stackObj.id,
          count: 1,
          allowNewTargets: true,
        }, ctx.events)
      }
      if (opponents.length > 0) {
        return { branch: opponents.map((opp) => ({ op: 'draw', players: { seat: opp.id }, amount: 1 })) }
      }
      return undefined
    } else {
      return { branch: [{ op: 'draw', players: { seat: controller.id }, amount: 1 }] }
    }
  },
  describe: () => 'each opponent reveals top card; if any shares a card type with spell, copy it and opponents draw, else you draw',
})

// ---------------------------------------------------------------------------
// 49. Case of the Burning Masks (#40): exile top 3, choose one, may play this turn
// ---------------------------------------------------------------------------
const p64fCaseBurningMasksCrack = defineAdaptedOp({
  op: 'p64fCaseBurningMasksCrack',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined

    let state = resume.state
    if (!state) {
      const deck = controller.mainDeck ?? []
      const count = Math.min(3, deck.length)
      const exiled = count > 0 ? deck.splice(deck.length - count, count).reverse() : []
      controller.deckCount = deck.length
      if (exiled.length === 0) return undefined
      controller.exileCards ??= []
      for (const card of exiled) {
        card.exiledFaceDown = false
        controller.exileCards.push(card)
        ctx.events.push({ type: 'card-exiled', cardId: card.id, seatId: controller.id, cardName: card.name, fromZone: 'library' })
      }
      if (exiled.length === 1) {
        exiled[0].landImpulsePermission = {
          kind: 'play',
          controllerSeatId: controller.id,
          sourceCardId: ctx.stackObject.sourceCardId,
          duration: 'endOfCurrentTurn',
          grantedTurnNumber: ctx.turnState.turnNumber,
        }
        return undefined
      }
      return {
        suspend: {
          stage: 'chosen',
          state: { exiledIds: exiled.map((c) => c.id) },
          decision: {
            kind: 'chooseCards',
            chooserSeatId: controller.id,
            prompt: 'Case of the Burning Masks: choose one of the exiled cards. You may play it this turn.',
            min: 1,
            max: 1,
            cards: exiled.map((c) => ({ cardId: c.id, name: c.name, typeLine: c.type_line, zone: 'exile', ownerSeatId: controller.id })),
          },
        },
      }
    }

    const pickedId = Array.isArray(resume.answer?.cardIds) ? resume.answer.cardIds[0] : state.exiledIds[0]
    const card = (controller.exileCards ?? []).find((c) => c.id === pickedId)
    if (card) {
      card.landImpulsePermission = {
        kind: 'play',
        controllerSeatId: controller.id,
        sourceCardId: ctx.stackObject.sourceCardId,
        duration: 'endOfCurrentTurn',
        grantedTurnNumber: ctx.turnState.turnNumber,
      }
    }
    return undefined
  },
  describe: () => 'exile top 3 cards of library, choose one to play this turn',
})

// ---------------------------------------------------------------------------
// 38. Lethal Throwdown (#76): draw a card if a modified creature was sacrificed to cast this
// ---------------------------------------------------------------------------
const p64fDrawIfSacrificedModified = defineAdaptedOp({
  op: 'p64fDrawIfSacrificedModified',
  fields: {},
  execute(ctx) {
    if (ctx.stackObject?.sacrificedModifiedCreature === true) {
      return { branch: [{ op: 'draw', players: { seat: ctx.stackObject.controllerSeatId }, amount: 1 }] }
    }
    return undefined
  },
  describe: () => 'draw a card if a modified creature was sacrificed as an additional cost',
})

// ---------------------------------------------------------------------------
// 34. Xanathar, Guild Kingpin (#21): grant play top of opponent's library UEOT with any color mana
// ---------------------------------------------------------------------------
const p64fGrantPlayOpponentLibraryTop = defineAdaptedOp({
  op: 'p64fGrantPlayOpponentLibraryTop',
  fields: {
    opponent: PLAYER_REF,
  },
  execute(ctx, step) {
    const opp = resolvePlayer(ctx, step.opponent)
    if (!opp) return undefined
    addPlayerEffect(ctx.turnState, {
      kind: 'playOpponentLibraryTop',
      seatId: ctx.stackObject.controllerSeatId,
      targetSeatId: opp.id,
      anyColorMana: true,
      sourceCardId: ctx.stackObject.sourceCardId,
      expires: 'endOfTurn',
      createdTurnNumber: ctx.turnState.turnNumber,
    })
    return undefined
  },
  describe: () => "grant permission to look at and play top card of opponent's library until end of turn",
})

// ---------------------------------------------------------------------------
// 32. Swat Away (#18): owner of target spell or creature puts it on top or bottom of library
// ---------------------------------------------------------------------------
const p64fOwnerTopOrBottomSpellOrCreature = defineAdaptedOp({
  op: 'p64fOwnerTopOrBottomSpellOrCreature',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const targetCardId = ctx.stackObject?.targetCardId ?? ctx.stackObject?.targets?.[0]?.cardId
    const targetStackId = ctx.stackObject?.targetStackObjectId ?? ctx.stackObject?.targets?.[0]?.stackObjectId
    const permFound = typeof targetCardId === 'string' ? findBattlefieldCard(ctx.seats, targetCardId) : null
    const stackObj = !permFound && typeof targetStackId === 'string'
      ? (ctx.turnState.stack ?? []).find((s) => s.id === targetStackId && s.kind === 'spell')
      : null
    if (!permFound && !stackObj) return undefined

    const card = permFound ? permFound.card : stackObj.cardSnapshot
    const ownerSeatId = Number.isSafeInteger(card?.ownerSeatId)
      ? card.ownerSeatId
      : (permFound ? permFound.seat.id : stackObj.controllerSeatId)
    const owner = ctx.seats.find((s) => s.id === ownerSeatId) ?? ctx.seats[0]
    if (!owner) return undefined

    if (resume.stage !== 'chosen') {
      return {
        suspend: {
          stage: 'chosen',
          decision: {
            kind: 'chooseOption',
            chooserSeatId: owner.id,
            prompt: `Swat Away: put ${card?.name ?? 'the target'} on the top or bottom of your library?`,
            options: [
              { value: 'top', label: 'Top of library' },
              { value: 'bottom', label: 'Bottom of library' },
            ],
          },
        },
      }
    }

    const pos = resume.answer?.value === 'bottom' ? 'bottom' : 'top'
    owner.mainDeck ??= []

    if (permFound) {
      const idx = (permFound.seat.battlefieldCards ?? []).findIndex((c) => c.id === permFound.card.id)
      if (idx !== -1) permFound.seat.battlefieldCards.splice(idx, 1)
      permFound.seat.battlefieldCount = (permFound.seat.battlefieldCards ?? []).length
      if (Array.isArray(ctx.turnState.attackers)) {
        ctx.turnState.attackers = ctx.turnState.attackers.filter((a) => a.cardId !== permFound.card.id)
      }
      if (Array.isArray(ctx.turnState.blockers)) {
        ctx.turnState.blockers = ctx.turnState.blockers.filter((b) => b.cardId !== permFound.card.id && b.attackerId !== permFound.card.id)
      }
      if (permFound.card.isToken !== true) {
        const cleaned = { ...permFound.card }
        delete cleaned.rotation
        delete cleaned.x
        delete cleaned.y
        delete cleaned.damageMarked
        delete cleaned.deathtouchDamageMarked
        delete cleaned.summoningSick
        if (pos === 'top') owner.mainDeck.push(cleaned)
        else owner.mainDeck.unshift(cleaned)
        owner.deckCount = owner.mainDeck.length
      }
      ctx.events.push({ type: 'permanent-put-on-library', cardId: permFound.card.id, seatId: owner.id, position: pos })
    } else if (stackObj) {
      const sIdx = (ctx.turnState.stack ?? []).findIndex((s) => s.id === stackObj.id)
      if (sIdx !== -1) ctx.turnState.stack.splice(sIdx, 1)
      if (stackObj.isCopy !== true && stackObj.cardSnapshot) {
        const cleaned = { ...stackObj.cardSnapshot }
        if (pos === 'top') owner.mainDeck.push(cleaned)
        else owner.mainDeck.unshift(cleaned)
        owner.deckCount = owner.mainDeck.length
      }
      ctx.events.push({ type: 'spell-put-on-library', stackObjectId: stackObj.id, cardId: stackObj.sourceCardId, seatId: owner.id, position: pos })
    }
    return undefined
  },
  describe: () => 'owner of target spell or creature puts it on top or bottom of their library',
})

const p64fSigardasSplendorUpkeep = defineAdaptedOp({
  op: 'p64fSigardasSplendorUpkeep',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller || !Number.isSafeInteger(controller.lifeTotal)) return undefined
    let shouldDraw = resume.state?.phase === 'draw'
    if (!resume.state) {
      const live = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card
      const lki = getSourceLki(ctx)
      const noted = live?.notedLifeTotal ?? lki?.card?.notedLifeTotal
      shouldDraw = Number.isSafeInteger(noted) && controller.lifeTotal >= noted
    }
    if (shouldDraw) {
      const drawRes = runResumableDrawBatch(ctx, [{ seatId: controller.id, amount: 1 }], resume, {
        outerState: { phase: 'draw' },
      })
      if (drawRes.decision) return drawRes
    }
    const live = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card
    if (live && Number.isSafeInteger(controller.lifeTotal)) live.notedLifeTotal = controller.lifeTotal
    return undefined
  },
  describe: () => "Sigarda's Splendor upkeep compare, draw, and re-note life total",
})

// ============================================================================
// #41 Quicksmith Spy: Target artifact you control gains "{T}: Draw a card"
//     for as long as you control this creature.
// ============================================================================
const p65aQuicksmithGrantTapDraw = defineOp({
  op: 'p65aQuicksmithGrantTapDraw',
  fields: { objects: OBJECT_SET },
  execute(ctx, step) {
    const youSeatId = ctx.stackObject.controllerSeatId
    const grantor = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    // CR 611.2b: If you no longer control Quicksmith Spy on resolution, the duration never starts.
    if (!grantor || grantor.seat.id !== youSeatId) return undefined
    const targets = resolveObjects(ctx, step.objects)
    for (const entry of targets) {
      entry.card.p65aWhileYouControlGrantedActivated ??= []
      entry.card.p65aWhileYouControlGrantedActivated.push({
        grantorCardId: grantor.card.id,
        grantorExits: grantor.card.battlefieldExits ?? 0,
        grantorSeatId: youSeatId,
        targetExits: entry.card.battlefieldExits ?? 0,
        ability: {
          kind: 'ruleSequence',
          manaCost: { generic: 0 },
          tapCost: true,
          sacrificeSource: false,
          instructions: [{
            type: 'effectProgram',
            label: 'Draw a card.',
            program: [{ op: 'draw', players: 'you', amount: 1 }],
          }],
        },
      })
    }
    return undefined
  },
})

export const LIBRARY_DRAW_AND_TOP_OPS = [
  exileThreeZonesForFreeCast,
  exileTopHalfRoundedUp,
  gollumRevealAndCheck,
  karnPayManaLookTop,
  moveSpellToLibrary,
  omnathFirstMainReveal,
  p64dGandalfWestwardVoyager,
  p64fCaseBurningMasksCrack,
  p64fDrawIfSacrificedModified,
  p64fGrantPlayOpponentLibraryTop,
  p64fOwnerTopOrBottomSpellOrCreature,
  p64fSigardasSplendorUpkeep,
  p65aQuicksmithGrantTapDraw,
]
