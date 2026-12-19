// Comprehensive Rules domain effect operations: players-life-turn.

import { getPlayerStatics } from '../../../card-rules.mjs'
import { findBattlefieldCard } from '../../../rules-characteristics.mjs'
import { getManaPayment, spendManaPayment } from '../../../rules-mana.mjs'
import { putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import {
  adjustPermanentCounterForRules,
  canSacrificePermanentForRules,
  getRuntimeArray,
  sacrificePermanentForRules,
} from '../../../rules-state.mjs'
import { putCardIntoGraveyard } from '../../../rules-state/graveyard-moves.mjs'
import { adjustPermanentCounter, getCounterAmount } from '../../../rules-state/rules-counters.mjs'
import { toReplacementEffects } from '../../abilities.mjs'
import { createDelayedTrigger } from '../../delayed.mjs'
import { permanentCombatActivitySinceUpkeep } from '../../domains/trigger-and-counter-statics.mjs'
import { incrementAbilityResolutionCountThisTurn } from '../../domains/turn-event-tracking.mjs'
import { BINDING_NAME, liveSourceEntry, PLAYER_REF, resolvePlayer } from '../../refs.mjs'
import { arrayOf, boolean, integer, literal, optional, string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import { getSourceExits, getSourceLki, readBoundCardIds } from './op-context-helpers.mjs'
import { pushContinuous } from './op-continuous-helpers.mjs'
import { randomUUID } from 'node:crypto'

function nextLifeAssignment(ctx, state) {
  if (state.remainingSeatIds.length === 1) {
    state.assignments.push({ seatId: state.remainingSeatIds[0], newLifeTotal: state.remainingTotals[0] })
    for (const { seatId, newLifeTotal } of state.assignments) {
      const seat = ctx.seats.find((s) => s.id === seatId && !s.isEliminated)
      if (!seat || !Number.isSafeInteger(seat.lifeTotal)) continue
      const delta = newLifeTotal - seat.lifeTotal
      if (delta === 0) continue
      const statics = getPlayerStatics(ctx.seats, ctx.turnState, seat.id)
      if (delta > 0 && statics.cantGainLife) continue
      if (delta < 0 && statics.cantLoseLife) continue
      seat.lifeTotal = newLifeTotal
      ctx.events.push({ type: 'life-changed', seatId: seat.id, delta })
    }
    return undefined
  }
  const seatId = state.remainingSeatIds[0]
  const seat = ctx.seats.find((s) => s.id === seatId)
  return {
    decision: {
      type: 'chooseOption',
      chooserSeatId: ctx.stackObject.controllerSeatId,
      prompt: `Choose the new life total for ${seat?.playerName ?? `Player ${seatId}`}.`,
      options: state.remainingTotals.map((total, idx) => ({ value: String(idx), label: `${total} life` })),
    },
    state,
  }
}

// ---------------------------------------------------------------------------
// 6. Rose Room Treasurer (#16) & Ms. Bumbleflower (#83): Resolution counter + optional X pay reflexive trigger.
// ---------------------------------------------------------------------------
const p64aCountResolutionThisTurn = defineOp({
  op: 'p64aCountResolutionThisTurn',
  fields: {
    abilityKey: string({ maxLength: 60 }),
    bind: BINDING_NAME,
  },
  execute(ctx, step) {
    const srcId = ctx.stackObject.sourceCardId
    const exits = getSourceExits(ctx)
    const count = incrementAbilityResolutionCountThisTurn(ctx.turnState, srcId, exits, step.abilityKey)
    ctx.bindings[step.bind] = { value: count }
    return undefined
  },
})

// ============================================================================
// #27 All Hallow's Eve: At the beginning of your upkeep, if this card is exiled
//     with a scream counter on it, remove a scream counter from it. If there are
//     no more scream counters on it, put it into your graveyard and each player
//     returns all creature cards from their graveyard to the battlefield.
// ============================================================================
const p65aAllHallowsEveUpkeep = defineOp({
  op: 'p65aAllHallowsEveUpkeep',
  fields: {},
  execute(ctx) {
    const srcId = ctx.stackObject.sourceCardId
    let ownerSeat = null
    let card = null
    for (const s of ctx.seats) {
      const hit = (s.exileCards ?? []).find((c) => c.id === srcId)
      if (hit) { ownerSeat = s; card = hit; break }
    }
    if (!card || !ownerSeat) return undefined
    const screams = getCounterAmount(card, 'scream')
    if (screams <= 0) return undefined
    adjustPermanentCounter(card, 'scream', -1)
    if (getCounterAmount(card, 'scream') > 0) return undefined

    // Put All Hallow's Eve into its owner's graveyard.
    const idx = ownerSeat.exileCards.indexOf(card)
    if (idx >= 0) {
      ownerSeat.exileCards.splice(idx, 1)
      ownerSeat.exileCount = ownerSeat.exileCards.length
      putCardIntoGraveyard(ownerSeat, card, { from: 'exile', seats: ctx.seats, turnState: ctx.turnState, events: ctx.events })
    }

    // Each player returns all creature cards from their graveyard to the battlefield.
    for (const seat of ctx.seats) {
      if (seat.isEliminated) continue
      const toReturn = (seat.graveyardCards ?? []).filter((c) => /\bCreature\b/i.test(String(c?.type_line ?? '')))
      for (const c of toReturn) {
        const gIdx = seat.graveyardCards.indexOf(c)
        if (gIdx < 0) continue
        seat.graveyardCards.splice(gIdx, 1)
        seat.graveyardCount = seat.graveyardCards.length
        putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, seat, c, ctx.events, 'graveyard')
      }
    }
    return undefined
  },
})

// ============================================================================
// #89 Celestial Convergence: Remove an omen counter. If there are no omen
//     counters on it, the player with the highest life total wins the game.
//     If two or more players are tied for highest life total, the game is a draw.
// ============================================================================
const p65aCelestialConvergenceUpkeep = defineOp({
  op: 'p65aCelestialConvergenceUpkeep',
  fields: {},
  execute(ctx) {
    const live = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    if (!live) return undefined
    if (getCounterAmount(live.card, 'omen') > 0) {
      adjustPermanentCounterForRules(live.seat, live.card, 'omen', -1, ctx.events, ctx.turnState)
    }
    if (getCounterAmount(live.card, 'omen') > 0) return undefined

    const alive = ctx.seats.filter((s) => !s.isEliminated)
    if (alive.length === 0) return undefined
    const lifeOf = (s) => (Number.isSafeInteger(s.lifeTotal) ? s.lifeTotal : (Number.isSafeInteger(s.life) ? s.life : 0))
    const maxLife = Math.max(...alive.map(lifeOf))
    const leaders = alive.filter((s) => lifeOf(s) === maxLife)
    if (leaders.length >= 2) {
      ctx.turnState.gameOver = true
      ctx.turnState.winnerSeatId = null
      ctx.turnState.gameDrawn = true
      for (const s of ctx.seats) delete s.pendingLossReason
      Object.assign(ctx.turnState, { activeSeatId: null, step: null, prioritySeatId: null, passedPrioritySeatIds: [], stack: [] })
      ctx.events.push({ type: 'game-drawn' })
    } else if (leaders.length === 1) {
      ctx.turnState.gameOver = true
      ctx.turnState.winnerSeatId = leaders[0].id
      Object.assign(ctx.turnState, { activeSeatId: null, step: null, prioritySeatId: null, passedPrioritySeatIds: [], stack: [] })
      ctx.events.push({ type: 'game-won', seatId: leaders[0].id })
    }
    return undefined
  },
})

// ============================================================================
// #46 Valkyrie's Call: Return died nontoken non-Angel card to the battlefield
//     under its owner's control with a +1/+1 counter on it. It has flying and
//     is an Angel in addition to its other types.
// ============================================================================
const p65aValkyriesCallReturn = defineOp({
  op: 'p65aValkyriesCallReturn',
  fields: { cardFrom: BINDING_NAME },
  execute(ctx, step) {
    const bound = [ctx.bindings?.[step.cardFrom]].flat()[0]
    const cardId = bound?.cardId ?? ctx.stackObject.eventCardId
    if (typeof cardId !== 'string') return undefined
    let holderSeat = null
    let gyCard = null
    for (const s of ctx.seats) {
      const idx = (s.graveyardCards ?? []).findIndex((c) => c.id === cardId)
      if (idx >= 0) {
        holderSeat = s
        gyCard = s.graveyardCards[idx]
        break
      }
    }
    if (!holderSeat || !gyCard) return undefined
    const ownerSeatId = gyCard.ownerSeatId ?? holderSeat.id
    const ownerSeat = ctx.seats.find((s) => s.id === ownerSeatId && !s.isEliminated) ?? holderSeat
    const gIdx = holderSeat.graveyardCards.indexOf(gyCard)
    if (gIdx < 0) return undefined
    holderSeat.graveyardCards.splice(gIdx, 1)
    holderSeat.graveyardCount = holderSeat.graveyardCards.length

    putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, ownerSeat, gyCard, ctx.events, 'graveyard')
    const live = findBattlefieldCard(ctx.seats, gyCard.id)
    if (live) {
      adjustPermanentCounter(live.card, '+1/+1', 1)
      const exits = live.card.battlefieldExits ?? 0
      pushContinuous(ctx, {
        targetCardId: live.card.id,
        targetExits: exits,
        duration: 'permanent',
        layer: 'ability',
        operation: { type: 'addKeyword', keyword: 'Flying' },
      })
      pushContinuous(ctx, {
        targetCardId: live.card.id,
        targetExits: exits,
        duration: 'permanent',
        layer: 'type',
        operation: { type: 'addSubtype', subtype: 'Angel' },
      })
    }
    return undefined
  },
})

