import { targetExitCount } from '../engine/target-groups.mjs'
import { sanitizeManaSpent } from '../rules-mana/mana-restrictions.mjs'
import { randomUUID } from 'node:crypto'
import { EFFECT_DECISION_KIND, validEffectDecisionChoice } from '../engine/index.mjs'
import { getRuntimeArray } from '../rules-state.mjs'
import { isValidRuleInstruction } from '../rules-instructions.mjs'
import { getRoomDoorFaces, isRoomCard } from '../faces/room-rules.mjs'
import { PENDING_KEYWORD_CHOICE_KINDS } from '../../shared/pending-choice-kinds.ts'
import { getBlockingPendingInteractionError } from '../rules-state/pending-interaction.mjs'

const STACK_KINDS = new Set(['spell', 'activatedAbility', 'triggeredAbility'])

const TRIGGER_TARGET_KINDS = new Set([
  'creature',
  'permanent',
  'nonlandPermanent',
  'land',
  'graveyardCreature',
  'graveyardCard',
  'creatureOrPlaneswalker',
  'player',
  'playerOrPlaneswalker',
  'anyDamageTarget',
  // TQ3: a declared spell or ability on the stack ("counter target spell").
  'stackObject',
  // TQ4: two declared targets (rules-trigger-targets pairedTriggerTargetRequest).
  'pairedTargets',
  // B25: a spell or a permanent (engine/b25-targeting-modal.mjs).
  'spellOrPermanent',
])

export const MAX_STACK_DEPTH = 200
export const STACK_CONTINUATION_FIELDS = [
  'activatedAbilityIndex',
  'cantBeCopied',
  'chosenCostNumber',
  'chosenCreatureType',
  'chosenDamageSourceCardId',
  'webSlinging',
  'chocoboBirdEntryCounters',
  'copyTargetIndex',
  'copyTargetSelectionPending',
  'isLoyaltyAbility',
  'costTappedCreatureCardId',
  'costTappedCreatureExits',
  'costTappedCreaturePower',
  'convokeTappedSnapshots',
  'grantedByEquipmentExits',
  'sourceGraveyardGen',
  'eventCardGyGen',
  'eventCardExits',
  'dampingSphereReplacementApplied',
  'eventCard',
  'eventCardId',
  'eventCardSnapshot',
  'eventAttachedCardIds',
  'eventManaColor',
  'eventManaPaid',
  'eventDieResult',
  'repeatableCostCounts',
  'activationManaPaid',
  'activationManaColorsSpent',
  'activationTreasureManaSpent',
  'escaped',
  'castFromCopy',
  'grantingAuraCardId',
  'textChangeEffects',
  'asCastMount',
  'enterUnderSeatId',
  'entryRedirectToGraveyard',
  'eventDamageAmount',
  'eventSeatId',
  'eventXValue',
  'eventCounterCount',
  'zevlorSpellStackObjectId',
  'zevlorOriginalOpponentSeatId',
  'sacrificedModifiedCreature',
  'illusionaryMaskCast',
  'maxTargets',
  'multipleTargetsChosen',
  'pendingLibrarySearchSeatId',
  'selectedCardIds',
  'selectedLibraryCards',
  'targetCardIds',
  'targetNoncreature',
  'targetSeatId',
  'targetStackObjectId',
  'bottomOfLibraryOnResolve',
  'p65aModifiedAtCast',
  'castOrderThisTurn',
  'p65aGrantedPermanentHaste',
  'p65eGrantHasteAndEndStepSac',
  'returnToHandOnResolve',
  'castFromLibrary',
  'p65aGrantedEndStepSacrificeSeatId',
  'p65aGrantedDiesExile',
  'targetBecameIllegal',
  // RV44: "exile that spell instead of putting it into your graveyard as it resolves" (ops/exile.mjs).
  'exileAsResolves',
  'dashPaid',
  // ED6: Sneak's "enters tapped and attacking" defender (702.190b).
  'sneakAttack',
  'castWithHaste',
  'selfCastEntryCounters',
  'selfCastAddedSubtypes',
  'grantedEnterTriggers',
  'isBackupAbility',
  'greatestPowerAtCast',
  'entersTapped',
  'sacrificeAtNextCleanup',
  'diesExileAndGainLife',
  // Set while an effect decision pauses resolution: targets were already
  // checked when resolution began, so resuming does not check them again.
  'targetsCheckedThisResolution',
  // A modal trigger's modes, until one is chosen.
  'triggerModes',
  // P6.3A: convoke snapshots, emerge toughness, and dynamic split second on stack objects.
  'convokeTappedSnapshots',
  'emergeSacrificedToughness',
  // P6.3F: per-cast tracking on stackObject (never on cardSnapshot).
  'chorusAdditionalCounters',
  'chosenAdditionalCostPower',
  'soulBurnBlackSpentOnX',
  'featherReturnToHandSeatId',
  'castTimeCreatureType',
  'splitSecond',
  // P6.3D: granted permanent triggers, Celestial Reunion type, Dark Intimations loyalty bonus,
  // Imodane single targeted creature, Zemo boast exiled cards, Phyrexian Devourer exiled MV,
  // Lightning Storm stack source id, Psychic Battle / triggered-ability event stack ids.
  'p63dGrantedPermanentTriggers',
  'celestialReunionChosenType',
  'additionalEntryLoyaltyCounters',
  'singleTargetedCreatureCardId',
  'boastExiledCardIds',
  'exiledTopLibraryManaValue',
  'sourceStackObjectId',
  'eventStackObjectId',
  'eventTriggeredStackObjectId',
  'leaveBattlefieldExileAsAbility',
]

