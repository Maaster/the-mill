import {
  deriveCardCharacteristics,
  evaluateSourceCondition,
  findBattlefieldCard,
  isCreature,
  isProtectedFromCard,
} from '../rules-characteristics.mjs'
import { getCardEquipAbility, getCardRuleDefinition, getCardSpell } from '../card-rules.mjs'
import { clearCardAttachments } from '../rules-state.mjs'
import { canAuraEnchantPlayer, playerEnchantKind } from '../engine/auras.mjs'
import { enteredInThisBatch } from '../engine/damage-history.mjs'

export function getEquipmentAttachmentProfile(card) {
  const definition = getCardRuleDefinition(card)
  const equip = getCardEquipAbility(card)
  if (!definition?.attachmentProfile && !equip) return null
  const profile = {
    ...equip?.attached,
    ...definition?.attachmentProfile,
  }
  return {
    powerBonus: profile.powerBonus,
    toughnessBonus: profile.toughnessBonus,
    setBasePowerToughness: profile.setBasePowerToughness,
    grantedKeywords: profile.grantedKeywords,
    grantedHexproofFromQualities: profile.grantedHexproofFromQualities,
    grantedKeywordValues: profile.grantedKeywordValues,
    grantedKeywordValuesFromAttachedCreaturePower:
      profile.grantedKeywordValuesFromAttachedCreaturePower,
    grantedKeywordsIfExiledCardsHave: profile.grantedKeywordsIfExiledCardsHave,
    grantedKeywordsWhileAttacking: profile.grantedKeywordsWhileAttacking,
    grantedKeywordsWhileUntapped: profile.grantedKeywordsWhileUntapped,
    grantedKeywordsDuringYourTurn: profile.grantedKeywordsDuringYourTurn,
    grantedKeywordsOutsideYourTurn: profile.grantedKeywordsOutsideYourTurn,
    removesFlyingFromAttachedCreature: profile.removesFlyingFromAttachedCreature,
    preventsNoncombatDamageToAttachedCreature:
      profile.preventsNoncombatDamageToAttachedCreature,
    grantedKeywordsIfLegendary: profile.grantedKeywordsIfLegendary,
    grantedKeywordsIfCounterAtLeast: profile.grantedKeywordsIfCounterAtLeast,
    grantedKeywordsIfControllerControlsSubtype:
      profile.grantedKeywordsIfControllerControlsSubtype,
    grantedKeywordsIfEquipmentAttachedAtLeast:
      profile.grantedKeywordsIfEquipmentAttachedAtLeast,
    grantsGoadToAttachedCreature: profile.grantsGoadToAttachedCreature,
    preventsAllDamageToAttachedCreatureIfControllerLifeAtLeast:
      profile.preventsAllDamageToAttachedCreatureIfControllerLifeAtLeast,
    preventsAllDamageToAttachedCreatureIfControllerHasFullParty:
      profile.preventsAllDamageToAttachedCreatureIfControllerHasFullParty,
    chooseNameAndCreatureTypeOnAttach: profile.chooseNameAndCreatureTypeOnAttach,
    grantsGoadToAttachedCreature: profile.grantsGoadToAttachedCreature,
    preventsAllDamageToAttachedCreatureIfControllerLifeAtLeast:
      profile.preventsAllDamageToAttachedCreatureIfControllerLifeAtLeast,
    grantedSubtypes: profile.grantedSubtypes,
    grantedTypes: profile.grantedTypes,
    grantedColors: profile.grantedColors,
    grantedAllCreatureTypes: profile.grantedAllCreatureTypes,
    allNonlegendaryCreatureCardNames: profile.allNonlegendaryCreatureCardNames,
    firstStrikeWhileBlockingOrBlockedBySubtype:
      profile.firstStrikeWhileBlockingOrBlockedBySubtype,
    canBlockAdditional: profile.canBlockAdditional,
    attachedBecomesCreature: profile.attachedBecomesCreature,
    scalingBonus: profile.scalingBonus,
    conditionalBonus: profile.conditionalBonus,
    conditionalBonuses: profile.conditionalBonuses,
    cantBeBlockedByMoreThanOne: profile.cantBeBlockedByMoreThanOne,
    cantBeBlockedByPowerAtMost: profile.cantBeBlockedByPowerAtMost,
    cantBeBlockedByPowerAtLeast: profile.cantBeBlockedByPowerAtLeast,
    cantBeBlockedExceptBySubtype: profile.cantBeBlockedExceptBySubtype,
    cantBeBlockedBySubtypes: profile.cantBeBlockedBySubtypes,
    cantBeBlockedByFlying: profile.cantBeBlockedByFlying,
    allowOpponentTarget: profile.allowOpponentTarget,
    cantAttackController: profile.cantAttackController,
    cantBeSacrificed: profile.cantBeSacrificed,
    damageEqualsToughnessIfToughnessGreater: profile.damageEqualsToughnessIfToughnessGreater,
    mustBeBlockedBySubtype: profile.mustBeBlockedBySubtype,
    mustBeBlockedWhileAttacking: profile.mustBeBlockedWhileAttacking,
    doesNotUntapWhileAttached: profile.doesNotUntapWhileAttached,
    protectionFromCommanderColors: profile.protectionFromCommanderColors,
    protectionColorChoiceOnAttach: profile.protectionColorChoiceOnAttach,
    otherCommanderPowerBonus: profile.otherCommanderPowerBonus,
    otherCommanderToughnessBonus: profile.otherCommanderToughnessBonus,
    otherCommanderGrantedKeywords: profile.otherCommanderGrantedKeywords,
  }
}

