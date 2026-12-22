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

export {
  activateGuardianAngelAction,
  activateKeywordAbility,
  castCompanion,
  discardCirclingVultures,
  paySearchLockExemption,
} from './rules-casting.mjs'
export { payQuenchableFireUpkeep } from './engine/domains/tokens-and-counters.mjs'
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
