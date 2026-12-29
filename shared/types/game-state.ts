// Shared game-state, seat, turn, stack, combat, and decision snapshot types.

import type { PendingKeywordChoiceKind } from '../pending-choice-kinds.ts'
import type { PlayerStatProfileKey } from '../player-stat-definitions.ts'
import type {
  LandManaAbilityOption,
  LandSearchKind,
  ManaColor,
  ManaCounters,
  ManaSpellRestriction,
  RulesEffectInstruction,
  RulesEffectInstructionTemplate,
} from './card-abilities.ts'
import type {
  BattlefieldCard,
  SideboardCard,
  ZoneCardSnapshot,
} from './cards.ts'

export type CommanderDamageValues = { commander: number; partner: number }

export type AiDifficulty = 'easy' | 'medium' | 'hard'

export type AiPolicyId = 'v0' | 'v1' | AiDifficulty

export type PriorityPassTargetPhase =
  | 'untap'
  | 'upkeep'
  | 'draw'
  | 'main1'
  | 'combat'
  | 'main2'
  | 'end'
  | 'endOfTurn'

export type PriorityPassTarget = {
  targetPhase: PriorityPassTargetPhase
  turnNumber: number
  activeSeatId: number
}

export type PlayerProfileStats = {
  gamesPlayed: number
  gamesWon: number
  draws: number
  placements: Record<string, number>
} & Record<PlayerStatProfileKey, number>

export type PlayerProfileSummary = {
  id: string | null
  name: string
  lastSeenAt: string | null
  stats: PlayerProfileStats
}

export type InspectionPlacement = 'top' | 'bottom' | 'graveyard' | 'hand'

export type InspectionResolution = {
  placements: InspectionPlacement[]
  choiceOrder: number[]
}

export type InspectedCard = {
  id?: string
  cardName: string
  imageUrl: string
  isLand?: boolean
  isCreature?: boolean
  isBasicLand?: boolean
  cardSnapshot?: ZoneCardSnapshot
}

export type PendingInspection = {
  mode: 'scry' | 'surveil' | 'explore' | 'reorder' | 'fertileThicket' | 'planarAtlas' | 'aladdinsLamp' | 'chooseToHand' | 'gatheringStone'
  cards: InspectedCard[]
  placements: (InspectionPlacement | null)[]
  choiceOrder: number[]
  serverDriven?: boolean
}

export type PendingDiscover = {
  manaValue: number
  card: ZoneCardSnapshot
  exiledCount: number
}

export type PendingCascade = {
  manaValue: number
  card: ZoneCardSnapshot
  exiledCards: ZoneCardSnapshot[]
  exiledCount: number
  keywordCascade?: boolean
  keywordRipple?: boolean
}

export type PendingMadness = {
  card: ZoneCardSnapshot
}

export type PendingLandcycling = {
  landType: string
  keyword: string
  sourceCardName: string
  followupSearchSeatId?: number
  optionalSearch?: boolean
  choiceKind?: 'behold'
  optionalBeholdSubtype?: 'Elf'
  beholdLandCardId?: string
  destination?: 'hand' | 'libraryTop' | 'battlefield' | 'battlefieldTapped' | 'exileLinked' | 'graveyard'
  searchKind?: LandSearchKind
  searchValue?: string
  cards: { id: string; name: string; type_line: string; imageUrl: string; cardSnapshot?: ZoneCardSnapshot }[]
}

export type DecisionUiGroup = 'targeting' | 'decision' | 'search'

