import { putCardIntoGraveyard } from '../rules-state/graveyard-moves.mjs'
import { restoreAwakenedLandCharacteristics } from '../rules-characteristics.mjs'
import { bumpExileGen, bumpGraveyardGen, stripZoneChangeCounters } from '../engine/zone-generation.mjs'
import { clearExileState } from '../engine/exile-and-escape-helpers.mjs'
import { restoreSculptingSteelCopy } from '../card-rules/card-copy.mjs'
import { clearCardAttachments, countBattlefieldExit } from '../rules-state.mjs'
import {
  getFetchableBasicLands,
  isValidCardTokens,
  sanitizeCardTokens,
} from './card-validation.mjs'
import {
  clearBattlefieldCountersAndMarks,
  clearBattlefieldState,
  removeBattlefieldCard,
  removeCardFromSeat,
  revealMorphedCard,
} from './zone-exit-cleanup.mjs'
import {
  adjustCardNumberCounter,
  adjustCardPowerToughness,
  adjustPlusOneCounters,
  changeBattlefieldCardPrinting,
  copyCardToBattlefield,
  createTokenOnBattlefield,
  deleteBattlefieldCard,
  denoteCardAsToken,
  makeTokenCopy,
  rotateBattlefieldCard,
  setDungeonRoom,
  toggleCardCounters,
  toggleCardFace,
  toggleCardNumberCounter,
  toggleCardPowerToughness,
  toggleCardTransform,
  untapBattlefieldCards,
} from './sandbox-permanent-mutations.mjs'

export {
  adjustCardNumberCounter,
  adjustCardPowerToughness,
  adjustPlusOneCounters,
  changeBattlefieldCardPrinting,
  clearBattlefieldState,
  copyCardToBattlefield,
  createTokenOnBattlefield,
  deleteBattlefieldCard,
  denoteCardAsToken,
  getFetchableBasicLands,
  isValidCardTokens,
  makeTokenCopy,
  rotateBattlefieldCard,
  sanitizeCardTokens,
  setDungeonRoom,
  toggleCardCounters,
  toggleCardFace,
  toggleCardNumberCounter,
  toggleCardPowerToughness,
  toggleCardTransform,
  untapBattlefieldCards,
}

export function moveCardToCommandZone(seats, payload) {
  if (typeof payload?.id !== 'string' || !payload.id
    || !Number.isInteger(payload.targetSeatId)
    || (payload.zone !== 'commander' && payload.zone !== 'partner' && payload.zone !== 'companion')) {
    return { ok: false, error: 'The command-zone move is invalid.' }
  }

  const targetSeat = seats.find((seat) => seat.id === payload.targetSeatId)
  if (!targetSeat) return { ok: false, error: 'That seat does not exist.' }
  if (targetSeat.pendingInspection || targetSeat.pendingDiscover || targetSeat.pendingCascade || targetSeat.pendingLandcycling) {
    return { ok: false, error: 'Resolve your current library choice first.' }
  }

  if (payload.zone === 'commander') {
    if (targetSeat.commanderCard) return { ok: false, error: 'The commander slot is occupied.' }
    const card = removeCardFromSeat(seats, targetSeat, payload.id)
    if (!card) return { ok: false, error: 'That card is not in your zones.' }
    targetSeat.commanderCard = card
    return { ok: true }
  }

  if (targetSeat.partnerCommanderCard || targetSeat.companionCard) {
    return { ok: false, error: `The ${payload.zone} slot is occupied.` }
  }
  const card = removeCardFromSeat(seats, targetSeat, payload.id)
  if (!card) return { ok: false, error: 'That card is not in your zones.' }
  const isPartnerCommander = payload.zone === 'partner'
    || (Array.isArray(targetSeat.commanderIds) && targetSeat.commanderIds.includes(card.id))
  if (isPartnerCommander) {
    targetSeat.partnerCommanderCard = card
  } else {
    targetSeat.companionCard = card
  }
  return { ok: true }
}

