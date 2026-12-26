import { activatePlayerManaEffect } from '../engine/domains/turn-event-tracking.mjs'
import { applyLandEntries } from '../engine/land-entries.mjs'
import {
  EFFECT_DECISION_KIND,
  answerEffectDecision,
  answerProcedure,
  completeProcedure,
  startProcedure,
} from '../engine/index.mjs'
import { manaPaymentWays } from '../engine/decisions.mjs'
import { findBattlefieldCard } from '../rules-characteristics.mjs'
import { performStateBasedActions, markPendingEntryPrograms } from '../rules-state.mjs'
import { getManaPayment, resolveRhysticCavePayment, tapBasicLandForMana } from '../rules-mana.mjs'
import { getBattlefieldTriggeredAbilities, getPlayerStatics, applyPermanentsEnterTapped } from '../card-rules.mjs'
import { queueTriggeredAbilities } from '../rules-stack.mjs'
import { annotateEntryOrigins } from '../engine/entry-origin.mjs'
import { askNextTriggerTargets, collectGraveyardDiffEvents, executeRuleInstruction, snapshotGraveyardAndEntryTracking } from './ward-and-stack-counters.mjs'
import { resolveTopOfStack } from './stack-resolution.mjs'

function resolvePendingKeywordChoiceInternal(
  seats,
  turnState,
  actorSeatId,
  choice,
  triggerDefinitions = [],
  getLocalLandCardName,
) {
  const pending = turnState.pendingKeywordChoice
  if (!pending) return { ok: false, error: 'There is no pending keyword choice.' }
  if (pending.chooserSeatId !== actorSeatId) {
    return { ok: false, error: 'Only the designated player can make this keyword choice.' }
  }
  if (!seats.some((seat) => seat.id === actorSeatId && seat.resumeToken && !seat.isEliminated)) {
    return { ok: false, error: 'The player making this keyword choice is no longer in the game.' }
  }
  if (pending.rhysticCavePayment) {
    const rawValue = typeof choice === 'boolean' ? (choice ? 'pay' : 'decline') : (choice?.value ?? choice)
    if (rawValue !== 'pay' && rawValue !== 'decline') {
      return { ok: false, error: 'Choose whether to pay {1} for Rhystic Cave.' }
    }
    return resolveRhysticCavePayment(seats, turnState, actorSeatId, rawValue === 'pay')
  }
  if (pending.kind === EFFECT_DECISION_KIND && typeof pending.procedureId === 'string') {
    return answerProcedureChoice(seats, turnState, pending, actorSeatId, choice, triggerDefinitions,
      getLocalLandCardName)
  }
  const stackObject = turnState.stack?.find((item) => item.id === pending.stackObjectId)
  if (!stackObject) {
    return { ok: false, error: 'The stack object for this keyword choice no longer exists.' }
  }
  if (pending.kind === EFFECT_DECISION_KIND) {
    const answered = answerEffectDecision(turnState, stackObject, pending, actorSeatId, choice, seats,
      getLocalLandCardName)
    if (!answered.ok) return answered
    turnState.prioritySeatId = null
    turnState.passedPrioritySeatIds = []
    return resolveTopOfStack(seats, turnState, triggerDefinitions, { resumingEffectDecision: true })
  }
  return { ok: false, error: 'This keyword choice is not supported.' }
}


// The players a resolving object's draws are for: each draw step in its
// effect programs (and in instructions still to be compiled) naming you, a
// seat, or a filled target or event slot.

function refreshPendingPayCostDecision(seats, turnState) {
  const pending = turnState?.pendingKeywordChoice
  if (pending?.kind !== 'effect-decision' || pending.rhysticCavePayment || pending.decision?.type !== 'payCost') return
  const decision = pending.decision
  if (!decision.mana || typeof decision.mana !== 'object') return
  const payer = seats.find((item) => item.id === pending.chooserSeatId && !item.isEliminated)
  if (!payer) return
  const affordable = (mana, life = 0) => Boolean(
    (life === 0 || payer.lifeTotal >= life)
    && getManaPayment(payer, mana, undefined, false, false, seats),
  )
  const ways = manaPaymentWays(decision.mana, affordable)
  decision.canPay = ways.length > 0
  if (decision.mana.hybrid) {
    decision.ways = ways.map(({ value, label }) => ({ value, label }))
  }
}

