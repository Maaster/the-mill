import { getBattlefieldTriggeredAbilities } from '../../card-rules.mjs'
import {
  advanceCombatStep,
  advanceTurnWithCombat,
  declareAttacker,
  declareBlocker,
  enableCombatRules,
  getCombatStepLabel,
  orderCombatBlockers,
  resolveCombatDamage,
  unassignBlocker,
} from '../../combat-rules.mjs'
import { queueTriggeredAbilities } from '../../rules-engine.mjs'
import { advanceTurn } from '../../table/seat-session.mjs'
import { respond } from './session-and-deck-handlers.mjs'

export function registerCombatAndPriorityHandlers(socket, ctx) {
  const { seats, log } = ctx

  socket.on('end-turn', (acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'ending a turn')
    if (!auth.ok) return respond(acknowledge, auth)
    const { seat } = auth
    const turnState = ctx.getTurnState()
    if (turnState.rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Advance through the turn steps while combat rules are enabled.' })
    }
    if (turnState.activeSeatId !== seat.id) {
      return respond(acknowledge, { ok: false, error: 'Only the current player can end the turn.' })
    }

    ctx.clearUndoStack?.()
    ctx.setTurnState(advanceTurn(seats, turnState))
    ctx.broadcastTable()
    respond(acknowledge, { ok: true })
  })

  socket.on('toggle-combat-rules', (enabled, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'changing combat rules')
    if (!auth.ok) return respond(acknowledge, auth)
    const turnState = ctx.getTurnState()
    if (enabled === false && turnState.rulesEnabled === true && ctx.isGameOngoing()) {
      return respond(acknowledge, { ok: false, error: 'Cannot disable rules while a game is in progress.' })
    }
    const response = enableCombatRules(turnState, enabled, seats)
    if (!response.ok) return respond(acknowledge, response)
    ctx.clearUndoStack?.()
    ctx.setTurnState(response.turnState)
    log.appendGameLogEntry(`Combat rules ${enabled ? 'enabled' : 'disabled'}.`, 'card')
    ctx.broadcastTable()
    respond(acknowledge, { ok: true })
  })

  socket.on('advance-combat-step', (choices, acknowledge) => {
    if (typeof choices === 'function') {
      acknowledge = choices
      choices = {}
    }
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'advancing the turn')
    if (!auth.ok) return respond(acknowledge, auth)
    const { seat } = auth
    const turnState = ctx.getTurnState()
    if (turnState.step !== 'untap' || turnState.activeSeatId !== seat.id) {
      return respond(acknowledge, { ok: false, error: 'Players pass priority to advance this step.' })
    }

    const response = advanceCombatStep(
      seats,
      turnState,
      getBattlefieldTriggeredAbilities,
      choices?.keepTappedCardIds ?? [],
    )
    if (!response.ok) return respond(acknowledge, response)
    ctx.clearUndoStack?.()
    ctx.setTurnState(response.turnState)
    const nextTurnState = ctx.getTurnState()
    for (let index = 0; index < (response.drawnCount ?? (response.drewCard ? 1 : 0)); index += 1) {
      log.recordCardMove(seat, undefined, 'library', 'hand', true)
    }
    if (response.warning) log.appendGameLogEntry(response.warning, 'card')
    if (nextTurnState.step) {
      log.appendGameLogEntry(`${log.getGameLogPlayerName(seats.find((item) => item.id === nextTurnState.activeSeatId))} advanced to ${getCombatStepLabel(nextTurnState.step)}.`, 'card')
    }
    ctx.broadcastTable()
    respond(acknowledge, { ok: true, warning: response.warning })
  })

  socket.on('pass-priority', (acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'passing priority')
    if (!auth.ok) return respond(acknowledge, auth)
    const result = ctx.applyPassPriorityForSeat(auth.seat)
    respond(acknowledge, result)
  })

  socket.on('undo-last-action', (acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'undoing an action')
    if (!auth.ok) return respond(acknowledge, auth)
    const result = ctx.undoLastAction(auth.seat)
    if (!result.ok) return respond(acknowledge, result)
    respond(acknowledge, result)
  })

  socket.on('resolve-combat-damage', (acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'resolving combat damage')
    if (!auth.ok) return respond(acknowledge, auth)
    const { seat } = auth
    const turnState = ctx.getTurnState()
    if (turnState.activeSeatId !== seat.id) {
      return respond(acknowledge, { ok: false, error: 'Only the active player can resolve combat damage.' })
    }
    if (turnState.damageResolved) {
      return respond(acknowledge, { ok: false, error: 'Combat damage has already been resolved for this step.' })
    }

    const response = resolveCombatDamage(seats, turnState, getBattlefieldTriggeredAbilities)
    if (!response.ok) return respond(acknowledge, response)
    if (response.pendingKeywordChoice) {
      ctx.setTurnState({
        ...turnState,
        prioritySeatId: null,
        passedPrioritySeatIds: [],
      })
      ctx.broadcastTable()
      return respond(acknowledge, { ok: true, waitingForChoice: true })
    }
    ctx.setTurnState(response.turnEnded
      ? advanceTurnWithCombat(seats, { ...turnState, damageResolved: true })
      : {
        ...turnState,
        step: response.gameOver ? null : turnState.step,
        activeSeatId: response.gameOver ? null : turnState.activeSeatId,
        damageResolved: true,
        prioritySeatId: response.gameOver ? null : turnState.activeSeatId,
        passedPrioritySeatIds: [],
        gameOver: response.gameOver,
        winnerSeatId: response.winnerSeatId,
      })
    log.logRulesResolutionEvents(response, {
      logTurnTransition: true,
      logGameOver: true,
      includeEvents: false,
    })
    ctx.clearUndoStack?.()
    ctx.broadcastTable()
    respond(acknowledge, { ok: true, combatResult: response })
  })

  socket.on('declare-attacker', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'declaring attackers')
    if (!auth.ok) return respond(acknowledge, auth)
    const { seat } = auth
    const turnState = ctx.getTurnState()
    if (turnState.activeSeatId !== seat.id) {
      return respond(acknowledge, { ok: false, error: 'Only the active player can declare attackers.' })
    }
    const undoSnapshot = ctx.captureUndoSnapshot?.(seat, 'Declare attacker')
    const response = declareAttacker(
      seats,
      turnState,
      seat.id,
      payload?.cardId,
      Number(payload?.defenderSeatId),
      payload?.enlistedCardId,
      payload?.bandWithCardId,
      payload?.defenderCardId,
      payload?.attackTaxPayments,
      // EX2: "You may exert this creature as it attacks".
      payload?.exert === true ? true : undefined,
    )
    if (!response.ok) return respond(acknowledge, response)
    // RV42: permanents sacrificed to attack ("can't attack unless you sacrifice a land") trigger abilities.
    if (response.events?.length) {
      queueTriggeredAbilities(seats, turnState, response.events, getBattlefieldTriggeredAbilities(seats, response.events, turnState))
    }
    seat.priorityPassTarget = null
    log.appendGameLogEntry(`${log.getGameLogPlayerName(seat)} declared an attacker${payload?.exert === true ? ' and exerted it' : ''}.`, 'card')
    ctx.commitUndoSnapshot?.(undoSnapshot)
    ctx.broadcastTable()
    respond(acknowledge, { ok: true })
  })

  socket.on('declare-blocker', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'declaring blockers')
    if (!auth.ok) return respond(acknowledge, auth)
    const { seat } = auth
    const undoSnapshot = ctx.captureUndoSnapshot?.(seat, 'Declare blocker')
    const response = declareBlocker(seats, ctx.getTurnState(), seat.id, payload?.cardId, payload?.attackerId)
    if (!response.ok) return respond(acknowledge, response)
    seat.priorityPassTarget = null
    log.appendGameLogEntry(`${log.getGameLogPlayerName(seat)} declared a blocker.`, 'card')
    ctx.commitUndoSnapshot?.(undoSnapshot)
    ctx.broadcastTable()
    respond(acknowledge, { ok: true })
  })

  socket.on('unassign-blocker', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'unassigning a blocker')
    if (!auth.ok) return respond(acknowledge, auth)
    const { seat } = auth
    const undoSnapshot = ctx.captureUndoSnapshot?.(seat, 'Unassign blocker')
    const response = unassignBlocker(seats, ctx.getTurnState(), seat.id, payload?.cardId)
    if (!response.ok) return respond(acknowledge, response)
    log.appendGameLogEntry(`${log.getGameLogPlayerName(seat)} unassigned a blocker while correcting a menace block.`, 'card')
    ctx.commitUndoSnapshot?.(undoSnapshot)
    ctx.broadcastTable()
    respond(acknowledge, { ok: true })
  })

  socket.on('order-combat-blockers', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'ordering blockers')
    if (!auth.ok) return respond(acknowledge, auth)
    const { seat } = auth
    const undoSnapshot = ctx.captureUndoSnapshot?.(seat, 'Order blockers')
    const response = orderCombatBlockers(seats, ctx.getTurnState(), seat.id, payload?.attackerId, payload?.blockerIds)
    if (!response.ok) return respond(acknowledge, response)
    ctx.commitUndoSnapshot?.(undoSnapshot)
    ctx.broadcastTable()
    respond(acknowledge, { ok: true })
  })
}
