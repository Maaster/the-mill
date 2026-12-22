// Turn scheduling, designations (monarch, initiative, speed, day/night), player turn control, and end-game operations.

import { randomUUID } from 'node:crypto'
import { applyDayNightToPermanents } from '../../faces/transform.mjs'
import { getPlayerStatics } from '../../card-rules.mjs'
import { moveCardToExile } from '../../table/card-movement.mjs'
import { addPlayerEffect } from '../../rules-state/player-effects.mjs'
import { getRuntimeArray, MAX_SPEED } from '../../rules-state.mjs'
import { noteMonarchChange } from '../cycling-and-designations.mjs'
import { queueExtraCombatSpec } from '../domains/combat-runtime.mjs'
import { cantBecomeMonarch } from '../player-and-venture-rules.mjs'
import { QUANTITY, evaluateQuantity } from '../quantities.mjs'
import { BINDING_NAME, OBJECT_SET, PLAYER_REF, PLAYER_SET, resolveObjects, resolvePlayer, resolvePlayers } from '../refs.mjs'
import { integer, literal, optional, string } from '../schema.mjs'
import { lastStepOfPhase, queueAdditionalSteps } from '../turn-step-scheduling.mjs'
import { defineOp } from './define.mjs'

const EXTRA_TURN_LIMIT = 10

// Timesifter repeatedly exiles one library card per active player until one
// player has revealed a strictly greater mana value than every other player.
export const resolveTimesifter = defineOp({
  op: 'resolveTimesifter',
  fields: {},
  execute(ctx) {
    const activeSeats = ctx.seats.filter((seat) => !seat.isEliminated)
    if (activeSeats.length < 2) return undefined
    let tiedSeats = activeSeats
    while (tiedSeats.length > 1) {
      const revealed = []
      for (const seat of tiedSeats) {
        if (!Array.isArray(seat.mainDeck) || !Array.isArray(seat.exileCards)) {
          return 'A Timesifter player library or exile is unavailable.'
        }
        const card = seat.mainDeck.at(-1)
        if (!card) continue
        card.ownerSeatId ??= seat.id
        const moved = moveCardToExile(ctx.seats, { id: card.id, sourceZone: 'library',
          sourceSeatId: seat.id, targetSeatId: seat.id })
        if (!moved.ok) return moved.error ?? 'The revealed card could not be exiled.'
        ctx.events.push({ type: 'card-exiled', seatId: seat.id, cardId: card.id,
          sourceCardId: ctx.stackObject.sourceCardId })
        revealed.push({ seat, manaValue: Number(card.cmc ?? card.mana_value ?? 0) })
      }
      if (revealed.length === 0) break
      const highest = Math.max(...revealed.map((entry) => entry.manaValue))
      tiedSeats = revealed.filter((entry) => entry.manaValue === highest).map((entry) => entry.seat)
    }
    if (tiedSeats.length === 1) {
      const queue = getRuntimeArray(ctx.turnState, 'extraTurnSeatIds')
      if (ctx.turnState.extraTurnIds?.length) {
        while (ctx.turnState.extraTurnIds.length < queue.length) ctx.turnState.extraTurnIds.push(null)
        ctx.turnState.extraTurnIds.push(null)
      }
      queue.push(tiedSeats[0].id)
      ctx.events.push({ type: 'extra-turn-scheduled', seatId: tiedSeats[0].id,
        sourceCardId: ctx.stackObject.sourceCardId })
    }
    return undefined
  },
  describe: () => 'resolve Timesifter',
})

// The player becomes the monarch or takes the initiative. Taking the
// initiative reports an event, even when the player already has it.
export const playerDesignation = defineOp({
  op: 'playerDesignation',
  fields: {
    player: PLAYER_REF,
    designation: literal('monarch', 'initiative'),
    event: optional(literal('monarch-changed')),
  },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.player)
    if (!seat) return step.error ?? 'That player is no longer in the game.'
    if (step.designation === 'monarch') {
      // B20: becoming the monarch is an event ("whenever you become the monarch"); already being it is not (725).
      const previousSeatId = ctx.turnState.monarchSeatId
      if (previousSeatId === seat.id) return undefined
      // A13: "you can't become the monarch this turn".
      if (cantBecomeMonarch(ctx.turnState, seat.id)) return undefined
      noteMonarchChange(ctx.turnState)
      ctx.turnState.monarchSeatId = seat.id
      ctx.events.push({ type: 'monarch-changed', seatId: seat.id,
        ...(Number.isSafeInteger(previousSeatId) ? { previousSeatId } : {}) })
      return undefined
    }
    // RV43: a player who already has the initiative and takes it again still ventures (726.5).
    ctx.turnState.initiativeSeatId = seat.id
    ctx.events.push({ type: 'initiative-taken', seatId: seat.id })
    return undefined
  },
  describe: (step) => step.designation === 'monarch' ? 'become the monarch' : 'take the initiative',
})

