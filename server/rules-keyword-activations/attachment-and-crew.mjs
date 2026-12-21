import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  hasCreatureSubtype,
  isCreature,
  isSeatCommanderCard,
} from '../rules-characteristics.mjs'
import { saddledByData } from '../engine/damage-history.mjs'
import { payableLife, auraSwapProgram, crewProgram, detachProgram } from '../engine/spell-cast-helpers.mjs'
import { activeRuleList } from '../engine/card-definition.mjs'
import { applyActivationCostChanges } from '../engine/activation-cost-helpers.mjs'
import {
  canUseFirstEquipFree,
  getAttachedEquipCostReduction,
  getGrantedCrewValues,
  getGrantedEquipCosts,
  getGrantedSaddleValues,
  hasEquipAsInstant,
  isPermanentCantBeEquipped,
  isPermanentCantCrew,
  recordEquipActivatedThisTurn,
} from '../engine/equip-and-crew-statics.mjs'
import {
  markEnergyPaidOrLostThisTurn,
  markSeatLostLifeThisTurn,
  performStateBasedActions,
  sacrificePermanentForRules,
} from '../rules-state.mjs'
import { adjustPermanentCounter, getCounterAmount, getPermanentCounterTypes } from '../rules-state/rules-counters.mjs'
import { equipProgram } from '../engine/common-programs.mjs'
import {
  doesBattlefieldProhibitLifePaymentForCosts,
  getCardEquipAbility,
  getCardRuleDefinition,
} from '../card-rules.mjs'
import { evaluateCondition } from '../engine/quantities.mjs'
import {
  applyCommonKeywordCostModifiers,
  discardHandCardWithMadness,
  finalizeStackActivation,
  payableHybridCost,
  rejectUnexpectedTargetAndX,
  resolveManaPayment,
  validateBaseAbilityAccess,
  validateTargetProtections,
} from './shared.mjs'

