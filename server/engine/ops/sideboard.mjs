// Reusable effect-engine operations for "outside the game" (sideboard, CR 400.11),
// Wish effects, and Learn (CR 701.48a) including graveyard learn-replacement
// abilities (e.g. Retriever Phoenix).

import { getCardRuleDefinition, isLibrarySearchProhibited } from '../../card-rules.mjs'
import { putCardIntoGraveyard } from '../../rules-state/graveyard-moves.mjs'
import { shuffleLibraryForEffect } from '../../table/library-actions.mjs'
import { addPlayerEffect } from '../../rules-state/player-effects.mjs'
import { putPermanentCardOntoBattlefield } from '../../rules-permanents.mjs'
import { isFaceDownInExile } from '../exile-and-escape-helpers.mjs'
import { OBJECT_FILTER, matchesObject } from '../filters.mjs'
import { BINDING_NAME, PLAYER_REF, resolvePlayer } from '../refs.mjs'
import { arrayOf, boolean, integer, literal, optional, string } from '../schema.mjs'
import { getSeatSideboardCards, removeSeatSideboardCard } from '../sideboard.mjs'
import { defineOp } from './define.mjs'

const OUTSIDE_ZONE = literal('sideboard', 'exile', 'library', 'graveyard')
const ZONE_LABELS = {
  sideboard: 'outside the game',
  exile: 'exile',
  library: 'library',
  graveyard: 'graveyard',
}

function ownedBySeat(card, seatId) {
  return card && card.isToken !== true && (card.ownerSeatId === undefined || card.ownerSeatId === seatId)
}

function collectZoneCandidates(ctx, seat, zones, where) {
  const searchProhibited = zones.includes('library')
    && isLibrarySearchProhibited(ctx.seats, ctx.turnState, seat.id)
  const candidates = []
  const seen = new Set()
  const add = (card, zone) => {
    if (!card || typeof card.id !== 'string' || seen.has(card.id)) return
    if (!ownedBySeat(card, seat.id)) return
    if (zone === 'exile' && isFaceDownInExile(card)) return
    if (where && !matchesObject(ctx, card, seat, where)) return
    seen.add(card.id)
    candidates.push({ card, seat, zone })
  }
  for (const zone of zones) {
    if (zone === 'sideboard') {
      for (const card of getSeatSideboardCards(seat)) add(card, 'sideboard')
    } else if (zone === 'exile') {
      for (const card of seat.exileCards ?? []) add(card, 'exile')
    } else if (zone === 'graveyard') {
      for (const card of seat.graveyardCards ?? []) add(card, 'graveyard')
    } else if (zone === 'library' && !searchProhibited) {
      for (const card of [...(seat.mainDeck ?? [])].reverse()) add(card, 'library')
    }
  }
  return { candidates, librarySearched: zones.includes('library') && !searchProhibited }
}

function removeCardFromKnownZone(seat, cardId, preferredZone = null) {
  const tryZone = (zone) => {
    if (zone === 'sideboard') return removeSeatSideboardCard(seat, cardId)
    const field = zone === 'exile' ? 'exileCards'
      : zone === 'graveyard' ? 'graveyardCards'
        : zone === 'library' ? 'mainDeck'
          : zone === 'hand' ? 'handCards' : null
    if (!field || !Array.isArray(seat[field])) return null
    const index = seat[field].findIndex((item) => item?.id === cardId)
    if (index < 0) return null
    const [removed] = seat[field].splice(index, 1)
    if (field === 'exileCards') seat.exileCount = seat.exileCards.length
    else if (field === 'graveyardCards') seat.graveyardCount = seat.graveyardCards.length
    else if (field === 'mainDeck') seat.deckCount = seat.mainDeck.length
    else if (field === 'handCards') seat.handCount = seat.handCards.length
    return removed
  }
  if (preferredZone) {
    const found = tryZone(preferredZone)
    if (found) return { card: found, fromZone: preferredZone }
  }
  for (const zone of ['sideboard', 'library', 'exile', 'graveyard', 'hand']) {
    if (zone === preferredZone) continue
    const found = tryZone(zone)
    if (found) return { card: found, fromZone: zone }
  }
  return null
}