// Start your engines! (speed becomes 1 if it is lower) or increase speed by
// one, at most once per turn and up to the maximum.
export const speed = defineOp({
  op: 'speed',
  fields: {
    players: PLAYER_SET,
    // O17: 'reduce' lowers speed by one, never below 1 ("this effect can't reduce their speed below 1").
    change: literal('start', 'advance', 'reduce'),
  },
  execute(ctx, step) {
    for (const seat of resolvePlayers(ctx, step.players)) {
      const current = Number.isSafeInteger(seat.speed) ? seat.speed : 0
      if (step.change === 'start') {
        if (current >= 1) continue
        seat.speed = 1
      } else if (step.change === 'reduce') {
        if (current <= 1) continue
        seat.speed = current - 1
      } else {
        const advanced = ctx.turnState.speedAdvancedSeatIdsThisTurn ??= []
        if (advanced.includes(seat.id)) continue
        advanced.push(seat.id)
        seat.speed = Math.min(MAX_SPEED, current + 1)
        if (seat.speed === current) continue
      }
      ctx.events.push({ type: 'speed-changed', seatId: seat.id, speed: seat.speed })
    }
    return undefined
  },
  describe: (step) => step.change === 'start' ? 'start your engines' : step.change === 'reduce' ? 'reduce speed' : 'increase speed',
})

// Each player takes an extra turn after this one (at most 10 queued).
export const extraTurn = defineOp({
  op: 'extraTurn',
  // `bind`: names the turn it schedules (a `{ value }` id), for a delayed trigger of "that turn" (`when.extraTurn`).
  // P6.3A: `damageCantBePrevented`: during that extra turn, damage can't be prevented (Alchemist's Gambit).
  fields: {
    players: PLAYER_SET,
    bind: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ })),
    damageCantBePrevented: optional(literal(true)),
    // P6.3E: Savor the Moment ("Skip the untap step of that turn.")
    skipUntapStep: optional(literal(true)),
    // P6.4A: Kang the Conqueror ("During that turn, power-up abilities can't be activated.")
    noPowerUpAbilities: optional(literal(true)),
  },
  execute(ctx, step) {
    const queue = getRuntimeArray(ctx.turnState, 'extraTurnSeatIds')
    for (const seat of resolvePlayers(ctx, step.players)) {
      if (queue.length >= EXTRA_TURN_LIMIT) break
      if (step.bind || step.damageCantBePrevented === true || step.skipUntapStep === true || step.noPowerUpAbilities === true) {
        // A named turn: keep the ids aligned with the queue (a queue filled elsewhere has none).
        const ids = getRuntimeArray(ctx.turnState, 'extraTurnIds')
        while (ids.length < queue.length) ids.push(null)
        const id = randomUUID()
        ids.push(id)
        if (step.bind) ctx.bindings[step.bind] = [{ value: id }]
        if (step.damageCantBePrevented === true) {
          addPlayerEffect(ctx.turnState, { kind: 'damageCantBePrevented', seatId: seat.id,
            expires: 'game', createdTurnNumber: ctx.turnState.turnNumber, extraTurnId: id })
        }
        if (step.skipUntapStep === true) {
          addPlayerEffect(ctx.turnState, { kind: 'skipExtraTurnUntapStep', seatId: seat.id,
            expires: 'game', createdTurnNumber: ctx.turnState.turnNumber, extraTurnId: id })
        }
        if (step.noPowerUpAbilities === true) {
          addPlayerEffect(ctx.turnState, { kind: 'noPowerUpDuringExtraTurn', seatId: seat.id,
            expires: 'game', createdTurnNumber: ctx.turnState.turnNumber, extraTurnId: id })
        }
      } else if (ctx.turnState.extraTurnIds?.length) {
        while (ctx.turnState.extraTurnIds.length < queue.length) ctx.turnState.extraTurnIds.push(null)
        ctx.turnState.extraTurnIds.push(null)
      }
      queue.push(seat.id)
      ctx.events.push({ type: 'extra-turn-scheduled', seatId: seat.id })
    }
    return undefined
  },
  describe: () => 'take an extra turn',
})

