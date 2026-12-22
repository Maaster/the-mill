// Structured player filters and numeric comparison helpers.
// Re-exported from ./filters.mjs so existing importers continue to work unchanged.

import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../rules-characteristics.mjs'
import { getCounterAmount, getPlayerCounterTypes } from '../rules-state/rules-counters.mjs'
import { isLegalTarget } from '../rules-targeting.mjs'
import { getPlayerStatics } from '../card-rules.mjs'
import { combatDamageDealtToSeatThisTurn } from './domains/multiface-and-rooms.mjs'
import { wasPreviouslyDealtCombatDamageBySource } from './domains/combat-runtime.mjs'
import { enchantedPlayerSeatId } from './auras.mjs'
import {
  playerWasDealtCombatDamageThisGameByName,
  playerWasDealtDamageBySpecThisTurn,
} from './damage-history.mjs'
import { hasAttackerAttackedPlayerThisTurn } from './combat-restrictions.mjs'
import { lastKnownEntry, liveSourceEntry } from './source-object.mjs'
import {
  arrayOf,
  boolean,
  integer,
  json,
  lazy,
  literal,
  object,
  optional,
  string,
} from './schema.mjs'
import { OBJECT_FILTER, matchesObject } from './filters.mjs'

export const COMPARISON = object({
  eq: optional(integer()),
  gte: optional(integer()),
  lte: optional(integer()),
  gt: optional(integer()),
  lt: optional(integer()),
})

export function compareNumber(value, comparison) {
  if (!comparison) return true
  if (comparison.eq !== undefined && value !== comparison.eq) return false
  if (comparison.gte !== undefined && !(value >= comparison.gte)) return false
  if (comparison.lte !== undefined && !(value <= comparison.lte)) return false
  if (comparison.gt !== undefined && !(value > comparison.gt)) return false
  if (comparison.lt !== undefined && !(value < comparison.lt)) return false
  return true
}

