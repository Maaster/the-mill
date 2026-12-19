// Drawing cards, including draw replacements (Dredge, Ring of Ma'rûf), and
// discarding chosen cards.

import {
  collectGraveyardEntryCandidates,
  graveyardMoveReplacementChoice,
  holdChosenGraveyardReplacements,
  putCardsIntoGraveyard,
} from '../../rules-state/graveyard-moves.mjs'
import { randomUUID } from 'node:crypto'
import { consumePlayerEffects, hasPlayerEffect } from '../../rules-state/player-effects.mjs'
import { moveCardToExile, moveCardToHand, moveCardToLibrary } from '../../table/card-movement.mjs'
import { getKeywordValue, hasLostAllAbilities } from '../../rules-characteristics.mjs'
import { canReplaceDiscardWithLibraryTop, discardFromHandForRules } from '../../rules-state/rules-discard.mjs'
import {
  applyEntryBloodthirst,
  canAuraEnchantCreature,
  findAvailableBattlefieldPosition,
  putFaceDownCardOntoBattlefield,
  putPermanentCardOntoBattlefield,
} from '../../rules-permanents.mjs'
import { cardHasRule, isBattlefieldEntryProhibitedFromZone, getCardRuleDefinition } from '../../card-rules.mjs'
import { markCardDiscardedThisTurn, performDrawEvent, adjustPermanentCounterForRules } from '../../rules-state.mjs'
import { replacedCounterAmount } from '../../rules-state/counter-replacements.mjs'
import { drawProgramRuns, cappedDrawCount } from '../draw-replacements.mjs'
import { opponentsProhibitDiscardOrSacrifice } from '../domains/planeswalkers-and-loyalty.mjs'
import { OBJECT_FILTER, matchesObject } from '../filters.mjs'
import { QUANTITY, evaluateQuantity } from '../quantities.mjs'
import { BINDING_NAME, OBJECT_SET, PLAYER_REF, PLAYER_SET, bindEnteredPermanent, resolveObjects, resolvePlayer, resolvePlayers, setInTurnOrder } from '../refs.mjs'
import { arrayOf, boolean, integer, json, literal, object, optional, string } from '../schema.mjs'
import { defineOp } from './define.mjs'
import { linkExiledCard } from '../exile-and-escape-helpers.mjs'
import { getSeatSideboardCards, removeSeatSideboardCard } from '../sideboard.mjs'
import { tagDiscardEventSourceController } from '../domains/zone-and-target-rules.mjs'
import { hasNecrobloomDredge, recordP65aTurnEvents } from '../domains/trigger-and-counter-statics.mjs'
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
  const moved = moveCardToHand(ctx.seats, { id: card.id, targetSeatId: seat.id })
  if (!moved.ok) return { ok: false, error: moved.error }
  const milled = seat.mainDeck.splice(0, amount)
  putCardsIntoGraveyard(seat, milled, { from: 'library', seats: ctx.seats, turnState: ctx.turnState })
  seat.deckCount = seat.mainDeck.length
  ctx.events.push({ type: 'dredge-replaced-draw', seatId: seat.id, cardId: card.id, cardName: card.name,
    milledCount: milled.length })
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
      const seated = (ctx.seats ?? []).filter((s) => s.resumeToken && !s.isEliminated)
        .sort((a, b) => a.id - b.id)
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
          rightSeat.mainDeckCount = rightSeat.mainDeck.length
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

const DISCARD_TOKEN = object({
  tokenName: string({ maxLength: 120 }),
  tokenDefinition: json({ maxLength: 4000 }),
})

function discardRiders(ctx, step) {
  const lifeLoser = step.loseLifeByManaValue ? resolvePlayer(ctx, step.loseLifeByManaValue) : null
  return {
    ...(step.createTokenIfNonland ? { createTokenIfNonlandDiscarded: step.createTokenIfNonland } : {}),
    ...(lifeLoser ? { loseLifeByDiscardedCardManaValue: true, lifeLossSeatId: lifeLoser.id } : {}),
  }
}

function hasPrintedSubtype(card, subtype) {
  return (card.type_line ?? '').split(/\s+[—-]\s+/, 2)[1]?.split(/\s+/)
    .some((item) => item.toLocaleLowerCase('en') === subtype.toLocaleLowerCase('en')) ?? false
}

function discardDecision(ctx, seat, step, remaining, eligibleCards = seat.handCards) {
  const toLibraryTop = canReplaceDiscardWithLibraryTop(seat, ctx.stackObject)
  return {
    type: 'chooseOption',
    chooserSeatId: seat.id,
    prompt: step.prompt ?? `Choose a card to discard (${remaining} left).`,
    options: eligibleCards.slice(0, 150).flatMap((card) => [
      { value: card.id, label: `Discard ${String(card.name ?? 'card').slice(0, 180)}` },
      ...(toLibraryTop ? [{ value: `library-top:${card.id}`,
        label: `Put ${String(card.name ?? 'card').slice(0, 160)} on top of your library` }] : []),
    ]).concat(step.optional ? [{ value: 'decline', label: 'Decline' }] : []),
  }
}

