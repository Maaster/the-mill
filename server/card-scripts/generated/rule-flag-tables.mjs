// Domain-grouped rule-flag and rule-kind tables used by `compile.mjs` and
// `merge.mjs` when building and combining base, compiled, and authored card surfaces.

// Boolean static rule flags copied from face static abilities onto the compiled rule definition,
// grouped by Comprehensive Rules domain.
const LEGEND_COUNTER_AND_LAYER_RULE_FLAGS = [
  'stunCountersCantBeRemovedFromOpponentsPermanents',
  'damageNotRemovedInCleanup',
  'legendRuleExemptPair',
  'brothersYamazakiLegendException',
  'ignoresLegendRuleForController',
  'ignoresLegendRuleForControllerTokens',
  'ignoresLegendRuleForControllerCreatures',
  'ignoresLegendRuleForControllerCreatureTokens',
  'ignoresLegendRuleForControllerSlivers',
  'ignoresLegendRuleForControllerSpiders',
  'notLegendaryIfToken',
  'proliferateTwice',
  'exploreTwice',
  'scryBeforeExplore',
  'countersRemainAcrossZones',
  'doubleCountersPutByController',
  'halveCountersPutByOpponents',
  'additionalModularPlusOneCounters',
  'entryPlusOneEqualSourcePowerAndMutant',
  'annihilatorEqualToPlusOneCounters',
  'plusOnePerPlusOneCounter',
  'paintersServantAllZonesColor',
  'chosenCreatureTypeOutsideBattlefield',
  'celestialDawnOffBattlefieldWhite',
  'landsOutsideBattlefieldAreDeserts',
  'offBattlefieldCreatureInsect11',
  'everyCreatureTypeCda',
  'craftedTotalPowerCda',
  'bellBorcaNotedPower',
  'shapeshifterPt',
  'chromaWhitePowerToughness',
  'snowblindModifier',
  'creaturesAndCreatureCardsAreArtifacts',
  'bludgeonBrawlEquipment',
  'livingMetal',
  'callToArmsStatic',
  'doranToughnessOverPowerReduction',
  'commonCauseStatic',
  'centaurOfAttentionStatic',
  'deificationPlaneswalkerStatic',
  'shimmerChosenLandTypePhasing',
  'swirlTheMistsColorWord',
  'permanentsCantPhaseIn',
  'duplicantImprintStatic',
  'livingLoreCda',
  'suturedGhoulCda',
  'coalitionFlagSubtypeAndRule',
  'diligentZookeeperStatic',
  'zinniaBasePowerOneBonus',
  'untapRemoveAllWindCounters',
  'copiesTopGraveyardCreatureText',
  'cocoonUntapLock',
  'merseineUntapLock',
]

const ABILITY_INHERITANCE_AND_GRANT_RULE_FLAGS = [
  'mairsilExileCageAbilities',
  'foodsInheritExiledCreatureActivatedAbilities',
  'inheritsOtherNamedCreaturesYouControlActivatedAbilities',
  'inheritsExiledBrainCounterActivatedAbilities',
  'schemingFenceChosenPermanent',
  'sharkeyOpponentsLandsAbilities',
  'idrisLinkedExileAbilities',
  'kohLastChosenExileAbilities',
  'skillBorrowerTopLibraryAbilities',
  'necroticOozeGraveyardAbilities',
  'locusCraftExiledActivatedAbilities',
  'graveyardCardsLoseAllAbilities',
  'landsLoseAllAbilitiesExceptMana',
  'rayamiBloodCounterKeywords',
  'craftedKeywordSharing',
  'graveyardKeywordSharing',
  'hasActivatedAbilitiesOfLinkedExiledCards',
  'inheritsOpponentCreatureActivatedAbilities',
  'conspicuousSnoopTopGoblinAbilities',
  'deathMaskDuplicantKeywords',
  'experimentKrajPlusOneCounterAbilities',
  'hasActivatedAbilitiesOfControlledLegendaryCreatures',
  'hasActivatedAbilitiesOfExiledCreatures',
  'hasActivatedAbilitiesOfYourGraveyardElves',
  'hasActivatedAbilitiesOfYourGraveyardArtifacts',
  'creaturesYouControlHaveExiledLandAbilities',
  'grantsOutlawGraveyardEncore',
  'grantsSliverGraveyardEncore',
  'grantsArtifactCreatureGraveyardEncore',
  'grantsLegendaryColoredWebSlingingGWU',
  'grantsCreatureMv4Blitz',
  'grantsSliverSpellsReplicate',
  'grantsInstantSorceryReplicate',
  'grantsSagaReplicate',
  'grantHumanExploit',
  'firstNonartifactSpellHasImprovise',
  'firstCreatureSpellEachTurnFlash',
  'firstHistoricSpellHasConvoke',
  'otherNontokenCreaturesHaveFabricate1',
  'landsInGraveyardHaveDredge2',
  'sagasHaveReadAhead',
  'stationsUsingToughnessIfGreater',
  'activateOtherCreatureAbilitiesWithHaste',
  'sourceWasCastHasteWard10',
  'grantCreatureSpellsOffspringTwo',
  'holdForRansomGrantedAbility',
  'mistformSliverGrant',
  'archeryTrainingGrantedAbility',
  'equinoxGrantedAbility',
  'biggerOnTheInsideGrant',
  'tazriGrantCreatureAbilityMana',
  'masterChefBackground',
  'scionOfHalasterBackground',
  'criminalPastBackground',
  'dungeonDelverBackground',
  'grantEquippedAbilityStickers',
  'shareOwnedAndGraveyardAbilityStickers',
  'acolyteOfBahamutBackground',
  'inspiringLeaderBackground',
]

