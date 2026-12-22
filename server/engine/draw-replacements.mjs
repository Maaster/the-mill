import { getBattlefieldReplacementEffects } from '../card-rules.mjs'

// B15: draw replacements (CR 121.2, 614.11) and the per-turn draw facts they
// read. A leaf module: the shared draw (rules-state.mjs, drawOneCard) calls
// these helpers; the engine registers how a replacement's program runs
// (draw-replacement-runs.mjs), as it does for damage replacements.
//
// - `insteadProgram` ("if <a player> would draw a card, <program> instead"):
//   the draw is replaced, and the replacement's program runs as the draw would
//   have happened. The rest of the draw waits for it (a choice in the program
//   stops the draw; it goes on once the program is done). The program binds the
//   player who would have drawn as `drawingPlayer`; draws the program makes
//   with `replacementDraw: true` are the replaced event, so this replacement
//   doesn't apply to them again (614.5).
// - `cantDrawMoreThanOne` ("each player can't draw more than one card each
//   turn"): a draw by a player who already drew a card this turn doesn't
//   happen, and nothing replaces it (it can't happen).
// - `condition.exceptFirstDrawStepDraw`: every draw except the first one a
//   player would draw in their own draw step.

// The engine's program runners: { run(seats, turnState, pending, events) }
// for a draw that can't stop (the program becomes a procedure), and
// { begin(ctx, pending), resume(ctx, state, answer) } for the draw step of an
// engine program.
export const drawProgramRuns = {}

let drawRunHelpers = null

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

function runDrawProgramStep(ctx, pending, sub, object = replacementObject(pending)) {
  const { runContinuation, findBattlefieldCard } = drawRunHelpers
  if (object.cardSnapshot && object.cardSnapshot.colors === undefined && object.sourceCardId) {
    const source = findBattlefieldCard(ctx.seats, object.sourceCardId)?.card
    const lastKnown = source ? undefined : (ctx.turnState.lastKnownInformation ?? []).findLast((entry) => entry.cardId === object.sourceCardId)
    const card = source ?? lastKnown?.card
    if (card) Object.assign(object.cardSnapshot, { colors: structuredClone(lastKnown?.characteristics?.colors ?? card.colors ?? []), type_line: card.type_line })
  }
  const result = runContinuation({ ...ctx, stackObject: object, resumable: true }, sub)
  if (result.status === 'waiting') return { decision: result.decision, state: { pending, sub, object } }
  if (result.status === 'error') return { error: result.error }
  return { done: true, pending }
}

export function startDrawProgramReplacement(seats, turnState, pending, label, events = []) {
  return drawRunHelpers.startProcedure(seats, turnState, { kind: 'drawReplacement', controllerSeatId: pending.controllerSeatId,
    ...(typeof pending.replacementSourceCardId === 'string' ? { sourceCardId: pending.replacementSourceCardId } : {}),
    label: label ?? pending.label,
    program: [{ op: 'draw', players: { seat: pending.seatId }, amount: 0, drawProgram: pending }] }, events)
}

export function wireDrawProgramRuns(helpers) {
  drawRunHelpers = helpers
  drawProgramRuns.begin = (ctx, pending) => {
    const error = helpers.validateProgram(pending.program)
    if (error) return { error: `The draw replacement could not run (${error}).` }
    const sub = helpers.createContinuation(pending.program, { validated: true })
    for (const [name, entries] of Object.entries(pending.bindings ?? {})) {
      sub.bindings[name] = entries.filter((entry) => {
        if (!Number.isSafeInteger(entry.exits)) return true
        const live = helpers.findBattlefieldCard(ctx.seats, entry.cardId)
        return Boolean(live) && (live.card.battlefieldExits ?? 0) === entry.exits
      })
    }
    sub.bindings.drawingPlayer = [{ seatId: pending.seatId }]
    sub.bindings.replacedDrawEffectIds = [...(pending.excludeEffectIds ?? []), pending.effectId]
      .filter((id) => typeof id === 'string').slice(0, 16)
    return runDrawProgramStep(ctx, pending, sub)
  }
  drawProgramRuns.resume = (ctx, state, answer) => {
    const sub = state.sub
    sub.answer = answer ?? null
    sub.pending = null
    return runDrawProgramStep(ctx, state.pending, sub, state.object)
  }
  drawProgramRuns.run = (seats, turnState, pending, events) =>
    startDrawProgramReplacement(seats, turnState, pending, pending.label, events)
}

const DRAW_HISTORY = Symbol('b15DrawHistory')