function applyManaAbilityGameOver(turnState, stateBasedActions) {
  turnState.gameOver = true
  turnState.winnerSeatId = stateBasedActions.winnerSeatId
  turnState.step = null
  turnState.activeSeatId = null
  turnState.prioritySeatId = null
  turnState.passedPrioritySeatIds = []
  turnState.stack = []
  turnState.pendingKeywordChoice = null
  delete turnState.pendingProcedure
}

export function activateManaAbility(seats, turnState, actorSeatId, ...requestedArgs) {
  if (requestedArgs[0] === 'player-mana-effect') {
    const res = activatePlayerManaEffect(seats, turnState, actorSeatId, requestedArgs[1] ?? 1, requestedArgs[2] ?? {}, { getPlayerStatics })
    if (res.ok) refreshPendingPayCostDecision(seats, turnState)
    return res
  }
  // The nine activation arguments of tapBasicLandForMana after the player.
  const activationArgs = Array.from({ length: 9 }, (_, index) => requestedArgs[index])
  const result = tapBasicLandForMana(seats, turnState, actorSeatId, ...activationArgs, { deferPostManaEffects: true })
  if (!result.ok) return result
  if (!Array.isArray(result.postManaEffects) || result.postManaEffects.length === 0) {
    if (result.stateBasedActions?.gameOver) {
      applyManaAbilityGameOver(turnState, result.stateBasedActions)
    } else {
      refreshPendingPayCostDecision(seats, turnState)
    }
    return result
  }
  const { postManaEffects, hasLifeCost, sourceCardId, events: baseEvents = [], ...manaSummary } = result
  const program = postManaEffects.map((item) => {
    if (item.kind === 'gainLife') {
      return { op: 'gainLife', players: { seat: item.seatId }, amount: item.amount }
    }
    const stillOnBattlefield = typeof item.sourceCardId === 'string' && Boolean(findBattlefieldCard(seats, item.sourceCardId))
    return {
      op: 'dealDamage',
      sourceCardId: item.sourceCardId,
      sourceControllerSeatId: item.sourceControllerSeatId,
      ...(!stillOnBattlefield && item.cardSnapshot ? { sourceCardSnapshot: item.cardSnapshot } : {}),
      targetSeatId: item.targetSeatId,
      amount: item.amount,
    }
  })
  const savedChoice = turnState.pendingKeywordChoice ? structuredClone(turnState.pendingKeywordChoice) : null
  const savedProcedure = turnState.pendingProcedure ? structuredClone(turnState.pendingProcedure) : null
  const savedOuter = {
    prioritySeatId: turnState.prioritySeatId ?? null,
    passedPrioritySeatIds: [...(turnState.passedPrioritySeatIds ?? [])],
    pendingKeywordChoice: savedChoice,
    pendingProcedure: savedProcedure,
  }
  const postEvents = []
  const started = startProcedure(seats, turnState, {
    kind: 'manaAbility',
    controllerSeatId: actorSeatId,
    ...(typeof sourceCardId === 'string' ? { sourceCardId } : {}),
    label: `${String(result.cardName ?? 'Mana ability').slice(0, 80)}`,
    program,
  }, postEvents)
  if (started.status === 'error') return { ok: false, error: started.error }
  if (started.status === 'waiting') {
    turnState.pendingProcedure.manaAbilityResume = {
      actorSeatId,
      cardName: result.cardName,
      manaResult: structuredClone(manaSummary),
      priorEvents: structuredClone([...baseEvents, ...postEvents]),
      hasLifeCost: hasLifeCost === true,
      savedOuter,
    }
    return {
      ...manaSummary,
      pendingReplacementOrder: true,
      pendingKeywordChoice: true,
      waitingForChoice: true,
      turnState,
    }
  }
  const events = [...baseEvents, ...postEvents]
  const stateBasedActions = performStateBasedActions(seats, turnState)
  events.push(...stateBasedActions.events)
  const damageAmount = postEvents
    .filter((ev) => ev?.type === 'damage-dealt' && ev.targetSeatId === actorSeatId && Number.isSafeInteger(ev.amount) && ev.amount > 0)
    .reduce((sum, ev) => sum + ev.amount, 0)
  const lifeGained = postEvents
    .filter((ev) => ev?.type === 'life-changed' && ev.seatId === actorSeatId && Number.isSafeInteger(ev.delta) && ev.delta > 0)
    .reduce((sum, ev) => sum + ev.delta, 0)
  if (stateBasedActions.gameOver) {
    applyManaAbilityGameOver(turnState, stateBasedActions)
  } else if (turnState.pendingKeywordChoice) {
    const chooserAlive = seats.some((s) => s.id === turnState.pendingKeywordChoice.chooserSeatId && s.resumeToken && !s.isEliminated)
    if (!chooserAlive) {
      turnState.pendingKeywordChoice = null
      delete turnState.pendingProcedure
      const activePlayers = seats.filter((s) => s.resumeToken && !s.isEliminated)
      turnState.prioritySeatId = activePlayers.some((s) => s.id === turnState.activeSeatId)
        ? turnState.activeSeatId
        : activePlayers[0]?.id ?? null
      turnState.passedPrioritySeatIds = []
    } else {
      refreshPendingPayCostDecision(seats, turnState)
    }
  } else {
    turnState.passedPrioritySeatIds = []
  }
  return {
    ...manaSummary,
    ...(damageAmount > 0 ? { damageAmount } : {}),
    ...(lifeGained > 0 ? { lifeGained } : {}),
    ...(events.length > 0 ? { events } : {}),
    stateBasedActions,
  }
}

