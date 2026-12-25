import { randomUUID } from 'node:crypto'
import { putCardIntoGraveyard, putCardsIntoGraveyard } from '../rules-state/graveyard-moves.mjs'
import { getAdditionalPlusOneCounters } from '../rules-state/counter-replacements.mjs'
import { drawCard, shuffleCards } from './library-search.mjs'

export function beginInspection(seat, mode, count = 1, targetCardId) {
  if (!['scry', 'surveil', 'explore', 'reorder', 'fertileThicket', 'planarAtlas', 'chooseToHand'].includes(mode)) return { ok: false, error: 'Choose a supported library inspection mode.' }
  if (seat.pendingInspection || seat.pendingDiscover || seat.pendingCascade || seat.pendingLandcycling) return { ok: false, error: 'Resolve your current library choice first.' }
  if (!Number.isSafeInteger(count) || count < 1 || count > 100) return { ok: false, error: 'The number of cards to inspect is invalid.' }
  if (!Array.isArray(seat.mainDeck)) return { ok: false, error: 'Your library is unavailable.' }
  if (seat.mainDeck.length === 0) {
    if (mode === 'explore') {
      // CR 701.44a / 701.44b: Exploring with an empty library reveals no land card ("Otherwise"),
      // so the exploring creature gets a +1/+1 counter if still on the battlefield, and the explore completes.
      if (typeof targetCardId !== 'string') return { ok: false, error: 'Choose the creature that explores.' }
      const creature = seat.battlefieldCards?.find((item) => item.id === targetCardId
        && /\bCreature\b/i.test(item.type_line ?? ''))
      if (creature) {
        const currentCounters = Number.isSafeInteger(creature.plusOneCounters) && creature.plusOneCounters > 0
          ? creature.plusOneCounters
          : 0
        creature.plusOneCounters = Math.min(999, currentCounters + 1
          + getAdditionalPlusOneCounters(seat, creature, 1))
        creature.showPlusOneCounters = true
      }
      return { ok: true, mode, completed: true, isLand: false }
    }
    return mode === 'reorder' || mode === 'fertileThicket' || mode === 'planarAtlas' || mode === 'chooseToHand'
      ? { ok: true, mode, completed: true }
      : { ok: false, error: 'Your library is empty.' }
  }
  if (mode === 'explore') {
    // A creature that left the battlefield still explores (701.44c): the card
    // is revealed and handled as usual, but no counter is put on anything.
    if (typeof targetCardId !== 'string') return { ok: false, error: 'Choose the creature that explores.' }
    const card = seat.mainDeck.at(-1)
    if (/\bLand\b/i.test(card.type_line ?? '')) {
      seat.mainDeck.pop()
      seat.handCards.push(card)
      seat.handCount = seat.handCards.length
      return { ok: true, mode, completed: true, cardName: card.name, imageUrl: card.imageUrl }
    }
    seat.pendingInspection = mode
    seat.pendingInspectionCount = 1
    seat.pendingInspectionTargetCardId = targetCardId
    return { ok: true, mode, cardName: card.name, imageUrl: card.imageUrl, isLand: false }
  }
  count = Math.min(count, seat.mainDeck.length)

  seat.pendingInspection = mode
  seat.pendingInspectionCount = count
  delete seat.pendingInspectionTargetCardId
  const cards = seat.mainDeck.slice(-count).reverse()
  return {
    ok: true,
    mode,
    count: cards.length,
    cardName: cards[0]?.name,
    imageUrl: cards[0]?.imageUrl,
  }
}

export function inspectOneMore(seat) {
  const count = Number.isInteger(seat.pendingInspectionCount) && seat.pendingInspectionCount > 0
    ? seat.pendingInspectionCount
    : 1
  if (!['scry', 'surveil'].includes(seat.pendingInspection)) {
    return { ok: false, error: 'There is no active top-card inspection.' }
  }
  if (!Array.isArray(seat.mainDeck) || seat.mainDeck.length <= count) {
    return { ok: false, error: 'There are no more cards to inspect.' }
  }

  seat.pendingInspectionCount = count + 1
  const card = seat.mainDeck.at(-count - 1)
  return { ok: true, mode: seat.pendingInspection, cardName: card.name, imageUrl: card.imageUrl }
}

