import { cardHasRule, getBattlefieldTriggeredAbilities, getCardRuleDefinition } from '../card-rules.mjs'
import { getGuardianAngelSpecialActions } from '../engine/domains/ability-grants-and-emblems.mjs'
import { cardHasEffectiveMadness, exileCardForMadness } from '../engine/domains/casting-and-spells.mjs'
import { recordSearchExemptionPaid, unpaidSearchLockArbiters } from '../engine/domains/zone-and-target-rules.mjs'
import { getSeatSideboardCards, removeSeatSideboardCard } from '../engine/sideboard.mjs'
import { putCardIntoGraveyard } from '../rules-state/graveyard-moves.mjs'
import { findBattlefieldCard, hasKeyword } from '../rules-characteristics.mjs'
import { getManaPayment, spendManaPayment } from '../rules-mana.mjs'
import { queueTriggeredAbilities } from '../rules-stack.mjs'
import { markCardDiscardedThisTurn } from '../rules-state.mjs'
import { hasPendingInteraction } from '../rules-state/pending-interaction.mjs'
import { computeManaShortfall } from '../../shared/auto-tap.ts'

export function castCompanion(seats, turnState, actorSeatId, cardId = null) {
  const seat = seats.find((item) => item.id === actorSeatId && item.resumeToken && !item.isEliminated)
  const sideboardCompanion = !seat?.companionCard && seat
    ? getSeatSideboardCards(seat).find((candidate) =>
      hasKeyword(candidate, 'Companion') && (cardId ? candidate.id === cardId : true))
    : null
  const companionSource = seat?.companionCard && hasKeyword(seat.companionCard, 'Companion')
    ? { card: seat.companionCard, fromSideboard: false }
    : sideboardCompanion
      ? { card: sideboardCompanion, fromSideboard: true }
      : null
  if (!seat || !companionSource) {
    return { ok: false, error: 'You do not have a Companion in your command zone.' }
  }
  if (seat.companionHasBeenCast) {
    return { ok: false, error: 'You can cast your Companion from the command zone only once per game.' }
  }
  if (!turnState.rulesEnabled || turnState.gameOver
    || turnState.prioritySeatId !== actorSeatId
    || turnState.activeSeatId !== actorSeatId
    || !['precombatMain', 'postcombatMain'].includes(turnState.step)
    || (turnState.stack ?? []).length > 0) {
    return { ok: false, error: 'A Companion can only be brought into your hand at sorcery speed.' }
  }
  if (hasPendingInteraction(turnState, [seat], {
    onlyKinds: ['keywordChoice', 'wardPayment', 'rhysticCavePayment', 'inspection', 'discover', 'cascade'],
  })) {
    return { ok: false, error: 'Resolve the pending rules choice before casting your Companion.' }
  }
  const payment = getManaPayment(seat, { generic: 3 })
  if (!payment) return { ok: false, error: 'You do not have enough mana to pay the Companion cost.' }
  const card = companionSource.fromSideboard
    ? removeSeatSideboardCard(seat, companionSource.card.id)
    : seat.companionCard
  if (!card) return { ok: false, error: 'You do not have a Companion available.' }
  seat.manaCounters ??= { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  spendManaPayment(seat, payment)
  if (!companionSource.fromSideboard) seat.companionCard = null
  seat.companionHasBeenCast = true
  seat.handCards.push(card)
  seat.handCount = seat.handCards.length
  turnState.passedPrioritySeatIds = []
  return { ok: true, cardName: card.name, ability: 'Companion' }
}

// P6.3D: Guardian Angel repeatable instant-speed {1} damage prevention special action (CR 116.2).
export function activateGuardianAngelAction(seats, turnState, actorSeatId, actionId) {
  if (!turnState?.rulesEnabled || turnState.gameOver) return { ok: false, error: 'Special actions cannot be taken right now.' }
  if (turnState.prioritySeatId !== actorSeatId) return { ok: false, error: 'Only the player with priority may take this action.' }
  if (hasPendingInteraction(turnState, seats)) {
    return { ok: false, error: 'Resolve the pending interaction before taking this action.' }
  }
  const seat = seats.find((s) => s.id === actorSeatId && s.resumeToken && !s.isEliminated)
  if (!seat) return { ok: false, error: 'Only an active player may take this action.' }
  const actions = getGuardianAngelSpecialActions(turnState, actorSeatId)
  const entry = actionId ? actions.find((a) => a.id === actionId) : actions[0]
  if (!entry) return { ok: false, error: 'No active Guardian Angel prevention action is available.' }
  const neededManaCost = { generic: 1 }
  const payment = getManaPayment(seat, neededManaCost, undefined, false, false, seats)
  if (!payment) {
    return {
      ok: false,
      error: 'You do not have {1} to pay for Guardian Angel.',
      neededManaCost,
      manaShortfall: computeManaShortfall(seat.manaCounters, neededManaCost),
    }
  }
  spendManaPayment(seat, payment)
  turnState.replacementEffects ??= []
  const ts = turnState.nextEffectTimestamp ?? 1
  turnState.nextEffectTimestamp = ts + 1
  turnState.replacementEffects.push({
    id: `guardian-angel-prevent:${ts}`,
    eventType: 'damage',
    ...(entry.targetCardId ? { targetCardId: entry.targetCardId } : {}),
    ...(Number.isSafeInteger(entry.targetSeatId) ? { targetSeatId: entry.targetSeatId } : {}),
    duration: 'untilEndOfTurn',
    operation: { type: 'prevent', amount: 1 },
    timestamp: ts,
  })
  turnState.passedPrioritySeatIds = []
  return {
    ok: true,
    preventedAmount: 1,
    actionId: entry.id,
    ...(entry.targetCardId ? { targetCardId: entry.targetCardId } : {}),
    ...(Number.isSafeInteger(entry.targetSeatId) ? { targetSeatId: entry.targetSeatId } : {}),
  }
}

// P6.3D: Circling Vultures special action ("You may discard this card any time you could cast an instant").
export function discardCirclingVultures(seats, turnState, actorSeatId, cardId) {
  if (!turnState?.rulesEnabled || turnState.gameOver) return { ok: false, error: 'Special actions cannot be taken right now.' }
  if (turnState.prioritySeatId !== actorSeatId) return { ok: false, error: 'Only the player with priority may discard this card.' }
  if (hasPendingInteraction(turnState, seats)) {
    return { ok: false, error: 'Resolve the pending interaction before discarding this card.' }
  }
  const seat = seats.find((s) => s.id === actorSeatId && s.resumeToken && !s.isEliminated)
  if (!seat) return { ok: false, error: 'Only an active player may take this action.' }
  const idx = (seat.handCards ?? []).findIndex((c) => c.id === cardId)
  if (idx < 0) return { ok: false, error: 'That card is not in your hand.' }
  const card = seat.handCards[idx]
  if (cardHasRule(card, 'circlingVulturesDiscardSpecialAction', seats, turnState) !== true
    && getCardRuleDefinition(card)?.circlingVulturesDiscardSpecialAction !== true) {
    return { ok: false, error: 'That card does not have a special action to discard itself.' }
  }
  const [discarded] = seat.handCards.splice(idx, 1)
  seat.handCount = seat.handCards.length
  markCardDiscardedThisTurn(turnState, discarded.id)
  const discardedForMadness = cardHasEffectiveMadness(seats, turnState, seat, discarded)
  const madnessExile = discardedForMadness ? exileCardForMadness(seats, seat, discarded) : null
  const placed = discardedForMadness
    ? { destination: 'exile' }
    : putCardIntoGraveyard(seat, discarded, { from: 'hand', seats, turnState })
  const events = [{
    type: 'card-discarded',
    seatId: actorSeatId,
    cardId: discarded.id,
    cardName: discarded.name,
    ...(madnessExile?.madnessEventFields ?? {}),
  }]
  queueTriggeredAbilities(seats, turnState, events, getBattlefieldTriggeredAbilities(seats, events, turnState))
  turnState.passedPrioritySeatIds = []
  return {
    ok: true,
    cardId: discarded.id,
    cardName: discarded.name,
    destination: placed?.destination ?? 'graveyard',
    events,
  }
}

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
  const found = typeof resolvedCardId === 'string' ? findBattlefieldCard(seats, resolvedCardId) : null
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
