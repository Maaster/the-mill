// Combat static ability field extensions: attack/block restrictions,
// defending-player conditions, exert, and block prohibitions.
import { OBJECT_FILTER } from '../filters.mjs'
import { CONDITION } from '../quantities.mjs'

const SIMPLE_KINDS = new Set([
  'cantAttackPlayerAlreadyAttackedThisTurn',
  'cantBeBlockedUnlessAllBlock',
  'cantBlockPowerAtLeastOwnToughness',
  'mustAttackAttachedController',
  'attacksAsThoughHasteAgainstOpponents',
  'attacksAsThoughHaste',
  'canAttackWithDefenderIfAttackedYouLastTurn',
  'attackRequiresDefenderActionLastTurn',
  'attackOnlyNearestInChosenDirection',
])

const CAP_KINDS = new Set([
  'maxAttackersGlobal',
  'maxBlockersGlobal',
  'maxAttackersOnController',
  'maxAttackersOnPermanent',
])

function checkCombatRestriction(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'expected object'
  const { kind, ...rest } = value
  if (SIMPLE_KINDS.has(kind)) {
    return Object.keys(rest).length === 0 ? null : `unexpected fields for ${kind}`
  }
  if (CAP_KINDS.has(kind)) {
    return Object.keys(rest).length === 1 && Number.isSafeInteger(rest.max) && rest.max >= 1 && rest.max <= 10
      ? null : `invalid ${kind}`
  }
  if (kind === 'blockTaxGlobal') {
    return Object.keys(rest).length === 1 && Number.isSafeInteger(rest.generic) && rest.generic >= 1 && rest.generic <= 20
      ? null : 'invalid blockTaxGlobal'
  }
  if (kind === 'allAbleMustBlockFilter' || kind === 'attackRequiresCoAttacker') {
    if (Object.keys(rest).length !== 1 || !rest.filter) return `expected filter for ${kind}`
    return OBJECT_FILTER.check(rest.filter, `${kind}.filter`)
  }
  if (kind === 'attackRequiresOtherAttackers' || kind === 'blockRequiresOtherBlockers') {
    return Object.keys(rest).length === 1 && Number.isSafeInteger(rest.min) && rest.min >= 1 && rest.min <= 10 ? null : `invalid ${kind}`
  }
  if (kind === 'ifOneAttacksAllAttack') {
    return Object.keys(rest).length === 1 && (rest.scope === 'opponents' || rest.scope === 'self')
      ? null : 'invalid ifOneAttacksAllAttack'
  }
  if (kind === 'mustAttackOpponentWithMostLife') {
    return Object.keys(rest).every((k) => k === 'unlessYouControlName')
      && (rest.unlessYouControlName === undefined || (typeof rest.unlessYouControlName === 'string' && rest.unlessYouControlName.length <= 80))
      ? null : 'invalid mustAttackOpponentWithMostLife'
  }
  if (kind === 'eachOpponentMustAttackWithAtLeastOne') {
    return Object.keys(rest).every((k) => k === 'target')
      && (rest.target === undefined || rest.target === 'controllerOrPlaneswalker' || rest.target === 'any')
      ? null : 'invalid eachOpponentMustAttackWithAtLeastOne'
  }
  return `unknown combatRestriction kind: ${kind}`
}

const boolTrue = (value) => (value === true ? null : 'expected true')

const COMBAT_STATIC_RULE_KINDS = new Set([
  'nonblueBlockLifeTax',
  'payLifeExileLibraryInstead',
  'enduringAngelLifeReplacement',
  'flagbearer',
  'doubleCombatDamagePlayerTriggers',
  'lethalDamageSingleSource',
  'defenderAssignsCombatDamage',
  'attackingPlayerDeclaresBlocks',
  'cunningGiant',
  'butcherOrgg',
  'defensiveFormation',
  'unblockedAssignToDefendingCreature',
  'combatDamageDividedAmongPlayerAndCreatures',
  'grantedRiot',
  'abilitiesCantBeCountered',
])

function checkCombatStaticRule(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'expected object'
  const { kind, ...rest } = value
  if (!COMBAT_STATIC_RULE_KINDS.has(kind)) return `unknown combatStaticRule kind: ${kind}`
  if (kind === 'nonblueBlockLifeTax') {
    return Object.keys(rest).every((k) => k === 'amount')
      && (rest.amount === undefined || (Number.isSafeInteger(rest.amount) && rest.amount >= 1 && rest.amount <= 20))
      ? null : 'invalid nonblueBlockLifeTax'
  }
  if (kind === 'grantedRiot') {
    if (Object.keys(rest).some((k) => k !== 'filter')) return 'unexpected fields for grantedRiot'
    return rest.filter === undefined ? null : OBJECT_FILTER.check(rest.filter, 'grantedRiot.filter')
  }
  return Object.keys(rest).length === 0 ? null : `unexpected fields for ${kind}`
}

