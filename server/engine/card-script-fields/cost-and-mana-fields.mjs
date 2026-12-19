// Cost, mana, equip/crew, and payment static & spell field extensions.
import { costPartError } from '../costs.mjs'
import { OBJECT_FILTER } from '../filters.mjs'
import { CONDITION, QUANTITY } from '../quantities.mjs'

const MANA_KEYS = ['generic', 'white', 'blue', 'black', 'red', 'green', 'colorless']
const COLOR_NAMES = ['white', 'blue', 'black', 'red', 'green']
const COLOR_LETTERS = ['W', 'U', 'B', 'R', 'G']
const LAND_MANA_COLORS = ['white', 'blue', 'black', 'red', 'green', 'colorless']
const BASIC_TYPES = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest']

function validManaObj(mana) {
  return Boolean(mana && typeof mana === 'object' && !Array.isArray(mana)
    && Object.keys(mana).length > 0
    && Object.entries(mana).every(([key, amount]) =>
      MANA_KEYS.includes(key) && Number.isSafeInteger(amount) && amount >= 0 && amount <= 20))
}

function checkActivationCostIncrease(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'expected object'
  const allowed = ['scope', 'duringYourTurn', 'generic', 'targetsFilter', 'sourceFilter', 'additionalParts', 'includesManaAbilities', 'loyaltyOnly']
  if (Object.keys(value).some((key) => !allowed.includes(key))) return 'unknown field'
  if (!['all', 'opponents', 'you'].includes(value.scope)) return 'invalid scope'
  if (value.duringYourTurn !== undefined && value.duringYourTurn !== true) return 'expected duringYourTurn: true'
  if (value.includesManaAbilities !== undefined && value.includesManaAbilities !== true) return 'expected includesManaAbilities: true'
  if (value.loyaltyOnly !== undefined && value.loyaltyOnly !== true) return 'expected loyaltyOnly: true'
  if (value.generic !== undefined && (!Number.isSafeInteger(value.generic) || value.generic < 1 || value.generic > 20)) {
    return 'invalid generic'
  }
  if (value.targetsFilter !== undefined) {
    const err = OBJECT_FILTER.check(value.targetsFilter, 'targetsFilter')
    if (err) return err
  }
  if (value.sourceFilter !== undefined) {
    const err = OBJECT_FILTER.check(value.sourceFilter, 'sourceFilter')
    if (err) return err
  }
  if (value.additionalParts !== undefined) {
    if (!Array.isArray(value.additionalParts) || value.additionalParts.length < 1 || value.additionalParts.length > 4) {
      return 'expected 1-4 additionalParts'
    }
    for (const [index, part] of value.additionalParts.entries()) {
      const err = costPartError(part, `additionalParts[${index}]`)
      if (err) return err
    }
  }
  if (value.generic === undefined && value.additionalParts === undefined) return 'expected generic or additionalParts'
  return null
}

function checkPayLifeForColor(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'expected object'
  if (Object.keys(value).some((key) => key !== 'color' && key !== 'life')) return 'unknown field'
  if (!COLOR_NAMES.includes(value.color)) return 'invalid color'
  if (!Number.isSafeInteger(value.life) || value.life < 1 || value.life > 20) return 'invalid life'
  return null
}

