// Shared card, face, token, and zone-card snapshot types.

import type {
  KeywordCosts,
  LandActivatedAbility,
  LandEntryChoice,
  LandManaAbilityOption,
  ManaColor,
} from './card-abilities.ts'
import type {
  RulesKeywordAbilitySummary,
  RulesSpellSummary,
} from './card-rules.ts'

export type ScryfallCardFace = {
  name?: string
  type_line?: string
  cmc?: number
  mana_cost?: string
  colors?: string[]
  keywords?: string[]
  keywordValues?: Record<string, number>
  keywordCosts?: KeywordCosts
  loyalty?: string
  defense?: string
  oracle_text?: string
  power?: string
  toughness?: string
  produced_mana?: string[]
  image_uris?: { grid?: string; jpeg?: string; normal?: string }
}

export type CardFace = ScryfallCardFace

export type ScryfallRelatedCard = {
  id: string
  component: string
  name: string
  type_line: string
  uri: string
}

export type CardToken = {
  id: string
  name: string
  type_line: string
  scryfall_uri: string
  imageUrl?: string
  cmc?: number
  mana_cost?: string
  keywords?: string[]
  keywordValues?: Record<string, number>
  keywordCosts?: KeywordCosts
  loyalty?: string
  power?: string
  toughness?: string
  colors: string[]
  oracle_text?: string
  produced_mana?: string[]
  set?: string
  collector_number?: string
  backImageUrl?: string
  games?: string[]
  rarity?: string
}

export type ScryfallCard = {
  id?: string
  name: string
  type_line: string
  scryfall_uri: string
  all_parts?: ScryfallRelatedCard[]
  tokens?: CardToken[]
  cmc?: number
  mana_cost?: string
  colors?: string[]
  keywords?: string[]
  keywordValues?: Record<string, number>
  keywordCosts?: KeywordCosts
  loyalty?: string
  defense?: string
  produced_mana?: string[]
  power?: string
  toughness?: string
  oracle_text?: string
  startingIntensity?: number
  set?: string
  collector_number?: string
  backImageUrl?: string
  games?: string[]
  rarity?: string
  image_updated_at?: string
  image_uris?: { grid?: string; jpeg?: string; normal?: string }
  card_faces?: ScryfallCardFace[]
}

export type CardTypeTag = 'Land' | 'Creature' | 'Planeswalker' | 'Artifact' | 'Enchantment' | 'Instant' | 'Sorcery' | 'Battle'
export type CardTag = string

export type LibrarySearchCard = {
  id: string
  name: string
  type_line: string
  imageUrl: string
  defense?: string
  tags?: CardTag[]
  keywordValues?: Record<string, number>
  keywordCosts?: KeywordCosts
  card_faces?: ScryfallCardFace[]
}

export type DeckListEntry = {
  name: string
  quantity: number
  set?: string
  collectorNumber?: string
}

export type SavedDeckCard = {
  name: string
  type_line: string
  scryfall_uri: string
  imageUrl: string
  keywords?: string[]
  keywordValues?: Record<string, number>
  keywordCosts?: KeywordCosts
  cmc?: number
  mana_cost?: string
  loyalty?: string
  defense?: string
  backImageUrl?: string
  tags?: CardTag[]
  basicLandManaColor?: ManaColor
  landManaOptions?: ManaColor[]
  landManaAbilityOptions?: LandManaAbilityOption[]
  landRulesSupported?: boolean
  mayhemLandPlay?: boolean
  mayChooseNotToUntap?: boolean
  grimCaptainEscapePermission?: boolean
  grimCaptainEscapeGrantedTurnNumber?: number
  landEntryChoice?: LandEntryChoice
  landActivatedAbilities?: LandActivatedAbility[]
  produced_mana?: string[]
  tokens?: CardToken[]
  power?: string
  toughness?: string
  oracle_text?: string
  startingIntensity?: number
  card_faces?: ScryfallCardFace[]
  quantity?: number
}

export type SideboardCard = DeckListEntry & {
  type_line: string
  scryfall_uri: string
  imageUrl: string
  cmc?: number
  mana_cost?: string
  keywordValues?: Record<string, number>
  keywordCosts?: KeywordCosts
  backImageUrl?: string
  tags?: CardTag[]
  tokens?: CardToken[]
  loyalty?: string
  power?: string
  toughness?: string
}