export function clearAttachedEquipmentModifiers(seats, equipmentCard) {
  for (const seat of seats) {
    for (const card of seat.battlefieldCards ?? []) {
      if (!card.attachedEquipmentModifiersBySourceId) continue
      delete card.attachedEquipmentModifiersBySourceId[equipmentCard.id]
      if (Object.keys(card.attachedEquipmentModifiersBySourceId).length === 0) {
        delete card.attachedEquipmentModifiersBySourceId
      }
    }
  }
  delete equipmentCard.attachedAllNonlegendaryCreatureCardNames
  delete equipmentCard.attachedFirstStrikeWhileBlockingOrBlockedBySubtype
}

export function applyAttachmentProfile(card, profile, targetCard) {
  if (!profile) return
  if (Number.isSafeInteger(profile.powerBonus)) card.attachedPowerBonus = profile.powerBonus
  if (Number.isSafeInteger(profile.toughnessBonus)) card.attachedToughnessBonus = profile.toughnessBonus
  const validBaseValue = (value) => value === 'controllerLifeTotal' || Number.isSafeInteger(value)
  if (profile.setBasePowerToughness
    && validBaseValue(profile.setBasePowerToughness.power)
    && validBaseValue(profile.setBasePowerToughness.toughness)) {
    if (profile.setBasePowerToughness.power === 'controllerLifeTotal') {
      card.attachedBasePowerFromControllerLifeTotal = true
    } else card.attachedBasePower = profile.setBasePowerToughness.power
    if (profile.setBasePowerToughness.toughness === 'controllerLifeTotal') {
      card.attachedBaseToughnessFromControllerLifeTotal = true
    } else card.attachedBaseToughness = profile.setBasePowerToughness.toughness
  }
  if (Array.isArray(profile.grantedKeywords) && profile.grantedKeywords.length > 0) {
    card.attachedGrantedKeywords = [...profile.grantedKeywords]
  }
  if (Array.isArray(profile.grantedHexproofFromQualities)
    && profile.grantedHexproofFromQualities.length > 0) {
    card.attachedGrantedHexproofFromQualities = [...profile.grantedHexproofFromQualities]
  }
  if (profile.grantedKeywordValues && typeof profile.grantedKeywordValues === 'object') {
    card.attachedGrantedKeywordValues = structuredClone(profile.grantedKeywordValues)
    card.attachedGrantedKeywords = [...new Set([
      ...(card.attachedGrantedKeywords ?? []),
      ...Object.keys(profile.grantedKeywordValues),
    ])]
  }
  if (Array.isArray(profile.grantedKeywordValuesFromAttachedCreaturePower)
    && profile.grantedKeywordValuesFromAttachedCreaturePower.length > 0) {
    card.attachedGrantedKeywordValuesFromAttachedCreaturePower =
      [...profile.grantedKeywordValuesFromAttachedCreaturePower]
    card.attachedGrantedKeywords = [...new Set([
      ...(card.attachedGrantedKeywords ?? []),
      ...profile.grantedKeywordValuesFromAttachedCreaturePower,
    ])]
  }
  if (Array.isArray(profile.grantedKeywordsIfExiledCardsHave)) {
    card.attachedGrantedKeywordsIfExiledCardsHave =
      [...profile.grantedKeywordsIfExiledCardsHave]
  }
  if (Array.isArray(profile.grantedKeywordsWhileAttacking)
    && profile.grantedKeywordsWhileAttacking.length > 0) {
    card.attachedGrantedKeywordsWhileAttacking = [...profile.grantedKeywordsWhileAttacking]
  }
  if (Array.isArray(profile.grantedKeywordsWhileUntapped)
    && profile.grantedKeywordsWhileUntapped.length > 0) {
    card.attachedGrantedKeywordsWhileUntapped = [...profile.grantedKeywordsWhileUntapped]
  }
  if (Array.isArray(profile.grantedKeywordsDuringYourTurn)
    && profile.grantedKeywordsDuringYourTurn.length > 0) {
    card.attachedGrantedKeywordsDuringYourTurn = [...profile.grantedKeywordsDuringYourTurn]
  }
  if (Array.isArray(profile.grantedKeywordsOutsideYourTurn)
    && profile.grantedKeywordsOutsideYourTurn.length > 0) {
    card.attachedGrantedKeywordsOutsideYourTurn = [...profile.grantedKeywordsOutsideYourTurn]
  }
  if (Array.isArray(profile.grantedKeywordsIfLegendary)
    && profile.grantedKeywordsIfLegendary.length > 0) {
    card.attachedGrantedKeywordsIfLegendary = [...profile.grantedKeywordsIfLegendary]
  }
  if (profile.grantedKeywordsIfCounterAtLeast
    && typeof profile.grantedKeywordsIfCounterAtLeast === 'object') {
    card.attachedGrantedKeywordsIfCounterAtLeast =
      structuredClone(profile.grantedKeywordsIfCounterAtLeast)
  }
  if (Array.isArray(profile.grantedKeywordsIfControllerControlsSubtype)) {
    card.attachedGrantedKeywordsIfControllerControlsSubtype =
      structuredClone(profile.grantedKeywordsIfControllerControlsSubtype)
  }
  if (profile.grantedKeywordsIfEquipmentAttachedAtLeast
    && typeof profile.grantedKeywordsIfEquipmentAttachedAtLeast === 'object') {
    card.attachedGrantedKeywordsIfEquipmentAttachedAtLeast =
      structuredClone(profile.grantedKeywordsIfEquipmentAttachedAtLeast)
  }
  if (profile.grantsGoadToAttachedCreature === true) {
    card.attachedGrantsGoadToAttachedCreature = true
  }
  if (profile.removesFlyingFromAttachedCreature === true) {
    card.attachedRemovesFlyingFromAttachedCreature = true
  }
  if (profile.preventsNoncombatDamageToAttachedCreature === true) {
    card.attachedPreventsNoncombatDamageToAttachedCreature = true
  }
  if (Number.isSafeInteger(profile.preventsAllDamageToAttachedCreatureIfControllerLifeAtLeast)) {
    card.attachedPreventsAllDamageToAttachedCreatureIfControllerLifeAtLeast =
      profile.preventsAllDamageToAttachedCreatureIfControllerLifeAtLeast
  }
  if (profile.preventsAllDamageToAttachedCreatureIfControllerHasFullParty === true) {
    card.attachedPreventsAllDamageToAttachedCreatureIfControllerHasFullParty = true
  }
  if (profile.chooseNameAndCreatureTypeOnAttach === true) {
    card.attachedChooseNameAndCreatureTypeOnAttach = true
  }
  if (profile.grantsGoadToAttachedCreature === true) {
    card.attachedGrantsGoadToAttachedCreature = true
  }
  if (Number.isSafeInteger(profile.preventsAllDamageToAttachedCreatureIfControllerLifeAtLeast)) {
    card.attachedPreventsAllDamageToAttachedCreatureIfControllerLifeAtLeast =
      profile.preventsAllDamageToAttachedCreatureIfControllerLifeAtLeast
  }
  if (Array.isArray(profile.grantedSubtypes) && profile.grantedSubtypes.length > 0) {
    card.attachedGrantedSubtypes = [...profile.grantedSubtypes]
  }
  if (Array.isArray(profile.grantedTypes) && profile.grantedTypes.length > 0) {
    card.attachedGrantedTypes = [...profile.grantedTypes]
  }
  if (Array.isArray(profile.grantedColors) && profile.grantedColors.length > 0) {
    card.attachedGrantedColors = [...profile.grantedColors]
  }
  if (profile.grantedAllCreatureTypes === true) card.attachedAllCreatureTypes = true
  if (profile.allNonlegendaryCreatureCardNames === true) {
    card.attachedAllNonlegendaryCreatureCardNames = true
  }
  if (Array.isArray(profile.firstStrikeWhileBlockingOrBlockedBySubtype)) {
    card.attachedFirstStrikeWhileBlockingOrBlockedBySubtype =
      [...profile.firstStrikeWhileBlockingOrBlockedBySubtype]
  }
  if (profile.doesNotUntapWhileAttached === true) card.attachedDoesNotUntapWhileAttached = true
  if (profile.protectionFromCommanderColors === true) {
    card.attachedProtectionFromCommanderColors = true
  }
  if (Number.isSafeInteger(profile.otherCommanderPowerBonus)) {
    card.attachedOtherCommanderPowerBonus = profile.otherCommanderPowerBonus
  }
  if (Number.isSafeInteger(profile.otherCommanderToughnessBonus)) {
    card.attachedOtherCommanderToughnessBonus = profile.otherCommanderToughnessBonus
  }
  if (Array.isArray(profile.otherCommanderGrantedKeywords)) {
    card.attachedOtherCommanderGrantedKeywords = [...profile.otherCommanderGrantedKeywords]
  }
  if (profile.canBlockAdditional === true) card.attachedCanBlockAdditional = true
  if (profile.attachedBecomesCreature === true) card.attachedBecomesCreature = true
  if (profile.scalingBonus && typeof profile.scalingBonus === 'object') {
    card.attachedScaling = structuredClone(profile.scalingBonus)
  }
  if (profile.conditionalBonus && typeof profile.conditionalBonus === 'object') {
    card.attachedConditionalBonus = structuredClone(profile.conditionalBonus)
  }
  if (Array.isArray(profile.conditionalBonuses)) {
    card.attachedConditionalBonuses = structuredClone(profile.conditionalBonuses)
  }
  if (profile.cantBeBlockedByMoreThanOne === true) {
    card.attachedCantBeBlockedByMoreThanOne = true
  }
  if (Number.isSafeInteger(profile.cantBeBlockedByPowerAtMost)) {
    card.attachedCantBeBlockedByPowerAtMost = profile.cantBeBlockedByPowerAtMost
  }
  if (Number.isSafeInteger(profile.cantBeBlockedByPowerAtLeast)) {
    card.attachedCantBeBlockedByPowerAtLeast = profile.cantBeBlockedByPowerAtLeast
  }
  if (typeof profile.cantBeBlockedExceptBySubtype === 'string') {
    card.attachedCantBeBlockedExceptBySubtype = profile.cantBeBlockedExceptBySubtype
  }
  if (Array.isArray(profile.cantBeBlockedBySubtypes)) {
    card.attachedCantBeBlockedBySubtypes = [...profile.cantBeBlockedBySubtypes]
  }
  if (profile.cantBeBlockedByFlying === true) card.attachedCantBeBlockedByFlying = true
  if (profile.cantAttackController === true) card.attachedCantAttackController = true
  if (profile.cantBeSacrificed === true) card.attachedCantBeSacrificed = true
  if (profile.damageEqualsToughnessIfToughnessGreater === true) {
    card.attachedDamageEqualsToughnessIfToughnessGreater = true
  }
  if (typeof profile.mustBeBlockedBySubtype === 'string') {
    card.attachedMustBeBlockedBySubtype = profile.mustBeBlockedBySubtype
  }
  if (profile.mustBeBlockedWhileAttacking === true) {
    card.attachedMustBeBlockedWhileAttacking = true
  }
  if (targetCard) {
    const modifiers = {
      ...(Array.isArray(card.attachedGrantedHexproofFromQualities)
        ? { hexproofFromQualities: card.attachedGrantedHexproofFromQualities }
        : {}),
      ...(card.attachedGrantedKeywordValues
        ? { keywordValues: card.attachedGrantedKeywordValues }
        : {}),
      ...(card.attachedGrantedKeywordValuesFromAttachedCreaturePower
        ? {
          keywordValuesFromAttachedCreaturePower:
            card.attachedGrantedKeywordValuesFromAttachedCreaturePower,
        }
        : {}),
      ...(profile.doesNotUntapWhileAttached === true
        ? { doesNotUntapWhileAttached: true }
        : {}),
    }
    if (Object.keys(modifiers).length > 0) {
      targetCard.attachedEquipmentModifiersBySourceId ??= {}
      targetCard.attachedEquipmentModifiersBySourceId[card.id] = modifiers
    }
  }
}

