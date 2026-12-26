// Discarding chosen or random cards and full hands (including simultaneous APNAP discard and graveyard-entry ordering).

import { getCardRuleDefinition } from '../../card-rules.mjs'
import { markCardDiscardedThisTurn } from '../../rules-state.mjs'
import {
  collectGraveyardEntryCandidates,
  graveyardMoveReplacementChoice,
  holdChosenGraveyardReplacements,
  putCardsIntoGraveyard,
} from '../../rules-state/graveyard-moves.mjs'
import { canReplaceDiscardWithLibraryTop, discardFromHandForRules } from '../../rules-state/rules-discard.mjs'
import { cardHasEffectiveMadness, exileCardForMadness } from '../domains/casting-and-spells.mjs'
import { opponentsProhibitDiscardOrSacrifice } from '../domains/planeswalkers-and-loyalty.mjs'
import { recordP65aTurnEvents } from '../domains/trigger-and-counter-statics.mjs'
import { tagDiscardEventSourceController } from '../domains/zone-and-target-rules.mjs'
import { OBJECT_FILTER, matchesObject } from '../filters.mjs'
import { QUANTITY, evaluateQuantity } from '../quantities.mjs'
import { randomInt } from '../random.mjs'
import { BINDING_NAME, PLAYER_REF, PLAYER_SET, resolvePlayer, resolvePlayers, setInTurnOrder } from '../refs.mjs'
import { boolean, json, literal, object, optional, string } from '../schema.mjs'
import { defineOp } from './define.mjs'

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
        const card = choices[randomInt(choices.length)]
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
        || (step.stopIfNonland && !/\bLand\b/i.test(card.type_line ?? ''))
        || (step.stopIfArtifact && /\bArtifact\b/i.test(card.type_line ?? ''))) {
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
        const card = choices[randomInt(choices.length)]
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
    if (!seat
      || opponentsProhibitDiscardOrSacrifice(ctx.seats, ctx.turnState, seat.id, ctx.stackObject.controllerSeatId, getCardRuleDefinition)) {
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
    const nonMadnessDiscarded = []
    const madnessByCardId = new Map()
    for (const card of discarded) {
      if (cardHasEffectiveMadness(ctx.seats, ctx.turnState, seat, card)) {
        madnessByCardId.set(card.id, exileCardForMadness(ctx.seats, seat, card))
      } else {
        nonMadnessDiscarded.push(card)
      }
    }
    if (nonMadnessDiscarded.length > 0) {
      const releaseChosen = holdChosenGraveyardReplacements(ctx.turnState, chosenMap, ctx.seats)
      try {
        putCardsIntoGraveyard(seat, nonMadnessDiscarded, { from: 'hand', seats: ctx.seats, turnState: ctx.turnState })
      } finally {
        releaseChosen()
      }
    }
    for (const card of discarded) {
      const madnessExile = madnessByCardId.get(card.id)
      markCardDiscardedThisTurn(ctx.turnState, card.id)
      recordP65aTurnEvents(ctx.seats, ctx.turnState, [{ type: 'card-discarded', seatId: seat.id, cardId: card.id }])
      ctx.events.push(tagDiscardEventSourceController({
        type: 'card-discarded',
        seatId: seat.id,
        cardId: card.id,
        cardName: card.name,
        causedByOpponent: ctx.stackObject.controllerSeatId !== seat.id,
        ...(madnessExile?.madnessEventFields ?? {}),
      }, ctx.stackObject.controllerSeatId, ctx.turnState))
    }
    return undefined
  },
  describe: () => 'discard a hand',
})

