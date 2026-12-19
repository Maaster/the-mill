import { castSpell as castSpellImplementation } from './rules-casting.mjs'

export {
  CHARACTERISTIC_LAYERS,
  deriveCardCharacteristics,
  findBattlefieldCard,
  getKeywordValue,
  getBasicLandManaColor,
  getLandManaOptions,
  getLandManaAbilityOptions,
  getLandRulesDefinition,
  hasKeyword,
  isTransformingDoubleFacedCard,
  isCreature,
  isProtectedFromCard,
  isTargetableCardFrom,
} from './rules-characteristics.mjs'
export {
  applyReplacementEffects,
  createRulesRuntimeState,
  expireEndOfTurnEffects,
  markCardDiscardedThisTurn,
  markMiracleDraw,
  markSeatDamagedThisTurn,
  markSeatDealtCombatDamageThisTurn,
  markSeatLostLifeThisTurn,
  performDrawEvent,
  performStateBasedActions,
} from './rules-state.mjs'
export { getLandManaAbilityOptionsForGame, getLandManaOptionsForGame, playBasicLand, resolveRhysticCavePayment, tapBasicLandForMana } from './rules-mana.mjs'
import { getManaPayment, spendManaPayment } from './rules-mana.mjs'
import { cardHasRule } from './card-rules.mjs'
import { recordSearchExemptionPaid, unpaidSearchLockArbiters } from './engine/domains/zone-and-target-rules.mjs'
import { findBattlefieldCard as findBattlefieldCardForArbiter } from './rules-characteristics.mjs'
import { computeManaShortfall } from '../shared/auto-tap.ts'
import { hasPendingInteraction } from './rules-state/pending-interaction.mjs'
export { activateManaAbility } from './rules-resolution.mjs'

import { answerEffectCastOffer, answerProcedureCastOffer, matchEffectCastOffer } from './engine/index.mjs'
import { getSeatSideboardCards } from './engine/sideboard.mjs'
import { resolveTopOfStack as resolveTopOfStackImplementation } from './rules-resolution.mjs'

// The card an open effect cast offer lets this player cast from this source
// zone: the card in its owner's zones, or the offered copy.
export function getEffectCastOfferCard(seats, turnState, actorSeatId, sourceZone, cardId) {
  const offer = matchEffectCastOffer(turnState, actorSeatId, sourceZone, cardId)
  if (!offer) return null
  if (offer.copy === true) return offer.spellCard
  const owner = seats.find((seat) => seat.id === offer.seatId)
  if (offer.zone === 'sideboard') {
    return getSeatSideboardCards(owner).find((card) => card.id === cardId) ?? null
  }
  const field = { hand: 'handCards', graveyard: 'graveyardCards', exile: 'exileCards', library: 'mainDeck' }[offer.zone]
  return (owner?.[field] ?? []).find((card) => card.id === cardId) ?? null
}

// The zone an open effect cast offer's card is cast from ('copy' for a copy).
export function getEffectCastOfferZone(turnState, actorSeatId, sourceZone, cardId) {
  const offer = matchEffectCastOffer(turnState, actorSeatId, sourceZone, cardId)
  return offer ? (offer.copy === true ? 'copy' : offer.zone) : null
}

export function castSpell(
  seats,
  turnState,
  actorSeatId,
  cardId,
  definition,
  targets = {},
  triggerDefinitions = [],
  choices = {},
) {
  const offer = matchEffectCastOffer(turnState, actorSeatId, choices.sourceZone ?? 'hand', cardId)
  const response = castSpellImplementation(
    seats, turnState, actorSeatId, cardId, definition, targets, triggerDefinitions, choices,
  )
  if (!response.ok || !offer) return response
  // A rules procedure's offer (Miracle): the procedure goes on.
  const procedureEvents = []
  const procedure = answerProcedureCastOffer(seats, turnState, cardId, procedureEvents)
  if (procedure) {
    return { ...response, events: [...(response.events ?? []), ...procedureEvents],
      ...(procedure.status === 'waiting' ? { pendingKeywordChoice: true } : {}),
      ...(procedure.status === 'error' ? { resolutionError: procedure.error } : {}) }
  }
  // The cast answers an effect's offer. That effect finishes resolving before
  // anyone gets priority, so it goes back on top of the new spell and resumes.
  const stackObjectId = answerEffectCastOffer(turnState, cardId)
  const stack = turnState.stack ?? []
  const index = stack.findIndex((item) => item.id === stackObjectId)
  if (index < 0) return response
  stack.push(...stack.splice(index, 1))
  const resolution = resolveTopOfStackImplementation(seats, turnState, triggerDefinitions)
  return {
    ...response,
    events: [...(response.events ?? []), ...(resolution.events ?? [])],
    ...(resolution.pendingKeywordChoice ? { pendingKeywordChoice: true } : {}),
    ...(resolution.ok ? {} : { resolutionError: resolution.error }),
    turnState,
  }
}

