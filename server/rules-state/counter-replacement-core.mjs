import { cardHasRule } from '../card-rules.mjs'
import { deriveCardCharacteristics } from '../rules-characteristics.mjs'
import { getCounterAmount, getCounterProperty } from './rules-counters.mjs'
import {
  cantGetAdditionalPoisonThisTurn,
  clampCountersForDerived,
  markCantGetAdditionalPoisonThisTurn,
} from '../engine/domains/layers-and-text.mjs'
import { isPlayerCantGetCounters } from '../engine/domains/ability-grants-and-emblems.mjs'

function legacyAdditionalPlusOneCounters(seat, card, amount) {
  if (!seat || !card || !/\b(?:Artifact|Creature)\b/i.test(card.type_line ?? '')) return 0
  if (!Number.isSafeInteger(amount) || amount <= 0) return 0
  const permanents = seat.battlefieldCards ?? []
  const additionalCounters = permanents.filter((permanent) =>
    cardHasRule(permanent, 'replacesPlusOneCounterPlacement')).length
  const doublers = permanents.filter((permanent) =>
    cardHasRule(permanent, 'doublesPlusOneCounterPlacement')
      && /\bCreature\b/i.test(card.type_line ?? '')).length
  let adjustedAmount = amount
  for (let index = 0; index < doublers && adjustedAmount < 999; index += 1) {
    adjustedAmount = Math.min(999, adjustedAmount * 2)
  }
  return adjustedAmount - amount + additionalCounters
}

// The extra +1/+1 counters a permanent gets when `amount` would be put on it:
// the legacy rules, then (MY6, with `seats` and `turnState`) the imported
// counter-placement replacements, in timestamp order.
export function computeAdditionalPlusOneCounters(seat, card, amount, seats, turnState, applyReplacementEffectsFn) {
  const legacy = legacyAdditionalPlusOneCounters(seat, card, amount)
  if (!Array.isArray(seats) || !turnState || !Number.isSafeInteger(amount) || amount <= 0) return legacy
  return computeReplacedCounterAmount(seats, turnState, seat, card, '+1/+1', amount + legacy, {}, applyReplacementEffectsFn).amount - amount
}

