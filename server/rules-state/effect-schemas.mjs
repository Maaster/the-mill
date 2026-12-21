import { effectLayer } from '../rules-characteristics.mjs'
import { OBJECT_FILTER } from '../engine/filters.mjs'

// SH1: the engine registers how a replacement's program runs (engine/index.mjs).
export const preventionPrograms = {}

export const REPLACEMENT_OPERATION_TYPES = new Set([
  // B28: life gain becomes that much life loss.
  'lifeGainToLoss',
  // RM1: a creature that would die goes to another zone instead.
  'moveInstead',
  'multiplyAmount',
  'prevent',
  'preventToOne',
  'preventOne',
  'preventUpToAmount',
  // SH1
  'preventAmount',
  'preventThen',
  'insteadThen',
  'alsoThen',
  'setMinAmountToSourcePower',
  'optionalPreventBySubtypeCount',
  'optionalRedirectSeat',
  'replaceToken',
  'replaceTokenChoice',
  'scryToDraw',
  'addBonusToken',
  // A14: Academy Manufactor.
  'oneOfEachToken',
  'setAmount',
  'modifyAmount',
  'redirectSeat',
  'redirectCard',
  'redirectToFirstCreature',
  // DR1: to the damage source's controller ("that spell's controller"), or to
  // the source itself ("that creature deals that damage to itself").
  'redirectToSourceController',
  'redirectToDamageSource',
  // S6C: to the permanent whose ability this replacement is (Empyrial Archangel).
  'redirectToSource',
  // V2: to the permanent the replacement's Aura is attached to (Pariah).
  'redirectToAttached',
  // B10: extended damage replacement/prevention/redirection operations.
  'redirectToTargetController',
  'preventEachOneRemoveCounter',
  'healPriorDamageInstead',
  'modifyAmountBySourceCounters',
  'preventBySourceCounters',
  'modifyAmountBySourcePower',
  'modifyAmountByD6Roll',
  'lifeGainToDraw',
  // PV1: prevent the damage, then "you gain life equal to the damage prevented
  // this way" / "put that many +1/+1 counters on it" (the damaged permanent).
  'preventAndGainLife',
  'preventAndPutCounters',
  // PV2: prevent damage to the permanent, then remove one (`amount: 1`) or that
  // many +1/+1 counters from it (Phantom Wurm, Ugin's Conjurant).
  'preventAndRemoveCounters',
  'halve',
  'doubleDrawExceptFirstDrawStep',
  'doubleLifeGain',
  'immortalCoilDamagePrevention',
  'ubaMaskDraw',
  'drawFromMangaraTome',
  'exileCardsForDamage',
  'preventAndExilePreventedDamage',
  // B15: a draw replaced by a program; "can't draw more than one card each turn" (engine/draw-replacements.mjs).
  'insteadProgram',
  'cantDrawMoreThanOne',
])