export { activateGuardianAngelAction, activateKeywordAbility, castCompanion, discardCirclingVultures } from './rules-casting.mjs'
export { payQuenchableFireUpkeep } from './engine/domains/tokens-and-counters.mjs'

// P6.3E: CR 116.2d/e special action — Leonin Arbiter ("Any player may pay {2} for that player to ignore this effect until end of turn.")
export function paySearchLockExemption(seats, turnState, actorSeatId, arbiterCardId = null) {
  if (!turnState || turnState.rulesEnabled === false || turnState.gameOver) {
    return { ok: false, error: 'Special actions cannot be taken right now.' }
  }
  if (turnState.prioritySeatId !== actorSeatId) {
    return { ok: false, error: 'Only the player with priority may take this special action.' }
  }
  if (hasPendingInteraction(turnState, seats)) {
    return { ok: false, error: 'Resolve the pending interaction before taking this special action.' }
  }
  const seat = seats.find((s) => s.id === actorSeatId && !s.isEliminated)
  if (!seat) return { ok: false, error: 'Player not found.' }
  const unpaid = unpaidSearchLockArbiters(seats, turnState, seat.id, cardHasRule)
  const resolvedCardId = typeof arbiterCardId === 'string' && arbiterCardId.length > 0
    ? arbiterCardId
    : unpaid[0]?.card.id ?? null
  const found = typeof resolvedCardId === 'string' ? findBattlefieldCardForArbiter(seats, resolvedCardId) : null
  if (!found || cardHasRule(found.card, 'cantSearchLibrariesWithPaidExemption', seats, turnState) !== true) {
    return { ok: false, error: 'That search-lock permanent is not on the battlefield.' }
  }
  if (!unpaid.some((entry) => entry.card.id === found.card.id)) {
    return { ok: false, error: 'You have already paid the search-lock exemption for this permanent this turn.' }
  }
  const neededManaCost = { generic: 2 }
  const payment = getManaPayment(seat, neededManaCost, undefined, false, false, seats)
  if (!payment) {
    return {
      ok: false,
      error: 'Not enough mana to pay {2}.',
      neededManaCost,
      manaShortfall: computeManaShortfall(seat.manaCounters, neededManaCost),
    }
  }
  spendManaPayment(seat, payment)
  recordSearchExemptionPaid(turnState, seat.id, found.card.id)
  turnState.passedPrioritySeatIds = []
  return {
    ok: true,
    cardId: found.card.id,
    cardName: found.card.name,
    events: [{ type: 'search-exemption-paid', seatId: seat.id, sourceCardId: found.card.id }],
  }
}
export { MAX_SPEED, advanceSeatSpeedOnFirstSpellCast } from './rules-state.mjs'
export {
  abilityHasTargetGroups,
  activateLandAbility,
  putObjectOnStack,
  cycleCard,
  getCyclingOffer,
  resolveMadness,
  discardMadnessCard,
  queueTriggeredAbilities,
} from './rules-stack.mjs'
export { resolvePendingKeywordChoice, resolveTopOfStack, resolveWardPayment } from './rules-resolution.mjs'
export { sanitizeRulesRuntimeState } from './engine/rules-runtime.mjs'
export { startDrawReplacement } from './engine/index.mjs'
