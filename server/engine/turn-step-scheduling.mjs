// B23: control exchange, turn-structure and combat-entry helpers (Round 44, B23 only).
//
// Skipping every combat phase of a player's next turn ("target player skips all combat phases of their next turn", 500.11):
// a player effect `skipCombatPhasesNextTurn` (restrictPlayers) waits ('untilUsed') until a turn of that player begins, is
// active through that turn (`activeTurn`), and is dropped as that turn ends. A turn of theirs that has already begun when
// the effect is created is not their next turn.
import { findPlayerEffects } from '../rules-state/player-effects.mjs'

const NEXT_TURN_SKIPS = 'skipCombatPhasesNextTurn'

// At a turn change (after the ending turn's player effects expired): start the skips of the player whose turn begins and
// drop those whose turn ended.
export function advanceNextTurnSkips(turnState, endingSeatId, nextSeatId) {
  if (!Array.isArray(turnState.playerEffects)) return
  turnState.playerEffects = turnState.playerEffects.filter((effect) => effect.kind !== NEXT_TURN_SKIPS
    || !(effect.activeTurn === true && effect.seatId === endingSeatId))
  for (const effect of turnState.playerEffects) {
    if (effect.kind === NEXT_TURN_SKIPS && effect.activeTurn !== true && effect.seatId === nextSeatId) effect.activeTurn = true
  }
}

// Whether the active player skips each combat phase of this turn.
export function skipsAllCombatPhases(turnState, seatId) {
  return findPlayerEffects(turnState, NEXT_TURN_SKIPS, seatId).some((effect) => effect.activeTurn === true)
}

// Additional steps (500.8, 500.10): "you get N additional upkeep steps after this phase" (Obeka), "an additional upkeep step after this
// step" (Paradox Haze), "an additional end step after this step" (Y'shtola Rhul). An effect queues the steps with the step whose end they
// follow (`after`: the current step, or 'endOfCombat' for "after this (combat) phase"); when that step ends, the turn goes through the
// queued steps (each a real step: its "at the beginning of" triggers trigger) and then on as if that step had just ended. The state lives
// under an enumerable Symbol key of turnState (kept by every step change, not shown in snapshots) and holds this turn only; it also counts
// the upkeep and end steps that began this turn ("your first upkeep each turn", "the first end step of the turn").
const EXTRA_STEPS = Symbol.for('mtg.b23.extraSteps')
const STEP_KINDS = new Set(['untap', 'upkeep', 'draw', 'endStep'])
const COUNTED_STEPS = new Set(['upkeep', 'endStep'])

function syncPersistedExtraSteps(turnState, state) {
  if (!turnState || !state) return
  if (state.pending.length > 0 || state.running !== null) {
    turnState.queuedExtraSteps = {
      turnNumber: state.turnNumber,
      pending: state.pending.map((e) => ({ after: e.after, steps: [...e.steps] })),
      running: state.running ? { after: state.running.after, steps: [...state.running.steps] } : null,
      began: { ...state.began },
    }
  } else {
    delete turnState.queuedExtraSteps
  }
}

function extraState(turnState, create = false) {
  let state = turnState[EXTRA_STEPS]
  if (state && state.turnNumber === turnState.turnNumber) return state
  if (turnState?.queuedExtraSteps && turnState.queuedExtraSteps.turnNumber === turnState.turnNumber) {
    const saved = turnState.queuedExtraSteps
    state = {
      turnNumber: saved.turnNumber,
      pending: Array.isArray(saved.pending) ? saved.pending.map((e) => ({ after: e.after, steps: [...(e.steps ?? [])] })) : [],
      running: saved.running ? { after: saved.running.after, steps: [...(saved.running.steps ?? [])] } : null,
      began: { upkeep: saved.began?.upkeep ?? 0, endStep: saved.began?.endStep ?? 0 },
    }
    Object.defineProperty(turnState, EXTRA_STEPS, { value: state, writable: true, configurable: true, enumerable: true })
    return state
  }
  if (!create) return null
  state = { turnNumber: turnState.turnNumber, pending: [], running: null, began: { upkeep: 0, endStep: 0 } }
  Object.defineProperty(turnState, EXTRA_STEPS, { value: state, writable: true, configurable: true, enumerable: true })
  return state
}