export const PLAYER_FILTER_SHAPE = object({
  poisonCounters: optional(COMPARISON),
  // O10L: the number of cards in the player's hand ("unless a player has no cards in hand"; O13W).
  handSize: optional(COMPARISON),
  // O18: the number of cards in the player's graveyard ("each graveyard with seven or more cards in it").
  graveyardSize: optional(COMPARISON),
  graveyardCreaturesAtLeastTwoFewerThanController: optional(literal(true)),
  // R1D: the damage the player was dealt this turn ("an opponent who was
  // dealt damage this turn", "was dealt 3 or more damage this turn").
  dealtDamageThisTurn: optional(COMPARISON),
  // P6.2C: total combat damage dealt to this player this turn (Sidequest: Play Blitzball).
  combatDamageDealtThisTurn: optional(COMPARISON),
  // P6.4E: Keeper of the Beasts ("opponent who controls more creatures than you do").
  moreCreaturesThanYou: optional(literal(true)),
  // B10: per-source damage history player filters.
  wasDealtDamageBySourceThisTurn: optional(literal(true)),
  // P6.3B: player previously dealt combat damage by the source object (Diseased Vermin, CR 400.7).
  wasPreviouslyDealtCombatDamageBySource: optional(literal(true)),
  // A11: a player the ability's source attacked this turn ("each player this creature attacked this turn"; Angel of Destiny).
  attackedBySourceThisTurn: optional(literal(true)),
  wasDealtCombatDamageBySourceThisTurn: optional(literal(true)),
  wasDealtCombatDamageThisGameBySourceName: optional(literal(true)),
  wasDealtDamageThisTurnBySpec: optional(json({ maxLength: 500 })),
  // The player controls a permanent matching this filter.
  controls: optional(lazy(() => OBJECT_FILTER)),
  // The player controls no permanents matching this filter.
  controlsNone: optional(lazy(() => OBJECT_FILTER)),
  // The player is the monarch.
  isMonarch: optional(literal(true)),
  // B20: the player has the initiative (725; "the player who has the initiative").
  hasInitiative: optional(literal(true)),
  // A13: a player the controller's creatures are attacking in this combat ("a player you're attacking").
  attackedByYouThisCombat: optional(literal(true)),
  excludeSeat: optional(integer()),
  // B23: the ability's controller ('you') or another player ('opponent').
  relation: optional(literal('you', 'opponent')),
  // Only these seats.
  seats: optional(arrayOf(integer(), { min: 0, max: 16 })),
  // The player has at least one counter (poison, energy, experience, ...).
  hasCounters: optional(boolean()),
  withCounter: optional(string({ maxLength: 40 })),
  // The player has the most life or is tied for the most (among seated players).
  mostLife: optional(literal(true)),
  // N3J: the player has the most life among the ability controller's opponents ("choose an opponent with the most life among your opponents"); ties count.
  mostLifeAmongOpponents: optional(literal(true)),
  // V7: the player has the most cards in hand or is tied for the most (among seated players).
  mostCardsInHand: optional(literal(true)),
  // T6: the player's life total is less than half their starting life total ("each opponent whose life total is less than half their starting life total").
  lifeBelowHalfStarting: optional(literal(true)),
  // The player controls more permanents than each other seated player.
  morePermanentsThanEachOpponent: optional(literal(true)),
  // L7: the player controls more permanents matching this filter than each other seated player ("more lands than each other player").
  moreControlledThanEachOther: optional(lazy(() => OBJECT_FILTER)),
  // O18: the player controls fewer permanents matching this filter than each other seated player ("if you control fewer creatures than each opponent").
  fewerControlledThanEachOther: optional(lazy(() => OBJECT_FILTER)),
  // B12: the player controls the fewest permanents matching this filter (ties count: Gor Muldrak).
  fewestControlled: optional(lazy(() => OBJECT_FILTER)),
  // B15: player-fact filters (mostControlled, lowestLife, strictlyMostLife, strictlyMostCardsInHand,
  // fewerCardsInHandThanMost, lostLifeThisTurn, moreLifeThanYou, moreCardsInHandThanYouByAtLeast).
  mostControlled: optional(lazy(() => OBJECT_FILTER)),
  lowestLife: optional(literal(true)),
  strictlyMostLife: optional(literal(true)),
  strictlyMostCardsInHand: optional(literal(true)),
  fewerCardsInHandThanMost: optional(literal(true)),
  lostLifeThisTurn: optional(literal(true)),
  moreLifeThanYou: optional(literal(true)),
  // B18: the player controls more permanents matching this filter than the ability's controller ("an opponent who controls more lands than you").
  moreControlledThanYou: optional(lazy(() => OBJECT_FILTER)),
  moreCardsInHandThanYouByAtLeast: optional(integer({ min: 1, max: 100 })),
  // RV41: CR 119.8 check for effects that require paying life (Breathstealer's Crypt + Platinum Emperion).
  lifeTotalCantChange: optional(literal(true)),
  cantLoseLife: optional(literal(true)),
  // The player voted (in the vote binding, { votes }) and you voted too: you,
  // or a player who voted for a choice you voted for.
  votedWithYou: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ })),
  // V5T: "each opponent who voted for a choice you didn't vote for" (the votes a binding holds).
  votedAgainstYou: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ })),
  // O20B: the player voted for this choice (in the vote binding, { votes }): "for each money vote ... the voter".
  votedFor: optional(object({ binding: string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ }), choice: string({ maxLength: 80 }) })),
  // The player could be a legal target of this spell (a stack object id).
  targetableBySpell: optional(string({ maxLength: 64 })),
  // A11I: the ability's controller could target this player (hexproof, "can't be the target"; a target chosen inside a replacement program).
  targetablePlayer: optional(literal(true)),
  // DX4: the player is one of the players bound to this name (bindPlayer).
  inBinding: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ })),
  // A13 / AP1: not one of the players bound by an enclosing step ("the other chosen player", "each other player").
  notInBinding: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ })),
  // A13: one of the players chosen as the source entered ("choose two players", `chosenPlayerSeatIds`).
  chosenBySource: optional(literal(true)),
  // AP1: the player is (true) or isn't (false) the one the source Aura enchants.
  enchanted: optional(boolean()),
  // A8N: a player currently being attacked by at least one creature matching this filter (Zurzoth, Chaos Rider).
  attackedBy: optional(lazy(() => OBJECT_FILTER)),
  // AP1: the player controls a creature attacking the player the source Aura
  // enchants ("each opponent attacking that player").
  attackingEnchantedPlayer: optional(literal(true)),
})

export const PLAYER_FILTER = PLAYER_FILTER_SHAPE

// The source as it is, as long as it is the same object (400.7).
const sourcePermanent = (ctx) => liveSourceEntry(ctx)?.card
  ?? ctx.stackObject?.cardSnapshot

