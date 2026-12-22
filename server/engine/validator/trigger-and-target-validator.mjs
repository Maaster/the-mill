// Triggered-ability, target-requirement, modal, and effect-program validation for card-script definitions.

import { validProgramInstruction } from '../index.mjs'
import { CONDITION, QUANTITY } from '../quantities.mjs'
import { OBJECT_FILTER, PLAYER_FILTER } from '../filters.mjs'
import { TRIGGER_FAMILIES } from '../trigger-families/index.mjs'
import { DEFINITION_FIELD_EXTENSIONS } from '../card-script-fields/index.mjs'
import { modesAtRandomError, spellOrPermanentError } from '../modal-and-spell-targets.mjs'
import { validManaCost } from './spell-and-cost-validator.mjs'

// Target requirements (rules-targeting isLegalTarget). Flags must be true;
// type arrays contain known spell card types; numeric bounds are small integers.
const TARGET_SLOT_FIELDS = new Set(['cardId', 'seatId', 'stackObjectId'])
const SPELL_CARD_TYPES = new Set([
  'Artifact', 'Battle', 'Creature', 'Enchantment', 'Instant', 'Land', 'Planeswalker', 'Sorcery',
])
const TARGET_FLAGS = new Set([
  'requireCreature', 'requirePermanent', 'requirePlayer', 'requireLand', 'requireArtifact', 'requireEnchantment',
  'requirePlaneswalker', 'requireBattle', 'requireNonlandPermanent', 'requireArtifactOrEnchantment', 'requireCreatureOrPlaneswalker',
  'requireArtifactOrCreature', 'requireArtifactOrLand', 'requireCreatureOrEnchantment', 'requireController',
  'requireOpponent', 'requireOpponentControlled', 'requireNonblack', 'requireNonartifact', 'requireTapped', 'requireUntapped',
  'requireAttacking', 'requireBlocking', 'requireAttackingOrBlocking', 'requireNonFlying', 'requireToken',
  'requireNonToken', 'requireAnyDamageTarget', 'requireInstantOrSorcery', 'requireNoncreatureSpell', 'requireCreatureSpell',
  'requireCreatureOrPlaneswalkerSpell', 'requireInstantOrAuraTargetingControllerPermanent', 'requirePermanentCard',
  'requireCreatureOrArtifact', 'requireLegendarySpell', 'excludeSourceCard', 'requireNonbasicLand', 'requireNoncreature',
  'playerWhereAtActivationOnly',
  'requireSnow', 'requireArtifactCreatureOrLand', 'requireCreatureOrVehicle', 'requireEquipment', 'requireArtifactCreature',
  'requireOwner', 'requireLegendary', 'requireNonlegendary', 'requireSorcery', 'requireCreatureOrLand',
  'requireArtifactEnchantmentOrLand',
  // TP1: a paired second target that isn't the first ("another target creature").
  'requireDifferentTarget',
  // CT1: a spell or ability with a single target (stack targets only).
  'requireSingleTarget',
  // P6.3E: exile, suspended, loyalty-relative, corrupted, opponent-chooses, and random target flags.
  'requireFaceUp', 'requireSuspended', 'requireExiledWithSourceCard', 'requireManaValueLessThanSourceLoyalty',
  'requireCorruptedOpponent', 'opponentChooses', 'randomTarget',
  // P6.4E: active opponent, defending player controlled, has targets, not targeted by same name, has counter.
  'requireActiveOpponent', 'requireDefendingPlayerControlled', 'requireHasTargets',
  'requireNotTargetedBySameName', 'requireHasCounter',
  // P6.4C: loyalty ability targeting (Verdant Command) & blocking/blocked by source (Lesser Werewolf).
  'requireLoyaltyAbility', 'requireBlockingOrBlockedBySource',
  // P6.4A: event-relative targeting flags (Lucy MacLean, Echoing Assault, Harness the Storm).
  'excludeEventController', 'requireAttackingDefenderFromEvent', 'requireSameNameAsEventCard',
  // P6.4B: colorless ability source, non-hand spell, uncast spell, mana-value-less-than-X target flags.
  'requireAbilitySourceColorless', 'requireNotCastFromOwnersHand', 'requireNotCast', 'requireManaValueLessThanX',
  // P6.5C: stack/graveyard/left-opponent target flags (Consign to Memory, Peregrine Dynamo, Radiant Performer, Radiate, Reenact the Crime, Barroom Brawl).
  'requireTriggeredAbilityOrColorlessSpell', 'requireFromOtherLegendaryNonCommander', 'requireTargetsSinglePermanentOrPlayer',
  'requireEnteredGraveyardThisTurn', 'requireLeftOpponentControlled',
  // P6.5A: Chef's Kiss, Dazzling Beauty, Premature Burial, Fire and Brimstone, Curse of Surveillance.
  'requireSinglePermanentOrPlayerTarget', 'requireUnblocked', 'requireEnteredSinceLastTurnEnded',
  'requirePlayerAttackedThisTurn', 'excludeEnchantedPlayer',
  // P6.5B: event-relative mana value & excludeEventCard target flags.
  'requireManaValueLessThanEventCard', 'requireManaValueAtMostEventCounters', 'excludeEventCard', 'requireManaValueAtMostFirstTarget',
  // P6.5E: graveyard-cast spell, equal toughness, MV <= total counters, same controller as first target, target-seat graveyard.
  'requireCastFromGraveyard', 'equalToughness', 'requireManaValueAtMostTotalCountersYouControl',
  'requireSameControllerAsFirstTarget', 'requireInTargetSeatGraveyard',
])
// The stack kinds a stack target may be (rules-targeting `requireStackKinds`).
const STACK_KINDS = new Set(['spell', 'activatedAbility', 'triggeredAbility'])
const TARGET_BOUNDS = new Set(['minTargets', 'maxTargets', 'maxTotalPower', 'requirePowerAtLeast', 'requirePowerAtMost', 'requireToughnessAtLeast',
  'requireToughnessAtMost', 'requireManaValueAtMost', 'requireManaValueAtLeast'])