function placeCardInDestination(ctx, seat, card, fromZone, destination, reveal) {
  if (reveal === true) {
    ctx.events.push({
      type: 'card-revealed',
      seatId: seat.id,
      cardId: card.id,
      cardName: card.name,
      sourceCardId: ctx.stackObject?.sourceCardId,
    })
  }
  if (destination === 'none') return undefined
  const removed = removeCardFromKnownZone(seat, card.id, fromZone)
  if (!removed) return undefined
  const movedCard = removed.card
  movedCard.ownerSeatId = Number.isSafeInteger(movedCard.ownerSeatId) ? movedCard.ownerSeatId : seat.id
  if (destination === 'hand') {
    seat.handCards ??= []
    seat.handCards.push(movedCard)
    seat.handCount = seat.handCards.length
    if (reveal === true) {
      ctx.events.push({
        type: 'card-revealed-into-hand',
        seatId: seat.id,
        cardId: movedCard.id,
        cardName: movedCard.name,
        sourceCardId: ctx.stackObject?.sourceCardId,
      })
    } else if (removed.fromZone === 'sideboard') {
      ctx.events.push({
        type: 'card-added-to-hand-from-outside-game',
        seatId: seat.id,
        cardId: movedCard.id,
        cardName: movedCard.name,
        sourceCardId: ctx.stackObject?.sourceCardId,
      })
    }
    return undefined
  }
  if (destination === 'libraryTop' || destination === 'libraryShuffle') {
    seat.mainDeck ??= []
    seat.mainDeck.push(movedCard)
    seat.deckCount = seat.mainDeck.length
    return undefined
  }
  if (destination === 'exile') {
    seat.exileCards ??= []
    seat.exileCards.push(movedCard)
    seat.exileCount = seat.exileCards.length
    return undefined
  }
  if (destination === 'graveyard') {
    const fromOrigin = removed.fromZone === 'sideboard' ? 'outside' : removed.fromZone
    putCardIntoGraveyard(seat, movedCard, { from: fromOrigin, seats: ctx.seats, turnState: ctx.turnState })
    return undefined
  }
  if (destination === 'battlefield') {
    const placed = putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, seat, movedCard, ctx.events, removed.fromZone)
    if (!placed.ok) return placed.error
    return undefined
  }
  return undefined
}

function recordLibrarySearchedIfApplicable(ctx, seat, librarySearched) {
  if (!librarySearched || !Array.isArray(ctx.events)) return
  ctx.events.push({ type: 'library-searched', seatId: seat.id })
}

