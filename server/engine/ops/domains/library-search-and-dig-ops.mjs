// Comprehensive Rules domain effect operations: library-search-dig.

import { getCardRuleDefinition, getPlayerStatics, isLibrarySearchProhibited } from '../../../card-rules.mjs'
import { abilityLoss, deriveCardCharacteristics, findBattlefieldCard } from '../../../rules-characteristics.mjs'
import { getManaPayment, spendManaPayment } from '../../../rules-mana.mjs'
import { putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import { canSacrificePermanentForRules, sacrificePermanentForRules } from '../../../rules-state.mjs'
import { putCardIntoGraveyard, shuffleLibrary } from '../../../rules-state/graveyard-moves.mjs'
import { moveCardToHand } from '../../../table/card-movement.mjs'
import { shuffleCards, shuffleLibraryForEffect } from '../../../table/library-actions.mjs'
import { getOpponentSearchTopCardsLimit } from '../../domains/zone-and-target-rules.mjs'
import { linkExiledCard } from '../../exile-and-escape-helpers.mjs'
import { BINDING_NAME, PLAYER_REF, resolvePlayer } from '../../refs.mjs'
import { boolean, literal, optional, string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import {
  adaptP64fDecision,
  apnapSeats,
  cardManaValue,
  defineAdaptedOp,
  liveSeatsInTurnOrder,
  normalizeP64fAnswer,
  pickedIds,
  readBoundCardIds,
  slotCardId,
  slotVal,
} from './op-context-helpers.mjs'
import {
  cleanCardForLibrary,
  lookupCardAcrossZones,
  putCardInHand,
  putOntoBattlefieldClean,
  removeFromLibrary,
  shuffleCardsCopy,
} from './op-zone-helpers.mjs'

function cardPrintedPowerToughnessSum(card) {
  const p = Number(card?.power)
  const t = Number(card?.toughness)
  if (!Number.isFinite(p) || !Number.isFinite(t)) return null
  return Math.trunc(p) + Math.trunc(t)
}

function isArtifactCard(card) {
  const front = String(card?.card_faces?.[0]?.type_line ?? card?.type_line ?? '').split('//', 1)[0]
  return /\bArtifact\b/i.test(front)
}

function searchPoolForSeat(ctx, ownerSeat, searcherSeatId) {
  const deck = ownerSeat?.mainDeck ?? []
  if (isLibrarySearchProhibited(ctx.seats, ctx.turnState, searcherSeatId, ctx.stackObject?.controllerSeatId ?? searcherSeatId)) {
    return []
  }
  const limit = getOpponentSearchTopCardsLimit(ctx.seats, ctx.turnState, searcherSeatId, getCardRuleDefinition, abilityLoss)
  if (Number.isSafeInteger(limit) && limit >= 1) {
    return deck.slice(-limit).reverse()
  }
  return [...deck].reverse()
}

// ---------------------------------------------------------------------------
// 19. Celestial Reunion: search library for creature with MV <= X; if additional
//     cost paid and revealed card is chosen type, put onto battlefield instead.
// ---------------------------------------------------------------------------
export const celestialReunionSearch = defineOp({
  op: 'celestialReunionSearch',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const rawX = ctx.stackObject?.xValue ?? ctx.stackObject?.cardSnapshot?.spellXValue
    const xVal = Number.isSafeInteger(rawX) ? rawX : 0
    if (!resume.state) {
      const candidates = (controller.mainDeck ?? []).filter((c) => /\bCreature\b/i.test(c.type_line ?? '') && (c.cmc ?? 0) <= xVal)
      const options = [
        ...candidates.map((c) => ({ value: c.id, label: c.name })),
        { value: '__decline__', label: 'Find nothing' },
      ]
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controller.id,
          prompt: `Search your library for a creature card with mana value ${xVal} or less.`,
          options,
        },
        state: { waiting: true },
      }
    }
    const chosenId = resume.answer?.value
    if (typeof chosenId === 'string' && chosenId !== '__decline__') {
      const idx = (controller.mainDeck ?? []).findIndex((c) => c.id === chosenId)
      if (idx >= 0) {
        const card = controller.mainDeck[idx]
        const paidType = ctx.stackObject?.celestialReunionChosenType
        const matchesType = typeof paidType === 'string' && paidType.length > 0 && (
          new RegExp(`\\b${paidType.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(card.type_line ?? '')
          || (card.keywords ?? []).some((k) => typeof k === 'string' && k.toLowerCase() === 'changeling')
        )
        if (matchesType) {
          controller.mainDeck.splice(idx, 1)
          controller.deckCount = controller.mainDeck.length
          putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, card, ctx.events)
        } else {
          moveCardToHand(ctx.seats, { id: card.id, sourceZone: 'library', sourceSeatId: controller.id, targetSeatId: controller.id })
        }
      }
    }
    // Shuffle controller's library (Fisher-Yates)
    const deck = controller.mainDeck ?? []
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[deck[i], deck[j]] = [deck[j], deck[i]]
    }
    const shuffleEv = { type: 'library-shuffled', seatId: controller.id, bySearch: true }
    Object.defineProperty(shuffleEv, 'sourceControllerSeatId', { value: controller.id, enumerable: false, configurable: true })
    ctx.events.push(shuffleEv)
    return undefined
  },
  describe: () => 'search library for a creature card with MV <= X (onto battlefield if beheld type matches)',
})

// ---------------------------------------------------------------------------
// 3. exchangeHandAndLibrary (Mordenkainen −10)
// ---------------------------------------------------------------------------
export const exchangeHandAndLibrary = defineOp({
  op: 'exchangeHandAndLibrary',
  fields: {
    player: optional(PLAYER_REF),
    shuffle: optional(boolean()),
  },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.player ?? 'you')
    if (!seat) return undefined
    const oldHand = [...(seat.handCards ?? [])]
    const oldDeck = [...(seat.mainDeck ?? [])]
    seat.handCards = oldDeck
    seat.handCount = seat.handCards.length
    seat.mainDeck = oldHand
    seat.deckCount = seat.mainDeck.length
    if (step.shuffle !== false) {
      shuffleLibrary(seat)
    }
    ctx.events.push({ type: 'hand-and-library-exchanged', seatId: seat.id })
    return undefined
  },
  describe: () => 'exchange hand and library, then shuffle',
})

// #15 Blade of the Swarm, #17 Riftsweeper, #18 Time Reaper:
// Put target exiled card on bottom of owner's library or shuffle into owner's library.
export const moveExiledCardToLibrary = defineOp({
  op: 'moveExiledCardToLibrary',
  fields: {
    card: string({ maxLength: 64 }),
    destination: literal('bottom', 'shuffle'),
    bind: optional(BINDING_NAME),
  },
  execute(ctx, step) {
    if (step.bind) ctx.bindings[step.bind] = []
    for (const seat of ctx.seats) {
      const idx = (seat.exileCards ?? []).findIndex((c) => c.id === step.card)
      if (idx === -1) continue
      const [card] = seat.exileCards.splice(idx, 1)
      seat.exileCount = seat.exileCards.length
      const ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id
      const owner = ctx.seats.find((s) => s.id === ownerSeatId) ?? seat
      const cleaned = cleanCardForLibrary(card)
      delete cleaned.exiledFaceDown
      delete cleaned.exiledWithCardId
      delete cleaned.isSuspended
      delete cleaned.landImpulsePermission
      owner.mainDeck ??= []
      if (step.destination === 'bottom') {
        owner.mainDeck.unshift(cleaned)
      } else {
        owner.mainDeck.push(cleaned)
        shuffleLibraryForEffect(owner, ctx.events)
      }
      owner.deckCount = owner.mainDeck.length
      if (step.bind) ctx.bindings[step.bind] = [{ cardId: cleaned.id, seatId: owner.id }]
      return undefined
    }
    return undefined
  },
  describe: (step) => step.destination === 'bottom' ? "put exiled card on bottom of owner's library" : "shuffle exiled card into owner's library",
})

// ---------------------------------------------------------------------------
// 28. Shaun & Rebecca, Agents (#55): Search graveyard, hand, and library for card named X, put onto battlefield, shuffle.
// ---------------------------------------------------------------------------
const p64aSearchMultiZoneNamedToBattlefield = defineOp({
  op: 'p64aSearchMultiZoneNamedToBattlefield',
  decides: true,
  fields: {
    cardName: string({ maxLength: 100 }),
  },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    if (resume?.state) {
      const val = resume.answer?.value ?? resume.answer?.selectedValues?.[0] ?? 'decline'
      if (val !== 'decline') {
        const [zone, cardId] = String(val).split(':')
        let card = null
        if (zone === 'graveyard') {
          const idx = (controller.graveyardCards ?? []).findIndex((c) => c.id === cardId)
          if (idx >= 0) { ;[card] = controller.graveyardCards.splice(idx, 1); controller.graveyardCount = controller.graveyardCards.length }
        } else if (zone === 'hand') {
          const idx = (controller.handCards ?? []).findIndex((c) => c.id === cardId)
          if (idx >= 0) { ;[card] = controller.handCards.splice(idx, 1); controller.handCount = controller.handCards.length }
        } else if (zone === 'library') {
          const idx = (controller.mainDeck ?? []).findIndex((c) => c.id === cardId)
          if (idx >= 0) { ;[card] = controller.mainDeck.splice(idx, 1); controller.libraryCount = controller.mainDeck.length }
        }
        if (card) {
          putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, card, ctx.events, zone)
        }
      }
      if (Array.isArray(controller.mainDeck)) {
        shuffleCards(controller.mainDeck)
        ctx.events.push({ type: 'library-shuffled', seatId: controller.id })
      }
      return undefined
    }
    const wanted = step.cardName.trim().toLowerCase()
    const matches = []
    for (const c of controller.graveyardCards ?? []) {
      if (String(c.name ?? '').trim().toLowerCase() === wanted) matches.push({ cardId: c.id, zone: 'graveyard', name: c.name })
    }
    for (const c of controller.handCards ?? []) {
      if (String(c.name ?? '').trim().toLowerCase() === wanted) matches.push({ cardId: c.id, zone: 'hand', name: c.name })
    }
    // Check library search restriction (Aven Mindcensor / Stranglehold / Opposition Agent).
    const cantSearch = (ctx.seats ?? []).some((s) => (s.battlefieldCards ?? []).some((p) => p.cantSearchLibraries === true))
    if (!cantSearch) {
      for (const c of controller.mainDeck ?? []) {
        if (String(c.name ?? '').trim().toLowerCase() === wanted) matches.push({ cardId: c.id, zone: 'library', name: c.name })
      }
      ctx.events.push({ type: 'library-searched', seatId: controller.id })
    }
    if (matches.length === 0) {
      if (Array.isArray(controller.mainDeck)) {
        shuffleCards(controller.mainDeck)
        ctx.events.push({ type: 'library-shuffled', seatId: controller.id })
      }
      return undefined
    }
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: controller.id,
        prompt: `Put a card named ${step.cardName} onto the battlefield?`,
        options: [
          ...matches.map((m) => ({ value: `${m.zone}:${m.cardId}`, label: `${m.name} (${m.zone})` })),
          { value: 'decline', label: 'Find nothing' },
        ],
      },
      state: {},
    }
  },
})

// ---------------------------------------------------------------------------
// 5. Choco, Seeker of Paradise (#17): Look at top N cards; may put 1 into hand;
//    put any number of land cards among the rest onto the battlefield tapped;
//    put the rest into your graveyard.
// ---------------------------------------------------------------------------
const p64dChocoDig = defineOp({
  op: 'p64dChocoDig',
  decides: true,
  fields: {
    amountBinding: BINDING_NAME,
  },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const phase = resume.state?.phase ?? 'hand'

    if (phase === 'hand' && !resume.state) {
      const rawCount = Number(ctx.bindings[step.amountBinding]?.value ?? ctx.bindings[step.amountBinding] ?? 0)
      const deck = controller.mainDeck ?? []
      const count = Math.min(Math.max(0, rawCount), deck.length)
      if (count === 0) return undefined
      // Pop top `count` cards (top is at the end of mainDeck).
      const looked = []
      for (let i = 0; i < count; i += 1) looked.push(deck.pop())
      controller.libraryCount = deck.length
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: controller.id,
          prompt: 'Choco: You may put one of the looked-at cards into your hand.',
          min: 0,
          max: 1,
          options: looked.map((c) => ({ id: c.id, name: c.name, seatId: controller.id })),
        },
        state: { phase: 'hand', looked },
      }
    }

    if (phase === 'hand') {
      const looked = [...(resume.state.looked ?? [])]
      const pickId = pickedIds(resume.answer)[0] ?? null
      const remaining = []
      for (const card of looked) {
        if (card.id === pickId) {
          putCardInHand(controller, card)
        } else {
          remaining.push(card)
        }
      }
      const landCandidates = remaining.filter((c) => /\bLand\b/i.test(c.card_faces?.[0]?.type_line ?? c.type_line ?? ''))
      if (landCandidates.length > 0) {
        return {
          decision: {
            type: 'chooseObjects',
            chooserSeatId: controller.id,
            prompt: 'Choco: Choose any number of land cards to put onto the battlefield tapped.',
            min: 0,
            max: landCandidates.length,
            options: landCandidates.map((c) => ({ id: c.id, name: c.name, seatId: controller.id })),
          },
          state: { phase: 'lands', remaining },
        }
      }
      for (const card of remaining) {
        putCardIntoGraveyard(controller, card, { from: 'library', seats: ctx.seats, turnState: ctx.turnState })
      }
      return undefined
    }

    // phase === 'lands'
    const remaining = [...(resume.state.remaining ?? [])]
    const chosenLandIds = new Set(pickedIds(resume.answer))
    for (const card of remaining) {
      if (chosenLandIds.has(card.id) && /\bLand\b/i.test(card.card_faces?.[0]?.type_line ?? card.type_line ?? '')) {
        const entered = putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, card, ctx.events, 'library')
        if (entered.ok && entered.entered) {
          card.rotation = 90
        } else {
          putCardIntoGraveyard(controller, card, { from: 'library', seats: ctx.seats, turnState: ctx.turnState })
        }
      } else {
        putCardIntoGraveyard(controller, card, { from: 'library', seats: ctx.seats, turnState: ctx.turnState })
      }
    }
    return undefined
  },
  describe: () => 'look at top cards, optionally put one into hand, any number of lands tapped, rest to graveyard',
})

// ---------------------------------------------------------------------------
// 18. Mimeofacture (#32): Search target permanent's controller's library for
//     card with same name, put onto BF under your control, shuffle.
// ---------------------------------------------------------------------------
const p64eMimeofacture = defineOp({
  op: 'p64eMimeofacture',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    if (resume?.state) {
      const targetOwner = ctx.seats.find((s) => s.id === resume.state.ownerSeatId && !s.isEliminated)
      if (!targetOwner) return undefined
      const chosenId = resume.answer?.selectedValues?.[0] ?? resume.answer?.cardIds?.[0] ?? null
      if (chosenId) {
        const card = removeFromLibrary(targetOwner, chosenId)
        if (card) {
          card.ownerSeatId = targetOwner.id
          if (!putOntoBattlefieldClean(ctx, card, controller, 'library')) {
            targetOwner.mainDeck.push(card)
          }
        }
      }
      targetOwner.mainDeck = shuffleCardsCopy(targetOwner.mainDeck)
      targetOwner.deckCount = targetOwner.mainDeck.length
      return undefined
    }
    const target = findBattlefieldCard(ctx.seats, slotCardId(ctx))
    if (!target) return undefined
    const targetOwner = target.seat
    const targetName = String(target.card.name ?? '').toLocaleLowerCase('en')
    const pool = searchPoolForSeat(ctx, targetOwner, controller.id)
    const matches = pool.filter((c) => String(c.name ?? '').toLocaleLowerCase('en') === targetName)
    if (matches.length === 0) {
      targetOwner.mainDeck = shuffleCardsCopy(targetOwner.mainDeck)
      targetOwner.deckCount = targetOwner.mainDeck.length
      return undefined
    }
    return {
      decision: {
        type: 'chooseObjects',
        chooserSeatId: controller.id,
        prompt: `Mimeofacture: you may put a card named ${target.card.name} from Seat ${targetOwner.id}'s library onto the battlefield under your control.`,
        min: 0,
        max: 1,
        options: matches.map((c) => ({ id: c.id, name: String(c.name ?? 'Card').slice(0, 200), seatId: c.ownerSeatId ?? ctx.stackObject.controllerSeatId ?? 1 })),
      },
      state: { ownerSeatId: targetOwner.id },
    }
  },
  describe: () => 'Mimeofacture search opponent library for same-named card',
})

// ---------------------------------------------------------------------------
// 31. Transmute Artifact (#59): Sac an artifact; if do, search library for
//     artifact; if MV <= sac MV -> BF; else may pay {X} diff -> BF else -> GY; shuffle.
// ---------------------------------------------------------------------------
const p64eTransmuteArtifact = defineOp({
  op: 'p64eTransmuteArtifact',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat) return undefined
    const phase = resume?.state?.phase ?? 'sac'
    if (phase === 'sac') {
      const arts = (seat.battlefieldCards ?? []).filter((p) => {
        const ch = deriveCardCharacteristics(p, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        return /\bArtifact\b/i.test(String(ch?.typeLine ?? p.type_line ?? ''))
          && canSacrificePermanentForRules(ctx.seats, p.id)
      })
      if (arts.length === 0) return undefined
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: seat.id,
          prompt: 'Transmute Artifact: sacrifice an artifact.',
          min: 1,
          max: 1,
          options: arts.map((p) => ({ id: p.id, name: String(p.name ?? 'Card').slice(0, 200), seatId: p.ownerSeatId ?? ctx.stackObject.controllerSeatId ?? 1 })),
        },
        state: { phase: 'search' },
      }
    }
    if (phase === 'search') {
      const sacId = resume.answer?.selectedValues?.[0] ?? resume.answer?.cardIds?.[0]
      const live = findBattlefieldCard(ctx.seats, sacId)
      if (!live) return undefined
      const sacMv = cardManaValue(live.card)
      const sac = sacrificePermanentForRules(ctx.seats, ctx.turnState, sacId)
      if (sac?.event) ctx.events.push(sac.event)
      const pool = searchPoolForSeat(ctx, seat, seat.id).filter(isArtifactCard)
      if (pool.length === 0) {
        seat.mainDeck = shuffleCardsCopy(seat.mainDeck)
        seat.deckCount = seat.mainDeck.length
        return undefined
      }
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: seat.id,
          prompt: `Transmute Artifact (sacrificed MV ${sacMv}): search your library for an artifact card.`,
          min: 0,
          max: 1,
          options: pool.map((c) => ({ id: c.id, name: `${c.name} (MV ${cardManaValue(c)})`.slice(0, 200), seatId: c.ownerSeatId ?? ctx.stackObject.controllerSeatId ?? 1 })),
        },
        state: { phase: 'found', sacMv },
      }
    }
    if (phase === 'found') {
      const foundId = resume.answer?.selectedValues?.[0] ?? resume.answer?.cardIds?.[0]
      if (!foundId) {
        seat.mainDeck = shuffleCardsCopy(seat.mainDeck)
        seat.deckCount = seat.mainDeck.length
        return undefined
      }
      const card = removeFromLibrary(seat, foundId)
      if (!card) {
        seat.mainDeck = shuffleCardsCopy(seat.mainDeck)
        seat.deckCount = seat.mainDeck.length
        return undefined
      }
      const diff = cardManaValue(card) - resume.state.sacMv
      if (diff <= 0) {
        if (!putOntoBattlefieldClean(ctx, card, seat, 'library')) {
          seat.mainDeck.push(card)
        }
        seat.mainDeck = shuffleCardsCopy(seat.mainDeck)
        seat.deckCount = seat.mainDeck.length
        return undefined
      }
      // Put temporarily in exile/holding or pass in state while asking to pay {diff}
      const payable = Boolean(getManaPayment(seat, { generic: diff }))
      if (!payable) {
        putCardIntoGraveyard(seat, card, { from: 'library', seats: ctx.seats, turnState: ctx.turnState })
        seat.mainDeck = shuffleCardsCopy(seat.mainDeck)
        seat.deckCount = seat.mainDeck.length
        return undefined
      }
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: seat.id,
          prompt: `Transmute Artifact: pay {${diff}} to put ${card.name} onto the battlefield? (Otherwise it goes to your graveyard.)`,
          options: [
            { value: 'pay', label: `Pay {${diff}}` },
            { value: 'decline', label: 'Put into graveyard' },
          ],
        },
        state: { phase: 'payDiff', card, diff },
      }
    }
    const { card, diff } = resume.state
    const choice = resume.answer?.value ?? resume.answer?.selectedValues?.[0]
    if (choice === 'pay') {
      const pay = getManaPayment(seat, { generic: diff })
      if (pay) {
        spendManaPayment(seat, pay)
        if (!putOntoBattlefieldClean(ctx, card, seat, 'library')) {
          seat.mainDeck.push(card)
        }
      } else {
        putCardIntoGraveyard(seat, card, { from: 'library', seats: ctx.seats, turnState: ctx.turnState })
      }
    } else {
      putCardIntoGraveyard(seat, card, { from: 'library', seats: ctx.seats, turnState: ctx.turnState })
    }
    seat.mainDeck = shuffleCardsCopy(seat.mainDeck)
    seat.deckCount = seat.mainDeck.length
    return undefined
  },
  describe: () => 'Transmute Artifact sacrifice, search, pay MV difference or graveyard, shuffle',
})