const SPELL_COLOR_CODES = new Set(['W', 'U', 'B', 'R', 'G'])
const ABILITY_SOURCE_TYPES = new Set(['Artifact', 'Creature', 'Enchantment', 'Land', 'ArtifactOrEnchantment'])
const SPELL_TARGETING = new Set(['you', 'player', 'creature', 'creatureYouControl', 'permanentYouControl',
  'youOrPermanentYouControl', 'enchantment', 'source', 'landYouControl', 'youOrCreatureYouControl', 'artifactOrCreatureYouControl'])

// `condition`: an intervening "if" (603.4), checked when the ability triggers and
// again as it resolves. `triggerCondition`: part of the trigger event itself
// ("whenever this and at least two other creatures attack"), checked only when
// it triggers.
// `damage` (trigger damageDealt, T2): { combat?, conditions }, the damage
// conditions of rules-state matchesDamageConditions.
// `grantedToAttached`: an Aura's or Equipment's grant ("enchanted creature has
// 'whenever this creature attacks, ...'"); its controller is the attached
// creature's controller (GT1).
// `eventCondition` (RW3): { bindings, condition }, a condition over the event (its
// card, player or amount, as an effect program's `bindings` name them), checked as
// the ability triggers: "if that player has no cards in hand", "if at least four
// mana was spent to cast it". An "if" the ability checks again stays in its program too.
// `modesNotChosen` (EK1): 'turn' or 'game', "choose one that hasn't been
// chosen [this turn]" on a modal trigger.
const TRIGGERED_FIELDS = new Set(['kind', 'trigger', 'condition', 'triggerCondition', 'targets', 'effect', 'oncePerTurn', 'maxPerTurn', 'onlyOncePerObject', 'modes', 'damage',
  'modesNotChosen', 'eventCondition', 'ward', 'cumulativeUpkeep', 'modeCount', 'modesAtRandom',
  'grantedToAttached', 'zone', ...TRIGGER_FAMILIES.map((family) => family.field)])

