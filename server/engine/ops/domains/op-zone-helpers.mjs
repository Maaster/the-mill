// Shared zone lookup, movement, token, and control helpers for CR-domain effect operations.

import { deriveCardCharacteristics, findBattlefieldCard } from '../../../rules-characteristics.mjs'
import { putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import { adjustPermanentCounterForRules, getRuntimeArray, untapPermanentForRules } from '../../../rules-state.mjs'
import { noteLastingControl } from '../../../rules-state/control-effects.mjs'
import { destroyForRules } from '../../../rules-state/rules-destruction.mjs'
import { discardFromHandForRules } from '../../../rules-state/rules-discard.mjs'
import { createTokensForRules } from '../../../rules-state/rules-tokens.mjs'
import {
  shuffleCards as shuffleCardsInPlace,
  shuffleLibraryForEffect,
} from '../../../table/library-actions.mjs'
import { activatedAbility } from '../../ability-builders.mjs'
import { removePermanentFromCombat } from '../../combat-restrictions.mjs'
import { lowerGrantedManaInstructions } from '../../mana-ability-helpers.mjs'
import { randomInt } from '../../random.mjs'
import { randomUUID } from 'node:crypto'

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
  createCustomTokens(ctx, seatId, count, tokenDef)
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
  const found = findCardInAnyZone(ctx.seats, cardId)
  if (found) return found.card
  const lki = (ctx.turnState.lastKnownInformation ?? []).findLast((entry) => entry?.cardId === cardId || entry?.card?.id === cardId)
  return lki?.card ?? null
}

export function findCardInAnyZone(seats, cardId) {
  if (typeof cardId !== 'string') return null
  for (const seat of seats ?? []) {
    for (const zone of ['battlefieldCards', 'exileCards', 'graveyardCards', 'handCards', 'mainDeck']) {
      const card = (seat?.[zone] ?? []).find((c) => c?.id === cardId)
      if (card) return { card, seat, zone }
    }
  }
  return null
}

export function findCardInZone(seats, cardId, zoneKey) {
  if (typeof cardId !== 'string') return null
  for (const seat of seats ?? []) {
    const idx = (seat?.[zoneKey] ?? []).findIndex((c) => c?.id === cardId)
    if (idx >= 0) return { seat, card: seat[zoneKey][idx], idx }
  }
  return null
}

export function findExileCard(seats, cardId) {
  const found = findCardInZone(seats, cardId, 'exileCards')
  return found ? { seat: found.seat, card: found.card, index: found.idx } : null
}

export function findGraveyardCard(seats, cardId) {
  const found = findCardInZone(seats, cardId, 'graveyardCards')
  return found ? { seat: found.seat, card: found.card, index: found.idx } : null
}

export function lookupCardAcrossZones(seats, cardId) {
  const found = findCardInAnyZone(seats, cardId)
  return found ? { seat: found.seat, card: found.card } : null
}

export function movePermanentControl(fromSeat, toSeat, card, ctx = null) {
  if (!fromSeat || !toSeat || !card || fromSeat.id === toSeat.id) return false
  if (ctx?.turnState
    && deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState).cantChangeControl === true) {
    return false
  }
  const idx = (fromSeat.battlefieldCards ?? []).findIndex((c) => c.id === card.id)
  if (idx < 0) return false
  fromSeat.battlefieldCards.splice(idx, 1)
  fromSeat.battlefieldCount = fromSeat.battlefieldCards.length
  toSeat.battlefieldCards ??= []
  toSeat.battlefieldCards.push(card)
  toSeat.battlefieldCount = toSeat.battlefieldCards.length
  if (ctx?.turnState) {
    removePermanentFromCombat(ctx.turnState, card.id)
  }
  if (Array.isArray(ctx?.events)) {
    ctx.events.push({ type: 'permanent-control-changed', cardId: card.id, previousSeatId: fromSeat.id, seatId: toSeat.id })
  }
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
  if (fromSeat.id !== toSeat.id) {
    if (deriveCardCharacteristics(card, ctx.turnState?.continuousEffects ?? [], ctx.seats, ctx.turnState).cantChangeControl === true) {
      return false
    }
    noteLastingControl(card, fromSeat.id, toSeat.id)
    if (!movePermanentControl(fromSeat, toSeat, card, ctx)) return false
  } else {
    noteLastingControl(card, fromSeat.id, toSeat.id)
  }
  if (untap) untapPermanentForRules(card, toSeat.id, ctx.events)
  return true
}

export function applyTreasureConversionEffects(ctx, card, duration, loseAllAbilities) {
  const effects = getRuntimeArray(ctx.turnState, 'continuousEffects')
  const baseTs = Number.isSafeInteger(ctx.turnState.nextEffectTimestamp) ? ctx.turnState.nextEffectTimestamp : 1
  ctx.turnState.nextEffectTimestamp = baseTs + 4
  const exits = Number.isSafeInteger(card.battlefieldExits) ? card.battlefieldExits : 0
  const sourceCard = findBattlefieldCard(ctx.seats, ctx.stackObject?.sourceCardId)?.card
  const base = {
    sourceCardId: ctx.stackObject?.sourceCardId,
    sourceExits: Number.isSafeInteger(sourceCard?.battlefieldExits) ? sourceCard.battlefieldExits : 0,
    controllerSeatId: ctx.stackObject.controllerSeatId,
    lockedObjects: [{ cardId: card.id, exits }],
    duration,
  }
  effects.push({
    ...base,
    id: randomUUID(),
    layer: 'type',
    timestamp: baseTs,
    operation: { type: 'replaceCardTypes', cardTypes: ['Artifact'], subtypes: ['Treasure'] },
  })
  if (loseAllAbilities) {
    effects.push({
      ...base,
      id: randomUUID(),
      layer: 'ability',
      timestamp: baseTs + 1,
      operation: { type: 'removeAllAbilities' },
    })
  }
  const treasureManaAbility = lowerGrantedManaInstructions(activatedAbility({
    kind: 'activated',
    cost: { tap: true, sacrificeSelf: true },
    mana: {
      colors: ['white', 'blue', 'black', 'red', 'green'],
      amount: 1,
    },
  }))
  effects.push({
    ...base,
    id: randomUUID(),
    layer: 'ability',
    timestamp: baseTs + 2,
    operation: {
      type: 'grantAbilities',
      activatedAbilities: [treasureManaAbility],
      triggeredAbilities: [],
    },
  })
}

export function pushContinuous(ctx, effect) {
  const ids = Array.isArray(effect.affectedCardIds) ? effect.affectedCardIds : null
  const base = { ...effect }
  delete base.affectedCardIds
  if (ids && ids.length > 0 && !base.targetCardId) {
    for (const id of ids) {
      const timestamp = ctx.turnState.nextEffectTimestamp ?? 1
      ctx.turnState.nextEffectTimestamp = timestamp + 1
      getRuntimeArray(ctx.turnState, 'continuousEffects').push({
        ...base,
        targetCardId: id,
        id: randomUUID(),
        timestamp,
      })
    }
    return
  }
  const timestamp = ctx.turnState.nextEffectTimestamp ?? 1
  ctx.turnState.nextEffectTimestamp = timestamp + 1
  getRuntimeArray(ctx.turnState, 'continuousEffects').push({
    ...base,
    id: randomUUID(),
    timestamp,
  })
}