export function moveCardToBattlefield(seats, payload) {
  if (typeof payload?.id !== 'string' || !payload.id
    || !Number.isInteger(payload.targetSeatId)
    || !Number.isFinite(payload.x)
    || !Number.isFinite(payload.y)
    || (payload.sourceZone !== undefined && payload.sourceZone !== 'graveyard')) {
    return { ok: false, error: 'The card move is invalid.' }
  }

  const targetSeat = seats.find((seat) => seat.id === payload.targetSeatId)
  if (!targetSeat) return { ok: false, error: 'That battlefield does not exist.' }

  const x = Math.max(0, Math.min(100, payload.x))
  const y = Math.max(0, Math.min(100, payload.y))
  if (payload.sourceZone === 'graveyard') {
    const graveyardOwner = seats.find((seat) =>
      seat.graveyardCards?.some((card) => card.id === payload.id))
    if (!graveyardOwner) return { ok: false, error: 'That card is no longer available to move.' }
    const cardIndex = graveyardOwner.graveyardCards.findIndex((card) => card.id === payload.id)
    const [card] = graveyardOwner.graveyardCards.splice(cardIndex, 1)
    graveyardOwner.graveyardCount = graveyardOwner.graveyardCards.length
    targetSeat.battlefieldCards.push({ ...card, isMonstrous: false, x, y })
    targetSeat.battlefieldCount = targetSeat.battlefieldCards.length
    return { ok: true }
  }
  const commandZoneOwner = seats.find((seat) =>
    seat.commanderCard?.id === payload.id
    || seat.partnerCommanderCard?.id === payload.id
    || seat.companionCard?.id === payload.id)
  if (commandZoneOwner) {
    const slot = commandZoneOwner.commanderCard?.id === payload.id
      ? 'commanderCard'
      : commandZoneOwner.partnerCommanderCard?.id === payload.id
        ? 'partnerCommanderCard'
        : 'companionCard'
    const card = commandZoneOwner[slot]
    commandZoneOwner[slot] = null
    targetSeat.battlefieldCards.push({ ...card, isFlipped: false, isMonstrous: false, rotation: 0, x, y })
    return { ok: true }
  }

  const battlefieldOwner = seats.find((seat) => seat.battlefieldCards.some((card) => card.id === payload.id))

  if (battlefieldOwner) {
    const cardIndex = battlefieldOwner.battlefieldCards.findIndex((card) => card.id === payload.id)
    if (battlefieldOwner.id !== targetSeat.id) clearCardAttachments(seats, payload.id, false)
    const [card] = battlefieldOwner.battlefieldCards.splice(cardIndex, 1)
    targetSeat.battlefieldCards.push({ ...card, x, y })
    return { ok: true }
  }

  const supplementalOwner = seats.find((seat) => seat.attractionPile?.some((card) => card.id === payload.id)
    || seat.contraptionPile?.some((card) => card.id === payload.id))
  if (supplementalOwner) {
    const pile = supplementalOwner.attractionPile?.some((card) => card.id === payload.id)
      ? supplementalOwner.attractionPile
      : supplementalOwner.contraptionPile
    const cardIndex = pile.findIndex((card) => card.id === payload.id)
    const [card] = pile.splice(cardIndex, 1)
    targetSeat.battlefieldCards.push({ ...card, isFlipped: false, isMonstrous: false, x, y })
    return { ok: true }
  }

  const libraryOwner = seats.find((seat) => seat.mainDeck.some((card) => card.id === payload.id))
  if (libraryOwner) {
    const cardIndex = libraryOwner.mainDeck.findIndex((card) => card.id === payload.id)
    const [card] = libraryOwner.mainDeck.splice(cardIndex, 1)
    libraryOwner.deckCount = libraryOwner.mainDeck.length
    targetSeat.battlefieldCards.push({ ...card, isFlipped: true, isMonstrous: false, x, y })
    return { ok: true }
  }

  const handOwner = seats.find((seat) => seat.handCards.some((card) => card.id === payload.id))
  let card
  let originSeat = handOwner
  if (handOwner) {
    const cardIndex = handOwner.handCards.findIndex((item) => item.id === payload.id)
    ;[card] = handOwner.handCards.splice(cardIndex, 1)
    handOwner.handCount = handOwner.handCards.length
  } else {
    const graveyardOwner = seats.find((seat) => seat.graveyardCards?.some((item) => item.id === payload.id))
    if (graveyardOwner) {
      originSeat = graveyardOwner
      const cardIndex = graveyardOwner.graveyardCards.findIndex((item) => item.id === payload.id)
      ;[card] = graveyardOwner.graveyardCards.splice(cardIndex, 1)
      graveyardOwner.graveyardCount = Math.max(0, graveyardOwner.graveyardCount - 1)
    } else {
      const exileOwner = seats.find((seat) => seat.exileCards?.some((item) => item.id === payload.id))
      if (!exileOwner) return { ok: false, error: 'That card is no longer available to move.' }
      originSeat = exileOwner
      const cardIndex = exileOwner.exileCards.findIndex((item) => item.id === payload.id)
      ;[card] = exileOwner.exileCards.splice(cardIndex, 1)
      exileOwner.exileCount = Math.max(0, exileOwner.exileCount - 1)
      clearExileState(card)
    }
  }
  const ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : originSeat?.id
  targetSeat.battlefieldCards.push({
    ...card,
    ...(Number.isSafeInteger(ownerSeatId) ? { ownerSeatId } : {}),
    isMonstrous: false,
    x,
    y,
  })
  return { ok: true }
}