const CONTINUOUS_OPERATION_TYPES = new Set([
  'setPowerToughness',
  // B22: base power and toughness each equal to the object's own mana value (layer 7b).
  'setPowerToughnessToManaValue',
  'setPowerToughnessToLoyalty',
  'modifyPowerToughness',
  // Effect engine: power/toughness change given by engine quantities.
  'modifyPowerToughnessBy',
  // ED7: a characteristic-defining power/toughness given by engine quantities (layer 7a).
  'setPowerToughnessBy',
  'modifyPowerToughnessPerArtifactYouControl',
  'modifyPowerToughnessPerOtherLegendaryCreatureYouControl',
  'modifyPowerPerArtifactYouControl',
  'modifyPowerToughnessPerAttackingCreature',
  'modifyPowerToughnessPerSourceCounter',
  'modifyPowerToughnessByDistinctGraveyardCardTypes',
  'modifyPowerToughnessBySharedCreatureTypeCount',
  'modifyPowerToughnessBySameNameCreatureCount',
  'modifyPowerToughnessByControllerLifeTotal',
  'setPowerToGreatestControlledCreatureManaValue',
  'setPowerToughnessToLinkedExileCount',
  'switchPowerToughness',
  'addKeyword',
  'addKeywords',
  'additionalTriggers',
  'requireAttack',
  'prohibitAttack',
  'prohibitAttackUnlessDefenderControls',
  'preventUntap',
  'cantTurnFaceUp',
  'cantTransform',
  'entersTapped',
  'entersUntapped',
  'entersWithCounters',
  'restrictBlockers',
  'removeKeyword',
  'removeKeywordPrefix',
  'removeKeywordsAndPreventGain',
  'removeAllKeywordsAndPreventGain',
  'removeAllAbilities',
  'ignoreOpponentHexproofForTargeting',
  'ignoreOpponentPlayerHexproofForTargeting',
  'addAllCreatureTypes',
  'addCardType',
  'setTypeLine',
  'addLandSubtype',
  'addSubtype',
  'setBasicLandSubtype',
  'setBasicLandSubtypes',
  'loseAllLandTypes',
  'p64fDamagedBySourceCantRegenerate',
  'addAllLandTypes',
  'addSupertype',
  'removeSupertype',
  'addProtection',
  'addHexproofFrom',
  'removeAllProtection',
  'cantBeEnchantedByOtherAuras',
  // EY1
  'fromSourceChoice',
  'setColors',
  'copyCharacteristics',
  'allowAdditionalBlock',
  'allowAnyNumberOfBlocks',
  // P6.3C
  'setName',
  'cantHaveCounters',
  'cantHaveCounterTypes',
  'maxCounters',
  'cantBecomeUntapped',
  'cantChangeControl',
  'cantBeEnchantedKeepExisting',
  'ignoreEffectForCost',
  'chosenCreatureTypeToAffected',
  'setBasePtToManaValue',
  // P6.3E
  'untapRemovePlusOneToUntap',
  'replaceDestroyRemovePlusOneAndHeal',
  'cantBeBlockedUnlessAttackingOwner',
  'copiesTopGraveyardCreatureText',
  // P6.4C
  'grantModular',
  'grantBloodthirst',
  'extraBushido',
  'selfEquipCostReduction',
  'cantBeBlockedIfPowerAtMost',
  // P6.4D
  'cantBecomeSuspected',
  'cantBeBlockedByIfDefendingControls',
  'grantEnchantedLosesFlying',
  'doesNotUntapIfHasCounter',
  'cantAttackOwner',
  'setBasicLandType',
  'addProtectionQualities',
  'logGroup',
  // Runtime modify / assimilate / combat continuous effect operations
  'replaceCardTypes',
  'removeCardTypes',
  'removeCreatureTypes',
  'replaceCreatureSubtypes',
  'removeSubtypes',
  'addColors',
  'assignCombatDamageByToughness',
  'assignCombatDamageAsUnblocked',
  'grantAbilities',
  'prohibitActivation',
  'restrictTargeting',
  'restrictBlocking',
  'goad',
])

// B19: durations an effect states for itself (611.2a), which don't end when its source leaves.
export const STATED_EFFECT_DURATIONS = new Set(['untilEndOfTurn', 'untilEndOfCombat', 'untilControllerNextTurn', 'permanent', 'untilSourceCastFromExile',
  // A14: "until the end of your next upkeep"; P6.3F: "until your next upkeep".
  'untilEndOfYourNextUpkeep', 'untilYourNextUpkeep'])

// Registered by server/engine/index.mjs (see registerEngineStatics in
// rules-characteristics.mjs). Until then engine-based statics are rejected.
export const engineSchemas = { objectFilter: null, quantity: null, condition: null, getEffectiveMiracleOffer: null }

export function registerEngineEffectSchemas({ objectFilter, quantity, condition, startProcedure, getEffectiveMiracleOffer }) {
  engineSchemas.objectFilter = objectFilter
  engineSchemas.quantity = quantity
  engineSchemas.condition = condition
  if (getEffectiveMiracleOffer) engineSchemas.getEffectiveMiracleOffer = getEffectiveMiracleOffer
  engineSchemas.startProcedure = startProcedure
}

// Start an engine procedure (registered by the engine, which imports this
// module).
export function startProcedure(...args) {
  if (!engineSchemas.startProcedure) throw new Error('The effect engine is not loaded.')
  return engineSchemas.startProcedure(...args)
}