export function attachEquipmentToTarget(
  seats,
  equipmentCard,
  targetCard,
  events,
  turnState,
  stackObject,
  instruction,
) {
  const previousTargetCardId = equipmentCard.attachedToCardId
  const profile = getEquipmentAttachmentProfile(equipmentCard)
  clearAttachedEquipmentModifiers(seats, equipmentCard)
  delete equipmentCard.attachedBasePower
  delete equipmentCard.attachedBaseToughness
  delete equipmentCard.attachedBasePowerFromControllerLifeTotal
  delete equipmentCard.attachedBaseToughnessFromControllerLifeTotal
  delete equipmentCard.attachedScaling
  equipmentCard.attachedToCardId = targetCard.id
  // RV44 (704.5p): a permanent that is an Equipment only through another effect becomes unattached when it no longer is one (rules-state.mjs).
  if (/\bArtifact\b/i.test(equipmentCard.type_line ?? '') && !/\bEquipment\b/i.test(equipmentCard.type_line)
    && /\bEquipment\b/i.test(deriveCardCharacteristics(equipmentCard, turnState?.continuousEffects ?? [], seats, turnState).typeLine)) equipmentCard.attachedByGrantedEquip = true
  if (previousTargetCardId !== targetCard.id
    && profile?.protectionColorChoiceOnAttach === true) {
    delete equipmentCard.chosenProtectionColor
  }
  applyAttachmentProfile(
    equipmentCard,
    profile,
    targetCard,
  )
  // "As it becomes attached, choose ...": the resolving effect asks next
  // (the effect engine turns queued attachment choices into decisions).
  if (previousTargetCardId !== targetCard.id
    && profile?.protectionColorChoiceOnAttach === true && stackObject) {
    stackObject.pendingAttachmentChoices ??= []
    stackObject.pendingAttachmentChoices.push({ kind: 'protectionColor', equipmentCardId: equipmentCard.id,
      targetCardId: targetCard.id })
  }
  if (previousTargetCardId !== targetCard.id
    && profile?.chooseNameAndCreatureTypeOnAttach === true) {
    delete equipmentCard.chosenCreatureName
    delete equipmentCard.chosenCreatureType
    if (stackObject) {
      stackObject.pendingAttachmentChoices ??= []
      stackObject.pendingAttachmentChoices.push({ kind: 'nameAndType', equipmentCardId: equipmentCard.id,
        targetCardId: targetCard.id })
    }
  }
  if (previousTargetCardId !== targetCard.id) {
    if (typeof previousTargetCardId === 'string') {
      events.push({
        type: 'equipment-became-unattached',
        cardId: equipmentCard.id,
        targetCardId: previousTargetCardId,
      })
    }
    events.push({
      type: 'permanent-became-attached',
      cardId: equipmentCard.id,
      sourceCardId: equipmentCard.id,
      targetCardId: targetCard.id,
    })
  }
}