function activateEquip(ctx) {
  const {
    seats, turnState, actorSeatId, seat, card, source, sourceZone,
    keywordAbilities, targetCardId, costCardIds, discardCardId, keywordCostIndex, equipCounterType,
  } = ctx
  let ability = keywordAbilities?.equip
  if (source) {
    const grantedEquips = getGrantedEquipCosts(seats, turnState, actorSeatId, card, getCardRuleDefinition)
    if (grantedEquips.length > 0) {
      const baseOptions = ability
        ? (Array.isArray(ability.manaCosts) ? ability.manaCosts : [{ manaCost: ability.manaCost }])
        : []
      ability = {
        ...(ability ?? { keyword: 'Equip', sourceZone: 'battlefield', sorcerySpeed: true }),
        manaCosts: [...baseOptions, ...grantedEquips],
      }
    }
  }
  const baseErr = validateBaseAbilityAccess(ctx, ability, {
    allowKeywordCostIndex: Array.isArray(ability?.manaCosts),
    skipSorceryCheck: true,
  })
  if (baseErr) return baseErr
  if (Array.isArray(ability.manaCosts)) {
    const selectedCostIndex = keywordCostIndex ?? (ability.manaCosts.length === 1 ? 0 : undefined)
    if (!Number.isSafeInteger(selectedCostIndex) || selectedCostIndex < 0 || selectedCostIndex >= ability.manaCosts.length) {
      return { ok: false, error: 'Choose a valid Equip cost.' }
    }
    const selectedCost = ability.manaCosts[selectedCostIndex]
    const structuredCost = selectedCost && typeof selectedCost === 'object'
      && ('manaCost' in selectedCost || 'targetKind' in selectedCost || 'targetRestriction' in selectedCost
        || 'targetSubtype' in selectedCost || 'targetPowerAtLeast' in selectedCost || 'targetToughnessAtLeast' in selectedCost
        || 'energyCost' in selectedCost || 'sorcerySpeed' in selectedCost || 'abilityLabel' in selectedCost
        || 'discardCardAsCost' in selectedCost || 'sacrificeArtifactAsCost' in selectedCost || 'removeCounterCost' in selectedCost
        || 'lifeCost' in selectedCost || 'lifeCostPerCardInHand' in selectedCost || 'genericCostReductionPerEquipment' in selectedCost
        || 'genericCostReductionPerTargetPower' in selectedCost || 'genericCostReductionForColorlessTarget' in selectedCost)
      ? selectedCost
      : { manaCost: selectedCost }
    ability = { ...ability, ...structuredCost }
    if (ability.lifeCostPerCardInHand === true) {
      ability = { ...ability, lifeCost: seat.handCards?.length ?? 0 }
    }
  }
  const discardCardAsEquipCost = ability.discardCardAsCost === true
  const sacrificeCreatureAsEquipCost = ability.sacrificeCreatureAsCost === true
  const sacrificeArtifactAsEquipCost = ability.sacrificeArtifactAsCost === true
  const sacrificeNonlandPermanentAsEquipCost = ability.sacrificeNonlandPermanentAsCost === true
  const removeCounterAsEquipCost = ability.removeCounterCost !== undefined
  const equipEnergyCost = ability.energyCost
  if (!ability.manaCost && !discardCardAsEquipCost && !sacrificeCreatureAsEquipCost
    && !sacrificeArtifactAsEquipCost && !sacrificeNonlandPermanentAsEquipCost && !removeCounterAsEquipCost
    && !(Number.isSafeInteger(ability.lifeCost) && ability.lifeCost > 0)
    && ability.lifeCostPerCardInHand !== true
    && !(Number.isSafeInteger(equipEnergyCost) && equipEnergyCost > 0)) {
    return { ok: false, error: `${card.name} needs a structured ${ability.keyword} cost.` }
  }
  if (equipEnergyCost !== undefined
    && (!Number.isSafeInteger(equipEnergyCost) || equipEnergyCost < 1
      || !Number.isSafeInteger(seat.energyCounters) || seat.energyCounters < equipEnergyCost)) {
    return { ok: false, error: 'You do not have enough energy to pay this Equip cost.' }
  }
  const removeCounterType = ability.removeCounterCost?.counterType === 'any'
    ? (typeof equipCounterType === 'string'
      ? getPermanentCounterTypes(card).find((ct) => ct.toLocaleLowerCase('en') === equipCounterType.toLocaleLowerCase('en'))
      : undefined)
    : ability.removeCounterCost?.counterType
  if (removeCounterAsEquipCost && ability.removeCounterCost.counterType === 'any'
    && (typeof equipCounterType !== 'string' || equipCounterType.length === 0 || equipCounterType.length > 40)) {
    return { ok: false, error: 'Choose a counter type to remove for this Equip cost.' }
  }
  if (removeCounterAsEquipCost && removeCounterType === undefined) {
    return { ok: false, error: `There are not enough ${equipCounterType ?? ability.removeCounterCost.counterType} counters to pay this Equip cost.` }
  }
  if (removeCounterAsEquipCost
    && (!Number.isSafeInteger(ability.removeCounterCost.amount) || ability.removeCounterCost.amount < 1
      || getCounterAmount(card, removeCounterType) < ability.removeCounterCost.amount)) {
    return { ok: false, error: `There are not enough ${removeCounterType} counters to pay this Equip cost.` }
  }
  const equipCostIndex = Number.isSafeInteger(keywordCostIndex) ? keywordCostIndex : 0
  if (ability.oncePerTurn === true && card.activatedEquipTurnNumbersByIndex?.[equipCostIndex] === turnState.turnNumber) {
    return { ok: false, error: 'That Equip ability can be activated only once each turn.' }
  }
  if (ability.sorcerySpeed && !hasEquipAsInstant(seats, turnState, actorSeatId, getCardRuleDefinition)
    && (turnState.activeSeatId !== actorSeatId
      || !['precombatMain', 'postcombatMain'].includes(turnState.step)
      || (turnState.stack ?? []).length > 0)) {
    return { ok: false, error: `${ability.keyword} can only be activated as a sorcery.` }
  }
  const xErr = rejectUnexpectedTargetAndX(ctx, ability, { allowTarget: true })
  if (xErr) return xErr
  const targetsPlaneswalker = ability.targetKind === 'planeswalker'
  if (typeof targetCardId !== 'string' || targetCardId.length === 0 || targetCardId.length > 64) {
    return { ok: false, error: `Choose a ${targetsPlaneswalker ? 'planeswalker' : 'creature'} to target with ${ability.keyword}.` }
  }
  const target = findBattlefieldCard(seats, targetCardId)
  const characteristics = target ? deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState) : null
  if (!target || (!targetsPlaneswalker && !isCreature(target.card, characteristics))
    || (targetsPlaneswalker && !/\bPlaneswalker\b/i.test(characteristics.typeLine))) {
    return { ok: false, error: targetsPlaneswalker ? 'The target must be a planeswalker on the battlefield.' : 'The target must be a creature on the battlefield.' }
  }
  if (ability.targetController === 'opponent' ? target.seat.id === actorSeatId : target.seat.id !== actorSeatId) {
    return {
      ok: false,
      error: ability.targetController === 'opponent'
        ? `${ability.keyword} must target a ${targetsPlaneswalker ? 'planeswalker' : 'creature'} an opponent controls.`
        : `${ability.keyword} can only target a ${targetsPlaneswalker ? 'planeswalker' : 'creature'} you control.`,
    }
  }
  const protErr = validateTargetProtections(ctx, target, characteristics)
  if (protErr) return protErr
  if (!/\bEquipment\b/i.test(deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState).typeLine)) {
    return { ok: false, error: 'Only Equipment can activate Equip.' }
  }
  if (isPermanentCantBeEquipped(characteristics)) {
    return { ok: false, error: `${target.card.name} can't be equipped.` }
  }
  if (ability.targetRestriction === 'legendaryCreature' && !/\bLegendary\b/i.test(characteristics.typeLine.split(/\s+[—-]\s+/, 1)[0])) {
    return { ok: false, error: `${ability.keyword} requires a legendary creature target.` }
  }
  if (ability.targetRestriction === 'equipWorthy'
    && (!/\bLegendary\b/i.test(characteristics.typeLine.split(/\s+[—-]\s+/, 1)[0])
      || /\bVillain\b/i.test(characteristics.typeLine.split(/\s+[—-]\s+/, 2)[1] ?? '')
      || !characteristics.colors.some((color) => color === 'R' || color === 'W'))) {
    return { ok: false, error: `${ability.keyword} requires a legendary, non-Villain creature that's red and/or white.` }
  }
  if (ability.targetRestriction === 'commander' && !seats.some((candidateSeat) => isSeatCommanderCard(candidateSeat, target.card))) {
    return { ok: false, error: `${ability.keyword} requires a commander target.` }
  }
  if (ability.targetRestriction === 'creatureToken' && target.card.isToken !== true) {
    return { ok: false, error: `${ability.keyword} requires a creature token target.` }
  }
  if (typeof ability.targetSubtype === 'string' && !hasCreatureSubtype(target.card, ability.targetSubtype, characteristics)) {
    return { ok: false, error: `${ability.keyword} requires a ${ability.targetSubtype} creature target.` }
  }
  if (Number.isSafeInteger(ability.targetToughnessAtLeast)
    && (characteristics.toughness === null || characteristics.toughness < ability.targetToughnessAtLeast)) {
    return { ok: false, error: `${ability.keyword} requires a creature with toughness ${ability.targetToughnessAtLeast} or greater.` }
  }
  if (Number.isSafeInteger(ability.targetPowerAtLeast)
    && (characteristics.power === null || characteristics.power < ability.targetPowerAtLeast)) {
    return { ok: false, error: `${ability.keyword} requires a creature with power ${ability.targetPowerAtLeast} or greater.` }
  }

  let equipDiscardCard
  let equipSacrificeCreature
  let equipSacrificeArtifact
  let equipSacrificeNonlandPermanent
  if (discardCardAsEquipCost) {
    equipDiscardCard = seat.handCards?.find((candidate) => candidate.id === discardCardId)
    if (!equipDiscardCard) return { ok: false, error: 'Choose a card in your hand to discard for this Equip cost.' }
  } else if (sacrificeCreatureAsEquipCost) {
    if (!Array.isArray(costCardIds) || costCardIds.length !== 1) {
      return { ok: false, error: 'Choose a creature you control to sacrifice for this Equip cost.' }
    }
    equipSacrificeCreature = findBattlefieldCard(seats, costCardIds[0])
    if (!equipSacrificeCreature || equipSacrificeCreature.seat.id !== actorSeatId
      || !isCreature(equipSacrificeCreature.card, deriveCardCharacteristics(equipSacrificeCreature.card, turnState.continuousEffects ?? [], seats, turnState))) {
      return { ok: false, error: 'Equip requires sacrificing a creature you control.' }
    }
  } else if (sacrificeArtifactAsEquipCost) {
    if (!Array.isArray(costCardIds) || costCardIds.length !== 1) {
      return { ok: false, error: 'Choose an artifact you control to sacrifice for this Equip cost.' }
    }
    equipSacrificeArtifact = findBattlefieldCard(seats, costCardIds[0])
    if (!equipSacrificeArtifact || equipSacrificeArtifact.seat.id !== actorSeatId
      || !/\bArtifact\b/i.test(equipSacrificeArtifact.card.type_line ?? '')) {
      return { ok: false, error: 'Equip requires sacrificing an artifact you control.' }
    }
  } else if (sacrificeNonlandPermanentAsEquipCost) {
    if (!Array.isArray(costCardIds) || costCardIds.length !== 1) {
      return { ok: false, error: 'Choose another nonland permanent you control to sacrifice for this Equip cost.' }
    }
    equipSacrificeNonlandPermanent = findBattlefieldCard(seats, costCardIds[0])
    if (!equipSacrificeNonlandPermanent || equipSacrificeNonlandPermanent.seat.id !== actorSeatId
      || equipSacrificeNonlandPermanent.card.id === card.id
      || /\bLand\b/i.test(equipSacrificeNonlandPermanent.card.type_line ?? '')) {
      return { ok: false, error: 'Equip requires sacrificing another nonland permanent you control.' }
    }
  } else if (!Array.isArray(costCardIds) || costCardIds.length > 0) {
    return { ok: false, error: 'That Equip cost does not require sacrificing a creature.' }
  }

  let activationCost = payableHybridCost(ctx, ability.manaCost ?? {})
  if (Number.isSafeInteger(ability.genericCostReductionPerLegendary) && ability.genericCostReductionPerLegendary > 0) {
    const legendaryCreatures = seat.battlefieldCards.filter((permanent) => {
      const ch = deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState)
      return /\bLegendary\b/i.test(ch.typeLine.split('—', 1)[0]) && isCreature(permanent, ch)
    }).length
    activationCost = {
      ...ability.manaCost,
      generic: Math.max(-999, (ability.manaCost.generic ?? 0) - legendaryCreatures * ability.genericCostReductionPerLegendary),
    }
  }
  const equipCostReduction = seat.battlefieldCards
    .filter((permanent) => permanent.id !== card.id)
    .reduce((total, permanent) => {
      const equipmentRules = getCardEquipAbility(permanent)
      const equipmentTypeLine = deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState).typeLine
      return /\bEquipment\b/i.test(equipmentTypeLine)
        && Number.isSafeInteger(equipmentRules?.attached.equipCostReduction)
        && equipmentRules.attached.equipCostReduction > 0
        ? total + equipmentRules.attached.equipCostReduction
        : total
    }, 0)
  const equipTarget = typeof targetCardId === 'string' ? seat.battlefieldCards.find((permanent) => permanent.id === targetCardId) : null
  const reductionHolds = (reduction, permanent) => reduction.condition === undefined || evaluateCondition({
    seats, turnState, events: [], bindings: {}, subject: null,
    stackObject: { controllerSeatId: seat.id, sourceCardId: permanent.id },
  }, reduction.condition) === true
  const targetedReduction = (equipTarget ? activeRuleList(seats, turnState, equipTarget, 'equipCostReductions') : [])
    .filter((reduction) => reduction.allYours !== true && reduction.targetsAttached !== true && reductionHolds(reduction, equipTarget))
    .reduce((total, reduction) => total + (Number.isSafeInteger(reduction.generic) ? reduction.generic : 0), 0)
    + seat.battlefieldCards.flatMap((permanent) => activeRuleList(seats, turnState, permanent, 'equipCostReductions').map((reduction) => ({ ...reduction, permanent })))
      .filter((reduction) => reduction.allYours === true && reductionHolds(reduction, reduction.permanent))
      .reduce((total, reduction) => total + (Number.isSafeInteger(reduction.generic) ? reduction.generic : 0), 0)
    + getAttachedEquipCostReduction(seats, turnState, seat, equipTarget, getCardRuleDefinition)
  if (canUseFirstEquipFree(seats, turnState, actorSeatId, getCardRuleDefinition)) {
    activationCost = { generic: 0 }
  } else if (equipCostReduction + targetedReduction > 0) {
    activationCost = { ...activationCost, generic: (activationCost.generic ?? 0) - equipCostReduction - targetedReduction }
  }
  activationCost = { ...(activationCost ?? { generic: 0 }) }
  const costChangeResult = applyActivationCostChanges({
    seats, turnState, actorSeatId, card, sourceZone, ability,
    targetCardIds: [targetCardId], isManaAbility: false, manaCost: activationCost, getCardRuleDefinition,
  })
  const equipSelfReduction = deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)?.selfEquipCostReduction ?? 0
  if (equipSelfReduction > 0) {
    activationCost = { ...activationCost, generic: Math.max(0, (activationCost.generic ?? 0) - equipSelfReduction) }
  }
  const usedFirstReductions = costChangeResult.usedFirstReductions ?? []
  if (Number.isSafeInteger(ability.genericCostReductionIfHandSizeAtMost?.amount)
    && ability.genericCostReductionIfHandSizeAtMost.amount > 0
    && Number.isSafeInteger(ability.genericCostReductionIfHandSizeAtMost.handSizeAtMost)
    && (seat.handCards?.length ?? 0) <= ability.genericCostReductionIfHandSizeAtMost.handSizeAtMost) {
    activationCost = { ...activationCost, generic: Math.max(0, (activationCost.generic ?? 0) - ability.genericCostReductionIfHandSizeAtMost.amount) }
  }
  if (Number.isSafeInteger(ability.genericCostReductionIfMonarch) && ability.genericCostReductionIfMonarch > 0 && turnState.monarchSeatId === actorSeatId) {
    activationCost = { ...activationCost, generic: Math.max(0, (activationCost.generic ?? 0) - ability.genericCostReductionIfMonarch) }
  }
  if (Number.isSafeInteger(ability.genericCostReductionPerEquipment) && ability.genericCostReductionPerEquipment > 0) {
    const equipmentCount = seat.battlefieldCards.filter((permanent) =>
      permanent.id !== card.id
      && /\bEquipment\b/i.test(deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState).typeLine)).length
    activationCost = { ...activationCost, generic: Math.max(0, (activationCost.generic ?? 0) - equipmentCount * ability.genericCostReductionPerEquipment) }
  }
  if (Number.isSafeInteger(ability.genericCostReductionPerTargetColor) && ability.genericCostReductionPerTargetColor > 0) {
    const targetColors = new Set(deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState).colors)
    activationCost = { ...activationCost, generic: Math.max(0, (activationCost.generic ?? 0) - targetColors.size * ability.genericCostReductionPerTargetColor) }
  }
  if (Number.isSafeInteger(ability.genericCostReductionForColorlessTarget) && ability.genericCostReductionForColorlessTarget > 0
    && deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState).colors.length === 0) {
    activationCost = { ...activationCost, generic: Math.max(0, (activationCost.generic ?? 0) - ability.genericCostReductionForColorlessTarget) }
  }
  if (ability.genericCostReductionPerTargetPower === true) {
    const targetPower = deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState).power
    const reduction = Number.isSafeInteger(targetPower) ? Math.max(0, targetPower) : 0
    activationCost = { ...activationCost, generic: Math.max(0, (activationCost.generic ?? 0) - reduction) }
  }
  if (Number.isSafeInteger(ability.genericCostReductionPerTargetPlusOneCounter) && ability.genericCostReductionPerTargetPlusOneCounter > 0) {
    const counterCount = Number.isSafeInteger(target.card.plusOneCounters) ? target.card.plusOneCounters : 0
    activationCost = { ...activationCost, generic: Math.max(0, (activationCost.generic ?? 0) - counterCount * ability.genericCostReductionPerTargetPlusOneCounter) }
  }
  const { payment, error } = resolveManaPayment(ctx, ability, activationCost, {
    allowZeroWithoutMana: discardCardAsEquipCost || sacrificeArtifactAsEquipCost,
  })
  if (error) return error
  if (Number.isSafeInteger(ability.lifeCost) && ability.lifeCost > 0 && seat.lifeTotal < ability.lifeCost) {
    return { ok: false, error: 'You do not have enough life to pay this Equip cost.' }
  }
  if (Number.isSafeInteger(ability.lifeCost) && ability.lifeCost > 0
    && (doesBattlefieldProhibitLifePaymentForCosts(seats) || payableLife(seats, turnState, seat) === 0)) {
    return { ok: false, error: 'A battlefield restriction prevents paying life for this Equip cost.' }
  }
  const targets = [{
    cardId: targetCardId,
    ...(targetsPlaneswalker
      ? { requirePermanent: true, requirePlaneswalker: true, ...(ability.targetController === 'opponent' ? {} : { requireController: true }) }
      : { requireCreature: true, ...(ability.targetController === 'opponent' ? {} : { requireController: true }) }),
    ...(ability.targetController === 'opponent' ? { requireOpponentControlled: true } : {}),
    ...(ability.targetRestriction === 'legendaryCreature' ? { requireLegendary: true } : {}),
    ...(ability.targetRestriction === 'equipWorthy' ? { requireEquipWorthy: true } : {}),
    ...(ability.targetRestriction === 'commander' ? { requireCommander: true, requireController: true } : {}),
    ...(ability.targetRestriction === 'creatureToken' ? { requireToken: true } : {}),
    ...(ability.targetSubtype ? { requireSubtype: ability.targetSubtype } : {}),
    ...(Number.isSafeInteger(ability.targetToughnessAtLeast) ? { requireToughnessAtLeast: ability.targetToughnessAtLeast } : {}),
    ...(Number.isSafeInteger(ability.targetPowerAtLeast) ? { requirePowerAtLeast: ability.targetPowerAtLeast } : {}),
  }]
  return finalizeStackActivation(ctx, ability, {
    targets,
    instructions: [equipProgram(targetCardId, {
      power: ability.powerBonus ?? 0,
      toughness: ability.toughnessBonus ?? 0,
      planeswalker: targetsPlaneswalker === true,
      opponent: ability.targetController === 'opponent',
    })],
    payment,
    usedFirstReductions,
    onPlaced: (stackObject) => {
      recordEquipActivatedThisTurn(turnState, actorSeatId)
      if (ability.oncePerTurn === true) {
        card.activatedEquipTurnNumbersByIndex ??= {}
        card.activatedEquipTurnNumbersByIndex[equipCostIndex] = turnState.turnNumber
      }
      if (Number.isSafeInteger(equipEnergyCost) && equipEnergyCost > 0) {
        seat.energyCounters -= equipEnergyCost
        markEnergyPaidOrLostThisTurn(turnState, seat.id, equipEnergyCost)
      }
      let additionalCostMove
      const events = [{ type: 'ability-targeted', cardId: card.id, seatId: actorSeatId, targetCardId, stackObjectId: stackObject.id }]
      if (removeCounterAsEquipCost) {
        const { amount } = ability.removeCounterCost
        const removed = adjustPermanentCounter(card, removeCounterType, -amount)
        if (removed !== -amount) {
          turnState.stack.pop()
          return { ok: false, error: `The required ${removeCounterType} counter could not be removed.` }
        }
        events.push({ type: 'counter-removed', cardId: card.id, seatId: actorSeatId, counterType: removeCounterType, amount, remaining: getCounterAmount(card, removeCounterType) })
      }
      if (equipSacrificeCreature) {
        const sacrificed = sacrificePermanentForRules(seats, turnState, equipSacrificeCreature.card.id)
        if (!sacrificed) return { ok: false, error: 'The chosen creature could not be sacrificed for the Equip cost.' }
        additionalCostMove = { source: 'battlefield', destination: sacrificed.destination }
        events.push(sacrificed.event)
      }
      if (equipSacrificeArtifact) {
        const sacrificed = sacrificePermanentForRules(seats, turnState, equipSacrificeArtifact.card.id)
        if (!sacrificed) return { ok: false, error: 'The chosen artifact could not be sacrificed for the Equip cost.' }
        additionalCostMove = { source: 'battlefield', destination: sacrificed.destination }
        events.push(sacrificed.event)
      }
      if (equipSacrificeNonlandPermanent) {
        const sacrificed = sacrificePermanentForRules(seats, turnState, equipSacrificeNonlandPermanent.card.id)
        if (!sacrificed) return { ok: false, error: 'The chosen permanent could not be sacrificed for the Equip cost.' }
        additionalCostMove = { source: 'battlefield', destination: sacrificed.destination }
        events.push(sacrificed.event)
      }
      if (Number.isSafeInteger(ability.lifeCost) && ability.lifeCost > 0) {
        seat.lifeTotal -= ability.lifeCost
        markSeatLostLifeThisTurn(turnState, actorSeatId, seats, ability.lifeCost)
        events.push({ type: 'life-changed', seatId: actorSeatId, delta: -ability.lifeCost })
        events.push(...performStateBasedActions(seats, turnState).events)
      }
      if (equipDiscardCard) {
        const { discardedCard, destination } = discardHandCardWithMadness(seats, turnState, seat, equipDiscardCard)
        additionalCostMove = { source: 'hand', destination }
        events.push({ type: 'card-discarded', seatId: actorSeatId, cardId: discardedCard.id })
      }
      return { events, additionalCostMove }
    },
  })
}

