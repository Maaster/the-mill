import { faceDownCopyValues, faceDownPermanent } from '../engine/copy-exceptions.mjs'
import { deriveCardCharacteristics, findBattlefieldCard } from '../rules-characteristics.mjs'
import { noteCopyDefinedStats } from '../card-rules/card-copy.mjs'
import { applyTokenCopyExceptions } from '../engine/copy-exceptions.mjs'
import { getCardActivatedAbilityDefinition, getCardTriggers, getCopiedTriggers } from '../card-rules.mjs'
import { placePrintedEntryCounters } from '../engine/entry-counters.mjs'
import { randomUUID } from 'node:crypto'
import { getRuntimeArray, sacrificePermanentForRules } from '../rules-state.mjs'
import { createTokensForRules, createWorldwalkerMapsForRules, replaceTokenCreation } from '../rules-state/rules-tokens.mjs'
import { initializeKeywordCounters } from '../rules-state/rules-graveyard-returns.mjs'
import { attachEquipmentToTarget } from './attachments-and-mutations.mjs'
import { applyEntryBloodthirst, bloodthirstCounterAmount, findAvailableBattlefieldPosition } from './etb-counters-and-choices.mjs'

const OBJECT_STATE = new Set(['paidOptionalCosts', 'kickerPaid', 'isKicked', 'multikickerCount', 'spellXValue', 'resolvedXValue',
  'castForWarpExits', 'cantBeCountered', 'battlefieldExits', 'entryCopyChoiceExits', 'entryProgramPending', 'temporaryActivatedAbilities', 'keywordCounterTimestamps',
  'exiledWithCardId', 'exiledWithLink', 'returnLinkedExileOnLeave', 'imprintedCardId', 'devouredTypeLines', 'unearthThisTurn', 'unearthGrantedHaste',
  'unearthControllerSeatId', 'blitzDeathDraw', 'doesNotUntapNextTurn', 'goadedBySeatIds', 'goadedForeverBySeatIds', 'activatedAbilityUsedIndexes',
  'battleProtectorSeatId', 'returnToOwnerAtNextEndStep', 'returnToOwnerAtNextEndStepControllerSeatId', 'returnToOwnerAtNextEndStepSourceCardId',
  'diesExileAndGainLife', 'mustAttackPlayer', 'mustAttackCombat', 'mustBlockCombat', 'isCaseSolved',
  // RV43S: what the original did this turn, and "can't be countered" an effect gave it.
  'triggeredAbilityTurns', 'leftWithTriggeredAbilityTurns', 'triggeredAbilityTurnCounts', 'leftWithTriggeredAbilityTurnCounts', 'activatedAbilityTurnNumbersByIndex', 'activationCountsByIndex',
  'loyaltyAbilityActivationsThisTurn', 'cantBeCounteredByEffect',
  // RV44: the copy effects that end on the original (the token keeps the values it copied), and "can't be sacrificed".
  'copyLayers', 'cantBeSacrificedThisTurn', 'cantBeSacrificedForGame', 'cantBeSacrificedUntil',
  // RV45: its power-up and exhaust activations.
  'powerUpUsed', 'powerUpExtraUses', 'exhaustUsedAbilityIndexes',
  // CR 123.1: stickers are not part of an object's copiable values.
  'stickers', 'nameStickers'])
const OBJECT_STATE_PATTERN = /^chosen[A-Z]|TurnNumber$|AtNextEndStep|Until(?:Turn|End|Your|Next)/
export function withoutObjectState(token) {
  for (const field of Object.keys(token)) {
    if (OBJECT_STATE.has(field) || OBJECT_STATE_PATTERN.test(field)) delete token[field]
  }
  return token
}

