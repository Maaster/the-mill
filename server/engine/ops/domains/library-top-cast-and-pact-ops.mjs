// Comprehensive Rules domain effect operations: library-draw-mill.

import { putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import { getRuntimeArray } from '../../../rules-state.mjs'
import { putCardsIntoGraveyard } from '../../../rules-state/graveyard-moves.mjs'
import { moveCardToExile, moveCardToHand } from '../../../table/card-movement.mjs'
import { evaluateQuantity, QUANTITY } from '../../quantities.mjs'
import { BINDING_NAME, PLAYER_REF, resolvePlayer } from '../../refs.mjs'
import { integer } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import { cardManaValue, readBoundCardIds, readBoundNumber } from './op-context-helpers.mjs'

// #9 Sanity Grinding: Chroma — reveal top 10, count {U} symbols in their mana costs, target opp mills that many, put revealed on bottom.
function countBlueManaSymbols(manaCost) {
  if (typeof manaCost !== 'string' || !manaCost) return 0
  const matches = manaCost.match(/\{[^}]+\}/g) ?? []
  let count = 0
  for (const sym of matches) {
    const inner = sym.slice(1, -1).toUpperCase()
    if (inner === 'U' || inner.split('/').includes('U')) count += 1
  }
  return count
}

// ---------------------------------------------------------------------------
// 16. #48 Tainted Pact: iterative exile top until duplicate name or taken to hand
// ---------------------------------------------------------------------------
const p65fTaintedPactExileStep = defineOp({
  op: 'p65fTaintedPactExileStep',
  fields: {
    bindCard: BINDING_NAME,
    bindCanTake: BINDING_NAME,
    bindDone: BINDING_NAME,
  },
  execute(ctx, step) {
    if (readBoundNumber(ctx, step.bindDone) === 1) {
      ctx.bindings[step.bindCanTake] = { value: 0 }
      return undefined
    }
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat || !Array.isArray(seat.mainDeck) || seat.mainDeck.length === 0) {
      ctx.bindings[step.bindDone] = { value: 1 }
      ctx.bindings[step.bindCanTake] = { value: 0 }
      return undefined
    }
    const topCard = seat.mainDeck[seat.mainDeck.length - 1]
    const moved = moveCardToExile(ctx.seats, {
      id: topCard.id,
      sourceZone: 'library',
      sourceSeatId: seat.id,
      targetSeatId: seat.id,
    })
    if (!moved.ok) {
      ctx.bindings[step.bindDone] = { value: 1 }
      ctx.bindings[step.bindCanTake] = { value: 0 }
      return undefined
    }
    ctx.events.push({ type: 'card-exiled', seatId: seat.id, cardId: topCard.id, cardName: topCard.name, reason: 'effect' })
    const seen = ctx.bindings.__taintedNames instanceof Set ? ctx.bindings.__taintedNames : new Set()
    ctx.bindings.__taintedNames = seen
    const nameKey = String(topCard.name ?? '').toLocaleLowerCase('en')
    const duplicate = nameKey.length > 0 && seen.has(nameKey)
    if (nameKey.length > 0) seen.add(nameKey)
    ctx.bindings[step.bindCard] = { cardId: topCard.id, seatId: seat.id }
    if (duplicate) {
      ctx.bindings[step.bindDone] = { value: 1 }
      ctx.bindings[step.bindCanTake] = { value: 0 }
    } else {
      ctx.bindings[step.bindCanTake] = { value: 1 }
    }
    return undefined
  },
  describe: () => 'exile top card for Tainted Pact and check for duplicate name',
})