function history(turnState) {
  let entry = turnState?.[DRAW_HISTORY]
  if (!entry || entry.turnNumber !== turnState.turnNumber) {
    entry = { turnNumber: turnState?.turnNumber, drawn: {}, drawStepDraws: {}, usedEffects: {} }
    if (turnState) {
      Object.defineProperty(turnState, DRAW_HISTORY, { value: entry, enumerable: true, configurable: true, writable: true })
    }
  }
  return entry
}

// Cards the player actually drew this turn (a replaced draw draws nothing).
export function cardsDrawnThisTurn(turnState, seatId) {
  const recorded = turnState?.cardsDrawnThisTurnBySeatId?.[seatId]
  return Math.max(history(turnState).drawn[seatId] ?? 0, Number.isSafeInteger(recorded) ? recorded : 0)
}

export function noteCardDrawn(turnState, seatId) {
  const entry = history(turnState)
  entry.drawn[seatId] = (entry.drawn[seatId] ?? 0) + 1
}

// Whether this draw would be the first one the player draws in their own draw
// step (read before the draw; `noteDrawEvent` records it once it happens).
export function isFirstDrawStepDraw(turnState, seatId, drawStepDraw = false) {
  return (drawStepDraw === true || turnState?.step === 'draw' && turnState.activeSeatId === seatId)
    && !(history(turnState).drawStepDraws[seatId] > 0)
    && turnState.drawStepFirstDrawTurnNumber !== turnState.turnNumber
}

export function noteDrawEvent(turnState, seatId, drawStepDraw = false) {
  if (!(drawStepDraw === true || turnState?.step === 'draw' && turnState.activeSeatId === seatId)) return
  const entry = history(turnState)
  entry.drawStepDraws[seatId] = (entry.drawStepDraws[seatId] ?? 0) + 1
}

function affects(effect, seatId) {
  if (effect.filterEventController === 'opponent') return seatId !== effect.controllerSeatId
  if (effect.filterEventController === 'controller' || effect.targetSelector === 'sourceController') {
    return seatId === effect.controllerSeatId
  }
  return true
}

// "Can't draw more than one card each turn": whether the player can't draw now.
export function drawIsProhibited(turnState, seatId, isActiveEffect) {
  const effects = (turnState?.replacementEffects ?? []).filter((effect) =>
    effect.eventType === 'draw' && effect.operation?.type === 'cantDrawMoreThanOne'
    && affects(effect, seatId) && isActiveEffect(effect))
  return effects.length > 0 && cardsDrawnThisTurn(turnState, seatId) >= 1
}

// The draw-only replacement condition (matchesReplacement in rules-state).
export function matchesDrawCondition(effect, event, turnState) {
  if (effect.condition?.exceptFirstDrawStepDraw === true && (event.type !== 'draw' || event.firstDrawStepDraw === true)) return false
  if (effect.condition?.firstThisTurn === true && (event.type !== 'draw' || history(turnState).usedEffects[effect.id] === true)) return false
  if (Number.isSafeInteger(effect.condition?.drawBatchMin)) {
    if (event.type !== 'draw' || !Number.isSafeInteger(event.drawBatchCount) || event.drawBatchCount < effect.condition.drawBatchMin) return false
  }
  return true
}

// Record that a `firstThisTurn` draw replacement applied this turn.
export function noteDrawReplacementUsed(turnState, effect) {
  if (effect.condition?.firstThisTurn === true && typeof effect.id === 'string') {
    history(turnState).usedEffects[effect.id] = true
  }
}

// Batch draw replacement ("If an opponent would draw two or more cards, instead ..."):
// finds an applicable `drawBatchMin` replacement for a draw of `count` cards.
export function findBatchDrawReplacement(seats, turnState, seatId, count, isActiveEffect, excludeEffectIds = []) {
  if (!(count >= 2)) return null
  const excluded = new Set(excludeEffectIds)
  for (const effect of turnState?.replacementEffects ?? []) {
    if (effect.eventType !== 'draw' || excluded.has(effect.id)) continue
    if (!Number.isSafeInteger(effect.condition?.drawBatchMin) || count < effect.condition.drawBatchMin) continue
    if (effect.operation?.type !== 'insteadProgram') continue
    if (!affects(effect, seatId) || !isActiveEffect(effect)) continue
    if (effect.condition?.firstThisTurn === true && history(turnState).usedEffects[effect.id] === true) continue
    return effect
  }
  return null
}