export function moveCardToHand(seats, payload) {
  if (typeof payload?.id !== 'string' || !payload.id || !Number.isInteger(payload.targetSeatId)
    || (payload.sourceZone !== undefined && !['exile', 'graveyard', 'library'].includes(payload.sourceZone))
    || (payload.sourceZone !== undefined && !Number.isInteger(payload.sourceSeatId))) {
    return { ok: false, error: 'The card move is invalid.' }
  }

  const targetSeat = seats.find((seat) => seat.id === payload.targetSeatId)
  if (!targetSeat) return { ok: false, error: 'That hand does not exist.' }

  let card
  let originSeat = null
  if (payload.sourceZone !== undefined) {
    const sourceSeat = seats.find((seat) => seat.id === payload.sourceSeatId)
    if (!sourceSeat) return { ok: false, error: `That ${payload.sourceZone} source does not exist.` }
    originSeat = sourceSeat
    const sourceCards = payload.sourceZone === 'exile' ? sourceSeat.exileCards
      : payload.sourceZone === 'graveyard' ? sourceSeat.graveyardCards
        : sourceSeat.mainDeck ?? sourceSeat.libraryCards
    const cardIndex = sourceCards?.findIndex((item) => item.id === payload.id) ?? -1
    if (cardIndex < 0) return { ok: false, error: 'That card is no longer available to move.' }
    ;[card] = sourceCards.splice(cardIndex, 1)
    if (payload.sourceZone === 'exile') {
      sourceSeat.exileCount = sourceCards.length
      clearExileState(card)
    } else {
      if (payload.sourceZone === 'graveyard') sourceSeat.graveyardCount = sourceCards.length
      else sourceSeat.deckCount = sourceCards.length
    }
  } else {
    const commandZoneOwner = seats.find((seat) => seat.commanderCard?.id === payload.id
      || seat.partnerCommanderCard?.id === payload.id
      || seat.companionCard?.id === payload.id)
    const sourceSeat = seats.find((seat) => seat.battlefieldCards.some((item) => item.id === payload.id))
    const libraryOwner = seats.find((seat) => seat.mainDeck?.some((item) => item.id === payload.id))
    if (commandZoneOwner) {
      originSeat = commandZoneOwner
      card = removeCardFromSeat(seats, commandZoneOwner, payload.id)
    } else if (sourceSeat) {
      originSeat = sourceSeat
      const cardIndex = sourceSeat.battlefieldCards.findIndex((item) => item.id === payload.id)
      clearCardAttachments(seats, payload.id)
      ;[card] = sourceSeat.battlefieldCards.splice(cardIndex, 1)
      sourceSeat.battlefieldCount = sourceSeat.battlefieldCards.length
      countBattlefieldExit(card)
      clearBattlefieldState(card)
    } else if (libraryOwner) {
      originSeat = libraryOwner
      const cardIndex = libraryOwner.mainDeck.findIndex((item) => item.id === payload.id)
      ;[card] = libraryOwner.mainDeck.splice(cardIndex, 1)
      libraryOwner.deckCount = libraryOwner.mainDeck.length
    } else {
      const graveyardOwner = seats.find((seat) => seat.graveyardCards?.some((item) => item.id === payload.id))
      if (graveyardOwner) {
        originSeat = graveyardOwner
        const cardIndex = graveyardOwner.graveyardCards.findIndex((item) => item.id === payload.id)
        ;[card] = graveyardOwner.graveyardCards.splice(cardIndex, 1)
        graveyardOwner.graveyardCount = graveyardOwner.graveyardCards.length
      } else {
        const exileOwner = seats.find((seat) => seat.exileCards?.some((item) => item.id === payload.id))
        if (!exileOwner) return { ok: false, error: 'That card is no longer in a public zone.' }
        originSeat = exileOwner
        const cardIndex = exileOwner.exileCards.findIndex((item) => item.id === payload.id)
        ;[card] = exileOwner.exileCards.splice(cardIndex, 1)
        exileOwner.exileCount = exileOwner.exileCards.length
        clearExileState(card)
      }
    }
  }
  if (!Number.isSafeInteger(card.ownerSeatId) && Number.isSafeInteger(originSeat?.id)) {
    card.ownerSeatId = originSeat.id
  }
  targetSeat.handCards ??= []
  targetSeat.handCards.push(card)
  targetSeat.handCount = targetSeat.handCards.length
  return { ok: true }
}

