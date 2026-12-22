// Drawing cards, including draw replacements (Dredge, Ring of Ma'rûf).

import { cardHasRule } from '../../card-rules.mjs'
import { getKeywordValue, hasLostAllAbilities } from '../../rules-characteristics.mjs'
import { performDrawEvent } from '../../rules-state.mjs'
import { consumePlayerEffects, hasPlayerEffect } from '../../rules-state/player-effects.mjs'
import { millForRules } from '../../rules-state/rules-mill.mjs'
import { moveCardToHand } from '../../table/card-movement.mjs'
import { hasNecrobloomDredge } from '../domains/trigger-and-counter-statics.mjs'
import { cappedDrawCount, drawProgramRuns } from '../draw-replacements.mjs'
import { QUANTITY, evaluateQuantity } from '../quantities.mjs'
import { BINDING_NAME, PLAYER_SET, resolvePlayers, seatedLiveSeats } from '../refs.mjs'
import { integer, json, literal, optional } from '../schema.mjs'
import { getSeatSideboardCards, removeSeatSideboardCard } from '../sideboard.mjs'
import { defineOp } from './define.mjs'

function replacementDecision(choice) {
  const ring = choice.replacementKind === 'ring-of-maruf'
  return {
    type: 'chooseOption',
    chooserSeatId: choice.seatId,
    prompt: ring
      ? "Ring of Ma'rûf: choose a card you own from outside the game to put into your hand instead of drawing."
      : 'You may dredge instead of drawing a card.',
    options: [
      ...(ring ? [] : [{ value: 'draw', label: 'Draw normally' }]),
      ...choice.candidates.map((candidate) => ({
        value: candidate.id,
        label: `${ring ? 'Take' : 'Dredge'} ${String(candidate.name ?? 'card').slice(0, 200)}`,
      })),
    ],
  }
}

function dredgeable(card, seats = null, turnState = null, seatId = null) {
  const amount = card && getKeywordValue(card, 'Dredge')
  if (Number.isSafeInteger(amount) && amount >= 0
    && card.keywords?.some((keyword) => typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'dredge')) {
    return amount
  }
  if (card && seats && Number.isSafeInteger(seatId)
    && hasNecrobloomDredge(seats, turnState, seatId, card, { cardHasRule, hasLostAllAbilities })) {
    return 2
  }
  return null
}

// Apply the chosen replacement (moved from the legacy Dredge/Ring choice
// resolver), then draw the remaining cards. Returns the next draw response,
// which may ask for another replacement.
function applyReplacement(ctx, replacement, value) {
  const seat = ctx.seats.find((candidate) => candidate.id === replacement.seatId && !candidate.isEliminated)
  if (!seat || !Array.isArray(seat.mainDeck) || !Array.isArray(seat.handCards)) {
    return { ok: false, error: 'The Dredge replacement draw is no longer available.' }
  }
  const listed = replacement.candidates.some((candidate) => candidate.id === value)
  const source = replacement.sourceCardId ?? null
  if (replacement.replacementKind === 'ring-of-maruf') {
    const matching = getSeatSideboardCards(seat).find((card) => card.id === value && listed
      && (card.ownerSeatId === undefined || card.ownerSeatId === seat.id))
    if (!matching || !hasPlayerEffect(ctx.turnState, 'drawFromOutsideGame', seat.id)) {
      return { ok: false, error: 'Choose a card you own from outside the game.' }
    }
    const outsideCard = removeSeatSideboardCard(seat, matching.id)
    if (!outsideCard) return { ok: false, error: 'Choose a card you own from outside the game.' }
    seat.handCards.push(outsideCard)
    seat.handCount = seat.handCards.length
    consumePlayerEffects(ctx.turnState, 'drawFromOutsideGame', seat.id)
    ctx.events.push({ type: 'card-added-to-hand-from-outside-game', seatId: seat.id,
      cardId: outsideCard.id, cardName: outsideCard.name })
    return replacement.count > 1
      ? performDrawEvent(ctx.seats, ctx.turnState, seat.id, replacement.count - 1, source, false, true, { resumable: true })
      : { ok: true, events: [] }
  }
  if (value === 'draw') return performDrawEvent(ctx.seats, ctx.turnState, seat.id, replacement.count, source, true,
    false, { resumable: true })
  const card = listed ? (seat.graveyardCards ?? []).find((entry) => entry.id === value) : null
  const amount = dredgeable(card, ctx.seats, ctx.turnState, seat.id)
  if (amount === null) return { ok: false, error: 'That card no longer has a valid Dredge ability.' }
  if (seat.mainDeck.length < amount) return { ok: false, error: 'Not enough cards remain in your library to dredge.' }
  const moved = moveCardToHand(ctx.seats, { id: card.id, targetSeatId: seat.id })
  if (!moved.ok) return { ok: false, error: moved.error }
  const milled = millForRules(ctx.seats, seat, amount, ctx.events, { turnState: ctx.turnState })
  if (!milled.ok) return { ok: false, error: milled.error ?? 'The Dredge mill failed.' }
  seat.deckCount = seat.mainDeck.length
  ctx.events.push({ type: 'dredge-replaced-draw', seatId: seat.id, cardId: card.id, cardName: card.name,
    milledCount: milled.milledCards.length })
  return replacement.count > 1
    // The next card is its own draw: Dredge may replace it too.
    ? performDrawEvent(ctx.seats, ctx.turnState, seat.id, replacement.count - 1, source, false, false, { resumable: true })
    : { ok: true, events: [] }
}

