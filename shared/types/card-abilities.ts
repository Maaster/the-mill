// Shared card ability, mana, and casting cost snapshot types.

import type { ColoredMana, ManaColor } from '../mana-cost.ts'

export type { ColoredMana, ManaColor }

// The amount a spell divides among its targets, as the server sends it (server/client-divided-amounts.mjs).
export type DivideAmount = number | 'X' | { x: true; plus: number } | { oneOf: number[] }

// A casting cost part as the spell summary describes it (server/engine/cost-labels.mjs).
export type CastCostPart = {
  kind: string
  label: string
  count?: number
  // PZ5: "any number of ..." (zero or more objects).
  anyNumber?: boolean
  // EJ1: behold: a permanent you control or a card in your hand; T2: opponent/linked exile.
  zone?: 'battlefield' | 'hand' | 'graveyard' | 'battlefieldOrHand' | 'opponentExile' | 'linkedExile'
  anyGraveyard?: boolean
  includeSuspendedExile?: boolean
  random?: boolean
  amount?: number
  mana?: Record<string, number>
  filter?: Record<string, unknown>
}

export type ManaCounters = Record<ManaColor, number>

export type ManaSpellRestriction =
  | 'activated-abilities-only'
  | 'instant-or-sorcery'
  | 'second-spell'
  | 'kicked'
  | 'dragon-spell-or-ability'
  | 'dragon-or-omen'
  | 'creature'
  | 'multicolored'
  | 'artifact'
  | 'legendary'
  | 'knight-or-equipment'
  | 'assassin-or-freerunning'
  | 'devoid'
  | 'colorless-eldrazi'
  | 'time-lord-or-alien'
  | 'colorless'
  | 'phyrexian-creature'
  | 'lesson-or-shrine'
  | 'planeswalker'
  | 'land-source'
  | 'pilot-or-vehicle'
  | 'villain'
  | 'ninja-or-turtle'
  | `creature-spell-type:${string}`
  | `creature-spell-type-uncounterable:${string}`
  | `creature-type:${string}`
  | `chosen-type:${string}`
  | `monocolored-chosen-color:${string}`

export type LandManaAbilityOption = {
  colors: ManaColor[]
  amount?: number
  remaining?: number
  seatIndex?: number
  orderedSeatIds?: number[]
  selectedCardIds?: string[]
  counterType?: string
  timeTravelEntries?: { cardId: string; zone: 'battlefield' | 'exile' }[]
  activationCondition?: {
    type: 'chargeCountersAtLeast'
    minimum: number
  }
  manaCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  manaCostAlternatives?: Array<Partial<Record<ManaColor, number>> & { generic?: number }>
  lifeCost?: number
  damage?: number
  damageAmount?: {
    kind: 'ifControlsArtifactsNamed'
    cardNames: string[]
    ifControlled: number
    otherwise: number
  }
  opponentLifeGain?: number
  requiresEntryTurnOrBasic?: boolean
  requiresNoSummoningSickness?: boolean
  sacrificeCreatureForMana?: boolean
  sacrificeSubtypeForMana?: string
  exileGraveyardCardCount?: number
  energyCost?: number
  addDepletionCounter?: boolean
  removeMiningCounter?: boolean
  sacrificeWhenNoMiningCounters?: boolean
  requiresSubtypes?: string[]
  requiresLandCount?: number
  requiresArtifactCount?: number
  addHatchlingCounter?: boolean
  perLandSubtype?: string
  amountX?: boolean
  sacrificeXSubtype?: string
  spellRestriction?: ManaSpellRestriction
  tapCreatureForMana?: boolean
  anyColorFromOpponentLand?: boolean
  anyColorAmongLegendaryCreatureCardsInGraveyard?: boolean
  anyColorAmongLegendaryPermanents?: boolean
  commanderColorIdentity?: boolean
  anyColorAmongExiledCards?: boolean
  anyColorAmongControlledGates?: boolean
  anyTypeAmongControlledGates?: boolean
  manaChoice?: 'controlledPermanentColor' | 'basicLandColor' | 'color' | 'colorPair'
    | 'colorBundle' | 'creatureType'
  rhysticPayment?: number
  requiresEmptyManaPool?: boolean
  requiresLuckCounter?: boolean
  requiresNoLuckCounter?: boolean
  scaling?: {
    kind: 'subtype' | 'cardType' | 'graveyardCard' | 'removedCounters' | 'currentCounters'
      | 'otherSubtype' | 'devotion' | 'monocoloredPermanents' | 'creatureType'
    subtype?: string
    basicOnly?: boolean
    cardType?: string
    counterType?: 'storage'
    color?: string
    scope?: 'controllerBattlefield' | 'allBattlefields' | 'controllerGraveyard'
  }
  spendEffect?: {
    type: 'uncounterable' | 'hasteControlledCreaturesUntilEndOfTurn' | 'hasteSpellCreature'
      | 'hasteSpellCreatureUntilEndOfTurn'
      | 'plusOneCounterOnCreature' | 'commanderCastCounters' | 'creatureSpellScry' | 'commanderCastScry'
      | 'experienceCounter' | 'landCounter' | 'createDeepDishPizza' | 'copySpellOrAbility'
      | 'copyRedInstantSorcery'
      | 'forgerFoundryReplacement'
    spellType?: string
    duration?: 'permanent' | 'untilEndOfTurn'
    amount?: number
    count?: number
  }
}