// ---------------------------------------------------------------------------
// 17. Worldpurge (#29): Return all permanents to owners' hands. Each player
//     chooses up to 7 cards in hand, shuffles rest into library. Lose all unspent mana.
// ---------------------------------------------------------------------------
const p64eWorldpurge = defineOp({
  op: 'p64eWorldpurge',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const state = resume?.state ?? {
      bounced: false,
      order: apnapSeats(ctx).map((s) => s.id),
      index: 0,
    }
    if (!state.bounced) {
      for (const s of ctx.seats) {
        const cards = [...(s.battlefieldCards ?? [])]
        for (const c of cards) {
          const idx = s.battlefieldCards.findIndex((x) => x.id === c.id)
          if (idx < 0) continue
          s.battlefieldCards.splice(idx, 1)
          s.battlefieldCount = s.battlefieldCards.length
          if (c.isToken === true) continue
          const owner = ctx.seats.find((o) => o.id === (c.ownerSeatId ?? s.id)) ?? s
          owner.handCards.push(c)
          owner.handCount = owner.handCards.length
        }
      }
      state.bounced = true
    } else {
      const seatId = state.order[state.index]
      const seat = ctx.seats.find((s) => s.id === seatId && !s.isEliminated)
      if (seat) {
        const keepIds = new Set((resume.answer?.selectedValues ?? resume.answer?.cardIds ?? []).slice(0, 7))
        const keep = []
        const rest = []
        for (const c of seat.handCards ?? []) {
          if (keepIds.has(c.id)) keep.push(c)
          else rest.push(c)
        }
        seat.handCards = keep
        seat.handCount = keep.length
        if (rest.length > 0) {
          seat.mainDeck.push(...rest)
        }
        seat.mainDeck = shuffleCardsCopy(seat.mainDeck)
        seat.deckCount = seat.mainDeck.length
      }
      state.index += 1
    }
    while (state.index < state.order.length) {
      const seatId = state.order[state.index]
      const seat = ctx.seats.find((s) => s.id === seatId && !s.isEliminated)
      if (seat && (seat.handCards ?? []).length > 0) {
        return {
          decision: {
            type: 'chooseObjects',
            chooserSeatId: seat.id,
            prompt: 'Worldpurge: choose up to seven cards in your hand to keep (the rest are shuffled into your library).',
            min: 0,
            max: Math.min(7, seat.handCards.length),
            options: seat.handCards.map((c) => ({ id: c.id, name: String(c.name ?? 'Card').slice(0, 200), seatId: c.ownerSeatId ?? ctx.stackObject.controllerSeatId ?? 1 })),
          },
          state,
        }
      }
      if (seat) {
        seat.mainDeck = shuffleCardsCopy(seat.mainDeck)
        seat.deckCount = seat.mainDeck.length
      }
      state.index += 1
    }
    // Each player loses all unspent mana
    for (const s of ctx.seats) {
      if (s.manaCounters) {
        s.manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      }
      if (s.restrictedManaCounters) s.restrictedManaCounters = {}
      if (s.landManaProvenance) s.landManaProvenance = []
    }
    return undefined
  },
  describe: () => 'Worldpurge bounce all, keep up to 7, shuffle rest, empty all mana',
})

