// Driver-agnostic AI decision core (`chooseAction(seats, turnState, seatId, options)`).
// Operates purely on redacted `table-state` / `turn-state` snapshots with seeded RNG.

import { createRng } from './rng.mjs'
import { getCandidateActions } from './candidate-actions.mjs'
import {
  applyTargetGroupToPayload,
  buildInspectionResolution,
  getEffectDecisionActions,
  getPendingChoiceActions,
  pickAttackSacrificeAnswer,
  pickTargetGroupAnswer,
} from './decision-responder.mjs'
import {
  collectAiManaSources,
  estimateTotalAvailableMana,
  parseManaCostString,
  planManaForCost,
  solveManaForCost,
} from './mana-solver.mjs'
import { pickInitialTargetsForSpell, planSpellCast } from './spell-casting-planner.mjs'
import {
  MANDATORY_DECISION_KINDS,
  canBlockerBlockAttacker,
  chooseActionV1,
  evaluateBoardState,
  evaluateHandCardValue,
  evaluatePermanentThreat,
  simulateCombatExchange,
} from './heuristics-policy.mjs'
import { EASY_DEFAULT_TEMPERATURE, chooseActionEasy, softmaxPick } from './easy-policy.mjs'
import {
  chooseActionMedium,
  computeOpponentThreatScores,
  rankMediumCandidates,
  refineDecisionActionMedium,
} from './medium-policy.mjs'
import { evaluateBoardStateV2, evaluatePermanentQualityV2 } from './board-evaluator.mjs'
import {
  HARD_DEFAULT_TIME_BUDGET_MS,
  chooseActionHard,
  rankHardCandidates,
} from './hard-policy.mjs'
import {
  selectHardActionInWorker,
  terminateHardAiWorker,
} from './hard-worker.mjs'

export const AI_DIFFICULTIES = Object.freeze(['easy', 'medium', 'hard'])
export const AI_POLICY_IDS = Object.freeze(['v0', 'v1', 'easy', 'medium', 'hard'])

export function isAiDifficulty(value) {
  return typeof value === 'string' && AI_DIFFICULTIES.includes(value)
}

export function normalizeAiPolicy(input, fallback = 'v0') {
  if (typeof input === 'function') return input
  if (typeof input === 'string') {
    const clean = input.trim().toLowerCase()
    if (AI_POLICY_IDS.includes(clean)) return clean
  }
  return fallback
}

export function resolveAiDifficulty(input, fallback = null) {
  if (input && typeof input === 'object') {
    const fromDiff = resolveAiDifficulty(input.difficulty, null)
    if (fromDiff) return fromDiff
    return resolveAiDifficulty(input.policy, fallback)
  }
  if (typeof input === 'string') {
    const clean = input.trim().toLowerCase()
    if (AI_DIFFICULTIES.includes(clean)) return clean
  }
  return fallback
}

export function resolveAiSeatConfig({ difficulty = undefined, policy = undefined } = {}) {
  const validDiff = resolveAiDifficulty(difficulty, null)
  const validPol = typeof policy === 'string' && AI_POLICY_IDS.includes(policy.trim().toLowerCase())
    ? policy.trim().toLowerCase()
    : null

  if (validDiff) {
    return {
      difficulty: validDiff,
      policy: validPol === 'v0' || validPol === 'v1' ? validPol : validDiff,
    }
  }
  if (validPol) {
    if (AI_DIFFICULTIES.includes(validPol)) {
      return { difficulty: validPol, policy: validPol }
    }
    return { difficulty: null, policy: validPol }
  }
  return { difficulty: 'medium', policy: 'medium' }
}

export {
  EASY_DEFAULT_TEMPERATURE,
  HARD_DEFAULT_TIME_BUDGET_MS,
  MANDATORY_DECISION_KINDS,
  applyTargetGroupToPayload,
  buildInspectionResolution,
  canBlockerBlockAttacker,
  chooseActionEasy,
  chooseActionHard,
  chooseActionMedium,
  chooseActionV1,
  collectAiManaSources,
  computeOpponentThreatScores,
  createRng,
  estimateTotalAvailableMana,
  evaluateBoardState,
  evaluateBoardStateV2,
  evaluateHandCardValue,
  evaluatePermanentQualityV2,
  evaluatePermanentThreat,
  getCandidateActions,
  getEffectDecisionActions,
  getPendingChoiceActions,
  parseManaCostString,
  pickAttackSacrificeAnswer,
  pickInitialTargetsForSpell,
  pickTargetGroupAnswer,
  planManaForCost,
  planSpellCast,
  rankHardCandidates,
  rankMediumCandidates,
  refineDecisionActionMedium,
  selectHardActionInWorker,
  simulateCombatExchange,
  softmaxPick,
  solveManaForCost,
  terminateHardAiWorker,
}