function activateReconfigure(ctx) {
  const { seats, turnState, actorSeatId, card, keywordAbilities, targetCardId } = ctx
  const ability = keywordAbilities?.reconfigure
  const baseErr = validateBaseAbilityAccess(ctx, ability)
  if (baseErr) return baseErr
  if (!ability.manaCost) return { ok: false, error: `${card.name} needs a structured ${ability.keyword} cost.` }
  const reconfigureAttached = typeof card.attachedToCardId === 'string'
  const extraErr = rejectUnexpectedTargetAndX(ctx, ability, { allowTarget: !reconfigureAttached })
  if (extraErr) return extraErr
  if (!reconfigureAttached) {
    if (typeof targetCardId !== 'string' || targetCardId.length === 0 || targetCardId.length > 64) {
      return { ok: false, error: `Choose a creature to target with ${ability.keyword}.` }
    }
    const target = findBattlefieldCard(seats, targetCardId)
    const characteristics = target ? deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState) : null
    if (!target || !isCreature(target.card, characteristics)) {
      return { ok: false, error: 'The target must be a creature on the battlefield.' }
    }
    if (target.card.id === card.id) {
      return { ok: false, error: 'Reconfigure must target another creature you control.' }
    }
    if (target.seat.id !== actorSeatId) {
      return { ok: false, error: `${ability.keyword} can only target a permanent you control.` }
    }
    const protErr = validateTargetProtections(ctx, target, characteristics)
    if (protErr) return protErr
  }
  const { activationCost, usedFirstReductions } = applyCommonKeywordCostModifiers(ctx, ability, payableHybridCost(ctx, ability.manaCost))
  const { payment, error } = resolveManaPayment(ctx, ability, activationCost)
  if (error) return error
  return finalizeStackActivation(ctx, ability, {
    targets: reconfigureAttached ? [] : [{ cardId: targetCardId }],
    instructions: reconfigureAttached ? [detachProgram(card.id)] : [equipProgram(targetCardId)],
    payment,
    usedFirstReductions,
    onPlaced: (stackObject) => ({
      events: reconfigureAttached ? [] : [{ type: 'ability-targeted', cardId: card.id, seatId: actorSeatId, targetCardId, stackObjectId: stackObject.id }],
    }),
  })
}