// The player discards `count` cards of their choice, one decision at a time
// (fewer if their hand runs out). The "put it on top of your library
// instead" replacements are offered when they apply. Riders: create a token
// for each nonland card discarded, a player loses life equal to each
// discarded card's mana value.
export const discard = defineOp({
  op: 'discard',
  decides: true,
  fields: {
    player: optional(PLAYER_REF),
    // CR 101.4: simultaneous multi-player discard in APNAP order — collect all chosen hand cards
    // without moving them, then move to graveyards and emit card-discarded events simultaneously.
    players: optional(PLAYER_SET),
    // A number or a quantity (evaluated when each player's discards begin, at most 100; `subject` is that player).
    count: QUANTITY,
    prompt: optional(string({ maxLength: 200 })),
    createTokenIfNonland: optional(DISCARD_TOKEN),
    loseLifeByManaValue: optional(PLAYER_REF),
    // The player may decline (ending the discards).
    optional: optional(boolean()),
    // Bind the discarded cards ({ cardId, seatId } entries).
    bind: optional(BINDING_NAME),
    // Add to the binding instead of replacing it (each player of a loop discards; RM1).
    append: optional(literal(true)),
    // "Discard N cards unless you discard a [subtype] card": stop after a
    // card with this subtype is discarded.
    stopIfSubtype: optional(string({ maxLength: 40 })),
    // "Discard N cards unless you discard a nonland card": stop after a nonland card is discarded.
    stopIfNonland: optional(literal(true)),
    // P6.2A: "Discard N cards unless you discard an artifact card" (Tezzeret, Betrayer of Flesh).
    stopIfArtifact: optional(literal(true)),
    // Discard at random (the player only chooses a "put it on top of your
    // library instead" replacement for the card).
    random: optional(literal(true)),
    // O6E: only cards of the hand that match are discarded or offered ("a creature card at random"); without one nothing is discarded.
    where: optional(OBJECT_FILTER),
  },
  execute(ctx, step, resume = {}) {
    if (step.bind && !resume.state && !(step.append && Array.isArray(ctx.bindings[step.bind]))) ctx.bindings[step.bind] = []
    if (step.players !== undefined) return executeSimultaneousDiscard(ctx, step, resume)
    const seat = resolvePlayer(ctx, step.player)
    if (!seat || !Array.isArray(seat.handCards)) return undefined
    if (opponentsProhibitDiscardOrSacrifice(ctx.seats, ctx.turnState, seat.id, ctx.stackObject.controllerSeatId, getCardRuleDefinition)) return undefined
    let remaining = resume.state?.remaining ?? Math.max(0, Math.min(100, evaluateQuantity({ ...ctx, subject: seat }, step.count)))
    const discardCause = { discardedByOpponent: ctx.stackObject.controllerSeatId !== seat.id }
    const finishDiscarded = (result) => {
      if (!result.ok) return { error: step.error ?? result.error }
      ctx.events.push(...result.events)
      recordP65aTurnEvents(ctx.seats, ctx.turnState, result.events)
      // A card put on top of the library instead (Library of Leng, Nephalia
      // Academy) was still chosen and discarded by this step, so "if you do"
      // follow-ups happen.
      if (step.bind) ctx.bindings[step.bind].push({ cardId: result.discarded.id, seatId: seat.id })
      remaining -= 1
      if (step.stopIfSubtype && hasPrintedSubtype(result.discarded, step.stopIfSubtype)) return { stop: true }
      if (step.stopIfNonland && !/\bLand\b/i.test(result.discarded.type_line ?? '')) return { stop: true }
      if (step.stopIfArtifact && /\bArtifact\b/i.test(result.discarded.type_line ?? '')) return { stop: true }
      return {}
    }
    if (resume.state?.replacingDiscard) {
      const { cardId, atRandom } = resume.state.replacingDiscard
      const card = seat.handCards.find((candidate) => candidate.id === cardId)
      const chosenMap = new Map()
      if (card) {
        const candidates = collectGraveyardEntryCandidates(ctx.seats, ctx.turnState, card, 'hand', { cause: discardCause, allowBattlefield: true })
        const chosenId = resume.answer?.cardIds?.[0]
        if (candidates.length > 0) chosenMap.set(card.id, candidates.find((c) => c.id === chosenId) ?? candidates[0])
      }
      const releaseChosen = holdChosenGraveyardReplacements(ctx.turnState, chosenMap, ctx.seats)
      let result
      try {
        result = discardFromHandForRules(ctx.seats, ctx.turnState, ctx.stackObject, seat,
          cardId, false, { ...discardRiders(ctx, step), ...(atRandom ? { atRandom: true } : {}) }, ctx.events)
      } finally {
        releaseChosen()
      }
      const done = finishDiscarded(result)
      if (done.error) return done.error
      if (done.stop) return undefined
    } else if (resume.answer) {
      const value = String(resume.answer.value ?? '')
      if (value === 'decline' && step.optional) return undefined
      const toLibraryTop = value.startsWith('library-top:')
      const cardId = toLibraryTop ? value.slice('library-top:'.length) : value
      const useLibraryTop = toLibraryTop && canReplaceDiscardWithLibraryTop(seat, ctx.stackObject)
      if (!useLibraryTop) {
        const card = seat.handCards.find((candidate) => candidate.id === cardId)
        const pendingRepl = card
          ? graveyardMoveReplacementChoice(ctx.seats, ctx.turnState, card, 'hand', { seat, cause: discardCause, allowBattlefield: true })
          : null
        if (pendingRepl) {
          return {
            decision: {
              type: 'orderObjects',
              chooserSeatId: pendingRepl.chooserSeatId,
              prompt: 'Choose the order to apply these replacement effects.',
              options: pendingRepl.options,
            },
            state: { remaining, replacingDiscard: { cardId: card.id, atRandom: false } },
          }
        }
      }
      const result = discardFromHandForRules(ctx.seats, ctx.turnState, ctx.stackObject, seat,
        cardId, useLibraryTop, discardRiders(ctx, step), ctx.events)
      const done = finishDiscarded(result)
      if (done.error) return done.error
      if (done.stop) return undefined
    }
    const eligible = () => step.where === undefined ? seat.handCards
      : seat.handCards.filter((card) => matchesObject(ctx, card, seat, step.where))
    if (remaining <= 0 || eligible().length === 0) return undefined
    const count = Math.min(remaining, eligible().length)
    if (step.random) {
      while (remaining > 0 && eligible().length > 0) {
        const choices = eligible()
        const card = choices[Math.floor(Math.random() * choices.length)]
        const name = String(card.name ?? 'the card').slice(0, 160)
        if (canReplaceDiscardWithLibraryTop(seat, ctx.stackObject)) {
          return { decision: { type: 'chooseOption', chooserSeatId: seat.id, prompt: `${name} was chosen at random to discard.`,
            options: [{ value: card.id, label: `Discard ${name}` },
              { value: `library-top:${card.id}`, label: `Put ${name} on top of your library` }] },
          state: { remaining } }
        }
        const pendingRepl = graveyardMoveReplacementChoice(ctx.seats, ctx.turnState, card, 'hand', { seat, cause: discardCause, allowBattlefield: true })
        if (pendingRepl) {
          return {
            decision: {
              type: 'orderObjects',
              chooserSeatId: pendingRepl.chooserSeatId,
              prompt: 'Choose the order to apply these replacement effects.',
              options: pendingRepl.options,
            },
            state: { remaining, replacingDiscard: { cardId: card.id, atRandom: true } },
          }
        }
        const result = discardFromHandForRules(ctx.seats, ctx.turnState, ctx.stackObject, seat, card.id, false,
          { ...discardRiders(ctx, step), atRandom: true }, ctx.events)
        if (!result.ok) return step.error ?? result.error
        ctx.events.push(...result.events)
        recordP65aTurnEvents(ctx.seats, ctx.turnState, result.events)
        if (step.bind) ctx.bindings[step.bind].push({ cardId: result.discarded.id, seatId: seat.id })
        remaining -= 1
      }
      return undefined
    }
    const hasStopCondition = Boolean(step.stopIfSubtype || step.stopIfNonland || step.stopIfArtifact)
    if (
      !step.optional
      && !step.upTo
      && step.where !== undefined
      && count >= eligible().length
      && !(hasStopCondition && eligible().length > 1)
      && !canReplaceDiscardWithLibraryTop(seat, ctx.stackObject)
    ) {
      while (remaining > 0 && eligible().length > 0) {
        const card = eligible()[0]
        const pendingRepl = graveyardMoveReplacementChoice(ctx.seats, ctx.turnState, card, 'hand', { seat, cause: discardCause, allowBattlefield: true })
        if (pendingRepl) {
          return {
            decision: {
              type: 'orderObjects',
              chooserSeatId: pendingRepl.chooserSeatId,
              prompt: 'Choose the order to apply these replacement effects.',
              options: pendingRepl.options,
            },
            state: { remaining, replacingDiscard: { cardId: card.id, atRandom: false } },
          }
        }
        const result = discardFromHandForRules(ctx.seats, ctx.turnState, ctx.stackObject, seat,
          card.id, false, discardRiders(ctx, step), ctx.events)
        const done = finishDiscarded(result)
        if (done.error) return done.error
        if (done.stop) return undefined
      }
      return undefined
    }
    return { decision: discardDecision(ctx, seat, step, count, eligible()), state: { remaining: count } }
  },
  describe: () => 'discard',
})