const MAX_INSTRUCTIONS = 32

const KEYWORD_CHOICE_KINDS = new Set(PENDING_KEYWORD_CHOICE_KINDS)

export function validPendingKeywordChoice(choice) {
  return choice && KEYWORD_CHOICE_KINDS.has(choice.kind)
    && Number.isSafeInteger(choice.chooserSeatId)
    && (choice.kind !== EFFECT_DECISION_KIND || validEffectDecisionChoice(choice))
    && (choice.stackObjectId === undefined
      || (typeof choice.stackObjectId === 'string' && choice.stackObjectId.length <= 64))
    && (choice.sourceCardId === undefined
      || (typeof choice.sourceCardId === 'string' && choice.sourceCardId.length <= 64))
    && typeof choice.sourceCardName === 'string' && choice.sourceCardName.length <= 120
    && Number.isSafeInteger(choice.instructionIndex ?? -1)
    && (choice.choiceStage === undefined
      || ['target', 'effect'].includes(choice.choiceStage))
    && (choice.choiceStage !== 'effect'
      || (typeof choice.targetCardId === 'string' && choice.targetCardId.length <= 64))
    && (choice.sourcePowerAtTrigger === undefined
      || Number.isSafeInteger(choice.sourcePowerAtTrigger))
    && (choice.candidateChoices === undefined
      || (Array.isArray(choice.candidateChoices)
        && choice.candidateChoices.length >= 2
        && choice.candidateChoices.length <= 26
        && choice.candidateChoices.every((candidate) =>
          typeof candidate === 'string' && candidate.length > 0 && candidate.length <= 80)))
    && (choice.targetKind === undefined || TRIGGER_TARGET_KINDS.has(choice.targetKind))
    && (choice.candidateCards === undefined
      || (Array.isArray(choice.candidateCards)
        && choice.candidateCards.length <= 200
        && choice.candidateCards.every((card) =>
          typeof card?.id === 'string'
          && card.id.length <= 64
          && typeof card.name === 'string'
          && Number.isSafeInteger(card.seatId))))
    && (choice.candidateSeatIds === undefined
      || (Array.isArray(choice.candidateSeatIds)
        && choice.candidateSeatIds.length <= 10
        && choice.candidateSeatIds.every(Number.isSafeInteger)))
    && (choice.candidateColors === undefined
      || (Array.isArray(choice.candidateColors)
        && choice.candidateColors.length <= 5
        && choice.candidateColors.every((color) =>
          ['white', 'blue', 'black', 'red', 'green'].includes(color))))
    && (choice.candidateKeywords === undefined
      || (Array.isArray(choice.candidateKeywords)
        && choice.candidateKeywords.length <= 8
        && choice.candidateKeywords.every((keyword) =>
          typeof keyword === 'string' && keyword.length > 0 && keyword.length <= 64)))
    && (choice.candidateBasicLandTypes === undefined
      || (Array.isArray(choice.candidateBasicLandTypes)
        && choice.candidateBasicLandTypes.length <= 5
        && choice.candidateBasicLandTypes.every((type) =>
          ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].includes(type))))
    && (choice.candidatePlayerCounters === undefined
      || (Array.isArray(choice.candidatePlayerCounters)
        && choice.candidatePlayerCounters.length <= 10
        && choice.candidatePlayerCounters.every((candidate) =>
          Number.isSafeInteger(candidate?.seatId)
          && Array.isArray(candidate?.counterTypes)
          && candidate.counterTypes.length > 0
          && candidate.counterTypes.length <= 100
          && candidate.counterTypes.every((counterType) =>
            typeof counterType === 'string' && counterType.length > 0 && counterType.length <= 40))))
    && (choice.amount === undefined
      || (Number.isSafeInteger(choice.amount) && choice.amount > 0 && choice.amount <= 999))
    && choice.lifeCost === undefined
}