export function reorderHandCards(seat, cardIds) {
  if (!Array.isArray(seat?.handCards) || !Array.isArray(cardIds)
    || cardIds.length !== seat.handCards.length
    || !cardIds.every((id) => typeof id === 'string' && id)
    || new Set(cardIds).size !== cardIds.length) {
    return { ok: false, error: 'The hand order is invalid.' }
  }

  const cardsById = new Map(seat.handCards.map((card) => [card.id, card]))
  if (cardIds.some((id) => !cardsById.has(id))) {
    return { ok: false, error: 'The hand order is invalid.' }
  }

  seat.handCards = cardIds.map((id) => cardsById.get(id))
  seat.handCount = seat.handCards.length
  return { ok: true }
}

export function sortHandByManaValue(seat, cmcById = []) {
  if (!Array.isArray(seat?.handCards) || !Array.isArray(cmcById) || cmcById.length > seat.handCards.length) {
    return { ok: false, error: 'Your hand or mana values are invalid.' }
  }

  const cardsById = new Map(seat.handCards.map((card) => [card.id, card]))
  const updateIds = new Set()
  for (const update of cmcById) {
    if (typeof update?.id !== 'string' || !cardsById.has(update.id) || updateIds.has(update.id)
      || typeof update.cmc !== 'number' || !Number.isFinite(update.cmc) || update.cmc < 0) {
      return { ok: false, error: 'Your hand or mana values are invalid.' }
    }
    updateIds.add(update.id)
  }
  for (const update of cmcById) {
    const card = cardsById.get(update.id)
    if (!Number.isFinite(card.cmc) || card.cmc < 0) card.cmc = update.cmc
  }

  // CR 712.8a: in hand, a modal double-faced card has only its front face's characteristics
  // (e.g. Bala Ged Recovery // Bala Ged Sanctuary is a 3-MV Sorcery, not a Land).
  const hasLandType = (card) => {
    const frontFace = (card.card_faces?.[0]?.type_line ?? card.type_line ?? '').split('//', 1)[0]
    if (frontFace.trim()) {
      return frontFace.split(/[—-]/, 1)[0].trim().split(/\s+/).includes('Land')
    }
    return card.tags?.includes('Land') === true
  }
  seat.handCards = seat.handCards
    .map((card, index) => ({ card, index }))
    .sort((left, right) => {
      const landDifference = Number(hasLandType(right.card)) - Number(hasLandType(left.card))
      if (landDifference) return landDifference

      const leftManaValue = Number.isFinite(left.card.cmc) && left.card.cmc >= 0 ? left.card.cmc : Number.POSITIVE_INFINITY
      const rightManaValue = Number.isFinite(right.card.cmc) && right.card.cmc >= 0 ? right.card.cmc : Number.POSITIVE_INFINITY
      return leftManaValue - rightManaValue || left.index - right.index
    })
    .map(({ card }) => card)
  return { ok: true }
}