// A generic player decision from the effect engine (server/engine/decisions.mjs).
export type EffectDecision =
  | { type: 'yesNo'; chooserSeatId: number; prompt: string; yesLabel: string; noLabel: string }
  | {
    type: 'chooseObjects'
    chooserSeatId: number
    prompt: string
    min: number
    max: number
    options: { id: string; name: string; seatId: number; imageUrl?: string; cardSnapshot?: ZoneCardSnapshot; zone?: string }[]
  }
  | {
    type: 'chooseMode'
    chooserSeatId: number
    prompt: string
    min: number
    max: number
    options: { value: string; label: string }[]
  }
  | {
    type: 'choosePlayer'
    chooserSeatId: number
    prompt: string
    optional: boolean
    options: { seatId: number; name: string }[]
  }
  | {
    type: 'chooseOption'
    chooserSeatId: number
    prompt: string
    cardPreviewByName?: true
    options: {
      value: string
      label: string
      imageUrl?: string
      cardName?: string
      cardSnapshot?: ZoneCardSnapshot
      seatId?: number
      zone?: string
    }[]
  }
  | { type: 'chooseNumber'; chooserSeatId: number; prompt: string; min: number; max: number }
  | {
    type: 'orderObjects'
    chooserSeatId: number
    prompt: string
    options: { id: string; name: string; imageUrl?: string; cardSnapshot?: ZoneCardSnapshot; seatId?: number; zone?: string }[]
  }
  | {
    type: 'distribute'
    chooserSeatId: number
    prompt: string
    total: number
    minEach: number
    upTo?: boolean
    options: {
      value: string
      label: string
      imageUrl?: string
      cardName?: string
      cardSnapshot?: ZoneCardSnapshot
      seatId?: number
      zone?: string
    }[]
  }
  | {
    type: 'look'
    chooserSeatId: number
    prompt: string
    cards: { id: string; name: string; seatId: number; imageUrl?: string; cardSnapshot?: ZoneCardSnapshot; zone?: string }[]
  }
  | {
    type: 'chooseName'
    chooserSeatId: number
    prompt: string
    nameKind: 'creatureType' | 'planeswalkerType' | 'cardName' | 'landName'
    excludeLandNames: boolean
    suggestions: string[]
    suggestionCards?: { name: string; imageUrl: string }[]
    suggestionCardSnapshots?: Record<string, ZoneCardSnapshot>
    cardNameFilter?: string
    excludeCreatureTypes?: string[]
  }
  | {
    type: 'castOffer'
    chooserSeatId: number
    prompt: string
    sourceZone: string
    options: { id: string; name: string; seatId: number; spellCard: ZoneCardSnapshot; zone?: string; copy?: boolean; free?: boolean }[]
    mustCast?: boolean
    canDeclineMustCast?: boolean
  }
  | {
    type: 'payCost'
    chooserSeatId: number
    prompt: string
    mana: Partial<Record<'generic' | 'white' | 'blue' | 'black' | 'red' | 'green' | 'colorless', number>>
      & { hybrid?: string[][] }
    canPay: boolean
    payLabel: string
    declineLabel: string
    ways?: { value: string; label: string }[]
  }

export type PendingKeywordChoice = {
  kind: PendingKeywordChoiceKind
  chooserSeatId: number
  stackObjectId?: string
  sourceCardId?: string
  sourceCardName: string
  instructionIndex: number
  procedureId?: string
  uiGroup?: DecisionUiGroup
  decision?: EffectDecision
  candidateCards?: {
    id: string
    name: string
    seatId: number
    type_line?: string
    zone?: 'library' | 'graveyard' | 'hand' | 'sideboard'
    spellCard?: ZoneCardSnapshot
  }[]
}

export type PendingWardPayment = {
  targetStackObjectId: string
  payerSeatId: number
  amount: number
}

export type SearchLockExemptionAction = {
  cardId: string
  cardName: string
  controllerSeatId: number
  manaCost: Partial<Record<ManaColor | 'generic' | 'snow', number>>
}

export type PendingPayBeforeStepEffect = {
  id: string
  controllerSeatId: number
  payerSeatId: number
  manaCost: Partial<Record<ManaColor | 'generic' | 'snow', number>>
  paid: boolean
  label: string
}

export type GuardianAngelSpecialAction = {
  id: string
  seatId: number
  targetCardId?: string
  targetSeatId?: number
  targetName?: string
  manaCost: Partial<Record<ManaColor | 'generic' | 'snow', number>>
}