// Ask for the next triggered ability's targets; triggers caused by targets
// chosen without asking (#338) are queued too.

export function finalizeProcedureStepResult(
  seats,
  turnState,
  stepResult,
  {
    actorSeatId,
    manaResume,
    events = [],
    triggerDefinitions = [],
  } = {},
) {
  if (!stepResult) return { ok: false, error: 'Procedure could not be resumed.' }
  if (stepResult.ok === false || stepResult.status === 'error') {
    return { ok: false, error: stepResult.error ?? 'Procedure could not be completed.' }
  }
  if (stepResult.status === 'waiting' || stepResult.status === 'halted') {
    if (manaResume && events.length > 0) {
      manaResume.priorEvents.push(...structuredClone(events))
    }
    return { ok: true, waitingForChoice: true, status: stepResult.status, events, turnState }
  }
  if (stepResult.kind === 'manaAbility') {
    const resumeActorSeatId = manaResume?.actorSeatId ?? actorSeatId
    const priorEvents = Array.isArray(manaResume?.priorEvents) ? manaResume.priorEvents : []
    const allEvents = [...priorEvents, ...events]
    const stateBasedActions = performStateBasedActions(seats, turnState)
    allEvents.push(...stateBasedActions.events)
    const damageAmount = allEvents
      .filter((ev) => ev?.type === 'damage-dealt' && ev.targetSeatId === resumeActorSeatId && Number.isSafeInteger(ev.amount) && ev.amount > 0)
      .reduce((sum, ev) => sum + ev.amount, 0)
    const lifeGained = allEvents
      .filter((ev) => ev?.type === 'life-changed' && ev.seatId === resumeActorSeatId && Number.isSafeInteger(ev.delta) && ev.delta > 0)
      .reduce((sum, ev) => sum + ev.delta, 0)
    let queuedTriggerCount = 0
    if (stateBasedActions.gameOver) {
      applyManaAbilityGameOver(turnState, stateBasedActions)
    } else {
      queuedTriggerCount = allEvents.length > 0
        ? queueTriggeredAbilities(seats, turnState, allEvents, triggerDefinitions)
        : 0
      const savedOuter = manaResume?.savedOuter
      const outerChoice = savedOuter?.pendingKeywordChoice ?? null
      const outerChooserAlive = Boolean(outerChoice
        && seats.some((s) => s.id === outerChoice.chooserSeatId && s.resumeToken && !s.isEliminated))
      if (!turnState.pendingKeywordChoice) {
        if (outerChoice && outerChooserAlive) {
          turnState.pendingKeywordChoice = outerChoice
          if (savedOuter.pendingProcedure) {
            turnState.pendingProcedure = savedOuter.pendingProcedure
          }
          turnState.prioritySeatId = savedOuter.prioritySeatId ?? null
          turnState.passedPrioritySeatIds = Array.isArray(savedOuter.passedPrioritySeatIds)
            ? [...savedOuter.passedPrioritySeatIds]
            : []
          refreshPendingPayCostDecision(seats, turnState)
        } else {
          askNextTriggerTargets(seats, turnState, triggerDefinitions)
          if (!turnState.pendingKeywordChoice) {
            const activePlayers = seats.filter((s) => s.resumeToken && !s.isEliminated)
            const savedPrio = savedOuter?.prioritySeatId
            const prioAlive = Number.isSafeInteger(savedPrio) && activePlayers.some((s) => s.id === savedPrio)
            turnState.prioritySeatId = prioAlive
              ? savedPrio
              : activePlayers.some((s) => s.id === turnState.activeSeatId)
                ? turnState.activeSeatId
                : activePlayers[0]?.id ?? null
            turnState.passedPrioritySeatIds = []
          }
        }
      }
    }
    return {
      ok: true,
      ...(manaResume?.manaResult ?? {}),
      ...(damageAmount > 0 ? { damageAmount } : {}),
      ...(lifeGained > 0 ? { lifeGained } : {}),
      ...(queuedTriggerCount > 0 ? { queuedTriggerCount } : {}),
      ...(stateBasedActions.eliminatedSeatIds?.length ? { eliminatedSeatIds: stateBasedActions.eliminatedSeatIds } : {}),
      stateBasedActions,
      waitingForChoice: Boolean(turnState.pendingKeywordChoice),
      events: allEvents,
      turnState,
    }
  }
  if (stepResult.kind === 'combatDamage' || stepResult.kind === 'beginTurnReplacement' || stepResult.kind === 'sbaDiesReplacement') {
    const resolution = completeProcedure(stepResult.kind, seats, turnState, stepResult.bindings ?? {},
      triggerDefinitions, events)
    if (!resolution?.ok) return { ok: false, error: resolution?.error ?? 'Procedure could not be completed.' }
    if (!turnState.pendingKeywordChoice) askNextTriggerTargets(seats, turnState, triggerDefinitions)
    return { ...resolution, waitingForChoice: Boolean(turnState.pendingKeywordChoice), events, turnState }
  }
  if (stepResult.kind === 'pregame') {
    const resolution = completeProcedure(stepResult.kind, seats, turnState, stepResult.bindings ?? {},
      triggerDefinitions, events)
    if (!resolution?.ok) return { ok: false, error: resolution?.error ?? 'Pregame action could not be completed.' }
    const nextState = resolution.turnState ?? turnState
    return { ...resolution, waitingForChoice: Boolean(nextState.pendingKeywordChoice), events, turnState: nextState }
  }
  const resumedEntering = events.flatMap((event) => [event, ...(Array.isArray(event.returnedPermanentEntries) ? event.returnedPermanentEntries : [])])
  const resumedEnteringCount = resumedEntering.length
  if (resumedEntering.some((event) => event.type === 'permanent-entered')) {
    applyLandEntries(seats, turnState, resumedEntering)
    applyPermanentsEnterTapped(seats, resumedEntering, turnState)
    events.push(...resumedEntering.slice(resumedEnteringCount))
    for (let i = events.length - 1; i >= 0; i -= 1) {
      if (events[i]?.replacedByExile === true) events.splice(i, 1)
    }
  }
  markPendingEntryPrograms(seats, events)
  const stateBasedActions = performStateBasedActions(seats, turnState)
  events.push(...stateBasedActions.events)
  const queuedTriggerCount = queueTriggeredAbilities(seats, turnState, events, triggerDefinitions)
  if (!turnState.pendingKeywordChoice) askNextTriggerTargets(seats, turnState, triggerDefinitions)
  if (!turnState.pendingKeywordChoice) {
    const activePlayers = seats.filter((seat) => seat.resumeToken && !seat.isEliminated)
    if (!Number.isSafeInteger(turnState.activeSeatId)) {
      turnState.prioritySeatId = null
      turnState.passedPrioritySeatIds = []
    } else if (stepResult.kind === 'activationTarget') {
      turnState.prioritySeatId = stepResult.controllerSeatId
      turnState.passedPrioritySeatIds = []
    } else if ((stepResult.kind === 'cleanupDiscard' && (turnState.stack ?? []).length === 0) || stepResult.kind === 'copyTargets') {
      // Cleanup (when no triggers/SBAs put anything on the stack, CR 514.3a): the active player continues the step.
      turnState.prioritySeatId = actorSeatId
      turnState.passedPrioritySeatIds = activePlayers.filter((seat) => seat.id !== actorSeatId).map((seat) => seat.id)
    } else {
      turnState.prioritySeatId = activePlayers.some((seat) => seat.id === turnState.activeSeatId)
        ? turnState.activeSeatId : activePlayers[0]?.id ?? null
      turnState.passedPrioritySeatIds = []
    }
  }
  const cleanupDiscardedCards = events.filter((event) => event.type === 'card-discarded' && event.cleanupDiscard)
    .map((event) => ({ cardName: event.cardName }))
  const autoContinueStep = !turnState.pendingKeywordChoice
    && (stepResult.kind === 'copyTargets'
      || (stepResult.kind === 'cleanupDiscard' && (turnState.stack ?? []).length === 0))
  return {
    ok: true,
    waitingForChoice: Boolean(turnState.pendingKeywordChoice),
    // The cleanup step (with empty stack) or the copies go on with the answering player's pass (answerKeywordChoice).
    ...(autoContinueStep ? { continuePriority: true } : {}),
    ...(queuedTriggerCount > 0 ? { queuedTriggerCount } : {}),
    ...(cleanupDiscardedCards.length > 0 ? { cleanupDiscardedCards } : {}),
    events,
    turnState,
  }
}

