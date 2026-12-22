import {
  isValidKeywordCosts,
  isValidKeywordValues,
} from '../rules-characteristics.mjs'
import { clearCardAttachments } from '../rules-state.mjs'
import { isValidCardImageUrl } from '../decks/card-images.mjs'
import { isValidCardKeywords, isValidCardTokens, sanitizeCardTokens } from './card-validation.mjs'

export function toggleCardFace(seats, cardId) {
  if (typeof cardId !== 'string' || !cardId) {
    return { ok: false, error: 'The card flip is invalid.' }
  }

  const card = seats.flatMap((seat) => seat.battlefieldCards).find((item) => item.id === cardId)
  if (!card) return { ok: false, error: 'That card is no longer on a battlefield.' }
  if (card.isMorphedFaceDown === true || card.isDisguisedFaceDown === true
    || card.isCloakedFaceDown === true || card.isManifestedFaceDown === true) {
    return { ok: false, error: 'Pay the appropriate face-up cost to turn this creature face up.' }
  }

  card.isFlipped = !card.isFlipped
  return { ok: true }
}

export function toggleCardTransform(seats, cardId) {
  if (typeof cardId !== 'string' || !cardId) {
    return { ok: false, error: 'The card transform is invalid.' }
  }

  const card = seats.flatMap((seat) => [...seat.handCards, ...seat.battlefieldCards])
    .find((item) => item.id === cardId)
  if (!card || !card.backImageUrl) return { ok: false, error: 'That card has no transformed face.' }

  card.isTransformed = !card.isTransformed
  return { ok: true }
}

export function rotateBattlefieldCard(seats, cardId, direction) {
  if (typeof cardId !== 'string' || !cardId || (direction !== -1 && direction !== 1)) {
    return { ok: false, error: 'The card rotation is invalid.' }
  }

  const card = seats.flatMap((seat) => seat.battlefieldCards).find((item) => item.id === cardId)
  if (!card) return { ok: false, error: 'That card is no longer on a battlefield.' }

  const currentRotation = Number.isInteger(card.rotation) ? card.rotation : 0
  card.rotation = (currentRotation + direction * 90 + 360) % 360
  return { ok: true }
}

export function untapBattlefieldCards(seat) {
  if (!seat || !Array.isArray(seat.battlefieldCards)) {
    return { ok: false, error: 'The battlefield is invalid.' }
  }

  for (const card of seat.battlefieldCards) card.rotation = 0
  return { ok: true }
}

export function deleteBattlefieldCard(seats, cardId) {
  if (typeof cardId !== 'string' || !cardId) {
    return { ok: false, error: 'The card selection is invalid.' }
  }

  const seat = seats.find((item) => item.battlefieldCards.some((card) => card.id === cardId))
  if (!seat) return { ok: false, error: 'That card is no longer on a battlefield.' }

  clearCardAttachments(seats, cardId)
  seat.battlefieldCards = seat.battlefieldCards.filter((card) => card.id !== cardId)
  seat.battlefieldCount = seat.battlefieldCards.length
  return { ok: true }
}

export function createTokenOnBattlefield(seats, payload) {
  if (typeof payload?.cardId !== 'string' || !payload.cardId
    || !Array.isArray(payload.tokenIds ?? [payload.tokenId])
    || !(payload.tokenIds ?? [payload.tokenId]).length
    || (payload.tokenIds ?? [payload.tokenId]).length > 32
    || !(payload.tokenIds ?? [payload.tokenId]).every((tokenId) => typeof tokenId === 'string' && tokenId)) {
    return { ok: false, error: 'The token creation request is invalid.' }
  }

  const seat = seats.find((item) => item.battlefieldCards.some((card) => card.id === payload.cardId))
  const sourceCard = seat?.battlefieldCards.find((card) => card.id === payload.cardId)
  const tokenIds = payload.tokenIds ?? [payload.tokenId]
  const tokens = tokenIds.map((tokenId) => sourceCard?.tokens?.find((item) => item.id === tokenId))
  if (!seat || !sourceCard || tokens.some((token) => !token || !isValidCardTokens([token]))) {
    return { ok: false, error: 'That card has no matching token to create.' }
  }
  if (seat.battlefieldCards.length + tokens.length > 500) {
    return { ok: false, error: 'Battlefield card limit (500) reached.' }
  }

  const x = Number.isFinite(sourceCard.x) ? sourceCard.x : 50
  const y = Number.isFinite(sourceCard.y) ? sourceCard.y : 50
  tokens.forEach((token, index) => {
    const [tokenDetails] = sanitizeCardTokens([token])
    seat.battlefieldCards.push({
      id: crypto.randomUUID(),
      name: tokenDetails.name,
      type_line: tokenDetails.type_line,
      scryfall_uri: tokenDetails.scryfall_uri,
      imageUrl: tokenDetails.imageUrl ?? '/card-back.webp',
      power: tokenDetails.power,
      toughness: tokenDetails.toughness,
      loyalty: tokenDetails.loyalty,
      keywords: tokenDetails.keywords,
      keywordValues: tokenDetails.keywordValues,
      keywordCosts: tokenDetails.keywordCosts,
      colors: tokenDetails.colors,
      oracle_text: tokenDetails.oracle_text,
      x: Math.max(0, Math.min(100, x + 8 + index * 8)),
      y: Math.max(0, Math.min(100, y + 8)),
    })
  })
  return { ok: true }
}

