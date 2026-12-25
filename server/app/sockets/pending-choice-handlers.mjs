import { getBattlefieldTriggeredAbilities } from '../../card-rules.mjs'
import { answerKeywordChoice } from '../../combat-rules.mjs'
import { resumeHaltedProcedure } from '../../engine/index.mjs'
import { getRedactedFaceDownStackLabel, isFaceDownStackItem } from '../../faces/face-down-identity.mjs'
import { finalizeProcedureStepResult } from '../../rules-resolution/choice-dispatch.mjs'
import {
  beginInspection,
  resolveCascade,
  resolveDiscover,
  resolveInspection,
  resolveLandcycling,
} from '../../table/library-actions.mjs'
import {
  markMiracleDraw,
  queueTriggeredAbilities,
  resolveMadness,
  resolveTopOfStack,
  resolveWardPayment,
} from '../../rules-engine.mjs'
import { respond } from './session-and-deck-handlers.mjs'

function buildStackResolutionSummary(stackObject, viewerSeatId, queuedTriggerCount, events) {
  return {
    label: isFaceDownStackItem(stackObject) && stackObject.controllerSeatId !== viewerSeatId
      ? getRedactedFaceDownStackLabel(stackObject)
      : stackObject.label,
    queuedTriggerCount: queuedTriggerCount ?? 0,
    events: (events ?? []).map((event) => ({ type: event.type })),
  }
}

function resumeAndFinalizeHaltedProcedure(ctx, seat, initialEvents) {
  const { seats } = ctx
  const turnState = ctx.getTurnState()
  const pendingProcedure = turnState.pendingProcedure
  if (!pendingProcedure?.halted) return null
  const manaResume = pendingProcedure.kind === 'manaAbility'
    ? pendingProcedure.manaAbilityResume
    : undefined
  const procedureEvents = [...(initialEvents ?? [])]
  const resumed = resumeHaltedProcedure(seats, turnState, procedureEvents)
  if (!resumed) return null
  const finalized = finalizeProcedureStepResult(
    seats,
    turnState,
    {
      ...resumed,
      controllerSeatId: pendingProcedure.controllerSeatId,
      ...(resumed.status === 'done'
        ? { bindings: structuredClone(pendingProcedure.continuation?.bindings ?? {}) }
        : {}),
    },
    {
      actorSeatId: seat.id,
      manaResume,
      events: procedureEvents,
      triggerDefinitions: getBattlefieldTriggeredAbilities,
    },
  )
  if (finalized.ok && finalized.turnState) {
    ctx.setTurnState(finalized.turnState)
  }
  return finalized
}

