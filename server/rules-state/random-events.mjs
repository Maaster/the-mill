// Coin flips (rule 705) and crime detection (rule 700.13).

import { randomInt } from '../engine/random.mjs'
import { cardHasRule } from '../card-rules/surfaces.mjs'
import { consumeFirstCoinFlipReplacement } from '../engine/domains/mana-rules.mjs'
import { findBattlefieldCard } from '../rules-characteristics.mjs'

// Krark's Thumb makes its controller flip two coins and ignore one.
// Edgar, King of Figaro makes the first flip each turn come up heads and win.
export function flipCoinForPlayer(seats, seatId, turnState = null) {
  if (turnState && consumeFirstCoinFlipReplacement(seats, turnState, seatId)) {
    return { flips: [true], won: true }
  }
  const hasThumb = seats.some((seat) => seat.id === seatId
    && (seat.battlefieldCards ?? []).some((card) =>
      cardHasRule(card, 'flipsTwoCoinsAndIgnoresOne', seats, turnState) === true))
  const flips = [randomInt(2) === 1]
  if (hasThumb) flips.push(randomInt(2) === 1)
  return { flips, won: hasThumb ? flips.includes(true) : flips[0] }
}

// 700.13: a player commits a crime as they cast a spell, activate an ability
// or put a triggered ability on the stack that targets at least one opponent,
// a permanent, spell or ability an opponent controls, or a card in an
// opponent's graveyard. (TN3)
export function targetsAreCrime(seats, turnState, actorSeatId, { cardIds = [], seatIds = [], stackObjectIds = [] } = {}) {
  const opponent = (seatId) => Number.isSafeInteger(seatId) && seatId !== actorSeatId
  return seatIds.some(opponent)
    || cardIds.some((cardId) => typeof cardId === 'string'
      && (opponent(findBattlefieldCard(seats, cardId)?.seat.id)
        || seats.some((seat) => opponent(seat.id) && (seat.graveyardCards ?? []).some((card) => card.id === cardId))))
    || stackObjectIds.some((stackObjectId) => typeof stackObjectId === 'string'
      && opponent(turnState.stack?.find((item) => item.id === stackObjectId)?.controllerSeatId))
}