export function toggleCardCounters(seats, cardId) {
  if (typeof cardId !== 'string' || !cardId) {
    return { ok: false, error: 'The counter toggle request is invalid.' }
  }

  const card = seats.flatMap((seat) => seat.battlefieldCards).find((item) => item.id === cardId)
  if (!card) return { ok: false, error: 'That card is no longer on a battlefield.' }

  card.plusOneCounters = Number.isInteger(card.plusOneCounters) ? card.plusOneCounters : 0
  card.showPlusOneCounters = !card.showPlusOneCounters
  return { ok: true }
}

export function adjustPlusOneCounters(seats, payload) {
  if (typeof payload?.cardId !== 'string' || !payload.cardId
    || (payload.delta !== 1 && payload.delta !== -1)) {
    return { ok: false, error: 'The counter adjustment is invalid.' }
  }

  const card = seats.flatMap((seat) => seat.battlefieldCards).find((item) => item.id === payload.cardId)
  if (!card || !card.showPlusOneCounters) {
    return { ok: false, error: 'That card counter display is not available.' }
  }

  const currentCount = Number.isInteger(card.plusOneCounters) ? card.plusOneCounters : 0
  card.plusOneCounters = Math.max(-999, Math.min(999, currentCount + payload.delta))
  return { ok: true }
}

function getStartingLoyaltyCounter(card) {
  if (!/\bPlaneswalker\b/i.test(card?.type_line ?? '') || typeof card.loyalty !== 'string' || !/^\d+$/.test(card.loyalty)) {
    return undefined
  }
  const loyalty = Number(card.loyalty)
  return Number.isSafeInteger(loyalty) ? loyalty : undefined
}

export function toggleCardNumberCounter(seats, cardId) {
  if (typeof cardId !== 'string' || !cardId) {
    return { ok: false, error: 'The counter toggle request is invalid.' }
  }

  const card = seats.flatMap((seat) => seat.battlefieldCards).find((item) => item.id === cardId)
  if (!card) return { ok: false, error: 'That card is no longer on a battlefield.' }

  const startingLoyalty = getStartingLoyaltyCounter(card)
  const currentlyShown = card.showNumberCounter ?? (startingLoyalty !== undefined)
  card.numberCounter = Number.isInteger(card.numberCounter) ? card.numberCounter : startingLoyalty ?? 0
  card.showNumberCounter = !currentlyShown
  return { ok: true }
}

export function adjustCardNumberCounter(seats, payload) {
  if (typeof payload?.cardId !== 'string' || !payload.cardId
    || (payload.delta !== 1 && payload.delta !== -1)) {
    return { ok: false, error: 'The counter adjustment is invalid.' }
  }

  const card = seats.flatMap((seat) => seat.battlefieldCards).find((item) => item.id === payload.cardId)
  const startingLoyalty = card && getStartingLoyaltyCounter(card)
  if (!card || !(card.showNumberCounter ?? (startingLoyalty !== undefined))) {
    return { ok: false, error: 'That card counter display is not available.' }
  }

  const currentCount = Number.isInteger(card.numberCounter) ? card.numberCounter : startingLoyalty ?? 0
  const minimumCount = startingLoyalty === undefined ? -999 : 0
  card.numberCounter = Math.max(minimumCount, Math.min(999, currentCount + payload.delta))
  return { ok: true }
}

export function toggleCardPowerToughness(seats, cardId) {
  if (typeof cardId !== 'string' || !cardId) {
    return { ok: false, error: 'The P/T toggle request is invalid.' }
  }

  const card = seats.flatMap((seat) => seat.battlefieldCards).find((item) => item.id === cardId)
  if (!card) {
    return { ok: false, error: 'That card is not on a battlefield.' }
  }

  card.powerModifier = Number.isInteger(card.powerModifier) ? card.powerModifier : 0
  card.toughnessModifier = Number.isInteger(card.toughnessModifier) ? card.toughnessModifier : 0
  card.showPowerToughness = !card.showPowerToughness
  return { ok: true }
}