// Reusable outside-the-game / Wish / multi-zone chooser (CR 400.11, CR 701.20):
// Supports filtering sideboardCards (and optionally face-up exile, library, graveyard),
// optional/exact counts, distinct-name enforcement, reveal events, and moving to hand,
// library top, shuffled library, battlefield, exile, or leaving in place for follow-up steps.
export const chooseOutsideGame = defineOp({
  op: 'chooseOutsideGame',
  decides: true,
  fields: {
    player: optional(PLAYER_REF),
    zones: optional(arrayOf(OUTSIDE_ZONE, { min: 1, max: 4 })),
    where: optional(OBJECT_FILTER),
    min: optional(integer({ min: 0, max: 100 })),
    max: optional(integer({ min: 1, max: 100 })),
    // When set, player must choose either 0 cards (decline) or exactly `exactOrZero` cards.
    exactOrZero: optional(integer({ min: 1, max: 20 })),
    differentNames: optional(boolean()),
    reveal: optional(boolean()),
    destination: optional(literal('hand', 'libraryTop', 'libraryShuffle', 'battlefield', 'exile', 'none')),
    shuffleIfLibrarySearched: optional(boolean()),
    alwaysShuffleLibrary: optional(boolean()),
    bind: optional(BINDING_NAME),
    prompt: optional(string({ maxLength: 300 })),
  },
  execute(ctx, step, { answer }) {
    const seat = resolvePlayer(ctx, step.player ?? 'you')
    if (!seat) {
      if (step.bind) ctx.bindings[step.bind] = []
      return undefined
    }
    const zones = step.zones ?? ['sideboard']
    const destination = step.destination ?? 'hand'
    const min = step.min ?? 0
    const max = step.exactOrZero ?? step.max ?? 1
    const { candidates, librarySearched } = collectZoneCandidates(ctx, seat, zones, step.where)
    const distinctNamesCount = new Set(candidates.map(({ card }) => String(card.name ?? '').toLocaleLowerCase('en'))).size
    const cannotMeetExact = step.exactOrZero !== undefined
      && (step.differentNames ? distinctNamesCount < step.exactOrZero : candidates.length < step.exactOrZero)

    if (!answer) {
      if (candidates.length === 0 || cannotMeetExact) {
        recordLibrarySearchedIfApplicable(ctx, seat, librarySearched)
        if (step.alwaysShuffleLibrary || (step.shuffleIfLibrarySearched && librarySearched)) {
          shuffleLibraryForEffect(seat, ctx.events, Math.random, librarySearched)
        }
        if (step.bind) ctx.bindings[step.bind] = []
        return undefined
      }
      const multiZone = zones.length > 1
      const options = candidates.slice(0, 500).map(({ card, seat: owner, zone }) => ({
        id: card.id,
        name: multiZone
          ? `${String(card.name ?? 'Card').slice(0, 175)} (${ZONE_LABELS[zone]})`
          : String(card.name ?? 'Card').slice(0, 200),
        cardName: String(card.name ?? 'Card').slice(0, 200),
        seatId: owner.id,
      }))
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: seat.id,
          prompt: step.prompt ?? 'You may choose a card you own from outside the game.',
          min: Math.min(min, options.length),
          max: Math.min(max, options.length),
          ...(step.exactOrZero !== undefined ? { exactOrZero: step.exactOrZero } : {}),
          ...(step.differentNames === true ? { differentNames: true } : {}),
          options,
        },
        state: { waiting: true },
      }
    }

    if (answer.type !== 'chooseObjects' || !Array.isArray(answer.cardIds)) {
      return 'Choose cards matching the prompt.'
    }
    const chosenIds = answer.cardIds
    if (new Set(chosenIds).size !== chosenIds.length) {
      return 'Each chosen card must be distinct.'
    }
    if (step.exactOrZero !== undefined && chosenIds.length !== 0 && chosenIds.length !== step.exactOrZero) {
      return `Choose either 0 or exactly ${step.exactOrZero} cards.`
    }
    const effectiveMin = Math.min(min, candidates.length)
    const effectiveMax = Math.min(max, candidates.length)
    if (chosenIds.length < effectiveMin || chosenIds.length > effectiveMax) {
      return `Choose between ${effectiveMin} and ${effectiveMax} cards.`
    }
    const byId = new Map(candidates.map((entry) => [entry.card.id, entry]))
    const chosen = []
    const seenNames = new Set()
    for (const id of chosenIds) {
      const entry = byId.get(id)
      if (!entry) return 'Choose only eligible cards.'
      if (step.differentNames) {
        const key = String(entry.card.name ?? '').toLocaleLowerCase('en')
        if (seenNames.has(key)) return 'Chosen cards must have different names.'
        seenNames.add(key)
      }
      chosen.push(entry)
    }

    recordLibrarySearchedIfApplicable(ctx, seat, librarySearched)
    for (const entry of chosen) {
      const shouldReveal = step.reveal === true && entry.zone !== 'exile'
      const error = placeCardInDestination(ctx, seat, entry.card, entry.zone, destination, shouldReveal)
      if (error) return error
    }
    if (destination === 'libraryShuffle' && chosen.length > 0) {
      shuffleLibraryForEffect(seat, ctx.events, Math.random, librarySearched)
    } else if (step.alwaysShuffleLibrary || (step.shuffleIfLibrarySearched && librarySearched)) {
      shuffleLibraryForEffect(seat, ctx.events, Math.random, librarySearched)
    }
    if (step.bind) {
      ctx.bindings[step.bind] = chosen.map(({ card, seat: owner, zone }) => ({
        cardId: card.id,
        seatId: owner.id,
        fromZone: zone,
      }))
    }
    return undefined
  },
  describe: () => 'choose outside the game',
})