export type SeatSnapshot = {
  id: number
  occupied: boolean
  isAi?: boolean
  aiDifficulty?: AiDifficulty | null
  playerName: string | null
  playerId?: string | null
  isMine: boolean
  autoPassEnabled?: boolean
  priorityPassTarget?: PriorityPassTarget | null
  isEliminated: boolean
  lifeTotal: number
  speed?: number
  poisonCounters?: number
  radCounters?: number
  energyCounters?: number
  hasCityBlessing?: boolean
  hasEnduringStory?: boolean
  deckCount: number
  libraryTopCard?: ZoneCardSnapshot | null
  canPlayTopCard?: boolean
  // "You may play lands from your graveyard" from a player static (SZ2).
  canPlayLandsFromGraveyard?: boolean
  // P6.1B (Wish): "You may play a card you own from outside the game this turn."
  canPlayFromSideboard?: boolean
  // Static additional land plays per turn (Exploration, Azusa, Aesi, Rites of Flourishing, etc.).
  additionalLandPlays?: number
  // Unlimited land plays per turn (Fastbond).
  unlimitedLandPlays?: boolean
  // P6.3F (Piracy): player may tap opponents' lands for mana this turn.
  canTapOpponentLandsForMana?: boolean
  // P6.4D (Nowhere to Run): this seat's creatures can be targeted as though they didn't have hexproof.
  creaturesIgnoreHexproof?: boolean
  // Opponent hexproof bypass flags (Arcane Lighthouse, Detection Tower, Shadowspear, etc.).
  canIgnoreOpponentHexproof?: boolean
  canIgnoreOpponentNoncreatureHexproof?: boolean
  canIgnoreOpponentPlayerHexproof?: boolean
  playerHasShroud?: boolean
  playerHasHexproof?: boolean
  playerProtectionFromOpponents?: boolean
  playerProtections?: Array<string | Record<string, unknown>>
  playerHexproofFrom?: string[]
  playerHexproofFromColors?: string[]
  creaturesCantBeTargetedByColorSpells?: string[]
  controlsTomikLandShield?: boolean
  // Opening-hand Serum Powder mulligan availability (visible only to the hand's viewer).
  canSerumPowderMulligan?: boolean
  // Threefold Signal static: 3-color spells have Replicate {3}.
  hasThreefoldReplicate?: boolean
  // Darksteel Monolith unused once-per-turn colorless hand free-cast availability.
  canDarksteelMonolithFreeCast?: boolean
  // Fist of Suns static: may pay {W}{U}{B}{R}{G} rather than mana cost from hand.
  canFistOfSunsAlternativeCost?: boolean
  handCount: number
  handCards: ZoneCardSnapshot[]
  graveyardCount: number
  graveyardCards: ZoneCardSnapshot[]
  exileCount: number
  exileCards: ZoneCardSnapshot[]
  sideboard: SideboardCard[]
  sideboardCards?: ZoneCardSnapshot[]
  sideboardCount?: number
  battlefieldCards: BattlefieldCard[]
  phasedOutCards?: BattlefieldCard[]
  fetchableBasicLands: string[]
  pendingDiscover: PendingDiscover | null
  pendingCascade: PendingCascade | null
  pendingMadness: PendingMadness | null
  pendingInspection?: PendingInspection | null
  pendingLandcycling: PendingLandcycling | null
  pendingRulesChoice: PendingKeywordChoice | null
  openingHandLockedIn?: boolean
  attractionPile: ZoneCardSnapshot[]
  attractionPileCount?: number
  junkyardCards?: ZoneCardSnapshot[]
  lastAttractionRoll?: {
    turnNumber: number
    result: number
    visitedCardIds: string[]
  }
  contraptionPile: ZoneCardSnapshot[]
  contraptionPileCount?: number
  scrapyardCards?: ZoneCardSnapshot[]
  crankSprocket?: number | null
  commanderCard: ZoneCardSnapshot | null
  partnerCommanderCard?: ZoneCardSnapshot | null
  companionCard: ZoneCardSnapshot | null
  companionHasBeenCast?: boolean
  commanderCount: number
  partnerCount: number
  manaCounters: ManaCounters
  endOfTurnManaCounters?: ManaCounters
  restrictedManaCounters?: Partial<Record<ManaSpellRestriction, ManaCounters>>
  snowManaCounters?: ManaCounters
  landManaProvenance?: {
    color: ManaColor
    sourceCardId: string
    sourceCardName: string
    sourceSeatId: number
    spellRestriction?: ManaSpellRestriction
    effect: NonNullable<LandManaAbilityOption['spendEffect']>
  }[]
  experienceCounters?: number
  ticketCounters?: number
  stickerSheets?: {
    name: string
    stickers: {
      id: string
      kind: 'name' | 'ability' | 'pt' | 'art'
      text: string
      cost: number
      placedOnCardId?: string
      placedOnCardName?: string
    }[]
  }[]
  commanderCastCounts?: Record<string, number>
  commanderDamage: Record<number, CommanderDamageValues>
}