export function moveCardToLibrary(seats, payload) {
  if (typeof payload?.id !== 'string' || !payload.id
    || !Number.isInteger(payload.targetSeatId)
    || (payload.sourceZone !== undefined && !['exile', 'graveyard', 'hand'].includes(payload.sourceZone))
    || (payload.sourceZone !== undefined && !Number.isInteger(payload.sourceSeatId))
    || (payload.position !== undefined && payload.position !== 'top' && payload.position !== 'bottom')) {
    return { ok: false, error: 'The card move to the library is invalid.' }
  }

  const targetSeat = seats.find((seat) => seat.id === payload.targetSeatId)
  if (!targetSeat) return { ok: false, error: 'That library does not exist.' }
  if (!Array.isArray(targetSeat.mainDeck)) return { ok: false, error: 'That library is unavailable.' }
  const isAlreadyInTargetLibrary = targetSeat.mainDeck.some((item) => item.id === payload.id)
  if (targetSeat.mainDeck.length >= 1000 && !isAlreadyInTargetLibrary
    && payload.sourceZone === undefined) {
    return { ok: false, error: 'That library has reached its card limit.' }
  }
  let card
  if (payload.sourceZone === 'exile') {
    const sourceSeat = seats.find((seat) => seat.id === payload.sourceSeatId)
    if (!sourceSeat) return { ok: false, error: 'That exile source does not exist.' }
    const cardIndex = sourceSeat.exileCards?.findIndex((item) => item.id === payload.id) ?? -1
    if (cardIndex < 0) return { ok: false, error: 'That card is no longer available to move.' }
    ;[card] = sourceSeat.exileCards.splice(cardIndex, 1)
    sourceSeat.exileCount = sourceSeat.exileCards.length
    clearExileState(card)
  } else if (payload.sourceZone === 'graveyard') {
    const sourceSeat = seats.find((seat) => seat.id === payload.sourceSeatId)
    if (!sourceSeat) return { ok: false, error: 'That graveyard source does not exist.' }
    const cardIndex = sourceSeat.graveyardCards?.findIndex((item) => item.id === payload.id) ?? -1
    if (cardIndex < 0) return { ok: false, error: 'That card is no longer available to move.' }
    ;[card] = sourceSeat.graveyardCards.splice(cardIndex, 1)
    sourceSeat.graveyardCount = sourceSeat.graveyardCards.length
  } else if (payload.sourceZone === 'hand') {
    const sourceSeat = seats.find((seat) => seat.id === payload.sourceSeatId)
    if (!sourceSeat) return { ok: false, error: 'That hand source does not exist.' }
    const cardIndex = sourceSeat.handCards?.findIndex((item) => item.id === payload.id) ?? -1
    if (cardIndex < 0) return { ok: false, error: 'That card is no longer available to move.' }
    ;[card] = sourceSeat.handCards.splice(cardIndex, 1)
    sourceSeat.handCount = sourceSeat.handCards.length
  } else {
    const libraryOwner = seats.find((seat) => seat.mainDeck.some((item) => item.id === payload.id))
    if (libraryOwner) {
      const cardIndex = libraryOwner.mainDeck.findIndex((item) => item.id === payload.id)
      ;[card] = libraryOwner.mainDeck.splice(cardIndex, 1)
      libraryOwner.deckCount = libraryOwner.mainDeck.length
    } else {
      const supplementalOwner = seats.find((seat) => seat.attractionPile?.some((item) => item.id === payload.id)
        || seat.contraptionPile?.some((item) => item.id === payload.id))
      if (supplementalOwner) {
        const pile = supplementalOwner.attractionPile?.some((item) => item.id === payload.id)
          ? supplementalOwner.attractionPile
          : supplementalOwner.contraptionPile
        const cardIndex = pile.findIndex((item) => item.id === payload.id)
        ;[card] = pile.splice(cardIndex, 1)
      } else {
        const commandZoneOwner = seats.find((seat) =>
          seat.commanderCard?.id === payload.id
          || seat.partnerCommanderCard?.id === payload.id
          || seat.companionCard?.id === payload.id)
        if (commandZoneOwner) {
          card = removeCardFromSeat(seats, commandZoneOwner, payload.id)
        } else {
          const battlefieldOwner = seats.find((seat) => seat.battlefieldCards.some((item) => item.id === payload.id))
          if (battlefieldOwner) {
            const cardIndex = battlefieldOwner.battlefieldCards.findIndex((item) => item.id === payload.id)
            clearCardAttachments(seats, payload.id)
            ;[card] = battlefieldOwner.battlefieldCards.splice(cardIndex, 1)
            battlefieldOwner.battlefieldCount = battlefieldOwner.battlefieldCards.length
            countBattlefieldExit(card)
            restoreSculptingSteelCopy(card)
            restoreAwakenedLandCharacteristics(card)
            revealMorphedCard(card)
            clearBattlefieldCountersAndMarks(card)
            delete card.miningCounters
            delete card.depletionCounters
            delete card.luckCounters
            delete card.chosenLandName
          } else {
            const handOwner = seats.find((seat) => seat.handCards.some((item) => item.id === payload.id))
            if (handOwner) {
              const cardIndex = handOwner.handCards.findIndex((item) => item.id === payload.id)
              ;[card] = handOwner.handCards.splice(cardIndex, 1)
              handOwner.handCount = handOwner.handCards.length
            } else {
              const graveyardOwner = seats.find((seat) => seat.graveyardCards?.some((item) => item.id === payload.id))
              if (graveyardOwner) {
                const cardIndex = graveyardOwner.graveyardCards.findIndex((item) => item.id === payload.id)
                ;[card] = graveyardOwner.graveyardCards.splice(cardIndex, 1)
                graveyardOwner.graveyardCount = Math.max(0, graveyardOwner.graveyardCount - 1)
              } else {
                const exileOwner = seats.find((seat) => seat.exileCards?.some((item) => item.id === payload.id))
                if (!exileOwner) return { ok: false, error: 'That card is no longer available to move.' }
                const cardIndex = exileOwner.exileCards.findIndex((item) => item.id === payload.id)
                ;[card] = exileOwner.exileCards.splice(cardIndex, 1)
                exileOwner.exileCount = Math.max(0, exileOwner.exileCount - 1)
                clearExileState(card)
              }
            }
          }
        }
      }
    }
  }

  if (!card) return { ok: false, error: 'That card is no longer available to move.' }
  if (typeof card.id !== 'string' || !card.id) card.id = crypto.randomUUID()
  const libraryCard = payload.sourceZone !== undefined ? card : {
    id: card.id,
    name: card.name,
    type_line: card.type_line,
    scryfall_uri: card.scryfall_uri,
    imageUrl: card.imageUrl,
    cmc: card.cmc,
    mana_cost: card.mana_cost,
    backImageUrl: card.backImageUrl,
    oracle_text: card.oracle_text,
    card_faces: card.card_faces,
    colors: card.colors,
    color_identity: card.color_identity,
    produced_mana: card.produced_mana,
    landRulesDefinitions: card.landRulesDefinitions,
    landRulesDefinition: card.landRulesDefinition,
    ownerSeatId: card.ownerSeatId,
    keywords: card.keywords,
    keywordValues: card.keywordValues,
    keywordCosts: card.keywordCosts,
    tags: card.tags,
    tokens: card.tokens,
    power: card.power,
    toughness: card.toughness,
    loyalty: card.loyalty,
    powerModifier: card.powerModifier,
    toughnessModifier: card.toughnessModifier,
    showPowerToughness: card.showPowerToughness,
    isToken: card.isToken === true,
  }
  if (payload.position === 'bottom') targetSeat.mainDeck.unshift(libraryCard)
  else targetSeat.mainDeck.push(libraryCard)
  targetSeat.deckCount = targetSeat.mainDeck.length
  return { ok: true }
}

