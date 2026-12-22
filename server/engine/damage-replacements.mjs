import { hasLostAllAbilities } from '../rules-characteristics.mjs'
import { getCardRuleDefinition, getPlayerStatics } from '../card-rules.mjs'
// B10: extended damage replacement, prevention, redirection, and modification
// helpers wired via small localized hooks into server/rules-state.mjs.

import { matchesObject } from './filters.mjs'
import { randomInt } from './random.mjs'

// Additional damage-only match checks for B10 replacement effects.
// deps: { findBattlefieldCard, deriveCardCharacteristics, damageSourceObject }
export function matchesExtendedDamageCondition(effect, event, seats, turnState, deps) {
  if (event.type !== 'damage') return true
  const { findBattlefieldCard, deriveCardCharacteristics, damageSourceObject } = deps

  // Shared recipient list for "this creature and/or you" with a single `once` shield (Glarecaster).
  if (Array.isArray(effect.damageRecipientAnyOf) && effect.damageRecipientAnyOf.length > 0) {
    const matched = effect.damageRecipientAnyOf.some((entry) =>
      (typeof entry.targetCardId === 'string' && entry.targetCardId === event.targetCardId)
      || (Number.isSafeInteger(entry.targetSeatId) && entry.targetSeatId === event.targetSeatId
        && typeof event.targetCardId !== 'string'))
    if (!matched) return false
  }

  // Dynamic "that player or a permanent that player controls" until your next turn (Lightning, Army of One).
  if (Number.isSafeInteger(effect.recipientSeatId)) {
    const isPlayer = typeof event.targetCardId !== 'string' && event.targetSeatId === effect.recipientSeatId
    const isPermanent = effect.recipientIncludePermanents === true
      && typeof event.targetCardId === 'string'
      && findBattlefieldCard(seats, event.targetCardId)?.seat.id === effect.recipientSeatId
    if (!isPlayer && !isPermanent) return false
  }

  // "doesn't affect combat damage that would be dealt by red creatures" (Undergrowth).
  if (effect.excludeDamageSourceFilter) {
    const source = damageSourceObject(seats, turnState, event)
    if (source) {
      const ctx = {
        seats, turnState, bindings: {}, subject: null,
        stackObject: { controllerSeatId: effect.controllerSeatId, sourceCardId: effect.sourceCardId },
      }
      if (matchesObject(ctx, source.card, source.seat, effect.excludeDamageSourceFilter)) return false
    }
  }

  // "if they share a color" between source and recipient permanent (Well-Laid Plans).
  if (effect.condition?.sourceSharesColorWithRecipient === true) {
    const source = damageSourceObject(seats, turnState, event)
    const recipient = typeof event.targetCardId === 'string'
      ? findBattlefieldCard(seats, event.targetCardId) : null
    if (!source || !recipient) return false
    if (effect.condition?.sourceOtherThanRecipient === true && source.card.id === recipient.card.id) return false
    const sourceChars = deriveCardCharacteristics(source.card, turnState.continuousEffects ?? [], seats, turnState)
    const recipientChars = deriveCardCharacteristics(recipient.card, turnState.continuousEffects ?? [], seats, turnState)
    const sourceColors = sourceChars?.colors ?? source.card.colors ?? []
    const recipientColors = recipientChars?.colors ?? recipient.card.colors ?? []
    if (!sourceColors.some((color) => recipientColors.includes(color))) return false
  }

  // P6.4A (Rankle and Torbran): damage to a player or battle only.
  if (effect.damageTargetPlayerOrBattle === true) {
    const isPlayer = typeof event.targetCardId !== 'string' && Number.isSafeInteger(event.targetSeatId)
    let isBattle = false
    if (!isPlayer && typeof event.targetCardId === 'string') {
      const target = findBattlefieldCard(seats, event.targetCardId)
      if (target) {
        const chars = deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState)
        isBattle = /\bBattle\b/i.test(String(chars?.typeLine ?? target.card.type_line ?? ''))
      }
    }
    if (!isPlayer && !isBattle) return false
  }

  return true
}

// Extended damage redirection targets (Treacherous Link: enchanted creature -> its controller).
export function resolveExtendedDamageRedirect(seats, operation, event, deps) {
  if (operation.type === 'redirectToTargetController') {
    if (typeof event.targetCardId !== 'string') return null
    const target = deps.findBattlefieldCard(seats, event.targetCardId)
    if (!target || target.seat.isEliminated) return null
    return { targetSeatId: target.seat.id }
  }
  return null
}

