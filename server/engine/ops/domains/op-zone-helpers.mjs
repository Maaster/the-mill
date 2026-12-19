// Shared zone lookup, movement, token, and control helpers for CR-domain effect operations.

import { deriveCardCharacteristics, findBattlefieldCard } from '../../../rules-characteristics.mjs'
import { putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import { adjustPermanentCounterForRules, untapPermanentForRules } from '../../../rules-state.mjs'
import { noteLastingControl } from '../../../rules-state/control-effects.mjs'
import { destroyForRules } from '../../../rules-state/rules-destruction.mjs'
import { discardFromHandForRules } from '../../../rules-state/rules-discard.mjs'
import { createTokensForRules } from '../../../rules-state/rules-tokens.mjs'
import {
  shuffleCards as shuffleCardsInPlace,
  shuffleLibraryForEffect,
} from '../../../table/library-actions.mjs'
import { randomInt } from '../../random.mjs'

export function addP65eCounter(ctx, cardId, counterType, delta) {
  const found = findBattlefieldCard(ctx.seats, cardId)
  if (!found) return
  adjustPermanentCounterForRules(found.seat, found.card, counterType, delta, ctx.events, ctx.turnState)
}

export function applyExtraExceptionsToToken(token, step) {
  if (step.notLegendary === true && typeof token.type_line === 'string') {
    token.type_line = token.type_line.replace(/\bLegendary\s+/gi, '').trim()
  }
  if (Array.isArray(step.addCardTypes) && step.addCardTypes.length > 0) {
    const [typesPart, subtypesPart = ''] = String(token.type_line ?? '').split(/\s+[—-]\s+/, 2)
    const types = typesPart.split(/\s+/).filter(Boolean)
    for (const t of step.addCardTypes) {
      if (!types.some((e) => e.toLocaleLowerCase('en') === t.toLocaleLowerCase('en'))) types.push(t)
    }
    token.type_line = subtypesPart ? `${types.join(' ')} — ${subtypesPart}` : types.join(' ')
  }
  if (Array.isArray(step.addSubtypes) && step.addSubtypes.length > 0) {
    const [typesPart, subtypesPart = ''] = String(token.type_line ?? '').split(/\s+[—-]\s+/, 2)
    const subtypes = subtypesPart.split(/\s+/).filter(Boolean)
    for (const st of step.addSubtypes) {
      if (!subtypes.some((e) => e.toLocaleLowerCase('en') === st.toLocaleLowerCase('en'))) subtypes.push(st)
    }
    token.type_line = `${typesPart} — ${subtypes.join(' ')}`
  }
  if (Array.isArray(step.addKeywords) && step.addKeywords.length > 0) {
    const kws = Array.isArray(token.keywords) ? [...token.keywords] : []
    for (const kw of step.addKeywords) {
      if (!kws.some((k) => typeof k === 'string' && k.toLocaleLowerCase('en') === kw.toLocaleLowerCase('en'))) {
        kws.push(kw)
      }
    }
    token.keywords = kws
  }
  if (Number.isSafeInteger(step.setPower)) token.power = String(step.setPower)
  if (Number.isSafeInteger(step.setToughness)) token.toughness = String(step.setToughness)
  if (Number.isSafeInteger(step.selfEquipCostReduction) && step.selfEquipCostReduction > 0) {
    token.selfEquipCostReduction = step.selfEquipCostReduction
  }
}

export function cleanCardForLibrary(card) {
  const clean = { ...card }
  delete clean.rotation
  delete clean.x
  delete clean.y
  delete clean.summoningSick
  delete clean.damageMarked
  delete clean.attachedToCardId
  delete clean.attachedToSeatId
  delete clean.plusOneCounters
  delete clean.minusOneCounters
  delete clean.counters
  delete clean.isTransformed
  return clean
}

export function createCustomTokens(ctx, seatId, amount, token) {
  if (!Number.isSafeInteger(amount) || amount <= 0) return
  createTokensForRules(ctx.seats, ctx.turnState, ctx.stackObject, {
    targetSeatId: seatId,
    count: amount,
    tokenName: token.name,
    tokenDefinition: token,
  }, ctx.events, () => ({ baseCount: amount, count: amount }))
}

export function createP64fTokens(ctx, seat, token, count, extraDef = {}) {
  const before = (seat.battlefieldCards ?? []).length
  createTokensForRules(
    ctx.seats,
    ctx.turnState,
    ctx.stackObject,
    {
      targetSeatId: seat.id,
      tokenName: token.name,
      tokenDefinition: { ...token, ...extraDef },
    },
    ctx.events,
    () => ({ baseCount: count, count }),
  )
  return (seat.battlefieldCards ?? []).slice(before)
}

export function createP65eTokens(ctx, seatId, tokenDef, count) {
  if (!Number.isSafeInteger(count) || count <= 0) return
  createTokensForRules(ctx.seats, ctx.turnState, ctx.stackObject, {
    targetSeatId: seatId,
    tokenName: tokenDef.name,
    tokenDefinition: tokenDef,
  }, ctx.events, () => ({ baseCount: count, count }))
}

export function cryptoShuffleLibrary(seat, events, bySearch = false, sourceControllerSeatId = undefined) {
  if (!seat || !Array.isArray(seat.mainDeck)) return
  shuffleLibraryForEffect(seat, events, () => randomInt(1_000_000) / 1_000_000, bySearch, sourceControllerSeatId)
}

export function destroyP65eCard(ctx, cardId, options = {}) {
  const found = findBattlefieldCard(ctx.seats, cardId)
  if (!found) return
  destroyForRules(ctx.seats, ctx.turnState, found, options, ctx.events)
}

export function discardOne(ctx, seat, cardId) {
  const res = discardFromHandForRules(ctx.seats, ctx.turnState, ctx.stackObject, seat, cardId, false, {}, ctx.events)
  if (res?.ok && Array.isArray(res.events)) ctx.events.push(...res.events)
}

export function findCardAnywhere(ctx, cardId) {
  if (typeof cardId !== 'string') return null
  const bf = findBattlefieldCard(ctx.seats, cardId)?.card
  if (bf) return bf
  for (const seat of ctx.seats) {
    for (const zone of ['exileCards', 'graveyardCards', 'handCards', 'mainDeck']) {
      const found = (seat[zone] ?? []).find((c) => c.id === cardId)
      if (found) return found
    }
  }
  const lki = (ctx.turnState.lastKnownInformation ?? []).findLast((entry) => entry?.cardId === cardId || entry?.card?.id === cardId)
  return lki?.card ?? null
}

export function findCardInAnyZone(seats, cardId) {
  for (const seat of seats ?? []) {
    for (const zone of ['battlefieldCards', 'exileCards', 'graveyardCards', 'handCards', 'mainDeck']) {
      const card = (seat[zone] ?? []).find((c) => c.id === cardId)
      if (card) return { card, seat, zone }
    }
  }
  return null
}

export function findCardInZone(seats, cardId, zoneKey) {
  for (const seat of seats ?? []) {
    const idx = (seat[zoneKey] ?? []).findIndex((c) => c?.id === cardId)
    if (idx >= 0) return { seat, card: seat[zoneKey][idx], idx }
  }
  return null
}

export function findExileCard(seats, cardId) {
  if (typeof cardId !== 'string') return null
  for (const seat of seats ?? []) {
    const idx = (seat.exileCards ?? []).findIndex((c) => c.id === cardId)
    if (idx >= 0) return { seat, card: seat.exileCards[idx], index: idx }
  }
  return null
}

export function findGraveyardCard(seats, cardId) {
  if (typeof cardId !== 'string') return null
  for (const seat of seats ?? []) {
    const idx = (seat.graveyardCards ?? []).findIndex((c) => c.id === cardId)
    if (idx >= 0) return { seat, card: seat.graveyardCards[idx], index: idx }
  }
  return null
}

export function lookupCardAcrossZones(seats, cardId) {
  for (const seat of seats ?? []) {
    for (const zone of ['battlefieldCards', 'handCards', 'graveyardCards', 'exileCards', 'mainDeck']) {
      const card = (seat?.[zone] ?? []).find((c) => c?.id === cardId)
      if (card) return { seat, card }
    }
  }
  return null
}

export function movePermanentControl(fromSeat, toSeat, card) {
  if (!fromSeat || !toSeat || !card || fromSeat.id === toSeat.id) return false
  const idx = (fromSeat.battlefieldCards ?? []).findIndex((c) => c.id === card.id)
  if (idx < 0) return false
  fromSeat.battlefieldCards.splice(idx, 1)
  fromSeat.battlefieldCount = fromSeat.battlefieldCards.length
  toSeat.battlefieldCards ??= []
  toSeat.battlefieldCards.push(card)
  toSeat.battlefieldCount = toSeat.battlefieldCards.length
  return true
}

export function putCardInExile(seat, card) {
  if (!seat || !card) return
  seat.exileCards ??= []
  seat.exileCards.push(card)
  seat.exileCount = seat.exileCards.length
}

export function putCardInHand(seat, card) {
  if (!seat || !card) return
  seat.handCards ??= []
  seat.handCards.push(card)
  seat.handCount = seat.handCards.length
}

export function putCardsOnLibraryBottomRandom(seat, cards) {
  if (!seat || !Array.isArray(cards) || cards.length === 0) return
  const copy = [...cards]
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1)
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }
  seat.mainDeck ??= []
  seat.mainDeck.unshift(...copy)
  seat.deckCount = seat.mainDeck.length
}

