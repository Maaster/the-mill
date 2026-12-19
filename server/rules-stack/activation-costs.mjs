import { landConditionError } from '../engine/hideaway.mjs'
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
import { deriveCardCharacteristics, findBattlefieldCard, hasCreatureSubtype, isCreature, hasLostAllAbilities, evaluateSourceQuantity } from '../rules-characteristics.mjs'
import { canSacrificePermanentForRules } from '../rules-state.mjs'
import { getActivatedAbilityManaRestrictions, getManaPayment, hasSubtype } from '../rules-mana.mjs'
import { cardHasRule, getCardRuleDefinition, getCardSpell, doesBattlefieldProhibitLifePaymentForCosts } from '../card-rules.mjs'
import { getCounterAmount } from '../rules-state/rules-counters.mjs'
import { attackedThisTurn } from '../../shared/attacked-key.ts'
import { getFirstTargetingActivationReduction } from '../engine/domains/zone-and-target-rules.mjs'
import { mergeUsableRestrictedMana } from '../../shared/auto-tap.ts'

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
  // B11: payLifeForColor (K'rrik, Son of Yawgmoth): pay life for colored mana symbols in activation costs.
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
    card,
    turnState.continuousEffects ?? [],
    seats,
    turnState,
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
    // A15: "you may activate exhaust abilities as though they haven't been activated" (Elvish Refueler).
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
  if (ability.choiceCardName === true
    ? typeof chosenCardName !== 'string'
      || chosenCardName.trim().length === 0 || chosenCardName.trim().length > 200
    : chosenCardName !== undefined) {
    return { ok: false, error: 'Choose a valid card name for that ability.' }
  }
  if (ability.cost.untapSource !== true
    && ability.cost.tap !== false && (card.rotation ?? 0) !== 0) {
    return { ok: false, error: 'That land is already tapped.' }
  }
  if (ability.cost.sacrificeSource !== undefined
    && typeof ability.cost.sacrificeSource !== 'boolean') {
    return { ok: false, error: 'That ability has an invalid source sacrifice cost.' }
  }
  if (ability.cost.sacrificeSource === true && sourceZone !== 'battlefield') {
    return { ok: false, error: 'That ability requires its source to be sacrificed from the battlefield.' }
  }
  if (ability.cost.unattachSource !== undefined
    && typeof ability.cost.unattachSource !== 'boolean') {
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
  if (ability.cost.exileGrantedEquipment !== undefined
    && typeof ability.cost.exileGrantedEquipment !== 'boolean') {
    return { ok: false, error: 'That ability has an invalid Equipment exile cost.' }
  }
  if (ability.cost.exileGrantedEquipment === true
    && (!grantedEquipment || grantedEquipment.card.attachedToCardId !== card.id
      || !/\bEquipment\b/i.test(grantedEquipment.card.type_line ?? ''))) {
    return { ok: false, error: 'The Equipment granting this ability is no longer attached.' }
  }
  if (ability.restrictions.condition?.type === 'controllerControlsNoCreatures'
    && (seat.battlefieldCards ?? []).some((permanent) =>
      isCreature(permanent, deriveCardCharacteristics(
        permanent,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      )))) {
    return { ok: false, error: 'That ability can only be activated if you control no creatures.' }
  }
  if (sourceZone === 'battlefield' && ability.cost.tap === true) {
    // P6.4F (Katabatic Winds): creatures with flying can't activate abilities with {T} in their costs.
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
    const characteristics = deriveCardCharacteristics(
      card,
      turnState.continuousEffects ?? [],
      seats,
      turnState,
    )
    if (isCreature(card, characteristics)
      && !characteristics.keywords.some((keyword) =>
        typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'haste')
      && !(seat.battlefieldCards ?? []).some((permanent) =>
        cardHasRule(permanent, 'creatureTapAbilitiesIgnoreSummoningSickness') === true)
      && !controlsActivateOtherCreatureAbilitiesAsHaste(seats, turnState, actorSeatId, card.id, cardHasRule, hasLostAllAbilities)) {
      return { ok: false, error: 'That creature cannot activate a tap ability this turn.' }
    }
  }
  if (ability.restrictions.condition?.type === 'creaturesEnteredThisTurnAtLeast'
    && (turnState.creaturesEnteredThisTurnBySeatId?.[actorSeatId] ?? 0)
      < ability.restrictions.condition.minimum) {
    return {
      ok: false,
      error: `That ability requires at least ${ability.restrictions.condition.minimum} creatures to have entered under your control this turn.`,
    }
  }
  if (ability.restrictions.condition?.type === 'creatureDiedThisTurn'
    && (turnState.creaturesDiedThisTurn ?? 0) < 1) {
    return {
      ok: false,
      error: 'That ability requires a creature to have died this turn.',
    }
  }
  if (ability.restrictions.condition?.type === 'completedDungeon'
    && !(turnState.completedDungeonSeatIds ?? []).includes(actorSeatId)) {
    return {
      ok: false,
      error: 'That ability requires you to have completed a dungeon this game.',
    }
  }
  if (ability.restrictions.condition?.type === 'instantOrSorcerySpellCastThisTurn'
    && !(turnState.instantSorceryCastSeatIdsThisTurn ?? []).includes(actorSeatId)) {
    return {
      ok: false,
      error: 'That ability requires you to have cast an instant or sorcery spell this turn.',
    }
  }
  if (ability.restrictions.condition?.type === 'sourceCounterCountAtLeast'
    && getCounterAmount(card, ability.restrictions.condition.counterType)
      < ability.restrictions.condition.minimum) {
    return {
      ok: false,
      error: `That ability requires at least ${ability.restrictions.condition.minimum} ${ability.restrictions.condition.counterType} counters on it.`,
    }
  }
  if (ability.restrictions.condition?.type === 'sourceCounterCountAtMost'
    && getCounterAmount(card, ability.restrictions.condition.counterType)
      > ability.restrictions.condition.maximum) {
    return {
      ok: false,
      error: `That ability requires no more than ${ability.restrictions.condition.maximum} ${ability.restrictions.condition.counterType} counters on it.`,
    }
  }
  if (ability.restrictions.condition?.type === 'sourceHasExiledCard'
    && !seats.some((candidate) => (candidate.exileCards ?? []).some((exiledCard) =>
      exiledCard.exiledWithCardId === card.id))) {
    return {
      ok: false,
      error: 'That ability requires a card exiled with its source permanent.',
    }
  }
  if (ability.restrictions.condition?.type === 'sourceExiledArtifactManaValueEqualsX') {
    const imprinted = seats.flatMap((candidate) => candidate.exileCards ?? [])
      .find((exiledCard) => exiledCard.exiledWithCardId === card.id
        && exiledCard.id === card.imprintedCardId
        && /\bArtifact\b/i.test((exiledCard.type_line ?? '').split('//', 1)[0]))
    if (!imprinted || !Number.isSafeInteger(xValue) || xValue !== imprinted.cmc) {
      return { ok: false, error: 'X must equal the mana value of the artifact exiled with Prototype Portal.' }
    }
  }
  if (ability.restrictions.condition?.type === 'sourceImprintedCreatureManaValueEqualsX') {
    const imprinted = seats.flatMap((candidate) => candidate.exileCards ?? [])
      .find((exiledCard) => exiledCard.exiledWithCardId === card.id
        && exiledCard.id === card.imprintedCardId
        && /\bCreature\b/i.test((exiledCard.type_line ?? '').split('//', 1)[0]))
    if (!imprinted || !Number.isSafeInteger(xValue) || xValue !== imprinted.cmc) {
      return { ok: false, error: 'X must equal the mana value of the creature exiled with Soul Foundry.' }
    }
  }
  if (ability.restrictions.condition?.type === 'attractionVisitAvailable'
    && card.attractionVisitedTurnNumber === turnState.turnNumber) {
    return { ok: false, error: 'You have already visited this Attraction this turn.' }
  }
  if (ability.restrictions.condition?.type === 'controlledSameNameLandCountAtLeast') {
    const landsByName = new Map()
    for (const permanent of seat.battlefieldCards ?? []) {
      if (!/\bLand\b/i.test((permanent.type_line ?? '').split('—', 1)[0])) continue
      const name = permanent.name ?? ''
      landsByName.set(name, (landsByName.get(name) ?? 0) + 1)
    }
    if (![...landsByName.values()].some((count) =>
      count >= ability.restrictions.condition.minimum)) {
      return {
        ok: false,
        error: `That ability requires at least ${ability.restrictions.condition.minimum} lands with the same name.`,
      }
    }
  }
  if (ability.restrictions.condition?.type === 'distinctBasicSphereLocusLandNamesAtLeast') {
    const names = new Set((seat.battlefieldCards ?? [])
      .filter((permanent) => {
        const front = (permanent.type_line ?? '').split('//', 1)[0]
        const [types, subtypes = ''] = front.split('—', 2)
        return /\bLand\b/i.test(types)
          && (/\bBasic\b/i.test(types) || /\b(?:Sphere|Locus)\b/i.test(subtypes))
      })
      .map((permanent) => (permanent.name ?? '').toLocaleLowerCase('en'))
      .filter(Boolean))
    if (names.size < ability.restrictions.condition.minimum) {
      return { ok: false, error: `That ability requires at least ${ability.restrictions.condition.minimum} lands with different names among your basic, Sphere, and Locus lands.` }
    }
  }
  if (ability.restrictions.condition?.type === 'graveyardCount'
    && (seat.graveyardCards?.length ?? 0) < ability.restrictions.condition.minimum) {
    return { ok: false, error: `That ability requires at least ${ability.restrictions.condition.minimum} cards in your graveyard.` }
  }
  if (ability.restrictions.condition?.type === 'emptyHand'
    && (seat.handCards?.length ?? 0) > 0) {
    return { ok: false, error: 'That ability requires you to have no cards in your hand.' }
  }
  if (ability.restrictions.condition?.type === 'energyPaidOrLostAtLeast'
    && (turnState.energyPaidOrLostBySeatIdThisTurn?.[actorSeatId] ?? 0)
      < ability.restrictions.condition.minimum) {
    return { ok: false, error: `That ability requires at least ${ability.restrictions.condition.minimum} energy paid or lost this turn.` }
  }
  if (ability.restrictions.condition?.type === 'handSizeAtLeast'
    && (seat.handCards?.length ?? 0) < ability.restrictions.condition.minimum) {
    return {
      ok: false,
      error: `That ability requires at least ${ability.restrictions.condition.minimum} cards in your hand.`,
    }
  }
  if (ability.restrictions.condition?.type === 'controlledPermanentColorsAtLeast') {
    const colors = new Set((seat.battlefieldCards ?? []).flatMap((permanent) =>
      deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState)
        .colors ?? []))
    if (colors.size < ability.restrictions.condition.minimum) {
      return { ok: false, error: `That ability requires at least ${ability.restrictions.condition.minimum} colors among permanents you control.` }
    }
  }
  if (ability.restrictions.condition?.type === 'cityBlessing'
    && seat.hasCityBlessing !== true
    && (seat.battlefieldCards?.length ?? 0) < 10) {
    return { ok: false, error: 'That ability requires the city\'s blessing.' }
  }
  if (ability.restrictions.condition?.type === 'controlledCreaturePowerAtLeast'
    || ability.restrictions.condition?.type === 'controlledCreatureToughnessAtLeast') {
    const stat = ability.restrictions.condition.type === 'controlledCreaturePowerAtLeast'
      ? 'power'
      : 'toughness'
    const hasCreatureWithStat = seat.battlefieldCards.some((permanent) => {
      const characteristics = deriveCardCharacteristics(
        permanent,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      )
      return isCreature(permanent, characteristics)
        && Number.isSafeInteger(characteristics[stat])
        && characteristics[stat] >= ability.restrictions.condition.minimum
    })
    if (!hasCreatureWithStat) {
      return {
        ok: false,
        error: `That ability requires a creature with ${stat} ${ability.restrictions.condition.minimum} or greater.`,
      }
    }
  }
  const landCondition = landConditionError(seats, turnState, actorSeatId, ability.restrictions.condition)
  if (landCondition) return { ok: false, error: landCondition }
  if (ability.restrictions.condition?.type === 'graveyardCardTypes') {
    const cardTypes = new Set((seat.graveyardCards ?? []).flatMap((graveyardCard) => {
      const typeLine = graveyardCard.type_line ?? ''
      const typeLineBeforeSubtypes = typeLine.split(/\s+[—-]\s+/, 1)[0]
      return typeLineBeforeSubtypes
        .split(/\s+/)
        .filter((type) =>
          ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Instant', 'Land', 'Planeswalker', 'Sorcery', 'Tribal']
            .includes(type))
    }))
    if (cardTypes.size < ability.restrictions.condition.minimum) {
      return {
        ok: false,
        error: `That ability requires at least ${ability.restrictions.condition.minimum} card types among cards in your graveyard.`,
      }
    }
  }
  if (ability.restrictions.condition?.type === 'caveCount') {
    const caveCount = (seat.battlefieldCards ?? []).filter((item) =>
      item.id !== card.id && /\bCave\b/i.test(item.type_line ?? '')).length
      + (seat.graveyardCards ?? []).filter((item) => /\bCave\b/i.test(item.type_line ?? '')).length
    if (caveCount < ability.restrictions.condition.minimum) {
      return { ok: false, error: `That ability requires at least ${ability.restrictions.condition.minimum} other Caves across your battlefield and graveyard.` }
    }
  }
  if (ability.restrictions.condition?.type === 'controlledPermanentTypeCountAtLeast') {
    const { permanentType, minimum } = ability.restrictions.condition
    const count = (seat.battlefieldCards ?? []).filter((permanent) => {
      const typeLine = deriveCardCharacteristics(
        permanent,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      ).typeLine
      const [cardTypes = ''] = typeLine.split(/\s+[—-]\s+/, 2)
      return cardTypes.trim().split(/\s+/)
        .some((type) => type.toLocaleLowerCase('en') === permanentType)
    }).length
    if (count < minimum) {
      const pluralType = `${permanentType}s`
      return {
        ok: false,
        error: `That ability requires you to control at least ${minimum} ${pluralType}.`,
      }
    }
  }
  if (ability.restrictions.condition?.type === 'controlledCreatureSubtype') {
    const { subtype } = ability.restrictions.condition
    if (typeof subtype !== 'string'
      || !seat.battlefieldCards.some((permanent) =>
        hasCreatureSubtype(
          permanent,
          subtype,
          deriveCardCharacteristics(
            permanent,
            turnState.continuousEffects ?? [],
            seats,
            turnState,
          ),
        ))) {
      return { ok: false, error: `That ability requires you to control a ${subtype} creature.` }
    }
  }
  if (ability.restrictions.condition?.type === 'controlledLegendaryCreature'
    && !seat.battlefieldCards.some((permanent) =>
      isCreature(
        permanent,
        deriveCardCharacteristics(
          permanent,
          turnState.continuousEffects ?? [],
          seats,
          turnState,
        ),
      ) && /\bLegendary\b/i.test(permanent.type_line ?? ''))) {
    return {
      ok: false,
      error: 'That ability requires you to control a legendary creature.',
    }
  }
  if (ability.restrictions.condition?.type === 'opponentPermanentTypeCountAtLeast') {
    const { permanentType, minimum } = ability.restrictions.condition
    const opponentHasRequiredCount = seats.some((opponent) => {
      if (opponent.id === actorSeatId || opponent.isEliminated === true) return false
      const count = (opponent.battlefieldCards ?? []).filter((permanent) => {
        const typeLine = deriveCardCharacteristics(
          permanent,
          turnState.continuousEffects ?? [],
          seats,
          turnState,
        ).typeLine
        const [cardTypes = ''] = typeLine.split(/\s+[—-]\s+/, 2)
        return cardTypes.trim().split(/\s+/)
          .some((type) => type.toLocaleLowerCase('en') === permanentType)
      }).length
      return count >= minimum
    })
    if (!opponentHasRequiredCount) {
      return {
        ok: false,
        error: `That ability requires an opponent to control at least ${minimum} ${permanentType}s.`,
      }
    }
  }
  if (ability.restrictions.condition?.type === 'opponentPoisonCountersAtLeast'
    && !seats.some((opponent) => opponent.id !== actorSeatId && !opponent.isEliminated
      && Number.isSafeInteger(opponent.poisonCounters)
      && opponent.poisonCounters >= ability.restrictions.condition.minimum)) {
    return {
      ok: false,
      error: `That ability requires an opponent to have at least ${ability.restrictions.condition.minimum} poison counters.`,
    }
  }
  if (ability.restrictions.condition?.type === 'controlledArtifactCountAtLeast') {
    const count = seat.battlefieldCards.filter((permanent) => {
      const typeLine = deriveCardCharacteristics(
        permanent,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      ).typeLine
      return /\bArtifact\b/i.test(typeLine.split(/\s+[—-]/, 1)[0])
    }).length
    if (count < ability.restrictions.condition.minimum) {
      return {
        ok: false,
        error: `That ability requires you to control at least ${ability.restrictions.condition.minimum} artifacts.`,
      }
    }
  }
  if (ability.restrictions.condition?.type === 'controlledSubtypeAtLeast') {
    const count = seat.battlefieldCards.filter((permanent) => {
      const characteristics = deriveCardCharacteristics(
        permanent,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      )
      const [types = '', subtypes = ''] = characteristics.typeLine.split(/\s+[—-]\s+/, 2)
      return /\bCreature\b/i.test(types)
        && subtypes.split(/\s+/).some((subtype) =>
          subtype.toLocaleLowerCase('en')
            === ability.restrictions.condition.subtype.toLocaleLowerCase('en'))
    }).length
    if (count < ability.restrictions.condition.minimum) {
      return {
        ok: false,
        error: `That ability requires you to control a ${ability.restrictions.condition.subtype}.`,
      }
    }
  }
  if (ability.restrictions.condition?.type === 'maxSpeed'
    && (seat.speed ?? 0) < ability.restrictions.condition.minimum) {
    return {
      ok: false,
      error: `That ability requires speed ${ability.restrictions.condition.minimum}.`,
    }
  }
  if (ability.restrictions.condition?.type === 'chargeCountersAtLeast'
    && (Number.isSafeInteger(card.chargeCounters) ? card.chargeCounters : 0)
      < ability.restrictions.condition.minimum) {
    return {
      ok: false,
      error: `That ability requires at least ${ability.restrictions.condition.minimum} charge counters on this land.`,
    }
  }
  if (ability.restrictions.condition?.type === 'unlockCountersAtLeast'
    && getCounterAmount(card, 'unlock') < ability.restrictions.condition.minimum) {
    return { ok: false, error: `That ability requires ${ability.restrictions.condition.minimum} unlock counters.` }
  }
  if (ability.restrictions.condition?.type === 'opponentHitByLegendaryCreatureThisTurn'
    && !(turnState.legendaryCreatureCombatDamageSeatIdsThisTurn ?? []).some((entry) =>
      entry.seatId === actorSeatId && entry.turnNumber === turnState.turnNumber)) {
    return { ok: false, error: 'An opponent must have been dealt combat damage by a legendary creature this turn.' }
  }
  if (ability.restrictions.condition?.type === 'controlledWhitePermanentCountAtLeast') {
    const count = seat.battlefieldCards.filter((permanent) => {
      const colors = deriveCardCharacteristics(
        permanent,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      ).colors
      return colors.some((color) => ['W', 'white'].includes(color))
    }).length
    if (count < ability.restrictions.condition.minimum) {
      return {
        ok: false,
        error: `That ability requires at least ${ability.restrictions.condition.minimum} white permanents.`,
      }
    }
  }
  if (ability.restrictions.condition?.type === 'controlledColorPermanentCountAtLeast') {
    const { color, minimum } = ability.restrictions.condition
    const colorCode = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' }[color]
    const count = seat.battlefieldCards.filter((permanent) => {
      const colors = deriveCardCharacteristics(
        permanent,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      ).colors
      return colors.some((item) => item === color || item === colorCode)
    }).length
    if (count < minimum) {
      return {
        ok: false,
        error: `That ability requires at least ${minimum} ${color} permanents.`,
      }
    }
  }
  if (ability.sacrificedCreatureStat !== undefined
    && (!['power', 'toughness'].includes(ability.sacrificedCreatureStat)
      || ability.cost.additionalPermanent?.action !== 'sacrifice'
      || !['cleric', 'creature'].includes(ability.cost.additionalPermanent.filter)
      || ability.cost.additionalPermanent.count !== 1)) {
    return { ok: false, error: 'That ability has an unsupported sacrificed-creature value.' }
  }
  if (ability.restrictions.condition?.type === 'opponentControlsTwoMoreLands') {
    const getLandCount = (player) => (player.battlefieldCards ?? []).filter((permanent) => {
      const typeLine = deriveCardCharacteristics(
        permanent,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      ).typeLine
      return /\bLand\b/i.test(typeLine.split(/\s+[—-]\s+/, 1)[0])
    }).length
    const ownLandCount = getLandCount(seat)
    const opponentHasLead = seats.some((opponent) =>
      opponent.id !== actorSeatId && opponent.resumeToken && !opponent.isEliminated
      && getLandCount(opponent) >= ownLandCount + 2)
    if (!opponentHasLead) {
      return {
        ok: false,
        error: 'That ability requires an opponent to control at least two more lands than you.',
      }
    }
  }
  if (ability.restrictions.condition?.type === 'controlledSubtypeCountAtLeast') {
    const count = seat.battlefieldCards.filter((permanent) =>
      hasCreatureSubtype(
        permanent,
        ability.restrictions.condition.subtype,
        deriveCardCharacteristics(
          permanent,
          turnState.continuousEffects ?? [],
          seats,
          turnState,
        ),
      )).length
    if (count < ability.restrictions.condition.minimum) {
      return {
        ok: false,
        error: `That ability requires you to control at least ${ability.restrictions.condition.minimum} ${ability.restrictions.condition.subtype}${ability.restrictions.condition.minimum === 1 ? '' : 's'}.`,
      }
    }
  }
  if (ability.restrictions.condition?.type === 'controlLegendaryCreature'
    && !seat.battlefieldCards.some((permanent) => {
      const typeLine = deriveCardCharacteristics(
        permanent,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      ).typeLine
      return /\bLegendary\b/i.test(typeLine)
        && isCreature(permanent, { typeLine })
    })) {
    return { ok: false, error: 'That ability requires you to control a legendary creature.' }
  }
  if (ability.restrictions.condition?.type === 'creatureSubtypeEnteredThisTurn') {
    const { subtypes } = ability.restrictions.condition
    const enteredCreature = turnState.creatureSubtypeEntriesThisTurn?.some((entry) =>
      entry.seatId === actorSeatId
      && entry.subtypes.some((subtype) => subtypes.includes(subtype)))
    if (!enteredCreature) {
      return {
        ok: false,
        error: 'That ability requires a Bird, Frog, Otter, or Rat to have entered under your control this turn.',
      }
    }
  }
  // Split second (702.61b): players can't activate abilities that aren't mana abilities.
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
  // P6.4E: Professor Hojo — first activated ability you activate during your turn targeting a creature you control costs {2} less.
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
  // A15: "Exhaust abilities of other permanents you control cost {2} less to activate."
  if (ability.restrictions?.exhaust === true) Object.assign(manaCost, reducedExhaustCost(seats, actorSeatId, card, manaCost, ruleOfActive(seats, turnState, 'keywordActionCostRules')))
  if (Number.isSafeInteger(ability.cost.reductionIfSpacecraftAttacked)
    && ability.cost.reductionIfSpacecraftAttacked > 0) {
    const attackedSpacecraft = seats.some((owner) => (owner.battlefieldCards ?? []).some((permanent) => {
      if (!attackedThisTurn(turnState, permanent)) return false
      const characteristics = deriveCardCharacteristics(
        permanent, turnState.continuousEffects ?? [], seats, turnState,
      )
      return /\bSpacecraft\b/i.test(characteristics.typeLine.split(/\s+[—-]\s+/, 2)[1] ?? '')
    }))
    if (attackedSpacecraft) {
      manaCost.generic = Math.max(0, (manaCost.generic ?? 0)
        - ability.cost.reductionIfSpacecraftAttacked)
    }
  }
  if (ability.cost.reductionPerSourcePower === true) {
    const sourcePower = deriveCardCharacteristics(
      card, turnState.continuousEffects ?? [], seats, turnState,
    ).power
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
    // B4: "Spend only red mana on X" (engine/x-mana-color.mjs).
    addXMana(manaCost, xValue * multiplier, ability.cost.xColor)
  }
  // B3: a waterbend cost part's {N}, less one per tapped helper (server/engine/waterbend.mjs).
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
      const typeLine = deriveCardCharacteristics(
        item,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      ).typeLine
      return /\bLegendary\b/i.test(typeLine) || /\bPlaneswalker\b/i.test(typeLine)
    }).length
    manaCost.generic = Math.max(0,
      (manaCost.generic ?? 0) - count * ability.cost.reductionPerLegendary)
  }
  if (ability.cost.reductionPerEquipment !== undefined) {
    if (!Number.isSafeInteger(ability.cost.reductionPerEquipment)
      || ability.cost.reductionPerEquipment < 1) {
      return { ok: false, error: 'That land ability has an invalid Equipment-based cost reduction.' }
    }
    const count = seat.battlefieldCards.filter((item) =>
      hasSubtype(
        item,
        'Equipment',
        seats,
        turnState,
      )).length
    manaCost.generic = Math.max(0,
      (manaCost.generic ?? 0) - count * ability.cost.reductionPerEquipment)
  }
  if (ability.cost.reductionPerCreatureSubtype) {
    const { subtype, amount } = ability.cost.reductionPerCreatureSubtype
    if (typeof subtype !== 'string' || !Number.isSafeInteger(amount) || amount < 1) {
      return { ok: false, error: 'That land ability has an invalid subtype-based cost reduction.' }
    }
    const count = seat.battlefieldCards.filter((item) =>
      hasCreatureSubtype(
        item,
        subtype,
        deriveCardCharacteristics(
          item,
          turnState.continuousEffects ?? [],
          seats,
          turnState,
        ),
      )).length
    manaCost.generic = Math.max(0, (manaCost.generic ?? 0) - count * amount)
  }
  if (ability.cost.reductionPerSourceCounter) {
    const { counterType, amount } = ability.cost.reductionPerSourceCounter
    if (typeof counterType !== 'string' || !Number.isSafeInteger(amount) || amount < 1) {
      return { ok: false, error: 'That ability has an invalid counter-based cost reduction.' }
    }
    manaCost.generic = Math.max(0,
      (manaCost.generic ?? 0) - getCounterAmount(card, counterType) * amount)
  }
  if (ability.cost.reductionPerArtifact !== undefined) {
    if (!Number.isSafeInteger(ability.cost.reductionPerArtifact)
      || ability.cost.reductionPerArtifact < 1) {
      return { ok: false, error: 'That ability has an invalid artifact-based cost reduction.' }
    }
    const artifactCount = seat.battlefieldCards.filter((permanent) =>
      permanent.id !== card.id && /\bArtifact\b/i.test((permanent.type_line ?? '').split('—', 1)[0])).length
    manaCost.generic = Math.max(0, (manaCost.generic ?? 0)
      - artifactCount * ability.cost.reductionPerArtifact)
  }
  // O10H: "This ability costs {1} less to activate for each <counted thing>" (an engine quantity read for the activating player).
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
    if (!Number.isSafeInteger(ability.cost.reductionPerIsland)
      || ability.cost.reductionPerIsland < 1) {
      return { ok: false, error: 'That ability has an invalid Island-based cost reduction.' }
    }
    const islandCount = seat.battlefieldCards.filter((permanent) =>
      /\bIsland\b/i.test((permanent.type_line ?? '').split('—', 2)[1] ?? '')).length
    manaCost.generic = Math.max(0, (manaCost.generic ?? 0)
      - islandCount * ability.cost.reductionPerIsland)
  }
  if (ability.cost.reductionPerDomain !== undefined) {
    if (!Number.isSafeInteger(ability.cost.reductionPerDomain)
      || ability.cost.reductionPerDomain < 1) {
      return { ok: false, error: 'That ability has an invalid Domain cost reduction.' }
    }
    const basicLandTypes = new Set(['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'])
    const domain = new Set(seat.battlefieldCards.flatMap((permanent) => {
      const characteristics = deriveCardCharacteristics(
        permanent, turnState.continuousEffects ?? [], seats, turnState,
      )
      const [types = '', subtypes = ''] = characteristics.typeLine.split(/\s+[—-]\s+/, 2)
      if (!/\bLand\b/i.test(types)) return []
      return subtypes.split(/\s+/).filter((subtype) => basicLandTypes.has(subtype))
    })).size
    manaCost.generic = Math.max(0,
      (manaCost.generic ?? 0) - domain * ability.cost.reductionPerDomain)
  }
  if (ability.cost.reductionPerRadCounter !== undefined) {
    if (!Number.isSafeInteger(ability.cost.reductionPerRadCounter)
      || ability.cost.reductionPerRadCounter < 1) {
      return { ok: false, error: 'That land ability has an invalid rad-counter cost reduction.' }
    }
    const radCounters = Number.isSafeInteger(seat.radCounters) ? seat.radCounters : 0
    manaCost.generic = Math.max(0,
      (manaCost.generic ?? 0)
        - radCounters * ability.cost.reductionPerRadCounter)
  }
  if (ability.cost.increasePerHandCard !== undefined) {
    if (!Number.isSafeInteger(ability.cost.increasePerHandCard)
      || ability.cost.increasePerHandCard < 1) {
      return { ok: false, error: 'That ability has an invalid hand-size cost increase.' }
    }
    manaCost.generic = Math.min(999,
      (manaCost.generic ?? 0) + (seat.handCards?.length ?? 0)
        * ability.cost.increasePerHandCard)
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