// Extended damage operations handled cleanly outside rules-state.mjs's core switch.
// Returns true if the operation was handled, false otherwise.
export function applyExtendedDamageOperation(seats, turnState, effect, transformed, unpreventable, sideEffectEvents, deps) {
  const operation = effect.operation
  if (!operation || transformed.type !== 'damage') return false
  const { findBattlefieldCard, getCounterAmount, adjustPermanentCounterForRules } = deps

  if (operation.type === 'preventEachOneRemoveCounter') {
    // Rock Hydra: "For each 1 damage that would be dealt to this creature, if it
    // has a +1/+1 counter on it, remove a +1/+1 counter from it and prevent that 1 damage."
    if (typeof transformed.targetCardId !== 'string') return true
    const amount = Math.max(0, transformed.amount ?? 0)
    if (amount <= 0) return true
    const target = findBattlefieldCard(seats, transformed.targetCardId)
    if (!target) return true
    const counterType = operation.counterType ?? '+1/+1'
    const available = getCounterAmount(target.card, counterType)
    const toRemove = Math.min(amount, available)
    if (toRemove <= 0) return true
    adjustPermanentCounterForRules(target.seat, target.card, counterType, -toRemove, sideEffectEvents)
    if (!unpreventable) transformed.amount = Math.max(0, amount - toRemove)
    return true
  }

  if (operation.type === 'healPriorDamageInstead') {
    // Wolverine, Fierce Fighter: "If damage would be dealt to Wolverine, instead
    // that damage is dealt, but all other damage already dealt to him is healed."
    if (typeof transformed.targetCardId !== 'string' || (transformed.amount ?? 0) <= 0) return true
    const target = findBattlefieldCard(seats, transformed.targetCardId)
    if (target) target.card.damageMarked = 0
    return true
  }

  if (operation.type === 'preventBySourceCounters') {
    if ((transformed.amount ?? 0) <= 0 || transformed.cannotBePrevented === true) return true
    const source = findBattlefieldCard(seats, effect.sourceCardId)
    if (!source) return true
    const prevent = getCounterAmount(source.card, operation.counterType ?? 'age')
    if (prevent > 0) {
      const reduced = Math.min(transformed.amount, prevent)
      transformed.amount = Math.max(0, transformed.amount - reduced)
      transformed.preventedAmount = (transformed.preventedAmount ?? 0) + reduced
      if (transformed.amount === 0) transformed.prevented = true
    }
    return true
  }

  if (operation.type === 'modifyAmountBySourceCounters') {
    // Fated Firepower: "deals that much damage plus an amount of damage equal to
    // the number of <counterType> counters on this permanent instead."
    if ((transformed.amount ?? 0) <= 0) return true
    const source = findBattlefieldCard(seats, effect.sourceCardId)
    if (!source) return true
    const bonus = getCounterAmount(source.card, operation.counterType ?? 'fire')
    if (bonus > 0) transformed.amount = Math.max(0, transformed.amount + bonus)
    return true
  }

  if (operation.type === 'modifyAmountBySourcePower') {
    // P6.4D (Hawkeye, Young Avenger): "instead it deals that much damage plus X, where X is this creature's power."
    if ((transformed.amount ?? 0) <= 0) return true
    const source = findBattlefieldCard(seats, effect.sourceCardId)
    if (!source) return true
    const chars = deps.deriveCardCharacteristics?.(source.card, turnState.continuousEffects ?? [], seats, turnState)
    const power = Number(chars?.power ?? source.card.power ?? 0)
    if (Number.isFinite(power) && power > 0) transformed.amount = Math.max(0, transformed.amount + power)
    return true
  }

  if (operation.type === 'modifyAmountByD6Roll') {
    // #408 (Goblin Bowling Team): "deals that much damage plus the result of a six-sided die roll instead."
    if ((transformed.amount ?? 0) <= 0) return true
    const source = findBattlefieldCard(seats, effect.sourceCardId)
    const controllerSeatId = source?.seat?.id ?? effect.controllerSeatId
    const statics = Number.isSafeInteger(controllerSeatId) ? getPlayerStatics(seats, turnState, controllerSeatId) : {}
    const extra = Math.min(20, statics?.rollsExtraDice ?? 0)
    const rolled = Array.from({ length: 1 + extra }, () => randomInt(6) + 1)
    for (let i = 0; i < extra; i += 1) rolled.splice(rolled.indexOf(Math.min(...rolled)), 1)
    const dieBonus = Number.isSafeInteger(statics?.dieRollBonus) ? statics.dieRollBonus : 0
    const roll = Math.max(1, rolled[0] + dieBonus)
    transformed.amount = Math.max(0, transformed.amount + roll)
    return true
  }

  return false
}

// --- Merged from life-loss-rules.mjs ---
// A16 (round 47): life pieces kept apart from engine/a16-additive.mjs (this module reads quantities and card rules, which the ops modules
// importing a16-additive.mjs load before them).
// ---- "As long as you're the monarch, damage doesn't cause you to lose life." (120.3, 119.3): a static's
// `playerAndPermanentRule: { damageCausesNoLifeLoss: 'whileMonarch' }` of a permanent you control (while its controller is the monarch, 725). The damage is
// still dealt (lifelink, "was dealt damage" and combat damage triggers still see it); only the life loss doesn't happen. Read by the
// damage paths of rules-state (effects), combat-rules (combat damage) and rules-mana (a land's damage).
export function damageCausesNoLifeLoss(seats, turnState, seatId) {
  const seat = (seats ?? []).find((item) => item.id === seatId && !item.isEliminated)
  return (seat?.battlefieldCards ?? []).some((permanent) => {
    const entry = (getCardRuleDefinition(permanent)?.playerAndPermanentRules ?? []).find((rule) => rule?.damageCausesNoLifeLoss)?.damageCausesNoLifeLoss
    if (!entry || hasLostAllAbilities(permanent, seats, turnState)) return false
    return entry === 'whileMonarch' && turnState?.monarchSeatId === seat.id
  })
}
