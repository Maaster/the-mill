import {
  getBattlefieldTriggeredAbilities,
  refreshBattlefieldRuleEffects,
} from '../../card-rules.mjs'
import { revealConspiracyAgenda, setConspiracyAgenda } from '../../rules-state/conspiracy-agenda.mjs'
import { lockInOpeningHand, startGame } from '../../engine/pregame.mjs'
import { concedeSubgame } from '../../engine/subgames.mjs'
import { performRollPlanarDie } from '../../engine/planechase.mjs'
import { mulligan, serumPowderMulligan } from '../../table/library-actions.mjs'
import {
  performStateBasedActions,
  queueTriggeredAbilities,
  startDrawReplacement,
} from '../../rules-engine.mjs'
import { hasPendingInteraction } from '../../rules-state/pending-interaction.mjs'
import { performDrawEvent } from '../../rules-state.mjs'
import { respond } from './session-and-deck-handlers.mjs'

export function registerPregameAndVariantHandlers(socket, ctx) {
  const { seats, log } = ctx

  socket.on('set-conspiracy-agenda', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'choosing an agenda')
    if (!auth.ok) return respond(acknowledge, auth)
    const { seat } = auth
    const response = setConspiracyAgenda(seat, payload?.cardId, payload?.type, payload?.chosenNames)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('reveal-conspiracy-agenda', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'revealing an agenda')
    if (!auth.ok) return respond(acknowledge, auth)
    const { seat } = auth
    const response = revealConspiracyAgenda(seat, payload?.cardId)
    if (!response.ok) return respond(acknowledge, response)
    ctx.clearUndoStack?.()
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('start-game', (payload, acknowledge) => {
    if (typeof payload === 'function') {
      acknowledge = payload
      payload = {}
    }
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'starting the game')
    if (!auth.ok) return respond(acknowledge, auth)
    const response = startGame(seats, ctx.getTurnState(), {
      ...(payload ?? {}),
      planarCards: ctx.cardCatalog?.findPlanarCards?.() ?? [],
    })
    if (!response.ok) return respond(acknowledge, response)
    ctx.clearUndoStack?.()
    ctx.setTurnState(response.turnState)
    ctx.judgeService.resetAll()
    ctx.emitToTable('judge-public-cleared')
    const starter = seats.find((item) => item.id === response.startingSeatId)
    const startingPlaneName = response.turnState.planechaseEnabled && response.turnState.activePlanes?.[0]?.name
      ? ` Starting plane: ${response.turnState.activePlanes[0].name}.`
      : ''
    log.appendGameLogEntry(
      `Game started — opening hands of 7 dealt (${log.getGameLogPlayerName(starter)} goes first). Mulligan or click Keep / Lock In.${startingPlaneName}`,
      'card',
    )
    ctx.broadcastTable()
    respond(acknowledge, { ok: true, startingSeatId: response.startingSeatId })
  })

  socket.on('toggle-planechase', (payload, acknowledge) => {
    if (typeof payload === 'function') {
      acknowledge = payload
      payload = {}
    }
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'configuring Planechase')
    if (!auth.ok) return respond(acknowledge, auth)
    const turnState = ctx.getTurnState()
    if (turnState.gameStarted) {
      return respond(acknowledge, { ok: false, error: 'Planechase mode can only be toggled before the game starts.' })
    }
    const enabled = typeof payload === 'boolean' ? payload : Boolean(payload?.enabled)
    const sharedDeck = typeof payload === 'object' && payload !== null && typeof payload.sharedDeck === 'boolean'
      ? payload.sharedDeck
      : (turnState.planechaseSharedDeck ?? true)
    ctx.setTurnState({
      ...turnState,
      planechaseEnabled: enabled,
      planechaseSharedDeck: sharedDeck,
    })
    log.appendGameLogEntry(
      `Planechase ${enabled ? `enabled (${sharedDeck ? 'shared planar deck' : 'per-player planar decks'})` : 'disabled'}.`,
      'card',
    )
    ctx.broadcastTable()
    respond(acknowledge, { ok: true, planechaseEnabled: enabled, planechaseSharedDeck: sharedDeck })
  })

  socket.on('roll-planar-die', (acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'rolling the planar die')
    if (!auth.ok) return respond(acknowledge, auth)
    const { seat } = auth
    const turnState = ctx.getTurnState()
    const events = []
    const result = performRollPlanarDie(seats, turnState, seat.id, { isSpecialAction: true }, events)
    if (!result.ok) return respond(acknowledge, result)
    ctx.clearUndoStack?.()
    refreshBattlefieldRuleEffects(seats, turnState)
    const triggered = getBattlefieldTriggeredAbilities(seats, events, turnState)
    if (triggered.length > 0) {
      queueTriggeredAbilities(seats, turnState, events, triggered)
    }
    const sba = performStateBasedActions(seats, turnState)
    if (sba?.events?.length) {
      events.push(...sba.events)
      const sbaTriggered = getBattlefieldTriggeredAbilities(seats, sba.events, turnState)
      if (sbaTriggered.length > 0) {
        queueTriggeredAbilities(seats, turnState, sba.events, sbaTriggered)
      }
    }
    log.logRulesResolutionEvents({ events, stateBasedActions: sba }, { actingSeat: seat })
    ctx.persistTableState(seats, turnState)
    ctx.broadcastTable()
    respond(acknowledge, result)
  })

  socket.on('concede-subgame', (acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'conceding a subgame')
    if (!auth.ok) return respond(acknowledge, auth)
    const { seat } = auth
    const turnState = ctx.getTurnState()
    const events = []
    const result = concedeSubgame(seats, turnState, seat.id, events)
    if (!result.ok) return respond(acknowledge, result)
    ctx.clearUndoStack?.()
    if (result.finished && events.length > 0 && turnState.rulesEnabled) {
      queueTriggeredAbilities(seats, turnState, events, getBattlefieldTriggeredAbilities(seats, events, turnState))
    }
    log.appendGameLogEntry(`${log.getGameLogPlayerName(seat)} conceded the subgame.`, 'card')
    log.logRulesResolutionEvents({ events }, { actingSeat: seat })
    ctx.persistTableState(seats, turnState)
    ctx.broadcastTable()
    respond(acknowledge, { ok: true, finished: result.finished })
  })

  socket.on('mulligan', (acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'taking a mulligan')
    if (!auth.ok) return respond(acknowledge, auth)
    const { seat } = auth
    if (hasPendingInteraction(null, [seat], {
      onlyKinds: ['inspection', 'discover', 'cascade', 'madness', 'landcycling'],
    })) {
      return respond(acknowledge, { ok: false, error: 'Resolve your current choice first.' })
    }

    const response = mulligan(seat, ctx.getTurnState())
    if (!response.ok) return respond(acknowledge, response)
    ctx.clearUndoStack?.()
    log.appendGameLogEntry(`${log.getGameLogPlayerName(seat)} mulliganed and drew 7 cards.`, 'card')
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('lock-in-opening-hand', (acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'locking in your opening hand')
    if (!auth.ok) return respond(acknowledge, auth)
    const { seat } = auth
    const response = lockInOpeningHand(seats, ctx.getTurnState(), seat.id, {
      triggerDefinitions: getBattlefieldTriggeredAbilities,
      planarCards: ctx.cardCatalog?.findPlanarCards?.() ?? [],
    })
    if (!response.ok) return respond(acknowledge, response)
    ctx.clearUndoStack?.()
    ctx.setTurnState(response.turnState)
    const nextTurnState = ctx.getTurnState()
    log.appendGameLogEntry(`${log.getGameLogPlayerName(seat)} locked in their opening hand.`, 'card')
    if (response.allLockedIn) {
      if (response.waitingForChoice) {
        log.appendGameLogEntry('All players locked in their opening hands. Resolving pregame actions...', 'card')
      } else {
        const starter = seats.find((item) => item.id === nextTurnState.activeSeatId)
        log.appendGameLogEntry(`All players locked in their opening hands. ${log.getGameLogPlayerName(starter)} begins Turn 1.`, 'card')
      }
    }
    ctx.broadcastTable()
    respond(acknowledge, {
      ok: true,
      lockedIn: true,
      allLockedIn: response.allLockedIn === true,
      waitingForChoice: response.waitingForChoice === true,
      turnStarted: response.turnStarted === true,
    })
  })

  socket.on('serum-powder-mulligan', (acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'using Serum Powder')
    if (!auth.ok) return respond(acknowledge, auth)
    const { seat } = auth
    const turnState = ctx.getTurnState()
    const response = serumPowderMulligan(seat, (count, sourceCardId) =>
      performDrawEvent(seats, turnState, seat.id, count, sourceCardId), turnState)
    if (!response.ok) return respond(acknowledge, response)
    ctx.clearUndoStack?.()
    if (response.pendingDredgeChoice) {
      startDrawReplacement(seats, turnState, response.pendingDredgeChoice, 'Dredge')
    } else {
      response.stateBasedActions = performStateBasedActions(seats, turnState)
      if (response.stateBasedActions.gameOver) {
        turnState.gameOver = true
        turnState.winnerSeatId = response.stateBasedActions.winnerSeatId
        turnState.step = null
        turnState.activeSeatId = null
        turnState.prioritySeatId = null
        turnState.stack = []
      }
      for (const seatId of response.stateBasedActions.eliminatedSeatIds) {
        const eliminated = seats.find((item) => item.id === seatId)
        log.appendGameLogEntry(`${log.getGameLogPlayerName(eliminated)} lost the game.`, 'card')
      }
    }
    log.appendGameLogEntry(
      response.pendingDredgeChoice
        ? `${log.getGameLogPlayerName(seat)} exiled their hand with Serum Powder and is choosing a Dredge replacement.`
        : `${log.getGameLogPlayerName(seat)} exiled their hand with Serum Powder and drew ${response.drawnCount} cards.`,
      'card',
    )
    ctx.broadcastTable()
    respond(acknowledge, response)
  })
}
