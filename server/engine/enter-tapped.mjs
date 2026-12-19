// B9: Enter-tapped / enter-untapped replacement helpers (CR 614.12, 616.1):
// - `entersTappedByPlayerEffect`: turn-scoped / until-your-next-turn enter-tapped
//   rules from `turnState.playerEffects` (`kind: 'permanentsEnterTapped'`, with
//   optional `spells` object filter for the entering permanent).
// - `entersUntappedByStatic`: "<Permanents> enter untapped" static replacement
//   abilities (Spelunking, The Wandering Minstrel, Archelos, Lagoon Mystic).
//   Follows CR 614.12 (does not apply from a permanent entering simultaneously).

import { deriveCardCharacteristics } from '../rules-characteristics.mjs'
import { findPlayerEffects } from '../rules-state/player-effects.mjs'
import { matchesObject } from './filters.mjs'

function controllerSeatOf(seats, card, controllerSeatId = null) {
  if (Number.isSafeInteger(controllerSeatId)) {
    return seats.find((seat) => seat.id === controllerSeatId) ?? null
  }
  return seats.find((seat) => (seat.battlefieldCards ?? []).some((entry) => entry.id === card?.id)) ?? null
}

// Whether a turn-scoped or until-your-next-turn `permanentsEnterTapped` player
// effect makes `card` enter tapped (Due Respect, Cone of Cold, Nahiri's Lithoforming).
export function entersTappedByPlayerEffect(seats, turnState, card, controllerSeatId = null) {
  if (!turnState || !card) return false
  const controller = controllerSeatOf(seats, card, controllerSeatId)
  if (!controller) return false
  const effects = findPlayerEffects(turnState, 'permanentsEnterTapped', controller.id)
  if (effects.length === 0) return false
  return effects.some((effect) => {
    if (!effect.spells) return true
    return matchesObject(
      {
        seats,
        turnState,
        bindings: {},
        subject: null,
        stackObject: {
          controllerSeatId: effect.controllerSeatId ?? controller.id,
          sourceCardId: effect.sourceCardId,
        },
      },
      card,
      controller,
      effect.spells,
    )
  })
}

// Whether an active `entersUntapped` static ability makes `card` enter untapped
// (Spelunking, The Wandering Minstrel, Archelos, Lagoon Mystic).
// Excludes effects from permanents in `enteringIds` (CR 614.12).
export function entersUntappedByStatic(seats, turnState, card, enteringIds = new Set([card?.id]), controllerSeatId = null) {
  if (!turnState || !card) return false
  const effects = (turnState.continuousEffects ?? []).filter((effect) =>
    effect.operation?.type !== 'entersUntapped'
    || !enteringIds.has(effect.sourceCardId))
  if (!effects.some((effect) => effect.operation?.type === 'entersUntapped')) return false
  const alreadyOnBattlefield = seats.some((seat) => (seat.battlefieldCards ?? []).some((entry) => entry.id === card.id))
  if (alreadyOnBattlefield) {
    return deriveCardCharacteristics(card, effects, seats, turnState).entersUntapped === true
  }
  if (!Number.isSafeInteger(controllerSeatId)) return false
  const virtualSeats = seats.map((seat) => (seat.id === controllerSeatId
    ? { ...seat, battlefieldCards: [...(seat.battlefieldCards ?? []), card] }
    : seat))
  return deriveCardCharacteristics(card, effects, virtualSeats, turnState).entersUntapped === true
}