// CR 101.4: collect chosen hand cards across all players in APNAP order without moving them,
// then move every chosen card to its destination and emit card-discarded events simultaneously.
function executeSimultaneousDiscard(ctx, step, resume) {
  const seatIds = resume.state?.seatIds ?? resolvePlayers(ctx, setInTurnOrder(step.players))
    .filter((seat) => !opponentsProhibitDiscardOrSacrifice(ctx.seats, ctx.turnState, seat.id, ctx.stackObject.controllerSeatId, getCardRuleDefinition))
    .map((seat) => seat.id)
  let playerIndex = resume.state?.playerIndex ?? 0
  let remaining = resume.state?.remaining ?? null
  const pending = Array.isArray(resume.state?.pending) ? resume.state.pending.map((item) => ({ ...item })) : []
  const alreadyChosenFor = (seatId) => new Set(pending.filter((item) => item.seatId === seatId).map((item) => item.cardId))
  const eligibleFor = (seat) => {
    const chosen = alreadyChosenFor(seat.id)
    return (seat.handCards ?? []).filter((card) => !chosen.has(card.id)
      && (step.where === undefined || matchesObject(ctx, card, seat, step.where)))
  }

  const chosenByCardId = resume.state?.chosenByCardId ? { ...resume.state.chosenByCardId } : {}
  if (resume.state?.askingReplCardId && Array.isArray(resume.answer?.cardIds) && resume.answer.cardIds.length > 0) {
    chosenByCardId[resume.state.askingReplCardId] = resume.answer.cardIds[0]
  } else if (resume.answer && playerIndex < seatIds.length) {
    const seat = ctx.seats.find((candidate) => candidate.id === seatIds[playerIndex] && !candidate.isEliminated)
    const value = String(resume.answer.value ?? '')
    if (value === 'decline' && step.optional) {
      playerIndex += 1
      remaining = null
    } else if (seat && Array.isArray(seat.handCards)) {
      const toLibraryTop = value.startsWith('library-top:')
      const cardId = toLibraryTop ? value.slice('library-top:'.length) : value
      const card = eligibleFor(seat).find((candidate) => candidate.id === cardId)
      if (!card) return step.error ?? 'Choose a card still in your hand to discard.'
      pending.push({
        seatId: seat.id,
        cardId: card.id,
        toLibraryTop: toLibraryTop && canReplaceDiscardWithLibraryTop(seat, ctx.stackObject),
      })
      remaining = Math.max(0, (remaining ?? 1) - 1)
      if ((step.stopIfSubtype && hasPrintedSubtype(card, step.stopIfSubtype))
        || (step.stopIfNonland && !/\bLand\b/i.test(card.type_line ?? ''))) {
        remaining = 0
      }
      if (remaining <= 0) {
        playerIndex += 1
        remaining = null
      }
    } else {
      playerIndex += 1
      remaining = null
    }
  }

  while (playerIndex < seatIds.length) {
    const seat = ctx.seats.find((candidate) => candidate.id === seatIds[playerIndex] && !candidate.isEliminated)
    if (!seat || !Array.isArray(seat.handCards)) {
      playerIndex += 1
      remaining = null
      continue
    }
    if (remaining === null) {
      remaining = Math.max(0, Math.min(100, evaluateQuantity({ ...ctx, subject: seat }, step.count)))
    }
    const eligible = eligibleFor(seat)
    if (remaining <= 0 || eligible.length === 0) {
      playerIndex += 1
      remaining = null
      continue
    }
    const count = Math.min(remaining, eligible.length)
    if (step.random) {
      while (remaining > 0) {
        const choices = eligibleFor(seat)
        if (choices.length === 0) break
        const card = choices[Math.floor(Math.random() * choices.length)]
        const name = String(card.name ?? 'the card').slice(0, 160)
        if (canReplaceDiscardWithLibraryTop(seat, ctx.stackObject)) {
          return {
            decision: {
              type: 'chooseOption',
              chooserSeatId: seat.id,
              prompt: `${name} was chosen at random to discard.`,
              options: [
                { value: card.id, label: `Discard ${name}` },
                { value: `library-top:${card.id}`, label: `Put ${name} on top of your library` },
              ],
            },
            state: { seatIds, playerIndex, remaining, pending },
          }
        }
        pending.push({ seatId: seat.id, cardId: card.id, toLibraryTop: false })
        remaining -= 1
      }
      playerIndex += 1
      remaining = null
      continue
    }
    const hasStopCondition = Boolean(step.stopIfSubtype || step.stopIfNonland || step.stopIfArtifact)
    if (
      !step.optional
      && !step.upTo
      && step.where !== undefined
      && count >= eligible.length
      && !(hasStopCondition && eligible.length > 1)
      && !canReplaceDiscardWithLibraryTop(seat, ctx.stackObject)
    ) {
      for (const card of eligible) {
        pending.push({ seatId: seat.id, cardId: card.id, toLibraryTop: false })
      }
      playerIndex += 1
      remaining = null
      continue
    }
    return {
      decision: discardDecision(ctx, seat, step, count, eligible),
      state: { seatIds, playerIndex, remaining: count, pending },
    }
  }

  // All players have chosen; check CR 616.1 graveyard-entry replacement ordering before moving.
  for (const item of pending) {
    if (item.toLibraryTop || chosenByCardId[item.cardId] !== undefined) continue
    const seat = ctx.seats.find((candidate) => candidate.id === item.seatId && !candidate.isEliminated)
    const card = seat?.handCards?.find((candidate) => candidate.id === item.cardId)
    if (!seat || !card) continue
    const replPending = graveyardMoveReplacementChoice(ctx.seats, ctx.turnState, card, 'hand', {
      seat,
      cause: { discardedByOpponent: ctx.stackObject.controllerSeatId !== seat.id },
      allowBattlefield: true,
    })
    if (replPending) {
      return {
        decision: {
          type: 'orderObjects',
          chooserSeatId: replPending.chooserSeatId,
          prompt: 'Choose the order to apply these replacement effects.',
          options: replPending.options,
        },
        state: { seatIds, playerIndex, remaining, pending, askingReplCardId: card.id, chosenByCardId },
      }
    }
  }
  const chosenMap = new Map()
  for (const item of pending) {
    const chosenId = chosenByCardId[item.cardId]
    if (chosenId === undefined) continue
    const seat = ctx.seats.find((candidate) => candidate.id === item.seatId && !candidate.isEliminated)
    const card = seat?.handCards?.find((candidate) => candidate.id === item.cardId)
    if (!seat || !card) continue
    const candidates = collectGraveyardEntryCandidates(ctx.seats, ctx.turnState, card, 'hand', {
      cause: { discardedByOpponent: ctx.stackObject.controllerSeatId !== seat.id },
      allowBattlefield: true,
    })
    if (candidates.length > 0) chosenMap.set(card.id, candidates.find((c) => c.id === chosenId) ?? candidates[0])
  }
  const allDiscardEvents = []
  const riders = discardRiders(ctx, step)
  const releaseChosen = holdChosenGraveyardReplacements(ctx.turnState, chosenMap, ctx.seats)
  try {
    for (const item of pending) {
      const seat = ctx.seats.find((candidate) => candidate.id === item.seatId && !candidate.isEliminated)
      if (!seat) continue
      const result = discardFromHandForRules(ctx.seats, ctx.turnState, ctx.stackObject, seat,
        item.cardId, item.toLibraryTop, riders, ctx.events)
      if (!result.ok) return step.error ?? result.error
      allDiscardEvents.push(...result.events)
      if (step.bind) ctx.bindings[step.bind].push({ cardId: result.discarded.id, seatId: seat.id })
    }
  } finally {
    releaseChosen()
  }
  ctx.events.push(...allDiscardEvents)
  recordP65aTurnEvents(ctx.seats, ctx.turnState, allDiscardEvents)
  return undefined
}