// ============================================================================
// #85 Shape of the Wiitigo & #88 Wiitigo: Upkeep counter adjustment based on
//     combat activity since controller's last upkeep.
// ============================================================================
const p65aWiitigoUpkeep = defineOp({
  op: 'p65aWiitigoUpkeep',
  fields: {
    mode: literal('attackedOrBlocked', 'blockedOrWasBlocked'),
    onEnchanted: optional(boolean()),
  },
  execute(ctx, step) {
    const src = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    if (!src) return undefined
    const targetEntry = step.onEnchanted === true
      ? (typeof src.card.attachedToCardId === 'string' ? findBattlefieldCard(ctx.seats, src.card.attachedToCardId) : null)
      : src
    if (!targetEntry) return undefined
    const active = permanentCombatActivitySinceUpkeep(ctx.turnState, targetEntry.card, ctx.stackObject.controllerSeatId, step.mode)
    if (active) {
      adjustPermanentCounterForRules(targetEntry.seat, targetEntry.card, '+1/+1', 1, ctx.events, ctx.turnState)
    } else if (getCounterAmount(targetEntry.card, '+1/+1') > 0) {
      adjustPermanentCounterForRules(targetEntry.seat, targetEntry.card, '+1/+1', -1, ctx.events, ctx.turnState)
    }
    return undefined
  },
})

