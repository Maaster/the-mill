// Synchronous in-memory rules action dispatcher for the AI simulator (Issue #30 / Phase 5a).
// Mirrors the server Socket.IO handlers (`casting-and-ability-handlers.mjs`,
// `combat-and-priority-handlers.mjs`, `pending-choice-handlers.mjs`,
// `pregame-and-variant-handlers.mjs`, and `priority-runner.mjs`) without Socket.IO,
// undo snapshots, replay persistence, or game-log I/O.

import {
  applyTargetGroupToPayload, pickAttackSacrificeAnswer, pickTargetGroupAnswer,
} from './decision-responder.mjs'
import { solveManaForCost } from './mana-solver.mjs'
import { createRng } from './rng.mjs'
import {
  cardHasRule, getBattlefieldTriggeredAbilities, getCardAdventureSpellDefinition, getCardLandRulesDefinitions,
  getCardRuleDefinition, getCardRuleDefinitionRaw, getCardSpellDefinition, refreshBattlefieldRuleEffects,
} from '../card-rules.mjs'
import {
  advanceCombatStep, advanceTurnWithCombat, answerKeywordChoice, assignCamouflagePiles,
  declareAttacker, declareBlocker, orderCombatBlockers, passPriority, resolveCombatDamage, unassignBlocker,
} from '../combat-rules.mjs'
import { landPlayOrigin } from '../engine/entry-origin.mjs'
import { resumeHaltedProcedure } from '../engine/index.mjs'
import { performRollPlanarDie } from '../engine/planechase.mjs'
import { lockInOpeningHand } from '../engine/pregame.mjs'
import { getRoomDoorFaces } from '../faces/room-rules.mjs'
import { clientCastOptions, clientCastTargets, findCastCard, findKeywordAbilityCard } from '../rules-casting/client-cast.mjs'
import {
  activateGuardianAngelAction, activateKeywordAbility, activateLandAbility, activateManaAbility,
  castCompanion, castSpell, cycleCard, discardCirclingVultures, discardMadnessCard, markMiracleDraw,
  payQuenchableFireUpkeep, paySearchLockExemption, performStateBasedActions, playBasicLand,
  queueTriggeredAbilities, resolveMadness, resolveTopOfStack, resolveWardPayment,
} from '../rules-engine.mjs'
import { withTriggeredManaChoice } from '../rules-mana/triggered-mana.mjs'
import { finalizeProcedureStepResult } from '../rules-resolution/choice-dispatch.mjs'
import { hasPendingInteraction } from '../rules-state/pending-interaction.mjs'
import {
  beginInspection, mulligan, resolveCascade, resolveDiscover, resolveInspection, resolveLandcycling,
} from '../table/library-actions.mjs'
import { serializeSeats, serializeTurnStateForSocket } from '../table-view.mjs'

const BASIC_AND_COMMON_LANDS = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest', 'Wastes', 'Command Tower']
const MAX_TARGET_GROUP_ROUNDS = 6
const cachedPlainSpellDefinitions = new Map()

const FAST_SKIP_NON_ENTRY_EVENT_TYPES = new Set([
  'stack-object-put-on-stack', 'target-chosen', 'spell-cast', 'spell-targeted', 'ability-targeted',
  'crime-committed', 'damage-dealt', 'life-changed', 'permanent-tapped', 'permanent-became-tapped',
  'mana-added', 'mana-produced', 'mana-ability-resolved', 'creature-attacks', 'creature-attacks-alone',
])

const EVERGREEN_NON_TRIGGER_KEYWORDS = new Set([
  'Flying', 'Vigilance', 'First strike', 'Double strike', 'Trample',
  'Deathtouch', 'Lifelink', 'Haste', 'Reach', 'Menace', 'Defender',
  'Hexproof', 'Shroud', 'Indestructible', 'Flash',
])

function getCachedSpellDefinitionForSim(card, faceIndex, adventureFaceIndex) {
  if (adventureFaceIndex !== undefined) return getCardAdventureSpellDefinition(card, adventureFaceIndex)
  const isPlain = card && typeof card.name === 'string'
    && !card.isToken && !card.isTransformed && !card.mutateStack && !card.sculptingSteelCopied
    && !card.textBoxExchange && !card.copiedDefinitionName && !card.unlockedRoomDoors
    && !Array.isArray(card.card_faces)
  if (!isPlain) return getCardSpellDefinition(card, faceIndex)
  const key = `${card.name}\0${card.oracle_text ?? ''}\0${faceIndex ?? ''}`
  if (cachedPlainSpellDefinitions.has(key)) return cachedPlainSpellDefinitions.get(key)
  const def = getCardSpellDefinition(card, faceIndex)
  if (cachedPlainSpellDefinitions.size < 2048) cachedPlainSpellDefinitions.set(key, def)
  return def
}

