// R1B: where a permanent entered from, as facts of its `permanent-entered`
// event, for "enters from your graveyard", "a land you control enters from
// exile", "if you cast it", "if you cast it from anywhere other than your
// hand", "if it entered from your graveyard or you cast it from your graveyard":
//   - enteredFromZone ('hand', 'graveyard', 'exile', 'library', 'stack') and
//     enteredFromSeatId (that zone's owner): a resolving permanent spell enters
//     from the stack; an effect's move, by the zones before and after one rule
//     instruction or one answered decision (`entrySnapshot`,
//     `annotateEntryOrigins`); a played land, from the zone it was played from;
//   - castOriginZone and castOriginSeatId (a resolving spell's, from
//     server/engine/cast-origin.mjs) beside wasCast and castFromZone.
// A token is created, not moved from a zone: it has none.
const ZONE_FIELDS = Object.freeze([['handCards', 'hand'], ['graveyardCards', 'graveyard'], ['exileCards', 'exile'],
  ['mainDeck', 'library']])

// Each card's zone and its owner's seat before an instruction or a decision.
export function entrySnapshot(seats) {
  const zones = new Map()
  for (const seat of seats) {
    for (const [field, zone] of ZONE_FIELDS) {
      for (const card of seat[field] ?? []) if (typeof card?.id === 'string') zones.set(card.id, { zone, seatId: seat.id })
    }
  }
  return zones
}

// Adds the zone to each entering event since `start` that has none.
export function annotateEntryOrigins(events, start, snapshot) {
  if (!Array.isArray(events) || !(snapshot instanceof Map)) return
  for (const event of events.slice(start)) {
    if (event?.type !== 'permanent-entered' || event.enteredFromZone || event.wasCast === true) continue
    const before = snapshot.get(event.cardId)
    if (!before) continue
    event.enteredFromZone = before.zone
    event.enteredFromSeatId = before.seatId
  }
}

// The zone a land is played from, by playBasicLand's sourceZone (GE1).
const LAND_PLAY_ORIGINS = Object.freeze({ hand: 'hand', graveyard: 'graveyard', landImpulse: 'exile', ubaMask: 'exile',
  libraryTop: 'library', tabletDiscovery: 'graveyard', sideboard: 'outside' })
export const landPlayOrigin = (sourceZone) => LAND_PLAY_ORIGINS[sourceZone ?? 'hand'] ?? null

// The trigger's entry-origin filter (`eventEntryOrigin`, permanentEnters'
// `from` and `cast`): `from` 'yourGraveyard' | 'exile', the zone it entered
// from; `cast` true (it was cast), 'notFromHand' (cast from anywhere other
// than its caster's hand), 'fromYourGraveyard' (cast from your graveyard), 'escaped' (cast with escape), 'notEscaped' (anything else);
// `either`: one of the two is enough. "Your" is the trigger's controller.
export function entryOriginMatches(origin, event, controllerSeatId) {
  const fromMatches = () => origin.from === 'yourGraveyard'
    ? event.enteredFromZone === 'graveyard' && event.enteredFromSeatId === controllerSeatId
    : origin.from === 'exile' ? event.enteredFromZone === 'exile'
    // V7: "enters from anywhere other than your hand" (a permanent that came from some zone, not a token).
    : origin.from === 'notHand' ? typeof event.enteredFromZone === 'string' && event.enteredFromZone !== 'hand'
    // T4A and O17 (built by both): "enters from a graveyard" (any player's).
    : origin.from === 'graveyard' ? event.enteredFromZone === 'graveyard' : true
  // A copy of a permanent spell isn't cast (707.10): it has no cast origin.
  const cast = event.wasCast === true && typeof event.castOriginZone === 'string'
  // T3: "if it escaped" (cast with its escape cost: the entering event's sourceZone is 'escape') and "unless it escaped" (also true for a
  // permanent that wasn't cast at all, or was cast some other way).
  const escaped = event.wasCast === true && event.sourceZone === 'escape'
  const emerged = event.wasCast === true && event.emerged === true
  const castMatches = () => origin.cast === true ? cast
    // T6: "if it wasn't cast".
    : origin.cast === 'notCast' ? !cast
    : origin.cast === 'escaped' ? escaped
    : origin.cast === 'notEscaped' ? !escaped
    : origin.cast === 'emerged' ? emerged
    : origin.cast === 'notFromHand' ? cast && event.castOriginZone !== 'hand'
      : origin.cast === 'fromYourGraveyard'
        ? cast && event.castOriginZone === 'graveyard' && event.castOriginSeatId === controllerSeatId
        : origin.cast === 'fromGraveyard' ? cast && event.castOriginZone === 'graveyard'
        : origin.cast === 'fromExile' ? cast && event.castOriginZone === 'exile'
        : true
  if (origin.either === true) return (origin.from !== undefined && fromMatches()) || (origin.cast !== undefined && castMatches())
  return fromMatches() && castMatches()
}

export const ENTRY_FROM = Object.freeze(['yourGraveyard', 'graveyard', 'exile', 'notHand'])
export const ENTRY_CAST = Object.freeze([true, 'notFromHand', 'fromYourGraveyard', 'fromGraveyard', 'fromExile', 'escaped', 'notEscaped', 'emerged', 'notCast'])