function activateAuraSwap(ctx) {
  const { seat, card, keywordAbilities, targetCardId } = ctx
  const ability = keywordAbilities?.auraSwap
  const baseErr = validateBaseAbilityAccess(ctx, ability)
  if (baseErr) return baseErr
  if (!ability.manaCost) return { ok: false, error: `${card.name} needs a structured ${ability.keyword} cost.` }
  const xErr = rejectUnexpectedTargetAndX(ctx, ability, { allowTarget: true })
  if (xErr) return xErr
  const auraSwapCard = seat.handCards?.find((item) => item.id === targetCardId)
  if (!auraSwapCard || !/\bAura\b/i.test(auraSwapCard.type_line ?? '')) {
    return { ok: false, error: 'Aura Swap requires an Aura card in your hand.' }
  }
  if (!card.attachedToCardId) {
    return { ok: false, error: 'Aura Swap requires this Aura to be attached to a permanent.' }
  }
  const { activationCost, usedFirstReductions } = applyCommonKeywordCostModifiers(ctx, ability, payableHybridCost(ctx, ability.manaCost))
  const { payment, error } = resolveManaPayment(ctx, ability, activationCost)
  if (error) return error
  return finalizeStackActivation(ctx, ability, {
    instructions: [auraSwapProgram(card.id, auraSwapCard.id)],
    payment,
    usedFirstReductions,
  })
}