export function createCopyToken(
  seats,
  turnState,
  stackObject,
  targetCardId,
  targetFilter,
  makeLegendary,
  additionalPlusOneCounters,
  events,
  targetController = 'controller',
  makeNonlegendary = false,
  addKeywords = [],
  useLastKnown = false,
) {
  const controller = seats.find((seat) =>
    seat.id === stackObject.controllerSeatId && !seat.isEliminated)
  // A copy of the ability's own source that has left the battlefield uses
  // its last known information (608.2h); EF2: so does a copy of another
  // object with `useLastKnown` ("a copy of that creature" after it died).
  const lastKnown = (targetCardId === stackObject.sourceCardId || useLastKnown) && controller
    ? (turnState.lastKnownInformation ?? []).findLast((entry) => entry.cardId === targetCardId)?.card : undefined
  // V8E: with `useLastKnown`, a card in a graveyard or in exile can be copied ("exile a creature card from your graveyard, create a token that's a copy of it").
  const zoneCard = useLastKnown && controller && !lastKnown && !findBattlefieldCard(seats, targetCardId)
    ? seats.flatMap((seat) => [...(seat.graveyardCards ?? []), ...(seat.exileCards ?? [])]).find((card) => card.id === targetCardId) : undefined
  let target = findBattlefieldCard(seats, targetCardId)
    ?? (lastKnown ? { card: lastKnown, seat: controller } : zoneCard ? { card: zoneCard, seat: controller } : null)
  const characteristics = target
    ? deriveCardCharacteristics(
      target.card,
      turnState.continuousEffects ?? [],
      seats,
      turnState,
    )
    : null
  const matchesTarget = targetFilter === 'any' ? true
    : targetFilter === 'creature'
    ? /\bCreature\b/i.test(characteristics?.typeLine ?? '')
    : targetFilter === 'token'
      ? target?.card?.isToken === true
      : targetFilter === 'artifactToken'
        ? target?.card?.isToken === true && /\bArtifact\b/i.test(characteristics?.typeLine ?? '')
    : /\b(?:Artifact|Enchantment)\b/i.test(characteristics?.typeLine ?? '')
  if (!controller || !target
    || targetController !== 'any' && target.seat.id !== controller.id
    || !matchesTarget) return

  // RV44S: a copy of a face-down permanent is a face-up nameless 2/2 (707.2).
  if (faceDownPermanent(target.card)) target = { ...target, card: faceDownCopyValues(target.card) }
  const copiedToken = withoutObjectState(structuredClone(target.card))
  const [types, subtypeLine = ''] = (target.card.type_line ?? '').split(/\s+[—-]\s+/, 2)
  const typeNames = types.trim().split(/\s+/)
  if (makeNonlegendary) {
    const legendaryIndex = typeNames.indexOf('Legendary')
    if (legendaryIndex >= 0) typeNames.splice(legendaryIndex, 1)
  } else if (makeLegendary && !typeNames.includes('Legendary')) {
    typeNames.splice(typeNames.includes('Basic') ? 1 : 0, 0, 'Legendary')
  }
  copiedToken.id = randomUUID()
  copiedToken.ownerSeatId = controller.id
  copiedToken.name = target.card.name
  copiedToken.type_line = `${typeNames.join(' ')}${subtypeLine ? ` — ${subtypeLine}` : ''}`
  copiedToken.isToken = true
  copiedToken.isRenowned = false
  copiedToken.isMonstrous = false
  copiedToken.tapped = false
  copiedToken.rotation = 0
  copiedToken.enteredTurnNumber = turnState.turnNumber
  copiedToken.keywords = [...new Set([...(copiedToken.keywords ?? []), ...addKeywords])]
  const position = findAvailableBattlefieldPosition(controller)
  copiedToken.x = position.x
  copiedToken.y = position.y
  for (const field of Object.keys(copiedToken)) {
    if (/Counters$/.test(field) && Number.isSafeInteger(copiedToken[field])) {
      delete copiedToken[field]
    }
  }
  for (const field of [
    'numberCounter',
    'damageMarked',
    'deathtouchDamageMarked',
    'showPlusOneCounters',
    'showMinusOneCounters',
    'counters',
    'attachedToCardId',
    'attachedToSeatId',
    'attachedPowerBonus',
    'attachedToughnessBonus',
    'isFlipped',
    'faceDown',
    'isFaceDown',
    'attacking',
    'blocking',
  ]) delete copiedToken[field]
  if (additionalPlusOneCounters > 0) {
    copiedToken.plusOneCounters = additionalPlusOneCounters
    copiedToken.showPlusOneCounters = true
  }
  controller.battlefieldCards.push(copiedToken)
  controller.battlefieldCount = controller.battlefieldCards.length
  if (/\bBattle\b/i.test(String(copiedToken.type_line ?? '').split('//', 1)[0])) {
    placePrintedEntryCounters(seats, turnState, controller, copiedToken, events)
  }
  events.push(
    {
      type: 'permanent-entered',
      cardId: copiedToken.id,
      seatId: controller.id,
      cardName: copiedToken.name,
      scryfallUri: copiedToken.scryfall_uri,
    },
    { type: 'token-created', seatId: controller.id, cardId: copiedToken.id, cardName: copiedToken.name },
  )
  if (additionalPlusOneCounters > 0) {
    events.push({
      type: 'counter-added',
      cardId: copiedToken.id,
      seatId: controller.id,
      counterType: '+1/+1',
      amount: additionalPlusOneCounters,
    })
  }
  return copiedToken
}