export type LandEntryChoice =
  | { kind: 'payLifeOrTapped'; payLife: number }
  | { kind: 'chooseBasicLandTypePayLife'; payLife: number }
  | {
    kind: 'revealOrTapped'
    subtypes: string[]
    controlSubtype?: string
    optionalBehold?: boolean
    chooseColor?: boolean
    excludedColor?: Exclude<ManaColor, 'colorless'>
  }
  | { kind: 'chooseColor'; excludedColor?: Exclude<ManaColor, 'colorless'> }
  | { kind: 'mayEnterTappedForRadCounters'; amount: number }
  | { kind: 'chooseBasicLandType' }
  | { kind: 'chooseCreatureType'; options?: string[] }
  | { kind: 'sacrificeTwoLands' }
  | { kind: 'sacrificeSwamp' }
  | { kind: 'sacrificeForest' }
  | { kind: 'sacrificeMountain' }
  | { kind: 'copyLandFromGraveyard' }
  | { kind: 'copyLandFromBattlefield' }
  | { kind: 'gemstoneCavernsOpeningHand' }

export type LandSearchKind = 'land-subtype' | 'land-subtypes' | 'basic-land' | 'basic-land-subtypes'
  | 'card-type' | 'card-types' | 'card-type-or-subtype' | 'subtype' | 'subtypes'
  | 'mana-value' | 'creature-mana-value' | 'creature-mana-value-at-most' | 'creature-color-count'
  | 'artifact-mana-value' | 'colorless-creature' | 'shared-creature-subtype-mana-value' | 'name' | 'any-card' | 'permanent'
  | 'legendary-creature' | 'basic-sphere-locus-land'
  | 'artifact-with-mana-ability-or-basic-land' | 'basic-land-or-gate' | 'filter'

export type LandGraveyardCardFilter = 'any' | 'artifact' | 'creature' | 'dragonOrUgin'
  | 'enchantment' | 'historic' | 'land' | 'permanent' | 'adventure'
  | 'batLizardRatSquirrel' | 'zombie' | 'myr'

export type LandActivatedRuleInstruction =
  | { type: 'effectProgram'; label?: string; program: Array<Record<string, unknown>>; targetCardId?: string }
  | {
    type: 'addMana'
    seatId: 'controller' | number
    color: ManaColor
    amount: number
    persistsUntilEndOfTurn?: boolean
  }
  | {
    type: 'loseLife'
    targetSeatId: number | 'targetSeat'
    amount: number | 'sacrificedCreatureStat'
  }
  | {
    type: 'targetPowerToughnessEffect'
    targetCardId: 'targetCard'
    operation: 'modify'
    power?: number | 'x' | '-x' | 'controlledGates'
    toughness?: number | 'x' | '-x' | 'controlledGates'
    targetFilter: 'creature'
  }
  | {
    type: 'targetPowerToughnessEffect'
    targetCardId: 'targetCard'
    operation: 'set' | 'modify'
    power?: number
    toughness?: number
  }

export type RulesEffectInstructionTemplate =
  | LandActivatedRuleInstruction
  | {
    type: 'createTokensEqualToSubtypeCount'
    tokenName: string
    subtype: string
    tokenDefinition?: {
      typeLine: string
      power?: number
      toughness?: number
      loyalty?: string
      colors: string[]
      keywords: string[]
      oracleText?: string
    }
  }