function cardCouldHaveTriggeredAbilities(card) {
  if (!card || typeof card !== 'object' || card.isSimulatedUnknown === true) return false
  if (card.isToken || card.isTransformed || card.mutateStack || card.sculptingSteelCopied
    || card.textBoxExchange || card.monumentToPerfectionAnimated || card.copiedDefinitionName
    || card.machineGodEffigyCopied || card.imposterMechCopied || card.irencragTransformed
    || card.isDisguisedFaceDown || card.isCloakedFaceDown
    || card.requiemMonolithDamageTriggerTurnNumber !== undefined
    || card.landGrantedTreasureTriggerTurnNumber !== undefined
    || card.herdHeirloomCombatDrawUntilTurnNumber !== undefined
    || (Array.isArray(card.copiedTriggeredAbilities) && card.copiedTriggeredAbilities.length > 0)) {
    return true
  }
  if (Array.isArray(card.keywords)) {
    for (let i = 0; i < card.keywords.length; i += 1) {
      if (!EVERGREEN_NON_TRIGGER_KEYWORDS.has(card.keywords[i])) return true
    }
  }
  const rawRule = getCardRuleDefinitionRaw(card)
  if (rawRule && ((Array.isArray(rawRule.triggeredAbilities) && rawRule.triggeredAbilities.length > 0)
    || rawRule.statics || rawRule.caseRule || rawRule.hauntTrigger)) {
    return true
  }
  return Array.isArray(card.landRulesDefinition?.triggeredAbilities)
    && card.landRulesDefinition.triggeredAbilities.length > 0
}

function boardHasAnyPotentialTriggersOrEffects(seats, turnState) {
  if (
    (Array.isArray(turnState.activePlanes) && turnState.activePlanes.length > 0)
    || (Array.isArray(turnState.delayedTriggers) && turnState.delayedTriggers.length > 0)
    || (Array.isArray(turnState.playerEffects) && turnState.playerEffects.length > 0)
    || (Array.isArray(turnState.continuousEffects) && turnState.continuousEffects.length > 0)
    || (Array.isArray(turnState.replacementEffects) && turnState.replacementEffects.length > 0)
    || (turnState.ringLevelsBySeatId && Object.keys(turnState.ringLevelsBySeatId).length > 0)
  ) {
    return true
  }
  for (let s = 0; s < seats.length; s += 1) {
    const seat = seats[s]
    if (!seat) continue
    if (seat.hasEnduringStory === true
      || (Array.isArray(seat.stickerSheets) && seat.stickerSheets.length > 0)
      || (Array.isArray(seat.phasedOutPermanentGroups) && seat.phasedOutPermanentGroups.length > 0)) {
      return true
    }
    for (const zone of [seat.battlefieldCards, seat.graveyardCards, seat.exileCards, seat.handCards]) {
      if (!Array.isArray(zone)) continue
      for (let i = 0; i < zone.length; i += 1) {
        if (cardCouldHaveTriggeredAbilities(zone[i])) return true
      }
    }
    if (cardCouldHaveTriggeredAbilities(seat.commanderCard) || cardCouldHaveTriggeredAbilities(seat.partnerCommanderCard)) {
      return true
    }
  }
  const stack = turnState.stack
  if (Array.isArray(stack)) {
    for (let i = 0; i < stack.length; i += 1) {
      if (cardCouldHaveTriggeredAbilities(stack[i]?.cardSnapshot)) return true
    }
  }
  return false
}

function getSimTriggeredAbilities(seats, events = [], turnState = {}) {
  if (!Array.isArray(events) || events.length === 0) return []
  for (let i = 0; i < events.length; i += 1) {
    const ev = events[i]
    if (!ev || !FAST_SKIP_NON_ENTRY_EVENT_TYPES.has(ev.type)
      || ev.earthbendReturn === true || Array.isArray(ev.returnedPermanentEntries)) {
      return getBattlefieldTriggeredAbilities(seats, events, turnState)
    }
  }
  if (boardHasAnyPotentialTriggersOrEffects(seats, turnState)) {
    return getBattlefieldTriggeredAbilities(seats, events, turnState)
  }
  return []
}

export function syncTurnStateInPlace(targetTurnState, nextTurnState) {
  if (!nextTurnState || nextTurnState === targetTurnState) return targetTurnState
  for (const key of Object.keys(targetTurnState)) {
    if (!Object.prototype.hasOwnProperty.call(nextTurnState, key)) delete targetTurnState[key]
  }
  for (const sym of Object.getOwnPropertySymbols(targetTurnState)) {
    if (!Object.prototype.hasOwnProperty.call(nextTurnState, sym)) delete targetTurnState[sym]
  }
  Object.assign(targetTurnState, nextTurnState)
  for (const sym of Object.getOwnPropertySymbols(nextTurnState)) {
    targetTurnState[sym] = nextTurnState[sym]
  }
  return targetTurnState
}

export function projectSimulationViewForSeat(simSeats, simTurnState, viewerSeatId) {
  const viewerSeat = Array.isArray(simSeats) ? simSeats.find((seat) => seat?.id === viewerSeatId) : null
  const socketId = viewerSeat?.ownerSocketId ?? null
  return {
    seats: serializeSeats(simSeats, simTurnState, socketId),
    turnState: serializeTurnStateForSocket(simSeats, simTurnState, socketId),
  }
}

export function syncSeatCountsAndBattlefieldPostStep(seats, turnState, { refreshEffects = true } = {}) {
  for (const seat of seats) {
    if (!seat) continue
    if (Array.isArray(seat.handCards)) seat.handCount = seat.handCards.length
    if (Array.isArray(seat.mainDeck)) seat.deckCount = seat.mainDeck.length
    if (Array.isArray(seat.graveyardCards)) seat.graveyardCount = seat.graveyardCards.length
    if (Array.isArray(seat.exileCards)) seat.exileCount = seat.exileCards.length
    for (const card of seat.battlefieldCards ?? []) {
      if (card && card.enteredTurnNumber === undefined) card.enteredTurnNumber = turnState.turnNumber ?? 1
      if (card && (!Number.isFinite(card.x) || !Number.isFinite(card.y))) {
        card.x = 50
        card.y = 50
      }
    }
  }
  if (refreshEffects && turnState.rulesEnabled && !turnState.gameOver) {
    refreshBattlefieldRuleEffects(seats, turnState)
  }
}