export function registerPendingChoiceHandlers(socket, ctx) {
  const { seats, cardCatalog, log } = ctx

  socket.on('resolve-keyword-choice', (choice, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'resolving this keyword choice')
    if (!auth.ok) return respond(acknowledge, auth)
    const { seat } = auth
    const response = answerKeywordChoice(
      seats,
      ctx.getTurnState(),
      seat.id,
      choice,
      getBattlefieldTriggeredAbilities,
      (name) => {
        const localCard = cardCatalog.findPlayableCardByName(name)
        return localCard && /\bLand\b/i.test(localCard.type_line ?? '')
          ? localCard.name
          : null
      },
    )
    if (!response.ok) return respond(acknowledge, response)
    ctx.setTurnState(response.turnState)
    if (response.rhysticCaveResolved) {
      log.appendGameLogEntry(
        response.paid
          ? `${log.getGameLogPlayerName(seat)} paid {1}; Rhystic Cave produced no mana.`
          : `${log.getGameLogPlayerName(seat)} declined to pay {1}; Rhystic Cave added ${response.manaColor?.[0]?.toUpperCase() ?? ''}${response.manaColor?.slice(1) ?? ''} mana.`,
        'card',
      )
    } else {
      log.logRulesResolutionEvents(response, {
        actingSeat: seat,
        includeEvents: !seat.pendingMadness,
      })
    }
    ctx.clearUndoStack?.()
    ctx.broadcastTable()
    if (seat.pendingMadness) {
      return respond(acknowledge, { ok: true, waitingForChoice: true })
    }
    respond(acknowledge, {
      ok: true,
      ...(response.waitingForChoice || response.pendingKeywordChoice ? { waitingForChoice: true } : {}),
      ...(response.stackObject ? {
        stackResolution: buildStackResolutionSummary(
          response.stackObject,
          seat.id,
          response.queuedTriggerCount,
          response.events,
        ),
      } : {}),
    })
  })

  socket.on('resolve-ward-payment', (pay, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'resolving Ward')
    if (!auth.ok) return respond(acknowledge, auth)
    const { seat } = auth
    const turnState = ctx.getTurnState()
    const wardedSpell = turnState.stack?.find((item) =>
      item.id === turnState.pendingWardPayment?.targetStackObjectId)
    const owner = wardedSpell
      ? seats.find((item) => item.id === wardedSpell.ownerSeatId)
      : undefined
    const response = resolveWardPayment(seats, turnState, seat.id, pay)
    if (!response.ok) return respond(acknowledge, response)
    if (response.counteredCardName && owner) {
      log.recordCardMove(owner, response.counteredCardName, 'stack', response.destination ?? 'graveyard')
    }
    ctx.clearUndoStack?.()
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('resolve-landcycling', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'resolving this library choice')
    if (!auth.ok) return respond(acknowledge, auth)
    const { seat } = auth
    const turnState = ctx.getTurnState()
    const response = resolveLandcycling(
      seat,
      payload?.cardId,
      Math.random,
      payload?.declineSearch === true,
      turnState,
      seats,
    )
    if (!response.ok) return respond(acknowledge, response)
    const suspendedSearch = (!response.moreChoices && !seat.pendingLandcycling)
      ? turnState.stack?.find((item) => item.pendingLibrarySearchSeatId === seat.id)
      : null
    let haltedProcedureResult = null
    if (suspendedSearch) {
      if (response.events?.length) {
        suspendedSearch.pendingResolutionEvents ??= []
        suspendedSearch.pendingResolutionEvents.push(...response.events)
      }
      delete suspendedSearch.pendingLibrarySearchSeatId
      if (!turnState.pendingKeywordChoice) {
        const continuation = resolveTopOfStack(seats, turnState, getBattlefieldTriggeredAbilities)
        Object.assign(response, continuation)
      }
    } else if (!response.moreChoices && !seat.pendingLandcycling && turnState.pendingProcedure?.halted) {
      haltedProcedureResult = resumeAndFinalizeHaltedProcedure(ctx, seat, response.events)
      if (haltedProcedureResult) {
        if (!haltedProcedureResult.ok) return respond(acknowledge, haltedProcedureResult)
        if (haltedProcedureResult.queuedTriggerCount > 0) {
          response.queuedTriggerCount = haltedProcedureResult.queuedTriggerCount
        }
        if (haltedProcedureResult.waitingForChoice) {
          response.waitingForChoice = true
        }
      }
    } else if (response.events?.length) {
      response.queuedTriggerCount = queueTriggeredAbilities(
        seats,
        turnState,
        response.events,
        getBattlefieldTriggeredAbilities(seats, response.events, turnState),
      )
    }
    const latestTurnState = ctx.getTurnState()
    if (!haltedProcedureResult
      && !latestTurnState.pendingKeywordChoice
      && !latestTurnState.pendingProcedure?.halted
      && !latestTurnState.pendingInspectionSeatId
      && !latestTurnState.gameOver) {
      const activeSeat = seats.find((item) => item.id === latestTurnState.activeSeatId && item.resumeToken && !item.isEliminated)
        ?? seats.find((item) => item.resumeToken && !item.isEliminated)
      latestTurnState.prioritySeatId = activeSeat?.id ?? null
      latestTurnState.passedPrioritySeatIds = []
    }
    if (response.moreChoices) {
      if (response.found) {
        const destination = ['battlefield', 'battlefieldTapped'].includes(response.destination)
          ? 'battlefield'
          : 'hand'
        log.recordCardMove(seat, response.cardName, 'library', destination)
        log.appendGameLogEntry(
          response.destination === 'battlefieldTapped'
            ? `${log.getGameLogPlayerName(seat)} searched for a ${response.landType} card and put ${response.cardName} onto the battlefield tapped.`
            : response.destination === 'battlefield'
              ? `${log.getGameLogPlayerName(seat)} searched for a ${response.landType} card and put ${response.cardName} onto the battlefield.`
              : `${log.getGameLogPlayerName(seat)} searched for a ${response.landType} card, revealed ${response.cardName}, and put it into their hand.`,
          'card',
        )
      }
      latestTurnState.prioritySeatId = null
      latestTurnState.passedPrioritySeatIds = []
    } else if (response.beholded) {
      log.appendGameLogEntry(
        `${log.getGameLogPlayerName(seat)} revealed ${response.revealedCardName} to behold an Elf and untapped the searched land.`,
        'card',
      )
    } else if (response.declinedBehold) {
      log.appendGameLogEntry(
        `${log.getGameLogPlayerName(seat)} declined to behold an Elf.`,
        'card',
      )
    } else if (response.found) {
      const destination = ['battlefield', 'battlefieldTapped'].includes(response.destination)
        ? 'battlefield'
        : 'hand'
      log.recordCardMove(seat, response.cardName, 'library', destination)
      log.appendGameLogEntry(
        response.destination === 'battlefieldTapped'
          ? `${log.getGameLogPlayerName(seat)} searched for a ${response.landType} card and put ${response.cardName} onto the battlefield tapped.`
          : response.destination === 'battlefield'
            ? `${log.getGameLogPlayerName(seat)} searched for a ${response.landType} card and put ${response.cardName} onto the battlefield.`
            : `${log.getGameLogPlayerName(seat)} searched for a ${response.landType} card, revealed ${response.cardName}, and put it into their hand.`,
          'card',
      )
    } else if (response.declined) {
      log.appendGameLogEntry(
        `${log.getGameLogPlayerName(seat)} chose not to search their library.`,
        'card',
      )
    } else {
      log.appendGameLogEntry(
        `${log.getGameLogPlayerName(seat)} did not find a ${response.landType} card.`,
        'card',
      )
    }
    if (response.wonGame) {
      log.appendGameLogEntry(`${log.getGameLogPlayerName(seat)} wins the game with Maze's End.`, 'system')
    }
    ctx.clearUndoStack?.()
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('resolve-discover', (choice, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'resolving Discover')
    if (!auth.ok) return respond(acknowledge, auth)
    const { seat } = auth

    const card = seat.pendingDiscover?.card
    const response = resolveDiscover(seat, choice)
    if (!response.ok) return respond(acknowledge, response)
    if (response.destination === 'hand' || response.destination === 'battlefield') {
      log.recordCardMove(seat, card?.name, 'library', response.destination)
    }
    ctx.clearUndoStack?.()
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('resolve-cascade', (choice, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'resolving Cascade')
    if (!auth.ok) return respond(acknowledge, auth)
    const { seat } = auth

    const card = seat.pendingCascade?.card
    if (seat.pendingCascade?.keywordCascade && choice === 'cast') {
      return respond(acknowledge, { ok: false, error: 'Cast a Cascade card through the spell-casting action.' })
    }
    const response = resolveCascade(seat, choice)
    if (!response.ok) return respond(acknowledge, response)
    if (response.destination === 'battlefield') log.recordCardMove(seat, card?.name, 'library', 'battlefield')
    ctx.clearUndoStack?.()
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('resolve-madness', (choice, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'resolving Madness')
    if (!auth.ok) return respond(acknowledge, auth)
    const { seat } = auth
    const cardName = seat.pendingMadness?.card.name
    const response = resolveMadness(seat, choice)
    if (!response.ok) return respond(acknowledge, response)
    if (cardName) log.recordCardMove(seat, cardName, 'exile', 'graveyard')
    ctx.clearUndoStack?.()
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('resolve-inspection', (resolution, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'resolving this choice')
    if (!auth.ok) return respond(acknowledge, auth)
    const { seat } = auth
    const turnState = ctx.getTurnState()
    const inspectionMode = seat.pendingInspection
    const pendingInspectionStackItem = turnState.stack?.find((item) =>
      item.id === turnState.pendingInspectionStackObjectId)
    const response = resolveInspection(seat, resolution?.placements, resolution?.choiceOrder)
    if (!response.ok) return respond(acknowledge, response)
    if (Array.isArray(response.drawEvents) && response.drawEvents.length > 0) {
      for (const event of response.drawEvents) {
        if (event.type !== 'card-drawn') continue
        const drawingSeat = seats.find((item) => item.id === event.seatId)
        const drawnCard = drawingSeat?.handCards?.find((card) => card.id === event.cardId)
        if (drawingSeat && drawnCard) {
          markMiracleDraw(turnState, drawingSeat, drawnCard)
          log.recordCardMove(drawingSeat, undefined, 'library', 'hand', true)
        }
      }
      queueTriggeredAbilities(seats, turnState, response.drawEvents,
        getBattlefieldTriggeredAbilities(seats, response.drawEvents, turnState))
    }
    if (response.revealedCardNames?.length) {
      const revealSourceName = pendingInspectionStackItem?.sourceName
        ?? pendingInspectionStackItem?.cardName
        ?? response.revealedSourceName
        ?? (inspectionMode === 'planarAtlas' ? 'Planar Atlas' : 'Fertile Thicket')
      log.appendGameLogEntry(
        `${log.getGameLogPlayerName(seat)} revealed ${response.revealedCardNames.join(', ')} with ${revealSourceName}.`,
        'card',
      )
    }
    if (Array.isArray(response.ruleEvents) && response.ruleEvents.length > 0) {
      log.logRulesResolutionEvents({ events: response.ruleEvents }, { actingSeat: seat, includeEvents: true })
    }
    const isRulesInspection = turnState.pendingInspectionSeatId === seat.id
    let resumedStackResolution
    if (isRulesInspection) {
      const pendingResolution = turnState.stack?.find((item) =>
        item.id === turnState.pendingInspectionStackObjectId)
      if (pendingResolution && Array.isArray(response.ruleEvents)) {
        pendingResolution.pendingResolutionEvents ??= []
        pendingResolution.pendingResolutionEvents.push(...response.ruleEvents)
      }
      delete turnState.pendingInspectionSeatId
      delete turnState.pendingInspectionReturnPrioritySeatId
      turnState.passedPrioritySeatIds = []
      delete turnState.pendingInspectionStackObjectId
      // Resume any queued explores (e.g. Hakbal of the Surging Soul exploring multiple Merfolk)
      while (Array.isArray(turnState.queuedExplores) && turnState.queuedExplores.length > 0 && !seat.pendingInspection) {
        const nextExplore = turnState.queuedExplores.shift()
        const exploreSeat = seats.find((s) => s.id === nextExplore?.seatId && !s.isEliminated)
        if (!exploreSeat) continue
        const nextRes = beginInspection(exploreSeat, 'explore', 1, nextExplore.creatureCardId)
        if (!nextRes?.ok || nextRes.completed) continue
        turnState.pendingInspectionSeatId = exploreSeat.id
        break
      }
      if (Array.isArray(turnState.queuedExplores) && turnState.queuedExplores.length === 0) {
        delete turnState.queuedExplores
      }
      if (turnState.pendingInspectionSeatId) {
        response.waitingForChoice = true
      } else if (!pendingResolution && turnState.pendingProcedure?.halted) {
        const finalized = resumeAndFinalizeHaltedProcedure(ctx, seat, response.ruleEvents)
        if (finalized) {
          if (!finalized.ok) return respond(acknowledge, finalized)
          if (finalized.waitingForChoice) response.waitingForChoice = true
          if (finalized.queuedTriggerCount > 0) response.queuedTriggerCount = finalized.queuedTriggerCount
        }
      } else {
        const resolutionResult = resolveTopOfStack(seats, turnState, getBattlefieldTriggeredAbilities)
        if (!resolutionResult.ok) return respond(acknowledge, resolutionResult)
        resumedStackResolution = resolutionResult
        log.logRulesResolutionEvents(resolutionResult, { includeEvents: true })
      }
    } else if (Array.isArray(response.ruleEvents) && response.ruleEvents.length > 0) {
      queueTriggeredAbilities(seats, turnState, response.ruleEvents,
        getBattlefieldTriggeredAbilities(seats, response.ruleEvents, turnState))
    }
    ctx.clearUndoStack?.()
    ctx.broadcastTable()
    respond(acknowledge, {
      ...response,
      ...(resumedStackResolution?.stackObject ? {
        stackResolution: buildStackResolutionSummary(
          resumedStackResolution.stackObject,
          seat.id,
          resumedStackResolution.queuedTriggerCount,
          resumedStackResolution.events,
        ),
      } : {}),
    })
  })
}
