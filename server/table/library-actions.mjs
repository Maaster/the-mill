import { randomUUID } from 'node:crypto'
import { abilityLoss } from '../rules-characteristics.mjs'
import { getCardRuleDefinition, isLibrarySearchProhibited } from '../card-rules.mjs'
import { getOpponentSearchTopCardsLimit } from '../engine/domains/zone-and-target-rules.mjs'
import {
  FETCHABLE_BASIC_LANDS,
  drawCard,
  hasLandSubtype,
  isBasicLandOfType,
  matchesCyclingSearch,
  resolveLandcycling,
  setLibraryEntryHistoryRecorder,
  shuffleCards,
  shuffleLibraryForEffect,
} from '../rules-library/library-search.mjs'
import {
  beginCascade,
  beginDiscover,
  beginRipple,
  resolveCascade,
  resolveDiscover,
} from '../rules-library/cascade-discover.mjs'
import {
  beginInspection,
  inspectOneMore,
  resolveInspection,
} from '../rules-library/library-inspection.mjs'
import { mulligan, serumPowderMulligan } from '../rules-library/mulligan.mjs'

export {
  beginCascade,
  beginDiscover,
  beginInspection,
  beginRipple,
  drawCard,
  hasLandSubtype,
  inspectOneMore,
  matchesCyclingSearch,
  mulligan,
  resolveCascade,
  resolveDiscover,
  resolveInspection,
  resolveLandcycling,
  serumPowderMulligan,
  setLibraryEntryHistoryRecorder,
  shuffleCards,
  shuffleLibraryForEffect,
}

export function shuffleLibrary(seat, random = Math.random) {
  if (!Array.isArray(seat?.mainDeck)) return { ok: false, error: 'Your library is unavailable.' }
  if (seat.pendingInspection || seat.pendingDiscover || seat.pendingCascade || seat.pendingLandcycling) return { ok: false, error: 'Resolve your current library choice first.' }

  shuffleCards(seat.mainDeck, random)
  delete seat.temporalAperturePermission
  return { ok: true }
}

export function getLibrarySearchCards(seat, zone = 'library', seats = [seat], turnState = null) {
  if (zone === 'library' && isLibrarySearchProhibited(seats, turnState, seat?.id)) {
    return { ok: false, error: 'Players cannot search libraries while Mindlock Orb is on the battlefield.' }
  }
  const topLimit = zone === 'library' && seat && Array.isArray(seats)
    ? getOpponentSearchTopCardsLimit(seats, turnState, seat.id, getCardRuleDefinition, abilityLoss)
    : null
  const deck = zone === 'library'
    ? (Number.isSafeInteger(topLimit) && topLimit >= 1 ? (seat?.mainDeck ?? []).slice(-topLimit) : seat?.mainDeck)
    : zone === 'attraction' ? seat?.attractionPile
      : zone === 'contraption' ? seat?.contraptionPile
        : zone === 'special' ? [...(seat?.attractionPile ?? []), ...(seat?.contraptionPile ?? [])]
          : null
  if (!Array.isArray(deck)) return { ok: false, error: 'That deck is unavailable.' }

  const existingIds = new Set()
  let assignedIds = false
  const cards = deck.map((card) => {
    if (typeof card.id !== 'string' || !card.id || existingIds.has(card.id)) {
      card.id = randomUUID()
      assignedIds = true
    }
    existingIds.add(card.id)
    return {
      id: card.id,
      name: card.name,
      type_line: card.type_line,
      imageUrl: card.imageUrl,
      tags: card.tags,
    }
  })
  return { ok: true, cards, assignedIds }
}

export function drawSupplementalCard(seat, pile) {
  const deck = pile === 'attraction' ? seat?.attractionPile
    : pile === 'contraption' ? seat?.contraptionPile : null
  if (!Array.isArray(deck)) return { ok: false, error: 'Choose an Attraction or Contraption deck.' }
  if (!Array.isArray(seat.handCards)) return { ok: false, error: 'Your hand is unavailable.' }
  if (deck.length === 0) return { ok: false, error: `Your ${pile} deck is empty.` }

  seat.handCards.push(deck.pop())
  seat.handCount = seat.handCards.length
  return { ok: true }
}

export function fetchBasicLand(seat, landType, random = Math.random, seats = [seat]) {
  if (!FETCHABLE_BASIC_LANDS.includes(landType) || !seat?.fetchableBasicLands?.includes(landType)) {
    return { ok: false, error: 'That basic land type was not in your deck when it was imported.' }
  }
  if (seat.pendingInspection || seat.pendingDiscover || seat.pendingCascade || seat.pendingLandcycling) return { ok: false, error: 'Resolve your current library choice first.' }
  if (!Array.isArray(seat.mainDeck) || !Array.isArray(seat.battlefieldCards)) {
    return { ok: false, error: 'Your library or battlefield is unavailable.' }
  }
  if (isLibrarySearchProhibited(seats)) {
    return { ok: false, error: 'Players cannot search libraries while Mindlock Orb is on the battlefield.' }
  }

  const cardIndex = seat.mainDeck.findIndex((card) => isBasicLandOfType(card, landType))
  if (cardIndex < 0) return { ok: false, error: `No Basic ${landType} remains in your library.` }

  const [card] = seat.mainDeck.splice(cardIndex, 1)
  seat.battlefieldCards.push({
    ...card,
    isFlipped: false,
    isTransformed: false,
    rotation: 0,
    x: 50,
    y: 50,
  })
  shuffleCards(seat.mainDeck, random)
  return { ok: true }
}
