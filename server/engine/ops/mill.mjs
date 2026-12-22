// Milling cards from the top of players' libraries.

import { randomUUID } from 'node:crypto'
import { millForRules, milledCardsShareColor, millWithPlayPermissionForRules } from '../../rules-state/rules-mill.mjs'
import {
  collectGraveyardEntryCandidates,
  graveyardMoveReplacementChoice,
  holdChosenGraveyardReplacements,
} from '../../rules-state/graveyard-moves.mjs'
import { cardHasRule, getMillReplacementBonus } from '../../card-rules.mjs'
import { abilityLoss, deriveCardCharacteristics } from '../../rules-characteristics.mjs'
import { getOpponentMillMultiplier } from '../domains/zone-and-target-rules.mjs'
import { paidCardTypes } from '../object-characteristics.mjs'
import { QUANTITY, evaluateQuantity } from '../quantities.mjs'
import { BINDING_NAME, PLAYER_REF, PLAYER_SET, resolvePlayer, resolvePlayers } from '../refs.mjs'
import { boolean, literal, optional } from '../schema.mjs'
import { defineOp } from './define.mjs'

// Each player mills `amount` cards (evaluated per player; `subject` is that
// player). A count that is not a positive integer mills nothing. With
// `repeatWhileMilledCardsShareColor`, the player mills again (re-evaluating
// the amount) while two cards milled by the last repetition share a color.
export const mill = defineOp({
  op: 'mill',
  decides: true,
  fields: {
    players: PLAYER_SET,
    amount: QUANTITY,
    repeatWhileMilledCardsShareColor: optional(boolean()),
    // B26: only nonland milled cards count for the repeat ("if two nonland cards that share a color were milled this way").
    repeatNonlandOnly: optional(literal(true)),
    eventCardOrder: optional(literal('bottomFirst')),
    reportAmount: optional(boolean()),
    // Bind the milled cards ({ cardId, seatId } entries).
    bind: optional(BINDING_NAME),
  },
  execute(ctx, step, resume = {}) {
    const millOrderBySeat = resume?.state?.millOrderBySeat ? { ...resume.state.millOrderBySeat } : {}
    const players = resolvePlayers(ctx, step.players)
    if (resume?.state?.askingSeatId !== undefined) {
      const val = resume.answer?.value ?? resume.answer?.selectedValues?.[0]
      millOrderBySeat[resume.state.askingSeatId] = val === 'addFirst' ? 'addFirst' : 'doubleFirst'
    }
    const chosenByCardId = resume?.state?.chosenByCardId ? { ...resume.state.chosenByCardId } : {}
    if (resume?.state?.askingReplCardId && Array.isArray(resume.answer?.cardIds) && resume.answer.cardIds.length > 0) {
      chosenByCardId[resume.state.askingReplCardId] = resume.answer.cardIds[0]
    }
    const startPlayerIndex = resume?.state?.playerIndex ?? 0
    const boundEntries = Array.isArray(resume?.state?.boundEntries) ? [...resume.state.boundEntries] : []
    // CR 616.1: If both a mill multiplier (Bruvac) and an additive mill replacement
    // (The Water Crystal) apply to a milling player, let the affected player choose order.
    if (resume?.state?.playerIndex === undefined) {
      for (const seat of players) {
        if (millOrderBySeat[seat.id] !== undefined) continue
        const amount = evaluateQuantity({ ...ctx, subject: seat }, step.amount)
        if (!Number.isSafeInteger(amount) || amount <= 0) continue
        const bonus = getMillReplacementBonus(ctx.seats, seat.id)
        const mult = getOpponentMillMultiplier(ctx.seats, ctx.turnState, seat.id, cardHasRule, abilityLoss)
        if (bonus > 0 && mult > 1) {
          return {
            decision: {
              type: 'chooseOption',
              chooserSeatId: seat.id,
              prompt: `Choose the order of mill replacement effects (base ${amount}, +${bonus}, ×${mult}).`,
              options: [
                { value: 'doubleFirst', label: `Multiply first then add (${amount * mult + bonus} cards)` },
                { value: 'addFirst', label: `Add first then multiply (${(amount + bonus) * mult} cards)` },
              ],
            },
            state: { askingSeatId: seat.id, millOrderBySeat },
          }
        }
      }
    }
    for (let pIndex = startPlayerIndex; pIndex < players.length; pIndex += 1) {
      const seat = players[pIndex]
      if (!Array.isArray(seat.mainDeck) || !Array.isArray(seat.graveyardCards)) {
        return step.error ?? 'The player library or graveyard is unavailable.'
      }
      for (;;) {
        const amount = evaluateQuantity({ ...ctx, subject: seat }, step.amount)
        const baseCount = Number.isSafeInteger(amount) ? amount : 0
        const bonus = getMillReplacementBonus(ctx.seats, seat.id)
        const mult = getOpponentMillMultiplier(ctx.seats, ctx.turnState, seat.id, cardHasRule, abilityLoss)
        const total = baseCount > 0
          ? (millOrderBySeat[seat.id] === 'addFirst'
            ? Math.min(999, (baseCount + bonus) * mult)
            : Math.min(999, baseCount * mult + bonus))
          : 0
        const countToMill = Math.min(total, seat.mainDeck.length)
        const topCards = countToMill > 0
          ? seat.mainDeck.slice(seat.mainDeck.length - countToMill).reverse()
          : []
        for (const card of topCards) {
          if (typeof card.id !== 'string' || !card.id) card.id = randomUUID()
        }
        // CR 616.1: probe non-commuting graveyard-entry replacements for cards about to be milled.
        for (const card of topCards) {
          if (chosenByCardId[card.id] !== undefined) continue
          const pending = graveyardMoveReplacementChoice(ctx.seats, ctx.turnState, card, 'library', { seat })
          if (pending) {
            return {
              decision: {
                type: 'orderObjects',
                chooserSeatId: pending.chooserSeatId,
                prompt: 'Choose the order to apply these replacement effects.',
                options: pending.options,
              },
              state: {
                millOrderBySeat,
                playerIndex: pIndex,
                boundEntries,
                askingReplCardId: card.id,
                chosenByCardId,
              },
            }
          }
        }
        const chosenMap = new Map()
        for (const card of topCards) {
          const chosenId = chosenByCardId[card.id]
          if (chosenId === undefined) continue
          const candidates = collectGraveyardEntryCandidates(ctx.seats, ctx.turnState, card, 'library')
          if (candidates.length > 0) chosenMap.set(card.id, candidates.find((c) => c.id === chosenId) ?? candidates[0])
        }
        const graveyardBefore = new Set(seat.graveyardCards)
        const releaseChosen = holdChosenGraveyardReplacements(ctx.turnState, chosenMap, ctx.seats)
        let milled
        try {
          milled = millForRules(ctx.seats, seat, baseCount, ctx.events, {
            turnState: ctx.turnState,
            millOrder: millOrderBySeat[seat.id],
          })
        } finally {
          releaseChosen()
        }
        for (const card of topCards) delete chosenByCardId[card.id]
        if (!milled.ok) return milled.error ?? step.error ?? 'The card could not be milled.'
        if (milled.milledCards.length > 0) {
          const event = ctx.events.at(-1)
          if (event?.type === 'cards-milled') {
            if (Number.isSafeInteger(ctx.stackObject?.controllerSeatId)) {
              Object.defineProperty(event, 'milledBySeatId', {
                value: ctx.stackObject.controllerSeatId,
                enumerable: false,
                configurable: true,
              })
            }
            if (step.eventCardOrder === 'bottomFirst') {
              event.cardIds.reverse()
              const addedToGraveyard = seat.graveyardCards.filter((card) => !graveyardBefore.has(card))
              const byLegacyOrder = milled.milledCards.slice().reverse()
                .filter((card) => addedToGraveyard.includes(card))
              const otherNewCards = addedToGraveyard.filter((card) => !byLegacyOrder.includes(card))
              seat.graveyardCards = [
                ...seat.graveyardCards.filter((card) => graveyardBefore.has(card)),
                ...byLegacyOrder,
                ...otherNewCards,
              ]
              seat.graveyardCount = seat.graveyardCards.length
            }
            if (step.reportAmount) event.amount = milled.milledCards.length
          }
        }
        if (step.bind) {
          boundEntries.push(...milled.milledCards.map((card) => ({ cardId: card.id, seatId: seat.id })))
        }
        const counted = step.repeatNonlandOnly === true
          ? milled.milledCards.filter((card) => !paidCardTypes(card).includes('Land'))
          : milled.milledCards
        if (step.repeatWhileMilledCardsShareColor !== true || counted.length < 2
          || !milledCardsShareColor(counted.map((card) => ({
            colors: deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState).colors }))) || seat.mainDeck.length === 0) break
      }
    }
    if (step.bind) ctx.bindings[step.bind] = boundEntries
    return undefined
  },
  describe: () => 'mill',
})

export const millWithPlayPermission = defineOp({
  op: 'millWithPlayPermission',
  fields: { player: PLAYER_REF },
  execute: (ctx, step) => (() => { const error = millWithPlayPermissionForRules(ctx.seats, ctx.turnState, ctx.stackObject, { seatId: resolvePlayer(ctx, step.player)?.id ?? -1 }, ctx.events); return error ? step.error ?? error : undefined })(),
  describe: () => 'mill with permission to play',
})
