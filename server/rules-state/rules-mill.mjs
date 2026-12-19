// Milling: moving cards from the top of a player's library to their
// graveyard. Shared by the legacy instruction executors and the effect
// engine's `mill` primitive.

import { randomUUID } from 'node:crypto'
import { moveCardToExile, moveCardToGraveyard } from '../table/card-movement.mjs'
import { cardHasRule, getMillReplacementBonus, getPlayerStatics } from '../card-rules.mjs'
import { abilityLoss } from '../rules-characteristics.mjs'
import { getOpponentMillMultiplier } from '../engine/domains/zone-and-target-rules.mjs'
import { changeLifeTotalForRules, wouldAbandonedSarcophagusExileCard } from '../rules-state.mjs'

export function millForRules(seats, seat, count, events, options = {}) {
  const bonus = getMillReplacementBonus(seats, seat.id)
  const mult = getOpponentMillMultiplier(seats, options?.turnState ?? null, seat.id, cardHasRule, abilityLoss)
  let total = 0
  if (count > 0) {
    total = options?.millOrder === 'addFirst'
      ? Math.min(999, (count + bonus) * mult)
      : Math.min(999, count * mult + bonus)
  }
  const milledCards = []
  for (let index = 0; index < total && seat.mainDeck.length > 0; index += 1) {
    const card = seat.mainDeck.at(-1)
    if (typeof card.id !== 'string' || !card.id) card.id = randomUUID()
    const payload = { id: card.id, sourceZone: 'library', sourceSeatId: seat.id, targetSeatId: seat.id }
    const moved = wouldAbandonedSarcophagusExileCard(seats, card)
      ? moveCardToExile(seats, payload)
      // GE1: a rules move (no turn state here: the battlefield's replacements still apply).
      : moveCardToGraveyard(seats, payload, {})
    if (!moved.ok) return moved
    milledCards.push(card)
  }
  if (milledCards.length > 0) {
    events.push({
      type: 'cards-milled',
      seatId: seat.id,
      cardIds: milledCards.map((card) => card.id).filter((cardId) => typeof cardId === 'string'),
    })
  }
  return { ok: true, milledCards }
}

// True when two of the milled cards share a color (Mirror-Mad Phantasm style
// repeats).
export function milledCardsShareColor(milledCards) {
  const milledColors = milledCards.map((card) => new Set(
    (Array.isArray(card.colors) ? card.colors : [])
      .filter((color) => typeof color === 'string')
      .map((color) => color.toLocaleLowerCase('en')),
  ))
  return milledColors.some((colors, index) =>
    [...colors].some((color) =>
      milledColors.slice(index + 1).some((otherColors) => otherColors.has(color))))
}

// The player mills a card (plus mill bonuses); they may play the milled
// cards this turn. Moved unchanged from rules-instructions.mjs.
export function millWithPlayPermissionForRules(seats, turnState, stackObject, instruction, events) {
  const seatId = instruction.seatId === 'controller'
    ? stackObject.controllerSeatId
    : instruction.seatId
  const seat = seats.find((item) => item.id === seatId && !item.isEliminated)
  if (!seat) return 'The player milling a card is no longer in the game.'
  if (!Array.isArray(seat.mainDeck) || !Array.isArray(seat.graveyardCards)) {
    return 'The player library or graveyard is unavailable.'
  }
  const count = Math.min(seat.mainDeck.length,
    1 + (seat.mainDeck.length > 0 ? getMillReplacementBonus(seats, seat.id) : 0))
  const milledCards = []
  for (let index = 0; index < count; index += 1) {
    const card = seat.mainDeck.at(-1)
    if (typeof card.id !== 'string' || !card.id) card.id = randomUUID()
    card.tabletPlayPermission = {
      controllerSeatId: seat.id,
      grantedAtTurnNumber: turnState.turnNumber,
    }
    const moved = moveCardToGraveyard(seats, {
      id: card.id,
      sourceZone: 'library',
      sourceSeatId: seat.id,
      targetSeatId: seat.id,
    }, { turnState })
    if (!moved.ok) return moved
    milledCards.push(card)
  }
  if (milledCards.length > 0) {
    events.push({
      type: 'cards-milled',
      seatId: seat.id,
      cardIds: milledCards.map((card) => card.id)
        .filter((cardId) => typeof cardId === 'string'),
    })
  }
}

// Rad counters (rule 727): as a player's precombat main phase begins, they mill cards equal to their rad counters;
// for each nonland card milled this way they lose 1 life and a rad counter is removed from them.
// (Done as the phase begins, not as a trigger on the stack.)
export function resolveRadCounters(seats, turnState, seatId, events, options = {}) {
  const seat = seats.find((candidate) => candidate.id === seatId && !candidate.isEliminated)
  const rad = Number.isSafeInteger(seat?.radCounters) ? seat.radCounters : 0
  if (!seat || rad <= 0) return
  const milled = millForRules(seats, seat, rad, events)
  if (!milled.ok) return
  const nonland = milled.milledCards.filter((card) => !/\bLand\b/i.test(String(card.type_line ?? '').split(/\s+[—-]/, 1)[0])).length
  if (nonland <= 0) return
  const lifeDelta = getPlayerStatics(seats, turnState, seat.id).radiationGainsLife ? nonland : -nonland
  const lifeResult = changeLifeTotalForRules(seats, turnState, seat.id, lifeDelta, events, {},
    lifeDelta > 0 && options.resumable === true ? { allowDecision: true } : {})
  const removed = Math.min(nonland, seat.radCounters)
  seat.radCounters -= removed
  events.push({ type: 'counter-removed', seatId: seat.id, counterType: 'rad', amount: removed })
  if (lifeResult?.pendingReplacementOrder) {
    return { pendingReplacementOrder: lifeResult.pendingReplacementOrder }
  }
}
