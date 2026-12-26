// Shared keyword ability and spell rules summary snapshot types.

import type {
  CastCostPart,
  DivideAmount,
  KeywordAbilityCostOption,
  KeywordManaCosts,
  LandSearchKind,
  ManaColor,
  RulesEffectInstructionTemplate,
} from './card-abilities.ts'

export type RulesKeywordAbilityDefinition = {
  keyword: string
  // RV44: a permanent lets its controller foretell cards on any player's turn.
  anyTurn?: boolean
  amount?: number
  // SU1: Suspend X: the amount is the X chosen as it is activated (at least 1).
  amountX?: boolean
  manaCost?: KeywordManaCosts
  manaCosts?: KeywordAbilityCostOption[]
  energyCost?: number
  megamorph?: boolean
  // FD1: a morph cost's parts that aren't mana (return, sacrifice or reveal cards).
  costParts?: Record<string, { count?: number }>[]
  sourceZone: 'battlefield' | 'graveyard' | 'hand' | 'commander'
  used?: boolean
  tapSource?: boolean
  sorcerySpeed?: boolean
  genericCostReductionPerLegendary?: number
  genericCostReductionIfMonarch?: number
  genericCostReductionPerTargetColor?: number
  genericCostReductionForColorlessTarget?: number
  discardCardAsCost?: boolean
  sacrificeCreatureAsCost?: boolean
  sacrificeNonlandPermanentAsCost?: boolean
  removeCounterCost?: { counterType: string; amount: number }
  lifeCost?: number
  oncePerTurn?: boolean
  targetRestriction?: 'legendaryCreature' | 'commander'
  targetSubtype?: string
  targetToughnessAtLeast?: number
  abilityLabel?: string
  targetFilter?: 'artifactOrEnchantmentOrNonbasicLand'
    | 'attackingOrBlockingCreature'
    | 'artifactCreatureEnchantmentPlaneswalker'
    | 'anyDamageTarget'
  targetPlayerChoice?: 'anyNumber' | 'exactlyTwo'
  targetController?: 'opponent' | 'any'
  materialTypes?: string[]
  materialCount?: number
  anyNumber?: boolean
  materialsMayBeExiledFromGraveyard?: boolean
  specializeFaceIndexes?: Partial<Record<'white' | 'blue' | 'black' | 'red' | 'green', number>>
  targetKind?: 'creature' | 'planeswalker'
  requiresUntappedTarget?: boolean
  instructions?: RulesEffectInstructionTemplate[]
  powerBonus?: number
  toughnessBonus?: number
  grantedKeywordValues?: Record<string, number>
  grantedKeywordsWhileUntapped?: string[]
  grantedKeywordsDuringYourTurn?: string[]
  grantedKeywordsOutsideYourTurn?: string[]
  grantedKeywordsIfLegendary?: string[]
  grantedKeywordsIfCounterAtLeast?: {
    counterType: string
    amount: number
    keywords: string[]
  }
  conditionalBonus?: {
    power?: number
    toughness?: number
    grantedKeywords?: string[]
    condition:
      | { type: 'controller-life-at-least'; amount: number }
      | { type: 'named-equipment-attached-to-creature'; cardName: string }
      | { type: 'equipped-creature-has-subtype'; subtype: string }
      | { type: 'controller-turn' }
  }
  sacrificeSource?: boolean
  allowSourceAdditionalCost?: boolean
  manaCostX?: boolean
  waterbendManaDiscount?: number
  additionalPermanentCost?: {
    action: 'tap'
    filter: 'artifactOrCreature'
    count: 'waterbend'
  }
  landType?: 'Plains' | 'Island' | 'Swamp' | 'Mountain' | 'Forest'
  searchKind?: LandSearchKind
  searchValue?: string
  searchLabel?: string
  channelSearchKind?: 'land-subtypes'
  channelSearchValue?: string
  channelSearchLabel?: string
  channelDestination?: 'battlefield'
}