function activateFortify(ctx) {
  const { seats, turnState, actorSeatId, card, keywordAbilities, targetCardId } = ctx
  const ability = keywordAbilities?.fortify
  const baseErr = validateBaseAbilityAccess(ctx, ability)
  if (baseErr) return baseErr
  if (!ability.manaCost) return { ok: false, error: `${card.name} needs a structured ${ability.keyword} cost.` }
  const xErr = rejectUnexpectedTargetAndX(ctx, ability, { allowTarget: true })
  if (xErr) return xErr
  if (typeof targetCardId !== 'string' || targetCardId.length === 0 || targetCardId.length > 64) {
    return { ok: false, error: `Choose a land to target with ${ability.keyword}.` }
  }
  const target = findBattlefieldCard(seats, targetCardId)
  const characteristics = target ? deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState) : null
  if (!target || !/\bLand\b/i.test(characteristics.typeLine)) {
    return { ok: false, error: 'The target must be a land on the battlefield.' }
  }
  if (target.seat.id !== actorSeatId) {
    return { ok: false, error: `${ability.keyword} can only target a permanent you control.` }
  }
  const protErr = validateTargetProtections(ctx, target, characteristics)
  if (protErr) return protErr
  if (!/\bFortification\b/i.test(card.type_line ?? '')) {
    return { ok: false, error: 'Only Fortifications can activate Fortify.' }
  }
  const { activationCost, usedFirstReductions } = applyCommonKeywordCostModifiers(ctx, ability, payableHybridCost(ctx, ability.manaCost))
  const { payment, error } = resolveManaPayment(ctx, ability, activationCost)
  if (error) return error
  return finalizeStackActivation(ctx, ability, {
    targets: [{ cardId: targetCardId, requireLand: true }],
    instructions: [{
      type: 'effectProgram',
      targetCardId,
      targets: [{ cardId: 'targetCard', requireLand: true }],
      program: [{
        op: 'mark',
        mark: 'fortified',
        objects: { card: { slot: 'targetCardId' } },
        ...(ability.grantsAttachedLandIndestructible === true ? { value: 'indestructible' } : {}),
      }],
    }],
    payment,
    usedFirstReductions,
    onPlaced: (stackObject) => ({
      events: [{ type: 'ability-targeted', cardId: card.id, seatId: actorSeatId, targetCardId, stackObjectId: stackObject.id }],
    }),
  })
}