// Queue `count` additional `step`s (or `count` times a list of steps: an additional beginning phase is untap, upkeep, draw) after the
// step `after` ends (at most 30 waiting).
export function queueAdditionalSteps(turnState, after, step, count) {
  const kinds = [step].flat()
  if (!kinds.every((kind) => STEP_KINDS.has(kind)) || !Number.isSafeInteger(count) || count < 1) return
  const state = extraState(turnState, true)
  const waiting = state.pending.reduce((total, entry) => total + entry.steps.length, 0)
  const steps = Array.from({ length: Math.min(count, Math.floor((30 - waiting) / kinds.length)) }, () => kinds).flat()
  if (steps.length) state.pending.push({ after, steps })
  syncPersistedExtraSteps(turnState, state)
}

// The route as the current step ends: { step } (the next additional step), { resumeFrom } (the additional steps are done: go on as if
// that step had just ended), or null. Only a look; `takeExtraStepRoute` uses it up.
export function peekExtraStepRoute(turnState) {
  const state = extraState(turnState)
  if (!state) return null
  if (state.running) return state.running.steps.length ? { step: state.running.steps[0] } : { resumeFrom: state.running.after }
  const entry = state.pending.find((candidate) => candidate.after === turnState.step)
  return entry ? { step: entry.steps[0] } : null
}

// RV44: the turn is ended (724.1): no additional step is left.
export function clearExtraSteps(turnState) {
  const state = extraState(turnState)
  if (!state) {
    delete turnState?.queuedExtraSteps
    return
  }
  state.pending = []
  state.running = null
  syncPersistedExtraSteps(turnState, state)
}

// RV44: drop the additional steps that would come next and are skipped (`skipped(step)`).
export function dropSkippedExtraSteps(turnState, skipped) {
  const state = extraState(turnState)
  if (!state) return
  if (state.running) {
    while (state.running.steps.length && skipped(state.running.steps[0])) state.running.steps.shift()
    syncPersistedExtraSteps(turnState, state)
    return
  }
  for (const entry of state.pending.filter((candidate) => candidate.after === turnState.step)) {
    while (entry.steps.length && skipped(entry.steps[0])) entry.steps.shift()
    if (entry.steps.length) break
  }
  state.pending = state.pending.filter((entry) => entry.length > 0 || entry.steps?.length > 0)
  syncPersistedExtraSteps(turnState, state)
}

export function takeExtraStepRoute(turnState) {
  const state = extraState(turnState)
  if (!state) return
  if (state.running) {
    if (state.running.steps.length) state.running.steps.shift()
    else state.running = null
    syncPersistedExtraSteps(turnState, state)
    return
  }
  const index = state.pending.findIndex((candidate) => candidate.after === turnState.step)
  if (index < 0) return
  // Every queue waiting on this step runs, in the order the effects made them.
  const entries = state.pending.filter((candidate) => candidate.after === turnState.step)
  state.pending = state.pending.filter((candidate) => candidate.after !== turnState.step)
  state.running = { after: turnState.step, steps: entries.flatMap((entry) => entry.steps) }
  state.running.steps.shift()
  syncPersistedExtraSteps(turnState, state)
}

// A step began: count the upkeep and end steps of this turn.
export function noteStepBegan(turnState, step) {
  if (!COUNTED_STEPS.has(step)) return
  extraState(turnState, true).began[step] += 1
}

// How many upkeep / end steps began this turn (the current one included).
export function stepsBeganThisTurn(turnState, step) {
  return extraState(turnState)?.began[step] ?? 0
}

// The step whose end ends the phase `step` belongs to ("after this phase", 500.8).
export function lastStepOfPhase(step) {
  if (['untap', 'upkeep', 'draw'].includes(step)) return 'draw'
  if (['beginningOfCombat', 'declareAttackers', 'declareBlockers', 'firstStrikeDamage', 'combatDamage', 'endOfCombat'].includes(step)) return 'endOfCombat'
  if (['endStep', 'cleanup'].includes(step)) return 'cleanup'
  return step
}

// "Can't be sacrificed until the end of your next turn" (combatRequirement cantBeSacrificed, duration untilEndOfYourNextTurn): it ends as
// a later turn of that player ends.
export function expireUntilEndOfNextTurnMarks(seats, turnState, endingSeatId) {
  for (const seat of seats) {
    for (const card of seat.battlefieldCards ?? []) {
      const until = card.cantBeSacrificedUntil
      if (until && until.seatId === endingSeatId && turnState.turnNumber > until.turnNumber) delete card.cantBeSacrificedUntil
    }
  }
}
