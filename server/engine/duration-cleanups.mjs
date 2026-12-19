// A14 (round 45): additive engine pieces of the clustered Round 44 follow-ups. No imports (rules-characteristics uses it).

// Hone counters (Dwalin, Weaponmaster): "Each hone counter on an Equipment grants +1/+0 to equipped creature." The power the
// Equipment attached to `card` grant, read from the hone counters on them (an Equipment by its printed or current type line).
export function honeCounterPower(card, seats) {
  if (!card?.id || !Array.isArray(seats)) return 0
  let total = 0
  for (const seat of seats) {
    for (const permanent of seat.battlefieldCards ?? []) {
      if (permanent.attachedToCardId !== card.id || permanent.id === card.id) continue
      if (!/\bEquipment\b/.test(String(permanent.type_line ?? ''))) continue
      const hone = Number.isSafeInteger(permanent.honeCounters) ? permanent.honeCounters : 0
      if (hone > 0) total += hone
    }
  }
  return total
}

// "Until the end of your next upkeep" (Halfdane): as an upkeep step of their controller ends, the effects created before that step
// began are removed. One created during it (`createdInUpkeepOfTurn`, set by the modify operation) ends with the next one, which
// may be an additional upkeep step of the same turn (500.8).
export function endNextUpkeepEffects(effects, turnState) {
  return effects.flatMap((effect) => {
    if (effect?.duration !== 'untilEndOfYourNextUpkeep' || effect.expiresForSeatId !== turnState.activeSeatId) return [effect]
    if (effect.createdInUpkeepOfTurn !== turnState.turnNumber) return []
    const { createdInUpkeepOfTurn: _created, ...next } = effect
    return [next]
  })
}

// RV45: "It's goaded for as long as they control it": once another player controls the creature the goad has ended for good, even
// if that player gets it back (611.2b). Run with the state checks.
export function endLostControlGoads(seats) {
  for (const seat of seats) {
    for (const card of seat.battlefieldCards ?? []) {
      if (!Array.isArray(card.goadedWhileControlledBy)) continue
      card.goadedWhileControlledBy = card.goadedWhileControlledBy.filter((entry) => entry?.controllerSeatId === seat.id)
      if (card.goadedWhileControlledBy.length === 0) delete card.goadedWhileControlledBy
    }
  }
}

// "becomes a copy of that creature for as long as that creature remains tapped" (Zygon Infiltrator, becomeCopy
// `whileCopiedTapped`): the copy layers whose creature is untapped, has left the battlefield or is another object now end
// (`expireCopyLayers` of card-copy.mjs, passed in). Run with the state checks and as the untap step ends.
export function expireWhileTappedCopies(seats, expireCopyLayers) {
  const permanents = seats.flatMap((seat) => seat.battlefieldCards ?? [])
  for (const card of permanents) {
    if (!Array.isArray(card.copyLayers)
      || !card.copyLayers.some((layer) => layer.until?.whileTappedCardId || layer.until?.untilSourceLeavesCardId)) continue
    expireCopyLayers(card, (until) => {
      if (typeof until?.whileTappedCardId === 'string') {
        const copied = permanents.find((entry) => entry.id === until.whileTappedCardId)
        return !copied || (copied.battlefieldExits ?? 0) !== until.exits || (copied.rotation ?? 0) === 0
      }
      if (typeof until?.untilSourceLeavesCardId === 'string') {
        const source = permanents.find((entry) => entry.id === until.untilSourceLeavesCardId)
        return !source || (source.battlefieldExits ?? 0) !== until.exits
      }
      return false
    })
  }
}

// "Gain control of target creature ... for as long as [this] remains tapped and that creature's power remains less than or equal
// to this creature's power" (Old Man of the Sea, gainControlWhileSource): the effect that is over for good for that creature
// (611.2b) as the state is checked: the source is not tapped any more (RV45S: it also untaps as a cost), or the creature's power
// is greater. A source whose player still chooses whether it untaps (502.3) counts as tapped.
export function linkedControlIsOver(seats, turnState, derive) {
  return (effect, card) => {
    if (Number.isSafeInteger(effect.controlLinkedWhileMonarchSeatId)) {
      return turnState?.monarchSeatId !== effect.controlLinkedWhileMonarchSeatId
    }
    if (typeof effect.controlLinkedWhileHasCounter === 'string') {
      const key = effect.controlLinkedWhileHasCounter
      const amount = key === 'shield'
        ? (Number.isSafeInteger(card?.namedCounters?.shield) ? card.namedCounters.shield : Number.isSafeInteger(card?.shieldCounters) ? card.shieldCounters : 0)
        : (Number.isSafeInteger(card?.namedCounters?.[key]) ? card.namedCounters[key] : 0)
      return amount <= 0
    }
    if (effect.controlLinkedRequiresSourceTapped !== true && effect.controlLinkedPowerAtMostSource !== true) return false
    const source = seats.flatMap((seat) => seat.battlefieldCards ?? []).find((entry) => entry.id === effect.controlLinkedSourceCardId)
    if (!source) return true
    if (effect.controlLinkedRequiresSourceTapped === true && source.rotation !== 90
      && !(turnState.optionalUntapCardIds ?? []).includes(source.id)) return true
    return effect.controlLinkedPowerAtMostSource === true && Number(derive(card).power ?? 0) > Number(derive(source).power ?? 0)
  }
}