const COST_MANA_AND_CASTING_RULE_FLAGS = [
  'celestialDawnManaSpending',
  'boastCostsLessPerDragon',
  'loyaltyAbilitiesCostAdditionalPlusOne',
  'blitzCostsLessPerCommanderCast',
  'basicLandsProduceAnyColor',
  'samuraiGenericManaValueAltCost',
  'creatureSpellsAdditionalXManaForCounters',
  'dashCostsTwoLess',
  'artifactTokenActivatedCostsOneLess',
  'dreamHallsAltCost',
  'sasayaSameNameLandMana',
  'tapPermanentManaTriple',
  'tapPermanentManaDouble',
  'echoZeroAlternative',
  'caseSpellsManaAsAnyColor',
  'demonOfFatesDesignAltCost',
  'prohibitsLifeOrCreatureSacrificeCost',
  'firstForetellFree',
  'anyColorManaForUnowned',
  'instantSorceryCostsOneLessPerTargetedCreature',
  'reduceUnusedColoredToGeneric',
  'flyingCreaturesCostOpponentsTwoMoreToTarget',
  'commanderCostsLessPerCastFromCommandZone',
  'firstTargetingActivationCostsLess',
  'snowfallIslandManaBonus',
  'droughtBlackSymbolSwampTax',
  'laviniaNoncreatureMvRestriction',
  'manaMazeRestriction',
  'sanctumPrelateLock',
  'nullChamberBlockChosenNames',
  'corneredMarketLock',
  'opponentsCantCastLinkedExiledNames',
  'spendBlueAsAnyColorForOwnAbilities',
  'cantActivateGraveyardAbilities',
  'cantPlayLandsOrCastFromHand',
  'secondSpellEachTurnCostsOneLess',
  'weftwalkingFirstSpellFree',
  'unspentManaCausesLifeLoss',
  'callapheOpponentTargetingTax',
  'cantActivateTapAbilitiesOnEnchanted',
  'flyingCreaturesCantActivateTapAbilities',
]

