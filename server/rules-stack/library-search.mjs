// Canonical library search by a rules effect: search prohibitions, search
// steps and counts, optional searches, gate wins, and the library-search
// choice (`seat.pendingLandcycling`). Moved unchanged from the legacy
// `searchLibraryForCard` executor.

import { randomUUID } from 'node:crypto'
import { cardHasRule, getCardRuleDefinition, getPlayerStatics, isLibrarySearchProhibited } from '../card-rules.mjs'
import { findOpponentSearchController } from '../engine/domains/zone-and-target-rules.mjs'
import { getOpponentSearchTopCardsLimit } from '../engine/domains/zone-and-target-rules.mjs'
import { matchesCyclingSearch, shuffleLibraryForEffect } from '../table/library-actions.mjs'
import { abilityLoss, findBattlefieldCard } from '../rules-characteristics.mjs'
import { sacrificePermanentForRules } from '../rules-state.mjs'

// `spec` is the legacy search description (seatId, keyword, searchKind,
// searchValue, searchLabel, searchSteps, searchCount, destination, ...).
// Returns an error message, or undefined. When a choice opens,
// `seat.pendingLandcycling` is set.
export function searchLibraryForRules(seats, turnState, stackObject, spec, events) {
  const seat = seats.find((item) => item.id === spec.seatId && !item.isEliminated)
  if (!seat) return `The ${spec.keyword} player is no longer in the game.`
  if (seat.pendingInspection || seat.pendingDiscover || seat.pendingCascade || seat.pendingMadness || seat.pendingLandcycling) {
    return 'Resolve your current library choice before searching.'
  }
  if (!Array.isArray(seat.mainDeck) || !Array.isArray(seat.handCards)) {
    return `The ${spec.keyword} player's library or hand is unavailable.`
  }
  if (isLibrarySearchProhibited(seats, turnState, seat.id, stackObject?.controllerSeatId ?? seat.id)) return undefined
  if (spec.returnAtCleanup === true && typeof spec.sourceCardId === 'string') {
    const source = findBattlefieldCard(seats, spec.sourceCardId)
    if (source) source.card.returnToOwnerAtNextCleanup = true
  }
  let searchKind = spec.searchKind
  let searchValue = spec.searchValue
  let searchLabel = spec.searchLabel ?? (searchKind === 'any-card'
    ? 'card'
    : typeof searchValue === 'string'
      ? searchValue
      : 'card')
  const searchSteps = spec.searchSteps?.slice(1) ?? []
  let searchRemaining = spec.searchCount ?? 1
  if (searchRemaining === 'surveyorsScope') {
    const controllerLandCount = (seat.battlefieldCards ?? []).filter((card) =>
      /\bLand\b/i.test((card.type_line ?? '').split('—', 1)[0])).length
    searchRemaining = seats.filter((opponent) => opponent.id !== seat.id && !opponent.isEliminated
      && (opponent.battlefieldCards ?? []).filter((card) =>
        /\bLand\b/i.test((card.type_line ?? '').split('—', 1)[0])).length >= controllerLandCount + 2).length
    if (searchRemaining === 0) return undefined
  }
  const sourceCardId = stackObject?.sourceCardId ?? spec.sourceCardId
  const searcherSeatId = stackObject?.controllerSeatId ?? seat.id
  const searchTopLimit = getOpponentSearchTopCardsLimit(seats, turnState, searcherSeatId, getCardRuleDefinition, abilityLoss)
  const searchableDeck = Number.isSafeInteger(searchTopLimit) && searchTopLimit >= 1
    ? seat.mainDeck.slice(-searchTopLimit)
    : seat.mainDeck
  let candidateCards = searchableDeck.filter((card) =>
    matchesCyclingSearch(card, searchKind, searchValue, seats, sourceCardId))
  while (candidateCards.length === 0 && searchSteps.length > 0) {
    const next = searchSteps.shift()
    searchKind = next.searchKind
    searchValue = next.searchValue
    searchLabel = next.searchLabel
    searchRemaining = Math.max(1, searchRemaining - 1)
    candidateCards = searchableDeck.filter((card) =>
      matchesCyclingSearch(card, searchKind, searchValue, seats, sourceCardId))
  }
  if (candidateCards.length === 0) {
    if (spec.winIfTenDifferentGates === true) {
      const gateNames = new Set((seat.battlefieldCards ?? [])
        .filter((card) => /\bGate\b/i.test((card.type_line ?? '').split('—', 2)[1] ?? ''))
        .map((card) => (card.name ?? '').toLocaleLowerCase('en')))
      if (gateNames.size >= 10 && !getPlayerStatics(seats, turnState, seat.id).cantWinGame) {
        turnState.gameOver = true
        turnState.winnerSeatId = seat.id
        turnState.activeSeatId = null
        turnState.step = null
        turnState.prioritySeatId = null
        turnState.passedPrioritySeatIds = []
        turnState.stack = []
      }
    }
    if (spec.optionalSearch === true) {
      seat.pendingLandcycling = {
        landType: searchLabel,
        keyword: spec.keyword,
        searchKind,
        searchValue,
        ...(spec.searchDestinations
          ? { searchDestinations: spec.searchDestinations, searchDestinationIndex: 0,
            destination: spec.searchDestinations[0] }
          : spec.destination ? { destination: spec.destination } : {}),
        ...(spec.destinationIfManaValueAtMost
          ? { destinationIfManaValueAtMost: spec.destinationIfManaValueAtMost,
            manaValueThreshold: spec.manaValueThreshold }
          : {}),
        ...(spec.destinationIfNamed ? { destinationIfNamed: spec.destinationIfNamed } : {}),
        ...(searchSteps.length > 0 ? { searchSteps } : {}),
        ...(searchRemaining > 1 ? { searchRemaining } : {}),
        ...(spec.sharedLandType === true ? { sharedLandType: true } : {}),
        ...(spec.uniqueSearchTypes === true ? { uniqueSearchTypes: true } : {}),
        // GT4: "up to three ... cards with different names".
        ...(spec.differentNames === true ? { differentNames: true } : {}),
        // B6: "put that card third from the top": beneath this many cards after the shuffle.
        ...(Number.isSafeInteger(spec.libraryTopDepth) && spec.libraryTopDepth > 0 ? { libraryTopDepth: Math.min(99, spec.libraryTopDepth) } : {}),
        // ZC14: bind the cards found for the steps after the search.
        ...(typeof spec.bindFoundAs === 'string' ? { bindFoundAs: spec.bindFoundAs, foundCardIds: [] } : {}),
        ...(spec.untapIfLandCount ? { untapIfLandCount: spec.untapIfLandCount } : {}),
        // A12: "puts it onto the battlefield tapped with a stun counter on it": counters it enters with (one kind, 1-20).
        ...(typeof spec.entryCounters?.type === 'string' && Number.isSafeInteger(spec.entryCounters.amount) && spec.entryCounters.amount >= 1
          && spec.entryCounters.amount <= 20 ? { entryCounters: { type: spec.entryCounters.type.slice(0, 30), amount: spec.entryCounters.amount } } : {}),
        ...(spec.destination === 'exileLinked'
          && typeof stackObject.sourceCardId === 'string'
          ? { sourceCardId: stackObject.sourceCardId }
          : spec.sourceCardId ? { sourceCardId: spec.sourceCardId } : {}),
        ...(spec.sacrificeSourceOnSearch === true
          ? { sacrificeSourceOnSearch: true }
          : {}),
        ...(spec.sacrificeSourceAfterSearch === true
          ? {
            sacrificeSourceAfterSearch: true,
            ...(typeof stackObject.sourceCardId === 'string'
              ? { sourceCardId: stackObject.sourceCardId }
              : {}),
          }
          : {}),
        sourceCardName: stackObject.cardSnapshot?.name ?? 'Search ability',
        optionalSearch: true,
        ...(spec.optionalBeholdSubtype ? { optionalBeholdSubtype: spec.optionalBeholdSubtype } : {}),
        ...(spec.winIfTenDifferentGates === true ? { winIfTenDifferentGates: true } : {}),
        ...(spec.reveal === true ? { reveal: true } : {}),
        ...(spec.faceDown === true ? { faceDown: true } : {}),
        ...(spec.createTreasureIfLegendary === true
          ? { createTreasureIfLegendary: true }
          : {}),
        candidateCardIds: [],
      }
    } else {
      shuffleLibraryForEffect(seat, events, Math.random, true)
      events.push({
        type: 'landcycling-search',
        seatId: seat.id,
        landType: searchLabel,
        found: false,
      })
      events.push({ type: 'library-searched', seatId: seat.id })
      if (spec.sacrificeSourceAfterSearch === true
        && typeof stackObject.sourceCardId === 'string') {
        const sacrificed = sacrificePermanentForRules(
          seats,
          turnState,
          stackObject.sourceCardId,
        )
        if (sacrificed) events.push(sacrificed.event)
      }
    }
  } else {
    const seenIds = new Set()
    for (const card of seat.mainDeck) {
      if (typeof card.id !== 'string' || !card.id || seenIds.has(card.id)) card.id = randomUUID()
      seenIds.add(card.id)
    }
    const oppAgent = findOpponentSearchController(seats, turnState, seat.id, cardHasRule)
    seat.pendingLandcycling = {
      ...(oppAgent ? {
        oppositionAgentControllerSeatId: oppAgent.controllerSeat.id,
        oppositionAgentSourceCardId: oppAgent.sourceCard.id,
      } : {}),
      landType: searchLabel,
      keyword: spec.keyword,
      searchKind,
      searchValue,
      ...(spec.searchDestinations
        ? { searchDestinations: spec.searchDestinations, searchDestinationIndex: 0,
          destination: spec.searchDestinations[0] }
        : spec.destination ? { destination: spec.destination } : {}),
      ...(spec.destinationIfManaValueAtMost
        ? { destinationIfManaValueAtMost: spec.destinationIfManaValueAtMost,
          manaValueThreshold: spec.manaValueThreshold }
        : {}),
      ...(spec.destinationIfNamed ? { destinationIfNamed: spec.destinationIfNamed } : {}),
      ...(searchSteps.length > 0 ? { searchSteps } : {}),
      ...(searchRemaining > 1 ? { searchRemaining } : {}),
      ...(spec.sharedLandType === true ? { sharedLandType: true } : {}),
      ...(spec.uniqueSearchTypes === true ? { uniqueSearchTypes: true } : {}),
      // GT4: "up to three ... cards with different names".
      ...(spec.differentNames === true ? { differentNames: true } : {}),
        // B6: "put that card third from the top": beneath this many cards after the shuffle.
        ...(Number.isSafeInteger(spec.libraryTopDepth) && spec.libraryTopDepth > 0 ? { libraryTopDepth: Math.min(99, spec.libraryTopDepth) } : {}),
      // ZC14: bind the cards found for the steps after the search.
      ...(typeof spec.bindFoundAs === 'string' ? { bindFoundAs: spec.bindFoundAs, foundCardIds: [] } : {}),
      ...(spec.untapIfLandCount ? { untapIfLandCount: spec.untapIfLandCount } : {}),
      // A12: "puts it onto the battlefield tapped with a stun counter on it": counters it enters with (one kind, 1-20).
      ...(typeof spec.entryCounters?.type === 'string' && Number.isSafeInteger(spec.entryCounters.amount) && spec.entryCounters.amount >= 1
        && spec.entryCounters.amount <= 20 ? { entryCounters: { type: spec.entryCounters.type.slice(0, 30), amount: spec.entryCounters.amount } } : {}),
      ...((spec.destination === 'exileLinked' || (searchKind === 'filter' && typeof searchValue === 'string' && searchValue.includes('"sharesColorWith"')))
        && typeof stackObject.sourceCardId === 'string'
        ? { sourceCardId: stackObject.sourceCardId }
        : spec.sourceCardId ? { sourceCardId: spec.sourceCardId } : {}),
      ...(spec.sacrificeSourceOnSearch === true
        ? { sacrificeSourceOnSearch: true }
        : {}),
      ...(spec.sacrificeSourceAfterSearch === true
        ? {
          sacrificeSourceAfterSearch: true,
          ...(typeof stackObject.sourceCardId === 'string'
            ? { sourceCardId: stackObject.sourceCardId }
            : {}),
        }
        : {}),
      sourceCardName: stackObject.cardSnapshot?.name ?? 'Landcycling ability',
      ...(spec.optionalSearch === true ? { optionalSearch: true } : {}),
      ...(spec.reveal === true ? { reveal: true } : {}),
      ...(spec.faceDown === true ? { faceDown: true } : {}),
      ...(spec.createTreasureIfLegendary === true
        ? { createTreasureIfLegendary: true }
        : {}),
      ...(spec.optionalBeholdSubtype ? { optionalBeholdSubtype: spec.optionalBeholdSubtype } : {}),
      ...(spec.winIfTenDifferentGates === true ? { winIfTenDifferentGates: true } : {}),
      candidateCardIds: candidateCards.map((card) => card.id),
    }
    events.push({
      type: 'landcycling-choice-created',
      seatId: seat.id,
      landType: spec.searchLabel ?? searchLabel,
    })
  }
  return undefined
}