export default {
  spell: {
    opponentChoosesMode: boolTrue,
  },
  permanentSpell: {
    devour: (value) => (Number.isSafeInteger(value) && value >= 1 && value <= 20 ? null : 'expected integer 1-20'),
    devourFilter: (value) => OBJECT_FILTER.check(value, 'devourFilter'),
    devourX: boolTrue,
    riot: boolTrue,
    chooseColorFromList: (v) => (Array.isArray(v) && v.length >= 2 && v.length <= 5
      && v.every((c) => typeof c === 'string' && c.length >= 1 && c.length <= 12)
      ? null : 'expected 2-5 color names'),
    chooseCraftSharedCardType: boolTrue,
    transformAttachToPlayer: boolTrue,
  },
  static: {
    combatRestriction: checkCombatRestriction,
    cantAttackUnlessDefender: (value) => CONDITION.check(value, 'cantAttackUnlessDefender'),
    cantBeBlockedIfDefender: (value) => CONDITION.check(value, 'cantBeBlockedIfDefender'),
    cantBlockUnless: (value) => CONDITION.check(value, 'cantBlockUnless'),
    cantBlockController: boolTrue,
    mayExertAsAttacks: (value) => (value === true || value === 'ifNotExertedThisTurn' ? null
      : 'expected true or ifNotExertedThisTurn'),
    combatStaticRule: checkCombatStaticRule,
    // Combat, blocking, aura/equipment, protection, and damage statics (P6.4D, P6.5F).
    extraVoteStatic: boolTrue,
    extraVillainousChoiceForOpponents: boolTrue,
    eminenceCostReduction: (v) => (v && typeof v === 'object' && !Array.isArray(v)
      && Number.isSafeInteger(v.generic) && v.generic >= 1 && v.generic <= 10
      && (v.subtype === undefined || (typeof v.subtype === 'string' && v.subtype.length >= 1 && v.subtype.length <= 40))
      ? null : 'expected { generic, subtype? }'),
    everyCreatureTypeCda: boolTrue,
    craftedTotalPowerCda: boolTrue,
    craftedKeywordSharing: boolTrue,
    graveyardKeywordSharing: boolTrue,
    landsAndGraveyardLandsHexproofFromOpponents: boolTrue,
    opponentsCantPlayLandsFromGraveyard: boolTrue,
    ignoreOpponentCreaturesHexproofAndWard: boolTrue,
    playerProtectionFromChosenName: boolTrue,
    sagasHaveReadAhead: boolTrue,
    stationsUsingToughnessIfGreater: boolTrue,
    cantBecomeSuspected: boolTrue,
    cantBeBlockedByIfDefendingControls: (v) => (v && typeof v === 'object' && !Array.isArray(v)
      && v.blockerFilter && typeof v.blockerFilter === 'object'
      && v.defenderControls && typeof v.defenderControls === 'object'
      ? null : 'expected { blockerFilter, defenderControls }'),
    firstCreatureSpellEachTurnFlash: boolTrue,
    rogueNinjutsuCost: (v) => (v && typeof v === 'object' && !Array.isArray(v) ? null : 'expected manaCost'),
    angelicArbiterRule: boolTrue,
    allDamageWither: boolTrue,
    redInstantSorceryLifelink: boolTrue,
    ghostlyFlameColorlessDamage: boolTrue,
    islandSanctuaryReplacement: boolTrue,
    okkAttackBlockRule: boolTrue,
    combatDamageByYourCreaturesCantBePrevented: boolTrue,
    rainOfGoreStatic: boolTrue,
    viashinoBeyRule: boolTrue,
    preventDamageFromBlockedCreatures: boolTrue,
    cantBeTargetedByWallOnly: boolTrue,
    lethalDamageUsesPower: boolTrue,
    bitterFeudStatic: boolTrue,
    attackCostReturnEnchantment: boolTrue,
  },
  triggers: [
    'youPayLife',
    'sagaFinalChapterResolves',
    'creatureChampionedWithSelf',
    'creatureBlocksWithAllWalls',
    'creatureAttacksUnblockedThisCombat',
    'selfAttacksOrBlocks',
    'oneOrMoreDragonsYouControlAttack',
    'oneOrMoreSphinxesYouControlAttack',
    'oneOrMoreBirdsYouControlAttack',
    'selfAndAnotherAttackDifferentPlayers',
    'opponentAttacksAnotherOpponent',
    'playerAttacksOpponentWithMoreLife',
    'selfCombatDamagesPlayerWhoAttackedYouLastTurn',
    'creaturesAttackOpponentOrTheirPlaneswalker',
    'anotherCreatureDiesAttackingOrBlockingAlone',
    'creatureYouControlAttacksPlayerAlone',
    'creatureAttackingOpponentBecomesBlockedByTwoOrMore',
    'opponentCastsSingleTargetSpell',
    'enchantedCreatureDies',
    'nontokenCreatureYouControlEntersDuringCombat',
    'chosenColorCreatureDealsDamageToYouOrWhiteCreature',
    'oneOrMoreDragonsAttackOpponent',
    'forcedAttackerDealsCombatDamageToOpponent',
    'selfBlocksCreature',
    'playerAttacksYouWhileAnotherOpponentUnattacked',
    'youCastSpellMv5OrGreater',
    'creaturesYouControlDealCombatDamageToPlayerBatch',
    'selfOrAnotherNonlandPermanentYouControlDies',
    'youCastSpellTargetingCreatureYouControl',
    'whiteInstantOrSorceryCausesLifeGain',
    'otherSourceYouControlDealsExactOneDamage',
    'firstNoncreatureSpellOfTurnCast',
    'selfEchoPaid',
    'selfBecomesUntappedDuringUntapStep',
    'oneOrMoreCreaturesBlock',
  ],
}
