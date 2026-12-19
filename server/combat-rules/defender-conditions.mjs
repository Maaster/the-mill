// Attack restrictions that depend on what is attacked (derived characteristics):
// - SC6: "This creature can't attack unless defending player controls an
//   Island" (`attackRequiresDefenderControls`: object filters on the defending
//   player's permanents);
// - O18: "This creature can't attack if defending player controls an untapped creature with power 3 or greater"
//   (`attackForbiddenIfDefenderControls`, the same filters, forbidding);
// - SC7: "<creatures> can't attack you [or planeswalkers you control]"
//   (`attackProhibitedAgainst`: { seatId, planeswalkers }).
// The defending player is the player attacked, or the controller (protector)
// of the planeswalker (battle) attacked (506.2, 508.1b).
import { matchesObject } from '../engine/filters.mjs'
import { evaluateCondition } from '../engine/quantities.mjs'

// Whether the creature may attack `defenderSeatId`, or that player's
// planeswalker or battle `defenderCard` (a card on the battlefield) when given.
export function defenderAllowsAttack(seats, turnState, characteristics, defenderSeatId, defenderCard = null) {
  const defender = seats.find((seat) => seat.id === defenderSeatId && !seat.isEliminated)
  const filters = characteristics?.attackRequiresDefenderControls ?? []
  if (filters.length) {
    if (!defender) return false
    const ctx = { seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId: defenderSeatId } }
    if (!filters.every((filter) => (defender.battlefieldCards ?? []).some((permanent) => matchesObject(ctx, permanent, defender, filter)))) {
      return false
    }
  }
  // A4B: "can't attack unless defending player <condition>" (`attackRequiresDefenderConditions`).
  const defenderConditions = characteristics?.attackRequiresDefenderConditions ?? []
  if (defenderConditions.length) {
    if (!defender) return false
    const ctx = { seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId: defenderSeatId } }
    if (!defenderConditions.every((condition) => evaluateCondition(ctx, condition) === true)) return false
  }
  // O18: "can't attack if defending player controls <a permanent>" (`attackForbiddenIfDefenderControls`).
  const forbidding = characteristics?.attackForbiddenIfDefenderControls ?? []
  if (forbidding.length && defender) {
    const ctx = { seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId: defenderSeatId } }
    if (forbidding.some((filter) => (defender.battlefieldCards ?? []).some((permanent) => matchesObject(ctx, permanent, defender, filter)))) return false
  }
  // T4A: "can't attack unless you control more creatures (lands) than defending player".
  if (!moreThanOpponent(seats, turnState, characteristics?.attackRequiresMoreThanDefender, defenderSeatId)) return false
  const planeswalker = defenderCard && /\bPlaneswalker\b/i.test(String(defenderCard.type_line ?? ''))
    && (defender?.battlefieldCards ?? []).some((permanent) => permanent.id === defenderCard.id)
  return !(characteristics?.attackProhibitedAgainst ?? []).some((entry) => entry.seatId === defenderSeatId
    && (!defenderCard || entry.planeswalkers && planeswalker))
}

// Whether the creature could attack any opponent of `seatId` or one of their planeswalkers.
export function someDefenderAllowsAttack(seats, turnState, characteristics, seatId) {
  return seats.some((seat) => seat.id !== seatId && !seat.isEliminated
    && (defenderAllowsAttack(seats, turnState, characteristics, seat.id)
      || (seat.battlefieldCards ?? []).some((permanent) => /\bPlaneswalker\b/i.test(String(permanent.type_line ?? ''))
        && defenderAllowsAttack(seats, turnState, characteristics, seat.id, permanent))))
}

// Whether, for each entry, its controller controls more permanents matching the filter than the player `opponentSeatId` (the defending player of an
// attack, the attacking player of a block). A missing player counts none.
export function moreThanOpponent(seats, turnState, entries, opponentSeatId) {
  const count = (seatId, filter) => {
    const seat = seats.find((entry) => entry.id === seatId)
    const ctx = { seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId: seatId } }
    return (seat?.battlefieldCards ?? []).filter((permanent) => matchesObject(ctx, permanent, seat, filter)).length
  }
  return (entries ?? []).every((entry) => count(entry.controllerSeatId, entry.filter) > count(opponentSeatId, entry.filter))
}

// A4B: whether `attackerCharacteristics` has an unblockable-if-defender condition that holds for `defendingSeat`.
export function defenderPreventsBlocking(seats, turnState, attackerCharacteristics, defendingSeat) {
  const conditions = attackerCharacteristics?.unblockableIfDefenderConditions ?? []
  if (!conditions.length || !defendingSeat) return false
  const ctx = { seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId: defendingSeat.id } }
  return conditions.some((condition) => evaluateCondition(ctx, condition) === true)
}

// A5B: whether `blockerCharacteristics` satisfies every `cantBlockUnless` condition (for its controller).
export function blockerConditionAllowsBlock(seats, turnState, blockerCharacteristics, blockerSeatId) {
  const conditions = blockerCharacteristics?.cantBlockUnlessConditions ?? []
  if (!conditions.length || !Number.isSafeInteger(blockerSeatId)) return true
  const ctx = { seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId: blockerSeatId } }
  return conditions.every((condition) => evaluateCondition(ctx, condition) === true)
}