// The player discards their hand. When a "put it on top of your library
// instead" replacement applies, the cards are discarded one at a time so the
// player can use it for each.
export const discardHand = defineOp({
  op: 'discardHand',
  decides: true,
  // CR3: bind the discarded cards as [{ cardId, seatId }] ("discard all the
  // cards in your hand, then draw that many cards").
  fields: { player: PLAYER_REF, bind: optional(BINDING_NAME) },
  execute(ctx, step, resume = {}) {
    const seat = resolvePlayer(ctx, step.player)
    // CR6: a player who left the game (or nobody, an empty binding)
    // discards nothing (800.4a), as the `discard` op does.
    if (!seat) {
      if (step.bind) ctx.bindings[step.bind] = []
      return undefined
    }
    if ((resume.state && !resume.state.discardHandRepl)
      || (!resume.state && (seat.handCards?.length ?? 0) > 0 && canReplaceDiscardWithLibraryTop(seat, ctx.stackObject))) {
      return discard.execute(ctx, { player: step.player, count: Math.min(seat.handCards?.length ?? 0, 100) || 1,
        ...(step.bind ? { bind: step.bind } : {}) }, resume)
    }
    const chosenByCardId = resume.state?.discardHandRepl?.chosenByCardId
      ? { ...resume.state.discardHandRepl.chosenByCardId }
      : {}
    if (resume.state?.discardHandRepl?.askingCardId && Array.isArray(resume.answer?.cardIds) && resume.answer.cardIds.length > 0) {
      chosenByCardId[resume.state.discardHandRepl.askingCardId] = resume.answer.cardIds[0]
    }
    const discardCause = { discardedByOpponent: ctx.stackObject.controllerSeatId !== seat.id }
    for (const card of seat.handCards ?? []) {
      if (chosenByCardId[card.id] !== undefined) continue
      const pendingRepl = graveyardMoveReplacementChoice(ctx.seats, ctx.turnState, card, 'hand', { seat, cause: discardCause })
      if (pendingRepl) {
        return {
          decision: {
            type: 'orderObjects',
            chooserSeatId: pendingRepl.chooserSeatId,
            prompt: 'Choose the order to apply these replacement effects.',
            options: pendingRepl.options,
          },
          state: { discardHandRepl: { askingCardId: card.id, chosenByCardId } },
        }
      }
    }
    const chosenMap = new Map()
    for (const card of seat.handCards ?? []) {
      const chosenId = chosenByCardId[card.id]
      if (chosenId === undefined) continue
      const candidates = collectGraveyardEntryCandidates(ctx.seats, ctx.turnState, card, 'hand', { cause: discardCause })
      if (candidates.length > 0) chosenMap.set(card.id, candidates.find((c) => c.id === chosenId) ?? candidates[0])
    }
    const discarded = seat.handCards?.splice(0) ?? []
    if (step.bind) ctx.bindings[step.bind] = discarded.map((card) => ({ cardId: card.id, seatId: seat.id }))
    seat.handCount = seat.handCards?.length ?? 0
    const releaseChosen = holdChosenGraveyardReplacements(ctx.turnState, chosenMap, ctx.seats)
    try {
      putCardsIntoGraveyard(seat, discarded, { from: 'hand', seats: ctx.seats, turnState: ctx.turnState })
    } finally {
      releaseChosen()
    }
    for (const card of discarded) {
      markCardDiscardedThisTurn(ctx.turnState, card.id)
      recordP65aTurnEvents(ctx.seats, ctx.turnState, [{ type: 'card-discarded', seatId: seat.id, cardId: card.id }])
      ctx.events.push(tagDiscardEventSourceController({ type: 'card-discarded', seatId: seat.id, cardId: card.id, cardName: card.name,
        causedByOpponent: ctx.stackObject.controllerSeatId !== seat.id }, ctx.stackObject.controllerSeatId))
    }
    return undefined
  },
  describe: () => 'discard a hand',
})

