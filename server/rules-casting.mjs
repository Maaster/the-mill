import { resolveCastSourceAndPermissions } from './rules-casting/zones.mjs'
import { validateCastOptions, validateCastTimingAndRestrictions } from './rules-casting/legality.mjs'
import { resolvePrimarySpellTargets } from './rules-casting/targets.mjs'
import { resolveModeTargets } from './rules-casting/modal-targets.mjs'
import { prepareAdditionalCostParts } from './rules-casting/additional-cost-parts.mjs'
import { calculateSpellCostModifiers } from './rules-casting/cost-increases-and-taxes.mjs'
import { calculateAndPlanSpellPayment } from './rules-casting/cost-payment.mjs'
import { placeSpellOnStackAndPayCosts } from './rules-casting/spell-push-and-payment.mjs'
import { emitPostCastTriggersAndCopies } from './rules-casting/triggers.mjs'
import { withDerivationCache } from './rules-characteristics.mjs'
import { resetMandatoryLoopTracker } from './engine/mandatory-loop-detector.mjs'

export {
  activateGuardianAngelAction,
  castCompanion,
  discardCirclingVultures,
  paySearchLockExemption,
} from './rules-casting/special-actions.mjs'

export { KEYWORD_ABILITY_SOURCE_ZONES, activateKeywordAbility } from './rules-keyword-activations.mjs'

// CR 601.2 casting pipeline orchestrated across acyclic sub-modules in exact interleaved step order.
export function castSpell(
  seats,
  turnState,
  actorSeatId,
  cardId,
  definition,
  targets = {},
  triggerDefinitions = [],
  choices = {},
) {
  const ctx = {
    seats,
    turnState,
    actorSeatId,
    cardId,
    definition,
    targets,
    triggerDefinitions,
    choices,
    castSpell,
  }
  // Phases 1–4b2 are pure read-only legality, targeting, and cost/payment planning queries:
  // share one derivation cache across all pre-mutation phases before Phase 5 mutates zones/mana.
  const preMutationResult = withDerivationCache(seats, turnState, () => {
    // Phase 1: source zone, face & cast-permission resolution
    const phase1 = resolveCastSourceAndPermissions(ctx)
    if (phase1 !== undefined) return phase1
    // Phase 2a: pre-target cast options
    const phase2a = validateCastOptions(ctx)
    if (phase2a !== undefined) return phase2a
    // Phase 3a: primary target declaration & validation
    const phase3a = resolvePrimarySpellTargets(ctx)
    if (phase3a !== undefined) return phase3a
    // Phase 2b: post-target timing & static castability restrictions
    const phase2b = validateCastTimingAndRestrictions(ctx)
    if (phase2b !== undefined) return phase2b
    // Phase 4a: additional cost parts & teamwork
    const phase4a = prepareAdditionalCostParts(ctx)
    if (phase4a !== undefined) return phase4a
    // Phase 3b: modal targets
    const phase3b = resolveModeTargets(ctx)
    if (phase3b !== undefined) return phase3b
    // Phase 4b: alternate/additional costs, modifiers, reductions, increases & mana payment
    const phase4b1 = calculateSpellCostModifiers(ctx)
    if (phase4b1 !== undefined) return phase4b1
    const phase4b2 = calculateAndPlanSpellPayment(ctx)
    if (phase4b2 !== undefined) return phase4b2
    return undefined
  })
  if (preMutationResult !== undefined) return preMutationResult
  // Phase 5: stack-object assembly, putObjectOnStack, zone movement & cost execution
  const phase5 = placeSpellOnStackAndPayCosts(ctx)
  if (phase5 !== undefined) return phase5
  resetMandatoryLoopTracker(turnState)
  // Phase 6: post-cast events, trigger queueing & spell-cast copy mechanics
  return emitPostCastTriggersAndCopies(ctx)
}