// Move previously bound outside-the-game / multi-zone cards (for opponent split
// spells like Extrapolate the Impossible and Turtles Forever).
export const moveOutsideGameCards = defineOp({
  op: 'moveOutsideGameCards',
  fields: {
    cardsFrom: BINDING_NAME,
    excludeFrom: optional(BINDING_NAME),
    to: literal('hand', 'libraryTop', 'libraryShuffle', 'graveyard', 'exile', 'battlefield'),
    reveal: optional(boolean()),
    alwaysShuffle: optional(boolean()),
  },
  execute(ctx, step) {
    const raw = ctx.bindings[step.cardsFrom]
    const entries = Array.isArray(raw) ? raw : raw ? [raw] : []
    const excludedRaw = step.excludeFrom === undefined ? [] : ctx.bindings[step.excludeFrom]
    const excludedIds = new Set(
      (Array.isArray(excludedRaw) ? excludedRaw : excludedRaw ? [excludedRaw] : [])
        .map((entry) => entry?.cardId)
        .filter((id) => typeof id === 'string'),
    )
    const shuffledSeats = new Set()
    for (const entry of entries) {
      if (!entry || typeof entry.cardId !== 'string' || excludedIds.has(entry.cardId)) continue
      const seat = ctx.seats.find((item) => item.id === entry.seatId && !item.isEliminated)
        ?? resolvePlayer(ctx, 'you')
      if (!seat) continue
      const removed = removeCardFromKnownZone(seat, entry.cardId, entry.fromZone ?? null)
      if (!removed) continue
      const card = removed.card
      card.ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id
      if (step.reveal === true) {
        ctx.events.push({
          type: 'card-revealed',
          seatId: seat.id,
          cardId: card.id,
          cardName: card.name,
          sourceCardId: ctx.stackObject?.sourceCardId,
        })
      }
      if (step.to === 'hand') {
        seat.handCards ??= []
        seat.handCards.push(card)
        seat.handCount = seat.handCards.length
      } else if (step.to === 'libraryTop' || step.to === 'libraryShuffle') {
        seat.mainDeck ??= []
        seat.mainDeck.push(card)
        seat.deckCount = seat.mainDeck.length
        if (step.to === 'libraryShuffle') shuffledSeats.add(seat)
      } else if (step.to === 'graveyard') {
        const fromOrigin = removed.fromZone === 'sideboard' ? 'outside' : removed.fromZone
        putCardIntoGraveyard(seat, card, { from: fromOrigin, seats: ctx.seats, turnState: ctx.turnState })
      } else if (step.to === 'exile') {
        seat.exileCards ??= []
        seat.exileCards.push(card)
        seat.exileCount = seat.exileCards.length
      } else if (step.to === 'battlefield') {
        const placed = putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, seat, card, ctx.events, removed.fromZone)
        if (!placed.ok) return placed.error
      }
    }
    if (step.alwaysShuffle === true) {
      const controller = resolvePlayer(ctx, 'you')
      if (controller) shuffledSeats.add(controller)
    }
    for (const seat of shuffledSeats) {
      shuffleLibraryForEffect(seat, ctx.events, Math.random, false)
    }
    return undefined
  },
  describe: () => 'move outside-the-game cards',
})

// Wish ("You may play a card you own from outside the game this turn."):
// Adds one consumable end-of-turn permission to play a land or cast a spell
// directly from the player's sideboard.
export const grantOutsideGamePlay = defineOp({
  op: 'grantOutsideGamePlay',
  fields: {
    player: optional(PLAYER_REF),
  },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.player ?? 'you')
    if (!seat) return undefined
    addPlayerEffect(ctx.turnState, {
      kind: 'playFromOutsideGame',
      seatId: seat.id,
      expires: 'endOfTurnOrUse',
      sourceCardId: ctx.stackObject?.sourceCardId,
    })
    return undefined
  },
  describe: () => 'grant play from outside the game this turn',
})

function findLearnGraveyardReplacements(seat) {
  return (seat?.graveyardCards ?? []).filter((card) => {
    const def = getCardRuleDefinition(card)
    return (def?.replacementEffects ?? []).some((effect) =>
      effect?.eventType === 'learn' && effect?.operation?.type === 'returnSelfFromGraveyard')
      || (def?.replacementAbilities ?? []).some((ability) =>
        ability?.eventType === 'learn' && ability?.modification?.type === 'returnSelfFromGraveyard')
  })
}

function findSideboardLessons(seat) {
  return getSeatSideboardCards(seat).filter((card) =>
    ownedBySeat(card, seat.id)
    && /\bLesson\b/i.test(String(card.type_line ?? '').split('//', 1)[0]))
}