// Put a nontoken creature card from the controller's hand onto the
// battlefield. The card is given (`card`) or comes from a binding (`cardFrom`:
// { value } from chooseOption, or { cardId }); nothing happens if it is no
// longer a creature card in hand.
export const putHandCreatureOntoBattlefield = defineOp({
  op: 'putHandCreatureOntoBattlefield',
  fields: { card: optional(string({ maxLength: 64 })), cardFrom: optional(BINDING_NAME) },
  execute(ctx, step) {
    const bound = step.cardFrom === undefined ? null : ctx.bindings[step.cardFrom]
    const cardId = step.card ?? bound?.cardId ?? bound?.value
    const controller = ctx.seats.find((seat) => seat.id === ctx.stackObject.controllerSeatId && !seat.isEliminated)
    const handIndex = controller?.handCards?.findIndex((card) => card.id === cardId) ?? -1
    const card = handIndex >= 0 ? controller.handCards[handIndex] : null
    if (!card || card.isToken === true || !/\bCreature\b/i.test(card.type_line ?? '')) return undefined
    controller.handCards.splice(handIndex, 1)
    controller.handCount = controller.handCards.length
    card.ownerSeatId ??= controller.id
    card.isFlipped = false
    card.isTransformed = false
    card.rotation = 0
    card.enteredTurnNumber = ctx.turnState.turnNumber
    card.damageMarked = 0
    const position = findAvailableBattlefieldPosition(controller)
    card.x = position.x
    card.y = position.y
    controller.battlefieldCards ??= []
    controller.battlefieldCards.push(card)
    controller.battlefieldCount = controller.battlefieldCards.length
    ctx.events.push({
      type: 'permanent-entered', cardId: card.id, seatId: controller.id,
      ownerSeatId: card.ownerSeatId, name: card.name, typeLine: card.type_line,
      keywords: card.keywords ?? [], tokens: card.tokens ?? [], sourceZone: 'hand',
    })
    return undefined
  },
  describe: () => 'put a creature card from hand onto the battlefield',
})