// ---------------------------------------------------------------------------
// 50. Scholarship Sponsor (#55): each player with fewer lands than max searches for up to difference basic lands
// ---------------------------------------------------------------------------
const p64fScholarshipSponsor = defineAdaptedOp({
  op: 'p64fScholarshipSponsor',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined

    let state = resume.state
    if (!state) {
      const ordered = liveSeatsInTurnOrder(ctx.seats, ctx.turnState, controller.id)
      const landCounts = new Map()
      let maxLands = 0
      for (const s of ordered) {
        const cnt = (s.battlefieldCards ?? []).filter((c) =>
          /\bLand\b/i.test(String(deriveCardCharacteristics(c, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState).typeLine ?? c.type_line ?? '').split(/\s+[—-]/, 1)[0])).length
        landCounts.set(s.id, cnt)
        if (cnt > maxLands) maxLands = cnt
      }
      const plan = ordered
        .map((s) => ({ seatId: s.id, diff: maxLands - (landCounts.get(s.id) ?? 0) }))
        .filter((e) => e.diff > 0)
      if (plan.length === 0) return undefined
      state = { plan, idx: 0 }
    } else if (resume.stage === 'picked') {
      const entry = state.plan[state.idx]
      const seat = ctx.seats.find((s) => s.id === entry.seatId && !s.isEliminated)
      if (seat) {
        const pickedIds = Array.isArray(resume.answer?.cardIds) ? resume.answer.cardIds.slice(0, entry.diff) : []
        for (const cid of pickedIds) {
          const i = (seat.mainDeck ?? []).findIndex((c) => c.id === cid)
          if (i === -1) continue
          const [card] = seat.mainDeck.splice(i, 1)
          const res = putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, seat, card, ctx.events, 'library')
          if (res?.entered !== false) card.rotation = 90
        }
        if (Array.isArray(seat.mainDeck) && seat.mainDeck.length > 1) shuffleCards(seat.mainDeck)
        seat.deckCount = (seat.mainDeck ?? []).length
        ctx.events.push({ type: 'library-shuffled', seatId: seat.id })
      }
      state.idx += 1
    }

    while (state.idx < state.plan.length) {
      const entry = state.plan[state.idx]
      const seat = ctx.seats.find((s) => s.id === entry.seatId && !s.isEliminated)
      if (!seat || getPlayerStatics(ctx.seats, ctx.turnState, seat.id).cantSearchLibraries === true) {
        state.idx += 1
        continue
      }
      const basics = (seat.mainDeck ?? []).filter((c) => {
        const tl = String(c.type_line ?? '')
        return /\bBasic\b/i.test(tl) && /\bLand\b/i.test(tl)
      })
      return {
        suspend: {
          stage: 'picked',
          state,
          decision: {
            kind: 'chooseCards',
            chooserSeatId: seat.id,
            prompt: `Scholarship Sponsor: search your library for up to ${entry.diff} basic land card(s) to put onto the battlefield tapped.`,
            min: 0,
            max: Math.min(entry.diff, basics.length),
            cards: basics.map((c) => ({ cardId: c.id, name: c.name, typeLine: c.type_line, zone: 'library', ownerSeatId: seat.id })),
            optional: true,
          },
        },
      }
    }
    return undefined
  },
  describe: () => 'Scholarship Sponsor basic-land catch-up search for each player behind in lands',
})

