// Aggregate quantity evaluation and shared card/zone lookup helpers.

import { countDistinctManaCosts } from './domains/mana-rules.mjs'
import { countDistinctTwoColorPairs } from './domains/combat-statics.mjs'
import { getSeatSideboardCards } from './sideboard.mjs'
import { isExiledWithObject } from './exile-and-escape-helpers.mjs'
import {
  countBoundCardColors,
  countDistinctManaValuesInExile,
  countersOnBoundExiledCard,
  craftedDistinctColorsCount,
  linkedExileDistinctManaValuesCount,
} from './domains/multiface-and-rooms.mjs'
import { currentManaValue, printedManaCost, cardTypeLineInZone } from './object-characteristics.mjs'
import { leftSourceEntry, liveSourceEntry, objectNowOrLast } from './source-object.mjs'
import { getCounterAmount, getPermanentCounterTypes } from '../rules-state/rules-counters.mjs'
import { collectBattlefield, isFaceDownObject, matchesObject } from './filters.mjs'
import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  getCreatureTypes,
  getPartyMemberCount,
  getSeatCommanders,
  isCreature,
  sharesCreatureType,
} from '../rules-characteristics.mjs'
import { resolvePlayer, resolvePlayers } from './refs.mjs'
import { coloredManaSymbolsOf, countersAmongPlayersAndPermanents } from './counter-helpers.mjs'
import { cardHasRule } from '../card-rules/surfaces.mjs'

export const UNMATCHED = Symbol('unmatched')

const COLOR_WORDS = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' }

// The card types (205.2a).
export const PERMANENT_TYPES = new Set(['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker'])
export const CARD_TYPES = new Set(['Artifact', 'Battle', 'Creature', 'Enchantment', 'Instant', 'Kindred', 'Land', 'Planeswalker',
  'Sorcery', 'Tribal'])

export function characteristicsOf(ctx, card) {
  return deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
}

// Last known information (608.2h) of a permanent that left the battlefield:
// its power, toughness and mana value as it last existed (rules-state
// recordLastKnownInformation).
export function lastKnownInformation(ctx, cardId) {
  if (typeof cardId !== 'string') return undefined
  return (ctx.turnState.lastKnownInformation ?? []).findLast((entry) => entry.cardId === cardId)
}

// A card wherever it is: a zone, or a spell's snapshot on the stack.
export function cardAnywhere(ctx, cardId) {
  if (typeof cardId !== 'string') return null
  return ctx.seats.flatMap((seat) => [...(seat.battlefieldCards ?? []), ...(seat.handCards ?? []),
    ...(seat.graveyardCards ?? []), ...(seat.exileCards ?? []), ...(seat.mainDeck ?? []),
    ...(seat.commanderCard ? [seat.commanderCard] : []), ...(seat.partnerCommanderCard ? [seat.partnerCommanderCard] : [])])
    .find((item) => item.id === cardId)
    ?? (ctx.turnState.stack ?? []).map((item) => item.cardSnapshot).find((item) => item?.id === cardId) ?? null
}

// A card's colors (W, U, B, R, G) wherever it is: current colors on the
// battlefield, printed colors in other zones or as a spell on the stack.
export function cardColors(ctx, cardId) {
  if (typeof cardId !== 'string') return []
  const permanent = ctx.seats.flatMap((seat) => seat.battlefieldCards ?? []).find((card) => card.id === cardId)
  const card = permanent ?? cardAnywhere(ctx, cardId)
  if (!card) return []
  const colors = permanent ? characteristicsOf(ctx, permanent).colors : card.colors
  return (colors ?? []).map((color) => String(color).toUpperCase())
}

const AGGREGATE_ZONE_CARDS = { graveyard: 'graveyardCards', library: 'mainDeck', hand: 'handCards', exile: 'exileCards' }

// QA1: the objects an aggregate reads, each with its values: current
// characteristics on the battlefield, printed ones elsewhere.
export function aggregateObjects(ctx, aggregate) {
  const objects = []
  const players = aggregate.players === undefined ? null
    : new Set(resolvePlayers(ctx, aggregate.players).map((seat) => seat.id))
  for (const zone of aggregate.zones) {
    if (zone === 'battlefield') {
      for (const { card } of collectBattlefield(ctx, aggregate.where)) {
        const derived = characteristicsOf(ctx, card)
        objects.push({ card, power: derived.power, toughness: derived.toughness, manaValue: currentManaValue(card), typeLine: derived.typeLine, colors: derived.colors })
      }
      continue
    }
    if (zone === 'stack') {
      for (const item of ctx.turnState.stack ?? []) {
        const seat = ctx.seats.find((entry) => entry.id === item.controllerSeatId)
        if (item.kind !== 'spell' || !item.cardSnapshot || !seat || players && !players.has(seat.id) || !matchesObject(ctx, item.cardSnapshot, seat, aggregate.where)) continue
        objects.push({ card: item.cardSnapshot, power: item.cardSnapshot.power, toughness: item.cardSnapshot.toughness, manaValue: item.cardSnapshot.cmc, typeLine: item.cardSnapshot.type_line })
      }
      continue
    }
    for (const seat of ctx.seats) {
      for (const card of seat[AGGREGATE_ZONE_CARDS[zone]] ?? []) {
        // A card in exile is counted for its owner (exileCount).
        const owner = zone === 'exile' && Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id
        if (players && !players.has(owner)) continue
        if (!matchesObject(ctx, card, seat, aggregate.where)) continue
        const face = card.card_faces?.[0] ?? card
        // CD2: a card whose size its own ability defines (604.3).
        const starred = [face.power ?? card.power, face.toughness ?? card.toughness].some((value) => String(value ?? '').includes('*'))
        const size = starred ? characteristicsOf(ctx, card) : { power: face.power ?? card.power, toughness: face.toughness ?? card.toughness }
        objects.push({ card, power: size.power ?? undefined, toughness: size.toughness ?? undefined,
          manaValue: card.cmc, typeLine: cardTypeLineInZone(card) })
      }
    }
  }
  return objects
}