export type ZoneCardSnapshot = {
  id: string
  // RV44: an exiled card these players may play because of a permanent they control.
  exilePlaySeatIds?: number[]
  exiledWithCardId?: string
  isSuspended?: boolean
  ownerSeatId?: number
  jumpStartUntilTurnNumber?: number
  ubaMaskPermissionTurnNumber?: number
  tabletPlayPermission?: {
    controllerSeatId: number
    grantedAtTurnNumber: number
  }
  // GP1: "you may cast this card from your graveyard this turn".
  graveyardCastPermission?: {
    controllerSeatId: number
    sourceCardId: string
    grantedAtTurnNumber: number
    exileInstead?: boolean
  }
  // MF3: the copy of a prepared permanent's spell.
  prepareCopy?: { sourceCardId: string }
  landImpulsePermission?: {
    controllerSeatId: number
    sourceCardId: string
    forgerFoundrySourceCardId?: string
    free?: boolean
    plotted?: boolean
    kind: 'play' | 'castInstantSorcery' | 'castNonland'
    duration: 'endOfCurrentTurn' | 'endOfNextTurn' | 'beginningOfNextTurn' | 'game' | 'untilYourNextEndStep'
    grantedAtTurnNumber: number
    grantedAfterEndStep?: boolean
  }
  airbendCastPermission?: {
    ownerSeatId: number
    sourceCardId: string
  }
  isHideawayFaceDown?: boolean
  hideawaySourceCardId?: string
  isHidden?: boolean
  isFlipped?: boolean
  isMorphedFaceDown?: boolean
  isDisguisedFaceDown?: boolean
  isManifestedFaceDown?: boolean
  isCloakedFaceDown?: boolean
  isIllusionaryMaskFaceDown?: boolean
  faceDown?: boolean
  name: string
  type_line: string
  scryfall_uri: string
  imageUrl: string
  keywords?: string[]
  colors?: string[]
  oracle_text?: string
  color_identity?: string[]
  keywordValues?: Record<string, number>
  keywordCosts?: KeywordCosts
  cmc?: number
  mana_cost?: string
  backImageUrl?: string
  defense?: string
  tags?: CardTag[]
  basicLandManaColor?: ManaColor
  landManaOptions?: ManaColor[]
  landManaAbilityOptions?: LandManaAbilityOption[]
  landRulesSupported?: boolean
  landFaceIndex?: number
  mayhemLandPlay?: boolean
  landEntryChoice?: LandEntryChoice
  landActivatedAbilities?: LandActivatedAbility[]
  produced_mana?: string[]
  tokens?: CardToken[]
  power?: string
  toughness?: string
  printedTypeLine?: string
  printedKeywords?: string[]
  derivedPower?: number
  derivedToughness?: number
  derivedCrewPower?: number
  derivedSaddlePower?: number
  derivedColors?: string[]
  abilitiesRemoved?: boolean
  isCommander?: boolean
  cantBeTargeted?: boolean
  shroudBypassedForViewer?: boolean
  wasCast?: boolean
  castTurnNumber?: number
  protections?: Array<string | Record<string, unknown>>
  protectionFromManaValueAtMost?: number
  hexproofFrom?: string[]
  cantBeTargetedBy?: Array<{
    opponentsOnly?: boolean
    only?: 'spells' | 'abilities'
    controllerSeatId?: number
    sourceCardId?: string
    sourceFilter?: Record<string, unknown>
  }>
  cantBeEquipped?: boolean
  cantCrew?: boolean
  activeEffects?: Array<{
    sourceCardId?: string
    sourceName: string
    description: string
    duration?: string
  }>
  powerModifier?: number
  toughnessModifier?: number
  showPowerToughness?: boolean
  isToken?: boolean
  isTransformed?: boolean
  startingIntensity?: number
  intensity?: number
  specializeFaceIndex?: number
  specializePending?: boolean
  forecastUsedTurnNumber?: number
  card_faces?: ScryfallCardFace[]
  isForetoldFaceDown?: boolean
  foretoldTurnNumber?: number
  foretoldBySeatId?: number
  timeCounters?: number
  finalityCounters?: number
  levelCounters?: number
  giftPromised?: boolean
  giftTargetSeatId?: number
  suspendInExile?: boolean
  suspendControllerSeatId?: number
  suspendReadyToCast?: boolean
  warpReadyTurnNumber?: number
  rulesSpell?: RulesSpellSummary
  rulesKeywordAbilities?: RulesKeywordAbilitySummary
  // Cycling the card's own text doesn't show the cost of (granted, {0}, life, sacrifice, hybrid).
  // `x`: the player chooses X ("Cycling {X}{1}{R}"). `granted`: a granted cycling beside the card's own.
  rulesCycling?: { label?: string; ability?: string; sacrifice?: string; x?: boolean; granted?: { label: string; ability: string } }
  // CR 116.2 Circling Vultures instant-speed self-discard special action.
  circlingVulturesDiscardSpecialAction?: boolean
}