// ---------------------------------------------------------------------------
// 37. General small helpers for P6.5F programs (counts, player checks, GY checks, cast-from-GY entry counter)
// ---------------------------------------------------------------------------
const p65fBindTargetOpponents = defineOp({
  op: 'p65fBindTargetOpponents',
  fields: {
    seatIds: optional(arrayOf(integer(), { min: 0, max: 20 })),
    bind: BINDING_NAME,
  },
  execute(ctx, step) {
    const rawIds = Array.isArray(step.seatIds) ? step.seatIds
      : Array.isArray(ctx.instruction?.targetSeatIds) ? ctx.instruction.targetSeatIds
        : (Array.isArray(ctx.stackObject?.targets)
          ? ctx.stackObject.targets.map((t) => t?.seatId).filter((id) => Number.isSafeInteger(id))
          : [])
    ctx.bindings[step.bind] = rawIds.map((seatId) => ({ seatId }))
    return undefined
  },
  describe: () => 'bind targeted opponents',
})

export const redistributeLifeTotals = defineOp({
  op: 'redistributeLifeTotals',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const liveSeats = ctx.seats.filter((seat) => !seat.isEliminated && Number.isSafeInteger(seat.lifeTotal))
    if (liveSeats.length < 2) return undefined
    const state = resume.state ? structuredClone(resume.state) : { phase: 'selectPlayers' }
    if (state.phase === 'selectPlayers' && !resume.state) {
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: ctx.stackObject.controllerSeatId,
          prompt: 'Choose how many players to redistribute life totals among (or assign directly).',
          options: [
            { value: 'all', label: `All ${liveSeats.length} players` },
            { value: 'none', label: 'None (0 players)' },
          ],
        },
        state: { phase: 'selectPlayers' },
      }
    }
    if (state.phase === 'selectPlayers') {
      if (resume.answer?.value === 'none') return undefined
      const selectedSeatIds = liveSeats.map((s) => s.id)
      const pool = liveSeats.map((s) => s.lifeTotal)
      const nextState = { phase: 'assign', remainingSeatIds: selectedSeatIds, remainingTotals: pool, assignments: [] }
      return nextLifeAssignment(ctx, nextState)
    }
    if (state.phase === 'assign') {
      const chosenIdx = Number(resume.answer?.value)
      const seatId = state.remainingSeatIds.shift()
      if (Number.isSafeInteger(chosenIdx) && chosenIdx >= 0 && chosenIdx < state.remainingTotals.length) {
        const [total] = state.remainingTotals.splice(chosenIdx, 1)
        state.assignments.push({ seatId, newLifeTotal: total })
      }
      return nextLifeAssignment(ctx, state)
    }
    return undefined
  },
  describe: () => 'redistribute life totals',
})

export const setChosenOpponent = defineOp({
  op: 'setChosenOpponent',
  fields: {
    player: PLAYER_REF,
  },
  execute(ctx, step) {
    const sourceEntry = liveSourceEntry(ctx)
    if (!sourceEntry) return undefined
    const player = resolvePlayer(ctx, step.player)
    if (!player) return undefined
    sourceEntry.card.chosenOpponentSeatId = player.id
    return undefined
  },
  describe: () => 'record the chosen opponent on the source',
})

