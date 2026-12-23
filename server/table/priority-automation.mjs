// Server-side priority automation (#363) and phase skipping / pass-until (#362, #363).
// All checks run strictly against the seat's own redacted view (`serializedSeats`)
// so opponent hidden information is never consulted or leaked.

import { isStackEmpty } from '../rules-state/serialized-action-helpers.mjs'
import {
  hasAnyPendingChoice,
  hasPossiblePlayerActions,
  hasPotentialBlockers,
} from './playable-action-detector.mjs'

export { hasPossiblePlayerActions }

const PHASE_IDS = ['untap', 'upkeep', 'draw', 'main1', 'combat', 'main2', 'end']
const PASS_TARGET_PHASES = [...PHASE_IDS, 'endOfTurn']

const PHASE_ORDER_INDEX = {
  untap: 0,
  upkeep: 1,
  draw: 2,
  main1: 3,
  combat: 4,
  main2: 5,
  end: 6,
  endOfTurn: 7,
}

const PHASE_LABELS = {
  untap: 'Untap',
  upkeep: 'Upkeep',
  draw: 'Draw',
  main1: 'Main 1',
  combat: 'Combat',
  main2: 'Main 2',
  end: 'End',
  endOfTurn: 'End of turn',
}

export function mapStepToPhaseId(step) {
  switch (step) {
    case 'untap':
      return 'untap'
    case 'upkeep':
      return 'upkeep'
    case 'draw':
      return 'draw'
    case 'precombatMain':
      return 'main1'
    case 'beginningOfCombat':
    case 'declareAttackers':
    case 'declareBlockers':
    case 'firstStrikeDamage':
    case 'combatDamage':
    case 'endOfCombat':
      return 'combat'
    case 'postcombatMain':
      return 'main2'
    case 'endStep':
    case 'cleanup':
      return 'end'
    default:
      return null
  }
}

export function validatePriorityPassTarget(targetPhase, turnState) {
  if (!turnState?.rulesEnabled || turnState.gameOver) {
    return { ok: false, error: 'Enable rules enforcement before skipping phases.' }
  }
  if (turnState.mulliganWindowOpen === true || turnState.pregameStatus?.active === true || turnState.pregameWindow) {
    return { ok: false, error: 'Finish opening hands and pregame choices before skipping phases.' }
  }
  if (!PASS_TARGET_PHASES.includes(targetPhase)) {
    return { ok: false, error: 'Choose a valid phase to skip to.' }
  }
  const currentPhase = mapStepToPhaseId(turnState.step)
  if (!currentPhase) {
    return { ok: false, error: 'Phase skipping is not available right now.' }
  }
  const currentIndex = PHASE_ORDER_INDEX[currentPhase]
  const targetIndex = PHASE_ORDER_INDEX[targetPhase]
  if (targetIndex <= currentIndex) {
    return { ok: false, error: `Already at or past ${PHASE_LABELS[targetPhase]}.` }
  }
  return {
    ok: true,
    target: {
      targetPhase,
      turnNumber: turnState.turnNumber,
      activeSeatId: turnState.activeSeatId,
    },
  }
}

export function shouldClearPassTarget(target, turnState) {
  if (!target || !turnState?.rulesEnabled || turnState.gameOver) return Boolean(target)
  if (target.turnNumber !== turnState.turnNumber || target.activeSeatId !== turnState.activeSeatId) {
    return true
  }
  const currentPhase = mapStepToPhaseId(turnState.step)
  if (!currentPhase) return true
  const currentIndex = PHASE_ORDER_INDEX[currentPhase]
  const targetIndex = PHASE_ORDER_INDEX[target.targetPhase]
  if (targetIndex === undefined || currentIndex >= targetIndex) return true
  return false
}

/**
 * Evaluates whether `rawSeat` should automatically pass priority (or advance untap for an explicit skip)
 * given the seat's redacted `serializedSeats` view and current `turnState`.
 */
function stackTargetsSeat(turnState, serializedSeats, seatId) {
  const seatView = Array.isArray(serializedSeats) ? serializedSeats.find((s) => s.id === seatId) : null
  const ownedIds = new Set([
    ...(seatView?.battlefieldCards ?? []).map((c) => c.id),
    ...(seatView?.graveyardCards ?? []).map((c) => c.id),
  ])
  for (const item of turnState.stack ?? []) {
    if (!item || typeof item !== 'object') continue
    if (item.targetSeatId === seatId) return true
    if (typeof item.targetCardId === 'string' && ownedIds.has(item.targetCardId)) return true
    for (const target of item.targets ?? []) {
      if (target?.seatId === seatId) return true
      if (typeof target?.cardId === 'string' && ownedIds.has(target.cardId)) return true
    }
  }
  return false
}