// Put a permanent card from the player's hand onto the battlefield (applying
// entry replacements and enter-tapped rules), or face down as a manifest.
// The card is given (`card`) or comes from a binding (`cardFrom`); nothing
// happens if it left the hand or can't enter from there.
const tapEnteredPermanent = (ctx, cardId) => {
  const entered = ctx.seats.flatMap((seat) => seat.battlefieldCards ?? []).find((card) => card.id === cardId)
  if (entered) entered.rotation = 90
}
function putOneHandPermanent(ctx, step, cardId) {
    const seat = resolvePlayer(ctx, step.player)
    const handIndex = seat?.handCards?.findIndex((card) => card.id === cardId) ?? -1
    const card = handIndex >= 0 ? seat.handCards[handIndex] : null
    if (!card || isBattlefieldEntryProhibitedFromZone(ctx.seats, card, 'hand')) return undefined
    seat.handCards.splice(handIndex, 1)
    seat.handCount = seat.handCards.length
    card.ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id
    if (step.manifest || step.cloak) {
      const permanent = putFaceDownCardOntoBattlefield(seat, card, step.cloak ? 'cloak' : 'manifest', ctx.turnState)
      seat.battlefieldCount = seat.battlefieldCards.length
      ctx.events.push({ type: 'permanent-entered', cardId: permanent.id, seatId: seat.id,
        cardName: 'Face-down creature', typeLine: 'Creature' })
      if (step.bind) ctx.bindings[step.bind] = [...(Array.isArray(ctx.bindings[step.bind]) ? ctx.bindings[step.bind] : []), { cardId: permanent.id, seatId: seat.id }]
      return undefined
    }
    // A12: "put an Aura card from your hand onto the battlefield attached to it": the Aura enters attached to the first object of
    // `attachTo` (it isn't cast and doesn't target, 303.4f); if it can't legally enchant that object, or the object is gone, it stays
    // in the hand (303.4g).
    const host = step.attachTo === undefined ? null : resolveObjects(ctx, step.attachTo)[0]
    if (step.attachTo !== undefined && (!host || !canAuraEnchantCreature(card, host, seat.id, ctx.seats, ctx.turnState))) {
      seat.handCards.splice(handIndex, 0, card)
      seat.handCount = seat.handCards.length
      return undefined
    }
    const countedCounters = step.plusOneCountersCount === undefined
      || (step.plusOneCountersIf !== undefined && !matchesObject(ctx, card, seat, step.plusOneCountersIf)) ? 0
      : Math.max(0, Math.min(999, evaluateQuantity(ctx, step.plusOneCountersCount)))
    const plannedExtraCounters = (step.extraCounters ?? []).flatMap((entry) => {
      if (entry.if !== undefined && !matchesObject(ctx, card, seat, entry.if)) return []
      const count = Math.max(0, Math.min(999, evaluateQuantity(ctx, entry.count)))
      return count > 0 ? [{ counterType: entry.counterType, amount: count }] : []
    })
    const controller = step.underYourControl ? resolvePlayer(ctx, 'you') ?? seat : seat
    const result = putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, card, ctx.events, 'hand')
    if (!result.ok || !result.entered) {
      seat.handCards.splice(handIndex, 0, card)
      seat.handCount = seat.handCards.length
      return result.ok ? undefined : step.error ?? result.error
    }
    if (host) {
      card.attachedToCardId = host.card.id
      ctx.events.push({ type: 'aura-attached', cardId: card.id, seatId: seat.id, targetCardId: host.card.id })
    }
    if (step.tapped) tapEnteredPermanent(ctx, card.id)
    if (Number.isSafeInteger(step.plusOneCounters) && step.plusOneCounters > 0) {
      applyEntryBloodthirst(card, step.plusOneCounters, seat, ctx.events, ctx.seats, ctx.turnState)
    }
    if (countedCounters > 0) applyEntryBloodthirst(card, countedCounters, seat, ctx.events, ctx.seats, ctx.turnState)
    for (const extra of plannedExtraCounters) {
      const { amount } = replacedCounterAmount(ctx.seats, ctx.turnState, controller, card, extra.counterType, extra.amount, { putterSeatId: controller.id })
      if (amount > 0) adjustPermanentCounterForRules(controller, card, extra.counterType, amount, ctx.events, ctx.turnState)
    }
    bindEnteredPermanent(ctx, step.bind, card.id)
    return undefined
  }

