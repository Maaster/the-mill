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

export {
  MANDATORY_DECISION_KINDS,
  applyTargetGroupToPayload,
  buildInspectionResolution,
  canBlockerBlockAttacker,
  chooseActionV1,
  collectAiManaSources,
  createRng,
  estimateTotalAvailableMana,
  evaluateBoardState,
  evaluateHandCardValue,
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
  simulateCombatExchange,
  solveManaForCost,
}

export function chooseAction(seats, turnState, seatId, options = {}) {
  const rng = options.rng ?? createRng(options.seed ?? 1)
  const candidates = options.candidates ?? getCandidateActions(seats, turnState, seatId, { ...options, rng })
  if (!candidates || candidates.length === 0) return null
  if (candidates.length === 1 && options.policy !== 'v1' && typeof options.policy !== 'function') return candidates[0]

  // Pluggable policy dispatch: custom function, 'v1' board-aware heuristics, or default 'v0' baseline
  if (typeof options.policy === 'function') {
    return options.policy(seats, turnState, seatId, candidates, { ...options, rng })
  }
  if (options.policy === 'v1') {
    return chooseActionV1(seats, turnState, seatId, candidates, { ...options, rng })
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