// ---------------------------------------------------------------------------
// 17. #54 Threats Undetected: iterative different-power creature search & split
// ---------------------------------------------------------------------------
const p65fThreatsBindNext = defineOp({
  op: 'p65fThreatsBindNext',
  fields: {
    foundFrom: BINDING_NAME,
    bindCandidates: BINDING_NAME,
  },
  execute(ctx, step) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat) { ctx.bindings[step.bindCandidates] = []; return undefined }
    const foundIds = new Set(readBoundCardIds(ctx, step.foundFrom))
    const usedPowers = new Set()
    for (const card of seat.mainDeck ?? []) {
      if (foundIds.has(card.id)) {
        const p = Number.parseInt(String(card.power ?? card.card_faces?.[0]?.power ?? '0'), 10)
        usedPowers.add(Number.isFinite(p) ? p : 0)
      }
    }
    const candidates = []
    for (const card of seat.mainDeck ?? []) {
      if (foundIds.has(card.id)) continue
      const front = String(card.type_line ?? '').split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0]
      if (!/\bCreature\b/i.test(front)) continue
      const p = Number.parseInt(String(card.power ?? card.card_faces?.[0]?.power ?? '0'), 10)
      const normP = Number.isFinite(p) ? p : 0
      if (usedPowers.has(normP)) continue
      candidates.push({ cardId: card.id, seatId: seat.id })
    }
    ctx.bindings[step.bindCandidates] = candidates
    return undefined
  },
  describe: () => 'find library creature cards with unused powers',
})

// ---------------------------------------------------------------------------
// 27. #81 Triple Triad: each player exiles top card; grant free play until EOT
//     on controller's own card and every other card with lesser MV
// ---------------------------------------------------------------------------
const p65fTripleTriadUpkeep = defineOp({
  op: 'p65fTripleTriadUpkeep',
  fields: {},
  execute(ctx) {
    const controllerSeatId = ctx.stackObject.controllerSeatId
    const exiled = []
    let ownCard = null
    for (const seat of ctx.seats) {
      if (seat.isEliminated || !Array.isArray(seat.mainDeck) || seat.mainDeck.length === 0) continue
      const top = seat.mainDeck[seat.mainDeck.length - 1]
      const moved = moveCardToExile(ctx.seats, {
        id: top.id,
        sourceZone: 'library',
        sourceSeatId: seat.id,
        targetSeatId: seat.id,
      })
      if (!moved.ok) continue
      top.ownerSeatId = Number.isSafeInteger(top.ownerSeatId) ? top.ownerSeatId : seat.id
      ctx.events.push({ type: 'card-exiled', seatId: seat.id, cardId: top.id, cardName: top.name, reason: 'effect' })
      exiled.push({ card: top, seat })
      if (top.ownerSeatId === controllerSeatId) ownCard = top
    }
    if (!ownCard) return undefined
    const ownMv = cardManaValue(ownCard)
    for (const { card } of exiled) {
      if (card.id === ownCard.id || cardManaValue(card) < ownMv) {
        card.landImpulsePermission = {
          controllerSeatId,
          sourceCardId: ctx.stackObject.sourceCardId,
          kind: 'play',
          duration: 'endOfCurrentTurn',
          grantedAtTurnNumber: ctx.turnState.turnNumber,
          free: true,
        }
      }
    }
    return undefined
  },
  describe: () => 'exile top card of each library and grant free play for own and lesser-MV cards',
})

// ---------------------------------------------------------------------------
// 35. #66 Ziatora's Envoy: cast top card from library without paying mana cost
// ---------------------------------------------------------------------------
const p65fZiatoraCastTopFree = defineOp({
  op: 'p65fZiatoraCastTopFree',
  fields: { cardFrom: BINDING_NAME },
  execute(ctx, step) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const [cardId] = readBoundCardIds(ctx, step.cardFrom)
    if (!seat || !cardId) return undefined
    const card = (seat.mainDeck ?? []).find((c) => c.id === cardId)
    if (!card) return undefined
    // Grant free cast offer from library top on this turn (handled by castSpell sourceZone: 'effect' or 'libraryTop')
    card.landImpulsePermission = {
      controllerSeatId: seat.id,
      sourceCardId: ctx.stackObject.sourceCardId,
      kind: 'castNonland',
      duration: 'endOfCurrentTurn',
      grantedAtTurnNumber: ctx.turnState.turnNumber,
      free: true,
    }
    const list = getRuntimeArray(ctx.turnState, 'effectCastOffers')
    list.push({
      seatId: seat.id,
      controllerSeatId: seat.id,
      zone: 'library',
      cardId: card.id,
      free: true,
      sourceCardId: ctx.stackObject.sourceCardId,
      turnNumber: ctx.turnState.turnNumber,
    })
    return undefined
  },
  describe: () => 'allow casting top card of library without paying its mana cost',
})