export const putHandPermanent = defineOp({
  op: 'putHandPermanent',
  fields: {
    player: PLAYER_REF,
    card: optional(string({ maxLength: 64 })),
    cardFrom: optional(BINDING_NAME),
    manifest: optional(boolean()),
    cloak: optional(boolean()),
    // XR1: it enters tapped.
    tapped: optional(literal(true)),
    // P2D: enters with this many +1/+1 counters on it.
    plusOneCounters: optional(integer({ min: 1, max: 20 })),
    // A11N: a counted number of +1/+1 counters ("it enters with a number of +1/+1 counters on it equal to the number of lands you control").
    plusOneCountersCount: optional(QUANTITY),
    // A11N: only for a card matching this filter as it is put ("if its mana cost contains {X}").
    plusOneCountersIf: optional(OBJECT_FILTER),
    // TRK P02: conditional typed entry counters ("enters with X +1/+1 counters if it's a creature and X charge counters if it's a Spacecraft").
    extraCounters: optional(arrayOf(object({
      counterType: string({ maxLength: 40 }),
      count: QUANTITY,
      if: optional(OBJECT_FILTER),
    }), { min: 1, max: 4 })),
    // RC2: bind the card put onto the battlefield for later steps.
    bind: optional(BINDING_NAME),
    // A12: an Aura card enters attached to this object.
    attachTo: optional(OBJECT_SET),
    // B23: from another player's hand, under the ability controller's control ("put a creature card from it onto the battlefield under your control").
    underYourControl: optional(literal(true)),
  },
  execute(ctx, step) {
    const bound = step.cardFrom === undefined ? null : ctx.bindings[step.cardFrom]
    // V10G: a binding of several chosen cards ("any number of permanent cards from your hand") puts each in turn.
    const ids = step.card !== undefined ? [step.card] : (Array.isArray(bound) ? bound : [bound]).map((entry) => entry?.cardId ?? entry?.value)
    if (step.bind) ctx.bindings[step.bind] = []
    for (const cardId of ids) {
      const error = putOneHandPermanent(ctx, step, cardId)
      if (error) return error
    }
    return undefined
  },
  describe: () => 'put a permanent card from hand onto the battlefield',
})

// LR3: manifest the top N cards of a player's library (701.40a), one at a
// time: each is put onto the battlefield face down as a 2/2 creature. A card
// that can't enter the battlefield from the library stays on top, and no more
// are manifested. `bind` names the manifested permanents for later steps
// ("then put two +1/+1 counters on it").
export const manifestTop = defineOp({
  op: 'manifestTop',
  fields: { player: PLAYER_REF, controller: optional(PLAYER_REF), cloak: optional(literal(true)),
    count: optional(QUANTITY), bind: optional(BINDING_NAME) },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.player)
    const controller = step.controller === undefined ? seat : resolvePlayer(ctx, step.controller)
    const manifested = []
    if (step.bind) ctx.bindings[step.bind] = manifested
    if (!seat || !controller || !Array.isArray(seat.mainDeck) || !Array.isArray(controller.battlefieldCards)) return undefined
    const count = step.count === undefined ? 1 : Math.max(0, Math.min(100, evaluateQuantity(ctx, step.count)))
    for (let index = 0; index < count && seat.mainDeck.length > 0; index += 1) {
      const card = seat.mainDeck.at(-1)
      if (isBattlefieldEntryProhibitedFromZone(ctx.seats, card, 'library')) break
      seat.mainDeck.pop()
      card.ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id
      seat.deckCount = seat.mainDeck.length
      const permanent = putFaceDownCardOntoBattlefield(controller, card, step.cloak === true ? 'cloak' : 'manifest', ctx.turnState)
      controller.battlefieldCount = controller.battlefieldCards.length
      ctx.events.push({ type: 'permanent-entered', cardId: permanent.id, seatId: controller.id,
        cardName: 'Face-down creature', typeLine: 'Creature' })
      manifested.push({ cardId: permanent.id, seatId: controller.id })
    }
    return undefined
  },
  describe: () => 'manifest the top cards of a library',
})