// Instructions as they are put on the stack: compiled effect programs.
export type RulesEffectInstruction = Extract<RulesEffectInstructionTemplate, { type: 'effectProgram' }>

export type LandActivatedAbility = {
  // RV47: a mana ability whose raised cost the mana pool can't pay (Gloom): not offered.
  unpayable?: true
  kind: 'ruleSequence'
  // A counted amount divided among the targets, as it is now.
  targetDivideAmount?: number
  manaCost: Partial<Record<ManaColor | 'snow', number>> & { generic: number }
  label?: string
  lifeCost?: number
  // EN2: "Pay {E}{E}" (the server checks and removes the energy).
  energyCost?: number
  manaChoice?: 'color' | 'colors' | 'commanderColor' | 'targetPlayerColor' | 'basicLandColor' | 'opponentLandColor' | 'legendaryPermanentColor' | 'graveyardColor' | 'controlledLandColor' | 'controlledLandType'
    | 'colorPair' | 'colorBundle'
    | 'anyColorPair' | 'manaBundle'
  manaChoiceCount?: number | 'x'
  manaChoiceColors?: Exclude<ManaColor, 'colorless'>[]
  activationManaColor?: 'sourceChosenColor'
  hybridManaSymbols?: Exclude<ManaColor, 'colorless'>[][]
  tapCost?: boolean
  // {Q}: untapping the source is a cost.
  untapSource?: boolean
  unattachEquipmentSource?: boolean
  grantedByEquipmentCardId?: string
  upkeepOnly?: boolean
  endOfCombatOnly?: boolean
  sacrificeSource?: boolean
  discardCardCount?: number
  exileSource?: boolean
  exileTopCardsCost?: number
  exileSpellYouControlCost?: boolean
  choiceCardName?: boolean
  sacrificeLandCost?: boolean
  sacrificeDesertCost?: boolean
  graveyardCostCount?: number
  graveyardCostFilter?: LandGraveyardCardFilter
  additionalPermanentCost?: {
    action: 'tap' | 'untap' | 'sacrifice' | 'exile' | 'returnToHand' | 'removeCounters'
    filter: 'creature' | 'bird' | 'cleric' | 'token' | 'artifact' | 'artifactToken' | 'land' | 'gate' | 'subtype' | 'artifactOrCreature'
    count: number | 'x' | 'allUntapped'
    // KC4: with removeCounters, the kind and number of counters removed.
    counterType?: string
    amount?: number
    subtype?: string
    cardName?: string
    legendary?: boolean
    requireTapped?: boolean
    snow?: boolean
    differentNames?: boolean
    nontokenOnly?: boolean
  }
  allowSourceAdditionalCost?: boolean
  // Shared cost parts ("Sacrifice a Goblin"), described by the server; the
  // activation prompts choose what pays them (costPayments).
  costPartDescriptions?: CastCostPart[]
  // Several targets: the server offers them one group at a time (ServerResponse.targetGroupChoice).
  targetGroups?: boolean
  // A declared target's engine object filter (ZG1), for the target list.
  targetWhere?: Record<string, unknown>
  // "Discard this card": activated from the hand.
  discardSource?: boolean
  sacrificedCreatureStat?: 'power' | 'toughness'
  tokenCountFromSacrificedCreatureToughness?: number
  lifeCostByCommanderColorIdentity?: boolean
  graveyardTargetFilter?: LandGraveyardCardFilter
  graveyardTargetController?: 'controller' | 'any'
  optionalGraveyardTarget?: boolean
  activationZone?: 'graveyard' | 'hand'
  basicLandOnly?: boolean
  removeTimeCountersCost?: number
  removeCounterCost?: { counterType: string; amount: number | 'x' }
  removeAnyCountersCost?: { counterType: string }
  removeCounterFromSecondTargetCost?: boolean
  removeCountersFromSecondTargetCost?: { amount: number | 'x' }
  chooseModeOnActivation?: boolean
  // The modes chosen as the ability is activated (with chooseModeOnActivation).
  activationModes?: Array<{
    id: string
    label: string
    keyword?: string
    targetKind?: string
    instructions: LandActivatedRuleInstruction[]
  }>
  graveyardCostTotalManaValue?: number
  oncePerTurn?: boolean
  oncePerObject?: boolean
  animation?: {
    power?: number
    toughness?: number
    powerToughnessX?: boolean
    dynamicPowerToughness?: 'greatestCommanderManaValue' | 'creatureCardsInGraveyard' | 'experienceCounters'
    duration: 'endOfTurn' | 'untilEndOfTurn' | 'permanent'
    colors: ManaColor[]
    subtypes: string[]
    artifact?: boolean
    addLand?: boolean
    allCreatureTypes?: boolean
    keywords?: string[]
  }
  instructions?: RulesEffectInstructionTemplate[]
  addKeywords?: string[]
  discardCostCount?: number
  sacrificeCreaturePowerDraw?: boolean
  activationCondition?: {
    type: 'graveyardCount' | 'graveyardCardTypes' | 'caveCount' | 'cityBlessing'
      | 'opponentPoisonCountersAtLeast' | 'maxSpeed' | 'chargeCountersAtLeast'
      | 'controlledPermanentTypeCountAtLeast' | 'controlledSubtypeCountAtLeast'
      | 'controlledWhitePermanentCountAtLeast' | 'timeCountersAtLeast'
      | 'opponentPermanentTypeCountAtLeast'
      | 'handCardCountZeroOrSeven' | 'controlledCreaturePowerAtLeast'
      | 'controlledCreatureToughnessAtLeast' | 'attackedWithCreatureCountAtLeast'
      | 'creaturesEnteredThisTurnAtLeast'
      | 'creatureDiedThisTurn'
      | 'creatureCardsInGraveyardAtLeast'
      | 'instantOrSorcerySpellCastThisTurn'
      | 'emptyHand' | 'controlLegendaryCreature'
      | 'unlockCountersAtLeast' | 'opponentHitByLegendaryCreatureThisTurn'
      | 'hideawayLegendaryCreaturesAtLeast' | 'hideawayAllPlayersEmptyHand'
      | 'hideawayControlledCreaturePowerAtLeast' | 'hideawayLibrarySizeAtMost'
      | 'hideawayOpponentDamageAtLeast'
      | 'controlledColorPermanentCountAtLeast'
      | 'controllerControlsNoCreatures'
    minimum?: number
    maximum?: number
    permanentType?: 'artifact' | 'creature' | 'land'
    subtype?: string
  }
  targetKind?: 'any' | 'creature' | 'permanent' | 'player' | 'playerChoice'
    | 'playerOrPlaneswalker' | 'anyDamageTarget' | 'spell' | 'stackObject' | 'source'
  targetCount?: 'x' | 'anyNumber'
  multipleTargets?: boolean
  targetStackController?: 'controller'
  targetStackFilter?: 'activatedOrTriggeredAbility' | 'triggeredAbility' | 'noncreatureSpell'
    | 'permanentSpell' | 'instantSorcery' | 'singlePlayerTargetingController'
  // The stack kinds a declared stack target allows (ability-targets.ts).
  targetStackKinds?: ('spell' | 'activatedAbility' | 'triggeredAbility')[]
  targetStackManaValueXMultiplier?: number
  targetPlayerChoice?: 'anyNumber' | 'exactlyTwo'
  chooseDamageSource?: boolean
  chooseDamageSourceSeparately?: boolean
  opponentChoosesRedirectTarget?: boolean
  damage?: number
  drawCount?: number
  lifeLossEqualToHandSize?: boolean
  gainLifeAmount?: number
  gainLifeBeforeDraw?: boolean
  conditionalDrawPermanentTypes?: ('artifact' | 'enchantment')[]
  genericCostReductionPerRadCounter?: number
  tokenName?: string
  tokenTapped?: boolean
  coinFlipCreateToken?: boolean
  discardCount?: number
  amount?: number
  earthbendCounters?: number
  additionalPlusOneCounters?: number
  genericCostReductionPerLegendary?: number
  genericCostReductionPerCreatureSubtype?: { subtype: string; amount: number }
  manaCostX?: boolean
  manaCostXMultiplier?: number
  tokenCountX?: boolean
  targetManaValueEqualsX?: boolean
  energyCostX?: boolean
  loyaltyCostX?: boolean
  minimumX?: number
  targetFilter?: 'creature' | 'land' | 'nonbasic-land' | 'nonlandPermanent' | 'vehicle'
    | 'artifactOrEnchantment' | 'artifactOrEnchantmentOrNonbasicLand' | 'permanent'
    | 'artifactCreatureOrPlaneswalker' | 'creatureOrPlaneswalker' | 'planeswalker' | 'artifactOrCreature' | 'artifactOrLand'
    | 'artifact' | 'artifactCreature' | 'noncreatureArtifact' | 'creatureOrEnchantment' | 'enchantment'
    | 'instantOrSorcery' | 'playerOrPlaneswalker' | 'room' | 'anyDamageTarget' | 'anyPermanent'
  targetController?: 'controller' | 'opponent'
  targetMustBeSnow?: boolean
  targetMustBeNonSnow?: boolean
  targetMustBeBasic?: boolean
  targetOwner?: 'controller'
  secondTargetFilter?: 'creature' | 'permanent' | 'land' | 'artifactOrCreature' | 'exileCreatureWithMemory'
  secondTargetController?: 'controller' | 'opponent'
  secondTargetOptional?: boolean
  secondTargetCanMatchTarget?: boolean
  secondTargetIsCost?: boolean
  additionalDamageTarget?: boolean
  opponentChoosesTarget?: boolean
  opponentChoosesCreatureTarget?: boolean
  optionalTarget?: boolean
  targetColorless?: boolean
  targetFlying?: boolean
  targetMustNotHaveFlying?: boolean
  targetMustBeAttacking?: boolean
  targetAttackedThisTurn?: boolean
  targetMustHavePreparedKeyword?: boolean
  targetMustBeAttackingController?: boolean
  targetMustBeBlocking?: boolean
  targetMustBeAttackingOrBlocking?: boolean
  targetKeyword?: string
  targetHasAnyCounter?: boolean
  secondTargetMustBeBlocking?: boolean
  targetArtifact?: boolean
  targetNonToken?: boolean
  targetNoncreature?: boolean
  removeKeywords?: string[]
  removeKeywordPrefix?: string
  targetSubtype?: string
  targetSubtypes?: string[]
  targetExcludedSubtype?: string
  targetEnteredThisTurn?: boolean
  targetLegendary?: boolean
  targetCommander?: boolean
  targetsShareCreatureType?: boolean
  targetPower?: number
  targetPowerMax?: number
  targetPowerEqualsX?: boolean
  targetToughness?: number
  addedTypes?: string[]
  power?: number | 'x'
  toughness?: number | 'x'
  duration?: 'untilEndOfTurn' | 'permanent'
  sorcerySpeed?: boolean
  searchKind?: LandSearchKind
  searchValue?: string
  searchLabel?: string
  searchSteps?: Array<{
    searchKind: LandSearchKind
    searchValue: string
    searchLabel: string
  }>
  searchCount?: number
  optionalSearch?: boolean
  uniqueSearchTypes?: boolean
  createTokenName?: string
  searchControllerToo?: boolean
  requiresSagaGrant?: 'mana' | 'construct'
  dynamicPowerToughness?: 'artifactCount'
  destination?: 'hand' | 'libraryTop' | 'battlefield' | 'battlefieldTapped' | 'exileLinked' | 'graveyard'
}