// MY6: "If one or more +1/+1 counters would be put on a creature you control,
// that many plus one (twice that many) are put on it instead" (122.6, 614.1):
// the counters a permanent would get, through the shared replacement store as
// a `counter-placement` event (amount, kind, the permanent and its controller).
// With replacements that don't commute (a doubler and "plus one"), the
// permanent's controller chooses the order (616.1) where the caller can ask.
// `options.notByEffect`: a cost or a turn-based action puts them, not an effect (Doubling Season).
export function computeReplacedCounterAmount(seats, turnState, seat, card, counterType, amount, options, applyReplacementEffectsFn) {
  if (!Number.isSafeInteger(amount) || amount <= 0 || !seat || !card || getCounterProperty(counterType) === null) {
    return { amount }
  }
  // CR 614.4 & CR 614.12: exclude other simultaneously entering permanents (`enteringWithIds`)
  // from modifying how `card` enters, and ensure `card` is virtually on `seat.battlefieldCards`
  // so pre-existing continuous effects (e.g. Mycosynth Lattice + Solemnity) see its battlefield characteristics.
  const otherEnteringIds = new Set()
  if (options?.enteringWithIds) {
    for (const id of options.enteringWithIds) {
      if (typeof id === 'string' && id !== card.id) otherEnteringIds.add(id)
    }
  }
  const evalSeats = Array.isArray(seats)
    ? seats.map((s) => {
      const cur = s.battlefieldCards ?? []
      const filtered = otherEnteringIds.size > 0 ? cur.filter((p) => !otherEnteringIds.has(p.id)) : cur
      const hasSelf = filtered.some((p) => p.id === card.id)
      if (s.id === seat.id && !hasSelf) return { ...s, battlefieldCards: [...filtered, card] }
      return filtered !== cur ? { ...s, battlefieldCards: filtered } : s
    })
    : seats
  const evalTurnState = turnState && otherEnteringIds.size > 0
    ? {
      ...turnState,
      ...(Array.isArray(turnState.continuousEffects)
        ? { continuousEffects: turnState.continuousEffects.filter((e) => !otherEnteringIds.has(e?.sourceCardId)) }
        : {}),
      ...(Array.isArray(turnState.replacementEffects)
        ? { replacementEffects: turnState.replacementEffects.filter((e) => !otherEnteringIds.has(e?.sourceCardId)) }
        : {}),
    }
    : turnState
  // P6.3C: Counter placement restrictions (Blossombind, Darksteel Angel, Melira's Keepers,
  // Rasputin Dreamweaver, Tatterkite) — CR 122.6 / 101.2 ("can't" beats "can").
  const derived = Array.isArray(evalSeats) && evalTurnState
    ? deriveCardCharacteristics(card, evalTurnState.continuousEffects ?? [], evalSeats, evalTurnState)
    : null
  const currentCount = getCounterAmount(card, counterType)
  if (clampCountersForDerived(derived, currentCount, counterType, amount) <= 0) {
    return { amount: 0 }
  }
  // `object`: the permanent itself, also while it is entering (not yet among
  // the battlefield cards).
  const result = applyReplacementEffectsFn(evalSeats, evalTurnState, { type: 'counter-placement', targetCardId: card.id,
    targetSeatId: seat.id, counterType, amount, object: { card, seat },
    putterSeatId: Number.isSafeInteger(options?.putterSeatId) ? options.putterSeatId : seat.id,
    ...(options?.notByEffect === true ? { notByEffect: true } : {}) }, options ?? {})
  if (result.pendingReplacementOrder) return { amount, pendingReplacementOrder: result.pendingReplacementOrder }
  let replaced = result.event.amount
  // P6.4A (Zabaz, the Glimmerwasp): if a modular triggered ability would put +1/+1 counters on a creature you control, +1 more.
  if (options?.fromModularTrigger === true && counterType === '+1/+1' && Number.isSafeInteger(replaced) && replaced > 0
    && /\bCreature\b/i.test(String(derived?.typeLine ?? card.type_line ?? ''))) {
    const evalSeat = evalSeats?.find((s) => s.id === seat.id) ?? seat
    const modularBonus = (evalSeat.battlefieldCards ?? []).filter((perm) =>
      cardHasRule(perm, 'additionalModularPlusOneCounters', evalSeats, evalTurnState) === true).length
    replaced += modularBonus
  }
  const bounded = Number.isSafeInteger(replaced) ? Math.max(0, Math.min(999, replaced)) : amount
  return { amount: clampCountersForDerived(derived, currentCount, counterType, bounded) }
}

// A4D: "If you would get one or more counters, you get that many plus one instead" (Winding Constrictor, Lae'zel).
export function computeReplacedPlayerCounterAmount(seats, turnState, seat, counterType, amount, options, applyReplacementEffectsFn) {
  if (!Number.isSafeInteger(amount) || amount <= 0 || !seat || !Array.isArray(seats) || !turnState) return amount
  if (isPlayerCantGetCounters(seats, turnState, seat.id)) return 0
  const isPoison = String(counterType ?? '').trim().toLowerCase() === 'poison'
  if (isPoison && cantGetAdditionalPoisonThisTurn(turnState, seat.id)) return 0
  const hasMelira = isPoison && (seat.battlefieldCards ?? []).some((permanent) =>
    cardHasRule(permanent, 'meliraPoisonReplacement', seats, turnState) === true)
  const result = applyReplacementEffectsFn(seats, turnState, { type: 'counter-placement', isPlayer: true,
    targetSeatId: seat.id, counterType, amount,
    putterSeatId: Number.isSafeInteger(options?.putterSeatId) ? options.putterSeatId : seat.id })
  const replaced = result.event.amount
  let finalAmount = Number.isSafeInteger(replaced) ? Math.max(0, Math.min(999, replaced)) : amount
  if (hasMelira && finalAmount > 0) {
    // Melira, the Living Cure: "If you would get one or more poison counters, instead you get
    // one poison counter and you can't get additional poison counters this turn."
    finalAmount = 1
    markCantGetAdditionalPoisonThisTurn(turnState, seat.id)
  }
  return finalAmount
}
