// Shared card stat, type, keyword, and controlled-turn helpers across AI modules.

import {
  hasCardKeyword as hasKeyword,
  hasRemainingLandPlay,
  hasSummoningSickness as isSummoningSick,
  isCardArtifact as isArtifact,
  isCardCreature as isCreature,
  isCardEnchantment as isEnchantment,
  isCardLand as isLand,
  isCardPlaneswalker as isPlaneswalker,
  isCardUntapped as isUntapped,
  isMainPhaseStep as isMainPhase,
  isSorcerySpeedWindow,
  isStackEmpty,
} from '../rules-state/serialized-action-helpers.mjs'

export {
  hasKeyword,
  hasRemainingLandPlay,
  isArtifact,
  isCreature,
  isEnchantment,
  isLand,
  isMainPhase,
  isPlaneswalker,
  isSorcerySpeedWindow,
  isStackEmpty,
  isSummoningSick,
  isUntapped,
}

export function parseStat(value) {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

export function getCardPower(card) {
  if (typeof card?.derivedPower === 'number' && Number.isFinite(card.derivedPower)) {
    return card.derivedPower
  }
  const plus = Number(card?.plusOneCounters ?? card?.counters?.['+1/+1'] ?? 0)
  const minus = Number(card?.counters?.['-1/-1'] ?? 0)
  return parseStat(card?.power) + plus - minus
}

export function getCardToughness(card) {
  if (typeof card?.derivedToughness === 'number' && Number.isFinite(card.derivedToughness)) {
    return card.derivedToughness
  }
  const plus = Number(card?.plusOneCounters ?? card?.counters?.['+1/+1'] ?? 0)
  const minus = Number(card?.counters?.['-1/-1'] ?? 0)
  return parseStat(card?.toughness) + plus - minus
}

export function getEffectivePower(card) {
  return Math.max(0, getCardPower(card))
}

export function getEffectiveToughness(card) {
  return Math.max(0, getCardToughness(card))
}

export function isHarmfulSpell(card) {
  const text = `${card?.oracle_text ?? ''} ${(card?.card_faces ?? []).map((f) => f.oracle_text ?? '').join(' ')}`
  return /\b(destroy|exile|deals? \d+ damage|deals? X damage|-\d+\/-\d+|counter target|return target .* to .* hand|sacrifice|tap target|lose \d+ life|mill)\b/i.test(text)
    && !/\b(gains? \+|gets \+|indestructible|hexproof|lifelink|put .* \+1\/\+1 counter)\b/i.test(text)
}

export function isHostilePrompt(prompt) {
  return /\b(damage|destroy|exile|sacrifice|discard|lose life|counter|mill|target opponent|defending player)\b/i.test(prompt ?? '')
}

export function seatHasPendingChoice(seat, turnState) {
  if (!seat) return false
  return Boolean(
    seat.pendingRulesChoice
    || seat.pendingDiscover
    || seat.pendingCascade
    || seat.pendingMadness
    || seat.pendingLandcycling
    || seat.pendingInspection
    || turnState?.pendingWardPayment?.payerSeatId === seat.id,
  )
}

export function resolveEffectiveActingSeatId(seats, turnState, seatId) {
  const control = turnState?.controlledPlayerTurn
  if (!control
    || !Number.isSafeInteger(control.controllerSeatId)
    || !Number.isSafeInteger(control.targetSeatId)
    || control.controllerSeatId === control.targetSeatId
    || turnState.activeSeatId !== control.targetSeatId) {
    return seatId
  }
  const targetSeat = seats.find((s) => s.id === control.targetSeatId && s.occupied && !s.isEliminated)
  const controllerSeat = seats.find((s) => s.id === control.controllerSeatId && s.occupied && !s.isEliminated)
  if (!targetSeat || !controllerSeat) return seatId

  // Controlled target seat cannot act while another player controls its turn
  if (seatId === control.targetSeatId) return null

  // Controller seat acts on behalf of the controlled target seat whenever targetSeat would act
  if (seatId === control.controllerSeatId) {
    if (seatHasPendingChoice(controllerSeat, turnState)) return controllerSeat.id
    if (seatHasPendingChoice(targetSeat, turnState)) return targetSeat.id
    const decisionSeatId = Number.isSafeInteger(turnState.prioritySeatId)
      ? turnState.prioritySeatId
      : turnState.activeSeatId
    return decisionSeatId === targetSeat.id ? targetSeat.id : controllerSeat.id
  }

  return seatId
}