// Create a creature token and attach the source Equipment to it (Living
// Weapon, For Mirrodin!, and similar). `instruction` has `tokenName`,
// `tokenDefinition`, and `initialPlusOneCountersFromSourceX`. Nothing
// happens unless the source is an Equipment its controller still controls.
// `stackInstruction` is the instruction on the stack, which follow-up
// attachment choices locate by identity. Moved unchanged from the legacy
// `createTokenAndAttachSource` executor.
export function createTokenAttachedToSource(seats, turnState, stackObject, instruction, events,
  stackInstruction = instruction) {
  const equipment = findBattlefieldCard(seats, stackObject.sourceCardId)
  const controller = seats.find((seat) => seat.id === stackObject.controllerSeatId && !seat.isEliminated)
  if (!equipment || !controller || equipment.seat.id !== controller.id
    || !/\bEquipment\b/i.test(equipment.card.type_line ?? '')) return
  const tokenDefinition = instruction.tokenDefinition
  // RV44: token doublers and "plus a Food token" apply (614.1a); the Equipment is attached to one of the tokens.
  const tokenCount = replaceTokenCreation(seats, turnState, stackObject,
    { seatId: controller.id, amount: 1, typeLine: tokenDefinition.typeLine }, events)
  if (tokenCount < 1) return
  if (tokenCount > 1) {
    createTokensForRules(seats, turnState, stackObject, { tokenName: instruction.tokenName, count: tokenCount - 1,
      skipTokenReplacements: true, skipWorldwalkerReplacement: true, tokenDefinition },
    events, () => ({ baseCount: tokenCount - 1, count: tokenCount - 1 }))
  }
  const tokenPosition = findAvailableBattlefieldPosition(controller)
  const attachToken = {
    id: randomUUID(),
    ownerSeatId: controller.id,
    name: instruction.tokenName,
    type_line: tokenDefinition.typeLine,
    scryfall_uri: `https://scryfall.com/search?q=t%3A${encodeURIComponent((instruction.tokenName ?? 'token').toLocaleLowerCase('en'))}+t%3Atoken`,
    imageUrl: '/card-back.webp',
    power: String(tokenDefinition.power),
    toughness: String(tokenDefinition.toughness),
    colors: Array.isArray(tokenDefinition.colors) ? [...tokenDefinition.colors] : [],
    keywords: Array.isArray(tokenDefinition.keywords) ? [...tokenDefinition.keywords] : [],
    isToken: true,
    rotation: 0,
    x: tokenPosition.x,
    y: tokenPosition.y,
    enteredTurnNumber: turnState.turnNumber,
  }
  const initialCounters = instruction.initialPlusOneCountersFromSourceX === true
    ? Math.min(999, Math.max(0, equipment.card.resolvedXValue ?? 0))
    : 0
  if (initialCounters > 0) {
    attachToken.plusOneCounters = initialCounters
    attachToken.showPlusOneCounters = true
  }
  if (instruction.initialPlusOneCountersFromSourceX === true) {
    delete equipment.card.resolvedXValue
  }
  controller.battlefieldCards.push(attachToken)
  attachEquipmentToTarget(seats, equipment.card, attachToken, events, turnState, stackObject, stackInstruction)
  events.push(
    {
      type: 'permanent-entered',
      cardId: attachToken.id,
      seatId: controller.id,
      cardName: attachToken.name,
      scryfallUri: attachToken.scryfall_uri,
    },
    { type: 'token-created', seatId: controller.id, cardId: attachToken.id, cardName: attachToken.name },
    ...(initialCounters > 0 ? [{
      type: 'counter-added', cardId: attachToken.id, seatId: controller.id,
      counterType: '+1/+1', amount: initialCounters,
    }] : []),
  )
}