export type TurnStep =
  | 'untap'
  | 'upkeep'
  | 'draw'
  | 'precombatMain'
  | 'beginningOfCombat'
  | 'declareAttackers'
  | 'declareBlockers'
  | 'firstStrikeDamage'
  | 'combatDamage'
  | 'endOfCombat'
  | 'postcombatMain'
  | 'endStep'
  | 'cleanup'

export type CombatAttack = {
  cardId: string
  defenderSeatId: number
  defenderCardId?: string
  bandId?: string
  blockerOrder?: string[]
}

export type CombatBlock = { cardId: string; attackerId: string }

export type CombatState = {
  attackers?: CombatAttack[]
  blockers?: CombatBlock[]
  attackersFinalized?: boolean
  blockersFinalized?: boolean
  menaceAttackerIds?: string[]
  blockerCorrectionRequired?: boolean
  damageResolved?: boolean
}

export type RulesStackObject = {
  id: string
  kind: 'spell' | 'activatedAbility' | 'triggeredAbility'
  permanentType?: 'creature' | 'artifact' | 'enchantment' | 'planeswalker'
  additionalLandPlays?: number
  targetKind?: 'creature' | 'creatureOrPlaneswalker' | 'permanent' | 'nonlandPermanent' | 'land' | 'graveyardCreature' | 'graveyardCard'
  controllerSeatId: number
  sourceCardId: string | null
  ownerSeatId?: number
  cardSnapshot?: ZoneCardSnapshot | null
  xValue?: number
  label: string
  targets: {
    stackObjectId?: string
    cardId?: string
    seatId?: number
    targetSeatId?: number
    requireInstantOrSorcery?: boolean
    requireArtifactCreature?: boolean
    requirePermanent?: boolean
    requireLand?: boolean
    requireActivatedOrTriggeredAbility?: boolean
    requirePermanentSpell?: boolean
    requireSinglePlayerTargetingController?: boolean
    requireSnow?: boolean
    requireNonSnow?: boolean
    requireBasic?: boolean
    requireController?: boolean
    requireOpponentControlled?: boolean
    requireTapped?: boolean
    requireAttacking?: boolean
    requireCreatureOrEnchantment?: boolean
    requireMentorTarget?: boolean
    mentorSourceCardId?: string
    sourcePowerAtTrigger?: number
    requireAnySubtype?: string[]
    requireNotSubtype?: string
    requireEnteredThisTurn?: boolean
    requireCommander?: boolean
  }[]
  instructions: RulesEffectInstruction[]
  copyInstructionTemplates?: RulesEffectInstructionTemplate[]
  buybackPaid?: boolean
  blitzPaid?: boolean
  dashPaid?: boolean
  morphCast?: boolean
  disguiseCast?: boolean
  spellCopy?: boolean
  epicCopy?: boolean
  reboundOnResolve?: boolean
  warpPaid?: boolean
  impendingPaid?: boolean
  impendingAmount?: number
  compleatedLifeSymbolsPaid?: number
  exileOnResolve?: boolean
  harmonizePaid?: boolean
  bestowPaid?: boolean
  squadCount?: number
  sunburstColors?: number
  entryPlusOneCounters?: number
  landManaGrantedHaste?: boolean
  landManaGrantedHasteUntilEndOfTurn?: boolean
  convokeTappedCardIds?: string[]
}

export type StackObject = RulesStackObject