function checkGrantEquip(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'expected object'
  const allowed = ['filter', 'mana', 'subtype', 'condition']
  if (Object.keys(value).some((key) => !allowed.includes(key))) return 'unknown field'
  if (!validManaObj(value.mana)) return 'invalid mana'
  if (value.filter !== undefined) {
    const err = OBJECT_FILTER.check(value.filter, 'filter')
    if (err) return err
  }
  if (value.subtype !== undefined && (typeof value.subtype !== 'string' || !/^[A-Z][A-Za-z'-]{1,30}$/.test(value.subtype))) {
    return 'invalid subtype'
  }
  if (value.condition !== undefined) {
    const err = CONDITION.check(value.condition, 'condition')
    if (err) return err
  }
  return null
}

function checkGrantCrew(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'expected object'
  const allowed = ['filter', 'amount', 'condition']
  if (Object.keys(value).some((key) => !allowed.includes(key))) return 'unknown field'
  if (!Number.isSafeInteger(value.amount) || value.amount < 1 || value.amount > 20) return 'invalid amount'
  if (value.filter !== undefined) {
    const err = OBJECT_FILTER.check(value.filter, 'filter')
    if (err) return err
  }
  if (value.condition !== undefined) {
    const err = CONDITION.check(value.condition, 'condition')
    if (err) return err
  }
  return null
}

function checkEquipTimingOrFree(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'expected object'
  if (Object.keys(value).some((key) => key !== 'duringYourTurn' && key !== 'condition')) return 'unknown field'
  if (value.duringYourTurn !== undefined && value.duringYourTurn !== true) return 'expected duringYourTurn: true'
  if (value.condition !== undefined) {
    const err = CONDITION.check(value.condition, 'condition')
    if (err) return err
  }
  return null
}

function landManaRuleError(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'expected an object'
  if (Object.keys(value).some((key) => !['color', 'lands', 'subtypeColors', 'oneMana'].includes(key))) return 'unknown landMana field'
  if (!['any', 'yours'].includes(value.lands)) return "lands: expected 'any' or 'yours'"
  if (value.oneMana !== undefined && value.oneMana !== true) return 'oneMana: expected true'
  if (value.subtypeColors !== undefined) {
    return value.color !== undefined || !value.subtypeColors || typeof value.subtypeColors !== 'object' || Array.isArray(value.subtypeColors)
      || Object.entries(value.subtypeColors).some(([type, color]) => !BASIC_TYPES.includes(type) || !LAND_MANA_COLORS.includes(color))
      ? 'subtypeColors: expected { <basic land type>: mana type } and no color' : null
  }
  return LAND_MANA_COLORS.includes(value.color) ? null : 'color: expected a mana type'
}

const MANA_LAYER_RULES = {
  landMana: (value) => landManaRuleError(value),
  keepUnspentMana: (value) => (value === 'allPlayers' ? null : "expected 'allPlayers'"),
  cascadeFirstTreasureSpell: (value) => (value === true ? null : 'expected true'),
  infectDamageAtZeroLife: (value) => (value === true ? null : 'expected true'),
  spendAnyTypeFor: (value) => (value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length > 0 ? null : 'expected an object filter'),
  basicLandManaMultiplier: (value) => (Number.isSafeInteger(value) && value >= 2 && value <= 10 ? null : 'expected integer 2-10'),
}

function manaAndLayerRuleError(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'expected an object'
  const keys = Object.keys(value)
  if (keys.length !== 1 || !Object.hasOwn(MANA_LAYER_RULES, keys[0])) return `expected one of ${Object.keys(MANA_LAYER_RULES).join(', ')}`
  return MANA_LAYER_RULES[keys[0]](value[keys[0]])
}

const boolTrue = (value) => (value === true ? null : 'expected true')
const isPlainObj = (value) => Boolean(value && typeof value === 'object' && !Array.isArray(value))

const validRepeatableCosts = (value) => {
  if (!Array.isArray(value) || value.length === 0 || value.length > 4) return 'expected 1-4 repeatable cost specs'
  for (const item of value) {
    if (!isPlainObj(item) || typeof item.key !== 'string' || !item.key || item.key.length > 24 || !isPlainObj(item.manaCost)) {
      return 'invalid repeatable cost entry'
    }
  }
  return null
}

const validHybridAltCost = (value) => {
  if (!isPlainObj(value) || !Array.isArray(value.hybrid) || value.hybrid.length === 0 || value.hybrid.length > 5) {
    return 'expected { hybrid: [...], condition?: ... }'
  }
  return null
}

export default {
  spell: {
    noManaCost: boolTrue,
    tiered: boolTrue,
    additionalRepeatableCosts: validRepeatableCosts,
    targetCountFromRepeatableCosts: boolTrue,
    revealHandFreeCondition: (value) => (isPlainObj(value) ? null : 'expected condition object'),
    giftWidensStackTarget: boolTrue,
    cleaveRemovesStackTargetCondition: boolTrue,
    kickerWidensStackTarget: boolTrue,
    requireNotCastFromOwnersHand: boolTrue,
    notOfThisWorldReduction: boolTrue,
    additionalChooseNumberCost: (value) => (isPlainObj(value) && Number.isSafeInteger(value.min) && Number.isSafeInteger(value.max) && value.min >= 0 && value.max >= value.min && value.max <= 99 ? null : 'expected { min, max }'),
    reapBlackPermanentTargets: boolTrue,
  },
  permanentSpell: {
    cantSpendMana: boolTrue,
    offeringSubtype: (value) => (typeof value === 'string' && /^[A-Z][A-Za-z'-]{1,30}$/.test(value) ? null : 'expected a creature subtype'),
    additionalCostChoices: (choices) => {
      if (!Array.isArray(choices) || choices.length < 2 || choices.length > 4) return 'expected 2-4 choices'
      for (const choice of choices) {
        if (!Array.isArray(choice) || choice.length < 1 || choice.length > 3) return 'expected 1-3 parts'
        for (const part of choice) {
          const error = costPartError(part)
          if (error) return error
        }
      }
      return null
    },
    auraCastTargetFilter: (value) => (isPlainObj(value) ? null : 'expected filter object'),
    flashIfTeamwork: boolTrue,
    spendOnlyCreatureMana: boolTrue,
    noManaCost: boolTrue,
    conditionalHybridAltCost: validHybridAltCost,
    escapeLinkedExile: boolTrue,
    entryProgramOnUncast: boolTrue,
    chooseTwoBasicLandTypesOnEntry: boolTrue,
    protectionFromSpellsAndCastThisTurnPermanents: boolTrue,
    additionalChooseCreatureTypeCost: boolTrue,
    entersCountersFromWebSlingingMv: boolTrue,
  },
  static: {
    activationCostReduction: (value) => (value && typeof value === 'object' && !Array.isArray(value)
      && Object.keys(value).every((key) => ['abilityType', 'subtype', 'controllerOnly', 'generic', 'genericCount', 'minimumTotalMana', 'targetsSource', 'targetsFilter', 'duringYourTurn', 'firstThisTurn', 'condition', 'sourceFilter', 'notManaAbilities'].includes(key))
      && (value.abilityType !== undefined || value.subtype !== undefined || value.targetsFilter !== undefined || value.targetsSource === true
        || value.sourceFilter !== undefined)
      && (value.sourceFilter === undefined || OBJECT_FILTER.check(value.sourceFilter, 'sourceFilter') === null)
      && (value.abilityType === undefined || ['any', 'artifact', 'creature', 'land'].includes(value.abilityType))
      && (value.subtype === undefined || typeof value.subtype === 'string' && /^[A-Z][A-Za-z'-]{1,30}$/.test(value.subtype))
      && (value.controllerOnly === undefined || value.controllerOnly === true)
      && (value.targetsSource === undefined || value.targetsSource === true)
      && (value.notManaAbilities === undefined || value.notManaAbilities === true)
      && (value.duringYourTurn === undefined || value.duringYourTurn === true)
      && (value.firstThisTurn === undefined || value.firstThisTurn === true)
      && (value.targetsFilter === undefined || OBJECT_FILTER.check(value.targetsFilter, 'targetsFilter') === null)
      && (value.condition === undefined || CONDITION.check(value.condition, 'condition') === null)
      && (value.genericCount !== undefined
        ? value.generic === undefined && QUANTITY.check(value.genericCount, 'genericCount') === null
        : Number.isSafeInteger(value.generic) && value.generic >= 1 && value.generic <= 20)
      && (value.minimumTotalMana === undefined || Number.isSafeInteger(value.minimumTotalMana)
        && value.minimumTotalMana >= 0 && value.minimumTotalMana <= 20)
      ? null : 'invalid activationCostReduction'),
    activationCostIncrease: checkActivationCostIncrease,
    payLifeForColor: checkPayLifeForColor,
    spellLifeCost: (value) => (value && typeof value === 'object' && !Array.isArray(value) && COLOR_LETTERS.includes(value.color)
      && Number.isSafeInteger(value.life) && value.life >= 1 && value.life <= 20 && Object.keys(value).every((key) => ['color', 'life'].includes(key))
      ? null : 'expected { color: W|U|B|R|G, life: 1-20 }'),
    cantCrew: boolTrue,
    cantBeEquipped: boolTrue,
    grantEquip: checkGrantEquip,
    grantCrew: checkGrantCrew,
    grantSaddle: checkGrantCrew,
    equipAsInstant: checkEquipTimingOrFree,
    firstEquipFree: checkEquipTimingOrFree,
    manaAndLayerRule: manaAndLayerRuleError,
    // Planeswalker & loyalty activation statics (P6.2A, P6.2B).
    selfInstantSpeedLoyalty: (value) => (value === true || value === 'enteredThisTurn'
      ? null : "expected true or 'enteredThisTurn'"),
    selfLoyaltyActivationsPerTurn: (value) => (Number.isSafeInteger(value) && value >= 2 && value <= 10
      ? null : 'expected integer 2-10'),
    opponentOwnEffectsCantSearch: boolTrue,
    opponentsCantCauseDiscardOrSacrifice: boolTrue,
    shareLoyaltyAbilitiesWithOwnPlaneswalkers: boolTrue,
    inheritAllOtherPlaneswalkerLoyaltyAbilities: boolTrue,
    loyaltyActivationsPerTurn: (value) => (Number.isSafeInteger(value) && value >= 2 && value <= 10
      ? null : 'expected integer 2-10'),
    planeswalkersSurviveZeroLoyalty: boolTrue,
    basePowerToughnessLoyalty: boolTrue,
    // Cost, mana, and payment statics (P6.4B, P6.5B, P6.5F).
    prohibitsLifeOrCreatureSacrificeCost: boolTrue,
    firstForetellFree: boolTrue,
    anyColorManaForUnowned: boolTrue,
    activateOtherCreatureAbilitiesWithHaste: boolTrue,
    instantSorceryCostsOneLessPerTargetedCreature: boolTrue,
    attackTaxPerCounterOnAttacker: boolTrue,
    reduceUnusedColoredToGeneric: boolTrue,
    combatCostTapUntappedCreature: boolTrue,
    droughtBlackSymbolSwampTax: boolTrue,
    laviniaNoncreatureMvRestriction: boolTrue,
    manaMazeRestriction: boolTrue,
    chromaWhitePowerToughness: boolTrue,
    plusOnePerPlusOneCounter: boolTrue,
    snowblindModifier: boolTrue,
    creaturesAndCreatureCardsAreArtifacts: boolTrue,
    guileCounterExileAndPlay: boolTrue,
    hasActivatedAbilitiesOfControlledLegendaryCreatures: boolTrue,
    callToArmsStatic: boolTrue,
    doranToughnessOverPowerReduction: boolTrue,
    replaceFishTokenWithShark: boolTrue,
    replaceSharkTokenWithOctopus: boolTrue,
    tapPermanentManaDouble: boolTrue,
    unspentManaCausesLifeLoss: boolTrue,
    weftwalkingFirstSpellFree: boolTrue,
    callapheOpponentTargetingTax: boolTrue,
  },
  triggers: [
    'youCastSpellUsingTeamwork',
    'playerBends',
    'batchEnterNoneCastOrNoManaSpent',
    'exiledFromYourHandOrByYourControl',
    'youCastInstantOrSorceryCardNotCopy',
    'anyPlayerCastsInstantOrSorceryCardNotCopy',
    'youCastCreatureWithThreeCreatureMana',
    'youCastCreatureWithMatchingSnowMana',
    'anotherPhoenixYouControlDies',
    'youRollDieAtLeast',
    'opponentCastsSpellNoManaSpent',
    'youActivateArtifactOrCreatureNonManaSacrificing',
    'opponentGreatestPowerCreatureDies',
    'anyPlayerPlaysLandOrCastsSpellMatchingLinkedExileType',
    'youPlayLandOrCastSpellMatchingLinkedExileType',
    'creatureYouControlWithCounterDies',
    'selfOrAnotherLegendaryCreatureYouControlDies',
    'selfOrAnotherArtifactYouControlPutIntoGraveyardFromBattlefield',
    'creatureYouControlAttacksOrBlocks',
  ],
}