export function chooseAction(seats, turnState, seatId, options = {}) {
  const rng = options.rng ?? createRng(options.seed ?? 1)
  const policyId = typeof options.policy === 'function'
    ? null
    : normalizeAiPolicy(options.policy ?? options.difficulty, 'v0')
  const useTacticalExpansion = policyId === 'medium' || policyId === 'hard'
  const candidates = options.candidates ?? getCandidateActions(seats, turnState, seatId, {
    ...options,
    rng,
    expandCandidates: options.expandCandidates ?? useTacticalExpansion,
    allowMultiBlock: options.allowMultiBlock ?? useTacticalExpansion,
  })
  if (!candidates || candidates.length === 0) return null

  if (typeof options.policy === 'function') {
    return options.policy(seats, turnState, seatId, candidates, { ...options, rng })
  }

  if (policyId === 'easy') {
    return chooseActionEasy(seats, turnState, seatId, candidates, { ...options, policy: 'easy', rng })
  }
  if (policyId === 'hard') {
    return chooseActionHard(seats, turnState, seatId, candidates, { ...options, policy: 'hard', rng })
  }
  if (policyId === 'medium') {
    return chooseActionMedium(seats, turnState, seatId, candidates, { ...options, policy: 'medium', rng })
  }
  if (policyId === 'v1') {
    return chooseActionV1(seats, turnState, seatId, candidates, { ...options, policy: 'v1', rng })
  }
  if (candidates.length === 1) return candidates[0]

  // Tier 1: Mandatory / pending-choice resolution
  const mandatory = candidates.filter((a) => MANDATORY_DECISION_KINDS.has(a.kind))
  if (mandatory.length > 0) {
    return rng.weightedPick(mandatory, (a) => a.weight ?? 1)
  }

  // Tier 2: Always play a land first when able in main phase
  const landPlays = candidates.filter((a) => a.kind === 'play-land')
  if (landPlays.length > 0) {
    return rng.pick(landPlays)
  }

  // Tier 3: Combat declarations (declare attackers / blockers before passing)
  const attacks = candidates.filter((a) => a.kind === 'declare-attacker')
  if (attacks.length > 0) {
    const forced = attacks.filter((a) => a.isForcedAttacker === true)
    if (forced.length > 0) {
      return rng.weightedPick(forced, (a) => a.weight ?? 1)
    }
    if (rng.next() < 0.85) {
      return rng.weightedPick(attacks, (a) => a.weight ?? 1)
    }
    const pass = candidates.find((a) => a.kind === 'pass-priority')
    if (pass) return pass
  }

  const blocks = candidates.filter((a) => a.kind === 'declare-blocker')
  if (blocks.length > 0) {
    if (rng.next() < 0.75) {
      return rng.weightedPick(blocks, (a) => a.weight ?? 1)
    }
    const pass = candidates.find((a) => a.kind === 'pass-priority')
    if (pass) return pass
  }

  // Tier 4: Cast affordable spells or activate abilities (prefer casting in main phase)
  const proactive = candidates.filter((a) =>
    a.kind === 'cast-spell'
    || a.kind === 'activate-land-ability'
    || a.kind === 'activate-keyword-ability'
    || a.kind === 'cycle-card'
    || a.kind === 'roll-planar-die')

  if (proactive.length > 0) {
    const pass = candidates.find((a) => a.kind === 'pass-priority')
    if (!pass || rng.next() < 0.9) {
      return rng.weightedPick(proactive, (a) => a.weight ?? 1)
    }
    return pass
  }

  // Tier 5: Pass priority
  return candidates.find((a) => a.kind === 'pass-priority') ?? candidates[0]
}