const TRIGGERS = new Set(['stateCondition', 'eachUpkeep', 'opponentUpkeep', 'damageDealt', 'damagePreventedToYou', 'selfEnters', 'selfEntersCast', 'selfEntersCastFromHand', 'selfEntersFromGraveyard', 'selfEntersFromYourGraveyard', 'youFullyUnlockRoom',
  // TF3 (round 29): "When you unlock this door" (a Room door's own; generated/merge.mjs adds the door).
  'unlockThisDoor', 'selfDefeated', 'selfDies', 'selfPutIntoGraveyard', 'selfAttacks', 'selfAttacksPlayer',
  'youControlCreatureAttacks', 'youControlCreatureAttacksAlone', 'youControlCreatureAttacksPlayerAlone', 'selfBlocks',
  'selfBecomesBlocked', 'selfBecomesTapped', 'selfBecomesUntapped', 'selfLeavesBattlefield', 'selfBecomesMonstrous', 'selfTransforms', 'selfMutates', 'creatureYouControlMutates', 'attachedCreatureAttacks',
  // TF1
  'attachedCreatureBecomesTapped', 'attachedCreatureBlocks', 'attachedCreatureBecomesBlocked',
  // TF2
  'youCastKickedSpell',
  // TF4
  'opponentCreatureBecomesTapped',
  // TF5
  'anyPermanentTurnedFaceUp',
  // TF6
  'creaturesAttackYou', 'selfDiscardedByOpponent',
  // SB5
  'selfDiscarded', 'opponentDrawsSecondCardEachTurn',
  // CW7: "when this creature is turned face up".
  'selfTurnedFaceUp',
  'youManifestDread',
  'yourUpkeep', 'yourEndStep', 'eachEndStep',
  'youDeclareAttackers', 'opponentDeclaresAttackers', 'anyPlayerDeclaresAttackers', 'yourBeginCombat', 'selfEndOfCombat', 'eachEndOfCombat',
  // "Whenever a player (you, an opponent) taps a land for mana" (TR2).
  'anyPlayerTapsLandForMana', 'youTapLandForMana', 'opponentTapsLandForMana',
  'youDrawCard', 'youCastCreatureSpell', 'opponentCastsCreatureSpell', 'anyPlayerCastsCreatureSpell',
  'youGainLife',
  'youCastSpiritOrArcaneSpell', 'opponentCastsSpiritOrArcaneSpell',
  'youCastInstantOrSorcery', 'opponentCastsInstantOrSorcery', 'anyPlayerCastsInstantOrSorcery',
  'youCastNoncreatureSpell', 'opponentCastsNoncreatureSpell', 'anyPlayerCastsNoncreatureSpell',
  'youCastAnySpell', 'opponentCastsAnySpell', 'anyPlayerCastsAnySpell',
  'youCastSpellTargetingSelf', 'spellYouControlTargetsSelf', 'anySpellOrAbilityTargetsSelf', 'youControlSpellOrAbilityTargetsSelf',
  'opponentControlsSpellOrAbilityTargetsSelf', 'opponentSpellTargetsSelf',
  'anySpellOrAbilityTargetsAttachedCreature', 'youControlAbilityTargetsAny', 'anySpellOrAbilityTargetsAny',
  'selfCombatDamagesPlayer', 'selfDamagesPlayer', 'selfIsDamaged', 'sourceDamagesSelf', 'creatureYouControlIsDamaged',
  'opponentCreatureIsDamaged', 'creatureYouControlCombatDamagesPlayer',
  'creatureYouControlDamagesPlayer', 'selfCombatDamagesCreature', 'selfDamagesCreature',
  'selfCombatDamagesOpponent', 'selfDamagesOpponent', 'creatureYouControlCombatDamagesOpponent',
  'anyCreatureCombatDamagesOpponent',
  'attachedCreatureCombatDamagesOpponent', 'attachedCreatureDamagesOpponent',
  'creatureCombatDamagesController', 'creatureDamagesController', 'attachedCreatureCombatDamagesPlayer',
  'attachedCreatureDamagesPlayer', 'attachedCreatureCombatDamagesCreature', 'attachedCreatureDamagesCreature',
  'sliverCombatDamagesPlayer', 'sliverCombatDamagesCreature', 'goblinCombatDamagesPlayer',
  'dwarfYouControlCombatDamagesPlayer', 'knightYouControlCombatDamagesPlayer',
  'tyranidYouControlCombatDamagesPlayer',
  'vampireYouControlCombatDamagesPlayer', 'warriorYouControlCombatDamagesPlayer',
  'merfolkYouControlCombatDamagesPlayer', 'griffinYouControlCombatDamagesPlayer',
  'dinosaurYouControlCombatDamagesPlayer', 'assassinYouControlCombatDamagesPlayer',
  'artifactCreatureYouControlCombatDamagesPlayer', 'landfall', 'selfOrAnotherAllyEnters', 'anotherCreatureEnters',
  'artifactYouControlEnters', 'enchantmentYouControlEnters', 'creatureYouControlEnters', 'selfUnblocked',
  'youCastEnchantmentSpell', 'youCastArtifactSpell', 'youCastSecondSpellEachTurn', 'youScry', 'youSurveil', 'youSurveilFirstTimeEachTurn', 'youGainLifeFirstTimeEachTurn', 'youGainLifeFirstTimeYourTurn',
  // TH3
  'youLoseLife', 'youLoseLifeFirstTimeEachTurn', 'opponentLosesLife', 'opponentLosesLifeFirstTimeTheirTurn', 'anyPlayerLosesLifeYourTurn',
  // TRK (CR 700.17)
  'youFaceDilemma',
  // TH4
  'creatureBlocks', 'creatureYouControlBlocks', 'youDrawThirdCardEachTurn', 'youDrawFifthCardEachTurn', 'youDrawFirstCardEachTurn',
  // TT2
  'selfDiesIntoYourGraveyard', 'selfSaddlesMount', 'selfBecomesSaddled', 'selfDiesWithoutTimeCounters', 'selfDiesAsCreature', 'creatureOpponentOwnsDies', 'permanentYouControlTurnedFaceUp', 'selfCrewsVehicle',
  // TT5
  'youProliferate',
  // TT6
  'opponentCreatureBecomesTappedNotAttacking',
  // TH6
  'youRollDice', 'chaosEnsues', 'planeswalkedTo', 'planeswalkedAway', 'planarDieRolled', 'planarDieRolledBlank', 'creatureYouControlExplores', 'anotherCreatureEntersAnyController',
  'creatureYouControlDies', 'nontokenCreatureYouControlDies', 'anyCreatureDies', 'creatureOpponentControlsDies',
  // Trigger families with their own data field (trigger-families/).
  ...TRIGGER_FAMILIES.map((family) => family.trigger),
  // PH1: phase triggers.
  'yourPostcombatMain', 'opponentEndStep', 'enchantedControllerUpkeep', 'enchantedControllerEndStep',
  'selfAttacksAlone', 'dragonYouControlAttacks', 'youDiscardCard', 'anotherArtifactYouControlEnters',
  'opponentDrawsCard', 'eachBeginCombat', 'youDrawSecondCardEachTurn', 'selfCycled', 'anyPlayerCyclesCard',
  // KE4: "Whenever you cycle a card".
  'youCycleCard',
  // TV2
  'anyPlayerDrawsCard',
  // TV4
  'selfAttacksFirstTimeEachTurn',
  // V14: opponent draws on another player's turn; any player loses the game.
  'opponentDrawsCardNotYourTurn', 'playerLosesGame',
  // TV6
  'opponentDrawsCardExceptFirstInDrawStep',
  'youDrawFirstCardInDrawStep',
  'opponentShufflesLibrary',
  'opponentCausesLandPutIntoYourGraveyardFromBattlefield',
  // TV5
  'opponentDrawStep', 'opponentBeginCombat', 'youCopyInstantOrSorcery', 'opponentCopiesInstantOrSorcery',
  'opponentDiscardsCard', 'youCastSpellManaValue4OrMore', 'youCastSpellManaValue5OrMore', 'dragonYouControlEnters',
  'youCastOrCopyInstantOrSorcery', 'yourPrecombatMain', 'eachPrecombatMain', 'yourDrawStep', 'eachDrawStep',
  'youCastSpellNotFromHand', 'samuraiOrWarriorYouControlAttacksAlone', 'youCastElfSpell', 'youCastMulticoloredSpell', 'opponentCastsMulticoloredSpell', 'youCastColorlessSpell',
  'selfCast', 'youCastHistoricSpell', 'youCastAuraSpell', 'youCastMerfolkSpell', 'youCastInstantSpell', 'opponentCastsArtifactSpell',
  'anyPlayerCastsArtifactSpell',
  ...['White', 'Blue', 'Black', 'Red', 'Green'].flatMap((color) =>
    [`youCast${color}Spell`, `opponentCasts${color}Spell`, `anyPlayerCasts${color}Spell`])])

