// Restrictions on activating an imported activated ability (Phase 5, stage 3,
// A1), checked when it is activated:
// - `condition`: an engine condition (quantities.mjs CONDITION) for the
//   activating player and the ability's card ("Activate only if you control a
//   Gideon planeswalker", "Activate only during your turn", Threshold, Raid);
// - `steps`: the turn steps it may be activated in ("Activate only during your
//   upkeep", "... before attackers are declared");
// - `firstCombat`: not after the first combat phase began ("before attackers
//   are declared" in a turn with additional combats);
// - `perTurn`: at most this many activations each turn;
// - `once` (O4A): "Activate only once" (the permanent's activations so far, not each turn).

import { TURN_STEPS } from '../combat-rules.mjs'
import { CONDITION, evaluateCondition } from './quantities.mjs'

const MAX_PER_TURN = 20

// An error message for a malformed restriction object, or null.
export function activationRestrictionError(restriction, path = 'restriction') {
  if (!restriction || typeof restriction !== 'object' || Array.isArray(restriction)) return `${path} must be an object.`
  const keys = Object.keys(restriction)
  // B4: `count: true` only keeps the count of activations this turn ("if this ability has been activated four or more
  // times this turn"), read with the quantity { activationsThisTurn: <ability index> }.
  if (!keys.length || keys.some((key) => !['condition', 'steps', 'firstCombat', 'perTurn', 'once', 'count'].includes(key))) {
    return `${path} has unknown or no fields.`
  }
  if (restriction.condition !== undefined) {
    const error = CONDITION.check(restriction.condition, `${path}.condition`)
    if (error) return error
  }
  if (restriction.steps !== undefined && !(Array.isArray(restriction.steps) && restriction.steps.length > 0
    && restriction.steps.length <= TURN_STEPS.length && new Set(restriction.steps).size === restriction.steps.length
    && restriction.steps.every((step) => TURN_STEPS.includes(step)))) return `${path}.steps must list distinct turn steps.`
  if (restriction.firstCombat !== undefined && restriction.firstCombat !== true) return `${path}.firstCombat must be true.`
  if (restriction.perTurn !== undefined && !(Number.isSafeInteger(restriction.perTurn)
    && restriction.perTurn >= 1 && restriction.perTurn <= MAX_PER_TURN)) return `${path}.perTurn must be 1-${MAX_PER_TURN}.`
  if (restriction.once !== undefined && restriction.once !== true) return `${path}.once must be true.`
  if (restriction.count !== undefined && restriction.count !== true) return `${path}.count must be true.`
  return null
}

function activationsThisTurn(card, abilityIndex, turnState) {
  const record = card.activationCountsByIndex?.[abilityIndex]
  return record?.turnNumber === turnState.turnNumber ? record.count : 0
}

// Why the ability can't be activated now, or null.
export function activationRestrictionFailure(seats, turnState, seatId, card, abilityIndex, restriction) {
  if (!restriction) return null
  if (restriction.steps && !restriction.steps.includes(turnState.step)) {
    return 'That ability can\'t be activated during this step.'
  }
  if (restriction.firstCombat && (turnState.combatPhaseNumber ?? 0) > 1) {
    return 'That ability can only be activated before the first combat.'
  }
  if (restriction.perTurn !== undefined && activationsThisTurn(card, abilityIndex, turnState) >= restriction.perTurn) {
    return `That ability can be activated only ${restriction.perTurn} times each turn.`
  }
  if (restriction.once === true && (card.activationCountsByIndex?.[abilityIndex]?.total ?? 0) >= 1) {
    return 'That ability can be activated only once.'
  }
  if (restriction.condition !== undefined && evaluateCondition({ seats, turnState, events: [], bindings: {}, subject: null,
    stackObject: { controllerSeatId: seatId, sourceCardId: card.id } }, restriction.condition) !== true) {
    return 'That ability\'s activation condition isn\'t met.'
  }
  return null
}

// Count an activation toward `perTurn` (or for `count`).
export function recordRestrictedActivation(card, abilityIndex, turnState, restriction) {
  if (restriction?.perTurn === undefined && restriction?.once !== true && restriction?.count !== true) return
  card.activationCountsByIndex ??= {}
  card.activationCountsByIndex[abilityIndex] = { turnNumber: turnState.turnNumber,
    count: activationsThisTurn(card, abilityIndex, turnState) + 1,
    total: (card.activationCountsByIndex[abilityIndex]?.total ?? 0) + 1 }
}