export type ContinuousEffect = {
  id: string
  targetCardId?: string
  targetSelector?: 'allCreatures' | 'creaturesYouControl' | 'otherCreaturesYouControl'
    | 'creaturesOpponentsControl' | 'legendaryCreaturesYouControl' | 'equippedCreaturesYouControl'
    | 'creaturesSharingColorWithAttachedCreature' | 'creaturesSharingSubtypeWithAttachedCreature'
    | 'allLands'
  controllerSeatId?: number
  layer: 'copy' | 'control' | 'text' | 'type' | 'color' | 'ability'
    | 'powerToughnessCda' | 'powerToughnessSet' | 'powerToughnessModify' | 'powerToughnessSwitch'
    | number
  timestamp: number
  sourceCardId?: string
  duration?: 'whileSourceOnBattlefield' | 'untilEndOfTurn' | 'permanent'
  isCardRuleEffect?: boolean
  condition?: { type: 'duringControllerTurn' | 'duringOtherPlayersTurn' }
  operation: {
    type: string
    power?: number
    toughness?: number
    keyword?: string
    keywords?: string[]
    keywordPrefix?: string
    typeLine?: string
    colors?: string[]
  }
}

export type ReplacementEffect = {
  id: string
  eventType: 'damage' | 'draw'
  timestamp: number
  sourceCardId?: string
  targetCardId?: string
  targetSeatId?: number
  controllerSeatId?: number
  targetSelector?: 'sourceController'
  duration?: 'whileSourceOnBattlefield' | 'untilEndOfTurn' | 'permanent'
  isCardRuleEffect?: boolean
  remainingUses?: number
  operation: {
    type: 'prevent' | 'setAmount' | 'modifyAmount' | 'redirectSeat'
    amount?: number
    seatId?: number
  }
}