// ============================================================================
// 14. Winter's Chill (#73): For each targeted attacking creature, controller pays 0, 1, or 2
// ============================================================================
export const wintersChillPayment = defineOp({
  op: 'wintersChillPayment',
  decides: true,
  fields: {},
  execute(ctx, step, resume = {}) {
    let state = resume.state
    if (!state) {
      const ids = [...new Set([
        ...(Array.isArray(ctx.instruction?.targetCardIds) ? ctx.instruction.targetCardIds : []),
        ...(Array.isArray(ctx.stackObject.targetCardIds) ? ctx.stackObject.targetCardIds : []),
        ...(ctx.stackObject.targets ?? []).map((t) => t?.cardId),
      ].filter((id) => typeof id === 'string'))]
      if (ids.length === 0) return undefined
      state = { ids, idx: 0 }
    } else if (state.askingCardId) {
      const found = findBattlefieldCard(ctx.seats, state.askingCardId)
      const choice = resume.answer?.value
      if (found) {
        const ctrl = found.seat
        let paid = 0
        if (choice === 'pay2') {
          const p2 = getManaPayment(ctrl, { generic: 2 }, undefined, false, false, ctx.seats)
          if (p2) { spendManaPayment(ctrl, p2); paid = 2 }
        } else if (choice === 'pay1') {
          const p1 = getManaPayment(ctrl, { generic: 1 }, undefined, false, false, ctx.seats)
          if (p1) { spendManaPayment(ctrl, p1); paid = 1 }
        }
        if (paid === 0) {
          // Destroy that creature at end of combat (CR 400.7 exits-checked)
          createDelayedTrigger(ctx, {
            when: { events: ['end-of-combat-step'], card: { cardId: found.card.id } },
            eventBindings: { chilled: 'eventCard' },
            expires: 'endOfTurn',
            label: "Winter's Chill: destroy creature at end of combat.",
            program: [
              { op: 'destroy', objects: { binding: 'chilled' } },
            ],
          })
        } else if (paid === 1) {
          // Prevent all combat damage that would be dealt to and dealt by that creature this combat
          const [basePrevent] = toReplacementEffects([{
            eventType: 'damage',
            condition: { combatDamage: true },
            modification: { type: 'prevent' },
          }])
          const repls = getRuntimeArray(ctx.turnState, 'replacementEffects')
          const cardId = found.card.id
          repls.push(
            {
              ...structuredClone(basePrevent),
              id: randomUUID(),
              duration: 'untilEndOfTurn',
              damageSourceCardId: cardId,
              boundCardId: cardId,
              controllerSeatId: ctx.stackObject.controllerSeatId,
            },
            {
              ...structuredClone(basePrevent),
              id: randomUUID(),
              duration: 'untilEndOfTurn',
              targetCardId: cardId,
              controllerSeatId: ctx.stackObject.controllerSeatId,
            },
          )
        }
      }
      state = { ids: state.ids, idx: state.idx + 1 }
    }

    while (state.idx < state.ids.length) {
      const cardId = state.ids[state.idx]
      const found = findBattlefieldCard(ctx.seats, cardId)
      if (!found) {
        state = { ids: state.ids, idx: state.idx + 1 }
        continue
      }
      const ctrl = found.seat
      const canPay1 = Boolean(getManaPayment(ctrl, { generic: 1 }, undefined, false, false, ctx.seats))
      const canPay2 = Boolean(getManaPayment(ctrl, { generic: 2 }, undefined, false, false, ctx.seats))
      const options = [{ value: 'pay0', label: "Don't pay (destroy at end of combat)" }]
      if (canPay1) options.push({ value: 'pay1', label: 'Pay {1} (prevent all combat damage to/by it)' })
      if (canPay2) options.push({ value: 'pay2', label: 'Pay {2}' })
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: ctrl.id,
          prompt: `Winter's Chill: pay {1} or {2} for ${found.card.name}?`,
          options,
        },
        state: { ids: state.ids, idx: state.idx, askingCardId: cardId },
      }
    }
    return undefined
  },
  describe: () => 'for each targeted creature, let its controller pay {1} or {2}',
})

export const PLAYERS_LIFE_TURN_OPS = [
  p64aCountResolutionThisTurn,
  p65aAllHallowsEveUpkeep,
  p65aCelestialConvergenceUpkeep,
  p65aValkyriesCallReturn,
  p65aWiitigoUpkeep,
  p65fBindTargetOpponents,
  redistributeLifeTotals,
  setChosenOpponent,
  wintersChillPayment,
]