// RV43: what a permanent was paid, chosen, granted or scheduled belongs to that object, not to its copiable values (707.2):
// a token copy wasn't kicked, makes its own "as this enters" choices, and isn't sacrificed with the original.

export function returnAurasFromPermanentForRules(seats, turnState, stackObject, instruction, events) {
  const target = findBattlefieldCard(seats, instruction.targetCardId)
  if (!target) return
  const attachedAuras = seats.flatMap((seat) =>
    (seat.battlefieldCards ?? [])
      .filter((card) => card.attachedToCardId === target.card.id
        && /\bAura\b/i.test(card.type_line ?? '')
        && (instruction.controllerSeatId !== 'controller'
          || seat.id === stackObject.controllerSeatId))
      .map((card) => ({ seat, card })))
  for (const { seat, card } of attachedAuras) {
    const ownerSeatId = Number.isSafeInteger(card.ownerSeatId)
      ? card.ownerSeatId
      : seat.id
    const owner = seats.find((item) => item.id === ownerSeatId)
    if (!owner) return 'The Aura owner is no longer at the table.'
    clearCardAttachments(seats, card.id)
    seat.battlefieldCards.splice(seat.battlefieldCards.indexOf(card), 1)
    turnState.continuousEffects = (turnState.continuousEffects ?? [])
      .filter((effect) => effect.sourceCardId !== card.id && effect.targetCardId !== card.id)
    turnState.replacementEffects = (turnState.replacementEffects ?? [])
      .filter((effect) => effect.sourceCardId !== card.id && effect.targetCardId !== card.id)
    card.plusOneCounters = 0
    card.minusOneCounters = 0
    card.chargeCounters = 0
    card.damageMarked = 0
    delete card.attachedToCardId
    owner.handCards ??= []
    owner.handCards.push(card)
    owner.handCount = owner.handCards.length
    events.push({
      type: 'permanent-returned-to-hand',
      cardId: card.id,
      seatId: owner.id,
      cardName: card.name,
    })
  }
}

