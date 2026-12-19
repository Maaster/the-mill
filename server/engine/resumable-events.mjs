// Reusable resumable wrappers for replacement-effect ordering (CR 616.1)
// inside engine ops that cannot simply tail-branch to dealDamage/gainLife/draw.

import { dealDamageForRules } from '../rules-state/rules-damage.mjs'
import { changeLifeTotalForRules } from '../rules-state.mjs'
import { draw } from './ops/cards.mjs'

export function pendingReplacementDecision(pending) {
  return pending.decision?.type === 'yesNo'
    ? pending.decision
    : {
      type: 'orderObjects',
      chooserSeatId: pending.chooserSeatId,
      prompt: 'Choose the order to apply these replacement effects.',
      options: pending.options,
    }
}

export function replacementOrderFromAnswer(state, answer) {
  if (!state) return undefined
  const prior = Array.isArray(state.decidedIds) ? state.decidedIds : []
  if (state.optionalEffectId) {
    const entry = answer?.value === 'yes' ? state.optionalEffectId : `__decline__:${state.optionalEffectId}`
    return [...prior, entry]
  }
  const chosen = Array.isArray(answer?.cardIds) ? answer.cardIds : []
  const declined = prior.filter((id) => typeof id === 'string' && id.startsWith('__decline__:'))
  return declined.length > 0 ? [...declined, ...chosen] : chosen
}

// Run a batch of damage items resumably, preserving dealt damage records across pauses.
// Each item: { targetCardId?, targetSeatId?, sourceCardId?, sourceControllerSeatId?,
//   targetControllerSeatId?, tapTargetIfColorlessIfDamaged?, cantBePrevented?,
//   cantBePreventedOrRedirectedIfCreature?, amount }.
export function runResumableDamageBatch(ctx, items, resume = {}, {
  outerState = {},
  stateKey = '__replDamage',
  stopOnError = false,
} = {}) {
  const saved = resume.state?.[stateKey]
  const batch = Array.isArray(saved?.items) ? saved.items : items
  let index = saved?.index ?? 0
  const dealt = Array.isArray(saved?.dealt) ? [...saved.dealt] : []
  let replacementOrder = saved ? replacementOrderFromAnswer(saved, resume.answer) : undefined

  while (index < batch.length) {
    const item = batch[index]
    const before = (ctx.events ?? []).length
    const spec = {
      ...(typeof item.targetCardId === 'string' ? { targetCardId: item.targetCardId } : {}),
      ...(Number.isSafeInteger(item.targetSeatId) ? { targetSeatId: item.targetSeatId } : {}),
      ...(typeof item.sourceCardId === 'string' ? { sourceCardId: item.sourceCardId } : {}),
      ...(Number.isSafeInteger(item.sourceControllerSeatId) ? { sourceControllerSeatId: item.sourceControllerSeatId } : {}),
      ...(Number.isSafeInteger(item.targetControllerSeatId) ? { targetControllerSeatId: item.targetControllerSeatId } : {}),
      ...(item.tapTargetIfColorlessIfDamaged === true ? { tapTargetIfColorlessIfDamaged: true } : {}),
      ...(item.cantBePrevented === true ? { cantBePrevented: true } : {}),
      ...(item.cantBePreventedOrRedirectedIfCreature === true ? { cantBePreventedOrRedirectedIfCreature: true } : {}),
    }
    const err = dealDamageForRules(ctx.seats, ctx.turnState, ctx.stackObject, spec, ctx.events, () => item.amount, {
      allowDecision: true,
      ...(replacementOrder !== undefined ? { replacementOrder } : {}),
    })
    if (err?.pendingReplacementOrder) {
      const pending = err.pendingReplacementOrder
      return {
        decision: pendingReplacementDecision(pending),
        state: {
          ...outerState,
          [stateKey]: {
            index,
            items: batch,
            dealt,
            ...(Array.isArray(replacementOrder) && replacementOrder.length > 0 ? { decidedIds: replacementOrder } : {}),
            ...(pending.optionalEffectId ? { optionalEffectId: pending.optionalEffectId } : {}),
          },
        },
      }
    }
    if (err && stopOnError) return { done: true, error: err, dealt }
    for (const event of (ctx.events ?? []).slice(before)) {
      if (event.type === 'damage-dealt' && Number.isSafeInteger(event.amount) && event.amount > 0) {
        dealt.push({
          ...(typeof event.targetCardId === 'string' ? { targetCardId: event.targetCardId } : {}),
          ...(Number.isSafeInteger(event.targetSeatId) ? { targetSeatId: event.targetSeatId } : {}),
          ...(Number.isSafeInteger(event.targetControllerSeatId) ? { targetControllerSeatId: event.targetControllerSeatId } : {}),
          ...(typeof event.sourceCardId === 'string' ? { sourceCardId: event.sourceCardId } : {}),
          amount: event.amount,
          ...(event.wasExcess === true ? { wasExcess: true } : {}),
          ...(Number.isSafeInteger(event.excessAmount) ? { excessAmount: event.excessAmount } : {}),
        })
      }
    }
    replacementOrder = undefined
    index += 1
  }
  return { done: true, dealt }
}