// The operations of this module never change the order of others (616.1):
// the prohibition isn't a replacement.
export function commutesForDraw(first, second) {
  return [first.operation?.type, second.operation?.type].includes('cantDrawMoreThanOne')
}

// `insteadProgram` applied to a draw event: the draw (one card of it) is
// replaced and the program noted on the event. Returns false when it doesn't
// apply (nothing left to draw, or another program already replaced it).
export function applyDrawProgramOperation(effect, transformed, sourceName) {
  if (transformed.type !== 'draw' || !(transformed.amount > 0) || transformed.drawProgram) return false
  transformed.amount -= 1
  transformed.drawProgram = {
    effectId: effect.id,
    controllerSeatId: effect.controllerSeatId,
    ...(typeof effect.sourceCardId === 'string' ? { replacementSourceCardId: effect.sourceCardId } : {}),
    label: String(effect.operation.label ?? sourceName ?? 'Draw replacement').slice(0, 200),
    sourceName: String(sourceName ?? 'Draw replacement').slice(0, 120),
    program: effect.operation.program,
    ...(effect.operation.bindings ? { bindings: effect.operation.bindings } : {}),
  }
  return true
}


// --- Merged from batch-doublers.mjs ---
// RV47 (603.2d): "that ability triggers an additional time" and a "one or more" trigger, which triggers once for a whole batch of
// events. Each doubler that matches any event of the batch adds one trigger, whichever event comes first, and only one however many
// events it matches. A doubler is known by a key: its permanent and which of its abilities.
export function createBatchDoublers() {
  const counted = new Map()
  return {
    // The first event of the batch: its doublers are already in the number of triggers queued.
    start(batchKey, doublerKeys) { counted.set(batchKey, new Set(doublerKeys)) },
    // A later event: a further copy of the queued trigger for each doubler not counted yet.
    addTriggers(batchKey, doublerKeys, pending, batchQueued) {
      const seen = counted.get(batchKey)
      const added = seen ? doublerKeys.filter((key) => !seen.has(key)) : []
      const first = added.length > 0 ? batchQueued.find((entry) => entry.key === batchKey) : undefined
      if (!first) return
      for (const key of added) {
        seen.add(key)
        // Each additional trigger chooses its own targets (603.3d).
        const queuedTrigger = { ...first.queuedTrigger, instructions: structuredClone(first.queuedTrigger.instructions) }
        pending.push(queuedTrigger)
        batchQueued.push({ ...first, queuedTrigger })
      }
    },
  }
}


// --- Merged from draw-count.mjs ---
// RV46S: a draw of more cards than a library holds (Mathemagics with X = 7 draws 128). Past 100 cards, a player draws at most the cards of
// their library and one more: that draw from the empty library still loses the game (704.5b). A negative number draws nothing (107.1b).
const UNCAPPED = 100

export function cappedDrawCount(seat, count) {
  if (!Number.isSafeInteger(count)) return null
  return Math.max(0, Math.min(count, Math.max(UNCAPPED, (seat?.mainDeck?.length ?? 0) + 1)))
}


// --- Merged from scry-replacement.mjs ---
// A8N: Scry replacement effects (CR 614 / 616.1) — e.g., Kenessos, Priest of Thassa
// ("scry that many cards plus one instead") and Eligeth, Crossroads Augur ("draw that many cards instead").
export function collectScryReplacements(seats, seatId) {
  const effects = getBattlefieldReplacementEffects(seats).filter((effect) =>
    effect.eventType === 'scry'
    && (effect.targetSeatId === undefined || effect.targetSeatId === seatId)
    && effect.filterEventController !== 'opponent')
  let addTotal = 0
  let hasDrawReplacement = false
  for (const effect of effects) {
    const op = effect.operation
    if (op?.type === 'modifyAmount' && Number.isSafeInteger(op.amount)) {
      addTotal += op.amount
    } else if (op?.type === 'scryToDraw') {
      hasDrawReplacement = true
    }
  }
  return { addTotal, hasDrawReplacement, effects }
}

// B24: "You may look at an additional N cards each time you surveil" (Enhanced Surveillance): the surveil modifyAmount effects for the player.
export function surveilAddition(seats, seatId) {
  return getBattlefieldReplacementEffects(seats).filter((effect) => effect.eventType === 'surveil'
    && (effect.targetSeatId === undefined || effect.targetSeatId === seatId) && effect.filterEventController !== 'opponent'
    && effect.operation?.type === 'modifyAmount' && Number.isSafeInteger(effect.operation.amount))
    .reduce((sum, effect) => sum + effect.operation.amount, 0)
}
