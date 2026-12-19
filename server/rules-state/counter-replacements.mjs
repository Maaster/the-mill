import { applyReplacementEffects } from './replacements.mjs'
import {
  computeAdditionalPlusOneCounters,
  computeReplacedCounterAmount,
  computeReplacedPlayerCounterAmount,
} from './counter-replacement-core.mjs'

export function getAdditionalPlusOneCounters(seat, card, amount = 1, seats = null, turnState = null) {
  return computeAdditionalPlusOneCounters(seat, card, amount, seats, turnState, applyReplacementEffects)
}

export function replacedCounterAmount(seats, turnState, seat, card, counterType, amount, options = {}) {
  return computeReplacedCounterAmount(seats, turnState, seat, card, counterType, amount, options, applyReplacementEffects)
}

export function replacedPlayerCounterAmount(seats, turnState, seat, counterType, amount, options = {}) {
  return computeReplacedPlayerCounterAmount(seats, turnState, seat, counterType, amount, options, applyReplacementEffects)
}
