import {
  MAX_STACK_DEPTH,
  STACK_CONTINUATION_FIELDS,
  putObjectOnStack,
  validPendingKeywordChoice,
  validStackObject,
} from './rules-stack/core.mjs'
import {
  abilityHasTargetGroups,
  activateWithDeclaredTarget,
  activateWithTargetGroups,
  declaredAbilityTarget,
  declaredAbilityTargetGroups,
  withoutTargetSlots,
} from './rules-stack/target-wrappers.mjs'
import {
  resolveActivationSetup,
  validateActivationPhase1And2,
} from './rules-stack/activation-eligibility.mjs'
import { resolveActivationTargetsPhase } from './rules-stack/activation-legality.mjs'
import { validateAndPlanActivationCostsPhase } from './rules-stack/activation-costs.mjs'
import { buildActivationInstructionsPhase } from './rules-stack/activation-instructions.mjs'
import { executeActivationPhase } from './rules-stack/activation-execution.mjs'
import { withDerivationCache } from './rules-characteristics.mjs'
import { resetMandatoryLoopTracker } from './engine/mandatory-loop-detector.mjs'

export {
  MAX_STACK_DEPTH,
  STACK_CONTINUATION_FIELDS,
  abilityHasTargetGroups,
  putObjectOnStack,
  validPendingKeywordChoice,
  validStackObject,
  withoutTargetSlots,
}
export {
  beginKeywordChoice,
  clockwiseSeats,
  entryProgramSteps,
  getChoiceCreatureCandidates,
  pendingChoice,
  queueTriggeredAbilities,
  resolveInstructionTemplate,
  startNextTriggeredTargetChoice,
} from './rules-triggers/queue.mjs'
export {
  cycleCard,
  discardMadnessCard,
  getCyclingOffer,
  resolveMadness,
} from './rules-stack/cycling-madness.mjs'

export function activateLandAbility(
  seats,
  turnState,
  actorSeatId,
  cardId,
  abilityIndex = 0,
  targetCardId,
  xValue,
  targetSeatId,
  discardCardId,
  graveyardCardId,
  sacrificeCreatureCardId,
  sacrificeLandCardId,
  graveyardCostCardIds,
  additionalPermanentCostCardIds,
  secondTargetCardId,
  targetStackObjectId,
  chosenManaColor,
  chosenManaColors,
  hybridManaPayments,
  targetCardIds,
  selectedTargetSeatIdsInput,
  damageTargetSeatId,
  discardCardIdsInput,
  chosenCardName,
  chosenDamageSourceCardId,
  secondTargetCounterRemovalsInput,
  modeChoiceId,
  targetDivisions,
  costPayments,
  sourceCounterRemovalsInput,
  // B5: the chosen target groups (engine/target-groups.mjs).
  targetGroups,
  // A client is offered the groups one at a time (engine/target-group-choice.mjs).
  askTargetGroups,
) {
  return activateAbilityWithRequest(seats, turnState, {
    targetGroups,
    askTargetGroups,
    actorSeatId,
    cardId,
    abilityIndex,
    targetCardId,
    xValue,
    targetSeatId,
    discardCardId,
    graveyardCardId,
    sacrificeCreatureCardId,
    sacrificeLandCardId,
    graveyardCostCardIds,
    additionalPermanentCostCardIds,
    secondTargetCardId,
    targetStackObjectId,
    chosenManaColor,
    chosenManaColors,
    hybridManaPayments,
    targetCardIds,
    selectedTargetSeatIdsInput,
    damageTargetSeatId,
    discardCardIdsInput,
    chosenCardName,
    chosenDamageSourceCardId,
    secondTargetCounterRemovalsInput,
    modeChoiceId,
    targetDivisions,
    costPayments,
    sourceCounterRemovalsInput,
  })
}

function activateAbilityWithRequest(seats, turnState, request) {
  // Read-only setup, eligibility, target validation, cost planning, and stack-request assembly
  // share a single derivation cache before putObjectOnStack / executeActivationPhase mutate state.
  const preCheck = withDerivationCache(seats, turnState, () => {
    const setup = resolveActivationSetup(seats, turnState, request)
    if (!setup.ok) return { early: setup }
    const { ability, card } = setup
    // B5: two to four declared targets (engine/target-groups.mjs).
    const groupDeclarations = request.declaredTargetChosen === true ? null : declaredAbilityTargetGroups(ability)
    if (groupDeclarations) return { groupDeclarations, card }
    const declaredTarget = request.declaredTargetChosen === true ? null : declaredAbilityTarget(ability)
    if (declaredTarget) return { declaredTarget, ability, card }
    const phase12 = validateActivationPhase1And2(seats, turnState, request, setup)
    if (!phase12.ok) return { early: phase12 }
    const phase3 = resolveActivationTargetsPhase(seats, turnState, request, { ...setup, ...phase12 })
    if (!phase3.ok) return { early: phase3 }
    const phase4 = validateAndPlanActivationCostsPhase(seats, turnState, request, { ...setup, ...phase12, ...phase3 })
    if (!phase4.ok) return { early: phase4 }
    const phase5 = buildActivationInstructionsPhase(
      seats, turnState, request, { ...setup, ...phase12, ...phase3, ...phase4 },
    )
    if (!phase5.ok) return { early: phase5 }
    return { ready: { ...setup, ...phase12, ...phase3, ...phase4, ...phase5 } }
  })
  if (preCheck.early) return preCheck.early
  if (preCheck.groupDeclarations) {
    return activateWithTargetGroups(seats, turnState, request, preCheck.groupDeclarations, preCheck.card, activateAbilityWithRequest)
  }
  if (preCheck.declaredTarget) {
    return activateWithDeclaredTarget(seats, turnState, request, preCheck.ability, preCheck.declaredTarget, preCheck.card, activateAbilityWithRequest)
  }
  const response = putObjectOnStack(seats, turnState, request.actorSeatId, preCheck.ready.stackRequest)
  if (!response.ok) return response
  resetMandatoryLoopTracker(turnState)
  return executeActivationPhase(
    seats, turnState, request, preCheck.ready, response,
  )
}
