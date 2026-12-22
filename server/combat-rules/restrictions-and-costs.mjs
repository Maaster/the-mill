import { matchesObject } from '../engine/filters.mjs'
import { evaluateCondition } from '../engine/quantities.mjs'
import { evaluateSourceQuantity } from '../rules-characteristics.mjs'

// --- Attack & block requirements and alone restrictions (CR 506.5, 509.1c) ---

export const MUST_BE_BLOCKED_IF_ABLE = 'Must be blocked if able'
export const MUST_BE_BLOCKED_BY_TWO = 'Must be blocked by two or more creatures if able'
export const ALL_ABLE_MUST_BLOCK = 'All creatures able to block it do so'
export const BLOCKS_EACH_COMBAT_IF_ABLE = 'Blocks each combat if able'
export const CANT_ATTACK_ALONE = "Can't attack alone"
export const CANT_BLOCK_ALONE = "Can't block alone"
export const CAN_ONLY_ATTACK_ALONE = 'Can only attack alone'

export function aloneRestrictionError(kind, declaredIds, hasKeyword) {
  const ids = [...new Set(declaredIds)]
  if (kind === 'attack') {
    if (ids.length === 1 && hasKeyword(ids[0], CANT_ATTACK_ALONE)) return { cardId: ids[0], error: "can't attack alone." }
    const only = ids.length > 1 && ids.find((id) => hasKeyword(id, CAN_ONLY_ATTACK_ALONE))
    if (only) return { cardId: only, error: 'can only attack alone.' }
    return null
  }
  if (ids.length === 1 && hasKeyword(ids[0], CANT_BLOCK_ALONE)) return { cardId: ids[0], error: "can't block alone." }
  return null
}

export function allAbleMustBlockError(seats, attacks, blocks, { findCard, lure, canBlock, maximumBlocks, alsoSatisfies }) {
  for (const seat of seats.filter((candidate) => !candidate.isEliminated)) {
    const lureAttackIds = attacks
      .filter((attack) => attack.defenderSeatId === seat.id)
      .map((attack) => attack.cardId)
      .filter((cardId) => {
        const attacker = findCard(cardId)
        return attacker && lure(attacker.card)
      })
    if (!lureAttackIds.length) continue
    for (const blocker of seat.battlefieldCards ?? []) {
      const able = lureAttackIds.filter((attackerId) => canBlock(seat.id, blocker.id, attackerId))
      if (!able.length) continue
      const own = blocks.filter((entry) => entry.cardId === blocker.id)
      const satisfied = own.filter((entry) => able.includes(entry.attackerId)
        || alsoSatisfies(blocker, entry.attackerId)).length
      if (satisfied < Math.min(maximumBlocks(blocker), able.length)) {
        const attacker = findCard(able.find((attackerId) => !own.some((entry) => entry.attackerId === attackerId)))
        return { blocker, attacker, seatId: seat.id }
      }
    }
  }
  return null
}

// --- Defender / blocker conditions (CR 506.2, 508.1b-c, 509.1b) ---

export function moreThanOpponent(seats, turnState, entries, opponentSeatId) {
  const count = (seatId, filter) => {
    const seat = seats.find((entry) => entry.id === seatId)
    const ctx = { seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId: seatId } }
    return (seat?.battlefieldCards ?? []).filter((permanent) => matchesObject(ctx, permanent, seat, filter)).length
  }
  return (entries ?? []).every((entry) => count(entry.controllerSeatId, entry.filter) > count(opponentSeatId, entry.filter))
}