export function resolveInspection(seat, placements, choiceOrder) {
  const mode = seat.pendingInspection
  const count = Number.isInteger(seat.pendingInspectionCount) && seat.pendingInspectionCount > 0
    ? seat.pendingInspectionCount
    : 1
  if (!['scry', 'surveil', 'explore', 'reorder', 'fertileThicket', 'planarAtlas', 'aladdinsLamp', 'chooseToHand'].includes(mode) || !Array.isArray(seat.mainDeck)
    || !Array.isArray(placements) || placements.length !== count || seat.mainDeck.length < count) {
    return { ok: false, error: 'The top-card choices are invalid.' }
  }
  if (!Array.isArray(choiceOrder) || choiceOrder.length !== count
    || choiceOrder.some((index) => !Number.isInteger(index) || index < 0 || index >= count)
    || new Set(choiceOrder).size !== count) {
    return { ok: false, error: 'The top-card choice order is invalid.' }
  }

  const inspectedCards = seat.mainDeck.slice(-count).reverse()
  const isValidPlacement = mode === 'reorder'
    ? placements.every((placement) => placement === 'top')
    : mode === 'fertileThicket'
      ? placements.every((placement) => placement === 'top' || placement === 'bottom')
        && placements.filter((placement) => placement === 'top').length <= 1
        && placements.every((placement, index) => placement !== 'top'
          || /\bBasic\b/i.test(inspectedCards[index]?.type_line ?? ''))
    : mode === 'planarAtlas'
      ? placements.every((placement) => placement === 'top' || placement === 'bottom')
        && placements.filter((placement) => placement === 'top').length <= 1
        && placements.every((placement, index) => placement !== 'top'
          || /\bLand\b/i.test(inspectedCards[index]?.type_line ?? ''))
    : mode === 'aladdinsLamp'
      ? placements.every((placement) => placement === 'top' || placement === 'bottom')
        && placements.filter((placement) => placement === 'top').length === 1
    : mode === 'chooseToHand'
      ? placements.every((placement) => placement === 'hand' || placement === 'bottom')
        && placements.filter((placement) => placement === 'hand').length === 1
    : mode === 'scry'
      ? placements.every((placement) => placement === 'top' || placement === 'bottom')
      : placements.every((placement) => placement === 'top' || placement === 'graveyard')
  if (!isValidPlacement) {
    return {
      ok: false,
      error: mode === 'reorder'
        ? 'A reordered card must stay on top.'
        : mode === 'fertileThicket'
          ? 'Reveal at most one basic land and put every other inspected card on the bottom.'
          : mode === 'planarAtlas'
            ? 'Reveal at most one land and put every other inspected card on the bottom.'
          : mode === 'aladdinsLamp'
            ? 'Choose exactly one card to draw and put every other inspected card on the bottom.'
          : mode === 'chooseToHand'
            ? 'Choose exactly one card to put into your hand and put every other inspected card on the bottom.'
        : mode === 'scry'
          ? 'A scry card must stay on top or move to the bottom.'
          : 'A surveilled card must stay on top or go to the graveyard.',
    }
  }

  const revealedCards = seat.mainDeck.splice(seat.mainDeck.length - count, count).reverse()
  if (mode === 'aladdinsLamp') {
    const drawnIndex = placements.indexOf('top')
    const drawnCard = revealedCards[drawnIndex]
    const bottomCards = revealedCards.filter((_, index) => index !== drawnIndex)
    shuffleCards(bottomCards)
    seat.mainDeck.unshift(...bottomCards)
    seat.handCards.push(drawnCard)
    seat.deckCount = seat.mainDeck.length
    seat.handCount = seat.handCards.length
    const drawEvents = [{ type: 'card-drawn', seatId: seat.id, cardId: drawnCard.id,
      cardName: drawnCard.name }]
    const remainingDrawCount = seat.pendingAladdinsLampDraw?.remainingDrawCount ?? 0
    for (let index = 0; index < remainingDrawCount; index += 1) {
      const response = drawCard(seat)
      if (!response.ok) {
        if (response.error === 'Your library is empty.') {
          seat.pendingLossReason = 'draw'
          drawEvents.push({ type: 'draw-attempted', seatId: seat.id, succeeded: false })
          break
        }
        return { ok: false, error: response.error }
      }
      const extraCard = seat.handCards.at(-1)
      drawEvents.push({ type: 'card-drawn', seatId: seat.id, cardId: extraCard?.id,
        cardName: extraCard?.name })
    }
    seat.pendingInspection = null
    seat.pendingInspectionCount = 0
    delete seat.pendingAladdinsLampDraw
    return { ok: true, drawEvents, drawnCardNames: drawEvents
      .filter((event) => event.type === 'card-drawn').map((event) => event.cardName) }
  }
  if (mode === 'chooseToHand') {
    const handIndex = placements.indexOf('hand')
    const handCard = revealedCards[handIndex]
    const bottomCards = choiceOrder.filter((index) => placements[index] === 'bottom')
      .map((index) => revealedCards[index])
    seat.handCards.push(handCard)
    seat.handCount = seat.handCards.length
    seat.mainDeck.unshift(...bottomCards.reverse())
    seat.deckCount = seat.mainDeck.length
    seat.pendingInspection = null
    seat.pendingInspectionCount = 0
    delete seat.pendingInspectionTargetCardId
    return { ok: true, chosenCardName: handCard.name }
  }
  if (mode === 'explore') {
    const card = revealedCards[0]
    if (/\bLand\b/i.test(card.type_line ?? '')) {
      seat.handCards.push(card)
      seat.handCount = seat.handCards.length
    } else {
      const creature = seat.battlefieldCards?.find((item) => item.id === seat.pendingInspectionTargetCardId
        && /\bCreature\b/i.test(item.type_line ?? ''))
      if (creature) {
        const currentCounters = Number.isSafeInteger(creature.plusOneCounters) && creature.plusOneCounters > 0
          ? creature.plusOneCounters
          : 0
        creature.plusOneCounters = Math.min(999, currentCounters + 1
          + getAdditionalPlusOneCounters(seat, creature, 1))
        creature.showPlusOneCounters = true
      }
      if (placements[0] === 'graveyard') {
        putCardIntoGraveyard(seat, { ...card, id: typeof card?.id === 'string' && card.id ? card.id : randomUUID() }, { from: 'library' })
      } else {
        seat.mainDeck.push(card)
      }
    }
    seat.pendingInspection = null
    seat.pendingInspectionCount = 0
    delete seat.pendingInspectionTargetCardId
    return { ok: true }
  }
  const topCards = []
  const bottomCards = []
  const graveyardCards = []
  choiceOrder.forEach((index) => {
    const card = revealedCards[index]
    if (placements[index] === 'top') topCards.push(card)
    else if (placements[index] === 'bottom') bottomCards.push(card)
    else graveyardCards.push(card)
  })

  seat.mainDeck.push(...(mode === 'reorder' ? topCards.reverse() : topCards))
  if (mode === 'planarAtlas') shuffleCards(bottomCards)
  seat.mainDeck.unshift(...bottomCards.reverse())
  if (graveyardCards.length > 0) {
    putCardsIntoGraveyard(seat, graveyardCards.map((card) => ({ ...card, id: typeof card?.id === 'string' && card.id ? card.id : randomUUID() })), { from: 'library' })
  }
  seat.pendingInspection = null
  seat.pendingInspectionCount = 0
  // The cards looked at, read by the completed event's triggers ("for each card looked at while scrying").
  seat.lastCardsLookedAt = revealedCards.length
  if (mode === 'surveil') seat.lastSurveilTopCount = topCards.length
  delete seat.pendingInspectionTargetCardId
  const completedEvent = {
    type: `${mode}-completed`,
    seatId: seat.id,
    ...(mode === 'surveil' ? { cardIds: revealedCards.map((c) => c.id) } : {}),
  }
  Object.defineProperty(completedEvent, 'inspectionSummary', {
    value: {
      count: revealedCards.length,
      topCount: topCards.length,
      bottomCount: bottomCards.length,
      graveyardCount: graveyardCards.length,
    },
    enumerable: false,
    configurable: true,
  })
  return {
    ok: true,
    ...(['scry', 'surveil'].includes(mode)
      ? { ruleEvents: [
        completedEvent,
        ...(mode === 'scry' && bottomCards.length > 0
          ? [{ type: 'scry-bottomed', seatId: seat.id, amount: bottomCards.length }]
          : []),
      ] }
      : {}),
    ...(['fertileThicket', 'planarAtlas'].includes(mode) && topCards.length > 0
      ? {
        revealedCardNames: [topCards[0].name],
        revealedSourceName: mode === 'planarAtlas' ? 'Planar Atlas' : 'Fertile Thicket',
      }
      : {}),
  }
}