// state: { seatIds, index, replacement? } while a replacement choice is open.
// With `bind`, the drawn cards are bound as [{ cardId, seatId }]; a card a
// replacement (dredge) put into the hand counts as drawn.
export const draw = defineOp({
  op: 'draw',
  decides: true,
  fields: {
    players: PLAYER_SET,
    // Evaluated once per player; `subject` refers to that player.
    amount: QUANTITY,
    // No longer needed: a draw of more cards than the library holds is capped (RV46S, engine/draw-count.mjs).
    limit: optional(integer({ min: 0, max: 1000 })),
    bind: optional(BINDING_NAME),
    // RV6: the cards actually drawn, as [{ cardId, seatId }] ("for each card
    // drawn this way", "discard one of them"): a draw a replacement (dredge)
    // replaced draws nothing (614.6), so its card isn't bound.
    bindDrawn: optional(BINDING_NAME),
    // The replacement choice (`pendingDredgeChoice`) a draw outside the
    // engine stopped at; the step then finishes that draw.
    replacement: optional(json({ maxLength: 20000 })),
    // The replacement-order choice (`pendingReplacementOrder`) a draw outside
    // the engine stopped at (the draw step); the step asks it, then draws.
    replacementOrder: optional(json({ maxLength: 20000 })),
    // B15: a draw replacement's program (`pendingDrawProgram`) a draw outside the engine stopped at; the step runs it, then draws the rest.
    drawProgram: optional(json({ maxLength: 20000 })),
    // B15: a draw a replacement's program makes ("instead you draw two cards"): the replaced event, so the replacements already applied don't apply again (614.5).
    replacementDraw: optional(literal(true)),
    // Internal: set when Leader, Super-Genius connive extra draw has already branched ahead of this step.
    skipLeaderConnive: optional(literal(true)),
    // #407 (Centrifuge): each player draws from the library of the seated player to their right.
    fromRightLibrary: optional(literal(true)),
  },
  execute(ctx, step, resume = {}) {
    if (step.bind && !resume.state) ctx.bindings[step.bind] = []
    if (step.bindDrawn && !resume.state) ctx.bindings[step.bindDrawn] = []
    const eventStart = ctx.events.length
    if (step.fromRightLibrary === true && !resume.state) {
      const seated = [...seatedLiveSeats(ctx)].sort((a, b) => a.id - b.id)
      const seatIds = step.players?.seat !== undefined
        ? [step.players.seat].filter((seatId) => seatId >= 0)
        : resolvePlayers(ctx, step.players).map((seat) => seat.id)
      for (const sid of seatIds) {
        const seat = ctx.seats.find((s) => s.id === sid && !s.isEliminated)
        if (!seat) continue
        const idx = seated.findIndex((s) => s.id === sid)
        const rightSeat = seated.length > 0 && idx >= 0
          ? seated[(idx - 1 + seated.length) % seated.length]
          : seat
        const count = Math.max(0, evaluateQuantity({ ...ctx, subject: seat }, step.amount))
        for (let i = 0; i < count; i += 1) {
          if (!Array.isArray(rightSeat?.mainDeck) || rightSeat.mainDeck.length === 0) break
          const drawn = rightSeat.mainDeck.pop()
          rightSeat.deckCount = rightSeat.mainDeck.length
          if (!Number.isSafeInteger(drawn.ownerSeatId)) drawn.ownerSeatId = rightSeat.id
          seat.handCards ??= []
          seat.handCards.push(drawn)
          seat.handCount = seat.handCards.length
          ctx.events.push({ type: 'card-drawn', seatId: seat.id, cardId: drawn.id, cardName: drawn.name, fromSeatId: rightSeat.id })
          if (step.bindDrawn) ctx.bindings[step.bindDrawn].push({ cardId: drawn.id, seatId: seat.id })
          if (step.bind) ctx.bindings[step.bind].push({ cardId: drawn.id, seatId: seat.id })
        }
      }
      return undefined
    }
    // P6.4F (Leader, Super-Genius): "If a creature you control would connive, instead you draw a card, then that creature connives."
    if (!resume.state && step.skipLeaderConnive !== true && !ctx.__p64fLeaderConniveApplied
      && JSON.stringify(ctx.stackObject?.instructions ?? []).includes('conniveCounterIfNonland')) {
      ctx.__p64fLeaderConniveApplied = true
      const seatIdsForConnive = step.players?.seat !== undefined
        ? [step.players.seat].filter((seatId) => seatId >= 0)
        : resolvePlayers(ctx, step.players).map((seat) => seat.id)
      const extraDraws = []
      for (const sid of seatIdsForConnive) {
        const s = ctx.seats.find((item) => item.id === sid && !item.isEliminated)
        if (!s) continue
        const leaders = (s.battlefieldCards ?? []).filter((p) =>
          cardHasRule(p, 'leaderSuperGeniusConniveDraw', ctx.seats, ctx.turnState) === true).length
        if (leaders > 0) extraDraws.push({ op: 'draw', players: { seat: s.id }, amount: leaders, skipLeaderConnive: true })
      }
      if (extraDraws.length > 0) {
        return { branch: [...extraDraws, { ...step, skipLeaderConnive: true }] }
      }
    }
    const result = drawCards(ctx, step, resume)
    if (step.bindDrawn) {
      for (const event of ctx.events.slice(eventStart)) {
        if (event.type === 'card-drawn' && typeof event.cardId === 'string') {
          ctx.bindings[step.bindDrawn].push({ cardId: event.cardId, seatId: event.seatId })
        }
      }
    }
    if (step.bind) {
      for (const event of ctx.events.slice(eventStart)) {
        if (['card-drawn', 'dredge-replaced-draw'].includes(event.type) && typeof event.cardId === 'string') {
          ctx.bindings[step.bind].push({ cardId: event.cardId, seatId: event.seatId })
        }
      }
    }
    return result
  },
  describe: () => 'draw cards',
})

