// B15: how a draw replacement's program runs (engine/draw-replacements.mjs).
// In the draw step of an engine program the program runs nested in that step
// (its choices are the step's decisions); a draw outside the engine (the turn's
// draw, a draw that can't stop) goes on as a procedure that runs the same draw
// step. Loaded by engine/index.mjs.

import { createContinuation, runContinuation, validateProgram } from './interpreter.mjs'
import { drawProgramRuns } from './draw-replacements.mjs'
import { startProcedure } from './index.mjs'
import { findBattlefieldCard } from '../rules-characteristics.mjs'

function replacementObject(pending) {
  return {
    id: `draw-replacement:${String(pending.effectId ?? '')}`.slice(0, 64),
    kind: 'procedure',
    controllerSeatId: pending.controllerSeatId,
    sourceCardId: pending.replacementSourceCardId ?? null,
    label: pending.label,
    cardSnapshot: { name: pending.sourceName ?? pending.label },
    instructions: [],
  }
}

function step(ctx, pending, sub, object = replacementObject(pending)) {
  // A11I: the source's colors and types (a target chosen in the program: protection, "can't be the target of red spells or abilities").
  if (object.cardSnapshot && object.cardSnapshot.colors === undefined && object.sourceCardId) {
    const source = findBattlefieldCard(ctx.seats, object.sourceCardId)?.card
    // RV42: a source that left the battlefield is what it last was there (608.2h).
    const lastKnown = source ? undefined : (ctx.turnState.lastKnownInformation ?? []).findLast((entry) => entry.cardId === object.sourceCardId)
    const card = source ?? lastKnown?.card
    if (card) Object.assign(object.cardSnapshot, { colors: structuredClone(lastKnown?.characteristics?.colors ?? card.colors ?? []), type_line: card.type_line })
  }
  const result = runContinuation({ ...ctx, stackObject: object, resumable: true }, sub)
  if (result.status === 'waiting') return { decision: result.decision, state: { pending, sub, object } }
  if (result.status === 'error') return { error: result.error }
  return { done: true, pending }
}

drawProgramRuns.begin = (ctx, pending) => {
  const error = validateProgram(pending.program)
  if (error) return { error: `The draw replacement could not run (${error}).` }
  const sub = createContinuation(pending.program, { validated: true })
  // RV42: the objects bound as the replacement was made; one that left the battlefield since is gone (400.7).
  for (const [name, entries] of Object.entries(pending.bindings ?? {})) {
    sub.bindings[name] = entries.filter((entry) => {
      if (!Number.isSafeInteger(entry.exits)) return true
      const live = findBattlefieldCard(ctx.seats, entry.cardId)
      return Boolean(live) && (live.card.battlefieldExits ?? 0) === entry.exits
    })
  }
  sub.bindings.drawingPlayer = [{ seatId: pending.seatId }]
  sub.bindings.replacedDrawEffectIds = [...(pending.excludeEffectIds ?? []), pending.effectId]
    .filter((id) => typeof id === 'string').slice(0, 16)
  return step(ctx, pending, sub)
}

drawProgramRuns.resume = (ctx, state, answer) => {
  const sub = state.sub
  sub.answer = answer ?? null
  sub.pending = null
  return step(ctx, state.pending, sub, state.object)
}

// A draw that can't stop (or the turn's draw): the replacement and the rest of
// the draw go on as a procedure.
export function startDrawProgramReplacement(seats, turnState, pending, label, events = []) {
  return startProcedure(seats, turnState, { kind: 'drawReplacement', controllerSeatId: pending.controllerSeatId,
    ...(typeof pending.replacementSourceCardId === 'string' ? { sourceCardId: pending.replacementSourceCardId } : {}),
    label: label ?? pending.label,
    program: [{ op: 'draw', players: { seat: pending.seatId }, amount: 0, drawProgram: pending }] }, events)
}

drawProgramRuns.run = (seats, turnState, pending, events) =>
  startDrawProgramReplacement(seats, turnState, pending, pending.label, events)