// Create a token copy of a permanent (copyPermanentToken): `targetCardId`,
// `targetFilter`, and `makeLegendary`. Copying an artifact token also makes
// Worldwalker Helm Maps. Moved unchanged from the legacy executor.
export function copyPermanentTokenForRules(seats, turnState, stackObject, instruction, events) {
  const target = findBattlefieldCard(seats, instruction.targetCardId)
  const isArtifactToken = target?.card?.isToken === true
    && /\bArtifact\b/i.test(deriveCardCharacteristics(
      target.card, turnState.continuousEffects ?? [], seats, turnState,
    ).typeLine)
  createCopyToken(
    seats,
    turnState,
    stackObject,
    instruction.targetCardId,
    instruction.targetFilter,
    instruction.makeLegendary !== false,
    0,
    events,
  )
  if (isArtifactToken) createWorldwalkerMapsForRules(seats, turnState, stackObject, 1, events)
}

// Create a token copy of a creature (copyCreatureToken), optionally
// sacrificing the source first, with extra +1/+1 counters, keywords, and an
// exile or sacrifice at the next end step. Moved unchanged from the legacy
// executor.
export function copyCreatureTokenForRules(seats, turnState, stackObject, instruction, events) {
  if (instruction.optionalAction === true && instruction.choice !== 'do') return
  if (instruction.sacrificeSource === true) {
    const sacrificed = sacrificePermanentForRules(seats, turnState, stackObject.sourceCardId)
    if (!sacrificed) return
    events.push(sacrificed.event)
  }
  const token = createCopyToken(
    seats,
    turnState,
    stackObject,
    instruction.targetCardId,
    // EF1: a copy of a permanent of any type (createTokenCopy `of: 'any'`).
    instruction.anyPermanent === true ? 'any' : 'creature',
    false,
    instruction.additionalPlusOneCounters,
    events,
    instruction.targetController ?? 'controller',
    instruction.makeNonlegendary === true,
    instruction.addKeywords ?? [],
    instruction.lastKnown === true,
  )
  if (token && (instruction.exileAtNextEndStep === true
    || instruction.sacrificeAtNextEndStep === true)) {
    const turnNumber = turnState.turnNumber + (turnState.step === 'endStep' ? 1 : 0)
    if (instruction.exileAtNextEndStep === true) token.exileAtNextEndStepTurnNumber = turnNumber
    if (instruction.sacrificeAtNextEndStep === true) {
      token.sacrificeAtNextEndStepTurnNumber = turnNumber
      // RV43: "sacrifice it" is for the player whose ability made it (701.21a).
      token.sacrificeAtNextEndStepControllerSeatId = stackObject.controllerSeatId
      if (typeof stackObject.sourceCardId === 'string') token.sacrificeAtNextEndStepSourceCardId = stackObject.sourceCardId
    }
    for (const keyword of instruction.temporaryKeywords ?? []) {
      getRuntimeArray(turnState, 'continuousEffects').push({ id: randomUUID(), targetCardId: token.id,
        duration: 'untilEndOfTurn', layer: 'ability', operation: { type: 'addKeyword', keyword },
        timestamp: turnState.nextEffectTimestamp ?? 1 })
      turnState.nextEffectTimestamp = (turnState.nextEffectTimestamp ?? 1) + 1
    }
  }
  // EF1: the token created, for the copy's exceptions (createTokenCopy).
  return token
}

