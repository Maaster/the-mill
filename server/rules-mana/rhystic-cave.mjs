import { MANA_COLORS, getManaPayment, spendManaPayment } from './mana-payment.mjs'

export function getUnrestrictedManaPayment(seat, manaCost) {
  return getManaPayment({ ...seat, restrictedManaCounters: {} }, manaCost)
}

export function buildRhysticCavePendingChoice(seats, paymentState) {
  const payer = seats.find((item) => item.id === paymentState.payerSeatId && !item.isEliminated)
  const canPay = Boolean(payer && getUnrestrictedManaPayment(payer, { generic: paymentState.amount }))
  return {
    kind: 'effect-decision',
    chooserSeatId: paymentState.payerSeatId,
    procedureId: 'rhystic-cave-payment',
    sourceCardId: paymentState.sourceCardId,
    sourceCardName: paymentState.sourceCardName,
    instructionIndex: -1,
    rhysticCavePayment: paymentState,
    decision: {
      type: 'payCost',
      chooserSeatId: paymentState.payerSeatId,
      prompt: `Pay {${paymentState.amount}} from your mana pool to prevent ${paymentState.sourceCardName} from producing mana?`,
      mana: { generic: paymentState.amount },
      canPay,
      payLabel: `Pay {${paymentState.amount}}`,
      declineLabel: 'Decline',
    },
  }
}

export function beginRhysticCavePaymentIfNeeded(seats, turnState, actorSeatId, card, manaOption, manaColors, events) {
  if (manaOption.rhysticPayment === undefined) return null
  const activeIndex = seats.findIndex((item) => item.id === turnState.activeSeatId)
  const startIndex = activeIndex >= 0 ? activeIndex : seats.findIndex((item) => item.id === actorSeatId)
  const payerOrder = [
    ...seats.slice(startIndex),
    ...seats.slice(0, startIndex),
  ].filter((item) => !item.isEliminated)
  if (payerOrder.length === 0) return null
  const [payer, ...remainingPayers] = payerOrder
  turnState.pendingKeywordChoice = buildRhysticCavePendingChoice(seats, {
    sourceCardId: card.id,
    sourceCardName: card.name,
    activatingSeatId: actorSeatId,
    payerSeatId: payer.id,
    color: manaColors[0],
    amount: manaOption.rhysticPayment,
    remainingPayerSeatIds: remainingPayers.map((item) => item.id),
  })
  turnState.prioritySeatId = payer.id
  turnState.passedPrioritySeatIds = []
  return {
    ok: true,
    cardName: card.name,
    pendingPayment: true,
    pendingKeywordChoice: true,
    ...(events.length > 0 ? { events } : {}),
  }
}

export function resolveRhysticCavePayment(seats, turnState, actorSeatId, pay) {
  const pending = turnState.pendingKeywordChoice?.rhysticCavePayment
  if (!pending) return { ok: false, error: 'There is no Rhystic Cave payment choice to resolve.' }
  if (pending.payerSeatId !== actorSeatId) {
    return { ok: false, error: 'Only the current Rhystic Cave payer can resolve this choice.' }
  }
  if (typeof pay !== 'boolean') {
    return { ok: false, error: 'Choose whether to pay {1} for Rhystic Cave.' }
  }
  const payer = seats.find((item) => item.id === actorSeatId && !item.isEliminated)
  if (!payer) return { ok: false, error: 'The Rhystic Cave payer is no longer in the game.' }
  const clearPending = () => {
    if (turnState.pendingKeywordChoice?.rhysticCavePayment) turnState.pendingKeywordChoice = null
  }
  if (pay) {
    const payment = getUnrestrictedManaPayment(payer, { generic: pending.amount })
    if (!payment) return { ok: false, error: 'You do not have enough mana to pay {1}.' }
    payer.manaCounters ??= Object.fromEntries(MANA_COLORS.map((color) => [color, 0]))
    spendManaPayment(payer, payment)
    clearPending()
    turnState.prioritySeatId = pending.activatingSeatId
    turnState.passedPrioritySeatIds = []
    return {
      ok: true,
      paid: true,
      manaProduced: false,
      rhysticCaveResolved: true,
      sourceCardName: pending.sourceCardName,
      turnState,
    }
  }
  const remainingPayers = pending.remainingPayerSeatIds
    .filter((seatId) => seats.some((item) => item.id === seatId && !item.isEliminated))
  if (remainingPayers.length > 0) {
    const nextPending = {
      ...pending,
      payerSeatId: remainingPayers[0],
      remainingPayerSeatIds: remainingPayers.slice(1),
    }
    turnState.pendingKeywordChoice = buildRhysticCavePendingChoice(seats, nextPending)
    turnState.prioritySeatId = nextPending.payerSeatId
    turnState.passedPrioritySeatIds = []
    return { ok: true, paid: false, pendingPayment: true, waitingForChoice: true, turnState }
  }
  const producer = seats.find((item) => item.id === pending.activatingSeatId && !item.isEliminated)
  if (!producer) {
    clearPending()
    return { ok: false, error: 'The Rhystic Cave controller is no longer in the game.' }
  }
  producer.manaCounters ??= Object.fromEntries(MANA_COLORS.map((color) => [color, 0]))
  if (!Number.isSafeInteger(producer.manaCounters[pending.color])
    || producer.manaCounters[pending.color] >= Number.MAX_SAFE_INTEGER) {
    return { ok: false, error: 'That mana pool cannot accept another mana.' }
  }
  producer.manaCounters[pending.color] += 1
  clearPending()
  turnState.prioritySeatId = pending.activatingSeatId
  turnState.passedPrioritySeatIds = []
  return {
    ok: true,
    paid: false,
    manaProduced: true,
    rhysticCaveResolved: true,
    cardName: pending.sourceCardName,
    sourceCardName: pending.sourceCardName,
    manaColor: pending.color,
    turnState,
  }
}