// Exile a creature card with the given mana value from a graveyard and
// create a token copy of it with the instruction's changes (by default a 4/4
// black Zombie). Moved unchanged from rules-instructions.mjs.

export function auraHasNothingToEnchant(seats, turnState, card, controllerSeatId) {
  if (!/\bAura\b/i.test((card?.type_line ?? '').split('//', 1)[0])) return false
  const gyFilter = getCardSpell(card)?.permanent?.enchantGraveyardCard
  if (gyFilter || /\bEnchant [^\n]*\bgraveyard\b/i.test(card.oracle_text ?? '')) {
    const types = Array.isArray(gyFilter?.types) && gyFilter.types.length > 0 ? gyFilter.types : ['Creature', 'Instant']
    return !seats.some((seat) => (seat.graveyardCards ?? []).some((gyCard) =>
      gyCard.isToken !== true
      && types.some((t) => new RegExp(`\\b${t}\\b`, 'i').test((gyCard.type_line ?? '').split('//', 1)[0]))))
  }
  if (playerEnchantKind(card) !== null) return !seats.some((seat) => canAuraEnchantPlayer(seats, turnState, card, seat.id, controllerSeatId))
  // RV46S: what enters at the same time can't be enchanted (engine/entry-batch.mjs).
  return !seats.some((seat) => (seat.battlefieldCards ?? []).some((host) => !enteredInThisBatch(turnState, host.id)
    && canAuraEnchantCreature(card, { card: host, seat }, controllerSeatId, seats, turnState)))
}