function applySbaIfReady(seats, turnState, collectedEvents) {
  if (!turnState.rulesEnabled || turnState.gameOver) return null
  if (turnState.pendingKeywordChoice || turnState.pendingProcedure || turnState.pendingWardPayment) return null
  if (Number.isSafeInteger(turnState.pendingInspectionSeatId)) return null
  if (hasPendingInteraction(turnState, seats, { onlyKinds: ['discover', 'cascade', 'madness', 'landcycling'] })) return null
  const sba = performStateBasedActions(seats, turnState)
  if (Array.isArray(sba?.events) && sba.events.length > 0) {
    collectedEvents.push(...sba.events)
    const triggered = getBattlefieldTriggeredAbilities(seats, sba.events, turnState)
    if (triggered.length > 0) queueTriggeredAbilities(seats, turnState, sba.events, triggered)
  }
  if (sba?.gameOver) {
    turnState.gameOver = true
    turnState.winnerSeatId = sba.winnerSeatId
    turnState.step = null
    turnState.activeSeatId = null
    turnState.prioritySeatId = null
    turnState.stack = []
  }
  return sba
}

function resolveLocalLandNameFallback(seats, name, customResolver) {
  if (typeof customResolver === 'function') return customResolver(name)
  if (typeof name !== 'string' || !name.trim()) return null
  const trimmed = name.trim()
  const lower = trimmed.toLowerCase()
  const basicHit = BASIC_AND_COMMON_LANDS.find((land) => land.toLowerCase() === lower)
  if (basicHit) return basicHit
  for (const seat of seats) {
    for (const zone of [seat.battlefieldCards, seat.handCards, seat.graveyardCards, seat.exileCards]) {
      const hit = (zone ?? []).find(
        (c) => typeof c?.name === 'string' && c.name.toLowerCase() === lower && /\bLand\b/i.test(c.type_line ?? ''),
      )
      if (hit) return hit.name
    }
  }
  const defs = getCardLandRulesDefinitions({ name: trimmed })
  return Array.isArray(defs) && defs.some(Boolean) ? trimmed : null
}

function executeSingleManaActivation(seats, turnState, seatId, payload, collectedEvents) {
  const isAbility = payload?.kind === 'ability'
  const chosenColor = payload?.manaColor ?? payload?.chosenManaColor
  const response = withTriggeredManaChoice(turnState, payload?.triggeredManaColors, () =>
    isAbility
      ? activateLandAbility(
          seats, turnState, seatId,
          payload?.cardId, payload?.abilityIndex ?? payload?.manaOptionIndex ?? 0,
          undefined, undefined, undefined, undefined, undefined,
          undefined, undefined, undefined, undefined, undefined,
          undefined, chosenColor, payload?.manaColors,
        )
      : activateManaAbility(
          seats, turnState, seatId,
          payload?.cardId, chosenColor, payload?.manaOptionIndex, payload?.manaAmount,
          payload?.tappedCreatureCardId, payload?.sacrificeCardId, payload?.graveyardCardIds,
          payload?.manaColors, payload?.creatureType,
        ),
  )
  if (!response?.ok) return response ?? { ok: false, error: 'Mana ability failed.' }
  const events = [...(response.events ?? []), ...(response.event ? [response.event] : [])]
  if (events.length > 0) collectedEvents.push(...events)
  if (response.pendingReplacementOrder || response.pendingKeywordChoice) {
    return { ...response, ok: true, pendingReplacementOrder: true, waitingForChoice: true }
  }
  if (events.length > 0) {
    const triggered = getSimTriggeredAbilities(seats, events, turnState)
    response.queuedTriggerCount = triggered.length > 0
      ? queueTriggeredAbilities(seats, turnState, events, triggered)
      : 0
  }
  if (isAbility) applySbaIfReady(seats, turnState, collectedEvents)
  return response
}

export function executeSimulatedManaPlan(seats, turnState, seatId, manaPlan, collectedEvents) {
  if (!Array.isArray(manaPlan) || manaPlan.length === 0) return { ok: true }
  for (const sel of manaPlan) {
    const res = executeSingleManaActivation(seats, turnState, seatId, sel, collectedEvents)
    if (!res?.ok) {
      return { ok: false, error: `Mana tap failed: ${res?.error ?? 'unknown error'}`, phase: 'mana-tap', response: res }
    }
    if (res.pendingReplacementOrder || res.pendingKeywordChoice) {
      return { ok: true, pendingReplacementOrder: true, waitingForChoice: true, response: res }
    }
  }
  return { ok: true }
}

