import { cardHasRule } from '../card-rules.mjs'
import { COST_PART_ZONES, costPartsForX, validateCostPayment } from '../engine/costs.mjs'
import { isCostPaymentProhibited } from '../engine/domains/casting-and-spells.mjs'
import { countBlackSymbolsInAbilityCost, getDroughtSwampSacrificeCount } from '../engine/domains/cost-and-static-modifiers.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, hasLostAllAbilities } from '../rules-characteristics.mjs'
import { getCounterAmount } from '../rules-state/rules-counters.mjs'
import { validateActivationSacrificeCosts } from './activation-costs.mjs'

export function validatePreCommitActivationCosts({
  ability,
  activationCostChangeResult,
  actorSeatId,
  additionalPermanentCostCards,
  card,
  costPayments,
  discardCostCards,
  grantedEquipment,
  grantedEquipmentCounterCost,
  hasRemoveAllCountersCost,
  hasRemoveAnyCountersCost,
  sacrificedCreature,
  sacrificedLand,
  seats,
  secondTarget,
  secondTargetCounterRemovals,
  sourceCounterRemovals,
  sourceZone,
  turnState,
  xValue,
}) {
  const sacrificeCostCardIds = [
    ...(ability.cost.additionalPermanent?.action === 'sacrifice'
      ? additionalPermanentCostCards.map((permanent) => permanent.card.id)
      : []),
    ...(sacrificedLand ? [sacrificedLand.card.id] : []),
    ...(sacrificedCreature ? [sacrificedCreature.card.id] : []),
    ...(sourceZone === 'battlefield' && ability.cost.exileSource !== true
      && ability.cost.sacrificeSource !== false && ability.cost.unattachSource !== true
      ? [card.id]
      : []),
    ...(sourceZone === 'battlefield' && ability.cost.sacrificeGrantedEquipment === true
      && grantedEquipment
      ? [grantedEquipment.card.id]
      : []),
  ]
  if (sacrificeCostCardIds.some((id) => {
    const f = findBattlefieldCard(seats, id)
    return f && isCostPaymentProhibited(seats, turnState, 'sacrifice', f.card,
      deriveCardCharacteristics(f.card, turnState.continuousEffects ?? [], seats, turnState))
  })) {
    return { ok: false, error: 'Players cannot sacrifice nonland permanents to activate abilities right now.' }
  }
  const sourceHasSeparateDepartureCost = sourceZone === 'battlefield'
    && (ability.cost.exileSource === true
      || (ability.cost.sacrificeSource !== false && ability.cost.unattachSource !== true)
      || ability.cost.returnSourceToHand === true
      || ability.cost.putSourceOnLibraryBottom === true)
  const additionalCostAlsoRemovesSource = ['sacrifice', 'exile', 'returnToHand']
    .includes(ability.cost.additionalPermanent?.action)
    && additionalPermanentCostCards.some((permanent) => permanent.card.id === card.id)
  if (sourceHasSeparateDepartureCost && additionalCostAlsoRemovesSource) {
    return { ok: false, error: 'The source cannot pay multiple zone-changing costs.' }
  }
  const additionalDepartureCardIds = ['sacrifice', 'exile', 'returnToHand']
    .includes(ability.cost.additionalPermanent?.action)
    ? additionalPermanentCostCards.map((permanent) => permanent.card.id)
    : []
  const otherDepartureCardIds = [
    ...(sacrificedLand ? [sacrificedLand.card.id] : []),
    ...(sacrificedCreature ? [sacrificedCreature.card.id] : []),
    ...(sourceHasSeparateDepartureCost ? [card.id] : []),
  ]
  if (new Set([...additionalDepartureCardIds, ...otherDepartureCardIds]).size
    !== additionalDepartureCardIds.length + otherDepartureCardIds.length) {
    return { ok: false, error: 'A permanent cannot pay more than one zone-changing cost.' }
  }
  const sacrificeCostValidation = validateActivationSacrificeCosts(seats, sacrificeCostCardIds)
  if (!sacrificeCostValidation.ok) return sacrificeCostValidation

  const droughtSwamps = getDroughtSwampSacrificeCount(seats, turnState, countBlackSymbolsInAbilityCost(ability.cost), cardHasRule, hasLostAllAbilities)
  const costParts = [
    ...costPartsForX(ability.cost.parts ?? [], xValue),
    ...(activationCostChangeResult.additionalParts ?? []),
    ...(droughtSwamps > 0 ? [{ sacrifice: { filter: { subtype: 'Swamp' }, count: droughtSwamps } }] : []),
  ]
  const sourceLeavesByCost = sourceHasSeparateDepartureCost || ability.cost.discardSource === true
    || ability.cost.exileSource === true || ability.cost.putSourceOnLibraryBottom === true
  const costPartOptions = {
    payer: 'this ability',
    sourceMayPay: (kind) => !sourceLeavesByCost && COST_PART_ZONES[kind] === sourceZone
      && !(['tapUntapped', 'waterbend'].includes(kind) && ability.cost.tap === true)
      && !(kind === 'untapTapped' && ability.cost.untapSource === true),
  }
  if (costParts.length) {
    const costPartError = validateCostPayment(seats, turnState, actorSeatId, card.id, costParts, costPayments ?? [], costPartOptions)
    if (costPartError) return { ok: false, error: costPartError }
    const otherCostCardIds = new Set([...additionalPermanentCostCards.map((permanent) => permanent.card.id),
      sacrificedLand?.card.id, sacrificedCreature?.card.id, ...discardCostCards.map((discarded) => discarded?.id)])
    if ((costPayments ?? []).some((p) => (p?.cardIds ?? []).some((id) => otherCostCardIds.has(id)))) {
      return { ok: false, error: 'An object cannot pay more than one cost.' }
    }
  } else if (costPayments !== undefined) {
    return { ok: false, error: 'That ability has no costs to choose objects for.' }
  }

  const counterRequirementsByCard = new Map()
  const addCounterRequirement = (targetCard, counterType, amount) => {
    if (typeof targetCard?.id !== 'string'
      || typeof counterType !== 'string' || !Number.isSafeInteger(amount) || amount <= 0) return
    let requirement = counterRequirementsByCard.get(targetCard.id)
    if (!requirement) {
      requirement = { card: targetCard, byType: new Map() }
      counterRequirementsByCard.set(targetCard.id, requirement)
    }
    requirement.byType.set(counterType, (requirement.byType.get(counterType) ?? 0) + amount)
  }
  if (ability.cost.removeTimeCounters !== undefined) {
    addCounterRequirement(card, 'time', ability.cost.removeTimeCounters)
  }
  if (ability.cost.removeCounter !== undefined && ability.cost.removeCounter.counterType !== 'any') {
    addCounterRequirement(
      card,
      ability.cost.removeCounter.counterType,
      ability.cost.removeCounter.amount === 'x' ? xValue : ability.cost.removeCounter.amount,
    )
  }
  for (const { counterType, amount } of sourceCounterRemovals) addCounterRequirement(card, counterType, amount)
  if (ability.cost.sourceCounter !== undefined) {
    addCounterRequirement(card, ability.cost.sourceCounter.counterType, ability.cost.sourceCounter.amount)
  }
  if (hasRemoveAnyCountersCost) {
    addCounterRequirement(card, ability.cost.removeAnyCounters.counterType, xValue)
  }
  if (hasRemoveAllCountersCost) {
    addCounterRequirement(card, ability.cost.removeAllCounters.counterType, xValue)
  }
  if (ability.cost.additionalPermanent?.action === 'removeCounters') {
    let remainingCounterCost = ability.cost.additionalPermanent.amount
    const counterType = ability.cost.additionalPermanent.counterType
    for (const permanent of additionalPermanentCostCards) {
      const removed = Math.min(remainingCounterCost, getCounterAmount(permanent.card, counterType))
      addCounterRequirement(permanent.card, counterType, removed)
      remainingCounterCost -= removed
      if (remainingCounterCost <= 0) break
    }
  }
  if (secondTarget) {
    for (const { counterType, amount } of secondTargetCounterRemovals) {
      addCounterRequirement(secondTarget.card, counterType, amount)
    }
  }
  if (ability.removeAllCountersFromGrantedEquipment !== undefined && grantedEquipment) {
    addCounterRequirement(grantedEquipment.card, ability.removeAllCountersFromGrantedEquipment, grantedEquipmentCounterCost)
  }
  for (const { card: counterCard, byType } of counterRequirementsByCard.values()) {
    for (const [counterType, amount] of byType) {
      if (getCounterAmount(counterCard, counterType) >= amount) continue
      return { ok: false, error: counterCard.id === card.id
        ? 'The source does not have enough counters to pay the combined ability costs.'
        : 'The selected permanent does not have enough counters to pay the combined ability costs.' }
    }
  }
  const additionalSacrificeSnapshots = ability.cost.additionalPermanent?.action === 'sacrifice'
    ? additionalPermanentCostCards.filter((permanent) => permanent?.card).map((permanent) => {
      const characteristics = deriveCardCharacteristics(permanent.card, turnState.continuousEffects ?? [], seats, turnState)
      return { id: permanent.card.id, name: permanent.card.name, power: characteristics.power,
        toughness: characteristics.toughness, manaValue: permanent.card.cmc }
    })
    : []
  return {
    ok: true,
    costParts,
    costPartOptions,
    additionalSacrificeSnapshots,
  }
}
