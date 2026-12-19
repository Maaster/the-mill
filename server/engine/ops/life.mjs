// Life gain and life loss.

import { changeLifeTotalForRules, markSeatLostLifeThisTurn } from '../../rules-state.mjs'
import { canPayLifeWithReplacement, payLifeWithReplacement } from '../domains/combat-runtime.mjs'
import { QUANTITY, evaluateQuantity } from '../quantities.mjs'
import { BINDING_NAME, PLAYER_SET, resolvePlayers } from '../refs.mjs'
import { boolean, integer, json, literal, optional } from '../schema.mjs'
import { pendingReplacementDecision } from '../resumable-events.mjs'
import { defineOp } from './define.mjs'

const LIFE_FIELDS = {
  players: PLAYER_SET,
  // Evaluated once per player; `subject` refers to that player.
  amount: QUANTITY,
  // Amounts above this limit fail the operation.
  limit: optional(integer({ min: 0, max: 1000000 })),
  // Legacy compatibility: treat every failure as doing nothing.
  failSilently: optional(boolean()),
  // A replacement-order choice (`pendingReplacementOrder`) a life-gain event
  // outside the engine stopped at; the step asks it, then applies the life gain.
  replacementOrder: optional(json({ maxLength: 20000 })),
}

function changeLife(ctx, step, sign, defaultError, resume = {}) {
  const failure = step.failSilently === true ? undefined : step.error ?? defaultError
  if (step.replacementOrder && !resume.state) {
    const pending = step.replacementOrder
    const seatId = pending.event?.targetSeatId ?? pending.event?.seatId
    return {
      decision: pendingReplacementDecision(pending),
      state: { seatIds: Number.isSafeInteger(seatId) ? [seatId] : [], index: 0 },
    }
  }
  const seats = resume.state?.seatIds
    ? resume.state.seatIds.map((seatId) => ctx.seats.find((candidate) => candidate.id === seatId)).filter(Boolean)
    : resolvePlayers(ctx, step.players)
  let index = resume.state?.index ?? 0
  // TX2: the life each player lost, as { seatId, amount } entries ("you gain
  // life equal to the life lost this way", read with `boundAmount`).
  if (step.bind !== undefined && !resume.state) ctx.bindings[step.bind] = []
  while (index < seats.length) {
    const seat = seats[index]
    // RV46 (107.1b): a computed amount below 0 is 0.
    const amount = Math.max(0, evaluateQuantity({ ...ctx, subject: seat }, step.amount))
    if (!Number.isSafeInteger(amount)
      || (step.limit !== undefined && amount > step.limit)) {
      if (failure) return failure
      index += 1
      continue
    }
    // Gaining or losing 0 life is not an event.
    if (amount === 0) {
      index += 1
      continue
    }
    if (sign < 0 && step.isPayment === true) {
      if (!canPayLifeWithReplacement(ctx.seats, ctx.turnState, seat, amount)) {
        if (failure) return failure
        index += 1
        continue
      }
      const outcome = payLifeWithReplacement(ctx.seats, ctx.turnState, seat, amount, ctx.events, markSeatLostLifeThisTurn)
      if (step.bind !== undefined && outcome.paid > 0) {
        ctx.bindings[step.bind] = [...[ctx.bindings[step.bind] ?? []].flat(), { seatId: seat.id, amount: outcome.paid }]
      }
      index += 1
      continue
    }
    const result = changeLifeTotalForRules(ctx.seats, ctx.turnState, seat.id, sign * amount, ctx.events, {},
      {
        allowDecision: true,
        replacementOrder: resume.state?.index === index ? resume.answer?.cardIds : undefined,
        p65fLifeSource: {
          controllerSeatId: ctx.stackObject?.controllerSeatId,
          stackKind: ctx.stackObject?.kind,
          cardSnapshot: ctx.stackObject?.cardSnapshot,
        },
      })
    if (result?.pendingReplacementOrder) {
      const pending = result.pendingReplacementOrder
      return { decision: { type: 'orderObjects', chooserSeatId: pending.chooserSeatId,
        prompt: 'Choose the order to apply these replacement effects.', options: pending.options },
      state: { seatIds: seats.map((candidate) => candidate.id), index } }
    }
    if (result === null && failure) return failure
    if (step.bind !== undefined && Number.isSafeInteger(result) && result !== 0) {
      ctx.bindings[step.bind] = [...[ctx.bindings[step.bind] ?? []].flat(), { seatId: seat.id, amount: Math.abs(result) }]
    }
    index += 1
  }
  return undefined
}

export const gainLife = defineOp({
  op: 'gainLife',
  decides: true,
  fields: LIFE_FIELDS,
  execute: (ctx, step, resume) => changeLife(ctx, step, 1,
    'The life gain amount exceeds the supported limit.', resume),
  describe: () => 'gain life',
})

export const loseLife = defineOp({
  op: 'loseLife',
  decides: true,
  fields: { ...LIFE_FIELDS, bind: optional(BINDING_NAME), isPayment: optional(literal(true)) },
  execute: (ctx, step, resume) => changeLife(ctx, step, -1, 'The player cannot lose that much life.', resume),
  describe: () => 'lose life',
})