function queueLandEntryTriggersInSim(seats, turnState, seat, cardId, additionalEvents = [], sourceZone = 'hand') {
  const card = (seat.battlefieldCards ?? []).find((item) => item.id === cardId)
  if (!card) return 0
  if (
    additionalEvents.length === 0
    && /^Basic Land\b/i.test(card.type_line ?? '')
    && !boardHasAnyPotentialTriggersOrEffects(seats, turnState)
  ) {
    return 0
  }
  const events = [
    ...additionalEvents,
    {
      type: 'permanent-entered',
      cardId,
      seatId: seat.id,
      ownerSeatId: seat.id,
      name: card.name,
      scryfallUri: card.scryfall_uri,
      typeLine: card.type_line,
      keywords: card.keywords ?? [],
      keywordValues: card.keywordValues,
      tokens: card.tokens ?? [],
      sourceZone,
      ...(landPlayOrigin(sourceZone) ? { enteredFromZone: landPlayOrigin(sourceZone), enteredFromSeatId: card.ownerSeatId ?? seat.id } : {}),
      ...(Number.isSafeInteger(card.loreCounters) ? { chapterNumber: card.loreCounters } : {}),
    },
    {
      type: 'land-played',
      cardId,
      seatId: seat.id,
      ownerSeatId: seat.id,
      name: card.name,
      typeLine: card.type_line,
      sourceZone,
    },
  ]
  return queueTriggeredAbilities(seats, turnState, events, getBattlefieldTriggeredAbilities(seats, events, turnState))
}

function resumeHaltedProcedureInSim(seats, turnState, seat, initialEvents) {
  const pendingProcedure = turnState.pendingProcedure
  if (!pendingProcedure?.halted) return null
  const manaResume = pendingProcedure.kind === 'manaAbility' ? pendingProcedure.manaAbilityResume : undefined
  const procedureEvents = [...(initialEvents ?? [])]
  const resumed = resumeHaltedProcedure(seats, turnState, procedureEvents)
  if (!resumed) return null
  const finalized = finalizeProcedureStepResult(
    seats,
    turnState,
    {
      ...resumed,
      controllerSeatId: pendingProcedure.controllerSeatId,
      ...(resumed.status === 'done' ? { bindings: structuredClone(pendingProcedure.continuation?.bindings ?? {}) } : {}),
    },
    { actorSeatId: seat.id, manaResume, events: procedureEvents, triggerDefinitions: getBattlefieldTriggeredAbilities },
  )
  if (finalized.ok && finalized.turnState) syncTurnStateInPlace(turnState, finalized.turnState)
  return finalized
}

function dispatchCastSpellInSim(seats, turnState, seat, rawPayload, rng, collectedEvents) {
  let currentPayload = { ...(rawPayload ?? {}) }
  let autoTapRetried = false
  let targetGroupRounds = 0

  while (true) {
    const sourceZone = currentPayload.sourceZone ?? 'hand'
    const card = findCastCard(seats, turnState, seat, sourceZone, currentPayload.cardId)
    if (!card || card.id !== currentPayload.cardId) {
      return { ok: false, error: 'That card is not available to cast from the selected zone.' }
    }
    const roomFaces = getRoomDoorFaces(card)
    const roomDoorIndex = currentPayload.roomDoorIndex
    if (roomFaces && (!Number.isSafeInteger(roomDoorIndex) || roomDoorIndex < 0 || roomDoorIndex >= roomFaces.length)) {
      return { ok: false, error: 'Choose one of the Room doors before casting this card.' }
    }
    const adventureFaceIndex = currentPayload.adventureFaceIndex
    const splitFaceIndex = currentPayload.splitFaceIndex === 0 || currentPayload.splitFaceIndex === 1
      ? currentPayload.splitFaceIndex
      : undefined
    const definition = getCachedSpellDefinitionForSim(card, roomFaces ? roomDoorIndex : splitFaceIndex, adventureFaceIndex)
    if (!definition) return { ok: false, error: 'This card does not have a rules definition yet.' }

    const res = castSpell(
      seats, turnState, seat.id, card.id, definition,
      clientCastTargets(currentPayload), getSimTriggeredAbilities,
      { ...clientCastOptions(currentPayload), sourceZone, roomDoorIndex, adventureFaceIndex, splitFaceIndex },
    )
    if (res?.ok) {
      if (res.turnState) syncTurnStateInPlace(turnState, res.turnState)
      if (Array.isArray(res.events)) collectedEvents.push(...res.events)
      return res
    }
    if (res?.targetGroupChoice && targetGroupRounds < MAX_TARGET_GROUP_ROUNDS) {
      targetGroupRounds += 1
      const groupVal = pickTargetGroupAnswer(res.targetGroupChoice, seats, seat.id, rng)
      currentPayload = applyTargetGroupToPayload(currentPayload, res.targetGroupChoice, groupVal)
      continue
    }
    if (res?.neededManaCost && !autoTapRetried) {
      autoTapRetried = true
      const projected = projectSimulationViewForSeat(seats, turnState, seat.id)
      const projectedSeat = projected.seats.find((s) => s.id === seat.id)
      const solved = solveManaForCost(projected.seats, projectedSeat, res.neededManaCost, {
        flags: { allowAnyColor: res.allowAnyColor === true, allowAnyType: res.allowAnyType === true },
        turnState: projected.turnState,
      })
      if (solved.canPay && solved.selections.length > 0) {
        const extraTap = executeSimulatedManaPlan(seats, turnState, seat.id, solved.selections, collectedEvents)
        if (extraTap.pendingReplacementOrder) return extraTap
        if (extraTap.ok) continue
      }
    }
    return res ?? { ok: false, error: 'Spell cast rejected.' }
  }
}

