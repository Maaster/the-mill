import { registerProcedureCompletionHandler } from './engine/index.mjs'
import { advanceTurnWithCombat } from './combat-rules/turn-lifecycle.mjs'
import { resolveCombatDamage } from './combat-rules/combat-damage.mjs'

export {
  CAN_ATTACK_WITH_DEFENDER,
  TURN_STEPS,
  TURN_STEP_LABELS,
  getCombatStepLabel,
  isCombatStep,
} from './combat-rules/shared.mjs'
export { enableCombatRules, beginTurn, advanceTurnWithCombat } from './combat-rules/turn-lifecycle.mjs'
export { declareAttacker } from './combat-rules/declare-attackers.mjs'
export {
  assignCamouflagePiles,
  declareBlocker,
  unassignBlocker,
  orderCombatBlockers,
} from './combat-rules/declare-blockers.mjs'
export { resolveCombatDamage } from './combat-rules/combat-damage.mjs'
export { advanceCombatStep } from './combat-rules/phase-transitions.mjs'
export { answerKeywordChoice, passPriority } from './combat-rules/priority.mjs'

function mergeReplacementOrderMaps(previous = {}, next = {}) {
  const merged = { ...previous }
  for (const [key, value] of Object.entries(next)) {
    if (Array.isArray(previous[key]) && Array.isArray(value)) {
      const declines = previous[key].filter((id) => typeof id === 'string' && id.startsWith('__decline__:'))
      merged[key] = [...new Set([...declines, ...value])]
    } else {
      merged[key] = value
    }
  }
  return merged
}

registerProcedureCompletionHandler('combatDamage', (seats, turnState, bindings, triggerDefinitions) => {
  const context = bindings.replacementContext ?? {}
  const orders = bindings.replacementOrders
  const resolveOptions = orders === undefined
    ? {}
    : context.phase === 'damage'
      ? { damageOrders: mergeReplacementOrderMaps(context.damageOrders, orders) }
      : { replacementOrders: mergeReplacementOrderMaps(context.damageOrders, orders) }
  const result = resolveCombatDamage(seats, turnState, triggerDefinitions, resolveOptions)
  if (!result.ok || result.pendingKeywordChoice) return result
  turnState.damageResolved = true
  if (result.gameOver) {
    turnState.step = null
    turnState.activeSeatId = null
    turnState.prioritySeatId = null
    turnState.passedPrioritySeatIds = []
    turnState.gameOver = true
    turnState.winnerSeatId = result.winnerSeatId
  } else if (result.turnEnded) {
    const nextState = advanceTurnWithCombat(seats, { ...turnState, damageResolved: true })
    for (const key of Object.keys(turnState)) {
      if (!Object.hasOwn(nextState, key)) delete turnState[key]
    }
    Object.assign(turnState, nextState)
  } else {
    turnState.prioritySeatId = turnState.activeSeatId
    turnState.passedPrioritySeatIds = []
  }
  return result
})

registerProcedureCompletionHandler('beginTurnReplacement', (seats, turnState, bindings) => {
  const accepted = Number(bindings.skipTurnAccepted?.value ?? bindings.skipTurnAccepted) === 1
  const declined = Array.isArray(bindings.declinedSkipCardIds) ? [...bindings.declinedSkipCardIds] : []
  if (accepted && Number.isSafeInteger(bindings.skipTurnTargetSeatId)) {
    turnState.skippedTurnSeatIds = [...(turnState.skippedTurnSeatIds ?? []), bindings.skipTurnTargetSeatId]
  } else if (typeof bindings.skipTurnCardId === 'string') {
    declined.push(bindings.skipTurnCardId)
  }
  const nextState = advanceTurnWithCombat(seats, turnState, bindings.departingSeatId ?? null, {
    declinedSkipCardIds: accepted ? [] : declined,
  })
  for (const key of Object.keys(turnState)) {
    if (!Object.hasOwn(nextState, key)) delete turnState[key]
  }
  Object.assign(turnState, nextState)
  return { ok: true, turnEnded: true }
})