export function moveTopCardToBattlefield(seats, payload) {
  if (!Number.isInteger(payload?.sourceSeatId)
    || !Number.isInteger(payload.targetSeatId)
    || !Number.isFinite(payload.x)
    || !Number.isFinite(payload.y)) {
    return { ok: false, error: 'The top-card move is invalid.' }
  }

  const sourceSeat = seats.find((seat) => seat.id === payload.sourceSeatId)
  const targetSeat = seats.find((seat) => seat.id === payload.targetSeatId)
  if (!sourceSeat || !targetSeat) return { ok: false, error: 'That seat does not exist.' }
  const pileField = payload.pile === 'attraction' ? 'attractionPile'
    : payload.pile === 'contraption' ? 'contraptionPile' : null
  const deck = pileField ? sourceSeat[pileField] : sourceSeat.mainDeck
  if (!Array.isArray(deck) || deck.length === 0) {
    return { ok: false, error: pileField ? `Your ${payload.pile} deck is empty.` : 'Your library is empty.' }
  }

  const card = deck.pop()
  if (!pileField) sourceSeat.deckCount = deck.length
  targetSeat.battlefieldCards.push({
    ...card,
    isMonstrous: false,
    id: card.id ?? crypto.randomUUID(),
    isFlipped: !pileField,
    rotation: 0,
    x: Math.max(0, Math.min(100, payload.x)),
    y: Math.max(0, Math.min(100, payload.y)),
  })
  return { ok: true }
}