const REPLACEMENT_ZONE_AND_COMBAT_RULE_FLAGS = [
  'triggeredAbilitiesCantSacrificeOrExileCreatureTokens',
  'meliraPoisonReplacement',
  'psychicBattleActive',
  'eighthDoctorGraveyardPlay',
  'imodaneSingleCreatureDamageTrigger',
  'galeaLibraryTopAuraEquipment',
  'creaturesEnterAsCopyOfSource',
  'nontokenCreaturesEnterAsCopyOfEnchanted',
  'historicEntersAsDinosaur',
  'cantAttackOwnerOrOwnersPlaneswalkers',
  'controlOpponentSearch',
  'cantSearchLibrariesWithPaidExemption',
  'opponentNontokenCreatureDiesExileWithIceCounter',
  'opponentCardGraveyardExileLinked',
  'exilePlayIceCounterSnowMana',
  'exilePlayLinkedPayLifeYourTurn',
  'firstCoinFlipWinsHeads',
  'dieRollModifyPay1LifeOncePerTurn',
  'dieRerollPay1OncePerTurn',
  'dieRollExchangeD6WithPT',
  'dieRollModifyRemovePlusOneCounter',
  'landEquilibriumReplacement',
  'spaceSculptor',
  'moonlitMeditationTokenReplacement',
  'noteExiledCardManaValue',
  'fourthDoctorTopLibraryHistoric',
  'preventDamageFromSpellsTargetingSelfIfOtherCreature',
  'kidLokiPlusOneCounterHexproof',
  'survivorsOpponentsControlCantBlockOrAttackYou',
  'attackTaxPerCounterOnAttacker',
  'combatCostTapUntappedCreature',
  'extraVoteStatic',
  'extraVillainousChoiceForOpponents',
  'landsAndGraveyardLandsHexproofFromOpponents',
  'opponentsCantPlayLandsFromGraveyard',
  'ignoreOpponentCreaturesHexproofAndWard',
  'playerProtectionFromChosenName',
  'opponentMillDouble',
  'shareTheSpoilsExilePlay',
  'playSurveilledFromGraveyardForLife',
  'optionalSkipDrawStepGainTwoLife',
  'cyclingDrawReplacementExileCast',
  'firestormPhoenixDiesReplacement',
  'exileNonCastNontokenCreatures',
  'opponentsCantCauseSacrifice',
  'exquisiteArchangelGameLoss',
  'opponentLifeLossDoubleYourTurn',
  'enchantedPlayerLifeLossDouble',
  'unownedCreaturesCantBeSacrificed',
  'leaderSuperGeniusConniveDraw',
  'esixFirstTokenReplacement',
  'assembleContraptionDouble',
  'pulmonicSliverLibraryTop',
  'zurgoWarriorTokensCantBeSacrificed',
  'chromaticArmorDamagePrevention',
  'guileCounterExileAndPlay',
  'replaceFishTokenWithShark',
  'replaceSharkTokenWithOctopus',
  'graxiplonEvasion',
  'sanctumOfAllDoubler',
  'sanwellPreventDamage',
  'protectionFromOpponentsForController',
  'assignsCombatDamageAsPositivePower',
  'instantAndSorcerySpellsHaveLifelink',
  'camelDesertDamagePrevention',
  'playForestsFromGraveyard',
  'angelicArbiterRule',
  'allDamageWither',
  'redInstantSorceryLifelink',
  'ghostlyFlameColorlessDamage',
  'islandSanctuaryReplacement',
  'okkAttackBlockRule',
  'combatDamageByYourCreaturesCantBePrevented',
  'rainOfGoreStatic',
  'opponentsCantForceSacrifice',
  'viashinoBeyRule',
  'preventDamageFromBlockedCreatures',
  'cantBeTargetedByWallOnly',
  'landsCantEnterBattlefield',
  'lethalDamageUsesPower',
  'bitterFeudStatic',
  'attackCostReturnEnchantment',
  'warpFromGraveyard',
  'castFromGraveyardIfNonZombieDied',
]

export const FACE_STATIC_RULE_FLAGS = [
  ...LEGEND_COUNTER_AND_LAYER_RULE_FLAGS,
  ...ABILITY_INHERITANCE_AND_GRANT_RULE_FLAGS,
  ...COST_MANA_AND_CASTING_RULE_FLAGS,
  ...REPLACEMENT_ZONE_AND_COMBAT_RULE_FLAGS,
]

// Rule-surface array/list keys merged from compiled definitions onto the base rule surface.
export const CORE_ABILITY_RULE_KINDS = [
  'triggeredAbilities',
  'continuousEffects',
  'replacementEffects',
]

export const COST_AND_ACTIVATION_RULE_KINDS = [
  'spellCostReductions',
  'spellCostIncreases',
  // SX6: "equip abilities you activate that target this creature cost {N} less".
  'equipCostReductions',
  // A4G: activation cost reductions.
  'activationCostReductions',
  // B11: activation cost increases, life-for-color payments, granted equip/crew/saddle, instant equip, first-equip-free.
  'activationCostIncreases',
  'payLifeForColors',
  'grantEquips',
  'grantCrews',
  'grantSaddles',
  'equipAsInstants',
  'firstEquipFrees',
  // B19: the Defilers' optional life payments for permanent spells of a color.
  'spellLifeCosts',
  // B20: cycling granted to hand cards and {0} cycling costs.
  'cyclingRules',
  // Keyword-action cost and activation rules (engine/keyword-action-costs.mjs).
  'keywordActionCostRules',
]