export function aggregateValue(object, of, counterType) {
  if (of === 'counters' && counterType !== undefined) return getCounterAmount(object.card, counterType)
  if (of === 'counters') {
    return getPermanentCounterTypes(object.card).reduce((sum, type) => sum + getCounterAmount(object.card, type), 0)
  }
  const value = Number(object[of])
  return Number.isFinite(value) ? value : null
}

// A15: how often the source had left the battlefield as the object it is (live) or last was (its leave trigger's snapshot, or its
// last known information).
export function sourceObjectExits(ctx, sourceId) {
  const live = ctx.seats?.flatMap((seat) => seat.battlefieldCards ?? []).find((card) => card.id === sourceId)
  if (live) return live.battlefieldExits ?? 0
  const snapshot = ctx.stackObject?.cardSnapshot?.id === sourceId ? ctx.stackObject.cardSnapshot
    : (ctx.turnState?.lastKnownInformation ?? []).findLast((entry) => entry?.cardId === sourceId)?.card
  return snapshot?.battlefieldExits ?? 0
}

export function evaluateAggregate(ctx, aggregate) {
  const objects = aggregateObjects(ctx, aggregate)
  if (aggregate.op === 'count') return objects.length
  if (aggregate.of === 'cardTypes') {
    const types = new Set()
    for (const object of objects) {
      for (const word of String(object.typeLine ?? '').split(/\s+[—-]\s+/, 1)[0].split(/\s+/)) if (CARD_TYPES.has(word)) types.add(word)
    }
    // A7: 'total': the card types of each object added together ("two cards that share all their card types": the total is
    // twice the distinct number).
    if (aggregate.op === 'total') {
      return objects.reduce((sum, object) => sum + new Set(String(object.typeLine ?? '').split(/\s+[—-]\s+/, 1)[0].split(/\s+/)
        .filter((word) => CARD_TYPES.has(word))).size, 0)
    }
    return aggregate.op === 'distinct' ? types.size : 0
  }
  if (aggregate.of === 'permanentTypes') {
    const types = new Set()
    for (const object of objects) {
      for (const word of String(object.typeLine ?? '').split(/\s+[—-]\s+/, 1)[0].split(/\s+/)) if (PERMANENT_TYPES.has(word)) types.add(word)
    }
    return aggregate.op === 'distinct' ? types.size : 0
  }
  if (aggregate.of === 'colors') {
    const colors = new Set(objects.flatMap((object) => object.colors ?? object.card.card_faces?.[0]?.colors ?? object.card.colors ?? []))
    return aggregate.op === 'distinct' ? [...colors].filter((color) => 'WUBRG'.includes(color)).length : 0
  }
  if (aggregate.of === 'counterKinds') {
    const kinds = new Set()
    for (const object of objects) for (const type of getPermanentCounterTypes(object.card)) kinds.add(type)
    return aggregate.op === 'distinct' ? kinds.size : 0
  }
  const values = objects.map((object) => aggregateValue(object, aggregate.of, aggregate.counterType)).filter((value) => value !== null)
  if (aggregate.op === 'distinct') return new Set(values).size
  if (aggregate.op === 'total') return Math.max(0, values.reduce((sum, value) => sum + value, 0))
  if (values.length === 0) return 0
  return aggregate.op === 'greatest' ? Math.max(0, ...values) : Math.min(...values)
}

// CD2: the source of a triggered ability that left the battlefield, as it last
// existed (608.2h), when the stack's snapshot doesn't say (it keeps the card's
// name, types and text only): its counters, or its power and toughness.
export function leftSource(ctx, ref, what) {
  const { stackObject } = ctx
  if (!['triggeredAbility', 'activatedAbility'].includes(stackObject?.kind) || ref?.lookup !== 'battlefieldOrSnapshot' || ref.card !== undefined
    || liveSourceEntry(ctx)) return undefined
  // Its power, toughness or counters with every effect that applied as it left.
  const left = leftSourceEntry(ctx)
  if (what === 'counters' ? left : Number.isSafeInteger(left?.power) || Number.isSafeInteger(left?.toughness)) return what === 'counters' ? left.card : left
  if (stackObject.kind !== 'triggeredAbility') return undefined
  const known = lastKnownInformation(ctx, stackObject.sourceCardId)
  if (what === 'counters') return stackObject.cardSnapshot?.counters === undefined && stackObject.cardSnapshot?.plusOneCounters === undefined ? known?.card : undefined
  return stackObject.cardSnapshot?.power === undefined && (Number.isSafeInteger(known?.power) || Number.isSafeInteger(known?.toughness)) ? known : undefined
}