function drawCards(ctx, step, resume) {
    // A single named seat is passed to the draw helper even when that player
    // is gone, so the helper reports why the draw cannot happen. An illegal
    // player target (-1) draws nothing (608.2b).
    const seatIds = resume.state?.seatIds ?? (step.players?.seat !== undefined
      ? [step.players.seat].filter((seatId) => seatId >= 0)
      : resolvePlayers(ctx, step.players).map((seat) => seat.id))
    let index = resume.state?.index ?? 0
    let response = null
    // B15: a replacement's program, run nested in this step; then the rest of the draw.
    const program = (outcome) => {
      if (outcome?.error) return { error: outcome.error }
      if (outcome?.decision) return { stop: { decision: outcome.decision, state: { seatIds, index, drawProgram: outcome.state } } }
      const pending = outcome?.pending
      return { response: pending?.count > 0
        ? performDrawEvent(ctx.seats, ctx.turnState, pending.seatId, pending.count, pending.sourceCardId ?? null, false, false,
          { resumable: true, ...(pending.excludeEffectIds?.length ? { excludeEffectIds: pending.excludeEffectIds } : {}) })
        : { ok: true, events: [] } }
    }
    if (step.drawProgram && !resume.state) {
      const next = program(drawProgramRuns.begin?.(ctx, step.drawProgram) ?? { error: 'The draw replacement could not run.' })
      if (next.error) return step.error ?? next.error
      if (next.stop) return next.stop
      response = next.response
    }
    if (resume.state?.drawProgram) {
      const next = program(drawProgramRuns.resume?.(ctx, resume.state.drawProgram, resume.answer) ?? { error: 'The draw replacement could not run.' })
      if (next.error) return step.error ?? next.error
      if (next.stop) return next.stop
      response = next.response
    }
    const excluded = step.replacementDraw && Array.isArray(ctx.bindings.replacedDrawEffectIds)
      ? { excludeEffectIds: ctx.bindings.replacedDrawEffectIds.filter((id) => typeof id === 'string') } : {}
    // A draw that already stopped for a replacement choice asks it first.
    if (step.replacement && !resume.state) {
      return { decision: replacementDecision(step.replacement),
        state: { seatIds, index, replacement: structuredClone(step.replacement) } }
    }
    if (step.replacementOrder && !resume.state) {
      return replacementOrderStop(seatIds, index, step.replacementOrder)
    }
    if (resume.state?.replacement) {
      const replacement = resume.state.replacement
      response = applyReplacement(ctx, replacement, resume.answer?.value)
      if (!response.ok) {
        // The chosen replacement is no longer possible (for example the
        // dredge card left the graveyard). Nothing was drawn yet, so start the
        // draw again against the current state.
        response = performDrawEvent(ctx.seats, ctx.turnState, replacement.seatId, replacement.count,
          replacement.sourceCardId ?? null, false, false, { resumable: true })
      }
    }
    if (resume.state?.replacementOrder) {
      const pending = resume.state.replacementOrder
      response = performDrawEvent(ctx.seats, ctx.turnState, pending.seatId, pending.count,
        pending.sourceCardId ?? null, false, false,
        { resumable: true, replacementOrder: resume.answer?.cardIds })
    }
    while (true) {
      if (response) {
        if (!response.ok) return step.error ?? response.error
        ctx.events.push(...response.events)
        if (response.pendingDredgeChoice) {
          return {
            decision: replacementDecision(response.pendingDredgeChoice),
            state: { seatIds, index, replacement: structuredClone(response.pendingDredgeChoice) },
          }
        }
        if (response.pendingReplacementOrder) return replacementOrderStop(seatIds, index, response.pendingReplacementOrder)
        if (response.pendingDrawProgram) {
          const next = program(drawProgramRuns.begin?.(ctx, response.pendingDrawProgram) ?? { error: 'The draw replacement could not run.' })
          if (next.error) return step.error ?? next.error
          if (next.stop) return next.stop
          response = next.response
          continue
        }
        index += 1
        response = null
      }
      if (index >= seatIds.length) return undefined
      const seatId = seatIds[index]
      const seat = ctx.seats.find((candidate) => candidate.id === seatId) ?? null
      const amount = cappedDrawCount(seat, evaluateQuantity({ ...ctx, subject: seat }, step.amount))
      if (amount === null) {
        return step.error ?? 'The requested draw count is invalid.'
      }
      if (amount === 0) {
        index += 1
        continue
      }
      response = performDrawEvent(ctx.seats, ctx.turnState, seatId, amount, ctx.stackObject.sourceCardId,
        false, false, { resumable: true, ...excluded })
    }
}

// Ask the affected player to order the replacement effects of a draw
// (rule 616.1); the draw goes on with that order.
function replacementOrderStop(seatIds, index, pending) {
  return {
    decision: { type: 'orderObjects', chooserSeatId: pending.chooserSeatId,
      prompt: 'Choose the order to apply these replacement effects.', options: pending.options },
    state: { seatIds, index, replacementOrder: {
      ...pending, seatId: pending.event.targetSeatId ?? pending.event.seatId,
    } },
  }
}