for (const extension of DEFINITION_FIELD_EXTENSIONS) {
  for (const name of extension.triggers ?? []) TRIGGERS.add(name)
}

function validTargetRequirement(key, value) {
  if (TARGET_SLOT_FIELDS.has(key)) return true
  // An engine object filter the targeted card must match (rules-targeting).
  if (key === 'where') return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length > 0 && OBJECT_FILTER.check(value, 'where') === null
  // B10: an engine player filter the targeted player must match (Wicked Akuba, Hope of Ghirapur, Needle Drop).
  if (key === 'playerWhere') return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length > 0 && PLAYER_FILTER.check(value, 'playerWhere') === null
  // O13R: a card in exile ('where' filters it: "an exiled card with flashback").
  if (key === 'zone') return ['stack', 'graveyard', 'exile', 'battlefieldOrExile', 'graveyardOrExile', 'battlefieldOrGraveyard', 'stackOrBattlefieldOrGraveyard'].includes(value)
  if (key === 'battlefieldWhere' || key === 'exileWhere' || key === 'graveyardWhere') {
    return value !== null && typeof value === 'object' && !Array.isArray(value) && OBJECT_FILTER.check(value, key) === null
  }
  if (key === 'requireExileOwnerSeatId') return value === 'defendingSeatId' || value === 'eventSeatId' || value === 'eventTargetSeatId'
  if (key === 'requireGraveyardOwnerSeatId') return value === 'defendingSeatId' || value === 'eventSeatId' || value === 'eventTargetSeatId' || value === 'eventTargetSeat'
  if (key === 'requirePowerAtMostBound') return typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(value)
  if (TARGET_FLAGS.has(key)) return value === true
  if (key === 'requireAnySpellType') return Array.isArray(value) && value.length > 0 && value.length <= SPELL_CARD_TYPES.size
    && new Set(value).size === value.length && value.every((type) => SPELL_CARD_TYPES.has(type))
  if (key === 'requireSpellColor' || key === 'requireColor' || key === 'requireNotColor') return SPELL_COLOR_CODES.has(value)
  if (key === 'requireStackKinds') return Array.isArray(value) && value.length > 0 && value.length <= STACK_KINDS.size
    && new Set(value).size === value.length && value.every((kind) => STACK_KINDS.has(kind))
  if (key === 'maxTargets') return Number.isSafeInteger(value) && value >= 0 && value <= 100
  if (key === 'divideAmount') {
    return value === 'X'
      || (Number.isSafeInteger(value) && value >= 0 && value <= 999)
      || (value !== null && typeof value === 'object' && !Array.isArray(value) && QUANTITY.check(value, key) === null)
  }
  if (TARGET_BOUNDS.has(key)) return Number.isSafeInteger(value) && value >= 0 && value <= 99
  // "X target ..." (exactly X) and "up to X target ..." (XT1).
  if (key === 'xTargets') return value === 'exactly' || value === 'upTo'
  // UX1: "up to X target ..." with X a quantity counted as the targets are chosen.
  if (key === 'maxTargetsCount') return QUANTITY.check(value, key) === null
  // O20B: with `maxTargetsCount`, the count is exact ("another target for each time this spell was kicked"): at least that many targets.
  if (key === 'exactTargetsCount') return value === true
  // "For each opponent, up to one target ... that player controls" (OE1).
  // 'each' (triggered abilities): a target for every player who controls a legal one, no "up to".
  if (key === 'onePerController') return value === true || value === 'each'
  // PRE45: "controlled by different players", beside onePerController.
  if (key === 'differentControllers' || key === 'mutualController') return value === true
  // "Up to three target cards from a single graveyard" (ZP2).
  if (key === 'sameController') return value === true
  // B5 target groups (engine/target-groups.mjs): a target tied to the player of another target slot, and "with different names".
  if (key === 'requireControllerSlot' || key === 'requireOwnerSlot' || key === 'requireOtherControllerSlot') return ['targetCard', 'secondTargetCard', 'targetSeat', 'secondTargetSeat'].includes(value)
  if (key === 'differentNames' || key === 'differentManaValues' || key === 'differentCardTypes' || key === 'requireManaValueAtMostX' || key === 'requireManaValueEqualToX' || key === 'requireManaValueEqualToXPlusOne' || key === 'targetGroup') return value === true
  // GT3: "up to three target creature cards with total mana value 3 or less".
  if (key === 'maxTotalManaValue') return Number.isSafeInteger(value) && value >= 0 && value <= 99
  // A13: "any number of target creature cards with total power 10 or less".
  if (key === 'maxTotalPower') return Number.isSafeInteger(value) && value >= 0 && value <= 99
  // GT5: "If this spell was kicked, instead ... two target ...": the count when kicked.
  // SV2: or none or one ("If this spell was kicked, it also deals 4 damage to
  // target player": a target chosen only when kicked).
  if (key === 'kickedTargets') return Number.isSafeInteger(value) && value >= 0 && value <= 99
  // CC1: the least number when paid, if it isn't exactly that many ("any number of target creatures").
  if (key === 'kickedMinTargets') return Number.isSafeInteger(value) && value >= 0 && value <= 8
  if (key === 'requireKeyword') return typeof value === 'string' && /^[A-Za-z][A-Za-z -]{0,39}$/.test(value)
  if (key === 'requireSubtype') return typeof value === 'string' && /^[A-Z][A-Za-z'-]{0,29}$/.test(value)
  if (key === 'requireLandGraveyardFilter') return value === 'land'
  // MK1: "target creature defending player controls" on an attack trigger
  // (the instruction's defendingSeatId, filled from the event).
  if (key === 'requireControllerSeatId') return value === 'defendingSeatId'
  if (key === 'requirePlaneswalkerOrProtectedBattleSeatId') return value === 'defendingSeatId'
  // B26: the player who chooses a triggered ability's target (engine/b26-loops-divided-choosers.mjs).
  if (key === 'requireChooser') return value === 'eventSeat' || value === 'defendingSeat' || value === 'opponent'
  if (key === 'requireChooserOpponent') return value === true
  // B26: "distribute up to N" (rules-trigger-targets: the shares add up to N or less).
  // RV45: "divided among up to N targets": no target may be chosen (115.6).
  if (key === 'divideUpTo' || key === 'divideAmongUpTo') return value === true
  // B26: "with total mana value X or less" with X a quantity counted as the targets are chosen.
  if (key === 'maxTotalManaValueCount') return QUANTITY.check(value, key) === null
  if (key === 'requireChooserCondition') return value !== null && typeof value === 'object' && !Array.isArray(value) && CONDITION.check(value, key) === null
  // ZC20: "exile target card from defending player's / that player's graveyard"
  // on an attack or combat-damage trigger (handled in requireGraveyardOwnerSeatId above).
  // "Counter target spell that targets ..." (rules-targeting SPELL_TARGETING_FORMS).
  if (key === 'requireSpellTargeting') return SPELL_TARGETING.has(value)
  // B17: what a spell or ability (activated or triggered too) targets (rules-targeting.mjs SPELL_TARGETING_FORMS).
  if (key === 'requireStackTargeting') return SPELL_TARGETING.has(value)
  // TG7 / A5E: "counter target activated ability from an artifact/creature/enchantment/land source".
  if (key === 'requireAbilitySourceType') return ABILITY_SOURCE_TYPES.has(value)
    || Array.isArray(value) && value.length > 0 && value.length <= ABILITY_SOURCE_TYPES.size && value.every((entry) => ABILITY_SOURCE_TYPES.has(entry))
  // RV37: "from an artifact, creature, enchantment, or land" (permanent only, CR 109.2).
  if (key === 'requireAbilitySourcePermanent') return value === true
  // F2: "from a noncreature source" (e.g. Dissonant Wave).
  if (key === 'requireAbilitySourceNoncreature') return value === true
  // P6.2D: "other than that permanent" on a damage trigger (Toralf, God of Fury).
  if (key === 'excludeCardId') return value === 'eventCard' || value === 'eventTargetCard'
  if (key === 'requireCastOrderThisTurn') return Number.isSafeInteger(value) && value >= 1 && value <= 20
  if (key === 'maxManaValueWatcher') return value === 'lifeLostThisTurn'
  return false
}

export function targetsError(path, targets) {
  if (targets === undefined) return null
  if (!Array.isArray(targets) || targets.length > 8) return `${path}.targets: expected at most 8 targets`
  for (const [targetIndex, target] of targets.entries()) {
    if (!target || typeof target !== 'object' || Array.isArray(target)
      || (target.cardId !== 'targetCard' && target.cardId !== 'secondTargetCard' && target.cardId !== 'thirdTargetCard' && target.cardId !== 'fourthTargetCard' && target.cardId !== 'fifthTargetCard'
        && target.seatId !== 'targetSeat' && target.seatId !== 'secondTargetSeat' && target.seatId !== 'thirdTargetSeat'
        && target.stackObjectId !== 'targetStackObjectId')
      || (target.cardId !== undefined && target.stackObjectId !== undefined && target.orSpell === undefined)
      // B25: a spell-or-permanent target (engine/b25-targeting-modal.mjs).
      || spellOrPermanentError(target, validTargetRequirement) !== null
      || Object.entries(target).some(([key, value]) => key !== 'orSpell' && !validTargetRequirement(key, value))) {
      return `${path}.targets[${targetIndex}]: invalid target declaration`
    }
    if ((target.requireSpellColor !== undefined || target.requireStackKinds !== undefined
      || target.requireLegendarySpell !== undefined
      || target.requireInstantOrAuraTargetingControllerPermanent !== undefined
      || target.requireSpellTargeting !== undefined || target.requireSingleTarget !== undefined
      || target.requireStackTargeting !== undefined
      || target.requireAbilitySourceType !== undefined
      || target.requireAbilitySourcePermanent !== undefined
      || target.requireAbilitySourceNoncreature !== undefined)
      && (target.stackObjectId !== 'targetStackObjectId' || target.zone !== 'stack')) {
      return `${path}.targets[${targetIndex}]: invalid target declaration`
    }
  }
  return null
}

export function modesError(path, ability) {
  if (!['spell', 'triggered', 'chapter', 'activated'].includes(ability.kind) || !Array.isArray(ability.modes) || ability.modes.length < 2 || ability.modes.length > 8
    || ability.targets !== undefined || !Array.isArray(ability.effect) || ability.effect.length !== 0) {
    return `${path}.modes: expected 2-8 modes and no spell-level targets or effect`
  }
  if (ability.spree !== undefined && (ability.spree !== true || !ability.modes.every((mode) => validManaCost(mode.cost)))) return `${path}.spree: expected a cost on every mode`
  // B29: Tiered ("choose one additional cost"): a cost on every mode, exactly one mode chosen (`modeCount` 1, rules-casting).
  if (ability.tiered !== undefined && (ability.tiered !== true || ability.spree !== undefined || ability.modeCount?.min !== 1 || ability.modeCount?.max !== 1
    || !ability.modes.every((mode) => validManaCost(mode.cost)))) return `${path}.tiered: expected a cost on every mode`
  if (ability.modeCount !== undefined) {
    const { min, max, moreIf, repeat, differentPlayers, optional, maxFromEventX, ...rest } = ability.modeCount ?? {}
    if (maxFromEventX !== undefined && (maxFromEventX !== true || ability.kind !== 'triggered')) {
      return `${path}.modeCount: invalid maxFromEventX`
    }
    // B5: "Each mode must target a different player" (a trigger's mode count).
    if ((differentPlayers !== undefined || optional !== undefined) && (![undefined, true].includes(differentPlayers) || ![undefined, true].includes(optional)
      || ability.kind !== 'triggered')) return `${path}.modeCount: invalid differentPlayers or optional`
    // CM2: "You may choose the same mode more than once": up to ten choices.
    if (repeat !== undefined && (repeat !== true || moreIf !== undefined)) return `${path}.modeCount: invalid repeat`
    if (Object.keys(rest).length > 0 || !Number.isSafeInteger(min) || !Number.isSafeInteger(max)
      || min < 0 || min > max || max < 1 || max > (repeat ? 10 : ability.modes.length)) return `${path}.modeCount: invalid mode count`
    // CC1: "If you control a commander as you cast this spell, you may choose both."
    // B5: `min` too ("If this spell's additional cost was paid, choose both instead": exactly that many).
    if (moreIf !== undefined && (!moreIf || typeof moreIf !== 'object' || Object.keys(moreIf).some((key) => !['condition', 'max', 'min'].includes(key))
      || moreIf.min !== undefined && (!Number.isSafeInteger(moreIf.min) || moreIf.min < min || moreIf.min > moreIf.max)
      || !Number.isSafeInteger(moreIf.max) || moreIf.max <= max || moreIf.max > ability.modes.length
      || CONDITION.check(moreIf.condition, `${path}.modeCount.moreIf.condition`) !== null)) return `${path}.modeCount: invalid conditional mode count`
  }
  for (const [index, mode] of ability.modes.entries()) {
    const modePath = `${path}.modes[${index}]`
    if (!mode || Object.keys(mode).some((key) => !['label', 'targets', 'effect', ...(ability.kind === 'triggered' ? ['condition'] : []), ...(ability.spree || ability.tiered ? ['cost'] : []), ...(ability.pawprintBudget !== undefined ? ['pawprintCost', 'pawprints'] : [])].includes(key))
      || typeof mode.label !== 'string' || !mode.label || mode.label.length > 300) return `${modePath}: invalid mode`
    if (mode.condition !== undefined) {
      const condError = CONDITION.check(mode.condition, `${modePath}.condition`)
      if (condError) return condError
    }
    if (Array.isArray(mode.targets) && mode.targets.length > 2) return `${modePath}.targets: at most two targets`
    const problem = targetsError(modePath, mode.targets) ?? effectError(modePath, mode.effect)
    if (problem) return problem
  }
  return null
}

export function effectError(path, effect) {
  if (!Array.isArray(effect) || effect.length < 1) return `${path}.effect: expected effect instructions`
  for (const [instructionIndex, instruction] of effect.entries()) {
    if (!validProgramInstruction(instruction)) return `${path}.effect[${instructionIndex}]: invalid effectProgram instruction`
  }
  return null
}

export function triggeredError(path, ability) {
  for (const key of Object.keys(ability)) {
    if (!TRIGGERED_FIELDS.has(key)) return `${path}.${key}: unknown triggered ability field`
  }
  if (!TRIGGERS.has(ability.trigger)) return `${path}.trigger: unsupported trigger`
  // GY4: a trigger that works only while its card is in a graveyard.
  // SU1: ... or only while it is in exile (a suspended card's "if this card is suspended").
  if (ability.zone !== undefined && !['graveyard', 'exile', 'command', 'commandOrBattlefield'].includes(ability.zone)) return `${path}.zone: expected "graveyard", "exile", "command" or "commandOrBattlefield"`
  if ((ability.trigger === 'damageDealt') !== (ability.damage !== undefined)) return `${path}.damage: expected with damageDealt only`
  // Trigger families (trigger-families/): their data field, only with their trigger.
  for (const family of TRIGGER_FAMILIES) {
    if ((ability.trigger === family.trigger) !== (ability[family.field] !== undefined)) {
      return `${path}.${family.field}: expected with ${family.trigger} only`
    }
    if (ability[family.field] !== undefined && !family.valid(ability[family.field])) return `${path}.${family.field}: ${family.invalid}`
  }
  if (ability.damage !== undefined) {
    const { combat, oncePerBatch, conditions, ...rest } = ability.damage ?? {}
    // TF1: sourceIsAttached / recipientIsAttached, the creature this is attached to.
    const { sourceFilter, sourceIsSelf, sourceIsSpell, recipient, recipientIsSelf, noncombatOnly, sourceIsAttached, recipientIsAttached,
      amount, amountEqualsTargetToughness, excessDamageOnly, recipientWasMonarch, ...others } = conditions ?? {}
    // A13: "while you're the monarch": the player was the monarch as the damage was dealt.
    if (recipientWasMonarch !== undefined && recipientWasMonarch !== true) return `${path}.damage.conditions.recipientWasMonarch: expected true`
    if (sourceIsSpell !== undefined && sourceIsSpell !== true) return `${path}.damage.conditions.sourceIsSpell: expected true`
    // TT3: { gte } or { eq }, a damage amount on one damage event.
    const amountKeys = Object.keys(amount ?? {})
    const { players, permanents, ...recipientRest } = recipient ?? {}
    if (Object.keys(rest).length || Object.keys(others).length || Object.keys(recipientRest).length
      || combat !== undefined && combat !== true || oncePerBatch !== undefined && typeof oncePerBatch !== 'boolean' && oncePerBatch !== 'all' && oncePerBatch !== 'sourceController'
      || noncombatOnly !== undefined && (noncombatOnly !== true || combat === true)
      || sourceIsSelf !== undefined && sourceIsSelf !== true || recipientIsSelf !== undefined && recipientIsSelf !== true
      || sourceIsAttached !== undefined && (sourceIsAttached !== true || sourceIsSelf !== undefined)
      || recipientIsAttached !== undefined && (recipientIsAttached !== true || recipientIsSelf !== undefined || recipient !== undefined)
      || sourceFilter !== undefined && OBJECT_FILTER.check(sourceFilter, 'sourceFilter') !== null
      || players !== undefined && !['any', 'you', 'opponents', 'enchantedPlayer', 'sourceOwner', 'chosenPlayers'].includes(players)
      || permanents !== undefined && permanents !== true && OBJECT_FILTER.check(permanents, 'permanents') !== null
      || recipient !== undefined && players === undefined && permanents === undefined
      || amount !== undefined && (amountKeys.length !== 1 || !['gte', 'eq'].includes(amountKeys[0])
        || !Number.isSafeInteger(amount[amountKeys[0]]) || amount[amountKeys[0]] < 1 || amount[amountKeys[0]] > 999)
      || amountEqualsTargetToughness !== undefined && amountEqualsTargetToughness !== true
      || excessDamageOnly !== undefined && excessDamageOnly !== true) {
      return `${path}.damage: invalid damage trigger`
    }
  }
  if (ability.oncePerTurn !== undefined && typeof ability.oncePerTurn !== 'boolean') {
    return `${path}.oncePerTurn: expected a boolean`
  }
  if (ability.maxPerTurn !== undefined && (!Number.isSafeInteger(ability.maxPerTurn) || ability.maxPerTurn < 2 || ability.maxPerTurn > 10)) {
    return `${path}.maxPerTurn: expected an integer 2-10`
  }
  if (ability.grantedToAttached !== undefined && ability.grantedToAttached !== true) {
    return `${path}.grantedToAttached: expected true`
  }
  // A3D: "choose up to one —" on a trigger (the only mode count a trigger takes besides "choose one").
  // B5: or "choose one or more" / "one or both" / "you may choose two" (engine/trigger-mode-combinations.mjs), with
  // `differentPlayers: true` for "Each mode must target a different player".
  const multipleModes = ability.modeCount !== undefined && Array.isArray(ability.modes) && ability.modes.length <= 6
    && Object.keys(ability.modeCount).every((key) => ['min', 'max', 'differentPlayers', 'optional', 'maxFromEventX'].includes(key))
    && (ability.modeCount.optional === undefined || ability.modeCount.optional === true)
    && (ability.modeCount.maxFromEventX === undefined || ability.modeCount.maxFromEventX === true)
    && Number.isSafeInteger(ability.modeCount.min) && Number.isSafeInteger(ability.modeCount.max)
    && ability.modeCount.min >= 0 && ability.modeCount.max > 1 && ability.modeCount.min <= ability.modeCount.max
    && ability.modeCount.max <= ability.modes.length && (ability.modeCount.differentPlayers === undefined || ability.modeCount.differentPlayers === true)
  // A11K: "choose one. If <condition>, you may choose both instead" (`moreIf`, checked as the trigger goes on the stack;
  // modesError validates its shape).
  const conditionalModes = ability.modeCount !== undefined && Array.isArray(ability.modes) && ability.modes.length <= 4
    && Object.keys(ability.modeCount).every((key) => ['min', 'max', 'moreIf'].includes(key)) && ability.modeCount.moreIf !== undefined
    && ability.modeCount.min === 1 && ability.modeCount.max === 1 && ability.modesNotChosen === undefined
    // A12: "If it was kicked, choose both instead": `moreIf.min` equal to its `max` (trigger-mode-combinations.mjs).
    && (ability.modeCount.moreIf.min === undefined || ability.modeCount.moreIf.min === ability.modeCount.moreIf.max)
  if (ability.modeCount !== undefined && !multipleModes && !conditionalModes && (!Array.isArray(ability.modes) || ability.modesNotChosen !== undefined
    || Object.keys(ability.modeCount).length !== 2 || ability.modeCount.min !== 0 || ability.modeCount.max !== 1)) {
    return `${path}.modeCount: a trigger takes only { min: 0, max: 1 } ("choose up to one") or a count of several modes on its modes`
  }
  // B25: "choose one at random" (engine/b25-targeting-modal.mjs).
  const atRandom = modesAtRandomError(ability, (condition) => CONDITION.check(condition, `${path}.modesAtRandom.unless`))
  if (atRandom) return `${path}.modesAtRandom: ${atRandom}`
  if (ability.modesNotChosen !== undefined && (!['turn', 'game'].includes(ability.modesNotChosen)
    || !Array.isArray(ability.modes) || ability.modeCount !== undefined)) {
    return `${path}.modesNotChosen: expected 'turn' or 'game' on a "choose one" trigger`
  }
  if (ability.eventCondition !== undefined) {
    const { bindings, condition, ...rest } = ability.eventCondition ?? {}
    if (Object.keys(rest).length || !bindings || typeof bindings !== 'object' || !Object.keys(bindings).length
      || Object.values(bindings).some((value) => typeof value !== 'string' || !/^event[A-Z][A-Za-z]{1,40}$/.test(value))) {
      return `${path}.eventCondition: expected { bindings, condition }`
    }
    const error = CONDITION.check(condition, `${path}.eventCondition.condition`)
    if (error) return error
  }
  if (ability.condition !== undefined && ability.triggerCondition !== undefined) {
    return `${path}.triggerCondition: a trigger has one condition`
  }
  if (ability.triggerCondition !== undefined) return CONDITION.check(ability.triggerCondition, `${path}.triggerCondition`)
  if (ability.condition !== undefined) return CONDITION.check(ability.condition, `${path}.condition`)
  return null
}