// HQ1: the context with each opponent as 'you'.
export function opponentContexts(ctx) {
  return resolvePlayers(ctx, 'opponents').map((seat) => ({ ...ctx,
    stackObject: { ...ctx.stackObject, controllerSeatId: seat.id } }))
}

// RV45S: "the power of the creature tapped this way": the power it has as this is evaluated, or had as it last existed (608.2h).
export function powerNow(ctx, object, paidPower) {
  const { live, known } = objectNowOrLast(ctx, object)
  if (live) return Number(deriveCardCharacteristics(live, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState).power ?? 0)
  return known?.power ?? paidPower
}

// Aggregate, zone-count, board-extrema, and binding-collection quantity handlers
// spread into `QUANTITY_HANDLERS` in quantities.mjs.
export const AGGREGATE_QUANTITY_HANDLERS = Object.freeze({
  aggregate(ctx, quantity) {
    if (quantity.aggregate === undefined || quantity.boundCards !== undefined) return UNMATCHED
    return evaluateAggregate(ctx, quantity.aggregate)
  },
  count(ctx, quantity) {
    return quantity.count ? collectBattlefield(ctx, quantity.count).length : UNMATCHED
  },
  distinctTwoColorPairs(ctx, quantity) {
    if (quantity.distinctTwoColorPairs !== true) return UNMATCHED
    return countDistinctTwoColorPairs(ctx.seats, ctx.turnState, ctx.stackObject?.controllerSeatId, deriveCardCharacteristics)
  },
  distinctNames(ctx, quantity) {
    if (!quantity.distinctNames) return UNMATCHED
    const names = new Set()
    for (const { card } of collectBattlefield(ctx, quantity.distinctNames)) {
      if (isFaceDownObject(card) || card.hasNoName === true) continue
      const ch = deriveCardCharacteristics(card, ctx.turnState?.continuousEffects ?? [], ctx.seats, ctx.turnState)
      const rawName = ch?.name !== undefined ? ch.name : card.name
      const normalized = String(rawName ?? '').trim().toLocaleLowerCase('en')
      if (normalized) names.add(normalized)
    }
    return names.size
  },
  distinctColors(ctx, quantity) {
    if (!quantity.distinctColors) return UNMATCHED
    const colors = new Set(collectBattlefield(ctx, quantity.distinctColors).flatMap(({ card }) =>
      (deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        .colors ?? []).map((color) => String(color).toUpperCase()).filter((color) => /^[WUBRG]$/.test(color))))
    if (quantity.includeSpellsCastBy !== undefined) {
      const caster = resolvePlayer(ctx, quantity.includeSpellsCastBy)
      if (caster) {
        for (const entry of ctx.turnState?.spellsCastThisTurn ?? []) {
          if (entry.seatId !== caster.id) continue
          for (const color of entry.colors ?? []) {
            const code = String(color).toUpperCase()
            if (/^[WUBRG]$/.test(code)) colors.add(code)
          }
        }
      }
    }
    return colors.size
  },
  distinctCreatureTypes(ctx, quantity) {
    if (!quantity.distinctCreatureTypes) return UNMATCHED
    const types = new Set()
    for (const { card } of collectBattlefield(ctx, quantity.distinctCreatureTypes)) {
      const ch = characteristicsOf(ctx, card)
      if (ch.allCreatureTypes === true || (ch.keywords ?? []).some((kw) => String(kw).toLocaleLowerCase('en') === 'changeling')) {
        return 300
      }
      for (const subtype of getCreatureTypes(card, ch)) types.add(subtype.toLocaleLowerCase('en'))
    }
    return types.size
  },
  distinctPlaneswalkerTypes(ctx, quantity) {
    if (quantity.distinctPlaneswalkerTypes === undefined) return UNMATCHED
    const player = resolvePlayer(ctx, quantity.distinctPlaneswalkerTypes)
    if (!player) return 0
    const types = new Set()
    for (const card of player.battlefieldCards ?? []) {
      const derived = deriveCardCharacteristics(card, ctx.turnState?.continuousEffects ?? [], ctx.seats ?? [], ctx.turnState)
      const [typesPart, subtypesPart = ''] = String(derived.typeLine ?? card.type_line ?? '').split(/\s+[—-]\s+/, 2)
      if (!/\bPlaneswalker\b/i.test(typesPart)) continue
      for (const st of subtypesPart.split(/\s+/).filter(Boolean)) types.add(st.toLocaleLowerCase('en'))
    }
    return types.size
  },
  distinctManaCostsInGraveyard(ctx, quantity) {
    if (quantity.distinctManaCostsInGraveyard === undefined) return UNMATCHED
    const seat = resolvePlayer(ctx, quantity.distinctManaCostsInGraveyard.player)
    if (!seat) return 0
    const where = quantity.distinctManaCostsInGraveyard.where
    const cards = (seat.graveyardCards ?? []).filter((card) => !where || matchesObject(ctx, card, seat, where))
    return countDistinctManaCosts(cards)
  },
  distinctManaValuesInExile(ctx, quantity) {
    if (quantity.distinctManaValuesInExile === undefined) return UNMATCHED
    const seat = resolvePlayer(ctx, quantity.distinctManaValuesInExile.owners)
    return seat ? countDistinctManaValuesInExile(ctx.seats, seat.id, quantity.distinctManaValuesInExile) : 0
  },
  distinctCardTypes(ctx, quantity) {
    if (quantity.distinctCardTypes === undefined) return UNMATCHED
    const bound = ctx.bindings?.[quantity.distinctCardTypes]
    const entries = Array.isArray(bound) ? bound : bound ? [bound] : []
    const types = new Set()
    for (const entry of entries) {
      const card = entry?.lastKnown && typeof entry.lastKnown === 'object' ? entry.lastKnown : cardAnywhere(ctx, entry?.cardId)
      const frontTypeLine = (entry?.lastKnown ? String(card?.type_line ?? '').split('//', 1)[0] : cardTypeLineInZone(card)).split(/[—-]/, 1)[0]
      for (const word of frontTypeLine.trim().split(/\s+/)) {
        if (CARD_TYPES.has(word)) types.add(word === 'Tribal' ? 'Kindred' : word)
      }
    }
    return types.size
  },
  greatestCommanderManaValue(ctx, quantity) {
    if (quantity.greatestCommanderManaValue === undefined) return UNMATCHED
    const seat = resolvePlayer(ctx, quantity.greatestCommanderManaValue)
    if (!seat) return 0
    const offBoardIds = new Set()
    for (const other of ctx.seats) {
      for (const zone of [other.handCards, other.graveyardCards, other.exileCards, other.mainDeck]) {
        for (const item of zone ?? []) if (typeof item?.id === 'string') offBoardIds.add(item.id)
      }
    }
    for (const item of ctx.turnState?.stack ?? []) {
      if (item.kind === 'spell' && typeof item.sourceCardId === 'string') offBoardIds.add(item.sourceCardId)
    }
    const eligible = getSeatCommanders(seat, ctx.seats).filter((cmd) => !offBoardIds.has(cmd.id))
    return eligible.reduce((best, cmd) => {
      let mv = Number.isSafeInteger(cmd.cmc) ? cmd.cmc : 0
      if (!Number.isSafeInteger(cmd.cmc) && typeof cmd.mana_cost === 'string' && cmd.mana_cost.trim()) {
        for (const [, raw] of cmd.mana_cost.matchAll(/\{([^}]+)\}/g)) {
          const token = raw.trim().toUpperCase()
          if (/^\d+$/.test(token)) mv += Number(token)
          else if (/^\d+\//.test(token)) mv += Number(token.split('/', 1)[0])
          else if (!['X', 'Y', 'Z'].includes(token)) mv += 1
        }
      }
      return Math.max(best, mv)
    }, 0)
  },
  linkedExileCount(ctx, quantity) {
    if (!quantity.linkedExileCount) return UNMATCHED
    const word = quantity.linkedExileCount.typeLineHas
    const pattern = typeof word === 'string' ? new RegExp(`\\b${word.replace(/[^A-Za-z' -]/g, '')}\\b`, 'i') : null
    return ctx.seats.reduce((total, seat) => total + (seat.exileCards ?? []).filter((card) =>
      card.isToken !== true && card.exiledWithCardId === ctx.stackObject.sourceCardId
      && (!pattern || pattern.test(String(card.type_line ?? '').split('//', 1)[0]))).length, 0)
  },
  linkedExileDistinctManaValues(ctx, quantity) {
    return quantity.linkedExileDistinctManaValues === true ? linkedExileDistinctManaValuesCount(ctx) : UNMATCHED
  },
  craftedDistinctColors(ctx, quantity) {
    return quantity.craftedDistinctColors === true ? craftedDistinctColorsCount(ctx) : UNMATCHED
  },
  colorCountOf(ctx, quantity) {
    if (quantity.colorCountOf === undefined) return UNMATCHED
    const card = ctx.subject?.card
    if (!card) return 0
    const colors = deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState).colors ?? []
    return new Set(colors.map((color) => String(color).toUpperCase()).filter((color) => /^[WUBRG]$/.test(color))).size
  },
  linkedExileWithKeyword(ctx, quantity) {
    if (quantity.linkedExileWithKeyword === undefined) return UNMATCHED
    const keyword = quantity.linkedExileWithKeyword.toLowerCase()
    const sourceId = ctx.stackObject?.sourceCardId
    const live = typeof sourceId === 'string'
      ? ctx.seats.flatMap((seat) => seat.battlefieldCards ?? []).find((entry) => entry.id === sourceId) : null
    const stackObject = ctx.stackObject?.cardSnapshot ? ctx.stackObject
      : live ? { ...ctx.stackObject, cardSnapshot: live } : ctx.stackObject
    return ctx.seats.reduce((total, seat) => total + (seat.exileCards ?? []).filter((card) =>
      card.isToken !== true && isExiledWithObject(card, stackObject)
      && (Array.isArray(card.keywords) ? card.keywords : []).some((entry) => String(entry).toLowerCase() === keyword)).length, 0)
  },
  countPlayers(ctx, quantity) {
    return quantity.countPlayers ? resolvePlayers(ctx, quantity.countPlayers).length : UNMATCHED
  },
  playersWhoHaveLost(ctx, quantity) {
    return quantity.playersWhoHaveLost === true ? ctx.seats.filter((seat) => seat.isEliminated === true).length : UNMATCHED
  },
  handSize(ctx, quantity) {
    return quantity.handSize ? (resolvePlayer(ctx, quantity.handSize)?.handCards?.length ?? 0) : UNMATCHED
  },
  graveyardSize(ctx, quantity) {
    return quantity.graveyardSize ? (resolvePlayer(ctx, quantity.graveyardSize)?.graveyardCards?.length ?? 0) : UNMATCHED
  },
  graveyardCardTypes(ctx, quantity) {
    if (!quantity.graveyardCardTypes) return UNMATCHED
    // A card in a graveyard has its printed characteristics; a double-faced card its front face (711.4a).
    const types = new Set()
    for (const card of resolvePlayer(ctx, quantity.graveyardCardTypes)?.graveyardCards ?? []) {
      // RV45: a split card has the card types of both halves (709.4).
      const typeLine = cardTypeLineInZone(card).split(/\s+[—-]\s+/, 1)[0]
      for (const word of typeLine.split(/\s+/)) if (CARD_TYPES.has(word)) types.add(word)
    }
    return types.size
  },
  graveyardCount(ctx, quantity) {
    if (!quantity.graveyardCount) return UNMATCHED
    return resolvePlayers(ctx, quantity.graveyardCount.players).reduce((total, seat) => total
      + (seat.graveyardCards ?? []).filter((card) => matchesObject(ctx, card, seat, quantity.graveyardCount.where)).length, 0)
  },
  exileCount(ctx, quantity) {
    if (!quantity.exileCount) return UNMATCHED
    const owners = new Set(resolvePlayers(ctx, quantity.exileCount.owners).map((seat) => seat.id))
    return ctx.seats.reduce((total, seat) => total + (seat.exileCards ?? []).filter((card) =>
      owners.has(Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id)
      && (quantity.exileCount.where === undefined || matchesObject(ctx, card, seat, quantity.exileCount.where))).length, 0)
  },
  totalPower(ctx, quantity) {
    if (!quantity.totalPower) return UNMATCHED
    const total = collectBattlefield(ctx, quantity.totalPower).reduce((sum, { card }) => {
      const power = Number(characteristicsOf(ctx, card).power)
      return Number.isFinite(power) ? sum + power : sum
    }, 0)
    return Math.max(0, total)
  },
  greatestPower(ctx, quantity) {
    if (!quantity.greatestPower) return UNMATCHED
    return Math.max(0, ...collectBattlefield(ctx, quantity.greatestPower).flatMap(({ card }) => {
      const power = Number(characteristicsOf(ctx, card).power)
      return Number.isFinite(power) ? [power] : []
    }))
  },
  greatestGraveyardPower(ctx, quantity) {
    if (!quantity.greatestGraveyardPower) return UNMATCHED
    const { players, where } = quantity.greatestGraveyardPower
    return Math.max(0, ...resolvePlayers(ctx, players).flatMap((seat) =>
      (seat.graveyardCards ?? [])
        .filter((card) => where === undefined || matchesObject(ctx, card, seat, where))
        .flatMap((card) => {
          const power = Number(card.power ?? card.card_faces?.[0]?.power)
          return Number.isFinite(power) ? [power] : []
        })))
  },
  leastToughness(ctx, quantity) {
    if (!quantity.leastToughness) return UNMATCHED
    const values = collectBattlefield(ctx, quantity.leastToughness).flatMap(({ card }) => {
      const toughness = Number(characteristicsOf(ctx, card).toughness)
      return Number.isFinite(toughness) ? [toughness] : []
    })
    return values.length > 0 ? Math.min(...values) : 0
  },
  leastManaValue(ctx, quantity) {
    if (!quantity.leastManaValue) return UNMATCHED
    const values = collectBattlefield(ctx, quantity.leastManaValue).map(({ card }) => currentManaValue(card))
    return values.length > 0 ? Math.min(...values) : 0
  },
  totalCounters(ctx, quantity) {
    if (!quantity.totalCounters) return UNMATCHED
    return collectBattlefield(ctx, quantity.totalCounters).reduce((total, { card }) => total
      + getPermanentCounterTypes(card).reduce((sum, type) => sum + getCounterAmount(card, type), 0), 0)
  },
  totalCountersOf(ctx, quantity) {
    if (!quantity.totalCountersOf) return UNMATCHED
    return collectBattlefield(ctx, quantity.totalCountersOf.among).reduce((total, { card }) => total
      + getCounterAmount(card, quantity.totalCountersOf.type), 0)
  },
  countersAmongPlayersAndPermanents(ctx, quantity) {
    if (quantity.countersAmongPlayersAndPermanents !== true) return UNMATCHED
    return countersAmongPlayersAndPermanents(ctx.seats, (card) => getPermanentCounterTypes(card).reduce((sum, type) => sum + getCounterAmount(card, type), 0))
  },
  librarySize(ctx, quantity) {
    return quantity.librarySize ? (resolvePlayer(ctx, quantity.librarySize)?.mainDeck?.length ?? 0) : UNMATCHED
  },
  highestLifeTotal(ctx, quantity) {
    if (!quantity.highestLifeTotal) return UNMATCHED
    const lives = ctx.seats.filter((seat) => !seat.isEliminated && Number.isSafeInteger(seat.lifeTotal)).map((seat) => seat.lifeTotal)
    return lives.length > 0 ? Math.max(...lives) : 0
  },
  lowestLifeTotal(ctx, quantity) {
    if (!quantity.lowestLifeTotal) return UNMATCHED
    const lives = ctx.seats.filter((seat) => !seat.isEliminated && Number.isSafeInteger(seat.lifeTotal)).map((seat) => seat.lifeTotal)
    return lives.length > 0 ? Math.min(...lives) : 0
  },
  fewestControlledCount(ctx, quantity) {
    if (!quantity.fewestControlledCount) return UNMATCHED
    const counts = ctx.seats.filter((seat) => seat.resumeToken && !seat.isEliminated)
      .map((seat) => (seat.battlefieldCards ?? []).filter((card) => matchesObject(ctx, card, seat, quantity.fewestControlledCount)).length)
    return counts.length ? Math.min(...counts) : 0
  },
  fewestCardsInHand(ctx, quantity) {
    if (!quantity.fewestCardsInHand) return UNMATCHED
    const hands = ctx.seats.filter((seat) => seat.resumeToken && !seat.isEliminated).map((seat) => (seat.handCards ?? []).length)
    return hands.length ? Math.min(...hands) : 0
  },
  mostCardsInHand(ctx, quantity) {
    if (!quantity.mostCardsInHand) return UNMATCHED
    const hands = ctx.seats.filter((seat) => seat.resumeToken && !seat.isEliminated).map((seat) => (seat.handCards ?? []).length)
    return hands.length ? Math.max(...hands) : 0
  },
  smallestLibrarySize(ctx, quantity) {
    if (!quantity.smallestLibrarySize) return UNMATCHED
    const sizes = ctx.seats.filter((seat) => !seat.isEliminated && Array.isArray(seat.mainDeck)).map((seat) => seat.mainDeck.length)
    return sizes.length ? Math.min(...sizes) : 0
  },
  startingDeckSize(ctx, quantity) {
    if (!quantity.startingDeckSize) return UNMATCHED
    const seat = resolvePlayer(ctx, quantity.startingDeckSize)
    if (!seat) return 0
    if (Number.isSafeInteger(seat.startingDeckSize) && seat.startingDeckSize >= 0) return seat.startingDeckSize
    let owned = 0
    const seenIds = new Set()
    const countCard = (card) => {
      if (!card || card.isToken === true) return
      if (typeof card.id === 'string') {
        if (seenIds.has(card.id)) return
        seenIds.add(card.id)
      }
      if ((card.ownerSeatId ?? seat.id) === seat.id) owned += 1
    }
    for (const s of ctx.seats ?? []) {
      for (const zone of [s.mainDeck, s.handCards, s.battlefieldCards, s.graveyardCards, s.exileCards, s.commandZoneCards]) {
        for (const c of zone ?? []) countCard(c)
      }
      countCard(s.commanderCard)
      countCard(s.partnerCommanderCard)
    }
    for (const item of ctx.turnState?.stack ?? []) {
      if (item?.kind === 'spell' && !item.isCopy && item.cardSnapshot) countCard(item.cardSnapshot)
    }
    return owned
  },
  cardsUntilType(ctx, quantity) {
    if (!quantity.cardsUntilType) return UNMATCHED
    const library = resolvePlayer(ctx, quantity.cardsUntilType.player)?.mainDeck ?? []
    const pattern = new RegExp(`\\b${quantity.cardsUntilType.type.replace(/[^A-Za-z]/g, '')}\\b`, 'i')
    let count = 0
    for (let index = library.length - 1; index >= 0; index -= 1) {
      count += 1
      if (pattern.test(library[index]?.type_line ?? library[index]?.typeLine ?? '')) break
    }
    return count
  },
  handCardsOfColor(ctx, quantity) {
    if (!quantity.handCardsOfColor) return UNMATCHED
    const letter = ctx.bindings?.[quantity.handCardsOfColor.colorFrom]?.value
    const word = COLOR_WORDS[letter]
    const seat = resolvePlayer(ctx, quantity.handCardsOfColor.player)
    if (!word || !seat) return 0
    return (seat.handCards ?? []).filter((card) => (deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [],
      ctx.seats, ctx.turnState).colors ?? []).some((color) => {
      const normalized = String(color).toLocaleLowerCase('en')
      return normalized === word || normalized === letter.toLocaleLowerCase('en')
    })).length
  },
  devotion(ctx, quantity) {
    if (quantity.devotion === undefined) return UNMATCHED
    const seat = resolvePlayer(ctx, quantity.player)
    const symbol = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' }[quantity.devotion]
    const symbols = [symbol, ...(quantity.andColor ? [{ white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' }[quantity.andColor]] : [])]
    if (quantity.zone === 'graveyard') {
      return (seat?.graveyardCards ?? []).reduce((total, card) => {
        const cost = printedManaCost(card)
        return total + (cost.match(/\{[^}]+\}/g) ?? []).filter((entry) => entry.slice(1, -1).split('/').some((part) => symbols.includes(part))).length
      }, 0)
    }
    const devotion = (seat?.battlefieldCards ?? []).reduce((total, permanent) => {
      const typeLine = characteristicsOf(ctx, permanent).typeLine
      if (!/\b(?:Artifact|Battle|Creature|Enchantment|Land|Planeswalker)\b/i.test(typeLine.split(/\s+[—-]\s+/, 1)[0])) {
        return total
      }
      const cost = printedManaCost(permanent)
      // 700.5a: a hybrid (or Phyrexian) symbol counts toward each of its colors.
      return total + (cost.match(/\{[^}]+\}/g) ?? []).filter((entry) => entry.slice(1, -1).split('/').some((part) => symbols.includes(part))).length
    }, 0)
    if (quantity.symbolsOnly) return devotion
    // Altar of the Pantheon: "Your devotion to each color ... increases by one."
    return devotion + (seat?.battlefieldCards ?? []).filter((permanent) =>
      cardHasRule(permanent, 'increasesDevotionByOne', ctx.seats, ctx.turnState) === true).length
  },
  domain(ctx, quantity) {
    if (quantity.domain === undefined) return UNMATCHED
    const seat = resolvePlayer(ctx, quantity.domain)
    const types = new Set()
    for (const permanent of seat?.battlefieldCards ?? []) {
      const typeLine = characteristicsOf(ctx, permanent).typeLine
      if (!/\bLand\b/i.test(typeLine.split(/\s+[—-]\s+/, 1)[0])) continue
      const subtypes = (typeLine.split(/\s+[—-]\s+/, 2)[1] ?? '').split(/\s+/).map((entry) => entry.toLocaleLowerCase('en'))
      for (const basic of ['plains', 'island', 'swamp', 'mountain', 'forest']) if (subtypes.includes(basic)) types.add(basic)
    }
    return types.size
  },
  party(ctx, quantity) {
    if (quantity.party === undefined) return UNMATCHED
    const seat = resolvePlayer(ctx, quantity.party)
    return seat ? getPartyMemberCount(seat.id, ctx.seats, ctx.turnState.continuousEffects ?? [], ctx.turnState) : 0
  },
  largestCreatureTypeGroup(ctx, quantity) {
    if (quantity.largestCreatureTypeGroup === undefined) return UNMATCHED
    const seat = resolvePlayer(ctx, quantity.largestCreatureTypeGroup)
    const creatures = (seat?.battlefieldCards ?? []).filter((permanent) =>
      isCreature(permanent, characteristicsOf(ctx, permanent)))
    return creatures.reduce((largest, creature) => Math.max(largest,
      creatures.filter((other) => sharesCreatureType(creature, other)).length), 0)
  },
  boundCardManaValue(ctx, quantity) {
    if (quantity.boundCardManaValue === undefined) return UNMATCHED
    const entry = [ctx.bindings?.[quantity.boundCardManaValue]].flat()[0]
    if (Number.isSafeInteger(entry?.manaValue)) return entry.manaValue
    const cardId = entry?.cardId ?? entry?.value
    const card = ctx.seats.flatMap((seat) => [...(seat.handCards ?? []), ...(seat.mainDeck ?? []), ...(seat.graveyardCards ?? []),
      ...(seat.exileCards ?? []), ...(seat.battlefieldCards ?? [])]).find((item) => item.id === cardId)
      ?? (ctx.turnState?.lastKnownInformation ?? []).findLast((item) => item.cardId === cardId)?.card
    return currentManaValue(card)
  },
  boundManaSymbols(ctx, quantity) {
    if (quantity.boundManaSymbols === undefined) return UNMATCHED
    const cost = [ctx.bindings?.[quantity.boundManaSymbols]].flat()[0]?.manaCost
    return [...String(cost ?? '').matchAll(/\{([^}]+)\}/g)]
      .reduce((total, [, symbol]) => total + (symbol.toUpperCase().match(/[WUBRG]/g) ?? [])
        .filter((color) => color === quantity.color).length, 0)
  },
  boundCardsManaSymbols(ctx, quantity) {
    if (quantity.boundCardsManaSymbols === undefined) return UNMATCHED
    const ids = new Set([ctx.bindings?.[quantity.boundCardsManaSymbols]].flat().map((entry) => entry?.cardId).filter((id) => typeof id === 'string'))
    const cards = ctx.seats.flatMap((seat) => [...(seat.handCards ?? []), ...(seat.battlefieldCards ?? []), ...(seat.graveyardCards ?? []),
      ...(seat.exileCards ?? []), ...(seat.mainDeck ?? [])]).filter((card) => ids.has(card?.id))
    return coloredManaSymbolsOf(cards, quantity.color)
  },
  boundColorsCount(ctx, quantity) {
    return quantity.boundColorsCount !== undefined ? countBoundCardColors(ctx, quantity.boundColorsCount) : UNMATCHED
  },
  countersInExile(ctx, quantity) {
    if (quantity.countersInExile === undefined) return UNMATCHED
    return countersOnBoundExiledCard(ctx, quantity.countersInExile.binding, quantity.countersInExile.counterType)
  },
  boundManaValue(ctx, quantity) {
    if (quantity.boundManaValue === undefined) return UNMATCHED
    const bound = ctx.bindings?.[quantity.boundManaValue]
    const entries = Array.isArray(bound) ? bound : bound ? [bound] : []
    const combine = quantity.greatest === true ? Math.max : (total, value) => total + value
    return entries.reduce((total, entry) => {
      // L4A: a sacrificed or destroyed permanent bound as it last existed (a token that ceased to exist).
      if (entry?.lastKnown && typeof entry.lastKnown === 'object') return combine(total, currentManaValue(entry.lastKnown))
      const stackItem = (ctx.turnState.stack ?? []).find((item) => item.sourceCardId === entry?.cardId || item.id === entry?.cardId)
      if (stackItem?.cardSnapshot) return combine(total, Number.isSafeInteger(stackItem.cardSnapshot.cmc) ? stackItem.cardSnapshot.cmc : 0)
      for (const seat of ctx.seats) {
        for (const zone of ['graveyardCards', 'battlefieldCards', 'exileCards', 'handCards', 'mainDeck']) {
          const card = (seat[zone] ?? []).find((item) => item.id === entry?.cardId)
          if (card) return combine(total, currentManaValue(card))
        }
        const commander = [seat.commanderCard, seat.partnerCommanderCard].find((item) => item?.id === entry?.cardId)
        if (commander) return combine(total, Number.isSafeInteger(commander.cmc) ? commander.cmc : 0)
      }
      return total
    }, 0)
  },
  boundCards(ctx, quantity) {
    if (quantity.boundCards === undefined) return UNMATCHED
    const bound = ctx.bindings?.[quantity.boundCards]
    const filterSeatId = quantity.player !== undefined ? resolvePlayer(ctx, quantity.player)?.id ?? -1 : null
    const entries = (Array.isArray(bound) ? bound : bound ? [bound] : [])
      .filter((entry) => filterSeatId === null || entry?.seatId === filterSeatId)
    const matched = []
    for (const entry of entries) {
      if (entry?.lastKnown && typeof entry.lastKnown === 'object') {
        const seat = ctx.seats.find((candidate) => candidate.id === entry.seatId)
        if (quantity.where === undefined || (seat && matchesObject(ctx, entry.lastKnown, seat, quantity.where))) {
          matched.push({ card: entry.lastKnown, seat })
        }
        continue
      }
      for (const seat of ctx.seats) {
        let hit = null
        for (const zone of ['graveyardCards', 'battlefieldCards', 'exileCards', 'handCards', 'mainDeck']) {
          const card = (seat[zone] ?? []).find((item) => item.id === entry?.cardId)
          if (card) { hit = card; break }
        }
        if (!hit) hit = getSeatSideboardCards(seat).find((item) => item.id === entry?.cardId) ?? null
        if (hit) {
          if (quantity.where === undefined || matchesObject(ctx, hit, seat, quantity.where)) matched.push({ card: hit, seat })
          break
        }
      }
    }
    if (quantity.aggregate === 'sharingManaValue') {
      const values = matched.map(({ card }) => currentManaValue(card))
      return values.filter((value, index) => values.some((other, otherIndex) => otherIndex !== index && other === value)).length
    }
    if (quantity.aggregate === 'greatestPower' || quantity.aggregate === 'sumPower' || quantity.aggregate === 'sumToughness') {
      const stat = quantity.aggregate === 'sumToughness' ? 'toughness' : 'power'
      const values = matched.map(({ card }) => {
        const onField = findBattlefieldCard(ctx.seats, card.id)
        if (onField && onField.card === card) {
          const ch = deriveCardCharacteristics(card, ctx.turnState?.continuousEffects ?? [], ctx.seats, ctx.turnState)
          const n = Number(ch?.[stat])
          return Number.isFinite(n) ? n : 0
        }
        const raw = card?.[stat] ?? card?.card_faces?.[0]?.[stat]
        const n = Number(raw)
        return Number.isFinite(n) ? n : 0
      })
      if (quantity.aggregate === 'greatestPower') return values.length ? Math.max(0, ...values) : 0
      return Math.max(0, values.reduce((a, b) => a + b, 0))
    }
    if (quantity.aggregate === 'distinctOpponentControllers') {
      const controllerId = ctx.stackObject?.controllerSeatId
      const oppSeats = new Set()
      for (const { card } of matched) {
        const bf = ctx.seats.find((s) => (s.battlefieldCards ?? []).some((c) => c.id === card.id))
        if (bf && bf.id !== controllerId) oppSeats.add(bf.id)
      }
      return oppSeats.size
    }
    return matched.length
  },
  boundAmount(ctx, quantity) {
    if (quantity.boundAmount === undefined) return UNMATCHED
    return [ctx.bindings?.[quantity.boundAmount]].flat()
      .reduce((total, entry) => total + (Number.isSafeInteger(entry?.amount)
        ? entry.amount
        : (Number.isSafeInteger(entry?.value) ? entry.value : 0)), 0)
  },
})