// Create a token copy of an artifact (`source` is the card or a snapshot of
// it) under `controller`'s control: no counters, untapped, face up.
// Moved unchanged from the legacy `createArtifactTokenCopy` executor.
export function createArtifactTokenCopyForRules(seats, turnState, controller, source, events) {
  if (!controller || !source || !/\bArtifact\b/i.test(source.type_line ?? '')) return
  const token = { ...withoutObjectState(structuredClone(source)), id: randomUUID(), ownerSeatId: controller.id,
    isToken: true, isFlipped: false, isTransformed: false, isMorphedFaceDown: false,
    isDisguisedFaceDown: false, isCloakedFaceDown: false, isManifestedFaceDown: false,
    isRenowned: false, isMonstrous: false, rotation: 0, damageMarked: 0,
    deathtouchDamageMarked: false, enteredTurnNumber: turnState.turnNumber }
  for (const field of Object.keys(token)) {
    if (/Counters$/.test(field) && Number.isSafeInteger(token[field])) delete token[field]
  }
  const position = findAvailableBattlefieldPosition(controller)
  token.x = position.x
  token.y = position.y
  controller.battlefieldCards ??= []
  controller.battlefieldCards.push(token)
  events.push({ type: 'permanent-entered', cardId: token.id, seatId: controller.id,
    cardName: token.name, typeLine: token.type_line, scryfallUri: token.scryfall_uri },
  { type: 'token-created', cardId: token.id, seatId: controller.id, cardName: token.name })
}

// Return the Auras attached to a permanent (only the controller's with
// `controllerSeatId: 'controller'`) to their owners' hands. Moved unchanged
// from rules-instructions.mjs.

export function createGraveyardCreatureCopyTokenForRules(seats, turnState, stackObject, instruction, events) {
  const graveyard = seats.find((seat) =>
    seat.graveyardCards?.some((card) => card.id === instruction.targetCardId))
  const card = graveyard?.graveyardCards.find((item) => item.id === instruction.targetCardId)
  const controller = seats.find((seat) =>
    seat.id === stackObject.controllerSeatId && !seat.isEliminated)
  if (!instruction.targetCardId || !graveyard || !card || !controller
    || card.isToken === true || !/\bCreature\b/i.test(card.type_line ?? '')
    || card.cmc !== instruction.manaValue) return
  graveyard.graveyardCards.splice(graveyard.graveyardCards.indexOf(card), 1)
  graveyard.graveyardCount = graveyard.graveyardCards.length
  graveyard.exileCards ??= []
  graveyard.exileCards.push(card)
  graveyard.exileCount = graveyard.exileCards.length
  const position = findAvailableBattlefieldPosition(controller)
  const [types, subtypes = ''] = (card.type_line ?? '').split(/\s+[—-]\s+/, 2)
  const token = {
    ...card,
    id: randomUUID(),
    ownerSeatId: controller.id,
    type_line: `Token ${[...new Set([...types.replace(/^Token\s+/i, '').split(/\s+/), 'Creature', ...(instruction.addArtifact ? ['Artifact'] : [])])].join(' ')} — ${[...new Set([...(instruction.replaceSubtypes ? [] : subtypes.split(/\s+/).filter(Boolean)), instruction.addSubtype ?? 'Zombie'])].join(' ')}`,
    power: String(instruction.power ?? 4),
    toughness: String(instruction.toughness ?? 4),
    colors: instruction.colors ?? [...new Set([...(card.colors?.length ? card.colors : ['B']), ...(instruction.addColor ? [instruction.addColor] : [])])],
    isToken: true,
    isFlipped: false,
    isTransformed: false,
    rotation: 0,
    x: position.x,
    y: position.y,
    damageMarked: 0,
    enteredTurnNumber: turnState.turnNumber,
  }
  // RV44 (707.9d): the changes set power and toughness, and a copy with its color set isn't colorless by Devoid.
  noteCopyDefinedStats(token, { power: true, toughness: true })
  if (instruction.colors) token.keywords = (token.keywords ?? []).filter((keyword) => String(keyword).toLocaleLowerCase('en') !== 'devoid')
  controller.battlefieldCards ??= []
  controller.battlefieldCards.push(token)
  for (const keyword of instruction.temporaryKeywords ?? []) {
    getRuntimeArray(turnState, 'continuousEffects').push({ id: randomUUID(), targetCardId: token.id,
      duration: 'untilEndOfTurn', layer: 'ability', operation: { type: 'addKeyword', keyword },
      timestamp: turnState.nextEffectTimestamp ?? 1 })
    turnState.nextEffectTimestamp = (turnState.nextEffectTimestamp ?? 1) + 1
  }
  events.push({
    type: 'permanent-entered',
    cardId: token.id,
    seatId: controller.id,
    cardName: token.name,
    scryfallUri: token.scryfall_uri,
  }, {
    type: 'token-created',
    cardId: token.id,
    tokenName: token.name,
    seatId: controller.id,
  })
}