// GE1: with `rules` ({ turnState }), the move is a rules event and goes through
// the graveyard entry point (server/graveyard-moves.mjs: its replacements apply,
// and the result has the card's `destination`); without it, a table move.
export function moveCardToGraveyard(seats, payload, rules = undefined) {
  if (typeof payload?.id !== 'string' || !payload.id || !Number.isInteger(payload.targetSeatId)) {
    return { ok: false, error: 'The card move to the graveyard is invalid.' }
  }
  if (payload.sourceZone !== undefined && !['hand', 'library'].includes(payload.sourceZone)) {
    return { ok: false, error: 'The card source zone is invalid.' }
  }
  if (payload.sourceZone === 'library' && !Number.isInteger(payload.sourceSeatId)) {
    return { ok: false, error: 'The library source is invalid.' }
  }

  const targetSeat = seats.find((seat) => seat.id === payload.targetSeatId)
  if (!targetSeat) return { ok: false, error: 'That graveyard does not exist.' }

  let card
  let origin = payload.sourceZone
  if (payload.sourceZone === 'library') {
    const sourceSeat = seats.find((seat) => seat.id === payload.sourceSeatId)
    if (!sourceSeat) return { ok: false, error: 'That library source does not exist.' }
    const library = sourceSeat.mainDeck ?? sourceSeat.libraryCards
    const cardIndex = library?.findIndex((item) => item.id === payload.id) ?? -1
    if (cardIndex < 0) return { ok: false, error: 'That card is no longer available to move.' }
    ;[card] = library.splice(cardIndex, 1)
    sourceSeat.deckCount = library.length
  } else if (payload.sourceZone === 'hand') {
    const handOwner = seats.find((seat) => seat.handCards?.some((item) => item.id === payload.id))
    if (!handOwner) return { ok: false, error: 'That card is no longer available to move.' }
    const cardIndex = handOwner.handCards.findIndex((item) => item.id === payload.id)
    ;[card] = handOwner.handCards.splice(cardIndex, 1)
    handOwner.handCount = handOwner.handCards.length
  } else {
    const libraryOwner = seats.find((seat) => seat.mainDeck?.some((item) => item.id === payload.id))
    if (libraryOwner) {
      origin = 'library'
      const cardIndex = libraryOwner.mainDeck.findIndex((item) => item.id === payload.id)
      ;[card] = libraryOwner.mainDeck.splice(cardIndex, 1)
      libraryOwner.deckCount = libraryOwner.mainDeck.length
    } else {
      const commandZoneOwner = seats.find((seat) =>
        seat.commanderCard?.id === payload.id
        || seat.partnerCommanderCard?.id === payload.id
        || seat.companionCard?.id === payload.id)
      if (commandZoneOwner) {
        origin = 'command'
        card = removeCardFromSeat(seats, commandZoneOwner, payload.id)
      } else {
        const battlefieldOwner = seats.find((seat) => seat.battlefieldCards.some((item) => item.id === payload.id))
        if (battlefieldOwner) {
          origin = 'battlefield'
          const cardIndex = battlefieldOwner.battlefieldCards.findIndex((item) => item.id === payload.id)
          clearCardAttachments(seats, payload.id)
          ;[card] = battlefieldOwner.battlefieldCards.splice(cardIndex, 1)
          battlefieldOwner.battlefieldCount = battlefieldOwner.battlefieldCards.length
          countBattlefieldExit(card)
          restoreSculptingSteelCopy(card)
          restoreAwakenedLandCharacteristics(card)
          revealMorphedCard(card)
          clearBattlefieldCountersAndMarks(card)
          delete card.miningCounters
          delete card.depletionCounters
          delete card.luckCounters
          delete card.chosenLandName
        } else {
          const handOwner = seats.find((seat) => seat.handCards.some((item) => item.id === payload.id))
          if (handOwner) {
            origin = 'hand'
            const cardIndex = handOwner.handCards.findIndex((item) => item.id === payload.id)
            ;[card] = handOwner.handCards.splice(cardIndex, 1)
            handOwner.handCount = handOwner.handCards.length
          } else {
            const graveyardOwner = seats.find((seat) => seat.graveyardCards?.some((item) => item.id === payload.id))
            if (graveyardOwner) {
              origin = 'graveyard'
              const cardIndex = graveyardOwner.graveyardCards.findIndex((item) => item.id === payload.id)
              ;[card] = graveyardOwner.graveyardCards.splice(cardIndex, 1)
              graveyardOwner.graveyardCount = graveyardOwner.graveyardCards.length
            } else {
              const exileOwner = seats.find((seat) => seat.exileCards?.some((item) => item.id === payload.id))
              if (!exileOwner) return { ok: false, error: 'That card is no longer available to move.' }
              origin = 'exile'
              const cardIndex = exileOwner.exileCards.findIndex((item) => item.id === payload.id)
              ;[card] = exileOwner.exileCards.splice(cardIndex, 1)
              exileOwner.exileCount = exileOwner.exileCards.length
              clearExileState(card)
            }
          }
        }
      }
    }
  }
  delete card.airbendCastPermission
  if (rules) {
    const placed = putCardIntoGraveyard(targetSeat, card, { from: origin, seats, turnState: rules.turnState,
      cause: rules.cause, allowBattlefield: rules.allowBattlefield })
    return { ok: true, destination: placed.destination, card, ...(placed.withCounters ? { withCounters: placed.withCounters } : {}) }
  }
  targetSeat.graveyardCards ??= []
  bumpGraveyardGen(card)
  targetSeat.graveyardCards.push(card)
  targetSeat.graveyardCount = targetSeat.graveyardCards.length
  return { ok: true }
}