// Run a batch of life changes resumably.
// Each item: { seatId, delta, eventDetails?, options? }.
export function runResumableLifeBatch(ctx, items, resume = {}, {
  outerState = {},
  stateKey = '__replLife',
} = {}) {
  const saved = resume.state?.[stateKey]
  const batch = Array.isArray(saved?.items) ? saved.items : items
  let index = saved?.index ?? 0
  const results = Array.isArray(saved?.results) ? [...saved.results] : []
  let replacementOrder = saved ? replacementOrderFromAnswer(saved, resume.answer) : undefined

  while (index < batch.length) {
    const item = batch[index]
    const result = changeLifeTotalForRules(
      ctx.seats, ctx.turnState, item.seatId, item.delta, ctx.events,
      item.eventDetails ?? {},
      {
        ...(item.options ?? {}),
        allowDecision: true,
        ...(replacementOrder !== undefined ? { replacementOrder } : {}),
      },
    )
    if (result?.pendingReplacementOrder) {
      const pending = result.pendingReplacementOrder
      return {
        decision: pendingReplacementDecision(pending),
        state: {
          ...outerState,
          [stateKey]: {
            index,
            items: batch,
            results,
            ...(Array.isArray(replacementOrder) && replacementOrder.length > 0 ? { decidedIds: replacementOrder } : {}),
            ...(pending.optionalEffectId ? { optionalEffectId: pending.optionalEffectId } : {}),
          },
        },
      }
    }
    results.push({ seatId: item.seatId, delta: Number.isSafeInteger(result) ? result : 0 })
    replacementOrder = undefined
    index += 1
  }
  return { done: true, results }
}

// Run a batch of draws resumably via the canonical `draw` op (handles Dredge,
// Ring of Ma'ruf, Aladdin's Lamp, draw programs, and 616.1 ordering).
// Each item: { seatId, amount }.
export function runResumableDrawBatch(ctx, items, resume = {}, {
  outerState = {},
  stateKey = '__replDraw',
} = {}) {
  const saved = resume.state?.[stateKey]
  const batch = Array.isArray(saved?.items) ? saved.items : items
  let index = saved?.index ?? 0
  let drawnCount = saved?.drawnCount ?? 0
  const drawnCardIds = Array.isArray(saved?.drawnCardIds) ? [...saved.drawnCardIds] : []
  let innerResume = saved?.inner ? { state: saved.inner, answer: resume.answer } : {}

  while (index < batch.length) {
    const item = batch[index]
    if (!(item.amount > 0)) {
      index += 1
      continue
    }
    const before = (ctx.events ?? []).length
    const outcome = draw.execute(ctx, { op: 'draw', players: { seat: item.seatId }, amount: item.amount }, innerResume)
    for (const event of (ctx.events ?? []).slice(before)) {
      if (event.type === 'card-drawn' && typeof event.cardId === 'string') {
        drawnCount += 1
        drawnCardIds.push(event.cardId)
      }
    }
    if (outcome && typeof outcome === 'object' && outcome.decision) {
      return {
        decision: outcome.decision,
        state: {
          ...outerState,
          [stateKey]: {
            index,
            items: batch,
            drawnCount,
            drawnCardIds,
            inner: outcome.state,
          },
        },
      }
    }
    if (typeof outcome === 'string') return { done: true, error: outcome, drawnCount, drawnCardIds }
    innerResume = {}
    index += 1
  }
  return { done: true, drawnCount, drawnCardIds }
}