export const castCreatureFaceDown = defineOp({
  op: 'castCreatureFaceDown',
  // No `card` (an optional choice that was skipped): nothing happens.
  fields: { card: optional(string({ maxLength: 64 })), xValue: optional(integer({ min: 0, max: 99 })) },
  execute(ctx, step) {
    const controller = ctx.seats.find((seat) => seat.id === ctx.stackObject.controllerSeatId)
    const hand = controller?.handCards
    const index = hand?.findIndex((item) => item.id === step.card) ?? -1
    const card = index >= 0 ? hand[index] : null
    const xValue = step.xValue ?? ctx.stackObject.xValue
    if (!controller || !card || !/\bCreature\b/i.test((card.type_line ?? '').split('//', 1)[0])
      || !Number.isSafeInteger(xValue) || Number(card.cmc ?? 0) > xValue
      || isBattlefieldEntryProhibitedFromZone(ctx.seats, card, 'hand')) return undefined
    hand.splice(index, 1)
    controller.handCount = hand.length
    const spell = {
      id: randomUUID(), kind: 'spell', controllerSeatId: controller.id,
      ownerSeatId: Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : controller.id,
      sourceCardId: card.id, cardSnapshot: structuredClone(card),
      label: 'Face-down creature spell', permanentType: 'creature',
      morphCast: true, illusionaryMaskCast: true, sourceZone: 'hand',
      targets: [], instructions: [],
    }
    ctx.turnState.stack ??= []
    ctx.turnState.stack.push(spell)
    ctx.events.push({
      type: 'spell-cast', cardId: card.id, cardName: 'Face-down card',
      typeLine: 'Creature', spellType: 'Creature', spellColors: [],
      spellIsColorless: true, seatId: controller.id, sourceZone: 'hand',
      manaValue: 0, stackObjectId: spell.id, stackObjectSnapshot: structuredClone(spell),
      faceDownCast: true,
    })
    return undefined
  },
  describe: () => 'cast a creature face down',
})

// Move the chosen cards (`cards`, a binding) from a player's hand into their
// owner's exile, or onto the top of their owner's library with the binding's
// first card on top (H1: "target opponent exiles a card from their hand",
// "puts two cards from their hand on top of their library in any order").
export const moveHandCards = defineOp({
  op: 'moveHandCards',
  // LR5: 'libraryBottom' too; in either library position the first card ends
  // on top or on the very bottom.
  // S7M: `exiledWith`: the cards exiled are linked to the source ("each player returns the cards they own exiled with it").
  // B6: `libraryDepth`: with 'libraryTop', beneath that many cards of the library ("third from the top": 2).
  fields: { cards: BINDING_NAME, to: literal('exile', 'libraryTop', 'libraryBottom'), exiledWith: optional(literal(true)),
    libraryDepth: optional(integer({ min: 1, max: 99 })) },
  execute(ctx, step) {
    const bound = ctx.bindings[step.cards]
    const ids = (Array.isArray(bound) ? bound : bound ? [bound] : []).map((entry) => entry?.cardId).filter((id) => typeof id === 'string')
    for (const cardId of step.to === 'exile' ? ids : [...ids].reverse()) {
      const holder = ctx.seats.find((seat) => seat.handCards?.some((card) => card.id === cardId))
      const card = holder?.handCards.find((item) => item.id === cardId)
      if (!holder || !card) continue
      const ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : holder.id
      const payload = { id: cardId, sourceZone: 'hand', sourceSeatId: holder.id, targetSeatId: ownerSeatId }
      const moved = step.to === 'exile' ? moveCardToExile(ctx.seats, payload)
        : moveCardToLibrary(ctx.seats, { ...payload, position: step.to === 'libraryBottom' ? 'bottom' : 'top' })
      if (!moved.ok) return step.error ?? moved.error
      if (step.libraryDepth !== undefined && step.to === 'libraryTop') {
        const library = ctx.seats.find((seat) => seat.id === ownerSeatId)?.mainDeck ?? []
        const index = library.findIndex((item) => item.id === cardId)
        if (index >= 0) library.splice(Math.max(0, library.length - 1 - step.libraryDepth), 0, ...library.splice(index, 1))
      }
      if (step.exiledWith && step.to === 'exile') {
        const exiled = ctx.seats.find((seat) => seat.id === ownerSeatId)?.exileCards?.find((item) => item.id === cardId)
        if (exiled) linkExiledCard(exiled, ctx.stackObject)
      }
      ctx.events.push(step.to === 'exile'
        ? { type: 'card-exiled', seatId: holder.id, cardId, cardName: card.name }
        : { type: 'card-moved', cardId, cardName: card.name, ownerSeatId, from: 'hand', to: step.to })
    }
    return undefined
  },
  describe: (step) => step.to === 'exile' ? 'exile cards from a hand'
    : `put cards from a hand on the ${step.to === 'libraryBottom' ? 'bottom' : 'top'} of a library`,
})