// ---------------------------------------------------------------------------
// 3. Wild Pair (#20): search library for creature card with same total P+T
// ---------------------------------------------------------------------------
const p64fWildPairSearch = defineAdaptedOp({
  op: 'p64fWildPairSearch',
  decides: true,
  fields: {
    entering: BINDING_NAME,
  },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const ids = readBoundCardIds(ctx, step.entering)
    const enteringId = ids[0]
    if (!enteringId) return undefined

    let totalPt = null
    const live = findBattlefieldCard(ctx.seats, enteringId)
    if (live) {
      const chars = deriveCardCharacteristics(live.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      if (Number.isSafeInteger(chars.power) && Number.isSafeInteger(chars.toughness)) {
        totalPt = chars.power + chars.toughness
      }
    } else {
      const lki = (ctx.turnState?.lastKnownInformation ?? []).findLast((e) => e.cardId === enteringId)
      if (lki && Number.isSafeInteger(lki.power) && Number.isSafeInteger(lki.toughness)) {
        totalPt = lki.power + lki.toughness
      } else if (lki?.card) {
        totalPt = cardPrintedPowerToughnessSum(lki.card)
      }
    }
    if (!Number.isSafeInteger(totalPt)) return undefined

    const cantSearch = getPlayerStatics(ctx.seats, ctx.turnState, controller.id).cantSearchLibraries === true
    if (cantSearch) return undefined

    if (resume.stage !== 'chosen') {
      const matches = (controller.mainDeck ?? []).filter((c) => {
        if (!/\bCreature\b/i.test(String(c?.type_line ?? '').split('//', 1)[0])) return false
        const sum = cardPrintedPowerToughnessSum(c)
        return sum !== null && sum === totalPt
      })
      return {
        suspend: {
          stage: 'chosen',
          decision: {
            kind: 'chooseCards',
            chooserSeatId: controller.id,
            prompt: `Wild Pair: you may search your library for a creature card with total power and toughness ${totalPt} and put it onto the battlefield.`,
            min: 0,
            max: 1,
            cards: matches.map((c) => ({ cardId: c.id, name: c.name, typeLine: c.type_line, zone: 'library', ownerSeatId: controller.id })),
            optional: true,
          },
        },
      }
    }

    const pickedIds = Array.isArray(resume.answer?.cardIds) ? resume.answer.cardIds : []
    if (pickedIds.length > 0) {
      const idx = (controller.mainDeck ?? []).findIndex((c) => c.id === pickedIds[0])
      if (idx !== -1) {
        const [card] = controller.mainDeck.splice(idx, 1)
        controller.deckCount = controller.mainDeck.length
        putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, card, ctx.events, 'library')
      }
    }
    if (Array.isArray(controller.mainDeck) && controller.mainDeck.length > 1) {
      shuffleCards(controller.mainDeck)
    }
    ctx.events.push({ type: 'library-shuffled', seatId: controller.id })
    return undefined
  },
  describe: () => 'Wild Pair search for creature with matching total power and toughness',
})

export const LIBRARY_SEARCH_AND_DIG_OPS = [
  celestialReunionSearch,
  exchangeHandAndLibrary,
  moveExiledCardToLibrary,
  p64aSearchMultiZoneNamedToBattlefield,
  p64dChocoDig,
  p64eMimeofacture,
  p64eTransmuteArtifact,
  p64eWorldpurge,
  p64fScholarshipSponsor,
  p64fWildPairSearch,
]