export function moveCardToExile(seats, payload) {
  if (typeof payload?.id !== 'string' || !payload.id
      || !['battlefield', 'graveyard', 'hand', 'library', 'pendingDiscover'].includes(payload.sourceZone)
      || !Number.isInteger(payload.sourceSeatId)
      || !Number.isInteger(payload.targetSeatId)) {
    return { ok: false, error: 'The card move to exile is invalid.' }
  }
  const sourceSeat = seats.find((seat) => seat.id === payload.sourceSeatId)
  const targetSeat = seats.find((seat) => seat.id === payload.targetSeatId)
  if (!sourceSeat || !targetSeat) return { ok: false, error: 'That exile move seat does not exist.' }
  let card
  if (payload.sourceZone === 'pendingDiscover') {
    if (sourceSeat.pendingDiscover?.card?.id !== payload.id) {
      return { ok: false, error: 'That pending card is no longer available to move.' }
    }
    card = sourceSeat.pendingDiscover.card
    sourceSeat.pendingDiscover = null
  } else if (payload.sourceZone === 'battlefield') {
    const cardIndex = sourceSeat.battlefieldCards?.findIndex((item) => item.id === payload.id) ?? -1
    card = cardIndex >= 0 ? removeBattlefieldCard(seats, sourceSeat, cardIndex) : null
  } else {
    const sourceCards = payload.sourceZone === 'hand'
      ? sourceSeat.handCards
      : payload.sourceZone === 'library'
        ? sourceSeat.mainDeck ?? sourceSeat.libraryCards : sourceSeat.graveyardCards
    const cardIndex = sourceCards?.findIndex((item) => item.id === payload.id) ?? -1
    if (cardIndex >= 0) {
      ;[card] = sourceCards.splice(cardIndex, 1)
      if (payload.sourceZone === 'hand') sourceSeat.handCount = sourceCards.length
      else if (payload.sourceZone === 'library') sourceSeat.deckCount = sourceCards.length
      else sourceSeat.graveyardCount = sourceCards.length
    }
  }
  if (!card) return { ok: false, error: 'That card is no longer available to move.' }
  delete card.airbendCastPermission
  bumpExileGen(card)
  targetSeat.exileCards ??= []
  targetSeat.exileCards.push(card)
  targetSeat.exileCount = targetSeat.exileCards.length
  return { ok: true }
}

export function millCardFromLibrary(seat) {
  if (!Array.isArray(seat?.mainDeck) || seat.mainDeck.length === 0) {
    return { ok: false, error: 'Your library is empty.' }
  }
  const card = seat.mainDeck.pop()
  seat.deckCount = seat.mainDeck.length
  const milledCard = typeof card?.id === 'string' && card.id
    ? { ...card }
    : { ...card, id: crypto.randomUUID() }
  seat.graveyardCards ??= []
  seat.graveyardCards.push(milledCard)
  seat.graveyardCount = seat.graveyardCards.length
  return { ok: true, card: milledCard }
}

export function exileAllGraveyard(seats, seatId) {
  if (!Number.isInteger(seatId)) return { ok: false, error: 'The graveyard selection is invalid.' }
  const seat = seats.find((item) => item.id === seatId)
  if (!seat) return { ok: false, error: 'That graveyard does not exist.' }

  const cards = seat.graveyardCards ?? []
  const count = Math.max(seat.graveyardCount ?? 0, cards.length)
  if (count === 0) return { ok: false, error: 'That graveyard is empty.' }

  seat.exileCards ??= []
  seat.exileCount ??= 0
  seat.exileCards.push(...cards)
  seat.exileCount += count
  seat.graveyardCards = []
  seat.graveyardCount = 0
  return { ok: true }
}