// ---------------------------------------------------------------------------
// 28. #66 Ziatora's Envoy: look at top card, check land play or free spell <= damage, or put to hand
// ---------------------------------------------------------------------------
const p65fZiatoraInspectTop = defineOp({
  op: 'p65fZiatoraInspectTop',
  fields: {
    damageAmount: QUANTITY,
    bindTop: BINDING_NAME,
    bindMode: BINDING_NAME, // 'none' | 'land' | 'spell' | 'handOnly'
  },
  execute(ctx, step) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat || !Array.isArray(seat.mainDeck) || seat.mainDeck.length === 0) {
      ctx.bindings[step.bindMode] = { value: 'none' }
      return undefined
    }
    const top = seat.mainDeck[seat.mainDeck.length - 1]
    ctx.bindings[step.bindTop] = { cardId: top.id, seatId: seat.id }
    const front = String(top.type_line ?? '').split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0]
    const isLand = /\bLand\b/i.test(front)
    if (isLand) {
      const isActiveTurn = ctx.turnState.activeSeatId === seat.id
      const landsPlayed = ctx.turnState.landsPlayedThisTurnBySeatId?.[seat.id] ?? 0
      const landLimit = 1 + (ctx.turnState.extraLandPlaysThisTurnBySeatId?.[seat.id] ?? 0)
      ctx.bindings[step.bindMode] = { value: isActiveTurn && landsPlayed < landLimit ? 'land' : 'handOnly' }
      return undefined
    }
    const dmg = evaluateQuantity(ctx, step.damageAmount)
    const mv = cardManaValue(top)
    ctx.bindings[step.bindMode] = { value: mv <= dmg ? 'spell' : 'handOnly' }
    return undefined
  },
  describe: () => 'look at top card of library for Ziatora\'s Envoy',
})

const p65fZiatoraPlayTopLand = defineOp({
  op: 'p65fZiatoraPlayTopLand',
  fields: { cardFrom: BINDING_NAME },
  execute(ctx, step) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const [cardId] = readBoundCardIds(ctx, step.cardFrom)
    if (!seat || !cardId) return undefined
    const idx = (seat.mainDeck ?? []).findIndex((c) => c.id === cardId)
    if (idx < 0) return undefined
    const [card] = seat.mainDeck.splice(idx, 1)
    seat.libraryCount = seat.mainDeck.length
    seat.deckCount = seat.mainDeck.length
    putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, seat, card, ctx.events, 'library')
    ctx.turnState.landsPlayedThisTurnBySeatId ??= {}
    ctx.turnState.landsPlayedThisTurnBySeatId[seat.id] = (ctx.turnState.landsPlayedThisTurnBySeatId[seat.id] ?? 0) + 1
    ctx.events.push({ type: 'land-played', seatId: seat.id, cardId: card.id, cardName: card.name })
    return undefined
  },
  describe: () => 'play top land from library',
})

