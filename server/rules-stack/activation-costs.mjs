import { costPartsForX } from '../engine/costs.mjs'
import { payableLife } from '../engine/spell-cast-helpers.mjs'
import { hasSplitSecondOnStack, isCostPaymentProhibited } from '../engine/domains/casting-and-spells.mjs'
import { controlsActivateOtherCreatureAbilitiesAsHaste, controlsRuleFlag } from '../engine/domains/mana-rules.mjs'
import { canPayLifeWithReplacement, hasExileLibraryInsteadOfPayLife } from '../engine/domains/combat-runtime.mjs'
import { spendBlueManaSubstitutions } from '../engine/domains/ability-grants-and-emblems.mjs'
import { getMerseineActivatedManaCost } from '../engine/domains/trigger-and-counter-statics.mjs'
import { hasSpendBlueAsAnyColorForOwnAbilities } from '../engine/domains/zone-statics-and-locks.mjs'
import { ruleOfActive } from '../engine/card-definition.mjs'
import { applyActivationCostChanges, getPayLifeForColorMap } from '../engine/activation-cost-helpers.mjs'
import { exhaustReusable, reducedExhaustCost } from '../engine/keyword-action-costs.mjs'
import { waterbendPartsGenericMana, addXMana } from '../engine/mana-ability-helpers.mjs'
import {
  deriveCardCharacteristics,
  evaluateSourceQuantity,
  findBattlefieldCard,
  hasCreatureSubtype,
  hasLostAllAbilities,
  isCreature,
} from '../rules-characteristics.mjs'
import { canSacrificePermanentForRules } from '../rules-state.mjs'
import { getActivatedAbilityManaRestrictions, getManaPayment, hasSubtype } from '../rules-mana.mjs'
import { cardHasRule, doesBattlefieldProhibitLifePaymentForCosts, getCardRuleDefinition, getCardSpell } from '../card-rules.mjs'
import { getCounterAmount } from '../rules-state/rules-counters.mjs'
import { attackedThisTurn } from '../../shared/attacked-key.ts'
import { getFirstTargetingActivationReduction } from '../engine/domains/zone-and-target-rules.mjs'
import { mergeUsableRestrictedMana } from '../../shared/auto-tap.ts'
import { validateActivationRestrictionConditions } from './activation-conditions.mjs'

const NEEDED_MANA_KEYS = ['generic', 'white', 'blue', 'black', 'red', 'green', 'colorless', 'snow']

function normalizeNeededManaCost(cost) {
  if (!cost || typeof cost !== 'object') return null
  const needed = {}
  let hasPositive = false
  for (const key of NEEDED_MANA_KEYS) {
    const amount = cost[key]
    if (Number.isSafeInteger(amount) && amount > 0) {
      needed[key] = amount
      hasPositive = true
    }
  }
  return hasPositive ? needed : null
}