// Create a token copy of the Equipment that granted this ability. Moved unchanged from rules-instructions.mjs.
export function createEquipmentSourceCopyTokenForRules(seats, turnState, stackObject, instruction, events) {
  const source = findBattlefieldCard(seats, stackObject.sourceCardId)
  const controller = seats.find((seat) =>
    seat.id === stackObject.controllerSeatId && !seat.isEliminated)
  if (!source || !controller || !/\bEquipment\b/i.test(source.card.type_line ?? '')) {
    return 'The Equipment to copy is no longer on the battlefield.'
  }
  const position = findAvailableBattlefieldPosition(controller)
  const copy = structuredClone(source.card)
  copy.id = randomUUID()
  copy.ownerSeatId = controller.id
  copy.isToken = true
  copy.attachedToCardId = undefined
  copy.damageMarked = 0
  copy.rotation = 0
  copy.x = position.x
  copy.y = position.y
  copy.enteredTurnNumber = turnState.turnNumber
  controller.battlefieldCards.push(copy)
  events.push({
    type: 'permanent-entered',
    cardId: copy.id,
    seatId: controller.id,
    cardName: copy.name,
    scryfallUri: copy.scryfall_uri,
  })
  events.push({ type: 'token-created', seatId: controller.id, cardId: copy.id, cardName: copy.name })
}

// The source becomes a copy of the target permanent until end of turn,
// optionally keeping one of its own activated abilities. Moved unchanged from rules-instructions.mjs.
export function becomeCopyUntilEndOfTurnForRules(seats, turnState, stackObject, instruction, events) {
  const source = findBattlefieldCard(seats, stackObject.sourceCardId)
  const target = findBattlefieldCard(seats, instruction.targetCardId)
  if (!source || !target) return
  const characteristics = deriveCardCharacteristics(
    target.card, turnState.continuousEffects ?? [], seats, turnState,
  )
  const fields = [
    'name', 'type_line', 'mana_cost', 'cmc', 'colors', 'keywords',
    'keywordValues', 'keywordCosts', 'oracle_text', 'power', 'toughness',
    'loyalty', 'defense', 'produced_mana', 'card_faces', 'rulesKeywordAbilities',
    'landRulesDefinition', 'landRulesDefinitions', 'chosenColor',
    'chosenCreatureType', 'chosenLandType', 'chosenCardName',
    'chosenProtectionColor', 'chosenProtectionColorId', 'startingIntensity',
    'copiedActivatedAbilities', 'copiedTriggeredAbilities',
  ]
  if (!source.card.temporaryCopyOriginal) {
    source.card.temporaryCopyOriginal = {
      fields,
      values: Object.fromEntries(fields
        .filter((field) => Object.hasOwn(source.card, field))
        .map((field) => [field, structuredClone(source.card[field])])),
    }
  }
  const copiedValues = Object.fromEntries(fields
    .filter((field) => Object.hasOwn(target.card, field))
    .map((field) => [field, structuredClone(target.card[field])]))
  copiedValues.name = target.card.name
  copiedValues.type_line = characteristics.typeLine
  copiedValues.colors = [...characteristics.colors]
  copiedValues.keywords = [...characteristics.keywords]
  if (characteristics.power !== null) copiedValues.power = String(characteristics.power)
  if (characteristics.toughness !== null) copiedValues.toughness = String(characteristics.toughness)
  const copiedActivatedAbilities =
    getCardActivatedAbilityDefinition(target.card, seats)?.activatedAbilities ?? []
  const retainedActivatedAbility = instruction.retainActivatedAbilityId
    ? getCardActivatedAbilityDefinition(source.card, seats)?.activatedAbilities?.find(
      (ability) => ability.abilityId === instruction.retainActivatedAbilityId,
    )
    : null
  copiedValues.copiedActivatedAbilities = [
    ...copiedActivatedAbilities,
    ...(retainedActivatedAbility ? [structuredClone(retainedActivatedAbility)] : []),
  ]
  const copiedTriggeredAbilities = [
    ...getCardTriggers(target.card),
    ...getCopiedTriggers(target.card),
  ]
  if (copiedTriggeredAbilities.length > 0) {
    copiedValues.copiedTriggeredAbilities = copiedTriggeredAbilities
  }
  for (const field of fields) {
    if (Object.hasOwn(copiedValues, field)) source.card[field] = copiedValues[field]
    else delete source.card[field]
  }
  source.card.temporaryCopyExpiresTurnNumber = turnState.turnNumber
  events.push({
    type: 'permanent-copied',
    cardId: source.card.id,
    targetCardId: target.card.id,
    seatId: source.seat.id,
    cardName: source.card.name,
  })
}