export function adjustCardPowerToughness(seats, payload) {
  if (typeof payload?.cardId !== 'string' || !payload.cardId
    || (payload.stat !== 'power' && payload.stat !== 'toughness')
    || (payload.delta !== 1 && payload.delta !== -1)) {
    return { ok: false, error: 'The P/T adjustment is invalid.' }
  }

  const card = seats.flatMap((seat) => seat.battlefieldCards).find((item) => item.id === payload.cardId)
  if (!card || !card.showPowerToughness) {
    return { ok: false, error: 'That P/T display is not available.' }
  }

  const modifierKey = payload.stat === 'power' ? 'powerModifier' : 'toughnessModifier'
  const currentModifier = Number.isInteger(card[modifierKey]) ? card[modifierKey] : 0
  card[modifierKey] = Math.max(-999, Math.min(999, currentModifier + payload.delta))
  return { ok: true }
}

export function setDungeonRoom(seats, seatId, payload) {
  if (!Number.isInteger(seatId) || typeof payload?.cardId !== 'string' || !payload.cardId
    || !Number.isInteger(payload.roomIndex) || payload.roomIndex < 0) {
    return { ok: false, error: 'The Dungeon room selection is invalid.' }
  }

  const seat = seats.find((item) => item.id === seatId)
  const card = seat?.battlefieldCards.find((item) => item.id === payload.cardId)
  if (!card || card.type_line.split('—')[0].trim().toLocaleLowerCase('en') !== 'dungeon') {
    return { ok: false, error: 'That Dungeon is not on your battlefield.' }
  }

  const roomCount = (card.oracle_text ?? '').split(/\r?\n/).filter((line) => /^.+?\s+—\s+.+$/.test(line)).length
  if (payload.roomIndex >= roomCount) return { ok: false, error: 'That Dungeon room does not exist.' }
  card.dungeonRoom = payload.roomIndex
  card.dungeonCompleted = false
  return { ok: true }
}

export function copyCardToBattlefield(seats, payload) {
  const card = payload?.card
  if (typeof card?.name !== 'string' || typeof card?.type_line !== 'string'
    || !isValidCardImageUrl(card?.imageUrl)
    || typeof card?.scryfall_uri !== 'string' || !card.scryfall_uri.startsWith('https://scryfall.com/card/')
    || (card.cmc !== undefined && (typeof card.cmc !== 'number' || !Number.isFinite(card.cmc) || card.cmc < 0))
    || (card.mana_cost !== undefined && (typeof card.mana_cost !== 'string' || card.mana_cost.length > 120))
    || (card.backImageUrl !== undefined && !isValidCardImageUrl(card.backImageUrl))
    || (card.loyalty !== undefined && (typeof card.loyalty !== 'string' || card.loyalty.length > 24))
    || (card.oracle_text !== undefined && card.oracle_text !== null
      && (typeof card.oracle_text !== 'string' || card.oracle_text.length > 10000))
    || !isValidCardKeywords(card.keywords)
    || !isValidKeywordValues(card.keywordValues)
    || !isValidKeywordCosts(card.keywordCosts)
    || !isValidCardTokens(card.tokens)
    || !Number.isInteger(payload.targetSeatId)
    || !Number.isFinite(payload.x)
    || !Number.isFinite(payload.y)) {
    return { ok: false, error: 'The card copy is invalid.' }
  }

  const targetSeat = seats.find((seat) => seat.id === payload.targetSeatId)
  if (!targetSeat) return { ok: false, error: 'That battlefield does not exist.' }
  if (targetSeat.battlefieldCards.length >= 500) {
    return { ok: false, error: 'Battlefield card limit (500) reached.' }
  }

  targetSeat.battlefieldCards.push({
    id: crypto.randomUUID(),
    name: card.name.slice(0, 120),
    type_line: card.type_line.slice(0, 120),
    scryfall_uri: card.scryfall_uri,
    imageUrl: card.imageUrl,
    cmc: card.cmc,
    mana_cost: card.mana_cost,
    keywords: card.keywords,
    keywordValues: card.keywordValues ? { ...card.keywordValues } : undefined,
    keywordCosts: card.keywordCosts ? structuredClone(card.keywordCosts) : undefined,
    backImageUrl: card.backImageUrl,
    tags: card.tags,
    tokens: sanitizeCardTokens(card.tokens),
    power: card.power,
    toughness: card.toughness,
    loyalty: card.loyalty,
    powerModifier: card.powerModifier,
    toughnessModifier: card.toughnessModifier,
    showPowerToughness: card.showPowerToughness,
    colors: card.colors ? [...card.colors] : undefined,
    oracle_text: card.oracle_text,
    isToken: card.isToken === true,
    isFlipped: card.isFlipped === true,
    isTransformed: card.isTransformed === true,
    rotation: Number.isInteger(card.rotation) ? card.rotation : 0,
    x: Math.max(0, Math.min(100, payload.x)),
    y: Math.max(0, Math.min(100, payload.y)),
  })
  return { ok: true }
}