export function validContinuousEffect(effect) {
  const operation = effect?.operation
  const controllerSeatIdValid = effect?.controllerSeatId === undefined
    || Number.isSafeInteger(effect.controllerSeatId)
    || effect.controllerSeatId === 'controller'
  const targetValid = typeof effect?.targetCardId === 'string'
    || (effect?.affected !== undefined && engineSchemas.objectFilter?.check(effect.affected, 'affected') === null)
    || ['sourcePermanent', 'attachedCreature', 'allCreatures', 'allPermanents', 'allCards', 'swamps',
      'creatureCardsInYourGraveyard', 'creatureSpellsYouCast', 'creatureCardsYouOwnOutsideBattlefieldOrStack',
      'nonlandPermanentsYouControl', 'nonlandPermanentSpellsYouControl',
      'nonlandPermanentCardsYouOwnOutsideBattlefield',
      'creaturesYouControl', 'attackingCreaturesYouControl', 'otherCreaturesYouControl', 'otherArtifactCreaturesYouControl',
      'otherLegendaryPermanentsYouControl',
    'creaturesOpponentsControl', 'permanentsOpponentsControl',
    'legendaryCreaturesYouControl', 'creaturesOfSubtypeYouControl',
    'equippedCreaturesYouControl', 'equipmentYouControl', 'creaturesSharingColorWithAttachedCreature',
      'creaturesSharingSubtypeWithAttachedCreature', 'allLands', 'equipmentWithName',
      'creatureTokens', 'multicoloredCreaturesYouControl', 'nontokenCreaturesYouControl',
      'attackingCreatures', 'creaturesSharingColorWithControllerLibraryTop']
      .includes(effect?.targetSelector)
  const whenValid = effect?.when === undefined
    || Boolean(engineSchemas.condition && engineSchemas.condition.check(effect.when, 'when') === null)
  const requiredColorValid = effect?.requiredColor === undefined
    || ['W', 'U', 'B', 'R', 'G', 'white', 'blue', 'black', 'red', 'green'].includes(effect.requiredColor)
  const requiredSubtypeValid = effect?.requiredSubtype === undefined
    || typeof effect.requiredSubtype === 'string' && effect.requiredSubtype.length > 0 && effect.requiredSubtype.length <= 40
  if (!targetValid || !controllerSeatIdValid
    || !requiredColorValid
    || !requiredSubtypeValid
    || !whenValid
    || effectLayer(effect) === Number.POSITIVE_INFINITY
    || (effect.timestamp !== undefined && !Number.isSafeInteger(effect.timestamp))
    // The ability an effect belongs to (pieces of one ability share it).
    || (effect.ability !== undefined && !(typeof effect.ability === 'string' && effect.ability.length <= 64))
    || (effect.duration !== undefined && !['whileSourceOnBattlefield', 'whileSourceInGraveyard', 'whileSourceAttachedToTarget', 'whileSourceTapped', 'whileYouControlSource', 'whileTargetHasCounter', 'untilEndOfTurn', 'untilEndOfCombat', 'untilControllerNextTurn', 'permanent', 'untilSourceCastFromExile', 'untilEndOfYourNextUpkeep', 'untilYourNextUpkeep'].includes(effect.duration))
    || (effect.expiresForSeatId !== undefined && !Number.isSafeInteger(effect.expiresForSeatId))
    || (effect.grantedAtTurnNumber !== undefined
      && (!Number.isSafeInteger(effect.grantedAtTurnNumber) || effect.grantedAtTurnNumber < 0))
    || effect.condition?.type === 'sourceCounterCountAtLeast'
      && (typeof effect.condition.counterType !== 'string'
        || effect.condition.counterType.length === 0 || effect.condition.counterType.length > 40
        || !Number.isSafeInteger(effect.condition.minimum) || effect.condition.minimum < 1)
    || effect.targetSelector === 'equipmentWithName'
      && (!Array.isArray(effect.cardNames)
        || effect.cardNames.length === 0
        || effect.cardNames.length > 10
        || effect.cardNames.some((name) =>
          typeof name !== 'string' || name.trim().length === 0 || name.length > 120))
    || !operation || !CONTINUOUS_OPERATION_TYPES.has(operation.type)) return false
  if (operation.type === 'modifyPowerToughnessBy') {
    return (operation.power !== undefined || operation.toughness !== undefined)
      && [operation.power, operation.toughness].every((amount) =>
        amount === undefined || engineSchemas.quantity?.check(amount, 'amount') === null)
  }
  if (['setPowerToughness', 'modifyPowerToughness'].includes(operation.type)) {
    return (operation.power === undefined || Number.isSafeInteger(operation.power))
      && (operation.toughness === undefined || Number.isSafeInteger(operation.toughness))
      && (operation.power !== undefined || operation.toughness !== undefined)
  }
  if (operation.type === 'modifyPowerToughnessPerArtifactYouControl') return true
  if (operation.type === 'modifyPowerToughnessByDistinctGraveyardCardTypes') return true
  if (operation.type === 'modifyPowerToughnessBySharedCreatureTypeCount') return true
  if (operation.type === 'modifyPowerToughnessBySameNameCreatureCount') return true
  if (operation.type === 'modifyPowerToughnessPerOtherLegendaryCreatureYouControl') return true
  if (operation.type === 'modifyPowerPerArtifactYouControl') return true
  if (operation.type === 'modifyPowerToughnessPerAttackingCreature') return true
  if (operation.type === 'modifyPowerToughnessPerSourceCounter') {
    return typeof operation.counterType === 'string' && operation.counterType.length > 0
      && operation.counterType.length <= 40
  }
  if (operation.type === 'modifyPowerToughnessByControllerLifeTotal') return true
  if (operation.type === 'setPowerToGreatestControlledCreatureManaValue') return true
  if (operation.type === 'setPowerToughnessToLinkedExileCount') return true
  if (['addKeyword', 'removeKeyword'].includes(operation.type)) {
    return typeof operation.keyword === 'string' && operation.keyword.length > 0 && operation.keyword.length <= 64
  }
  if (operation.type === 'removeKeywordPrefix') {
    return typeof operation.keywordPrefix === 'string'
      && operation.keywordPrefix.length > 0 && operation.keywordPrefix.length <= 64
  }
  if (operation.type === 'addKeywords') {
    return Array.isArray(operation.keywords)
      && operation.keywords.length <= 32
      && operation.keywords.every((keyword) =>
        typeof keyword === 'string' && keyword.length > 0 && keyword.length <= 64)
  }
  if (operation.type === 'requireAttack') return true
  if (operation.type === 'prohibitAttack') return true
  // EK2: "can't attack unless defending player controls <a permanent>".
  if (operation.type === 'prohibitAttackUnlessDefenderControls') {
    return Object.keys(operation).every((key) => ['type', 'filter'].includes(key))
      && operation.filter !== null && typeof operation.filter === 'object'
      && OBJECT_FILTER.check(operation.filter, 'filter') === null
  }
  if (operation.type === 'preventUntap') return true
  if (operation.type === 'cantTurnFaceUp') return true
  if (operation.type === 'cantTransform') return true
  if (operation.type === 'entersTapped') return true
  if (operation.type === 'entersUntapped') return true
  // EW1 / B13: "enters with an additional +1/+1 counter on it" or copy source kinds.
  if (operation.type === 'entersWithCounters') {
    if (operation.copySourceKinds === true) return Object.keys(operation).every((key) => ['type', 'copySourceKinds'].includes(key))
    return Object.keys(operation).every((key) => ['type', 'counterType', 'amount', 'count'].includes(key))
      && typeof operation.counterType === 'string' && operation.counterType.length <= 40
      && (Number.isSafeInteger(operation.amount) || operation.count !== null && typeof operation.count === 'object')
  }
  // "This creature can block only creatures with flying" / "can't block <creatures>"
  // (CB1): the attackers it can't block, as an object filter.
  if (operation.type === 'restrictBlocking') {
    return Object.keys(operation).every((key) => ['type', 'attackerFilter', 'forStaticController'].includes(key))
      && operation.attackerFilter !== null && typeof operation.attackerFilter === 'object'
      && OBJECT_FILTER.check(operation.attackerFilter, 'attackerFilter') === null
  }
  // "Can't be the targets of <color> spells or abilities from <color> sources /
  // of spells or abilities your opponents control" (ST4): a filter on the
  // targeting source, and/or only its controller's opponents.
  if (operation.type === 'restrictTargeting') {
    return Object.keys(operation).every((key) => ['type', 'sourceFilter', 'opponentsOnly', 'only'].includes(key))
      && (operation.sourceFilter !== undefined || operation.opponentsOnly === true || operation.only !== undefined)
      && (operation.opponentsOnly === undefined || operation.opponentsOnly === true)
      && (operation.sourceFilter === undefined || operation.sourceFilter !== null
        && typeof operation.sourceFilter === 'object' && OBJECT_FILTER.check(operation.sourceFilter, 'sourceFilter') === null)
  }
  if (operation.type === 'restrictBlockers') {
    return Object.keys(operation).every((key) =>
      ['type', 'powerAtMost', 'powerAtLeast', 'flying', 'subtypes', 'blockerFilter', 'maxBlockers', 'minBlockers'].includes(key))
      && (operation.powerAtMost !== undefined || operation.powerAtLeast !== undefined
        || operation.flying === true || Array.isArray(operation.subtypes) && operation.subtypes.length > 0
        || operation.blockerFilter !== undefined || operation.maxBlockers !== undefined || operation.minBlockers !== undefined)
      && (operation.maxBlockers === undefined || operation.maxBlockers === 1)
      && (operation.minBlockers === undefined
        || Number.isSafeInteger(operation.minBlockers) && operation.minBlockers >= 2 && operation.minBlockers <= 10)
      && (operation.blockerFilter === undefined || operation.blockerFilter !== null
        && typeof operation.blockerFilter === 'object' && OBJECT_FILTER.check(operation.blockerFilter, 'blockerFilter') === null)
      && (operation.powerAtMost === undefined
        || Number.isSafeInteger(operation.powerAtMost) && operation.powerAtMost >= 0 && operation.powerAtMost <= 99)
      && (operation.powerAtLeast === undefined
        || Number.isSafeInteger(operation.powerAtLeast) && operation.powerAtLeast >= 0 && operation.powerAtLeast <= 99)
      && (operation.flying === undefined || operation.flying === true)
      && (operation.subtypes === undefined
        || Array.isArray(operation.subtypes) && operation.subtypes.length <= 32
          && operation.subtypes.every((subtype) =>
            typeof subtype === 'string' && /^[A-Za-z][A-Za-z'-]{0,31}$/.test(subtype)))
  }
  if (operation.type === 'removeKeywordsAndPreventGain') {
    return Array.isArray(operation.keywords)
      && operation.keywords.length > 0
      && operation.keywords.length <= 32
      && operation.keywords.every((keyword) =>
        typeof keyword === 'string' && keyword.length > 0 && keyword.length <= 64)
  }
  if (operation.type === 'removeAllKeywordsAndPreventGain') return true
  if (operation.type === 'removeAllAbilities') return true
  if (operation.type === 'setTypeLine') {
    return typeof operation.typeLine === 'string' && operation.typeLine.length <= 120
  }
  if (operation.type === 'addCardType') {
    return ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker']
      .includes(operation.cardType)
  }
  if (operation.type === 'addSupertype' || operation.type === 'removeSupertype') {
    return operation.supertype === 'Snow' || operation.supertype === 'Legendary'
  }
  if (operation.type === 'addLandSubtype') {
    return typeof operation.subtype === 'string'
      && /^[A-Za-z][A-Za-z'-]{0,31}$/.test(operation.subtype)
  }
  if (operation.type === 'addSubtype') {
    return typeof operation.subtype === 'string'
      && /^[A-Za-z][A-Za-z'-]{0,31}$/.test(operation.subtype)
  }
  if (operation.type === 'setBasicLandSubtype') {
    return ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].includes(operation.subtype)
  }
  if (operation.type === 'setColors' || operation.type === 'addColors') {
    return Array.isArray(operation.colors)
      && operation.colors.length <= 6
      && operation.colors.every((color) => ['W', 'U', 'B', 'R', 'G', 'C', 'white', 'blue', 'black', 'red', 'green', 'colorless'].includes(color))
  }
  if (operation.type === 'copyCharacteristics') {
    return typeof operation.typeLine === 'string'
      && Number.isSafeInteger(operation.power)
      && Number.isSafeInteger(operation.toughness)
      && Array.isArray(operation.colors)
      && operation.colors.length <= 6
      && operation.colors.every((color) => ['W', 'U', 'B', 'R', 'G', 'C', 'white', 'blue', 'black', 'red', 'green', 'colorless'].includes(color))
      && Array.isArray(operation.keywords)
      && operation.keywords.every((keyword) => typeof keyword === 'string')
  }
  return true
}

// A replacement effect about one permanent ends when it leaves the battlefield.
export function replacementBoundToCard(effect, cardId) {
  return effect.targetCardId === cardId || effect.boundCardId === cardId
    || (effect.duration === 'whileSourceOnBattlefield' && effect.sourceCardId === cardId)
}

export function validReplacementEffect(effect) {
  const operation = effect?.operation
  if (!['damage', 'draw', 'scry'].includes(effect?.eventType)
    || !operation || !REPLACEMENT_OPERATION_TYPES.has(operation.type)) return false
  if ((effect.timestamp !== undefined && !Number.isSafeInteger(effect.timestamp))
    || (effect.remainingUses !== undefined
      && (!Number.isSafeInteger(effect.remainingUses) || effect.remainingUses < 0))
    || (effect.remainingAmount !== undefined
      && (!Number.isSafeInteger(effect.remainingAmount) || effect.remainingAmount < 0))
    || (effect.damageSourceCardId !== undefined
      && (typeof effect.damageSourceCardId !== 'string' || effect.damageSourceCardId.length > 64))
    || (effect.damageToOrByCardId !== undefined
      && (typeof effect.damageToOrByCardId !== 'string' || effect.damageToOrByCardId.length > 64))
    || (effect.boundCardId !== undefined
      && (typeof effect.boundCardId !== 'string' || effect.boundCardId.length > 64))
    || (effect.combatDamageOnly !== undefined && typeof effect.combatDamageOnly !== 'boolean')
    || (effect.playerDamageOnly !== undefined && typeof effect.playerDamageOnly !== 'boolean')
    || (effect.requiresCreatureDamageSource !== undefined
      && typeof effect.requiresCreatureDamageSource !== 'boolean')
    || (effect.requiresSourceUntapped !== undefined
      && typeof effect.requiresSourceUntapped !== 'boolean')
    || (effect.requiresRedInstantSorceryOrPlaneswalkerSource !== undefined
      && typeof effect.requiresRedInstantSorceryOrPlaneswalkerSource !== 'boolean')
    || (effect.targetSelector !== undefined && effect.targetSelector !== 'sourceController')
    || (effect.redirectCreatureControllerSeatId !== undefined
      && !Number.isSafeInteger(effect.redirectCreatureControllerSeatId))
    || (effect.duration !== undefined && !['whileSourceOnBattlefield', 'whileSourceAttachedToTarget', 'untilEndOfTurn', 'untilControllerNextTurn', 'permanent'].includes(effect.duration))) return false
  if (operation.type === 'redirectSeat') return Number.isSafeInteger(operation.seatId)
  if (operation.type === 'redirectCard') {
    return typeof operation.cardId === 'string' && operation.cardId.length > 0
      && operation.cardId.length <= 64
  }
  if (operation.type === 'redirectToFirstCreature') return true
  if (operation.type === 'redirectToSourceController' || operation.type === 'redirectToDamageSource' || operation.type === 'redirectToSource'
    || operation.type === 'redirectToAttached') return true
  if (operation.type === 'preventAndGainLife') return Number.isSafeInteger(operation.seatId)
  if (operation.type === 'preventAndPutCounters') return true
  if (operation.type === 'preventAndRemoveCounters') return (operation.amount === undefined || operation.amount === 1)
    && (operation.whileHasCounter === undefined || operation.whileHasCounter === true)
  if (operation.type === 'prevent') return true
  if (operation.type === 'immortalCoilDamagePrevention') return true
  if (operation.type === 'preventToOne') return true
  if (operation.type === 'preventAmount') return Number.isSafeInteger(operation.amount) && operation.amount > 0
  if (operation.type === 'preventThen' || operation.type === 'insteadThen' || operation.type === 'alsoThen') return Array.isArray(operation.program)
  if (operation.type === 'setMinAmountToSourcePower') return true
  if (operation.type === 'replaceToken' || operation.type === 'addBonusToken') return Boolean(operation.token && typeof operation.token === 'object')
  if (operation.type === 'oneOfEachToken') return Array.isArray(operation.tokens) && operation.tokens.length >= 2
  if (operation.type === 'replaceTokenChoice') return Array.isArray(operation.tokens) && operation.tokens.length >= 1
  if (operation.type === 'preventOne') return true
  if (operation.type === 'preventUpToAmount') {
    return Number.isSafeInteger(operation.amount) && operation.amount > 0
  }
  if (operation.type === 'drawFromMangaraTome') return operation.amount === 1
  if (operation.type === 'exileCardsForDamage'
    || operation.type === 'preventAndExilePreventedDamage') return true
  return Number.isSafeInteger(operation.amount)
}
