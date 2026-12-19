// Phasing permanents out (rule 702.26). Shared by the legacy executors and
// the effect engine.

import { findBattlefieldCard } from '../rules-characteristics.mjs'

// B3: whether a permanent may phase out (an effect "it can't phase out" adds a lock to `cantPhaseOutLocks`).
export function canPhaseOut(card) {
  return !(Array.isArray(card?.cantPhaseOutLocks) && card.cantPhaseOutLocks.length > 0)
}

// B3: the report of a permanent phasing out or in (702.26): `permanent-phased-out` / `permanent-phased-in`, with the
// permanent's characteristics (a phased-out permanent's own "whenever this phases out" looks back at it) and
// `indirect` for an Aura, Equipment or Fortification that phased with the permanent it's attached to (702.26g).
export function phaseEvent(type, card, seatId, indirect = false) {
  return { type, cardId: card.id, seatId, ownerSeatId: Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seatId,
    name: card.name, cardName: card.name, typeLine: card.type_line, oracleText: card.oracle_text, scryfallUri: card.scryfall_uri,
    keywords: card.keywords ?? [], ...(card.keywordValues ? { keywordValues: card.keywordValues } : {}),
    ...(card.isToken === true ? { isToken: true } : {}), ...(indirect ? { indirect: true } : {}) }
}

export function phaseOutPermanent(seats, cardId, phaseInOnlyWhenSourceUntappedCardId = null,
  phaseInControllerSeatId = null, phaseInOnlyWhenSourceLeavesCardId = null, tapOnPhaseIn = false,
  cantPhaseInUntilEndOfControllerNextTurn = null) {
  const target = findBattlefieldCard(seats, cardId)
  if (!target || !canPhaseOut(target.card)) return []
  const pending = [target.card]
  const seen = new Set()
  const groupCards = []
  while (pending.length > 0) {
    const current = pending.pop()
    if (!current || seen.has(current.id)) continue
    const controller = seats.find((seat) =>
      seat.battlefieldCards?.some((permanent) => permanent.id === current.id))
    if (!controller) continue
    seen.add(current.id)
    groupCards.push({
      controllerSeatId: controller.id,
      battlefieldIndex: controller.battlefieldCards.findIndex((permanent) =>
        permanent.id === current.id),
      card: current,
    })
    for (const attachment of seats.flatMap((seat) => seat.battlefieldCards ?? [])) {
      if (attachment.attachedToCardId === current.id && !seen.has(attachment.id)) {
        pending.push(attachment)
      }
    }
  }
  for (const controller of seats) {
    const ids = new Set(groupCards
      .filter((entry) => entry.controllerSeatId === controller.id)
      .map((entry) => entry.card.id))
    if (ids.size === 0) continue
    controller.battlefieldCards = controller.battlefieldCards.filter((permanent) =>
      !ids.has(permanent.id))
    controller.battlefieldCount = controller.battlefieldCards.length
  }
  target.seat.phasedOutPermanentGroups ??= []
  target.seat.phasedOutPermanentGroups.push({ id: target.card.id, cards: groupCards,
    ...(typeof phaseInOnlyWhenSourceUntappedCardId === 'string'
      ? { phaseInOnlyWhenSourceUntappedCardId } : {}),
    ...(typeof phaseInOnlyWhenSourceLeavesCardId === 'string'
      ? { phaseInOnlyWhenSourceLeavesCardId } : {}),
    ...(Number.isSafeInteger(phaseInControllerSeatId) ? { phaseInControllerSeatId } : {}),
    ...(tapOnPhaseIn === true ? { tapOnPhaseIn: true } : {}),
    ...(cantPhaseInUntilEndOfControllerNextTurn ? { cantPhaseInUntilEndOfControllerNextTurn } : {}) })
  return groupCards.map((entry) => phaseEvent('permanent-phased-out', entry.card, entry.controllerSeatId, entry.card.id !== target.card.id))
}

// Restore a group of phased-out permanents to their controllers' battlefields
// without firing permanent-entered events (702.26d).
// B3: returns the `permanent-phased-in` events.
export function phaseInPermanentGroup(seats, group) {
  const events = []
  for (const entry of [...(group?.cards ?? [])].sort((first, second) =>
    first.controllerSeatId - second.controllerSeatId
    || first.battlefieldIndex - second.battlefieldIndex)) {
    const controller = seats.find((item) => item.id === entry.controllerSeatId && !item.isEliminated)
    if (!controller || !Array.isArray(controller.battlefieldCards)) continue
    if (group.tapOnPhaseIn === true && entry.card.id === group.id) entry.card.rotation = 90
    const insertionIndex = Math.max(0, Math.min(controller.battlefieldCards.length, entry.battlefieldIndex))
    controller.battlefieldCards.splice(insertionIndex, 0, entry.card)
    controller.battlefieldCount = controller.battlefieldCards.length
    events.push(phaseEvent('permanent-phased-in', entry.card, controller.id, entry.card.id !== group.id))
  }
  return events
}