export function evaluateSeatAutoPass(serializedSeats, turnState, rawSeat, controllerSeat = null) {
  if (!rawSeat || !rawSeat.resumeToken || rawSeat.isEliminated) {
    return { shouldPass: false, clearPassTarget: false }
  }

  // Respect the controlling player's auto-pass settings during Mindslaver (`controlledPlayerTurn`) turns.
  const control = turnState?.controlledPlayerTurn
  const isControlledTarget = Boolean(
    control
    && Number.isSafeInteger(control.controllerSeatId)
    && Number.isSafeInteger(control.targetSeatId)
    && control.controllerSeatId !== control.targetSeatId
    && turnState.activeSeatId === control.targetSeatId
    && rawSeat.id === control.targetSeatId,
  )

  let settingsSeat = rawSeat
  if (isControlledTarget) {
    const controller = controllerSeat
      ?? (Array.isArray(serializedSeats)
        ? serializedSeats.find((s) => s.id === control.controllerSeatId)
        : null)
    if (!controller || controller.isEliminated || controller.isAi === true) {
      return { shouldPass: false, clearPassTarget: false }
    }
    settingsSeat = controller
  } else if (rawSeat.isAi === true) {
    return { shouldPass: false, clearPassTarget: false }
  }

  const clearPassTarget = shouldClearPassTarget(settingsSeat.priorityPassTarget, turnState)
  const activeTarget = clearPassTarget ? null : settingsSeat.priorityPassTarget

  if (!turnState?.rulesEnabled || turnState.gameOver
    || turnState.mulliganWindowOpen === true
    || turnState.pregameStatus?.active === true
    || turnState.pregameWindow) {
    return { shouldPass: false, clearPassTarget }
  }

  if (hasAnyPendingChoice(serializedSeats, turnState)) {
    return { shouldPass: false, clearPassTarget }
  }

  // Untap step: only auto-advance if an explicit phase-skip target is set (prevents runaway turns).
  if (turnState.step === 'untap' && turnState.activeSeatId === rawSeat.id) {
    if ((turnState.optionalUntapCardIds?.length ?? 0) > 0) {
      return { shouldPass: false, clearPassTarget: true }
    }
    if (activeTarget) {
      return { shouldPass: true, reason: 'phase-skip', viaUntap: true, clearPassTarget }
    }
    return { shouldPass: false, clearPassTarget }
  }

  // Never auto-pass before real combat damage is resolved; however, when zero attackers
  // were declared, empty combat damage is a no-op so phase-skip / auto-pass can resolve it.
  if ((turnState.step === 'firstStrikeDamage' || turnState.step === 'combatDamage')
    && !turnState.damageResolved) {
    const noAttackers = (turnState.attackers?.length ?? 0) === 0
    if (noAttackers && turnState.activeSeatId === rawSeat.id
      && (activeTarget || settingsSeat.autoPassEnabled === true)) {
      return {
        shouldPass: true,
        reason: activeTarget ? 'phase-skip' : 'auto-pass',
        viaUntap: false,
        viaCombatDamage: true,
        clearPassTarget,
      }
    }
    return { shouldPass: false, clearPassTarget }
  }

  if (turnState.prioritySeatId !== rawSeat.id) {
    return { shouldPass: false, clearPassTarget }
  }

  // 1. Explicit phase-skip / pass-until target (#362, #363)
  if (activeTarget) {
    const stackEmpty = isStackEmpty(turnState)
    const seatView = serializedSeats.find((s) => s.id === rawSeat.id)
    const needsDefenseBlock = turnState.step === 'declareBlockers'
      && !turnState.blockersFinalized
      && turnState.activeSeatId !== rawSeat.id
      && seatView
      && hasPotentialBlockers(serializedSeats, turnState, seatView)
    const needsBlockerOrder = turnState.step === 'declareBlockers'
      && turnState.activeSeatId === rawSeat.id
      && (turnState.attackers ?? []).some((attack) => {
        const assigned = (turnState.blockers ?? []).filter((b) => b.attackerId === attack.cardId)
        return assigned.length >= 2 && (!Array.isArray(attack.blockerOrder) || attack.blockerOrder.length !== assigned.length)
      })
    const needsBlockerFix = turnState.step === 'declareBlockers' && turnState.blockerCorrectionRequired === true

    const canSkipStack = stackEmpty
      || (activeTarget.targetPhase === 'endOfTurn' && !stackTargetsSeat(turnState, serializedSeats, rawSeat.id))
    if (canSkipStack && !needsDefenseBlock && !needsBlockerOrder && !needsBlockerFix) {
      return { shouldPass: true, reason: 'phase-skip', viaUntap: false, clearPassTarget: false }
    }
  }

  // 2. General Auto-pass when no legal actions exist (#363)
  // Don't auto-advance out of declareAttackers / declareBlockers once the player has declared attackers/blockers.
  if (settingsSeat.autoPassEnabled === true) {
    const waitingAfterAttackers = turnState.step === 'declareAttackers'
      && turnState.activeSeatId === rawSeat.id
      && (turnState.attackers?.length ?? 0) > 0
    const waitingAfterBlockers = turnState.step === 'declareBlockers'
      && turnState.activeSeatId !== rawSeat.id
      && (turnState.blockers?.length ?? 0) > 0
    if (!waitingAfterAttackers && !waitingAfterBlockers && !hasPossiblePlayerActions(serializedSeats, turnState, rawSeat.id)) {
      return { shouldPass: true, reason: 'auto-pass', viaUntap: false, clearPassTarget }
    }
  }

  return { shouldPass: false, clearPassTarget }
}