export function defenderAllowsAttack(seats, turnState, characteristics, defenderSeatId, defenderCard = null) {
  const defender = seats.find((seat) => seat.id === defenderSeatId && !seat.isEliminated)
  const filters = characteristics?.attackRequiresDefenderControls ?? []
  if (filters.length) {
    if (!defender) return false
    const ctx = { seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId: defenderSeatId } }
    if (!filters.every((filter) => (defender.battlefieldCards ?? []).some((permanent) => matchesObject(ctx, permanent, defender, filter)))) {
      return false
    }
  }
  const defenderConditions = characteristics?.attackRequiresDefenderConditions ?? []
  if (defenderConditions.length) {
    if (!defender) return false
    const ctx = { seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId: defenderSeatId } }
    if (!defenderConditions.every((condition) => evaluateCondition(ctx, condition) === true)) return false
  }
  const forbidding = characteristics?.attackForbiddenIfDefenderControls ?? []
  if (forbidding.length && defender) {
    const ctx = { seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId: defenderSeatId } }
    if (forbidding.some((filter) => (defender.battlefieldCards ?? []).some((permanent) => matchesObject(ctx, permanent, defender, filter)))) return false
  }
  if (!moreThanOpponent(seats, turnState, characteristics?.attackRequiresMoreThanDefender, defenderSeatId)) return false
  const planeswalker = defenderCard && /\bPlaneswalker\b/i.test(String(defenderCard.type_line ?? ''))
    && (defender?.battlefieldCards ?? []).some((permanent) => permanent.id === defenderCard.id)
  return !(characteristics?.attackProhibitedAgainst ?? []).some((entry) => entry.seatId === defenderSeatId
    && (!defenderCard || entry.planeswalkers && planeswalker))
}

export function someDefenderAllowsAttack(seats, turnState, characteristics, seatId) {
  return seats.some((seat) => seat.id !== seatId && !seat.isEliminated
    && (defenderAllowsAttack(seats, turnState, characteristics, seat.id)
      || (seat.battlefieldCards ?? []).some((permanent) => /\bPlaneswalker\b/i.test(String(permanent.type_line ?? ''))
        && defenderAllowsAttack(seats, turnState, characteristics, seat.id, permanent))))
}

export function defenderPreventsBlocking(seats, turnState, attackerCharacteristics, defendingSeat) {
  const conditions = attackerCharacteristics?.unblockableIfDefenderConditions ?? []
  if (!conditions.length || !defendingSeat) return false
  const ctx = { seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId: defendingSeat.id } }
  return conditions.some((condition) => evaluateCondition(ctx, condition) === true)
}

export function blockerConditionAllowsBlock(seats, turnState, blockerCharacteristics, blockerSeatId) {
  const conditions = blockerCharacteristics?.cantBlockUnlessConditions ?? []
  if (!conditions.length || !Number.isSafeInteger(blockerSeatId)) return true
  const ctx = { seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId: blockerSeatId } }
  return conditions.every((condition) => evaluateCondition(ctx, condition) === true)
}

// --- Combat mana & sacrifice payments (CR 508.1g-h, 509.1d) ---

function paymentAmount(seats, turnState, payment) {
  if (Number.isSafeInteger(payment.generic)) return payment.generic
  if (payment.genericCount) {
    return evaluateSourceQuantity(payment.genericCount, seats, turnState, payment.controllerSeatId, payment.sourceCardId)
  }
  return 0
}

export function creatureCombatPayment(seats, turnState, characteristics, action) {
  const payments = (characteristics?.[action === 'attack' ? 'attackPayments' : 'blockPayments'] ?? [])
    .filter((payment) => !payment?.attackerFilter)
  return payments.reduce((total, payment) => total + paymentAmount(seats, turnState, payment), 0)
}

export function applicableAttackTaxes(seats, turnState, taxes, attacker) {
  return taxes.filter((tax) => !tax.attackers || matchesObject({ seats, turnState, bindings: {}, subject: null,
    stackObject: { controllerSeatId: tax.controllerSeatId, sourceCardId: tax.sourceCardId } }, attacker.card, attacker.seat, tax.attackers))
    .map((tax) => ({ ...tax, amount: paymentAmount(seats, turnState, tax) }))
}

export function attackSacrificeChoices(seats, turnState, characteristics, attacker, choices) {
  const costs = (characteristics?.attackPayments ?? []).filter((payment) => payment.sacrifice)
  const chosen = []
  for (const [index, cost] of costs.entries()) {
    const cardId = Array.isArray(choices) ? choices[index] : undefined
    const candidates = (attacker.seat.battlefieldCards ?? []).filter((card) => !chosen.includes(card.id) && card.id !== attacker.card.id
      && matchesObject({ seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId: attacker.seat.id, sourceCardId: cost.sourceCardId } },
        card, attacker.seat, cost.sacrifice))
    if (!candidates.some((card) => card.id === cardId)) {
      return {
        error: `Choose a permanent to sacrifice for ${attacker.card.name} to attack.`,
        options: candidates.map((card) => ({ id: card.id, name: card.name })),
        chosenCardIds: chosen,
      }
    }
    chosen.push(cardId)
  }
  return { cardIds: chosen }
}