export const PLAYER_AND_ZONE_RULE_KINDS = [
  // PS1: static abilities that affect players.
  'playerStatics',
  // A4G: graveyard-entry prohibition and zone-cast prohibitions.
  'cantEnterFromGraveyard',
  'cantCastFromZones',
  // Player and permanent static rules (engine/player-and-venture-rules.mjs).
  'playerAndPermanentRules',
  // Mana replacement and layer static rules (engine/mana-and-layer-rules.mjs).
  'manaAndLayerRules',
]

export const TRIGGER_AND_CHAPTER_RULE_KINDS = [
  // EB4: "that ability triggers an additional time".
  'additionalTriggers',
  // TF4: "<permanents> entering don't cause abilities to trigger".
  'disabledTriggers',
  // SG1: a Saga's chapter abilities.
  'sagaChapters',
  // P6.1C: CR 103.6 pregame actions.
  'pregameActions',
]

export const PLANESWALKER_AND_RESTRICTION_RULE_KINDS = [
  // P6.2B: static loyalty activation limits & zero-loyalty survival (Oath of Teferi, Sanctum Lurker).
  'loyaltyActivationsPerTurn',
  'planeswalkersSurviveZeroLoyalty',
  // P6.2A: self instant-speed/extra loyalty activations, own-effect search ban, discard/sac shield, loyalty inheritance.
  'selfInstantSpeedLoyalty',
  'selfLoyaltyActivationsPerTurn',
  'opponentOwnEffectsCantSearch',
  'opponentsCantCauseDiscardOrSacrifice',
  'shareLoyaltyAbilitiesWithOwnPlaneswalkers',
  'inheritAllOtherPlaneswalkerLoyaltyAbilities',
]

export const CASTING_AND_ENTRY_GRANT_RULE_KINDS = [
  // Casting keyword grants and cost restrictions (Averna, Shadow the Hedgehog, Yasharn, granted casting keywords).
  'avernaCascadeLand',
  'artifactManaGivesSplitSecond',
  'prohibitsLifeOrNonlandSacrificeCost',
  'castKeywordGrants',
  // TRK (CR 702.196): Scotty, Miracle Worker graveyard beam-me-up grant; TRK-P04 replicate & attacking entry grants.
  'grantsBeamMeUpFromGraveyard',
  'grantsArtifactReplicate',
  'creaturesEnterTappedAndAttackingWhileAttacking',
]

export const RULE_KINDS = [
  ...CORE_ABILITY_RULE_KINDS,
  ...COST_AND_ACTIVATION_RULE_KINDS,
  ...PLAYER_AND_ZONE_RULE_KINDS,
  ...TRIGGER_AND_CHAPTER_RULE_KINDS,
  ...PLANESWALKER_AND_RESTRICTION_RULE_KINDS,
  ...CASTING_AND_ENTRY_GRANT_RULE_KINDS,
]

// Boolean rule-modifying flags propagated from compiled face abilities onto the rule surface.
export const STATIC_BOOLEAN_RULE_FLAGS = [
  ...FACE_STATIC_RULE_FLAGS,
  'grantsCreaturesPreventDamageFromSelfOnStack',
  'circlingVulturesDiscardSpecialAction',
]

// Boolean flags an authored script may set directly on the rule surface.
export const AUTHORED_LIBRARY_AND_SEARCH_FLAGS = [
  'playHistoricFromLibraryTop',
  'prohibitsLibrarySearch',
  'landsAndLibraryLandsAreBasic',
]

export const AUTHORED_TURN_COST_AND_MANA_FLAGS = [
  'skipsUpkeepStepsForAllPlayers',
  'allowsAlternativeCostOfWubrg',
  'allowsWhiteManaAsRedForController',
  'grantsFlashToSpells',
  'prohibitsCycling',
  'morphCostsCost2More',
]

export const AUTHORED_ZONE_AND_ENTRY_FLAGS = [
  'ignoresLegendRuleForAllPlayers',
  'permanentsEnterTapped',
  'prohibitsCastingFromGraveyardsAndLibraries',
  'preventsNonlandPermanentsEnteringFromGraveyardsAndLibraries',
  'copyArtifactOnEntry',
  'restrictsOpponentSpellsAndLandPlaysByPermanentCounts',
]

export const AUTHORED_PERMANENT_AND_DAMAGE_FLAGS = [
  'creatureTapAbilitiesIgnoreSummoningSickness',
  'lookAtOpponentsFaceDownCreatures',
  'hasActivatedAbilitiesOfGraveyardLands',
  'hasActivatedAbilitiesOfBattlefieldLands',
  'preventsOneDamageFromOpponentSourcesToController',
]