function validSerializableValue(value, depth = 0) {
  if (value === undefined || value === null || typeof value === 'boolean') return true
  if (typeof value === 'string') return value.length <= 2000
  if (typeof value === 'number') return Number.isFinite(value)
  if (depth >= 8) return false
  if (Array.isArray(value)) {
    return value.length <= 1000
      && value.every((entry) => validSerializableValue(entry, depth + 1))
  }
  if (typeof value !== 'object'
    || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    return false
  }
  const entries = Object.entries(value)
  return entries.length <= 100
    && entries.every(([key, entry]) => key.length <= 120
      && validSerializableValue(entry, depth + 1))
}

function validPendingResolutionEvents(events) {
  return events === undefined || Array.isArray(events)
    && events.length <= 1000
    && events.every((event) => event && typeof event === 'object' && !Array.isArray(event)
      && typeof event.type === 'string' && event.type.length > 0 && event.type.length <= 80
      && validSerializableValue(event))
}

function validStackContinuationFields(object) {
  const booleanFields = [
    'bottomOfLibraryOnResolve',
    'copyTargetSelectionPending',
    'dampingSphereReplacementApplied',
    'illusionaryMaskCast',
    'multipleTargetsChosen',
    'targetNoncreature',
    'targetsCheckedThisResolution',
  ]
  const idFields = [
    'chosenDamageSourceCardId',
    'eventCardId',
    'targetStackObjectId',
    'costTappedCreatureCardId',
    'zevlorSpellStackObjectId',
  ]
  const integerFields = [
    'activatedAbilityIndex',
    'copyTargetIndex',
    'costTappedCreatureExits',
    'grantedByEquipmentExits',
    'sourceGraveyardGen',
    'eventCardGyGen',
    'eventCardExits',
    'eventSeatId',
    'eventXValue',
    'eventCounterCount',
    'zevlorOriginalOpponentSeatId',
    'maxTargets',
    'pendingLibrarySearchSeatId',
    'targetSeatId',
  ]
  const dataFields = [
    'chocoboBirdEntryCounters',
    'convokeTappedSnapshots',
    'costSpellSnapshot',
    'eventCard',
    'eventCardSnapshot',
    'selectedLibraryCards',
    'triggerModes',
    'sneakAttack',
    'exileAsResolves',
  ]
  return booleanFields.every((field) =>
    object[field] === undefined || typeof object[field] === 'boolean')
    && idFields.every((field) =>
      object[field] === undefined
      || typeof object[field] === 'string' && object[field].length > 0
        && object[field].length <= 64)
    && integerFields.every((field) =>
      object[field] === undefined
      || Number.isSafeInteger(object[field]) && object[field] >= 0)
    && ['eventDamageAmount', 'costTappedCreaturePower'].every((field) =>
      object[field] === undefined
      || object[field] === null
      || Number.isFinite(object[field])
      || typeof object[field] === 'string' && object[field].length <= 20)
    && ['selectedCardIds', 'targetCardIds'].every((field) =>
      object[field] === undefined
      || Array.isArray(object[field]) && object[field].length <= 200
        && object[field].every((id) =>
          typeof id === 'string' && id.length > 0 && id.length <= 64))
    && dataFields.every((field) =>
      object[field] === undefined || validSerializableValue(object[field]))
}