function activateCrewOrSaddle(ctx) {
  const { seats, turnState, actorSeatId, card, source, keywordAbilities, abilityName, crewCardIds, costCardIds } = ctx
  const sourceChars = card ? deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState) : null
  let ability = keywordAbilities?.[abilityName]
  if (abilityName === 'crew' && source) {
    const grantedCrews = [
      ...getGrantedCrewValues(seats, turnState, actorSeatId, card, getCardRuleDefinition),
      ...(Number.isSafeInteger(sourceChars?.grantedKeywordValues?.Crew) && sourceChars.grantedKeywordValues.Crew >= 1
        ? [sourceChars.grantedKeywordValues.Crew]
        : []),
    ]
    if (grantedCrews.length > 0) {
      const bestGranted = Math.min(...grantedCrews)
      if (!ability || bestGranted < ability.amount) {
        ability = { ...(ability ?? { keyword: 'Crew', sourceZone: 'battlefield' }), amount: bestGranted }
      }
    }
  }
  if (abilityName === 'saddle' && source) {
    const grantedSaddles = [
      ...getGrantedSaddleValues(seats, turnState, actorSeatId, card, getCardRuleDefinition),
      ...(Number.isSafeInteger(sourceChars?.grantedKeywordValues?.Saddle) && sourceChars.grantedKeywordValues.Saddle >= 1
        ? [sourceChars.grantedKeywordValues.Saddle]
        : []),
    ]
    if (grantedSaddles.length > 0) {
      const bestGranted = Math.min(...grantedSaddles)
      if (!ability || bestGranted < ability.amount) {
        ability = { ...(ability ?? { keyword: 'Saddle', sourceZone: 'battlefield', sorcerySpeed: true }), amount: bestGranted }
      }
    }
  }
  const baseErr = validateBaseAbilityAccess(ctx, ability)
  if (baseErr) return baseErr
  if (!Number.isSafeInteger(ability.amount) || ability.amount < 0 || ability.amount > 999) {
    return { ok: false, error: `${card.name} needs a structured ${ability.keyword} value.` }
  }
  if (ability.amount < 1) {
    return { ok: false, error: `${card.name} needs a positive ${ability.keyword} value.` }
  }
  if (abilityName === 'crew' && ability.oncePerTurn === true && card.crewActivatedTurnNumber === turnState.turnNumber) {
    return { ok: false, error: 'That Crew ability can be activated only once each turn.' }
  }
  const extraErr = rejectUnexpectedTargetAndX(ctx, ability)
  if (extraErr) return extraErr
  const effectiveTypeLine = sourceChars?.typeLine ?? card.type_line ?? ''
  if (abilityName === 'crew' && (!/\bArtifact\b/i.test(effectiveTypeLine) || !/\bVehicle\b/i.test(effectiveTypeLine))) {
    return { ok: false, error: 'Crew can only be activated by a Vehicle.' }
  }
  if (abilityName === 'crew' && ability.loyaltyAlternative !== true && Array.isArray(costCardIds) && costCardIds.length > 0) {
    return { ok: false, error: 'That Crew ability does not accept a planeswalker cost.' }
  }
  let crewLoyaltyPayment = null
  if (abilityName === 'crew' && ability.loyaltyAlternative === true && Array.isArray(crewCardIds) && crewCardIds.length === 0) {
    const planeswalker = Array.isArray(costCardIds) && costCardIds.length === 1 ? findBattlefieldCard(seats, costCardIds[0]) : null
    const characteristics = planeswalker ? deriveCardCharacteristics(planeswalker.card, turnState.continuousEffects ?? [], seats, turnState) : null
    const loyalty = planeswalker && (Number.isSafeInteger(planeswalker.card.numberCounter)
      ? planeswalker.card.numberCounter : getCounterAmount(planeswalker.card, 'loyalty'))
    if (!planeswalker || planeswalker.seat.id !== actorSeatId
      || !/\bPlaneswalker\b/i.test(characteristics?.typeLine ?? '') || loyalty < 1) {
      return { ok: false, error: 'Choose a planeswalker you control with a loyalty counter to pay Heart of Kiran’s crew alternative.' }
    }
    crewLoyaltyPayment = planeswalker
  } else if (!Array.isArray(crewCardIds) || crewCardIds.length === 0 || crewCardIds.length > 200
    || new Set(crewCardIds).size !== crewCardIds.length) {
    return { ok: false, error: `Choose untapped creatures with total power of at least ${ability.amount} to ${abilityName} this permanent.` }
  }
  const selectedCrewCards = crewLoyaltyPayment ? [] : crewCardIds.map((selectedCardId) => findBattlefieldCard(seats, selectedCardId))
  if (selectedCrewCards.some((found) => !found || found.seat.id !== actorSeatId
    || found.card.id === card.id || (found.card.rotation ?? 0) !== 0)) {
    return { ok: false, error: `${ability.keyword} requires distinct untapped creatures you control other than this permanent.` }
  }
  const totalPower = selectedCrewCards.reduce((total, found) => {
    const characteristics = deriveCardCharacteristics(found.card, turnState.continuousEffects ?? [], seats, turnState)
    const valueChanges = (characteristics.tapPowerValues ?? []).filter((change) => change.abilities.includes(abilityName))
    const baseValue = valueChanges.some((change) => change.toughness === true) && Number.isSafeInteger(characteristics.toughness)
      ? characteristics.toughness : characteristics.power
    const multiplier = valueChanges.reduce((product, change) => product * (Number.isSafeInteger(change.multiplier) ? change.multiplier : 1), 1)
    const countedValue = baseValue * multiplier
    return total + (isCreature(found.card, characteristics) && Number.isSafeInteger(characteristics.power)
      ? countedValue + valueChanges.reduce((sum, change) => sum + (change.bonus ?? 0), 0) + (abilityName === 'crew'
        && Number.isSafeInteger(found.card.crewPowerBonus)
        ? found.card.crewPowerBonus
        : abilityName === 'saddle' ? getCardRuleDefinition(found.card)?.saddlePowerBonus ?? 0 : 0)
      : 0)
  }, 0)
  if (!crewLoyaltyPayment && (selectedCrewCards.some((found) => {
    const characteristics = deriveCardCharacteristics(found.card, turnState.continuousEffects ?? [], seats, turnState)
    return !isCreature(found.card, characteristics) || !Number.isSafeInteger(characteristics.power)
      || (abilityName === 'crew' && isPermanentCantCrew(characteristics))
  }) || totalPower < ability.amount)) {
    return { ok: false, error: `The selected creatures must have total power of at least ${ability.amount}.` }
  }
  const { activationCost, usedFirstReductions } = applyCommonKeywordCostModifiers(ctx, ability, payableHybridCost(ctx, ability.manaCost ?? {}))
  const { payment, error } = resolveManaPayment(ctx, ability, activationCost, { allowZeroWithoutMana: true })
  if (error) return error
  const instructions = abilityName === 'crew'
    ? [crewProgram(card.id, selectedCrewCards.map((found) => found.card.id),
      selectedCrewCards.some((found) => hasCreatureSubtype(
        found.card, 'Assassin', deriveCardCharacteristics(found.card, turnState.continuousEffects ?? [], seats, turnState),
      )))]
    : [{
      type: 'effectProgram',
      program: [{
        do: 'if',
        condition: { objects: { card: card.id }, match: { controller: 'you', typeLineHas: 'Mount' } },
        then: [{ op: 'mark', mark: 'mountSaddled', card: card.id, data: saddledByData(selectedCrewCards.map((found) => found.card)) }],
      }],
    }]
  return finalizeStackActivation(ctx, ability, {
    instructions,
    payment,
    usedFirstReductions,
    onPlaced: () => {
      if (abilityName === 'crew' && ability.oncePerTurn === true) {
        card.crewActivatedTurnNumber = turnState.turnNumber
      }
      for (const found of selectedCrewCards) found.card.rotation = 90
      const events = []
      if (crewLoyaltyPayment) {
        const planeswalkerCard = crewLoyaltyPayment.card
        const currentLoyalty = Number.isSafeInteger(planeswalkerCard.numberCounter)
          ? planeswalkerCard.numberCounter : getCounterAmount(planeswalkerCard, 'loyalty')
        if (currentLoyalty < 1) {
          turnState.stack.pop()
          return { ok: false, error: 'The chosen planeswalker could not pay the loyalty counter for Crew.' }
        }
        if (Number.isSafeInteger(planeswalkerCard.numberCounter)) {
          planeswalkerCard.numberCounter -= 1
          planeswalkerCard.showNumberCounter = planeswalkerCard.numberCounter > 0
        } else {
          adjustPermanentCounter(planeswalkerCard, 'loyalty', -1)
        }
        events.push({
          type: 'counter-removed',
          cardId: crewLoyaltyPayment.card.id,
          seatId: actorSeatId,
          counterType: 'loyalty',
          amount: 1,
          remaining: getCounterAmount(crewLoyaltyPayment.card, 'loyalty'),
        })
      }
      return { events }
    },
  })
}

export const ATTACHMENT_AND_CREW_HANDLERS = {
  equip: activateEquip,
  reconfigure: activateReconfigure,
  auraSwap: activateAuraSwap,
  fortify: activateFortify,
  crew: activateCrewOrSaddle,
  saddle: activateCrewOrSaddle,
}