export type KeywordManaCosts = Partial<Record<
  'generic' | ManaColor | 'snow' | 'life',
  number
>> & {
  // Two-color hybrid symbols ({R/G}): one mana of either color each.
  hybrid?: ManaColor[][]
}

export type EquipKeywordCostOption = {
  manaCost?: KeywordManaCosts
  energyCost?: number
  targetKind?: 'creature' | 'planeswalker'
  targetRestriction?: 'legendaryCreature' | 'commander'
  targetSubtype?: string
  targetToughnessAtLeast?: number
  sorcerySpeed?: boolean
  abilityLabel?: string
  discardCardAsCost?: boolean
  sacrificeCreatureAsCost?: boolean
  sacrificeNonlandPermanentAsCost?: boolean
  removeCounterCost?: { counterType: string; amount: number }
  lifeCost?: number
  oncePerTurn?: boolean
  genericCostReductionPerTargetColor?: number
  genericCostReductionForColorlessTarget?: number
}

export type KeywordAbilityCostOption = KeywordManaCosts | EquipKeywordCostOption

export type KeywordManaCost = KeywordManaCosts | KeywordManaCosts[]

export type KeywordCosts = Record<string, KeywordManaCost> & {
  Cycling?: KeywordManaCosts
  Regenerate?: KeywordManaCost
}