function planActivationPayment({
  ability,
  card,
  commanderColors,
  hybridManaPayments,
  phyrexianLifePayments,
  manaCost,
  seats,
  seat,
  turnState,
}) {
  const effectiveManaCost = { ...manaCost }
  let lifeForColorCost = 0
  if (phyrexianLifePayments && typeof phyrexianLifePayments === 'object' && !Array.isArray(phyrexianLifePayments)) {
    const lifeMap = getPayLifeForColorMap(seats, seat.id, ruleOfActive(seats, turnState, 'payLifeForColors'))
    for (const [color, count] of Object.entries(phyrexianLifePayments)) {
      if (!Number.isSafeInteger(count) || count < 0) {
        return { ok: false, error: 'Choose a valid number of colored mana symbols to pay with life.' }
      }
      if (count === 0) continue
      if (lifeMap[color] === undefined || count > (effectiveManaCost[color] ?? 0)) {
        return { ok: false, error: 'You cannot pay life for that colored mana symbol.' }
      }
      effectiveManaCost[color] -= count
      lifeForColorCost += count * lifeMap[color]
    }
  }
  const allowAnyColor = ability.manaAsAnyColor === true
    || (card.ownerSeatId !== undefined && card.ownerSeatId !== seat.id
      && controlsRuleFlag(seats, turnState, seat.id, 'anyColorManaForUnowned', cardHasRule, hasLostAllAbilities))
  const allowAnyType = ability.anyTypeMana === true
  const abilityRestrictions = getActivatedAbilityManaRestrictions(card, deriveCardCharacteristics(
    card, turnState.continuousEffects ?? [], seats, turnState,
  ), seat, ability)
  const payment = getManaPayment(
    seat,
    effectiveManaCost,
    abilityRestrictions,
    allowAnyColor,
    allowAnyType,
    seats,
    hasSpendBlueAsAnyColorForOwnAbilities(card, seats, turnState, cardHasRule, hasLostAllAbilities)
      ? { white: ['blue'], black: ['blue'], red: ['blue'], green: ['blue'] }
      : spendBlueManaSubstitutions(ability),
  )
  if (!payment) {
    const neededManaCost = normalizeNeededManaCost(effectiveManaCost)
    const applicableSpellRestrictions = Array.isArray(abilityRestrictions)
      ? abilityRestrictions.filter((restriction) => typeof restriction === 'string' && restriction.length > 0)
      : (typeof abilityRestrictions === 'string' && abilityRestrictions.length > 0 ? [abilityRestrictions] : [])
    const usableRestrictedMana = mergeUsableRestrictedMana({}, seat.restrictedManaCounters, abilityRestrictions)
    const hasUsableRestricted = Object.values(usableRestrictedMana).some((amount) => amount > 0)
    return {
      ok: false,
      error: 'You do not have enough mana to pay for that land ability.',
      ...(neededManaCost ? { neededManaCost } : {}),
      ...(hasUsableRestricted ? { usableRestrictedMana } : {}),
      ...(applicableSpellRestrictions.length > 0 ? { applicableSpellRestrictions } : {}),
      ...(allowAnyColor ? { allowAnyColor: true } : {}),
      ...(allowAnyType ? { allowAnyType: true } : {}),
    }
  }
  if (ability.noteManaTypeSpent === true) {
    const spentColors = Object.entries(payment).filter(([, amount]) => amount > 0)
    if (spentColors.length !== 1 || spentColors[0][1] !== 1) {
      return { ok: false, error: 'That ability must be paid with exactly one mana type.' }
    }
  }
  if (ability.activationManaColor !== undefined
    && (ability.activationManaColor !== 'sourceChosenColor'
      || !['white', 'blue', 'black', 'red', 'green'].includes(card.chosenManaColor)
      || Object.entries(payment).some(([color, amount]) =>
        color !== card.chosenManaColor && amount > 0))) {
    return {
      ok: false,
      error: 'Only mana of this artifact’s chosen color may pay for that ability.',
    }
  }
  const phyrexianLifeCost = ability.cost.phyrexianHybridMana === true
    ? (hybridManaPayments ?? []).filter((entry) => entry === 'life').length * 2
    : 0
  const lifeCost = (ability.cost.lifeByCommanderColorIdentity
    ? commanderColors.size
    : ability.cost.life ?? 0) + phyrexianLifeCost + lifeForColorCost
  const replacedByExile = lifeCost > 0 && hasExileLibraryInsteadOfPayLife(seats, turnState, seat, lifeCost)
  if (lifeCost > 0 && (isCostPaymentProhibited(seats, turnState, 'payLife')
    || (!replacedByExile && ((ability.mana.ability !== true && doesBattlefieldProhibitLifePaymentForCosts(seats))
    || payableLife(seats, turnState, seat) === 0)))) {
    return { ok: false, error: 'A battlefield restriction prevents paying life for this ability.' }
  }
  if (!Number.isSafeInteger(lifeCost) || lifeCost < 0 || lifeCost > 999
    || !Number.isSafeInteger(seat.lifeTotal) || (!replacedByExile && !canPayLifeWithReplacement(seats, turnState, seat, lifeCost))) {
    return { ok: false, error: 'You do not have enough life to pay for that land ability.' }
  }
  return { ok: true, payment, lifeCost }
}

export function validateActivationSacrificeCosts(seats, cardIds) {
  if (new Set(cardIds).size !== cardIds.length) {
    return { ok: false, error: 'A permanent cannot pay more than one sacrifice cost.' }
  }
  if (cardIds.some((cardId) => !canSacrificePermanentForRules(seats, cardId))) {
    return { ok: false, error: 'A permanent cannot be sacrificed to pay this ability cost.' }
  }
  return { ok: true }
}