export type TurnState = CombatState & {
  turnNumber: number
  activeSeatId: number | null
  pendingPlayerControlEffects?: Array<{
    controllerSeatId: number
    targetSeatId: number
    afterTurnNumber: number
  }>
  controlledPlayerTurn?: {
    controllerSeatId: number
    targetSeatId: number
  } | null
  gameStarted?: boolean
  mulliganWindowOpen?: boolean
  pregameStatus?: {
    active: boolean
    phase: 'commander' | 'openingHand'
    awaitingSeatId: number | null
  }
  rulesEnabled?: boolean
  step?: TurnStep | null
  prioritySeatId?: number | null
  monarchSeatId?: number | null
  initiativeSeatId?: number | null
  // RG1: The Ring emblem's abilities (1-4) and the Ring-bearer, by seat.
  ringLevelsBySeatId?: Record<number, number>
  ringBearerCardIdsBySeatId?: Record<number, string>
  linkedExileReturnsByTokenId?: Record<string, string>
  legendaryCreatureCombatDamageSeatIdsThisTurn?: Array<{ seatId: number; turnNumber: number }>
  passedPrioritySeatIds?: number[]
  landPlayUsedThisTurn?: boolean
  landPlaysThisTurn?: number
  additionalLandPlaysThisTurn?: number
  optionalUntapCardIds?: string[]
  untapRestrictions?: Array<{
    type?: 'permanent' | 'artifact' | 'creature' | 'land' | 'nonbasicLand'
    maximum?: number
    chosenType?: boolean
    powerAtMost?: number
    powerAtLeast?: number
  }>
  gemstoneCavernsOpeningWindowOpen?: boolean
  damagedSeatIdsThisTurn?: number[]
  damageDealtToSeatsThisTurn?: Record<number, number>
  lifeLostSeatIdsThisTurn?: number[]
  lifeLostTotalThisTurn?: number
  spellCastSeatIdsThisTurn?: number[]
  spellCastCountsBySeatThisTurn?: Record<number, number>
  cardsDrawnThisTurnBySeatId?: Record<number, number>
  spellCastingPermissions?: {
    controllerSeatId: number
    sourceCardId: string
    scope: 'allNonlandSpells' | 'creatureSpells'
    duration: 'endOfCurrentTurn' | 'game'
    grantedAtTurnNumber: number
    graveyardSeatId?: number
    anyColorMana?: boolean
  }[]
  artifactSpellCostReductionsThisTurn?: {
    controllerSeatId: number
    sourceCardId: string
    amount: number
    grantedAtTurnNumber: number
  }[]
  nextSpellImprovisePermissions?: {
    controllerSeatId: number
    sourceCardId: string
    grantedAtTurnNumber: number
  }[]
  nextSpellConvokePermissions?: {
    controllerSeatId: number
    sourceCardId: string
    grantedAtTurnNumber: number
  }[]
  nextInstantSorcerySpellCopyPermissions?: {
    controllerSeatId: number
    sourceCardId: string
    sourceCardSnapshot: { id: string; name: string; type_line: string }
    grantedAtTurnNumber: number
  }[]
  nextSpellUncounterablePermissions?: {
    controllerSeatId: number
    sourceCardId: string
    grantedAtTurnNumber: number
  }[]
  previousTurnSpellCastCountsBySeatId?: Record<number, number>
  previousTurnActiveSeatId?: number
  creaturesDiedThisTurn?: number
  dayNight?: 'day' | 'night' | null
  provokeBlockRequirements?: { attackerCardId: string; blockerCardId: string; defendingSeatId: number }[]
  attackedCardIdsThisTurn?: string[]
  attackedCreatureEntriesThisTurn?: { cardId: string; seatId: number }[]
  boastedCardIdsThisTurn?: string[]
  combatDamageSeatIdsThisTurn?: number[]
  combatPhaseNumber?: number
  additionalCombatPhasesPending?: number
  nonlandPermanentLeftBattlefieldThisTurn?: boolean
  spellWarpedThisTurn?: boolean
  prowlDamageThisTurn?: { seatId: number; subtypes: string[]; changeling: boolean }[]
  unblockedAttackerSeatIdsThisTurn?: number[]
  firstDrawSeatIdsThisTurn?: number[]
  discardedCardIdsThisTurn?: string[]
  epicLockedSeatIds?: number[]
  epicSpells?: { seatId: number; spellObject: RulesStackObject }[]
  paradigmSpells?: { seatId: number; spellObject: RulesStackObject }[]
  pendingWardPayment?: PendingWardPayment | null
  // CR 116.2 special actions projected for client HUD / prompts:
  searchLockExemptions?: SearchLockExemptionAction[]
  pendingPayBeforeStepEffects?: PendingPayBeforeStepEffect[]
  guardianAngelActions?: GuardianAngelSpecialAction[]
  camouflageActiveThisTurn?: boolean
  camouflageSubmittedDefenderSeatIds?: number[]
  camouflagePendingDefenderSeatIds?: number[]
  peaceTalksActive?: boolean
  gameOver?: boolean
  winnerSeatId?: number | null
  subgameDepth?: number
  subgameSourceName?: string
  subgameStartingLife?: number
  subgameParentBoards?: {
    depth: number
    label: string
    sourceName: string
    turnNumber: number
    seats: {
      id: number
      playerName: string
      lifeTotal: number
      isEliminated: boolean
      poisonCounters: number
      ticketCounters: number
      handCount: number
      deckCount: number
      graveyardCount: number
      battlefieldCards: {
        id: string
        name: string
        type_line: string
        tapped: boolean
      }[]
    }[]
  }[]
  stack?: RulesStackObject[]
  continuousEffects?: ContinuousEffect[]
  replacementEffects?: ReplacementEffect[]
  nextEffectTimestamp?: number
  undoState?: UndoState
  planechaseEnabled?: boolean
  planechaseSharedDeck?: boolean
  planarDeckCount?: number
  planarControllerSeatId?: number | null
  planarDieRollsThisTurn?: number
  planarPlayerChoices?: Record<number, 'greenAnchor' | 'redWaterfall'>
  lastPlanarDieRoll?: {
    seatId: number
    face: 'planeswalk' | 'chaos' | 'blank'
    rolledFaces?: string[]
    ignoredFaces?: string[]
    rollNumber?: number
    isSpecialAction?: boolean
  } | null
  activePlanes?: {
    id: string
    name: string
    type_line: string
    oracle_text: string
    imageUrl?: string
    ownerSeatId?: number | null
    isPlaneCard?: boolean
    isPhenomenonCard?: boolean
  }[]
}

export type UndoState = {
  available: boolean
  seatId: number | null
  actionLabel: string | null
}

export type TableSnapshot = {
  seats: SeatSnapshot[]
  turnState: TurnState
}
