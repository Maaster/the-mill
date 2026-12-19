// The top card of a library under player statics (SZ3 / B1): "you may look at the
// top card of your library any time", "play with the top card of your library
// revealed", and "you may play lands / cast <spells> from the top of your
// library" (optionally oncePerTurn, asThoughFlash, grantHasteUntilEndOfTurn).
// Read by casting, land plays and the seat view.
import { getPlayerStatics } from '../card-rules.mjs'
import { matchesObject } from '../engine/filters.mjs'

const CARD_TYPES = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Instant', 'Kindred', 'Land', 'Planeswalker', 'Sorcery']
function cardTypesOf(card) {
  const front = String(card?.card_faces?.[0]?.type_line ?? card?.type_line ?? '').split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0]
  return CARD_TYPES.filter((t) => new RegExp(`\\b${t}\\b`, 'i').test(front))
}

// All matching static top-of-library play permissions currently available to
// `seatId` for `card` (respecting oncePerTurn usage).
export function matchingTopOfLibraryPlayPermissions(seats, turnState, seatId, card) {
  const seat = seats.find((item) => item.id === seatId)
  if (!seat || !card) return []
  const used = new Set((turnState?.topOfLibraryPlayUses ?? [])
    .filter((use) => use?.turnNumber === turnState?.turnNumber)
    .map((use) => `${use.sourceCardId}\0${use.sourceExits ?? 0}`))
  return getPlayerStatics(seats, turnState ?? {}, seatId).topOfLibraryPlayFilters.filter((entry) => {
    if (entry.oncePerTurn && used.has(`${entry.sourceCardId}\0${entry.sourceExits ?? 0}`)) return false
    if (entry.sharesTypeWithExiledWithSource === true) {
      const types = new Set(cardTypesOf(card))
      const hasMatch = seats.some((s) => (s.exileCards ?? []).some((ex) =>
        ex.exiledWithCardId === entry.sourceCardId && cardTypesOf(ex).some((t) => types.has(t))))
      if (!hasMatch) return false
    }
    return matchesObject({ seats, turnState: turnState ?? {}, bindings: {}, subject: null,
      stackObject: { controllerSeatId: entry.controllerSeatId, sourceCardId: entry.sourceCardId } },
    card, seat, entry.filter)
  })
}

// Whether a static lets this seat play this card from the top of its library.
// The caller checks that the card is that top card.
export function hasStaticTopOfLibraryPlayPermission(seats, turnState, seatId, card) {
  return matchingTopOfLibraryPlayPermissions(seats, turnState, seatId, card).length > 0
}

export function useTopOfLibraryPlayPermission(turnState, grant) {
  if (!grant?.oncePerTurn) return
  turnState.topOfLibraryPlayUses = [
    ...(turnState.topOfLibraryPlayUses ?? []).filter((use) => use?.turnNumber === turnState.turnNumber),
    { sourceCardId: grant.sourceCardId, sourceExits: grant.sourceExits ?? 0, turnNumber: turnState.turnNumber },
  ].slice(-100)
}

// What the seat view shows of a seat's top card by player statics: revealed
// to everyone, looked at by its player, and whether its player may play it now.
export function getStaticLibraryTopView(seats, turnState, seat) {
  const top = seat?.mainDeck?.at(-1)
  if (!top) return { revealed: false, lookedAt: false, playable: false }
  const statics = getPlayerStatics(seats, turnState ?? {}, seat.id)
  return {
    revealed: statics.revealTopOfLibrary,
    lookedAt: statics.lookAtTopOfLibrary,
    playable: (statics.revealTopOfLibrary || statics.lookAtTopOfLibrary)
      && hasStaticTopOfLibraryPlayPermission(seats, turnState, seat.id, top),
  }
}