// Backwards-compatible alias for zone card snapshots (hand, graveyard, exile, command, etc.).
export type HandCard = ZoneCardSnapshot

export type BattlefieldCard = {
  jumpStartUntilTurnNumber?: number
  ubaMaskPermissionTurnNumber?: number
  returnLinkedExileOnLeave?: boolean
  id: string
  ownerSeatId?: number
  name: string
  type_line: string
  scryfall_uri: string
  imageUrl: string
  keywords?: string[]
  keywordValues?: Record<string, number>
  keywordCosts?: KeywordCosts
  enteredTurnNumber?: number
  darksteelMonolithFreeCastTurnNumber?: number
  damageMarked?: number
  deathtouchDamageMarked?: boolean
  cmc?: number
  mana_cost?: string
  loyalty?: string
  defense?: string
  defenseCounters?: number
  showDefenseCounters?: boolean
  battleProtectorSeatId?: number
  backImageUrl?: string
  tags?: CardTag[]
  basicLandManaColor?: ManaColor
  landManaOptions?: ManaColor[]
  landManaAbilityOptions?: LandManaAbilityOption[]
  // PB1A: "add mana of any color" triggered as this permanent is tapped for mana, in order.
  triggeredManaColorChoices?: { colors: ManaColor[], amount: number }[]
  landRulesSupported?: boolean
  mayhemLandPlay?: boolean
  mayChooseNotToUntap?: boolean
  landEntryChoice?: LandEntryChoice
  landActivatedAbilities?: LandActivatedAbility[]
  produced_mana?: string[]
  tokens?: CardToken[]
  power?: string
  toughness?: string
  printedTypeLine?: string
  printedKeywords?: string[]
  derivedPower?: number
  derivedToughness?: number
  derivedCrewPower?: number
  derivedSaddlePower?: number
  derivedColors?: string[]
  abilitiesRemoved?: boolean
  isCommander?: boolean
  cantBeTargeted?: boolean
  shroudBypassedForViewer?: boolean
  wasCast?: boolean
  castTurnNumber?: number
  protections?: Array<string | Record<string, unknown>>
  protectionFromManaValueAtMost?: number
  hexproofFrom?: string[]
  cantBeTargetedBy?: Array<{
    opponentsOnly?: boolean
    only?: 'spells' | 'abilities'
    controllerSeatId?: number
    sourceCardId?: string
    sourceFilter?: Record<string, unknown>
  }>
  cantBeEquipped?: boolean
  cantCrew?: boolean
  activeEffects?: Array<{
    sourceCardId?: string
    sourceName: string
    description: string
    duration?: string
  }>
  powerModifier?: number
  toughnessModifier?: number
  showPowerToughness?: boolean
  colors?: string[]
  oracle_text?: string
  startingIntensity?: number
  intensity?: number
  specializeFaceIndex?: number
  specializePending?: boolean
  nameStickers?: { text: string; ticketCost: number }[]
  augmentStack?: ZoneCardSnapshot[]
  conspiracyAgenda?: { type: 'hidden' | 'double'; chosenNames?: string[]; revealed: boolean }
  card_faces?: ScryfallCardFace[]
  dungeonRoom?: number
  dungeonCompleted?: boolean
  unlockedRoomDoors?: number[]
  isToken?: boolean
  prepared?: boolean
  plusOneCounters?: number
  indestructibleCounters?: number
  permanentSubtypes?: string[]
  shieldCounters?: number
  shadowCounters?: number
  counters?: Record<string, number>
  storageCounters?: number
  minusOneCounters?: number
  showPlusOneCounters?: boolean
  isRenowned?: boolean
  isMonstrous?: boolean
  numberCounter?: number
  showNumberCounter?: boolean
  fadeCounters?: number
  timeCounters?: number
  impendingUntilCounterless?: boolean
  pairedCardId?: string
  cipherEncodedCardId?: string
  championedCardId?: string
  hideawayCardId?: string
  doubleTeamed?: boolean
  championedByCardId?: string
  isHideawayFaceDown?: boolean
  hideawaySourceCardId?: string
  isHidden?: boolean
  hauntsCardId?: string
  ageCounters?: number
  chargeCounters?: number
  miningCounters?: number
  chosenLandName?: string
  lastNotedManaType?: ManaColor
  hatchlingCounters?: number
  depletionCounters?: number
  luckCounters?: number
  returnAtNextUntap?: boolean
  doesNotUntapWhileSourceTappedCardIds?: string[]
  cantBeBlockedBySeatIdsUntilTurn?: { turnNumber: number; seatIds: number[] }
  blockingRestrictionUntilTurn?: {
    turnNumber: number
    restriction: 'onlySubtype' | 'notSubtype'
    subtype: string
  }
  rainbowValeControlTransferAtEndStep?: boolean
  rainbowValeControlTransferControllerSeatId?: number
  loreCounters?: number
  levelCounters?: number
  /** A Class's level (716.2): a designation of this object, not a counter; none recorded is level 1. */
  classLevel?: { level: number; cardId: string; exits: number }
  battlefieldExits?: number
  giftPromised?: boolean
  giftTargetSeatId?: number
  saddledTurnNumber?: number
  warpExileTurnNumber?: number
  isCaseSolved?: boolean
  enlistPowerBonus?: number
  isFlipped?: boolean
  faceDownIdentityVisible?: boolean
  peekName?: string
  peekImageUrl?: string
  peekOracleText?: string
  peekManaCost?: string
  peekTypeLine?: string
  turnFaceUpCost?: unknown
  isMorphedFaceDown?: boolean
  isDisguisedFaceDown?: boolean
  isCloakedFaceDown?: boolean
  isManifestedFaceDown?: boolean
  isCybershipCybermanFaceDown?: boolean
  goldenArgosyReturnAtNextEndStep?: boolean
  goldenArgosyReturnControllerSeatId?: number
  goldenArgosySourceCardId?: string
  goldenArgosySourceName?: string
  exhaustUsedAbilityIndexes?: number[]
  isForetoldFaceDown?: boolean
  foretoldTurnNumber?: number
  foretoldBySeatId?: number
  isTransformed?: boolean
  attachedToCardId?: string
  // AP1: the player an Aura with "Enchant player" is attached to.
  attachedToSeatId?: number
  attachedPowerBonus?: number
  attachedToughnessBonus?: number
  isCrewedThisTurn?: boolean
  crewedByAssassinTurnNumber?: number
  crewedByCardIdsThisTurn?: string[]
  crewActivatedTurnNumber?: number
  herdHeirloomCombatDrawUntilTurnNumber?: number
  herdHeirloomCombatDrawCount?: number
  sokenzanHasteUntilTurnEnd?: boolean
  rotation?: number
  rulesKeywordAbilities?: RulesKeywordAbilitySummary
  stickers?: CardSticker[]
  attractionLights?: number[]
  visitedThisTurn?: boolean
  myraImprintedCardId?: string
  myraImprintedCardName?: string
  sprocket?: number
  augmentedByNames?: string[]
  x: number
  y: number
}

export type CardSticker = {
  id: string
  sheetName: string
  kind: 'name' | 'ability' | 'pt' | 'art'
  text: string
  cost: number
  timestamp: number
  position?: number
  power?: number
  toughness?: number
  abilityIndex?: number
}
