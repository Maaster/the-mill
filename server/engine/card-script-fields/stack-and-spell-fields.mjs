// Spell casting check, flash-if-targets, copy/counter prohibitions, kickerX,
// and non-mana echo program fields.
import { OBJECT_FILTER } from '../filters.mjs'
import { validateProgram } from '../interpreter.mjs'
import { CONDITION } from '../quantities.mjs'

const echoProgram = (value) => {
  if (!Array.isArray(value) || value.length === 0 || value.length > 12) return 'expected a program of 1-12 steps'
  const problem = validateProgram(value)
  return problem ? `invalid echo program: ${String(problem).slice(0, 200)}` : null
}

const boolTrue = (value) => (value === true ? null : 'expected true')
const smallPosInt = (value) => (Number.isSafeInteger(value) && value >= 1 && value <= 20
  ? null : 'expected integer between 1 and 20')
const costPartList = (v) => (Array.isArray(v) && v.length >= 1 && v.length <= 4
  && v.every((p) => p && typeof p === 'object' && !Array.isArray(p))
  ? null : 'expected 1-4 cost parts')

export default {
  spell: {
    castCheck(value, path) {
      return OBJECT_FILTER.check(value, path)
    },
    cantBeCounteredCondition(value, path) {
      return CONDITION.check(value, path)
    },
    cantBeCopied: boolTrue,
    flashIfTargets(value, path) {
      return OBJECT_FILTER.check(value, path)
    },
    perExtraTargetManaCost: (value) => (value && typeof value === 'object' && !Array.isArray(value)
      && Number.isSafeInteger(value.generic) && value.generic >= 1 && value.generic <= 10
      ? null : 'expected { generic: 1..10 }'),
    collectEvidenceFromTargets: boolTrue,
    replicateCostParts: costPartList,
    escalateCostParts: costPartList,
    castTimeCreatureType: boolTrue,
    chooseObjectAsAdditionalCost: (v) => (v && typeof v === 'object' && !Array.isArray(v) ? null : 'expected cost choice spec'),
    definedX: (v) => (v === 'opponentGraveyardArtifactOrCreature' ? null : 'expected opponentGraveyardArtifactOrCreature'),
    modeCountEqualsX: boolTrue,
    pawprintBudget: (v) => (Number.isSafeInteger(v) && v >= 1 && v <= 10 ? null : 'expected 1-10'),
    xMaxSnowLands: boolTrue,
    castOnlyCombatBeforeBlockers: boolTrue,
    xSpendOnlyBlackOrRed: boolTrue,
    castOnlyDuringCombat: boolTrue,
    castOnlyDuringYourDeclareAttackers: boolTrue,
    mindbreakTrapZeroCost: boolTrue,
  },
  permanentSpell: {
    castCheck(value, path) {
      return OBJECT_FILTER.check(value, path)
    },
    flashIfTargets(value, path) {
      return OBJECT_FILTER.check(value, path)
    },
    kickerX: (value) => (value === true || value && typeof value === 'object' && Object.keys(value).length === 1 && Number.isSafeInteger(value.xMin)
      && value.xMin >= 1 && value.xMin <= 20 ? null : 'expected true or { xMin: 1-20 }'),
    echoProgram,
    exileIfNotCastOrNoManaSpent: boolTrue,
    entersUnderOpponentControl: boolTrue,
    commanderTaxPaidWithLife: boolTrue,
    compleated: boolTrue,
    enchantGraveyardCard: (value) => (value && typeof value === 'object' && !Array.isArray(value)
      ? null : 'expected filter object'),
    spendOnlyBasicLandMana: boolTrue,
    castWhileSearching: boolTrue,
    bestowCostParts: costPartList,
    castBestowFromGraveyard: boolTrue,
    bestowX: boolTrue,
    blitzCostParts: costPartList,
    castBlitzFromGraveyard: boolTrue,
    squadCostParts: costPartList,
    unearthEnergyCost: (v) => (Number.isSafeInteger(v) && v >= 1 && v <= 99 ? null : 'expected 1-99'),
    asEntersCoinFlip: boolTrue,
    asEntersRollD6TwiceForPT: boolTrue,
    reduceGenericByEnergyPaidOrLostThisTurn: boolTrue,
    kickerXDistinctColoredMana: boolTrue,
    entryFlyingAndCountersFromDiscardedKickerMv: boolTrue,
    firestormPhoenixDiesReplacement: boolTrue,
  },
  static: {
    // Zones, targeting, exile, library, search, stack, and coin/die statics (P6.3E/F, P6.4E, P6.5E).
    untapRemovePlusOneToUntap: boolTrue,
    untapRemoveAllWindCounters: boolTrue,
    creaturesEnterAsCopyOfSource: boolTrue,
    nontokenCreaturesEnterAsCopyOfEnchanted: boolTrue,
    historicEntersAsDinosaur: boolTrue,
    cantAttackOwnerOrOwnersPlaneswalkers: boolTrue,
    cantBeBlockedUnlessAttackingOwner: boolTrue,
    controlOpponentSearch: boolTrue,
    cantSearchLibrariesWithPaidExemption: boolTrue,
    copiesTopGraveyardCreatureText: boolTrue,
    opponentNontokenCreatureDiesExileWithIceCounter: boolTrue,
    opponentCardGraveyardExileLinked: boolTrue,
    exilePlayIceCounterSnowMana: boolTrue,
    exilePlayLinkedPayLifeYourTurn: boolTrue,
    firstCoinFlipWinsHeads: boolTrue,
    dieRollModifyPay1LifeOncePerTurn: boolTrue,
    dieRerollPay1OncePerTurn: boolTrue,
    dieRollExchangeD6WithPT: boolTrue,
    dieRollModifyRemovePlusOneCounter: boolTrue,
    basicLandsProduceAnyColor: boolTrue,
    samuraiGenericManaValueAltCost: boolTrue,
    creatureSpellsAdditionalXManaForCounters: boolTrue,
    dashCostsTwoLess: boolTrue,
    artifactTokenActivatedCostsOneLess: boolTrue,
    landsOutsideBattlefieldAreDeserts: boolTrue,
    landEquilibriumReplacement: boolTrue,
    dreamHallsAltCost: boolTrue,
    annihilatorEqualToPlusOneCounters: boolTrue,
    sasayaSameNameLandMana: boolTrue,
    opponentSearchTopCardsLimit: smallPosInt,
    opponentMillDouble: boolTrue,
    permanentsCantPhaseIn: boolTrue,
    graveyardNameAliasForSpell: (value) => (value && typeof value === 'object' && !Array.isArray(value)
      && typeof value.forSpellName === 'string' && typeof value.asName === 'string'
      ? null : 'expected { forSpellName, asName }'),
    flyingCreaturesCostOpponentsTwoMoreToTarget: boolTrue,
    commanderCostsLessPerCastFromCommandZone: boolTrue,
    firstTargetingActivationCostsLess: boolTrue,
    shareTheSpoilsExilePlay: boolTrue,
    playSurveilledFromGraveyardForLife: boolTrue,
    hasActivatedAbilitiesOfLinkedExiledCards: boolTrue,
    optionalSkipDrawStepGainTwoLife: boolTrue,
    cyclingDrawReplacementExileCast: boolTrue,
    livingMetal: boolTrue,
    firestormPhoenixDiesReplacement: boolTrue,
    snowfallIslandManaBonus: boolTrue,
    hasActivatedAbilitiesOfExiledCreatures: boolTrue,
    hasActivatedAbilitiesOfYourGraveyardElves: boolTrue,
    hasActivatedAbilitiesOfYourGraveyardArtifacts: boolTrue,
    creaturesYouControlHaveExiledLandAbilities: boolTrue,
    spendBlueAsAnyColorForOwnAbilities: boolTrue,
    biggerOnTheInsideGrant: boolTrue,
    duplicantImprintStatic: boolTrue,
    livingLoreCda: boolTrue,
    suturedGhoulCda: boolTrue,
    coalitionFlagSubtypeAndRule: boolTrue,
    assignsCombatDamageAsPositivePower: boolTrue,
    instantAndSorcerySpellsHaveLifelink: boolTrue,
    camelDesertDamagePrevention: boolTrue,
    cantActivateGraveyardAbilities: boolTrue,
    cantPlayLandsOrCastFromHand: boolTrue,
    playForestsFromGraveyard: boolTrue,
    secondSpellEachTurnCostsOneLess: boolTrue,
  },
  triggers: [
    'creatureYouControlDiesOrCommandZone',
    'yourCreatureOrCreatureSpellBecomesTargetByOpponent',
    'anyPlayerCastsInstantOrSorceryTargetingOnlySelf',
    'youWinClash',
    'youClash',
    'etbTriggeredAbilityQueued',
    'youActivateEternalizeOrEmbalm',
    'selfAttacksUnblocked',
    'opponentPermanentPutIntoGraveyard',
    'nontokenCreatureYouControlEntersUniqueName',
    'youCastCreatureSpellNoSharedType',
    'youCastInstantOrSorceryTargetingYourCreature',
    'seventhPlanCounterPutOnSelf',
    'yourCommanderPutIntoCommandZone',
    'youForage',
    'anyOpponentAttacked',
    'youCastFirstInstantOrSorceryEachTurn',
    'yourCreatureTargetedByActivatedAbilityOncePerTurn',
    'youCastSpellIncrement',
    'anyOpponentLosesGame',
    'youPlayCardFromExile',
    'desertSacrificedOrPutIntoGraveyardFromHandOrLibrary',
    'yourCreatureWithPreyOrSelfLeaves',
    'youCastSpellTargetingYourCreaturesOrVehicles',
    'anyCreatureTokensYouControlCombatDamagePlayer',
    'nontokenCreaturePutIntoYourGraveyardWithPriorThreshold',
    'youCastFromGraveyardOrActivateGraveyardAbility',
    'cardsExiledFromYourGraveyard',
    'selfExiledWhileActivatingCraft',
    'youDiscardOneOrMoreCards',
    'youCastFirstInstantSorceryOrOtherOtter',
    'youAttackAPlayer',
    'anyPlayerCastsFirstSpellEachTurn',
    'selfTrains',
    'youPlayLandOrCastSpellFromExile',
    'anotherCreaturePutIntoYourGraveyardFromBattlefield',
    'enchantedCreatureControllerUpkeep',
    'anySpellTargetsSelf',
    'selfDealsCombatDamage',
    'yourBirdsCombatDamagePlayer',
  ],
}
