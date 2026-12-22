// Strict visibility & redaction rules for the Rules Judge Bot.
// Supports two scopes:
// - Private (`viewerSeatId = seat.id`): public zones + caller's own hand/private face-down/library look-at.
// - Public (`viewerSeatId = null`): strictly public zones only (NO hands, NO hidden face-down cards, not even the asker's).

import { cardHasRule, getPlayerStatics, hasCrystalSkullHistoricPermission } from '../card-rules.mjs'
import { getSeatSideboardCards } from '../engine/sideboard.mjs'
import { getStaticLibraryTopView } from '../rules-casting/library-top-permissions.mjs'
import {
  canViewerSeeBattlefieldCardIdentity,
  canViewerSeeExileCardIdentity,
  canViewerSeeSeatPrivateZones,
  canViewerSeeStackItemIdentity,
  isPublicScope,
  shouldRevealLibraryTopCards,
} from '../view/visibility-rules.mjs'

export {
  canViewerSeeBattlefieldCardIdentity,
  canViewerSeeExileCardIdentity,
  canViewerSeeSeatPrivateZones,
  canViewerSeeStackItemIdentity,
  isPublicScope,
}

export const HIDDEN_OR_NOT_FOUND_REASON = 'Card not found or not visible in this scope.'

export function canViewerSeeSeatHand(seats, turnState, viewerSeatId, seat) {
  if (!seat) return false
  if (canViewerSeeSeatPrivateZones(seats, turnState, viewerSeatId, seat)) return true
  if (turnState?.rulesEnabled !== false) {
    try {
      const statics = getPlayerStatics(seats, turnState, seat.id)
      if (statics?.playWithHandRevealed === true) return true
    } catch {
      // Ignore static evaluation errors on partial test states.
    }
  }
  return false
}

export function canViewerSeeLibraryTop(seats, turnState, viewerSeatId, seat) {
  if (!seat) return false
  if (shouldRevealLibraryTopCards(seats)) return true
  const topView = getStaticLibraryTopView(seats, turnState, seat)
  if (topView?.revealed === true) return true
  const topCard = seat.mainDeck?.at(-1)
  if (topCard
    && Number.isInteger(turnState?.turnNumber)
    && seat.temporalAperturePermission?.turnNumber === turnState.turnNumber
    && seat.temporalAperturePermission?.cardId === topCard.id) {
    return true
  }
  if (isPublicScope(viewerSeatId)) return false
  if (!canViewerSeeSeatPrivateZones(seats, turnState, viewerSeatId, seat)) return false
  if (topView?.lookedAt === true) return true
  if (hasCrystalSkullHistoricPermission(seat)) return true
  if ((seat.battlefieldCards ?? []).some((card) => cardHasRule(card, 'topOfLibraryLook', seats, turnState) === true)) return true
  if (Number.isInteger(turnState?.turnNumber) && seat.planetariumLookAtTopCardTurnNumber === turnState.turnNumber) return true
  return false
}

export function findCardInGame(seats, turnState, cardId) {
  if (!cardId) return null
  for (const seat of seats ?? []) {
    const bf = (seat.battlefieldCards ?? []).find((c) => c.id === cardId)
    if (bf) return { card: bf, seat, zone: 'battlefield' }
    const hand = (seat.handCards ?? []).find((c) => c.id === cardId)
    if (hand) return { card: hand, seat, zone: 'hand' }
    const gy = (seat.graveyardCards ?? []).find((c) => c.id === cardId)
    if (gy) return { card: gy, seat, zone: 'graveyard' }
    const ex = (seat.exileCards ?? []).find((c) => c.id === cardId)
    if (ex) return { card: ex, seat, zone: 'exile' }
    for (const group of seat.phasedOutPermanentGroups ?? []) {
      const entry = (group?.cards ?? []).find((item) => item?.card?.id === cardId)
      if (entry) {
        const controllerSeat = (seats ?? []).find((s) => s.id === entry.controllerSeatId) ?? seat
        return { card: entry.card, seat: controllerSeat, zone: 'phasedOut' }
      }
    }
    if (seat.commanderCard?.id === cardId) return { card: seat.commanderCard, seat, zone: 'commander' }
    if (seat.partnerCommanderCard?.id === cardId) return { card: seat.partnerCommanderCard, seat, zone: 'commander' }
    if (seat.companionCard?.id === cardId) return { card: seat.companionCard, seat, zone: 'companion' }
    const topCard = seat.mainDeck?.at(-1)
    if (topCard?.id === cardId) return { card: topCard, seat, zone: 'libraryTop' }
    const sb = getSeatSideboardCards(seat).find((c) => c.id === cardId)
    if (sb) return { card: sb, seat, zone: 'sideboard' }
  }
  const stackItem = (turnState?.stack ?? []).find((item) => item.id === cardId || item.sourceCardId === cardId || item.cardSnapshot?.id === cardId)
  if (stackItem) {
    const seat = (seats ?? []).find((s) => s.id === stackItem.controllerSeatId) ?? null
    return { card: stackItem.cardSnapshot ?? null, seat, zone: 'stack', stackObject: stackItem }
  }
  return null
}

export function canViewerSeeLocatedCard(seats, turnState, viewerSeatId, located) {
  if (!located) return { visible: false, reason: HIDDEN_OR_NOT_FOUND_REASON }
  const { card, seat, zone, stackObject } = located
  switch (zone) {
    case 'battlefield':
      if (!canViewerSeeBattlefieldCardIdentity(seats, turnState, viewerSeatId, seat, card)) {
        return { visible: false, reason: 'That permanent is face down and its identity is hidden in this scope.' }
      }
      return { visible: true }
    case 'phasedOut':
      if (card?.isFlipped === true && !canViewerSeeBattlefieldCardIdentity(seats, turnState, viewerSeatId, seat, card)) {
        return { visible: false, reason: 'That phased-out permanent is face down and hidden in this scope.' }
      }
      return { visible: true }
    case 'hand':
      if (!canViewerSeeSeatHand(seats, turnState, viewerSeatId, seat)) {
        return { visible: false, reason: HIDDEN_OR_NOT_FOUND_REASON }
      }
      return { visible: true }
    case 'libraryTop':
      if (!canViewerSeeLibraryTop(seats, turnState, viewerSeatId, seat)) {
        return { visible: false, reason: HIDDEN_OR_NOT_FOUND_REASON }
      }
      return { visible: true }
    case 'exile':
      if (!canViewerSeeExileCardIdentity(seats, turnState, viewerSeatId, card)) {
        return { visible: false, reason: isPublicScope(viewerSeatId)
          ? 'Face-down exiled cards are hidden in Public Judge mode. Switch to Private mode to inspect cards you may look at.'
          : 'That exiled card is face down and you do not have permission to look at it.' }
      }
      return { visible: true }
    case 'sideboard':
      if (!canViewerSeeSeatPrivateZones(seats, turnState, viewerSeatId, seat)) {
        return { visible: false, reason: HIDDEN_OR_NOT_FOUND_REASON }
      }
      return { visible: true }
    case 'stack':
      if (!canViewerSeeStackItemIdentity(seats, turnState, viewerSeatId, stackObject)) {
        return { visible: false, reason: 'That face-down spell on the stack is hidden in this scope.' }
      }
      return { visible: true }
    case 'graveyard':
    case 'commander':
    case 'companion':
      return { visible: true }
    default:
      return { visible: false, reason: 'Card zone is not inspectable.' }
  }
}