export function dispatchSimulatedEvent(seats, turnState, seat, eventName, rawPayload, options, collectedEvents) {
  const rng = options.rng ?? createRng(options.seed ?? 1)

  switch (eventName) {
    case 'tap-land-for-mana':
      return executeSingleManaActivation(seats, turnState, seat.id, rawPayload, collectedEvents)

    case 'play-land': {
      const payload = rawPayload ?? {}
      if (
        payload.sourceZone !== undefined
        && !['hand', 'graveyard', 'mayhem', 'landImpulse', 'ubaMask', 'tabletDiscovery', 'libraryTop', 'sideboard'].includes(payload.sourceZone)
      ) {
        return { ok: false, error: 'That land cannot be played from the selected zone.' }
      }
      const sourceZone = payload.sourceZone === 'mayhem' ? 'graveyard' : (payload.sourceZone ?? 'hand')
      const response = playBasicLand(seats, turnState, seat.id, payload.cardId, {
        ...payload,
        x: typeof payload.x === 'number' ? payload.x : 50,
        y: typeof payload.y === 'number' ? payload.y : 50,
        sourceZone,
      })
      if (!response?.ok) return response ?? { ok: false, error: 'Land play rejected.' }
      if (Array.isArray(response.events)) collectedEvents.push(...response.events)
      response.queuedTriggerCount = response.destination === 'graveyard'
        ? 0
        : queueLandEntryTriggersInSim(seats, turnState, seat, response.cardId, response.events ?? [], response.sourceZone ?? 'hand')
      if ((response.sacrificedCards?.length ?? 0) > 0 || (response.lifePaid ?? 0) > 0) {
        applySbaIfReady(seats, turnState, collectedEvents)
      }
      return response
    }

    case 'cast-rule-spell':
    case 'cast-spell':
      return dispatchCastSpellInSim(seats, turnState, seat, rawPayload, rng, collectedEvents)

    case 'cast-discover':
      return dispatchCastSpellInSim(seats, turnState, seat, {
        ...(rawPayload && typeof rawPayload === 'object' ? rawPayload : {}),
        cardId: rawPayload?.cardId ?? seat.pendingDiscover?.card?.id,
        sourceZone: rawPayload?.sourceZone ?? 'discover',
      }, rng, collectedEvents)

    case 'cast-cascade':
      return dispatchCastSpellInSim(seats, turnState, seat, {
        ...(rawPayload && typeof rawPayload === 'object' ? rawPayload : {}),
        cardId: rawPayload?.cardId ?? seat.pendingCascade?.card?.id,
        sourceZone: rawPayload?.sourceZone ?? 'cascade',
      }, rng, collectedEvents)

    case 'cast-offer':
      return dispatchCastSpellInSim(seats, turnState, seat, {
        ...(rawPayload && typeof rawPayload === 'object' ? rawPayload : {}),
        sourceZone: rawPayload?.sourceZone ?? turnState.pendingKeywordChoice?.decision?.sourceZone ?? 'effect',
      }, rng, collectedEvents)

    case 'activate-land-ability': {
      let currentPayload = { ...(rawPayload ?? {}) }
      let targetGroupRounds = 0
      while (true) {
        const response = withTriggeredManaChoice(turnState, currentPayload.triggeredManaColors, () =>
          activateLandAbility(
            seats, turnState, seat.id,
            currentPayload.cardId, currentPayload.abilityIndex, currentPayload.targetCardId,
            currentPayload.xValue, currentPayload.targetSeatId, currentPayload.discardCardId,
            currentPayload.graveyardCardId, currentPayload.sacrificeCreatureCardId,
            currentPayload.sacrificeLandCardId, currentPayload.graveyardCostCardIds,
            currentPayload.additionalPermanentCostCardIds, currentPayload.secondTargetCardId,
            currentPayload.targetStackObjectId, currentPayload.manaColor, currentPayload.manaColors,
            currentPayload.hybridManaPayments, currentPayload.targetCardIds,
            currentPayload.selectedTargetSeatIds, currentPayload.damageTargetSeatId,
            currentPayload.discardCardIds, currentPayload.chosenCardName,
            currentPayload.chosenDamageSourceCardId, currentPayload.secondTargetCounterRemovals,
            currentPayload.modeChoiceId, currentPayload.targetDivisions, currentPayload.costPayments,
            currentPayload.sourceCounterRemovals, currentPayload.targetGroups, currentPayload.askTargetGroups,
          ),
        )
        if (response?.ok) {
          const events = [...(response.events ?? []), ...(response.event ? [response.event] : [])]
          collectedEvents.push(...events)
          response.queuedTriggerCount = queueTriggeredAbilities(
            seats, turnState, events, getBattlefieldTriggeredAbilities(seats, events, turnState),
          )
          applySbaIfReady(seats, turnState, collectedEvents)
          return response
        }
        if (response?.targetGroupChoice && targetGroupRounds < MAX_TARGET_GROUP_ROUNDS) {
          targetGroupRounds += 1
          const groupVal = pickTargetGroupAnswer(response.targetGroupChoice, seats, seat.id, rng)
          currentPayload = applyTargetGroupToPayload(currentPayload, response.targetGroupChoice, groupVal)
          continue
        }
        return response ?? { ok: false, error: 'Activated ability rejected.' }
      }
    }

    case 'activate-keyword-ability': {
      let currentPayload = { ...(rawPayload ?? {}) }
      let targetGroupRounds = 0
      const abilityName = currentPayload.abilityName
      const { zone: sourceZone, card } = findKeywordAbilityCard(seats, turnState, seat, abilityName, currentPayload.cardId)
      if (!card || card.id !== currentPayload.cardId) return { ok: false, error: `That card is not in your ${sourceZone}.` }
      while (true) {
        const response = activateKeywordAbility(
          seats, turnState, seat.id, card.id, abilityName,
          currentPayload.targetCardId, getBattlefieldTriggeredAbilities,
          currentPayload.crewCardIds, currentPayload.exhaustAbilityIndex,
          currentPayload.costCardIds, currentPayload.discardCardId,
          currentPayload.specializeColor, currentPayload.keywordCostIndex,
          currentPayload.equipCounterType, currentPayload.exhaustXValue,
          currentPayload.targetSeatId, currentPayload.targetSeatIds,
          currentPayload.targetGroups, currentPayload.askTargetGroups === true,
        )
        if (response?.ok) {
          if (Array.isArray(response.events)) collectedEvents.push(...response.events)
          applySbaIfReady(seats, turnState, collectedEvents)
          return response
        }
        if (response?.targetGroupChoice && targetGroupRounds < MAX_TARGET_GROUP_ROUNDS) {
          targetGroupRounds += 1
          const groupVal = pickTargetGroupAnswer(response.targetGroupChoice, seats, seat.id, rng)
          currentPayload = applyTargetGroupToPayload(currentPayload, response.targetGroupChoice, groupVal)
          continue
        }
        return response ?? { ok: false, error: 'Keyword ability rejected.' }
      }
    }

    case 'cycle-card': {
      const payload = rawPayload ?? {}
      const response = cycleCard(
        seats, turnState, seat.id, payload.cardId, getBattlefieldTriggeredAbilities,
        payload.abilityName, payload.xValue,
        typeof payload.sacrificeCardId === 'string' ? { sacrificeCardId: payload.sacrificeCardId } : {},
      )
      if (response?.ok) {
        if (Array.isArray(response.events)) collectedEvents.push(...response.events)
        applySbaIfReady(seats, turnState, collectedEvents)
      }
      return response
    }

    case 'cast-companion': {
      const response = castCompanion(seats, turnState, seat.id)
      if (response?.ok) applySbaIfReady(seats, turnState, collectedEvents)
      return response
    }

    case 'discard-card': {
      const handCard = (seat.handCards ?? []).find((item) => item.id === rawPayload?.cardId)
      const isVultures = Boolean(
        turnState?.rulesEnabled && handCard
        && (cardHasRule(handCard, 'circlingVulturesDiscardSpecialAction', seats, turnState) === true
          || getCardRuleDefinition(handCard)?.circlingVulturesDiscardSpecialAction === true),
      )
      const response = isVultures
        ? discardCirclingVultures(seats, turnState, seat.id, rawPayload?.cardId)
        : discardMadnessCard(seat, rawPayload?.cardId, turnState)
      if (response?.ok) applySbaIfReady(seats, turnState, collectedEvents)
      return response
    }

    case 'take-special-action': {
      const kind = rawPayload?.kind
      let response
      if (kind === 'leonin-arbiter') {
        response = paySearchLockExemption(seats, turnState, seat.id, rawPayload?.cardId ?? rawPayload?.arbiterCardId ?? null)
        if (response?.ok && Array.isArray(response.events) && response.events.length > 0) {
          collectedEvents.push(...response.events)
          queueTriggeredAbilities(seats, turnState, response.events, getBattlefieldTriggeredAbilities(seats, response.events, turnState))
        }
      } else if (kind === 'circling-vultures') {
        response = discardCirclingVultures(seats, turnState, seat.id, rawPayload?.cardId)
      } else if (kind === 'quenchable-fire') {
        response = payQuenchableFireUpkeep(seats, turnState, seat.id, rawPayload?.entryId ?? null)
      } else if (kind === 'guardian-angel') {
        response = activateGuardianAngelAction(seats, turnState, seat.id, rawPayload?.actionId)
      } else if (kind === 'camouflage') {
        response = assignCamouflagePiles(seats, turnState, seat.id, rawPayload?.piles)
      } else {
        return { ok: false, error: 'Unknown special action.' }
      }
      if (response?.ok) applySbaIfReady(seats, turnState, collectedEvents)
      return response
    }

    case 'roll-planar-die': {
      const events = []
      const response = performRollPlanarDie(seats, turnState, seat.id, { isSpecialAction: true }, events)
      if (!response?.ok) return response
      collectedEvents.push(...events)
      refreshBattlefieldRuleEffects(seats, turnState)
      const triggered = getBattlefieldTriggeredAbilities(seats, events, turnState)
      if (triggered.length > 0) queueTriggeredAbilities(seats, turnState, events, triggered)
      applySbaIfReady(seats, turnState, collectedEvents)
      return response
    }

    case 'declare-attacker': {
      if (turnState.activeSeatId !== seat.id) return { ok: false, error: 'Only the active player can declare attackers.' }
      let currentPayload = { ...(rawPayload ?? {}) }
      let attackTaxRetried = false
      while (true) {
        const response = declareAttacker(
          seats, turnState, seat.id,
          currentPayload.cardId, Number(currentPayload.defenderSeatId),
          currentPayload.enlistedCardId, currentPayload.bandWithCardId,
          currentPayload.defenderCardId, currentPayload.attackTaxPayments,
          currentPayload.exert === true ? true : undefined,
        )
        if (response?.ok) {
          if (Array.isArray(response.events) && response.events.length > 0) {
            collectedEvents.push(...response.events)
            const triggered = getSimTriggeredAbilities(seats, response.events, turnState)
            if (triggered.length > 0) queueTriggeredAbilities(seats, turnState, response.events, triggered)
          }
          return response
        }
        if (response?.attackSacrificeChoice && !attackTaxRetried) {
          attackTaxRetried = true
          const sacId = pickAttackSacrificeAnswer(response.attackSacrificeChoice, rng)
          if (sacId) {
            currentPayload = {
              ...currentPayload,
              attackTaxPayments: { ...(currentPayload.attackTaxPayments ?? {}), sacrifice: { sacrificeCardIds: [sacId] } },
            }
            continue
          }
        }
        return response ?? { ok: false, error: 'Declare attacker rejected.' }
      }
    }

    case 'declare-blocker':
      return declareBlocker(seats, turnState, seat.id, rawPayload?.cardId, rawPayload?.attackerId)

    case 'unassign-blocker':
      return unassignBlocker(seats, turnState, seat.id, rawPayload?.cardId)

    case 'order-combat-blockers':
      return orderCombatBlockers(seats, turnState, seat.id, rawPayload?.attackerId, rawPayload?.blockerIds)

    case 'resolve-combat-damage': {
      if (turnState.activeSeatId !== seat.id) return { ok: false, error: 'Only the active player can resolve combat damage.' }
      if (turnState.damageResolved) return { ok: false, error: 'Combat damage has already been resolved for this step.' }
      const response = resolveCombatDamage(seats, turnState, getBattlefieldTriggeredAbilities)
      if (!response?.ok) return response
      if (Array.isArray(response.events)) collectedEvents.push(...response.events)
      if (response.pendingKeywordChoice) {
        syncTurnStateInPlace(turnState, { ...turnState, prioritySeatId: null, passedPrioritySeatIds: [] })
        return { ok: true, waitingForChoice: true, combatResult: response }
      }
      const nextTurnState = response.turnEnded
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
          }
      syncTurnStateInPlace(turnState, nextTurnState)
      return { ok: true, combatResult: response }
    }

    case 'advance-combat-step': {
      if (turnState.step !== 'untap' || turnState.activeSeatId !== seat.id) {
        return { ok: false, error: 'Players pass priority to advance this step.' }
      }
      const response = advanceCombatStep(seats, turnState, getBattlefieldTriggeredAbilities, rawPayload?.keepTappedCardIds ?? [])
      if (!response?.ok) return response
      if (Array.isArray(response.events)) collectedEvents.push(...response.events)
      syncTurnStateInPlace(turnState, response.turnState)
      return response
    }

    case 'pass-priority': {
      if (seats.some((item) => item?.pendingMadness)) {
        return { ok: false, error: 'Resolve the pending Madness choice before passing priority.' }
      }
      const response = passPriority(seats, turnState, seat.id, getSimTriggeredAbilities)
      if (!response?.ok) {
        if (Number.isSafeInteger(response?.attackerCorrectionSeatId) && seat.id !== response.attackerCorrectionSeatId) {
          syncTurnStateInPlace(turnState, {
            ...turnState,
            prioritySeatId: response.attackerCorrectionSeatId,
            passedPrioritySeatIds: [],
            attackerCorrectionRequired: true,
          })
          return { ok: true, warning: response.error, attackerCorrectionRequired: true }
        }
        return response
      }
      if (Array.isArray(response.events)) collectedEvents.push(...response.events)
      syncTurnStateInPlace(turnState, response.turnState)
      return response
    }

    case 'resolve-keyword-choice': {
      const response = answerKeywordChoice(
        seats, turnState, seat.id, rawPayload, getBattlefieldTriggeredAbilities,
        (name) => resolveLocalLandNameFallback(seats, name, options.getLocalLandCardName),
      )
      if (!response?.ok) return response
      if (Array.isArray(response.events)) collectedEvents.push(...response.events)
      syncTurnStateInPlace(turnState, response.turnState)
      return response
    }

    case 'resolve-ward-payment':
      return resolveWardPayment(seats, turnState, seat.id, Boolean(rawPayload))

    case 'resolve-discover':
      return resolveDiscover(seat, rawPayload)

    case 'resolve-cascade': {
      if (seat.pendingCascade?.keywordCascade && rawPayload === 'cast') {
        return { ok: false, error: 'Cast a Cascade card through the spell-casting action.' }
      }
      return resolveCascade(seat, rawPayload)
    }

    case 'resolve-madness':
      return resolveMadness(seat, rawPayload)

    case 'resolve-landcycling': {
      const response = resolveLandcycling(
        seat, rawPayload?.cardId, () => rng.next(), rawPayload?.declineSearch === true, turnState, seats,
      )
      if (!response?.ok) return response
      if (Array.isArray(response.events)) collectedEvents.push(...response.events)
      const suspendedSearch = (!response.moreChoices && !seat.pendingLandcycling)
        ? turnState.stack?.find((item) => item.pendingLibrarySearchSeatId === seat.id)
        : null
      let haltedResult = null
      if (suspendedSearch) {
        if (response.events?.length) {
          suspendedSearch.pendingResolutionEvents ??= []
          suspendedSearch.pendingResolutionEvents.push(...response.events)
        }
        delete suspendedSearch.pendingLibrarySearchSeatId
        if (!turnState.pendingKeywordChoice) {
          const cont = resolveTopOfStack(seats, turnState, getBattlefieldTriggeredAbilities)
          if (cont.turnState) syncTurnStateInPlace(turnState, cont.turnState)
          if (Array.isArray(cont.events)) collectedEvents.push(...cont.events)
          Object.assign(response, cont)
        }
      } else if (!response.moreChoices && !seat.pendingLandcycling && turnState.pendingProcedure?.halted) {
        haltedResult = resumeHaltedProcedureInSim(seats, turnState, seat, response.events)
        if (haltedResult && !haltedResult.ok) return haltedResult
      } else if (response.events?.length) {
        response.queuedTriggerCount = queueTriggeredAbilities(
          seats, turnState, response.events, getBattlefieldTriggeredAbilities(seats, response.events, turnState),
        )
      }
      if (response.moreChoices) {
        turnState.prioritySeatId = null
        turnState.passedPrioritySeatIds = []
      } else if (!haltedResult && !turnState.pendingKeywordChoice && !turnState.pendingProcedure?.halted
        && !turnState.pendingInspectionSeatId && !turnState.gameOver) {
        const activeSeat = seats.find((item) => item.id === turnState.activeSeatId && item.resumeToken && !item.isEliminated)
          ?? seats.find((item) => item.resumeToken && !item.isEliminated)
        turnState.prioritySeatId = activeSeat?.id ?? null
        turnState.passedPrioritySeatIds = []
      }
      return response
    }

    case 'resolve-inspection': {
      const response = resolveInspection(seat, rawPayload?.placements, rawPayload?.choiceOrder)
      if (!response?.ok) return response
      if (Array.isArray(response.drawEvents) && response.drawEvents.length > 0) {
        collectedEvents.push(...response.drawEvents)
        for (const ev of response.drawEvents) {
          if (ev.type !== 'card-drawn') continue
          const drawingSeat = seats.find((item) => item.id === ev.seatId)
          const drawnCard = drawingSeat?.handCards?.find((card) => card.id === ev.cardId)
          if (drawingSeat && drawnCard) markMiracleDraw(turnState, drawingSeat, drawnCard, seats)
        }
        queueTriggeredAbilities(
          seats, turnState, response.drawEvents, getBattlefieldTriggeredAbilities(seats, response.drawEvents, turnState),
        )
      }
      if (Array.isArray(response.ruleEvents) && response.ruleEvents.length > 0) collectedEvents.push(...response.ruleEvents)
      if (turnState.pendingInspectionSeatId === seat.id) {
        const pendingResolution = turnState.stack?.find((item) => item.id === turnState.pendingInspectionStackObjectId)
        if (pendingResolution && Array.isArray(response.ruleEvents)) {
          pendingResolution.pendingResolutionEvents ??= []
          pendingResolution.pendingResolutionEvents.push(...response.ruleEvents)
        }
        delete turnState.pendingInspectionSeatId
        delete turnState.pendingInspectionReturnPrioritySeatId
        turnState.passedPrioritySeatIds = []
        delete turnState.pendingInspectionStackObjectId
        while (Array.isArray(turnState.queuedExplores) && turnState.queuedExplores.length > 0 && !seat.pendingInspection) {
          const nextExplore = turnState.queuedExplores.shift()
          const exploreSeat = seats.find((s) => s.id === nextExplore?.seatId && !s.isEliminated)
          if (!exploreSeat) continue
          const nextRes = beginInspection(exploreSeat, 'explore', 1, nextExplore.creatureCardId)
          if (!nextRes?.ok || nextRes.completed) continue
          turnState.pendingInspectionSeatId = exploreSeat.id
          break
        }
        if (Array.isArray(turnState.queuedExplores) && turnState.queuedExplores.length === 0) delete turnState.queuedExplores
        if (turnState.pendingInspectionSeatId) {
          response.waitingForChoice = true
        } else if (!pendingResolution && turnState.pendingProcedure?.halted) {
          const finalized = resumeHaltedProcedureInSim(seats, turnState, seat, response.ruleEvents)
          if (finalized && !finalized.ok) return finalized
        } else {
          const resolutionResult = resolveTopOfStack(seats, turnState, getBattlefieldTriggeredAbilities)
          if (!resolutionResult?.ok) return resolutionResult
          if (resolutionResult.turnState) syncTurnStateInPlace(turnState, resolutionResult.turnState)
          if (Array.isArray(resolutionResult.events)) collectedEvents.push(...resolutionResult.events)
        }
      } else if (Array.isArray(response.ruleEvents) && response.ruleEvents.length > 0) {
        queueTriggeredAbilities(
          seats, turnState, response.ruleEvents, getBattlefieldTriggeredAbilities(seats, response.ruleEvents, turnState),
        )
      }
      return response
    }

    case 'keep-hand':
    case 'lock-in-opening-hand': {
      const response = lockInOpeningHand(seats, turnState, seat.id, { triggerDefinitions: getBattlefieldTriggeredAbilities })
      if (response?.ok && response.turnState) syncTurnStateInPlace(turnState, response.turnState)
      return response
    }

    case 'mulligan':
      return mulligan(seat, turnState, () => rng.next())

    default:
      return { ok: false, error: `Unsupported simulated action event: ${String(eventName)}` }
  }
}
