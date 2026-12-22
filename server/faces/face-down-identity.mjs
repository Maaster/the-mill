// Strict allowlist of public runtime properties that may appear on a face-down
// card shown to a viewer who may not look at its identity (CR 708.2, 406.3).
// All card-identity fields (name, catalogId, rarity, set, collector_number,
// all_parts, color_identity, layout, oracle_text, mana_cost, cmc, imageUrl,
// backImageUrl, backName, card_faces, stickers, nameStickers, namedCard,
// chosenCardName, printedName, plottedTurnNumber, etc.) are excluded by construction.
const PUBLIC_FACE_DOWN_RUNTIME_KEYS = new Set([
  // Instance identity & table layout
  'id',
  'ownerSeatId',
  'x',
  'y',
  'rotation',
  'tapped',
  'isFlipped',
  'faceDown',
  'exiledFaceDown',
  'enteredTurnNumber',
  'summoningSick',
  'isToken',
  'isCommander',
  'battlefieldExits',
  // Public attachments, links & combat/damage state
  'attachedToCardId',
  'attachedToSeatId',
  'pairedCardId',
  'damageMarked',
  'deathtouchDamageMarked',
  'saddledTurnNumber',
  'isCrewedThisTurn',
  'crewedByAssassinTurnNumber',
  'crewedByCardIdsThisTurn',
  'crewActivatedTurnNumber',
  'isRenowned',
  'isMonstrous',
  'isSuspected',
  'goadedBySeatIds',
  'goadedUntilTurn',
  'cantBeBlockedBySeatIdsUntilTurn',
  'blockingRestrictionUntilTurn',
  'doesNotUntapWhileSourceTappedCardIds',
  'returnAtNextUntap',
  // Public counters
  'counters',
  'plusOneCounters',
  'minusOneCounters',
  'showPlusOneCounters',
  'numberCounter',
  'showNumberCounter',
  'chargeCounters',
  'fadeCounters',
  'timeCounters',
  'ageCounters',
  'miningCounters',
  'hatchlingCounters',
  'depletionCounters',
  'luckCounters',
  'loreCounters',
  'levelCounters',
  // Public face-down mechanism flags (CR 708.2, 708.6, 702.75a, 702.143a)
  'isFaceDown',
  'isMorphedFaceDown',
  'isMegamorphFaceDown',
  'isDisguisedFaceDown',
  'isManifestedFaceDown',
  'isCloakedFaceDown',
  'isIllusionaryMaskFaceDown',
  'isArtifactCreature55FaceDown',
  'isCybershipCybermanFaceDown',
  'isForestLandFaceDown',
  'isHorrorFaceDown',
  'isMagarFaceDown',
  'isForetoldFaceDown',
  'isHideawayFaceDown',
  'hideawaySourceCardId',
  'exiledWithCardId',
  'isHidden',
  // Public derived characteristics (when pre-populated)
  'derivedPower',
  'derivedToughness',
  'derivedKeywords',
  'abilitiesRemoved',
  'activeEffects',
])

// Whether a card on the battlefield (or permanent-like object) is face down (CR 708.2).
export function isFaceDownPermanent(card) {
  return Boolean(
    card && typeof card === 'object' && (
      card.isFlipped === true
      || card.faceDown === true
      || card.isFaceDown === true
      || card.isMorphedFaceDown === true
      || card.isDisguisedFaceDown === true
      || card.isCloakedFaceDown === true
      || card.isManifestedFaceDown === true
      || card.isMegamorphFaceDown === true
      || card.isIllusionaryMaskFaceDown === true
      || card.isArtifactCreature55FaceDown === true
      || card.isCybershipCybermanFaceDown === true
      || card.isHorrorFaceDown === true
      || card.isForestLandFaceDown === true
      || card.isMagarFaceDown === true
    ),
  )
}

export function clearRulesFaceDownFlags(card) {
  if (card?.isMorphedFaceDown !== true && card?.isDisguisedFaceDown !== true
    && card?.isCloakedFaceDown !== true && card?.isManifestedFaceDown !== true
    && card?.isMegamorphFaceDown !== true && card?.isIllusionaryMaskFaceDown !== true
    && card?.isArtifactCreature55FaceDown !== true && card?.isFaceDown !== true
    && card?.isCybershipCybermanFaceDown !== true && card?.isHorrorFaceDown !== true
    && card?.isForestLandFaceDown !== true && card?.isMagarFaceDown !== true) return
  card.isFlipped = false
  delete card.isMorphedFaceDown
  delete card.isDisguisedFaceDown
  delete card.isCloakedFaceDown
  delete card.isManifestedFaceDown
  delete card.isMegamorphFaceDown
  delete card.isIllusionaryMaskFaceDown
  delete card.isArtifactCreature55FaceDown
  delete card.isFaceDown
  delete card.isCybershipCybermanFaceDown
  delete card.isHorrorFaceDown
  delete card.isForestLandFaceDown
  delete card.isMagarFaceDown
  delete card.magarNotedName
  delete card.magarNotedCardSnapshot
}