// R1D: the damage the player was dealt this turn (markSeatDamagedThisTurn);
// at least 1 when the record names the player without an amount.
function damageDealtToPlayerThisTurn(turnState, seatId) {
  const amount = turnState?.damageDealtToSeatsThisTurn?.[seatId]
  if (Number.isSafeInteger(amount) && amount > 0) return amount
  return (turnState?.damagedSeatIdsThisTurn ?? []).includes(seatId) ? 1 : 0
}

export function matchesPlayer(ctx, seat, filter) {
  if (!filter) return true
  if (filter.attackedBySourceThisTurn === true) {
    const snap = ctx.stackObject?.cardSnapshot
    const sourceExits = snap?.id === ctx.stackObject?.sourceCardId
      ? (snap.battlefieldExits ?? 0)
      : (findBattlefieldCard(ctx.seats, ctx.stackObject?.sourceCardId)?.card.battlefieldExits ?? 0)
    if (!hasAttackerAttackedPlayerThisTurn(ctx.turnState, ctx.stackObject?.sourceCardId, seat.id, sourceExits)) return false
  }
  if (filter.handSize && !compareNumber((seat.handCards ?? []).length, filter.handSize)) return false
  if (filter.poisonCounters && !compareNumber(seat.poisonCounters ?? 0, filter.poisonCounters)) {
    return false
  }
  if (filter.excludeSeat !== undefined && seat.id === filter.excludeSeat) return false
  if (filter.relation !== undefined && (seat.id === ctx.stackObject?.controllerSeatId) !== (filter.relation === 'you')) return false
  if (filter.graveyardSize !== undefined && !compareNumber((seat.graveyardCards ?? []).length, filter.graveyardSize)) return false
  if (filter.graveyardCreaturesAtLeastTwoFewerThanController === true) {
    const controller = ctx.seats?.find((s) => s.id === ctx.stackObject?.controllerSeatId)
    const countGyCreatures = (s) => (s?.graveyardCards ?? []).filter((c) => /\bCreature\b/i.test(String(c?.type_line ?? '').split('//', 1)[0])).length
    if (!controller || countGyCreatures(seat) > countGyCreatures(controller) - 2) return false
  }
  if (filter.dealtDamageThisTurn && !compareNumber(damageDealtToPlayerThisTurn(ctx.turnState, seat.id), filter.dealtDamageThisTurn)) return false
  if (filter.combatDamageDealtThisTurn && !compareNumber(combatDamageDealtToSeatThisTurn(ctx.turnState, seat.id), filter.combatDamageDealtThisTurn)) return false
  if (filter.wasDealtDamageBySourceThisTurn === true
    && !playerWasDealtDamageBySpecThisTurn(ctx.turnState, seat.id, { sourceCardId: ctx.stackObject?.sourceCardId })) return false
  if (filter.wasPreviouslyDealtCombatDamageBySource === true
    && !wasPreviouslyDealtCombatDamageBySource(ctx, seat.id)) return false
  if (filter.wasDealtCombatDamageBySourceThisTurn === true
    && !playerWasDealtDamageBySpecThisTurn(ctx.turnState, seat.id, { sourceCardId: ctx.stackObject?.sourceCardId, combatOnly: true })) return false
  if (filter.wasDealtCombatDamageThisGameBySourceName === true) {
    const sourceCard = findBattlefieldCard(ctx.seats, ctx.stackObject?.sourceCardId)?.card ?? ctx.stackObject?.cardSnapshot
    const sourceName = sourceCard?.name ?? ''
    if (!playerWasDealtCombatDamageThisGameByName(ctx.turnState, seat.id, sourceName)) return false
  }
  if (filter.wasDealtDamageThisTurnBySpec !== undefined) {
    const { minDistinctSources = 1, ...rawSpec } = filter.wasDealtDamageThisTurnBySpec
    const spec = {
      ...rawSpec,
      ...(rawSpec.sourceController === 'you' ? { sourceControllerSeatId: ctx.stackObject?.controllerSeatId } : {}),
    }
    if (!playerWasDealtDamageBySpecThisTurn(ctx.turnState, seat.id, spec, minDistinctSources)) return false
  }
  if (filter.seats !== undefined && !filter.seats.includes(seat.id)) return false
  if (filter.notInBinding !== undefined && [ctx.bindings?.[filter.notInBinding]].flat().some((entry) => entry?.seatId === seat.id)) return false
  if (filter.chosenBySource === true) {
    // RV44: a source that has left chose them as it last existed (608.2h).
    const chosen = sourcePermanent(ctx)?.chosenPlayerSeatIds ?? lastKnownEntry(ctx, ctx.stackObject?.sourceCardId)?.card?.chosenPlayerSeatIds
    if (!Array.isArray(chosen) || !chosen.includes(seat.id)) return false
  }
  if (filter.inBinding !== undefined) {
    const bound = ctx.bindings?.[filter.inBinding]
    if (![bound].flat().some((entry) => entry?.seatId === seat.id)) return false
  }
  if (filter.hasCounters !== undefined && (getPlayerCounterTypes(seat).length > 0) !== filter.hasCounters) return false
  if (typeof filter.withCounter === 'string') {
    const counter = filter.withCounter.trim()
    const amount = getCounterAmount(seat, counter)
    const named = Number(seat?.namedCounters?.[counter] ?? seat?.namedCounters?.[counter.toLocaleLowerCase('en')] ?? 0)
    const tickets = counter.toLocaleLowerCase('en') === 'ticket' && Number.isSafeInteger(seat?.tickets) ? seat.tickets : 0
    if (!(amount > 0 || named > 0 || tickets > 0)) return false
  }
  if (filter.morePermanentsThanEachOpponent === true) {
    const others = ctx.seats.filter((entry) => entry.id !== seat.id && entry.resumeToken && !entry.isEliminated)
    const count = (seat.battlefieldCards ?? []).length
    if (!seat.resumeToken || others.length === 0 || !others.every((entry) => count > (entry.battlefieldCards ?? []).length)) return false
  }
  if (filter.moreControlledThanEachOther !== undefined) {
    const countFor = (entry) => (entry.battlefieldCards ?? []).filter((card) => matchesObject(ctx, card, entry, filter.moreControlledThanEachOther)).length
    const others = ctx.seats.filter((entry) => entry.id !== seat.id && entry.resumeToken && !entry.isEliminated)
    const count = countFor(seat)
    if (!seat.resumeToken || others.length === 0 || !others.every((entry) => count > countFor(entry))) return false
  }
  if (filter.fewerControlledThanEachOther !== undefined) {
    const countFor = (entry) => (entry.battlefieldCards ?? []).filter((card) => matchesObject(ctx, card, entry, filter.fewerControlledThanEachOther)).length
    const others = ctx.seats.filter((entry) => entry.id !== seat.id && entry.resumeToken && !entry.isEliminated)
    const count = countFor(seat)
    if (!seat.resumeToken || others.length === 0 || !others.every((entry) => count < countFor(entry))) return false
  }
  if (filter.fewestControlled !== undefined) {
    const countFor = (entry) => (entry.battlefieldCards ?? []).filter((card) => matchesObject(ctx, card, entry, filter.fewestControlled)).length
    const seated = ctx.seats.filter((entry) => entry.resumeToken && !entry.isEliminated)
    const count = countFor(seat)
    if (!seat.resumeToken || seated.length === 0 || !seated.every((entry) => count <= countFor(entry))) return false
  }
  if (filter.votedWithYou !== undefined) {
    const votes = Array.isArray(ctx.bindings?.[filter.votedWithYou]?.votes) ? ctx.bindings[filter.votedWithYou].votes : []
    const controllerId = ctx.stackObject.controllerSeatId
    const yours = new Set(votes.filter((vote) => vote?.seatId === controllerId).map((vote) => vote.choice))
    if (yours.size === 0 || !votes.some((vote) => vote?.seatId === seat.id
      && (seat.id === controllerId || yours.has(vote.choice)))) return false
  }
  if (filter.votedAgainstYou !== undefined) {
    const votes = Array.isArray(ctx.bindings?.[filter.votedAgainstYou]?.votes) ? ctx.bindings[filter.votedAgainstYou].votes : []
    const yours = new Set(votes.filter((vote) => vote?.seatId === ctx.stackObject.controllerSeatId).map((vote) => vote.choice))
    if (!votes.some((vote) => vote?.seatId === seat.id && !yours.has(vote.choice))) return false
  }
  if (filter.votedFor !== undefined) {
    const votes = Array.isArray(ctx.bindings?.[filter.votedFor.binding]?.votes) ? ctx.bindings[filter.votedFor.binding].votes : []
    if (!votes.some((vote) => vote?.seatId === seat.id && vote.choice === filter.votedFor.choice)) return false
  }
  if (filter.targetablePlayer === true && !isLegalTarget(ctx.seats, ctx.turnState, { seatId: seat.id }, ctx.stackObject?.controllerSeatId,
    ctx.stackObject?.cardSnapshot)) return false
  if (filter.targetableBySpell !== undefined) {
    const spell = (ctx.turnState.stack ?? []).find((item) => item.id === filter.targetableBySpell)
    if (!spell || !isLegalTarget(ctx.seats, ctx.turnState, { seatId: seat.id }, spell.controllerSeatId, spell.cardSnapshot)) return false
  }
  if (filter.mostLife === true) {
    const lives = ctx.seats.filter((entry) => entry.resumeToken && !entry.isEliminated && Number.isSafeInteger(entry.lifeTotal))
      .map((entry) => entry.lifeTotal)
    if (!Number.isSafeInteger(seat.lifeTotal) || !seat.resumeToken || seat.lifeTotal !== Math.max(...lives)) return false
  }
  if (filter.mostLifeAmongOpponents === true) {
    const controllerSeatId = ctx.stackObject?.controllerSeatId
    const lives = ctx.seats.filter((entry) => entry.id !== controllerSeatId && entry.resumeToken && !entry.isEliminated && Number.isSafeInteger(entry.lifeTotal))
      .map((entry) => entry.lifeTotal)
    if (seat.id === controllerSeatId || !Number.isSafeInteger(seat.lifeTotal) || !seat.resumeToken || lives.length === 0 || seat.lifeTotal !== Math.max(...lives)) return false
  }
  if (filter.mostCardsInHand === true) {
    const hands = ctx.seats.filter((entry) => entry.resumeToken && !entry.isEliminated).map((entry) => (entry.handCards ?? []).length)
    if (!seat.resumeToken || (seat.handCards ?? []).length !== Math.max(...hands)) return false
  }
  if (filter.lifeBelowHalfStarting === true
    && !(Number.isSafeInteger(seat.lifeTotal) && seat.lifeTotal < (Number.isSafeInteger(seat.startingLifeTotal) ? seat.startingLifeTotal : 40) / 2)) return false
  if (filter.enchanted !== undefined && (seat.id === enchantedPlayerSeatId(ctx)) !== filter.enchanted) return false
  if (filter.attackedBy !== undefined) {
    const isAttacked = (ctx.turnState.attackers ?? []).some((attack) => {
      if (typeof attack.defenderCardId === 'string' || attack.defenderSeatId !== seat.id) return false
      for (const s of ctx.seats ?? []) {
        const card = (s.battlefieldCards ?? []).find((entry) => entry.id === attack.cardId)
        if (card) return matchesObject(ctx, card, s, filter.attackedBy)
      }
      return false
    })
    if (!isAttacked) return false
  }
  if (filter.attackingEnchantedPlayer === true) {
    const enchanted = enchantedPlayerSeatId(ctx)
    if (!Number.isSafeInteger(enchanted) || !(ctx.turnState.attackers ?? []).some((attack) => attack.defenderSeatId === enchanted
      && typeof attack.defenderCardId !== 'string' && (seat.battlefieldCards ?? []).some((card) => card.id === attack.cardId))) return false
  }
  if (filter.controls && !(seat.battlefieldCards ?? []).some((card) =>
    matchesObject(ctx, card, seat, filter.controls))) return false
  if (filter.controlsNone && (seat.battlefieldCards ?? []).some((card) =>
    matchesObject(ctx, card, seat, filter.controlsNone))) return false
  if (filter.isMonarch === true && ctx.turnState?.monarchSeatId !== seat.id) return false
  if (filter.hasInitiative === true && ctx.turnState?.initiativeSeatId !== seat.id) return false
  if (filter.attackedByYouThisCombat === true && !(ctx.turnState?.attackers ?? []).some((attack) => attack?.defenderSeatId === seat.id
    // RV44: attacking a planeswalker or battle isn't attacking its controller or protector (508.1b).
    && typeof attack.defenderCardId !== 'string'
    && ctx.seats.some((owner) => owner.id === ctx.stackObject?.controllerSeatId && (owner.battlefieldCards ?? []).some((card) => card.id === attack.cardId)))) return false
  // B15: player-fact filters.
  if (filter.mostControlled !== undefined) {
    const seated = ctx.seats.filter((entry) => entry.resumeToken && !entry.isEliminated)
    const countOf = (entry) => (entry.battlefieldCards ?? []).filter((card) => matchesObject(ctx, card, entry, filter.mostControlled)).length
    const counts = seated.map(countOf)
    if (!seat.resumeToken || counts.length === 0 || countOf(seat) !== Math.max(...counts)) return false
  }
  if (filter.lowestLife === true) {
    const lives = ctx.seats.filter((entry) => entry.resumeToken && !entry.isEliminated && Number.isSafeInteger(entry.lifeTotal))
      .map((entry) => entry.lifeTotal)
    if (!seat.resumeToken || !Number.isSafeInteger(seat.lifeTotal) || lives.length === 0 || seat.lifeTotal !== Math.min(...lives)) return false
  }
  if (filter.strictlyMostLife === true) {
    const others = ctx.seats.filter((entry) => entry.id !== seat.id && entry.resumeToken && !entry.isEliminated && Number.isSafeInteger(entry.lifeTotal))
    if (!seat.resumeToken || !Number.isSafeInteger(seat.lifeTotal) || others.length === 0
      || others.some((entry) => entry.lifeTotal >= seat.lifeTotal)) return false
  }
  if (filter.strictlyMostCardsInHand === true) {
    const others = ctx.seats.filter((entry) => entry.id !== seat.id && entry.resumeToken && !entry.isEliminated)
    const mine = (seat.handCards ?? []).length
    if (!seat.resumeToken || others.length === 0 || others.some((entry) => (entry.handCards ?? []).length >= mine)) return false
  }
  if (filter.fewerCardsInHandThanMost === true) {
    const hands = ctx.seats.filter((entry) => entry.resumeToken && !entry.isEliminated).map((entry) => (entry.handCards ?? []).length)
    if (!seat.resumeToken || hands.length === 0 || (seat.handCards ?? []).length >= Math.max(...hands)) return false
  }
  if (filter.lostLifeThisTurn === true) {
    const lost = ctx.turnState?.lifeLostSeatIdsThisTurn ?? []
    if (!lost.includes(seat.id)) return false
  }
  if (filter.moreControlledThanYou !== undefined) {
    const controller = ctx.seats.find((entry) => entry.id === ctx.stackObject?.controllerSeatId && !entry.isEliminated)
    const countFor = (entry) => (entry.battlefieldCards ?? []).filter((card) => matchesObject(ctx, card, entry, filter.moreControlledThanYou)).length
    if (!controller || countFor(seat) <= countFor(controller)) return false
  }
  if (filter.moreLifeThanYou === true) {
    const controller = ctx.seats.find((entry) => entry.id === ctx.stackObject?.controllerSeatId && !entry.isEliminated)
    if (!controller || !Number.isSafeInteger(seat.lifeTotal) || !Number.isSafeInteger(controller.lifeTotal)
      || seat.lifeTotal <= controller.lifeTotal) return false
  }
  if (filter.lifeTotalCantChange === true) {
    if (!getPlayerStatics(ctx.seats, ctx.turnState ?? {}, seat.id).lifeTotalCantChange) return false
  }
  if (filter.cantLoseLife === true && !getPlayerStatics(ctx.seats, ctx.turnState ?? {}, seat.id).cantLoseLife) return false
  if (Number.isSafeInteger(filter.moreCardsInHandThanYouByAtLeast)) {
    const controller = ctx.seats.find((entry) => entry.id === ctx.stackObject?.controllerSeatId && !entry.isEliminated)
    if (!controller || (seat.handCards ?? []).length < (controller.handCards ?? []).length + filter.moreCardsInHandThanYouByAtLeast) return false
  }
  if (filter.moreCreaturesThanYou === true) {
    const controllerSeat = ctx.seats?.find((s) => s.id === ctx.stackObject?.controllerSeatId)
    const countCreatures = (s) => (s?.battlefieldCards ?? []).filter((p) =>
      isCreature(p, deriveCardCharacteristics(p, ctx.turnState?.continuousEffects ?? [], ctx.seats, ctx.turnState))).length
    if (!controllerSeat || countCreatures(seat) <= countCreatures(controllerSeat)) return false
  }
  return true
}
