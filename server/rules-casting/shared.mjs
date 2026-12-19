import { matchesObject } from '../engine/filters.mjs'

// T2: castable zones that do not already impose an alternative cost (CR 118.9a), so keyword alternative costs
// (Mutate, Dash, Blitz, Warp, Evoke, Emerge, Bestow) may be chosen when casting from them.
export const ALT_COST_CASTABLE_ZONES = new Set([
  'hand', 'commander', 'libraryTop', 'graveyard', 'graveyardPermission',
  'exile', 'landImpulse', 'ubaMask', 'tabletDiscovery', 'whispersteelDagger',
  'wishingWell', 'bosiumStrip', 'explorationBroodship', 'effect', 'sideboard',
])

// The zone fields of a cast offer's card location.
export const OFFER_ZONE_FIELDS = { hand: 'handCards', graveyard: 'graveyardCards', exile: 'exileCards', library: 'mainDeck' }
export const OFFER_ZONE_COUNT_FIELDS = { hand: 'handCount', graveyard: 'graveyardCount', library: 'deckCount' }

export function getCardFaceTypeLine(card, faceIndex) {
  const face = card.card_faces?.[faceIndex]
  if (typeof face?.type_line === 'string') return face.type_line
  const faceLines = (card.type_line ?? '').split('//').map((value) => value.trim())
  return faceLines[faceIndex] ?? faceLines[0] ?? ''
}

// SX6: the card ids a cast names as targets (any target slot), for costs that
// change for "spells that target <this permanent>".
export function declaredTargetCardIds(targets) {
  const ids = new Set()
  const visit = (value, key) => {
    if (typeof value === 'string' && /CardIds?$/.test(key ?? '')) ids.add(value)
    else if (Array.isArray(value)) value.forEach((entry) => visit(entry, key))
    else if (value && typeof value === 'object') Object.entries(value).forEach(([entryKey, entry]) => visit(entry, entryKey))
  }
  visit(targets, undefined)
  return ids
}

// O6A: the declared player targets (`targetSeatId`, `secondTargetSeatId`, `targetSeatIds`).
export function declaredTargetSeatIds(targets) {
  const ids = new Set()
  const visit = (value, key) => {
    if (Number.isSafeInteger(value) && /SeatIds?$/.test(key ?? '')) ids.add(value)
    else if (Array.isArray(value)) value.forEach((entry) => visit(entry, key))
    else if (value && typeof value === 'object') Object.entries(value).forEach(([entryKey, entry]) => visit(entry, entryKey))
  }
  visit(targets, undefined)
  return ids
}

// O6A: "spells [you/your opponents] cast that target <a filter>" and "that target you or a permanent you control", read for the static
// ability's controller (`targetsFilter`, `targetsController` of a cost reduction or increase).
export function spellTargetsMatch(change, controllerSeatId, targets, seats, turnState) {
  if (change.targetsFilter === undefined && change.targetsController !== true) return true
  const cardIds = declaredTargetCardIds(targets)
  const permanents = seats.flatMap((owner) => (owner.battlefieldCards ?? []).filter((permanent) => cardIds.has(permanent.id)).map((permanent) => ({ permanent, owner })))
  if (change.targetsFilter !== undefined) {
    return permanents.some(({ permanent, owner }) => matchesObject({ seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId } },
      permanent, owner, change.targetsFilter))
  }
  return declaredTargetSeatIds(targets).has(controllerSeatId)
    || permanents.some(({ permanent }) => (permanent.controllerSeatId ?? seats.find((owner) => owner.battlefieldCards?.some((item) => item.id === permanent.id))?.id) === controllerSeatId)
}