export type RulesKeywordAbilitySummary = Partial<Record<
  | 'adapt'
  | 'monstrosity'
  | 'outlast'
  | 'equip'
  | 'auraSwap'
  | 'reconfigure'
  | 'crew'
  | 'saddle'
  | 'station'
  | 'boast'
  | 'clue'
  | 'blood'
  | 'scavenge'
  | 'reinforce'
  | 'plainscycling'
  | 'islandcycling'
  | 'swampcycling'
  | 'mountaincycling'
  | 'forestcycling'
  | 'basiclandcycling'
  | 'landcycling'
  | 'slivercycling'
  | 'wizardcycling'
  | 'halflingcycling'
  | 'unearth'
  | 'regenerate'
  | 'fortify'
  | 'transfigure'
  | 'transmute'
  | 'channel'
  | 'affinitycycling'
  | 'embalm'
  | 'eternalize'
  | 'encore'
  | 'morph'
  | 'disguise'
  | 'turnFaceUp'
  | 'ninjutsu'
  | 'commanderNinjutsu'
  | 'craft'
  | 'foretell'
  | 'plot'
  | 'suspend'
  | 'levelUp'
  | 'powerUp'
  | 'augment'
  | 'forecast'
  | 'intensity'
  | 'specialize',
  RulesKeywordAbilityDefinition
>> & {
  exhaust?: (RulesKeywordAbilityDefinition & { abilityIndex: number; used: boolean })[]
}