// Put the source card from its owner's hand onto the battlefield (tapped
// with `tapped`). Moved unchanged from rules-instructions.mjs.

const COPY_STATE_FIELDS = ['exiledWithCardId', 'imprintedCardId', 'damageMarked', 'deathtouchDamageMarked',
  'plusOneCounters', 'minusOneCounters', 'counters', 'showPlusOneCounters', 'showMinusOneCounters',
  'attachedToCardId', 'attachedToSeatId', 'attacking', 'blocking', 'linkedExileReturnsByTokenId']

// Create a token under the controller's control that's a copy of `card`
// (rule 707.2), with the copy's exceptions (rule 707.9b):
// { power, toughness, colors, addTypes, removeSupertypes, addSubtypes,
//   addKeywords, oracleText }. Returns the token.
export function createCardCopyTokenForRules(seats, turnState, controller, card, exceptions, events) {
  const token = withoutObjectState(structuredClone(card))
  for (const field of Object.keys(token)) {
    if (/Counters$/.test(field) && Number.isSafeInteger(token[field])) delete token[field]
  }
  for (const field of COPY_STATE_FIELDS) delete token[field]
  const position = findAvailableBattlefieldPosition(controller)
  Object.assign(token, {
    id: randomUUID(), ownerSeatId: controller.id,
    type_line: `Token ${String(card.type_line ?? '').replace(/^Token\s+/i, '')}`,
    keywords: [...(card.keywords ?? [])],
    isToken: true, isFlipped: false, isTransformed: false, isMorphedFaceDown: false, isDisguisedFaceDown: false,
    isCloakedFaceDown: false, isManifestedFaceDown: false, isRenowned: false, isMonstrous: false,
    rotation: 0, damageMarked: 0, enteredTurnNumber: turnState.turnNumber, x: position.x, y: position.y,
  })
  // RV44: the exceptions are written on the token and on its face (a double-faced or Adventure card), as every token copy's are
  // (engine/copy-exceptions.mjs): they are part of its copiable values (707.9b).
  applyTokenCopyExceptions(token, { addTypes: exceptions.addTypes, removeSupertypes: exceptions.removeSupertypes, setCardTypes: exceptions.setCardTypes,
    setSubtypes: exceptions.setSubtypes, addSubtypes: exceptions.addSubtypes, basePower: exceptions.power, baseToughness: exceptions.toughness,
    setColors: exceptions.colors })
  if (exceptions.addKeywords?.length) {
    for (const object of [token, ...(Array.isArray(token.card_faces) ? token.card_faces.slice(0, 1) : [])]) {
      object.keywords = [...new Set([...(object.keywords ?? []), ...exceptions.addKeywords])]
    }
  }
  if (exceptions.oracleText !== undefined) token.oracle_text = exceptions.oracleText
  controller.battlefieldCards ??= []
  controller.battlefieldCards.push(token)
  controller.battlefieldCount = controller.battlefieldCards.length
  if (/\bBattle\b/i.test(String(token.type_line ?? '').split('//', 1)[0])) {
    placePrintedEntryCounters(seats, turnState, controller, token, events)
  }
  events.push({ type: 'permanent-entered', cardId: token.id, seatId: controller.id, cardName: token.name,
    typeLine: token.type_line },
  { type: 'token-created', cardId: token.id, seatId: controller.id, tokenName: token.name })
  return token
}