// CR 701.48a Learn, including graveyard learn-replacement abilities (Retriever Phoenix):
// 1. If a card in your graveyard has a learn-replacement ("if you would learn, you may
//    instead return this card to the battlefield"), offer returning it first.
// 2. Otherwise offer revealing a Lesson card from outside the game into your hand,
//    discarding a card to draw a card (if your hand is non-empty), or declining.
export const learn = defineOp({
  op: 'learn',
  decides: true,
  fields: {
    player: optional(PLAYER_REF),
  },
  execute(ctx, step, { answer, state }) {
    const seat = resolvePlayer(ctx, step.player ?? 'you')
    if (!seat) return undefined

    const phase = state?.phase ?? 'replacement'
    if (phase === 'replacement') {
      const phoenixes = findLearnGraveyardReplacements(seat)
      if (phoenixes.length > 0) {
        if (!answer) {
          return {
            decision: {
              type: 'chooseOption',
              chooserSeatId: seat.id,
              prompt: 'Instead of learning, you may return a card from your graveyard to the battlefield.',
              options: [
                ...phoenixes.map((card) => ({
                  value: `return:${card.id}`,
                  label: `Return ${String(card.name ?? 'card').slice(0, 140)} to the battlefield instead`,
                })),
                { value: 'learn', label: 'Learn instead' },
              ],
            },
            state: { phase: 'replacement' },
          }
        }
        if (answer.type !== 'chooseOption') return 'Choose whether to replace learning.'
        if (answer.value !== 'learn') {
          const cardId = answer.value.startsWith('return:') ? answer.value.slice('return:'.length) : ''
          const index = (seat.graveyardCards ?? []).findIndex((card) => card.id === cardId)
          if (index < 0) return 'Choose a listed card in your graveyard.'
          const [card] = seat.graveyardCards.splice(index, 1)
          seat.graveyardCount = seat.graveyardCards.length
          const placed = putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, seat, card, ctx.events, 'graveyard')
          if (!placed.ok) return placed.error
          return undefined
        }
        // Player chose to learn instead: fall through to the learn choice with answer cleared.
        answer = null
      }
    }

    const lessons = findSideboardLessons(seat)
    const canDiscard = (seat.handCards?.length ?? 0) > 0
    if (lessons.length === 0 && !canDiscard) return undefined

    const options = [
      ...(canDiscard ? [{ value: 'discard-draw', label: 'Discard a card to draw a card' }] : []),
      ...lessons.map((card) => ({
        value: `lesson:${card.id}`,
        label: `Reveal ${String(card.name ?? 'Lesson').slice(0, 150)} into your hand`,
      })),
      { value: 'decline', label: 'Decline' },
    ]

    if (!answer) {
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: seat.id,
          prompt: 'Learn: reveal a Lesson card you own from outside the game and put it into your hand, or discard a card to draw a card.',
          options,
        },
        state: { phase: 'learn' },
      }
    }

    if (answer.type !== 'chooseOption' || !options.some((option) => option.value === answer.value)) {
      return 'Choose a valid Learn option.'
    }
    if (answer.value === 'decline') return undefined
    if (answer.value === 'discard-draw') {
      return {
        branch: [
          { op: 'discard', player: { seat: seat.id }, count: 1, bind: '__learnDiscarded' },
          {
            do: 'if',
            condition: { compare: { boundCards: '__learnDiscarded' }, is: 'gte', to: 1 },
            then: [{ op: 'draw', players: { seat: seat.id }, amount: 1 }],
          },
        ],
      }
    }
    const lessonId = answer.value.startsWith('lesson:') ? answer.value.slice('lesson:'.length) : ''
    const lesson = removeSeatSideboardCard(seat, lessonId)
    if (!lesson) return 'Choose a listed Lesson card you own from outside the game.'
    seat.handCards ??= []
    seat.handCards.push(lesson)
    seat.handCount = seat.handCards.length
    ctx.events.push({
      type: 'card-revealed',
      seatId: seat.id,
      cardId: lesson.id,
      cardName: lesson.name,
      sourceCardId: ctx.stackObject?.sourceCardId,
    })
    ctx.events.push({
      type: 'card-revealed-into-hand',
      seatId: seat.id,
      cardId: lesson.id,
      cardName: lesson.name,
      sourceCardId: ctx.stackObject?.sourceCardId,
    })
    return undefined
  },
  describe: () => 'learn',
})