export function makeTokenCopy(seats, cardId) {
  if (typeof cardId !== 'string' || !cardId) {
    return { ok: false, error: 'The token copy request is invalid.' }
  }

  const sourceSeat = seats.find((seat) => seat.battlefieldCards.some((card) => card.id === cardId))
  const sourceCard = sourceSeat?.battlefieldCards.find((card) => card.id === cardId)
  if (!sourceSeat || !sourceCard) return { ok: false, error: 'That card is no longer on a battlefield.' }

  const x = Number.isFinite(sourceCard.x) ? sourceCard.x : 50
  const y = Number.isFinite(sourceCard.y) ? sourceCard.y : 50
  const response = copyCardToBattlefield(seats, {
    card: sourceCard,
    targetSeatId: sourceSeat.id,
    x: x + 8,
    y: y + 8,
  })
  if (!response.ok) return response

  const copy = sourceSeat.battlefieldCards.at(-1)
  copy.isToken = true
  copy.tags = [...new Set([...(sourceCard.tags ?? []), 'Token'])]
  return { ok: true }
}

export function denoteCardAsToken(seats, cardId) {
  if (typeof cardId !== 'string' || !cardId) {
    return { ok: false, error: 'The token designation is invalid.' }
  }

  const card = seats.flatMap((seat) => seat.battlefieldCards).find((item) => item.id === cardId)
  if (!card) return { ok: false, error: 'That card is no longer on a battlefield.' }

  card.isToken = true
  card.tags = [...new Set([...(card.tags ?? []), 'Token'])]
  return { ok: true }
}

export function changeBattlefieldCardPrinting(seats, payload, actingSeatId) {
  if (typeof payload?.cardId !== 'string' || !payload.cardId
    || !isValidCardImageUrl(payload?.imageUrl)
    || (payload.backImageUrl !== undefined && payload.backImageUrl !== null && !isValidCardImageUrl(payload.backImageUrl))
    || (payload.scryfall_uri !== undefined && (typeof payload.scryfall_uri !== 'string' || !payload.scryfall_uri.startsWith('https://scryfall.com/card/')))) {
    return { ok: false, error: 'The card printing request is invalid.' }
  }

  const cardSeat = seats.find((seat) => seat.battlefieldCards.some((item) => item.id === payload.cardId))
  const card = cardSeat?.battlefieldCards.find((item) => item.id === payload.cardId)
  if (!cardSeat || !card) return { ok: false, error: 'That card is no longer on a battlefield.' }
  if (actingSeatId !== undefined && cardSeat.id !== actingSeatId) {
    return { ok: false, error: 'You can only change the printing of cards on your own battlefield.' }
  }
  if (card.isFlipped) return { ok: false, error: 'Face-down cards cannot have their printing changed.' }

  card.imageUrl = payload.imageUrl
  if (payload.backImageUrl) {
    card.backImageUrl = payload.backImageUrl
  } else if (!Array.isArray(card.card_faces) || card.card_faces.length < 2) {
    delete card.backImageUrl
  }
  if (payload.scryfall_uri) card.scryfall_uri = payload.scryfall_uri
  if (payload.image_updated_at !== undefined) {
    if (typeof payload.image_updated_at === 'string' && payload.image_updated_at) {
      card.image_updated_at = payload.image_updated_at
    } else {
      delete card.image_updated_at
    }
  }
  if (Array.isArray(card.card_faces) && card.card_faces.length > 0) {
    const faceImageUris = Array.isArray(payload.faceImageUris) ? payload.faceImageUris : undefined
    card.card_faces = card.card_faces.map((face, index) => {
      const candidateUris = faceImageUris?.[index]
      const validCandidateUris = candidateUris && typeof candidateUris === 'object'
        ? Object.fromEntries(Object.entries(candidateUris).filter(([, value]) => isValidCardImageUrl(value)))
        : null
      if (validCandidateUris && Object.keys(validCandidateUris).length > 0) {
        return { ...face, image_uris: validCandidateUris }
      }
      if (!face?.image_uris) return face
      if (index === 0) return { ...face, image_uris: { grid: payload.imageUrl } }
      if (index === 1 && payload.backImageUrl) return { ...face, image_uris: { grid: payload.backImageUrl } }
      return face
    })
  }
  return { ok: true }
}