// ---------------------------------------------------------------------------
// 17. returnTwoLinkedExileRestBottom (Vault 13 Chapter III)
// ---------------------------------------------------------------------------
export const returnTwoLinkedExileRestBottom = defineOp({
  op: 'returnTwoLinkedExileRestBottom',
  decides: true,
  fields: {
    count: integer({ min: 1, max: 10 }),
  },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const sourceId = ctx.stackObject.sourceCardId
    const linked = []
    for (const seat of ctx.seats) {
      for (const card of seat.exileCards ?? []) {
        if (card.exiledWithCardId === sourceId) linked.push({ card, seat })
      }
    }
    if (linked.length === 0) return undefined

    let returnIds = null
    if (resume.answer) {
      returnIds = new Set(resume.answer.cardIds ?? [])
    } else if (linked.length <= step.count) {
      returnIds = new Set(linked.map((e) => e.card.id))
    } else {
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: controller.id,
          prompt: `Choose ${step.count} cards exiled with this Saga to return to the battlefield under their owners' control.`,
          min: step.count,
          max: step.count,
          options: linked.map(({ card, seat }) => ({ id: card.id, name: card.name, seatId: seat.id })),
        },
        state: {},
      }
    }

    for (const { card, seat } of linked) {
      const idx = (seat.exileCards ?? []).indexOf(card)
      if (idx < 0) continue
      seat.exileCards.splice(idx, 1)
      seat.exileCount = seat.exileCards.length
      delete card.exiledWithCardId
      delete card.exiledWithSourceExits
      const owner = ctx.seats.find((s) => s.id === (card.ownerSeatId ?? seat.id)) ?? seat
      if (returnIds.has(card.id)) {
        putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, owner, card, ctx.events, 'exile')
      } else {
        owner.mainDeck ??= []
        owner.mainDeck.unshift(card)
        owner.deckCount = owner.mainDeck.length
      }
    }
    return undefined
  },
  describe: () => 'return chosen linked exiled cards to the battlefield and put the rest on bottom of libraries',
})

export const sanityGrindingResolve = defineOp({
  op: 'sanityGrindingResolve',
  fields: {
    targetOpponent: PLAYER_REF,
  },
  execute(ctx, step) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const opp = resolvePlayer(ctx, step.targetOpponent)
    if (!controller || !Array.isArray(controller.mainDeck)) return undefined
    const deck = controller.mainDeck
    const count = Math.min(10, deck.length)
    const revealed = deck.splice(deck.length - count, count).reverse()
    controller.deckCount = deck.length
    if (revealed.length > 0) {
      ctx.events.push({
        type: 'cards-revealed',
        seatId: controller.id,
        cardIds: revealed.map((c) => c.id),
        cardNames: revealed.map((c) => c.name),
      })
    }
    const blueSymbols = revealed.reduce((sum, card) => sum + countBlueManaSymbols(card.mana_cost), 0)
    if (opp && blueSymbols > 0 && Array.isArray(opp.mainDeck)) {
      const millCount = Math.min(blueSymbols, opp.mainDeck.length)
      if (millCount > 0) {
        const milled = opp.mainDeck.splice(opp.mainDeck.length - millCount, millCount).reverse()
        opp.deckCount = opp.mainDeck.length
        putCardsIntoGraveyard(opp, milled, { from: 'library', turnState: ctx.turnState, seats: ctx.seats, events: ctx.events })
        ctx.events.push({
          type: 'cards-milled',
          seatId: opp.id,
          amount: milled.length,
          cardIds: milled.map((c) => c.id),
          cardNames: milled.map((c) => c.name),
        })
      }
    }
    if (revealed.length > 0) {
      deck.unshift(...revealed.reverse())
      controller.deckCount = deck.length
    }
    return undefined
  },
  describe: () => 'reveal top 10, mill for blue chroma, put on bottom',
})

export const LIBRARY_TOP_CAST_AND_PACT_OPS = [
  p65fTaintedPactExileStep,
  p65fThreatsBindNext,
  p65fTripleTriadUpkeep,
  p65fZiatoraCastTopFree,
  p65fZiatoraInspectTop,
  p65fZiatoraPlayTopLand,
  returnTwoLinkedExileRestBottom,
  sanityGrindingResolve,
]