// Cleanup 2C-2 (#399): declarative rule flags migrated from hardcoded server/ .name === checks.
export const AUTHORED_MIGRATED_RULE_FLAGS = [
  'emitsEndStepSourceTriggerEvent',
  'untapsArtifactsEachOtherUntapStep',
  'landsWithNonManaAbilitiesDontUntap',
  'increasesDevotionByOne',
  'transformsIntoEverflame',
  'kimoyoPrimeBlink',
  'addsOneAdditionalEnergy',
  'doublesEnergyGain',
  'costReducedByGreatestCreaturePower',
  'grantsReplicateToThreeColorSpells',
  'grantsRippleFourToSpells',
  'exilesResolvedInstantsAndSorceries',
  'mayCastFromGraveyardWithThreeTappedPiratesOrVehicles',
  'vehiclesAreChosenCreatureType',
  'prohibitsActivatedAbilitiesOfCreatures',
  'prohibitsNonManaActivatedAbilitiesOfArtifactsAndCreatures',
  'prohibitsActivatedAbilitiesOfArtifacts',
  'prohibitsNonManaActivatedAbilitiesOfChosenName',
  'powerEqualsControlledArtifactCount',
  'cantBeBlockedByPowerTwoOrLess',
  'protectionFromManaValueThreeOrLess',
  'becomesCreatureWithThreeFireCounters',
  'becomesCreatureDuringYourTurnWithArmy',
  'becomesCreatureDuringOpponentsTurns',
  'gainsFlyingWithTwelveChargeCounters',
  'gainsFlyingAndFirstStrikeWithNineChargeCounters',
  'replacesMultiManaLandTapWithColorless',
  'dragonsEnterWithAdditionalPlusOneCounter',
  'creaturesEnterWithCountersPerArtifactManaSpent',
  'tracksOpponentGraveyardCreatureEntries',
  'prohibitsPlaneswalkerLoyaltyAbilities',
  'golemTokenPowerToughnessEqualsChargeCounters',
  'copiesSpellsAnAdditionalTime',
  'exilesOpponentCreaturesInsteadOfDying',
  'returnsExiledCreatureOnLeave',
  'returnsExiledCreatureTappedWithCountersAndAurasOnLeave',
  'returnsLinkedExileOnLeave',
  'capsInstantSorceryDamageToControllerAtTwo',
  'flipsTwoCoinsAndIgnoresOne',
  'createsAdditionalMapWithArtifactTokens',
  'lichsMirrorGameLossReplacement',
  'otherCreaturesAndVehiclesEnterWithPlusOneCountersByManaValue',
  'serumPowderMulligan',
  'unspentManaBecomesColorless',
]

export const AUTHORED_RULE_FLAGS = [
  ...AUTHORED_LIBRARY_AND_SEARCH_FLAGS,
  ...AUTHORED_TURN_COST_AND_MANA_FLAGS,
  ...AUTHORED_ZONE_AND_ENTRY_FLAGS,
  ...AUTHORED_PERMANENT_AND_DAMAGE_FLAGS,
  ...AUTHORED_MIGRATED_RULE_FLAGS,
  ...STATIC_BOOLEAN_RULE_FLAGS,
]

// List keys an authored script copies verbatim onto the rule surface.
export const AUTHORED_RULE_LISTS = [
  'entryCounters',
  'continuousEffects',
  'activatedAbilities',
  'triggeredAbilities',
  'pregameActions',
]

// Keyword abilities merged from compiled faces onto `rule.keywordAbilities`.
export const IMPORTED_KEYWORD_ABILITIES = [
  'equip',
  'powerUp',
  'boast',
  'ninjutsu',
  'forecast',
]

// CR 608.2h: cards whose triggered abilities explicitly count counters removed/moved from
// the source itself and therefore should NOT upgrade `lookup: 'battlefield'` to LKI snapshot.
export const TRIGGER_SELF_COUNTER_REMOVAL_CARDS = new Set([
  'Coalition Relic', 'Ventifact Bottle', 'Delaying Shield', 'Sarulf, Realm Eater',
  'Scrounging Bandar', 'Forgotten Ancient', 'Afiya Grove', 'Magnanimous Magistrate',
  'Immard, the Stormcleaver', 'Lily Bowen, Raging Grandma',
])
