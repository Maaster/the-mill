// MY4: mana paid as a creature is declared as an attacker or a blocker
// (508.1g-h, 509.1d):
// - "<this creature / enchanted creature> can't attack [or block] unless
//   [its controller / you] pay(s) {N} [for each ...]": the creature's own
//   costs (derived `attackPayments` / `blockPayments`, rules-characteristics);
// - "creatures can't attack you unless their controller pays {X} for each
//   ..." (AT1's player attack taxes), with a counted X (`genericCount`) and
//   the attackers they apply to (`attackers`, an object filter).
// Counted amounts are evaluated for the static's source and controller as the
// creature is declared.
import { matchesObject } from '../engine/filters.mjs'
import { evaluateSourceQuantity } from '../rules-characteristics.mjs'

function paymentAmount(seats, turnState, payment) {
  if (Number.isSafeInteger(payment.generic)) return payment.generic
  if (payment.genericCount) {
    return evaluateSourceQuantity(payment.genericCount, seats, turnState, payment.controllerSeatId, payment.sourceCardId)
  }
  return 0
}

// The total of a creature's own attack or block costs.
export function creatureCombatPayment(seats, turnState, characteristics, action) {
  const payments = (characteristics?.[action === 'attack' ? 'attackPayments' : 'blockPayments'] ?? [])
    .filter((payment) => !payment?.attackerFilter)
  return payments.reduce((total, payment) => total + paymentAmount(seats, turnState, payment), 0)
}

// The player attack taxes that apply to this attacker, with their amounts.
export function applicableAttackTaxes(seats, turnState, taxes, attacker) {
  return taxes.filter((tax) => !tax.attackers || matchesObject({ seats, turnState, bindings: {}, subject: null,
    stackObject: { controllerSeatId: tax.controllerSeatId, sourceCardId: tax.sourceCardId } }, attacker.card, attacker.seat, tax.attackers))
    .map((tax) => ({ ...tax, amount: paymentAmount(seats, turnState, tax) }))
}

// A11H: "can't attack unless you sacrifice a land" (508.1g): the creature's own sacrifice costs, paid with the permanents its
// controller chose (`choices`, card ids in cost order). An error message, or the card ids to sacrifice.
export function attackSacrificeChoices(seats, turnState, characteristics, attacker, choices) {
  const costs = (characteristics?.attackPayments ?? []).filter((payment) => payment.sacrifice)
  const chosen = []
  for (const [index, cost] of costs.entries()) {
    const cardId = Array.isArray(choices) ? choices[index] : undefined
    const candidates = (attacker.seat.battlefieldCards ?? []).filter((card) => !chosen.includes(card.id) && card.id !== attacker.card.id
      && matchesObject({ seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId: attacker.seat.id, sourceCardId: cost.sourceCardId } },
        card, attacker.seat, cost.sacrifice))
    if (!candidates.some((card) => card.id === cardId)) {
      // RV42: with the permanents that can pay this cost, for the client's choice.
      return { error: `Choose a permanent to sacrifice for ${attacker.card.name} to attack.`,
        options: candidates.map((card) => ({ id: card.id, name: card.name })), chosenCardIds: chosen }
    }
    chosen.push(cardId)
  }
  return { cardIds: chosen }
}