export function putOntoBattlefieldClean(ctx, card, controllerSeat, fromZoneOrOpts = null) {
  const fromZone = typeof fromZoneOrOpts === 'string'
    ? fromZoneOrOpts
    : (typeof fromZoneOrOpts?.fromZone === 'string' ? fromZoneOrOpts.fromZone : null)
  const ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : controllerSeat.id
  card.ownerSeatId = ownerSeatId
  const result = putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controllerSeat, card, ctx.events, fromZone)
  return result?.entered ? card : null
}

export function removeCardFromCommandZone(seat, cardId) {
  if (!seat) return null
  let found = null
  if (seat.commanderCard?.id === cardId) {
    found = seat.commanderCard
    seat.commanderCard = null
  }
  if (seat.partnerCommanderCard?.id === cardId) {
    found ??= seat.partnerCommanderCard
    seat.partnerCommanderCard = null
  }
  if (Array.isArray(seat.commandZoneCards)) {
    const idx = seat.commandZoneCards.findIndex((c) => c.id === cardId)
    if (idx !== -1) {
      const [card] = seat.commandZoneCards.splice(idx, 1)
      found ??= card
      seat.commandZoneCount = seat.commandZoneCards.length
    }
  }
  return found
}

export function removeFromExile(seat, cardId) {
  const idx = (seat?.exileCards ?? []).findIndex((c) => c.id === cardId)
  if (idx < 0) return null
  const [card] = seat.exileCards.splice(idx, 1)
  seat.exileCount = seat.exileCards.length
  return card
}

