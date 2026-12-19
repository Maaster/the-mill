// Shared serialized card/turn predicates and summoning-sickness helpers used across
// priority automation, AI candidate enumeration/mana solving, and judge tools.

export function hasCardKeyword(card, keyword, derived = null) {
  const target = String(keyword ?? '').toLowerCase()
  const keywords = derived?.keywords ?? card?.keywords
  return Array.isArray(keywords)
    && keywords.some((kw) => String(kw).toLowerCase() === target)
}

export function isCardCreature(card, derived = null) {
  return /\bCreature\b/i.test(derived?.typeLine ?? card?.type_line ?? '')
}

export function isCardLand(card, derived = null) {
  return /\bLand\b/i.test(derived?.typeLine ?? card?.type_line ?? '')
}

export function isCardArtifact(card, derived = null) {
  return /\bArtifact\b/i.test(derived?.typeLine ?? card?.type_line ?? '')
}

export function isCardEnchantment(card, derived = null) {
  return /\bEnchantment\b/i.test(derived?.typeLine ?? card?.type_line ?? '')
}

export function isCardPlaneswalker(card, derived = null) {
  return /\bPlaneswalker\b/i.test(derived?.typeLine ?? card?.type_line ?? '')
}

export function isCardUntapped(card) {
  return (card?.rotation ?? 0) === 0
}

export function isMainPhaseStep(step) {
  return step === 'precombatMain' || step === 'postcombatMain'
}

export function isStackEmpty(turnState) {
  return (turnState?.stack?.length ?? 0) === 0
}

export function isSorcerySpeedWindow(turnState, seatId, { requirePriority = true } = {}) {
  return turnState?.activeSeatId === seatId
    && (!requirePriority || turnState?.prioritySeatId === seatId)
    && isMainPhaseStep(turnState?.step)
    && isStackEmpty(turnState)
}

export function hasRemainingLandPlay(turnState, seat) {
  if (seat?.unlimitedLandPlays === true) return true
  const playsUsed = Number(turnState?.landPlaysThisTurn ?? (turnState?.landPlayUsedThisTurn ? 1 : 0))
  const landLimit = 1 + Number(turnState?.additionalLandPlaysThisTurn ?? 0) + Number(seat?.additionalLandPlays ?? 0)
  return playsUsed < landLimit
}

// Canonical summoning-sickness check (CR 302.6) for both serialized cards and
// live cards with optional derived characteristics.
export function hasSummoningSickness(card, turnState, derived = null) {
  if (!card || typeof card !== 'object') return false
  if (!isCardCreature(card, derived)) return false
  if (hasCardKeyword(card, 'Haste', derived)) return false
  if (turnState && typeof turnState === 'object') {
    const turnNumber = turnState.turnNumber
    if (turnNumber !== undefined) {
      if (card.enteredTurnNumber === turnNumber) return true
      if (card.enteredBattlefieldTurnNumber === turnNumber) return true
    }
    const continuityMatchesTurn = turnState.controlContinuityTurnNumber === undefined
      ? true
      : turnState.controlContinuityTurnNumber === turnNumber
    if (continuityMatchesTurn
      && Array.isArray(turnState.cardsEnteredOrChangedControlThisTurn)
      && turnState.cardsEnteredOrChangedControlThisTurn.includes(card.id)) {
      return true
    }
  }
  return card.summoningSick === true
}