// The controller controls the player during that player's next turn
// (Mindslaver).
export const controlPlayerNextTurn = defineOp({
  op: 'controlPlayerNextTurn',
  fields: { player: PLAYER_REF, controller: optional(PLAYER_REF), phase: optional(literal('combat')), extraTurnAfter: optional(literal(true)) },
  execute(ctx, step) {
    const target = resolvePlayer(ctx, step.player)
    const controller = resolvePlayer(ctx, step.controller ?? 'you')
    if (!target?.resumeToken || !controller?.resumeToken) {
      return step.error ?? 'The targeted player or Mindslaver controller is no longer in the game.'
    }
    const pending = getRuntimeArray(ctx.turnState, 'pendingPlayerControlEffects')
    if (pending.length >= 100) return step.error ?? 'Too many player-control effects are pending.'
    pending.push({
      controllerSeatId: controller.id,
      targetSeatId: target.id,
      afterTurnNumber: ctx.turnState.turnNumber,
      ...(step.phase ? { phase: step.phase } : {}),
      ...(step.extraTurnAfter === true ? { extraTurnAfter: true } : {}),
    })
    return undefined
  },
  describe: () => 'control a player during their next turn',
})

// Changes to the turn structure for the controller: one more land play this
// turn, one more combat phase, skipping their next turn, or ending the turn.
export const turnStructure = defineOp({
  op: 'turnStructure',
  // B23: 'additionalUpkeepSteps' / 'additionalEndSteps' (`amount`, default 1) after this step, or (`after: 'thisPhase'`) after this phase.
  fields: { change: literal('extraLandPlay', 'extraCombat', 'extraCombatAndMain', 'extraCombatAndMainAfterSecondMain', 'skipNextTurn', 'endTurn', 'additionalUpkeepSteps', 'additionalEndSteps',
    'additionalBeginningPhase'),
    player: optional(PLAYER_REF), amount: optional(QUANTITY), after: optional(literal('thisStep', 'thisPhase')),
    bind: optional(BINDING_NAME),
    onlyObjects: optional(OBJECT_SET),
    mustAttackObjects: optional(OBJECT_SET),
    cantAttackYou: optional(literal(true)) },
  execute(ctx, step) {
    const { turnState, stackObject } = ctx
    if (step.change === 'extraLandPlay') {
      const plays = turnState.additionalLandPlaysThisTurn ?? 0
      const add = step.amount === undefined ? 1 : evaluateQuantity(ctx, step.amount)
      if (!Number.isSafeInteger(plays) || plays < 0 || !Number.isSafeInteger(add) || add < 0 || plays + add > 100) {
        return step.error ?? 'The additional land-play allowance is invalid.'
      }
      turnState.additionalLandPlaysThisTurn = plays + add
    } else if (step.change === 'extraCombat' || step.change === 'extraCombatAndMain' || step.change === 'extraCombatAndMainAfterSecondMain') {
      const pending = turnState.additionalCombatPhasesPending ?? 0
      if (!Number.isSafeInteger(pending) || pending >= 20) {
        return step.error ?? 'The game already has the maximum number of additional combat phases queued.'
      }
      if (step.change === 'extraCombatAndMainAfterSecondMain') {
        const afterSecondMainOk = ['untap', 'upkeep', 'draw', 'precombatMain', 'beginningOfCombat', 'declareAttackers', 'declareBlockers', 'firstStrikeDamage', 'combatDamage', 'endOfCombat', 'postcombatMain'].includes(turnState.step)
        if (!afterSecondMainOk) {
          if (step.bind) ctx.bindings[step.bind] = { value: '__none__' }
          return undefined
        }
      }
      turnState.additionalCombatPhasesPending = pending + 1
      if (step.change === 'extraCombatAndMain' || step.change === 'extraCombatAndMainAfterSecondMain') {
        turnState.additionalMainPhasesPending = Math.min(20, (turnState.additionalMainPhasesPending ?? 0) + 1)
      }
      const onlyCardIds = step.onlyObjects ? resolveObjects(ctx, step.onlyObjects).map(({ card }) => card.id) : undefined
      const mustAttackCardIds = step.mustAttackObjects ? resolveObjects(ctx, step.mustAttackObjects).map(({ card }) => card.id) : undefined
      const id = queueExtraCombatSpec(turnState, {
        afterSecondMain: step.change === 'extraCombatAndMainAfterSecondMain',
        ...(onlyCardIds ? { onlyCardIds } : {}),
        ...(mustAttackCardIds ? { mustAttackCardIds } : {}),
        ...(step.cantAttackYou === true ? { cantAttackSeatIds: [stackObject.controllerSeatId] } : {}),
      })
      if (step.bind && id) ctx.bindings[step.bind] = { value: id }
    } else if (step.change === 'additionalUpkeepSteps' || step.change === 'additionalEndSteps' || step.change === 'additionalBeginningPhase') {
      const count = step.amount === undefined ? 1 : evaluateQuantity(ctx, step.amount)
      // An additional phase always follows this phase.
      queueAdditionalSteps(turnState, step.after === 'thisPhase' || step.change === 'additionalBeginningPhase' ? lastStepOfPhase(turnState.step) : turnState.step,
        step.change === 'additionalUpkeepSteps' ? 'upkeep' : step.change === 'additionalEndSteps' ? 'endStep' : ['untap', 'upkeep', 'draw'], count)
    } else if (step.change === 'endTurn') {
      turnState.endTurnRequested = true
    } else {
      const targetSeatId = step.player === undefined ? stackObject.controllerSeatId : resolvePlayer(ctx, step.player)?.id
      if (!Number.isSafeInteger(targetSeatId)) return undefined
      const queue = getRuntimeArray(turnState, 'skippedTurnSeatIds')
      if (queue.length < 20) queue.push(targetSeatId)
    }
    return undefined
  },
  describe: (step) => step.change,
})