export function validStackObject(object) {
  return object && STACK_KINDS.has(object.kind)
    && Number.isSafeInteger(object.controllerSeatId)
    && (object.sourceZone === undefined
      || ((object.kind === 'spell' || object.kind === 'activatedAbility')
        && typeof object.sourceZone === 'string' && object.sourceZone.length <= 64))
    && (object.roomDoorIndex === undefined
      || (object.kind === 'spell'
        && object.permanentType === 'enchantment'
        && isRoomCard(object.cardSnapshot)
        && Number.isSafeInteger(object.roomDoorIndex)
        && object.roomDoorIndex >= 0
        && object.roomDoorIndex < getRoomDoorFaces(object.cardSnapshot).length))
    && (object.targetKind === undefined
      || (object.kind === 'triggeredAbility' && TRIGGER_TARGET_KINDS.has(object.targetKind))
      || (object.kind === 'activatedAbility' && object.multipleTargets === true
        && (TRIGGER_TARGET_KINDS.has(object.targetKind) || object.targetKind === 'handCard')))
    && (object.multipleTargets === undefined || typeof object.multipleTargets === 'boolean')
    && (object.grantedByEquipmentCardId === undefined
      || (typeof object.grantedByEquipmentCardId === 'string'
        && object.grantedByEquipmentCardId.length <= 64))
    // KA6: an exhaust ability's stack object.
    && (object.exhaustAbility === undefined || (object.exhaustAbility === true && object.kind === 'activatedAbility'))
    && (object.permanentType === undefined
      || (object.kind === 'spell'
        && ((object.permanentType === 'creature'
          && (/\bCreature\b/i.test(object.cardSnapshot?.type_line ?? '')
            || (object.morphCast === true
              && object.cardSnapshot?.keywords?.some((keyword) =>
                typeof keyword === 'string'
                && ['morph', 'megamorph'].includes(keyword.toLocaleLowerCase('en'))))
            || (object.disguiseCast === true
              && object.cardSnapshot?.keywords?.some((keyword) =>
                typeof keyword === 'string'
                && keyword.toLocaleLowerCase('en') === 'disguise'))))
          || (object.permanentType === 'artifact'
            && /\bArtifact\b/i.test(object.cardSnapshot?.type_line ?? ''))
          || (object.permanentType === 'enchantment'
            && /\bEnchantment\b/i.test(object.cardSnapshot?.type_line ?? ''))
          || (object.permanentType === 'planeswalker'
            && /\bPlaneswalker\b/i.test(object.cardSnapshot?.type_line ?? ''))
          // RV44: a spell entering as a copy of a land that is a creature for now.
          || (object.permanentType === 'land' && /\bLand\b/i.test(object.cardSnapshot?.type_line ?? ''))
          // TF3 (round 29): a battle spell (a Siege).
          || (object.permanentType === 'battle'
            && /\bBattle\b/i.test(object.cardSnapshot?.type_line ?? '')))))
    && Array.isArray(object.instructions)
    && object.instructions.length <= MAX_INSTRUCTIONS
    && object.instructions.every(isValidRuleInstruction)
    && (object.copyInstructionTemplates === undefined
      || (Array.isArray(object.copyInstructionTemplates)
        && object.copyInstructionTemplates.length <= MAX_INSTRUCTIONS
        && object.copyInstructionTemplates.every((instruction) =>
          instruction && typeof instruction.type === 'string' && instruction.type.length <= 64)))
    && (object.exileOnResolve === undefined || typeof object.exileOnResolve === 'boolean')
    && (object.exileIfLeavesStack === undefined || typeof object.exileIfLeavesStack === 'boolean')
    && (object.exileIfWouldEnterGraveyard === undefined
      || typeof object.exileIfWouldEnterGraveyard === 'boolean')
    && (object.bottomOfLibraryOnResolve === undefined
      || typeof object.bottomOfLibraryOnResolve === 'boolean')
    && (object.libraryBottomIfWouldEnterGraveyard === undefined || typeof object.libraryBottomIfWouldEnterGraveyard === 'boolean')
    && (object.augmentFromHand === undefined || typeof object.augmentFromHand === 'boolean')
    && (object.buybackPaid === undefined || typeof object.buybackPaid === 'boolean')
    && (object.blitzPaid === undefined || typeof object.blitzPaid === 'boolean')
    && (object.dashPaid === undefined || typeof object.dashPaid === 'boolean')
    && (object.castWithHaste === undefined || typeof object.castWithHaste === 'boolean')
    && (object.sacrificeAtNextCleanup === undefined || typeof object.sacrificeAtNextCleanup === 'boolean')
    && (object.diesExileAndGainLife === undefined
      || (Number.isSafeInteger(object.diesExileAndGainLife) && object.diesExileAndGainLife >= 1 && object.diesExileAndGainLife <= 20))
    && (object.selfCastEntryCounters === undefined
      || (Array.isArray(object.selfCastEntryCounters) && object.selfCastEntryCounters.length <= 16
        && object.selfCastEntryCounters.every((entry) => entry && typeof entry.counterType === 'string' && Number.isSafeInteger(entry.amount) && entry.amount >= 1)))
    && (object.selfCastAddedSubtypes === undefined
      || (Array.isArray(object.selfCastAddedSubtypes) && object.selfCastAddedSubtypes.length <= 8
        && object.selfCastAddedSubtypes.every((entry) => typeof entry === 'string' && entry.length > 0 && entry.length <= 40)))
    && (object.morphCast === undefined || typeof object.morphCast === 'boolean')
    && (object.disguiseCast === undefined || typeof object.disguiseCast === 'boolean')
    && (object.spellCopy === undefined || typeof object.spellCopy === 'boolean')
    && (object.epicCopy === undefined || typeof object.epicCopy === 'boolean')
    && (object.reboundOnResolve === undefined || typeof object.reboundOnResolve === 'boolean')
    && (object.warpPaid === undefined || typeof object.warpPaid === 'boolean')
    && (object.impendingPaid === undefined || typeof object.impendingPaid === 'boolean')
    && (object.impendingAmount === undefined
      || (Number.isSafeInteger(object.impendingAmount) && object.impendingAmount >= 0 && object.impendingAmount <= 999))
    && (object.compleatedLifeSymbolsPaid === undefined
      || (Number.isSafeInteger(object.compleatedLifeSymbolsPaid)
        && object.compleatedLifeSymbolsPaid >= 0 && object.compleatedLifeSymbolsPaid <= 20))
    && (object.sunburstColors === undefined
      || (Number.isSafeInteger(object.sunburstColors)
        && object.sunburstColors >= 0 && object.sunburstColors <= 5))
    && (object.convokeTappedCardIds === undefined
      || (Array.isArray(object.convokeTappedCardIds)
        && object.convokeTappedCardIds.length <= 200
        && object.convokeTappedCardIds.every((id) => typeof id === 'string' && id.length <= 64)))
    && (object.costExiledSpellId === undefined
      || (typeof object.costExiledSpellId === 'string' && object.costExiledSpellId.length <= 64))
    && (object.targetCardId === undefined
      || (typeof object.targetCardId === 'string' && object.targetCardId.length <= 64))
    && (object.secondTargetCardId === undefined
      || (typeof object.secondTargetCardId === 'string' && object.secondTargetCardId.length <= 64))
    && (object.chosenCardName === undefined
      || (typeof object.chosenCardName === 'string' && object.chosenCardName.length <= 120))
    && (object.xValue === undefined || Number.isSafeInteger(object.xValue) && object.xValue >= 0)
    && (object.manaAbility === undefined || typeof object.manaAbility === 'boolean')
    && (object.tappedForMana === undefined || typeof object.tappedForMana === 'boolean')
    && (object.pendingResolutionEvents === undefined
      || validPendingResolutionEvents(object.pendingResolutionEvents))
    && validStackContinuationFields(object)
}