// A token copy of a creature card for a keyword (Embalm, Eternalize, Squad,
// Offspring, Encore, ...). Moved unchanged from rules-instructions.mjs.
export function createKeywordCopyToken(seats, seat, source, turnState, events, overrides = {}) {
  const frontTypeLine = source.type_line.split('//', 1)[0]
  const [cardTypes, subtypeText = ''] = frontTypeLine.split('—', 2)
  const copyCardTypes = overrides.notLegendary === true
    ? cardTypes.replace(/\bLegendary\b/i, '').trim()
    : cardTypes.trim()
  const subtypes = subtypeText.trim().split(/\s+/).filter(Boolean)
  if (overrides.addSubtype
    && !subtypes.some((subtype) =>
      subtype.toLocaleLowerCase('en') === overrides.addSubtype.toLocaleLowerCase('en'))) {
    subtypes.push(overrides.addSubtype)
  }
  const position = findAvailableBattlefieldPosition(seat)
  const token = {
    id: randomUUID(),
    ownerSeatId: seat.id,
    name: source.name,
    type_line: `Token ${copyCardTypes}${subtypes.length > 0 ? ` — ${subtypes.join(' ')}` : ''}`,
    scryfall_uri: source.scryfall_uri,
    imageUrl: source.imageUrl ?? '/card-back.webp',
    power: overrides.power ?? source.power,
    toughness: overrides.toughness ?? source.toughness,
    loyalty: source.loyalty,
    keywords: [
      ...(source.keywords ?? []),
      ...(overrides.encore === true ? ['Haste'] : []),
    ],
    keywordValues: source.keywordValues,
    keywordCosts: source.keywordCosts,
    colors: overrides.colors ?? source.colors ?? [],
    oracle_text: source.oracle_text,
    cmc: 0,
    mana_cost: '',
    isToken: true,
    isRenowned: false,
    isMonstrous: false,
    rotation: 0,
    x: position.x,
    y: position.y,
    enteredTurnNumber: turnState.turnNumber,
  }
  noteCopyDefinedStats(token, { power: overrides.power !== undefined, toughness: overrides.toughness !== undefined })
  if (overrides.addSubtype === 'Zombie' && overrides.encore !== true) {
    Object.defineProperty(token, 'isEmbalmedToken', { value: true, enumerable: false, writable: true, configurable: true })
  }
  const keywordCounterError = initializeKeywordCounters(token)
  if (keywordCounterError) return { ok: false, error: keywordCounterError }
  if (token.keywords.some((keyword) =>
    typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'echo')) {
    token.echoDue = true
  }
  if (overrides.encore === true) token.encoreTokenTurnNumber = turnState.turnNumber
  const bloodthirst = bloodthirstCounterAmount(token, seat.id, seats, turnState)
  if (!bloodthirst.ok) return bloodthirst
  applyEntryBloodthirst(token, bloodthirst.amount, seat, events)
  seat.battlefieldCards.push(token)
  events.push(
    {
      type: 'permanent-entered',
      cardId: token.id,
      seatId: seat.id,
      cardName: token.name,
      scryfallUri: token.scryfall_uri,
    },
    { type: 'token-created', seatId: seat.id, cardId: token.id, cardName: token.name },
  )
  return { ok: true, token }
}

// Whether the Aura can enchant the target permanent (303.4).