// P6.3F: Gather Specimens (#45) — "If a creature would enter the battlefield under an opponent's control this turn, it enters under your control instead."

export function canAuraEnchantCreature(aura, target, controllerSeatId, seats, turnState) {
  if (!aura || !/\bAura\b/i.test(aura.type_line ?? '') || !target) return false
  const characteristics = deriveCardCharacteristics(
    target.card,
    turnState.continuousEffects ?? [],
    seats,
    turnState,
  )
  if ((characteristics.cantBeEnchantedByOtherAuras === true
    && !(characteristics.cantBeEnchantedByOtherAurasSourceIds ?? []).includes(aura.id))
    || characteristics.cantBeEnchantedKeepExisting === true) return false
  const auraChars = deriveCardCharacteristics(aura, turnState.continuousEffects ?? [], seats, turnState)
  if (!/doesn't remove (?:this Aura|Auras)/i.test(aura.oracle_text ?? '')
    && isProtectedFromCard(characteristics, aura, auraChars, {
      seats, turnState, sourceSeatId: controllerSeatId, targetSeatId: target.seat?.id,
    })) return false
  const enchants = getCardSpell(aura)?.target?.permanentWhere
  if (enchants) {
    return evaluateSourceCondition({ objects: { card: target.card.id }, match: enchants }, seats, turnState, controllerSeatId, aura.id)
  }
  const auraText = (aura.isTransformed ? aura.card_faces?.[1]?.oracle_text : aura.card_faces?.[0]?.oracle_text) || aura.oracle_text || ''
  const enchantText = /(?:^|\n)Enchant ([^\n(]+)/i.exec(auraText)?.[1]?.trim()
  if (!enchantText) return false
  const targetIsCreature = isCreature(target.card, characteristics)
  const targetIsArtifact = /\bArtifact\b/i.test(characteristics.typeLine)
  const targetIsLand = /\bLand\b/i.test(characteristics.typeLine)
  const targetIsEnchantment = /\bEnchantment\b/i.test(characteristics.typeLine)
  const targetIsPlaneswalker = /\bPlaneswalker\b/i.test(characteristics.typeLine)
  const canEnchant = /^permanent\b/i.test(enchantText)
    || (/^nonland permanent\b/i.test(enchantText) && !targetIsLand)
    || (/^creature, land, or planeswalker\b/i.test(enchantText) && (targetIsCreature || targetIsLand || targetIsPlaneswalker))
    || (/^creature or planeswalker\b/i.test(enchantText) && (targetIsCreature || targetIsPlaneswalker))
    || (/^artifact or creature\b/i.test(enchantText) && (targetIsArtifact || targetIsCreature))
    || (/^artifact or enchantment\b/i.test(enchantText) && (targetIsArtifact || targetIsEnchantment))
    || (/^creature\b/i.test(enchantText) && targetIsCreature)
    || (/^artifact\b/i.test(enchantText) && targetIsArtifact)
    || (/^land\b/i.test(enchantText) && targetIsLand)
    || (/^enchantment\b/i.test(enchantText) && targetIsEnchantment)
    || (/^planeswalker\b/i.test(enchantText) && targetIsPlaneswalker)
  return Boolean(canEnchant
    && (!/\byou control\b/i.test(enchantText) || target.seat.id === controllerSeatId)
    && (!/\b(?:an opponent controls|you don't control)\b/i.test(enchantText) || target.seat.id !== controllerSeatId))
}

// An Augment spell that could not attach returns to its owner's hand.
export function returnAugmentCardToHand(seats, stackObject) {
  if (stackObject?.augmentFromHand !== true || !stackObject.cardSnapshot) return false
  const owner = seats.find((seat) => seat.id === stackObject.ownerSeatId)
  if (!owner) return false
  owner.handCards ??= []
  if (!owner.handCards.some((card) => card.id === stackObject.cardSnapshot.id)) {
    owner.handCards.push(stackObject.cardSnapshot)
  }
  owner.handCount = owner.handCards.length
  delete stackObject.augmentFromHand
  return true
}