function answerProcedureChoice(seats, turnState, pending, actorSeatId, choice, triggerDefinitions,
  getLocalLandCardName) {
  const manaResume = turnState.pendingProcedure?.kind === 'manaAbility'
    ? turnState.pendingProcedure.manaAbilityResume
    : undefined
  const events = []
  const answered = answerProcedure(seats, turnState, pending, actorSeatId, choice, events, getLocalLandCardName)
  if (!answered.ok) return answered
  return finalizeProcedureStepResult(seats, turnState, answered, {
    actorSeatId,
    manaResume,
    events,
    triggerDefinitions,
  })
}

export function resolvePendingKeywordChoice(
  seats,
  turnState,
  actorSeatId,
  choice,
  triggerDefinitions = [],
  getLocalLandCardName,
) {
  const movementSnapshot = snapshotGraveyardAndEntryTracking(seats)
  const pendingChoiceBefore = turnState.pendingKeywordChoice
  const result = resolvePendingKeywordChoiceInternal(
    seats,
    turnState,
    actorSeatId,
    choice,
    triggerDefinitions,
    getLocalLandCardName,
  )
  if (!result.ok) return result
  annotateEntryOrigins(result.events, 0, movementSnapshot.entryZonesBefore)
  // Moves made while an effect resumed inside executeRuleInstruction were
  // already reported there; report each card only once.
  const resolvingEvents = (result.turnState ?? turnState).stack?.find((item) =>
    item.id === pendingChoiceBefore?.stackObjectId)?.pendingResolutionEvents ?? []
  const events = collectGraveyardDiffEvents(
    seats,
    movementSnapshot,
    result.events ?? [],
    resolvingEvents,
    true,
  )
  if (events.length > 0) {
    const nextTurnState = result.turnState ?? turnState
    const resolvingStackObject = nextTurnState.stack?.find((item) =>
      item.id === pendingChoiceBefore?.stackObjectId)
    if (resolvingStackObject) {
      resolvingStackObject.pendingResolutionEvents ??= []
      resolvingStackObject.pendingResolutionEvents.push(...events)
    } else {
      queueTriggeredAbilities(
        seats,
        nextTurnState,
        events,
        getBattlefieldTriggeredAbilities(seats, events, nextTurnState),
      )
    }
  }
  return result
}

// HQ1: "if this is the second time this ability has resolved this turn": an
// ability that reads the count is counted as it begins to resolve, by its
// source (as that object) and its text.