export type RulesSpellSummary = {
  speed: 'instant' | 'sorcery'
  targetKind?: 'spell' | 'creature' | 'creatureOrPlayer' | 'player' | 'permanent' | 'nonlandPermanent' | 'land' | 'graveyardCard'
  // "Up to N targets": how many cards to choose, and what each must be.
  targetCount?: { min: number; max: number }
  // "X target ..." ('exactly') or "up to X target ..." ('upTo'): X limits the count.
  targetCountX?: 'exactly' | 'upTo'
  // Target groups: the server offers each one as the spell is cast (ServerResponse.targetGroupChoice).
  targetGroups?: boolean
  // Two card targets (TT1): the requirements of the first and the second.
  pairedTargetRequirements?: [Record<string, unknown>, Record<string, unknown>] | [Record<string, unknown>, Record<string, unknown>, Record<string, unknown>]
  targetRequirements?: Record<string, unknown>
  // "Any target" counts players too; "N damage divided as you choose".
  targetCountPlayers?: boolean
  // 'X': the shares' total is the announced X; { x, plus }: X and that number; { oneOf }: which of them the paid costs decide (the server checks).
  targetDivideAmount?: DivideAmount
  // GT3: the chosen cards' total mana value is at most this.
  targetMaxTotalManaValue?: number
  // A single declared target's engine object filter (ZG1).
  targetWhere?: Record<string, unknown>
  // "As an additional cost to cast this spell, ..." and "..., or ...":
  // descriptions for the cast dialog (server engine/cost-labels.mjs).
  additionalCosts?: CastCostPart[]
  // Paid when it is cast with flashback, beside the flashback cost's mana.
  flashbackCosts?: CastCostPart[]
  additionalCostChoices?: CastCostPart[][]
  // "You may pay ... rather than pay this spell's mana cost": each alternative's parts.
  alternativeCosts?: CastCostPart[][]
  // Optional costs ("Kicker {2}{R}"), by name.
  optionalCosts?: { id: string; parts: CastCostPart[] }[]
  // "Kicker {X}": X is chosen while the kicker is paid.
  kickerX?: boolean
  // "You may pay 2 life. Those spells cost {U} less" (the Defilers).
  lifeCostOffers?: { sourceCardId: string; sourceName: string; life: number; color: string }[]
  // RV44: alternative costs permanents offer for this spell ("you may collect evidence 10 rather than pay the mana cost").
  staticCastOffers?: { sourceCardId: string; sourceName: string; fromZones?: string[]; oncePerTurn?: boolean; manaCost?: Partial<Record<ManaColor, number>> & { generic?: number }; energy?: number; costs?: CastCostPart[] }[]
  // RV44: the card may be cast from this zone by its own text, with these costs.
  selfCastZone?: 'graveyard' | 'exile'
  selfCastCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  selfCastCosts?: CastCostPart[]
  // RV47: the additional costs of the permission a permanent gives to cast the card, by the source zone of the cast.
  permissionCosts?: Partial<Record<'libraryTop' | 'graveyardPermission' | 'landImpulse', CastCostPart[]>>
  // RV44: more than one escape cost to choose from.
  escapeOptions?: { manaCost: Partial<Record<ManaColor, number>> & { generic?: number }; exileCount: number }[]
  // A stack target that may also be an ability ("target spell or ability").
  targetStackKinds?: ('spell' | 'activatedAbility' | 'triggeredAbility')[]
  targetPermanentFilter?: 'artifact' | 'artifactOrCreature' | 'enchantment' | 'artifactOrEnchantment' | 'land' | 'creatureOrPlaneswalker' | 'artifactOrLand' | 'creatureOrEnchantment'
  targetCreatureFilter?: 'tapped' | 'nonblack' | 'attacking' | 'powerAtLeast' | 'powerAtMost'
  targetCreaturePower?: number
  aftermathTargetKind?: 'spell' | 'creature' | 'creatureOrPlayer' | 'permanent' | 'nonlandPermanent' | null
  targetController?: 'opponent' | 'controller'
  aura?: boolean
  livingWeapon?: boolean
  forMirrodin?: boolean
  flash?: boolean
  // KC5: "as though it had flash if you pay {N} more to cast it".
  flashCost?: { generic: number }
  flashback?: boolean
  // PZ3: a permanent lets you cast this card from your graveyard this turn.
  graveyardCastPermitted?: boolean
  madness?: boolean
  rebound?: boolean
  riot?: boolean
  backup?: number
  amplify?: number
  hybridManaSymbols?: {
    options: ManaColor[]
    genericAmount?: number
  }[]
  nextSpellAnyTypeManaPermissions?: {
    controllerSeatId: number
    sourceCardId: string
    grantedAtTurnNumber: number
  }[]
  evokeCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  blitzCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  dashCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  spectacleCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  surgeCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  aftermathCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  vengeanceCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  vengeance?: boolean
  entwineCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  escalateCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  fuseCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  cleaveCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  // A split card: each half's summary (the cast sends splitFaceIndex).
  splitFaces?: (RulesSpellSummary & { name: string })[]
  // MF1: an Adventure's, Omen's, or Vengeance's spell face, by face index (the cast sends adventureFaceIndex).
  spellFaces?: ((RulesSpellSummary & { name: string; manaCostText?: string; vengeance?: boolean }) | null)[]
  // T2: a modal double-faced card's nonland permanent back face.
  modalBackFace?: RulesSpellSummary & { name: string; manaCostText?: string }
  // targetKind: the kind of target the mode needs, if any.
  // "Choose two": how many modes, each with its own target.
  modeCount?: { min: number; max: number; moreIf?: { max: number }; repeat?: boolean }
  modes?: {
    label: string
    cost?: KeywordManaCosts
    targetKind?: RulesSpellSummary['targetKind']
    targetRequirements?: Record<string, unknown>
    // EB1: "up to two target ..." in a mode; "from a single graveyard".
    targetCount?: { min: number; max: number }
    targetSameController?: boolean
    targetGroups?: boolean
  }[]
  tiered?: boolean
  teamwork?: number
  cantBeCountered?: boolean
  blitzLifePayment?: number
  buybackCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  emergeCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  escapeCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  escapeExileCount?: number
  confessionDialEscapeCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  confessionDialEscapeExileCount?: number
  grimCaptainEscapeCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  grimCaptainEscapeExileCount?: number
  jumpStart?: boolean
  retrace?: boolean
  warp?: boolean
  warpCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  bargain?: boolean
  convoke?: boolean
  affinityFor?: string
  delve?: boolean
  improvise?: boolean
  devoid?: boolean
  kickerCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  offspringCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  squadCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  harmonizeCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  beamMeUpCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  beamMeUpExcludeCardIds?: string[]
  bestowCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  mutateCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  disturbCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  moreThanMeetsTheEyeCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  recoverCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  disturb?: boolean
  moreThanMeetsTheEye?: boolean
  spree?: boolean
  sunburst?: boolean
  mayhemCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  freerunningCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  prowlCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  miracleCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  offering?: boolean
  offeringSubtype?: string
  prowlSubtype?: string
  prowlSubtypes?: string[]
  sneakCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  readAhead?: boolean
  impendingCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  impendingAmount?: number
  webSlingingCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  compleated?: boolean
  phyrexianManaSymbols?: Partial<Record<Exclude<ManaColor, 'colorless'>, number>>
  readAheadFinalChapter?: number
  prototypeCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  morphCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  disguiseCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  castOnlyFaceDown?: boolean
  demonstrate?: boolean
  epic?: boolean
  paradigm?: boolean
  awakenCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  awakenAmount?: number
  casualty?: number
  conspire?: boolean
  gift?: { kind: 'card' | 'extraTurn' | 'token'; timing: 'beforeEffects' | 'enters'; tokenName?: string; tapped?: boolean }
  overloadCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  foretellCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  striveCost?: Partial<Record<ManaColor, number>> & { generic?: number }
  splice?: { cost: Partial<Record<ManaColor, number>> & { generic?: number }; onto: 'Arcane' | 'instantOrSorcery' }
  noManaCost?: boolean
  variableManaCost?: boolean
}