// The controller wins the game, or a player loses it (the loss is applied
// with state-based actions).
export const endGame = defineOp({
  op: 'endGame',
  fields: {
    result: literal('win', 'lose', 'draw'),
    player: optional(PLAYER_REF),
  },
  execute(ctx, step) {
    const { turnState, stackObject } = ctx
    // A11F: "The game is a draw" (104.4a): the game ends with no winner.
    if (step.result === 'draw') {
      turnState.gameOver = true
      turnState.winnerSeatId = null
      turnState.gameDrawn = true
      for (const seat of ctx.seats) delete seat.pendingLossReason
      Object.assign(turnState, { activeSeatId: null, step: null, prioritySeatId: null, passedPrioritySeatIds: [], stack: [] })
      ctx.events.push({ type: 'game-drawn' })
      return undefined
    }
    if (step.result === 'lose') {
      const seat = step.player ? resolvePlayer(ctx, step.player) : null
      if (seat) seat.pendingLossReason = 'effect'
      return undefined
    }
    // RL2: "Your opponents can't win the game": the effect does nothing.
    if (getPlayerStatics(ctx.seats, turnState, stackObject.controllerSeatId).cantWinGame) return undefined
    turnState.gameOver = true
    turnState.winnerSeatId = stackObject.controllerSeatId
    for (const seat of ctx.seats) delete seat.pendingLossReason
    turnState.activeSeatId = null
    turnState.step = null
    turnState.prioritySeatId = null
    turnState.passedPrioritySeatIds = []
    turnState.stack = []
    ctx.events.push({ type: 'game-won', seatId: stackObject.controllerSeatId })
    return undefined
  },
  describe: (step) => `${step.result} the game`,
})

// Day and night: make it day if it is neither, or switch between them.
export const dayNight = defineOp({
  op: 'dayNight',
  // L9: 'becomeNight' ("it becomes night", 726.2a: day or night is set to night).
  fields: { change: literal('setDayIfUnset', 'toggle', 'becomeNight') },
  execute(ctx, step) {
    const { seats, turnState } = ctx
    if (step.change === 'setDayIfUnset') {
      if (turnState.dayNight !== 'day' && turnState.dayNight !== 'night') {
        turnState.dayNight = 'day'
        ctx.events.push(...applyDayNightToPermanents(seats, 'day', undefined, turnState))
      }
      return undefined
    }
    const previousDayNight = turnState.dayNight
    const next = step.change === 'becomeNight' ? 'night' : previousDayNight === 'night' ? 'day' : 'night'
    turnState.dayNight = next
    const transformed = applyDayNightToPermanents(seats, next, undefined, turnState)
    if (previousDayNight !== next) ctx.events.push({ type: 'day-night-changed', previousDayNight, dayNight: next })
    ctx.events.push(...transformed)
    return undefined
  },
  describe: (step) => step.change,
})