// Whether a card in any zone (battlefield or exile) is face down (CR 708.2, 406.3).
export function isCardFaceDown(card) {
  return Boolean(
    card && typeof card === 'object' && (
      isFaceDownPermanent(card)
      || card.exiledFaceDown === true
      || card.isForetoldFaceDown === true
      || card.isHideawayFaceDown === true
    ),
  )
}

// Whether a permanent is active and face-up (not phased out under CR 702.26b
// and not face-down under CR 708.2). Non-battlefield cards without these flags
// return true so hand/graveyard/exile/stack statics continue to function.
export function isPermanentActiveFaceUp(card) {
  if (!card || typeof card !== 'object') return false
  if (card.isPhasedOut === true) return false
  return !isFaceDownPermanent(card)
}

// Shared predicate for whether a stack object represents a face-down spell or
// an ability whose source snapshot is face down (Morph, Disguise, Manifest,
// Cloak, Illusionary Mask, or generic faceDown).
export function isFaceDownStackItem(item) {
  if (!item || typeof item !== 'object') return false
  if (item.morphCast === true || item.disguiseCast === true) return true
  const snapshot = item.cardSnapshot
  if (!snapshot || typeof snapshot !== 'object') return false
  return snapshot.isMorphedFaceDown === true
    || snapshot.isDisguisedFaceDown === true
    || snapshot.isManifestedFaceDown === true
    || snapshot.isCloakedFaceDown === true
    || snapshot.isIllusionaryMaskFaceDown === true
    || snapshot.faceDown === true
}

export function getRedactedFaceDownStackLabel(item) {
  return item?.morphCast === true || item?.disguiseCast === true || item?.kind === 'spell'
    ? 'Face-down creature spell'
    : 'Face-down creature ability'
}

// The card as players see it who may not look at it (708.2, 406.3).
// `faceDownKind`: 'creature' on the battlefield or stack, 'card' in exile.
export function hideFaceDownCardIdentity(card, faceDownKind = 'creature') {
  if (!card || typeof card !== 'object') return card
  const hiddenCard = {}
  for (const key of PUBLIC_FACE_DOWN_RUNTIME_KEYS) {
    if (Object.prototype.hasOwnProperty.call(card, key) && card[key] !== undefined) {
      hiddenCard[key] = card[key]
    }
  }
  if (faceDownKind === 'card') {
    return {
      ...hiddenCard,
      name: 'Face-down card',
      type_line: 'Card',
      scryfall_uri: '',
      imageUrl: '/card-back.webp',
    }
  }
  if (card.isForestLandFaceDown === true) {
    return {
      ...hiddenCard,
      name: 'Face-down card',
      type_line: 'Land — Forest',
      scryfall_uri: '',
      imageUrl: '/card-back.webp',
      colors: [],
      keywords: [],
    }
  }
  const isArtifact55 = card.isArtifactCreature55FaceDown === true
  const isCyberman = card.isCybershipCybermanFaceDown === true
  const isHorror = card.isHorrorFaceDown === true
  const isMagar = card.isMagarFaceDown === true
  const typeLine = isCyberman
    ? 'Artifact Creature — Cyberman'
    : isArtifact55
      ? 'Artifact Creature'
      : isHorror
        ? 'Creature — Horror'
        : 'Creature'
  const power = isArtifact55 ? '5' : isMagar ? '3' : '2'
  const toughness = isArtifact55 ? '5' : isMagar ? '3' : '2'
  const hasWardTwo = card.isCloakedFaceDown === true || card.isDisguisedFaceDown === true
  return {
    ...hiddenCard,
    name: 'Face-down card',
    type_line: typeLine,
    scryfall_uri: '',
    imageUrl: '/card-back.webp',
    power,
    toughness,
    colors: [],
    keywords: hasWardTwo ? ['Ward'] : [],
    ...(hasWardTwo ? { keywordValues: { Ward: 2 } } : {}),
  }
}