export function validateAndPlanActivationCostsPhase(seats, turnState, request, ctx) {
  const {
    actorSeatId,
    abilityIndex,
    targetCardId,
    secondTargetCardId,
    hybridManaPayments,
    chosenCardName,
    costPayments,
  } = request
  const {
    seat,
    card,
    sourceZone,
    ability,
    isManaAbility,
    grantedEquipment,
    additionalPermanentCostCards,
    xValue,
  } = ctx
  if (Array.isArray(ability.cost.hybridMana)) {
    if (!Array.isArray(hybridManaPayments)
      || hybridManaPayments.length !== ability.cost.hybridMana.length
      || hybridManaPayments.some((color, index) =>
        !ability.cost.hybridMana[index]?.includes(color)
          && !(ability.cost.phyrexianHybridMana === true && color === 'life'))) {
      return { ok: false, error: 'Choose a valid payment for each hybrid mana symbol.' }
    }
  } else if (hybridManaPayments !== undefined) {
    return { ok: false, error: 'That land ability has no hybrid mana cost.' }
  }
  if (ability.restrictions.oncePerTurn === true
    && card.activatedAbilityTurnNumbersByIndex?.[abilityIndex] === turnState.turnNumber) {
    return { ok: false, error: 'That ability can be activated only once each turn.' }
  }
  if ((ability.restrictions.oncePerObject === true || ability.restrictions.exhaust === true)
    && card.activatedAbilityUsedIndexes?.includes(abilityIndex)
    && !(ability.restrictions.oncePerObject !== true && exhaustReusable(seats, turnState, actorSeatId, ruleOfActive(seats, turnState, 'keywordActionCostRules')))) {
    return { ok: false, error: 'That ability can be activated only once while this permanent remains on the battlefield.' }
  }
  if (ability.cost.untapSource !== undefined && typeof ability.cost.untapSource !== 'boolean') {
    return { ok: false, error: 'That ability has an invalid untap cost.' }
  }
  if (ability.cost.untapSource === true && sourceZone !== 'battlefield') {
    return { ok: false, error: 'That ability requires its source to be untapped from the battlefield.' }
  }
  if (ability.cost.exert !== undefined && (ability.cost.exert !== true || sourceZone !== 'battlefield')) {
    return { ok: false, error: 'Only a permanent on the battlefield can be exerted.' }
  }
  if (ability.cost.untapSource === true && (card.rotation ?? 0) === 0) {
    return { ok: false, error: 'That permanent is not tapped.' }
  }
  if (ability.cost.exileTopCards !== undefined
    && (!Number.isSafeInteger(ability.cost.exileTopCards)
      || ability.cost.exileTopCards < 1 || ability.cost.exileTopCards > 20
      || sourceZone !== 'battlefield'
      || (seat.mainDeck?.length ?? 0) < ability.cost.exileTopCards)) {
    return { ok: false, error: 'There are not enough cards in your library to pay that exile cost.' }
  }
  // CR 608.2d: card-name choices (e.g. The Stone Brain) are chosen on resolution when omitted at activation time.
  if (ability.choiceCardName === true
    ? chosenCardName !== undefined
      && (typeof chosenCardName !== 'string'
        || chosenCardName.trim().length === 0 || chosenCardName.trim().length > 200)
    : chosenCardName !== undefined) {
    return { ok: false, error: 'Choose a valid card name for that ability.' }
  }
  if (ability.cost.untapSource !== true
    && ability.cost.tap !== false && (card.rotation ?? 0) !== 0) {
    return { ok: false, error: 'That land is already tapped.' }
  }
  if (ability.cost.sacrificeSource !== undefined && typeof ability.cost.sacrificeSource !== 'boolean') {
    return { ok: false, error: 'That ability has an invalid source sacrifice cost.' }
  }
  if (ability.cost.sacrificeSource === true && sourceZone !== 'battlefield') {
    return { ok: false, error: 'That ability requires its source to be sacrificed from the battlefield.' }
  }
  if (ability.cost.unattachSource !== undefined && typeof ability.cost.unattachSource !== 'boolean') {
    return { ok: false, error: 'That ability has an invalid source unattach cost.' }
  }
  if (ability.cost.unattachSource === true
    && (sourceZone !== 'battlefield'
      || !/\bEquipment\b/i.test(card.type_line ?? '')
      || typeof card.attachedToCardId !== 'string')) {
    return { ok: false, error: 'That ability can only be activated while its Equipment source is attached.' }
  }
  if (ability.cost.unattachEquipment === true) {
    if (!grantedEquipment || grantedEquipment.card.attachedToCardId !== card.id
      || grantedEquipment.seat.id !== actorSeatId) {
      return { ok: false, error: 'The Equipment granting this ability is no longer attached.' }
    }
  }
  if (ability.cost.sacrificeGrantedEquipment === true
    && (!grantedEquipment || grantedEquipment.card.attachedToCardId !== card.id
      || grantedEquipment.seat.id !== actorSeatId)) {
    return { ok: false, error: 'The Equipment granting this ability is no longer attached.' }
  }
  if (ability.cost.exileGrantedEquipment !== undefined && typeof ability.cost.exileGrantedEquipment !== 'boolean') {
    return { ok: false, error: 'That ability has an invalid Equipment exile cost.' }
  }
  if (ability.cost.exileGrantedEquipment === true
    && (!grantedEquipment || grantedEquipment.card.attachedToCardId !== card.id
      || !/\bEquipment\b/i.test(grantedEquipment.card.type_line ?? ''))) {
    return { ok: false, error: 'The Equipment granting this ability is no longer attached.' }
  }
  if (ability.restrictions.condition?.type === 'controllerControlsNoCreatures'
    && (seat.battlefieldCards ?? []).some((permanent) =>
      isCreature(permanent, deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState)))) {
    return { ok: false, error: 'That ability can only be activated if you control no creatures.' }
  }
  if (sourceZone === 'battlefield' && ability.cost.tap === true) {
    const hasKatabatic = seats.some((s) => (s.battlefieldCards ?? []).some((p) =>
      p.isPhasedOut !== true && cardHasRule(p, 'flyingCreaturesCantActivateTapAbilities', seats, turnState) === true))
    if (hasKatabatic) {
      const actChars = deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
      if (isCreature(card, actChars)
        && actChars.keywords.some((kw) => typeof kw === 'string' && kw.toLocaleLowerCase('en') === 'flying')) {
        return { ok: false, error: 'Katabatic Winds prevents activating tap abilities of creatures with flying.' }
      }
    }
  }
  if (sourceZone === 'battlefield'
    && (ability.cost.tap === true || ability.cost.untapSource === true)
    && (card.enteredTurnNumber === turnState.turnNumber
      || (turnState.cardsEnteredOrChangedControlThisTurn ?? []).includes(card.id))) {
    const characteristics = deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
    if (isCreature(card, characteristics)
      && !characteristics.keywords.some((keyword) =>
        typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'haste')
      && !(seat.battlefieldCards ?? []).some((permanent) =>
        cardHasRule(permanent, 'creatureTapAbilitiesIgnoreSummoningSickness') === true)
      && !controlsActivateOtherCreatureAbilitiesAsHaste(seats, turnState, actorSeatId, card.id, cardHasRule, hasLostAllAbilities)) {
      return { ok: false, error: 'That creature cannot activate a tap ability this turn.' }
    }
  }

  const conditionCheck = validateActivationRestrictionConditions(
    seats, turnState, actorSeatId, seat, card, ability, xValue,
  )
  if (!conditionCheck.ok) return conditionCheck

  if (!isManaAbility && hasSplitSecondOnStack(seats, turnState)) {
    return { ok: false, error: 'An ability that isn\'t a mana ability cannot be activated while a spell with split second is on the stack.' }
  }
  const manaCost = { ...ability.cost.mana }
  const activationTargetIds = [
    ...(typeof targetCardId === 'string' ? [targetCardId] : []),
    ...(typeof secondTargetCardId === 'string' ? [secondTargetCardId] : []),
    ...(Array.isArray(request?.targetCardIds) ? request.targetCardIds : []),
    ...(Array.isArray(request?.declaredTargetCardIds) ? request.declaredTargetCardIds : []),
  ]
  const activationCostChangeResult = applyActivationCostChanges({
    seats,
    turnState,
    actorSeatId,
    card,
    sourceZone,
    ability,
    targetCardIds: activationTargetIds,
    isManaAbility,
    manaCost,
    getCardRuleDefinition,
  })
  const targetedCreatureSeatIds = activationTargetIds.map((id) => {
    const f = findBattlefieldCard(seats, id)
    if (!f) return null
    const ch = deriveCardCharacteristics(f.card, turnState.continuousEffects ?? [], seats, turnState)
    return isCreature(f.card, ch) ? f.seat.id : null
  }).filter((id) => Number.isSafeInteger(id))
  const hojoReduction = getFirstTargetingActivationReduction(seats, turnState, actorSeatId, targetedCreatureSeatIds, cardHasRule, hasLostAllAbilities)
  if (hojoReduction > 0) {
    manaCost.generic = Math.max(0, (manaCost.generic ?? 0) - hojoReduction)
  }
  if (ability.cost.reductionOnYourTurn === true && turnState.activeSeatId === actorSeatId) {
    manaCost.generic = Math.max(0, (manaCost.generic ?? 0) - 1)
  }
  if (ability.restrictions?.exhaust === true) {
    Object.assign(manaCost, reducedExhaustCost(seats, actorSeatId, card, manaCost, ruleOfActive(seats, turnState, 'keywordActionCostRules')))
  }
  if (Number.isSafeInteger(ability.cost.reductionIfSpacecraftAttacked)
    && ability.cost.reductionIfSpacecraftAttacked > 0) {
    const attackedSpacecraft = seats.some((owner) => (owner.battlefieldCards ?? []).some((permanent) => {
      if (!attackedThisTurn(turnState, permanent)) return false
      const characteristics = deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState)
      return /\bSpacecraft\b/i.test(characteristics.typeLine.split(/\s+[—-]\s+/, 2)[1] ?? '')
    }))
    if (attackedSpacecraft) {
      manaCost.generic = Math.max(0, (manaCost.generic ?? 0) - ability.cost.reductionIfSpacecraftAttacked)
    }
  }
  if (ability.cost.reductionPerSourcePower === true) {
    const sourcePower = deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState).power
    const reduction = Number.isSafeInteger(sourcePower) ? Math.max(0, sourcePower) : 0
    manaCost.generic = Math.max(0, (manaCost.generic ?? 0) - reduction)
  }
  if (ability.cost.genericPerPlusOneCounter === true) {
    manaCost.generic = (manaCost.generic ?? 0) + getCounterAmount(card, '+1/+1')
  }
  if (ability.cost.genericPerSleightCounter === true) {
    manaCost.generic = (manaCost.generic ?? 0) + getCounterAmount(card, 'sleight')
  }
  if (ability.cost.manaCostFromEnchantedCreature === true) {
    const hostCost = getMerseineActivatedManaCost(seats, card, getCardSpell)
    if (hostCost) {
      for (const [k, v] of Object.entries(hostCost)) {
        manaCost[k] = (manaCost[k] ?? 0) + v
      }
    }
  }
  if (ability.cost.additionalPermanent?.count === 'waterbend') {
    manaCost.generic = Math.max(0, (manaCost.generic ?? 0)
      - Math.min(additionalPermanentCostCards.length, ability.cost.waterbendDiscount ?? 0))
  }
  if (Number.isSafeInteger(ability.cost.reductionPerAdditionalPermanent)
    && ability.cost.reductionPerAdditionalPermanent > 0) {
    manaCost.generic = Math.max(0, (manaCost.generic ?? 0)
      - additionalPermanentCostCards.length * ability.cost.reductionPerAdditionalPermanent)
  }
  for (const color of hybridManaPayments ?? []) {
    if (color === 'life') continue
    if (color === 'generic2') {
      manaCost.generic = (manaCost.generic ?? 0) + 2
      continue
    }
    manaCost[color] = (manaCost[color] ?? 0) + 1
  }
  if (ability.cost.manaX === true) {
    const multiplier = ability.cost.xMultiplier ?? 1
    if (!Number.isSafeInteger(multiplier) || multiplier < 0 || multiplier > 10) {
      return { ok: false, error: 'That land ability has an invalid X mana cost.' }
    }
    addXMana(manaCost, xValue * multiplier, ability.cost.xColor)
  }
  manaCost.generic = (manaCost.generic ?? 0) + waterbendPartsGenericMana(costPartsForX(ability.cost.parts ?? [], xValue), costPayments ?? [])
  if (ability.cost.energyX === true) {
    const energyCounters = Number.isSafeInteger(seat.energyCounters) ? seat.energyCounters : 0
    if (energyCounters < xValue) {
      return { ok: false, error: 'You do not have enough energy counters to pay for that land ability.' }
    }
  }
  if (ability.cost.energy !== undefined
    && (!Number.isSafeInteger(ability.cost.energy)
      || ability.cost.energy < 0
      || (Number.isSafeInteger(seat.energyCounters) ? seat.energyCounters : 0) < ability.cost.energy)) {
    return { ok: false, error: 'You do not have enough energy counters to pay for that ability.' }
  }
  if (ability.cost.sourceCounter !== undefined) {
    const { counterType, amount } = ability.cost.sourceCounter
    if (typeof counterType !== 'string' || !Number.isSafeInteger(amount) || amount < 1
      || getCounterAmount(card, counterType) < amount) {
      return { ok: false, error: 'The source does not have enough counters to pay that ability cost.' }
    }
  }
  if (ability.cost.reductionPerLegendary) {
    const count = seat.battlefieldCards.filter((item) => {
      const typeLine = deriveCardCharacteristics(item, turnState.continuousEffects ?? [], seats, turnState).typeLine
      return /\bLegendary\b/i.test(typeLine) || /\bPlaneswalker\b/i.test(typeLine)
    }).length
    manaCost.generic = Math.max(0, (manaCost.generic ?? 0) - count * ability.cost.reductionPerLegendary)
  }
  if (ability.cost.reductionPerEquipment !== undefined) {
    if (!Number.isSafeInteger(ability.cost.reductionPerEquipment) || ability.cost.reductionPerEquipment < 1) {
      return { ok: false, error: 'That land ability has an invalid Equipment-based cost reduction.' }
    }
    const count = seat.battlefieldCards.filter((item) => hasSubtype(item, 'Equipment', seats, turnState)).length
    manaCost.generic = Math.max(0, (manaCost.generic ?? 0) - count * ability.cost.reductionPerEquipment)
  }
  if (ability.cost.reductionPerCreatureSubtype) {
    const { subtype, amount } = ability.cost.reductionPerCreatureSubtype
    if (typeof subtype !== 'string' || !Number.isSafeInteger(amount) || amount < 1) {
      return { ok: false, error: 'That land ability has an invalid subtype-based cost reduction.' }
    }
    const count = seat.battlefieldCards.filter((item) =>
      hasCreatureSubtype(item, subtype, deriveCardCharacteristics(item, turnState.continuousEffects ?? [], seats, turnState))).length
    manaCost.generic = Math.max(0, (manaCost.generic ?? 0) - count * amount)
  }
  if (ability.cost.reductionPerSourceCounter) {
    const { counterType, amount } = ability.cost.reductionPerSourceCounter
    if (typeof counterType !== 'string' || !Number.isSafeInteger(amount) || amount < 1) {
      return { ok: false, error: 'That ability has an invalid counter-based cost reduction.' }
    }
    manaCost.generic = Math.max(0, (manaCost.generic ?? 0) - getCounterAmount(card, counterType) * amount)
  }
  if (ability.cost.reductionPerArtifact !== undefined) {
    if (!Number.isSafeInteger(ability.cost.reductionPerArtifact) || ability.cost.reductionPerArtifact < 1) {
      return { ok: false, error: 'That ability has an invalid artifact-based cost reduction.' }
    }
    const artifactCount = seat.battlefieldCards.filter((permanent) =>
      permanent.id !== card.id && /\bArtifact\b/i.test((permanent.type_line ?? '').split('—', 1)[0])).length
    manaCost.generic = Math.max(0, (manaCost.generic ?? 0) - artifactCount * ability.cost.reductionPerArtifact)
  }
  if (ability.cost.reductionCount !== undefined) {
    manaCost.generic = Math.max(0, (manaCost.generic ?? 0)
      - evaluateSourceQuantity(ability.cost.reductionCount, seats, turnState, actorSeatId, card.id, card))
  }
  if (Number.isSafeInteger(ability.cost.reductionIfAllTargetsYouControl) && ability.cost.reductionIfAllTargetsYouControl > 0) {
    const tIds = [targetCardId, secondTargetCardId, ...(request.targetCardIds ?? []), ...(request.chosenGroupTargetCardIds ?? [])].filter((id) => typeof id === 'string')
    if (tIds.length >= 2 && tIds.every((id) => findBattlefieldCard(seats, id)?.seat.id === actorSeatId)) {
      manaCost.generic = Math.max(0, (manaCost.generic ?? 0) - ability.cost.reductionIfAllTargetsYouControl)
    }
  }
  if (ability.cost.reductionPerIsland !== undefined) {
    if (!Number.isSafeInteger(ability.cost.reductionPerIsland) || ability.cost.reductionPerIsland < 1) {
      return { ok: false, error: 'That ability has an invalid Island-based cost reduction.' }
    }
    const islandCount = seat.battlefieldCards.filter((permanent) =>
      /\bIsland\b/i.test((permanent.type_line ?? '').split('—', 2)[1] ?? '')).length
    manaCost.generic = Math.max(0, (manaCost.generic ?? 0) - islandCount * ability.cost.reductionPerIsland)
  }
  if (ability.cost.reductionPerDomain !== undefined) {
    if (!Number.isSafeInteger(ability.cost.reductionPerDomain) || ability.cost.reductionPerDomain < 1) {
      return { ok: false, error: 'That ability has an invalid Domain cost reduction.' }
    }
    const basicLandTypes = new Set(['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'])
    const domain = new Set(seat.battlefieldCards.flatMap((permanent) => {
      const characteristics = deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState)
      const [types = '', subtypes = ''] = characteristics.typeLine.split(/\s+[—-]\s+/, 2)
      if (!/\bLand\b/i.test(types)) return []
      return subtypes.split(/\s+/).filter((subtype) => basicLandTypes.has(subtype))
    })).size
    manaCost.generic = Math.max(0, (manaCost.generic ?? 0) - domain * ability.cost.reductionPerDomain)
  }
  if (ability.cost.reductionPerRadCounter !== undefined) {
    if (!Number.isSafeInteger(ability.cost.reductionPerRadCounter) || ability.cost.reductionPerRadCounter < 1) {
      return { ok: false, error: 'That land ability has an invalid rad-counter cost reduction.' }
    }
    const radCounters = Number.isSafeInteger(seat.radCounters) ? seat.radCounters : 0
    manaCost.generic = Math.max(0, (manaCost.generic ?? 0) - radCounters * ability.cost.reductionPerRadCounter)
  }
  if (ability.cost.increasePerHandCard !== undefined) {
    if (!Number.isSafeInteger(ability.cost.increasePerHandCard) || ability.cost.increasePerHandCard < 1) {
      return { ok: false, error: 'That ability has an invalid hand-size cost increase.' }
    }
    manaCost.generic = Math.min(999,
      (manaCost.generic ?? 0) + (seat.handCards?.length ?? 0) * ability.cost.increasePerHandCard)
  }
  const commanderCards = [seat.commanderCard, seat.partnerCommanderCard]
    .filter((commander) => commander && typeof commander === 'object')
  const commanderColors = new Set(commanderCards.flatMap((commander) => {
    if (Array.isArray(commander.color_identity)) {
      return commander.color_identity.filter((color) =>
        typeof color === 'string' && /^[WUBRG]$/.test(color))
    }
    const symbols = commander.mana_cost?.match(/\{([^}]+)\}/g) ?? []
    return symbols.flatMap((symbol) =>
      [...new Set(symbol.slice(1, -1).toUpperCase().match(/[WUBRG]/g) ?? [])])
  }))
  const activationPaymentPlan = planActivationPayment({
    ability,
    card,
    commanderColors,
    hybridManaPayments,
    phyrexianLifePayments: request?.phyrexianLifePayments,
    manaCost,
    seats,
    seat,
    turnState,
  })
  if (!activationPaymentPlan.ok) return activationPaymentPlan
  const { payment, lifeCost } = activationPaymentPlan
  return {
    ok: true,
    activationCostChangeResult,
    targetedCreatureSeatIds,
    payment,
    lifeCost,
  }
}