export function removeFromGraveyard(seat, cardId) {
  const idx = (seat?.graveyardCards ?? []).findIndex((c) => c.id === cardId)
  if (idx < 0) return null
  const [card] = seat.graveyardCards.splice(idx, 1)
  seat.graveyardCount = seat.graveyardCards.length
  return card
}

export function removeFromLibrary(seat, cardId) {
  const idx = (seat?.mainDeck ?? []).findIndex((c) => c.id === cardId)
  if (idx < 0) return null
  const [card] = seat.mainDeck.splice(idx, 1)
  seat.deckCount = seat.mainDeck.length
  return card
}

export function shuffleCardsCopy(cards) {
  const copy = [...(cards ?? [])]
  shuffleCardsInPlace(copy)
  return copy
}

export function syncCounts(seat) {
  if (!seat) return
  if (Array.isArray(seat.handCards)) seat.handCount = seat.handCards.length
  if (Array.isArray(seat.graveyardCards)) seat.graveyardCount = seat.graveyardCards.length
  if (Array.isArray(seat.exileCards)) seat.exileCount = seat.exileCards.length
  if (Array.isArray(seat.battlefieldCards)) seat.battlefieldCount = seat.battlefieldCards.length
  if (Array.isArray(seat.mainDeck)) seat.deckCount = seat.mainDeck.length
}

export function transferLastingControl(ctx, card, fromSeat, toSeat, { untap = false } = {}) {
  if (!card || !fromSeat || !toSeat) return false
  if (fromSeat.id !== toSeat.id
    && deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState).cantChangeControl === true) {
    return false
  }
  noteLastingControl(card, fromSeat.id, toSeat.id)
  if (fromSeat.id !== toSeat.id) {
    const idx = (fromSeat.battlefieldCards ?? []).findIndex((c) => c.id === card.id)
    if (idx !== -1) fromSeat.battlefieldCards.splice(idx, 1)
    fromSeat.battlefieldCount = (fromSeat.battlefieldCards ?? []).length
    toSeat.battlefieldCards ??= []
    toSeat.battlefieldCards.push(card)
    toSeat.battlefieldCount = toSeat.battlefieldCards.length
    if (Array.isArray(ctx.turnState.attackers)) {
      ctx.turnState.attackers = ctx.turnState.attackers.filter((a) => a.cardId !== card.id)
    }
    if (Array.isArray(ctx.turnState.blockers)) {
      ctx.turnState.blockers = ctx.turnState.blockers.filter((b) => b.cardId !== card.id && b.attackerId !== card.id)
    }
    ctx.events.push({ type: 'permanent-control-changed', cardId: card.id, previousSeatId: fromSeat.id, seatId: toSeat.id })
  }
  if (untap) untapPermanentForRules(card, toSeat.id, ctx.events)
  return true
}