export function putObjectOnStack(
  seats,
  turnState,
  actorSeatId,
  object,
  allowPendingMadness = false,
  allowPendingCascade = false,
  allowPendingKeywordChoice = false,
  allowPendingDiscover = false,
  allowTriggeredAbility = false,
) {
  if (!turnState.rulesEnabled || turnState.gameOver) return { ok: false, error: 'The rules stack is unavailable.' }
  const prePriorityExclude = [
    ...(allowPendingKeywordChoice ? ['keywordChoice'] : []),
    ...(object?.allowPendingLandcycling === true ? ['landcycling'] : []),
    ...(allowPendingDiscover ? ['discover'] : []),
  ]
  const prePriorityError = getBlockingPendingInteractionError(turnState, seats, 'taking another action', {
    onlyKinds: ['keywordChoice', 'landcycling', 'discover'],
    excludeKinds: prePriorityExclude,
  })
  if (prePriorityError) return { ok: false, error: prePriorityError }
  if (turnState.prioritySeatId !== actorSeatId
    && !allowPendingMadness && !allowPendingCascade
    && !allowPendingKeywordChoice && !allowPendingDiscover
    && !allowTriggeredAbility) {
    return { ok: false, error: 'Only the player with priority can act.' }
  }
  const postPriorityExclude = [
    ...(allowPendingMadness ? ['madness'] : []),
    ...(allowPendingCascade ? ['cascade'] : []),
  ]
  const postPriorityError = getBlockingPendingInteractionError(turnState, seats, 'taking another action', {
    onlyKinds: ['madness', 'cascade', 'wardPayment', 'rhysticCavePayment'],
    excludeKinds: postPriorityExclude,
    onlyKeywordCascade: true,
  })
  if (postPriorityError) return { ok: false, error: postPriorityError }
  if (!seats.some((seat) => seat.id === actorSeatId && seat.resumeToken && !seat.isEliminated)) {
    return { ok: false, error: 'Only a player still in the game can put an object on the stack.' }
  }
  if (!validStackObject(object) || object.controllerSeatId !== actorSeatId) {
    return { ok: false, error: 'The stack object is invalid.' }
  }
  const stack = getRuntimeArray(turnState, 'stack')
  if (stack.length >= MAX_STACK_DEPTH) return { ok: false, error: 'The stack is full.' }
  const stackObject = {
    id: randomUUID(),
    kind: object.kind,
    ...((object.kind === 'spell' || object.kind === 'activatedAbility')
      && typeof object.sourceZone === 'string' && object.sourceZone.length <= 64
      ? { sourceZone: object.sourceZone }
      : {}),
    // EF4: the zone a spell was cast from (rules-casting castSpell).
    ...(object.kind === 'spell' && ['hand', 'graveyard', 'other'].includes(object.castFromZone)
      ? { castFromZone: object.castFromZone }
      : {}),
    // R1B: the zone the card was cast from and its owner (server/engine/cast-origin.mjs).
    ...(object.kind === 'spell' && ['hand', 'graveyard', 'exile', 'library', 'command'].includes(object.castOriginZone)
      ? { castOriginZone: object.castOriginZone,
        ...(Number.isSafeInteger(object.castOriginSeatId) ? { castOriginSeatId: object.castOriginSeatId } : {}) }
      : {}),
    controllerSeatId: actorSeatId,
    sourceCardId: typeof object.sourceCardId === 'string' ? object.sourceCardId : null,
    label: typeof object.label === 'string' ? object.label.slice(0, 120) : object.kind,
    ...(object.kind === 'triggeredAbility' && TRIGGER_TARGET_KINDS.has(object.targetKind)
      || object.kind === 'activatedAbility' && object.multipleTargets === true
        && (TRIGGER_TARGET_KINDS.has(object.targetKind) || object.targetKind === 'handCard')
      ? { targetKind: object.targetKind }
      : {}),
    ...(object.multipleTargets === true ? { multipleTargets: true } : {}),
    targets: Array.isArray(object.targets) ? object.targets.slice(0, 32) : [],
    ...(() => {
      const targetExitCounts = {}
      for (const target of Array.isArray(object.targets) ? object.targets.slice(0, 32) : []) {
        const count = targetExitCount(seats, target)
        if (count !== undefined) targetExitCounts[target.cardId] = count
      }
      return Object.keys(targetExitCounts).length > 0 ? { targetExitCounts } : {}
    })(),
    instructions: structuredClone(object.instructions),
    ...(object.exileOnResolve === true ? { exileOnResolve: true } : {}),
    ...(object.exileIfLeavesStack === true ? { exileIfLeavesStack: true } : {}),
    ...(object.exileIfWouldEnterGraveyard === true
      ? { exileIfWouldEnterGraveyard: true }
      : {}),
    // A12: a play permission's spell goes to the bottom of its owner's library instead of a graveyard.
    ...(object.libraryBottomIfWouldEnterGraveyard === true ? { libraryBottomIfWouldEnterGraveyard: true } : {}),
    ...(object.augmentFromHand === true ? { augmentFromHand: true } : {}),
    ...(Array.isArray(object.convokeTappedCardIds)
      ? { convokeTappedCardIds: [...object.convokeTappedCardIds] }
      : {}),
    ...(Array.isArray(object.convokeTappedSnapshots)
      ? { convokeTappedSnapshots: structuredClone(object.convokeTappedSnapshots) }
      : {}),
    ownerSeatId: Number.isSafeInteger(object.ownerSeatId) ? object.ownerSeatId : actorSeatId,
    cardSnapshot: object.cardSnapshot ? structuredClone(object.cardSnapshot) : null,
    ...(typeof object.costExiledSpellId === 'string'
      ? { costExiledSpellId: object.costExiledSpellId }
      : {}),
    ...(typeof object.targetCardId === 'string'
      ? { targetCardId: object.targetCardId }
      : {}),
    ...(typeof object.targetStackObjectId === 'string'
      ? { targetStackObjectId: object.targetStackObjectId }
      : {}),
    ...(typeof object.chosenDamageSourceCardId === 'string'
      ? { chosenDamageSourceCardId: object.chosenDamageSourceCardId }
      : {}),
    ...(typeof object.costTappedCreatureCardId === 'string'
      ? { costTappedCreatureCardId: object.costTappedCreatureCardId }
      : {}),
    ...(Number.isSafeInteger(object.costTappedCreatureExits) ? { costTappedCreatureExits: object.costTappedCreatureExits } : {}),
    ...(object.costTappedCreaturePower !== undefined
      ? { costTappedCreaturePower: object.costTappedCreaturePower }
      : {}),
    ...(Number.isSafeInteger(object.activatedAbilityIndex)
      ? { activatedAbilityIndex: object.activatedAbilityIndex }
      : {}),
    ...(typeof object.secondTargetCardId === 'string'
      ? { secondTargetCardId: object.secondTargetCardId }
      : {}),
    ...(typeof object.chosenCardName === 'string'
      ? { chosenCardName: object.chosenCardName }
      : {}),
    ...(object.costSpellSnapshot ? {
      costSpellSnapshot: structuredClone(object.costSpellSnapshot),
    } : {}),
    ...(Number.isSafeInteger(object.xValue) ? { xValue: object.xValue } : {}),
    ...(typeof object.grantedByEquipmentCardId === 'string'
      ? { grantedByEquipmentCardId: object.grantedByEquipmentCardId }
      : {}),
    ...(Number.isSafeInteger(object.grantedByEquipmentExits)
      ? { grantedByEquipmentExits: object.grantedByEquipmentExits }
      : {}),
    ...(Number.isSafeInteger(object.sourceGraveyardGen) ? { sourceGraveyardGen: object.sourceGraveyardGen } : {}),
    ...(Number.isSafeInteger(object.eventCardGyGen) ? { eventCardGyGen: object.eventCardGyGen } : {}),
    ...(Number.isSafeInteger(object.eventCardExits) ? { eventCardExits: object.eventCardExits } : {}),
    ...(object.exhaustAbility === true ? { exhaustAbility: true } : {}),
    ...(Array.isArray(object.copyInstructionTemplates)
      ? { copyInstructionTemplates: structuredClone(object.copyInstructionTemplates) }
      : {}),
    ...(object.permanentType === 'creature' || object.permanentType === 'artifact'
      || object.permanentType === 'enchantment' || object.permanentType === 'planeswalker' || object.permanentType === 'land' || object.permanentType === 'battle'
      ? { permanentType: object.permanentType }
      : {}),
    ...(Number.isSafeInteger(object.roomDoorIndex)
      ? { roomDoorIndex: object.roomDoorIndex }
      : {}),
    ...(object.buybackPaid === true ? { buybackPaid: true } : {}),
    ...(object.blitzPaid === true ? { blitzPaid: true } : {}),
    ...(object.dashPaid === true ? { dashPaid: true } : {}),
    ...(object.castWithHaste === true ? { castWithHaste: true } : {}),
    ...(object.sacrificeAtNextCleanup === true ? { sacrificeAtNextCleanup: true } : {}),
    ...(Number.isSafeInteger(object.diesExileAndGainLife) && object.diesExileAndGainLife > 0
      ? { diesExileAndGainLife: object.diesExileAndGainLife } : {}),
    ...(Array.isArray(object.selfCastEntryCounters) && object.selfCastEntryCounters.length > 0
      ? { selfCastEntryCounters: structuredClone(object.selfCastEntryCounters) } : {}),
    ...(Array.isArray(object.selfCastAddedSubtypes) && object.selfCastAddedSubtypes.length > 0
      ? { selfCastAddedSubtypes: [...object.selfCastAddedSubtypes] } : {}),
    ...(object.entersTapped === true ? { entersTapped: true } : {}),
    ...(object.morphCast === true ? { morphCast: true } : {}),
    ...(object.disguiseCast === true ? { disguiseCast: true } : {}),
    ...(object.spellCopy === true ? { spellCopy: true } : {}),
    ...(object.epicCopy === true ? { epicCopy: true } : {}),
    ...(object.epicCopy === true ? { epicCopy: true } : {}),
    ...(object.reboundOnResolve === true ? { reboundOnResolve: true } : {}),
    ...(object.warpPaid === true ? { warpPaid: true } : {}),
    ...(object.impendingPaid === true
      ? { impendingPaid: true, impendingAmount: object.impendingAmount }
      : {}),
    ...(Number.isSafeInteger(object.compleatedLifeSymbolsPaid)
      ? { compleatedLifeSymbolsPaid: object.compleatedLifeSymbolsPaid }
      : {}),
    // EQ1: the mana spent to cast it.
    ...(sanitizeManaSpent(object.castManaSpent) ? { castManaSpent: sanitizeManaSpent(object.castManaSpent) } : {}),
    ...(Number.isSafeInteger(object.sunburstColors)
      ? { sunburstColors: object.sunburstColors }
      : {}),
    ...(object.manaAbility === true ? { manaAbility: true } : {}),
    ...(object.tappedForMana === true ? { tappedForMana: true } : {}),
    ...Object.fromEntries(STACK_CONTINUATION_FIELDS
      .filter((field) => object[field] !== undefined)
      .map((field) => [field, structuredClone(object[field])])),
    ...(Array.isArray(object.pendingResolutionEvents)
      ? { pendingResolutionEvents: structuredClone(object.pendingResolutionEvents) }
      : {}),
  }
  stack.push(stackObject)
  turnState.passedPrioritySeatIds = []
  turnState.prioritySeatId = actorSeatId
  return { ok: true, stackObject }
}
