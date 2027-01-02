// Stage 1 of queueTriggeredAbilities: event preprocessing, spell-copy expansion,
// entry choices, and turn-history / damage / death / crime / block / graveyard /
// milled-entry / dice tracking.
// Tier 1 module — imports only ./shared.mjs and ./entry-choices.mjs within server/rules-triggers/.

import { costEventsAlreadyQueued, countersPutThisTurn } from './shared.mjs'
import { startEntryChoices } from './entry-choices.mjs'
import { consumeNextEnteringAsCopy, startTurnedFaceUpPrograms } from '../engine/domains/facedown-runtime.mjs'
import { recordCounterPutOnPermanent, recordSurveilledCards } from '../engine/domains/zone-and-target-rules.mjs'
import { noteP65fCreatureDied } from '../engine/domains/combat-and-damage-shields.mjs'
import { applyLandEntries } from '../engine/land-entries.mjs'
import { printedManaCost } from '../engine/object-characteristics.mjs'
import { removeReturnedCombatants } from '../engine/combat-restrictions.mjs'
import { counterAddedEvent, counterPutterSeatId } from '../engine/counter-helpers.mjs'
import { applyDayNightToPermanents } from '../faces/transform.mjs'
import { findPlayerEffects } from '../rules-state/player-effects.mjs'
import {
  startDrawProgramReplacement,
  startDrawReplacement,
  startDrawReplacementOrder,
  startProcedure,
} from '../engine/index.mjs'
import { recordGraveyardCardsFromBattlefield, recordDiceResults, recordMilledCards } from '../engine/damage-history.mjs'

import { recordTurnHistory } from '../engine/turn-history.mjs'
import { clearExileState } from '../engine/exile-and-escape-helpers.mjs'
import { isSacrificeEvent } from '../engine/trigger-events.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, hasDayboundOrNightbound, isCreature } from '../rules-characteristics.mjs'
import { endControlLinkedOnSourceControlChange, performDrawEvent, startSeatEngines } from '../rules-state.mjs'
import { applyPermanentsEnterTapped, cardHasRule, getCardTriggers } from '../card-rules.mjs'
import { returnExiledUntilOpponentBecomesMonarch } from '../engine/player-and-venture-rules.mjs'
import { adjustPermanentCounter } from '../rules-state/rules-counters.mjs'
import { getAdditionalPlusOneCounters } from '../rules-state/counter-replacements.mjs'
import { eventGraveyardEntries, graveyardEntriesTogether, markMilledEntries, recordDescended } from '../rules-state/graveyard-entries.mjs'
export function preprocessAndTrackEvents(seats, turnState, rawEvents) {
  let events = rawEvents.filter((event) => !costEventsAlreadyQueued.has(event))
  // P6.4E: Track surveilled cards/seats and per-permanent counter placements across all engine paths.
  for (const ev of events) {
    if (ev?.type === 'surveil-completed' && Number.isSafeInteger(ev.seatId)) {
      recordSurveilledCards(turnState, ev.seatId, ev.cardIds ?? [])
    } else if (ev?.type === 'counter-added' && Number.isSafeInteger(ev.seatId) && typeof ev.cardId === 'string') {
      const live = findBattlefieldCard(seats, ev.cardId)
      const putterSeatId = counterPutterSeatId(ev) ?? ev.seatId
      recordCounterPutOnPermanent(turnState, putterSeatId, ev.cardId, live?.card?.battlefieldExits ?? 0)
    } else if ((ev?.type === 'permanent-tapped' || (ev?.type === 'mana-produced' && ev.isPermanentTappedForMana === true))
      && Number.isSafeInteger(ev.seatId)) {
      const tappedId = ev.cardId ?? ev.sourceCardId
      const live = typeof tappedId === 'string' ? findBattlefieldCard(seats, tappedId) : null
      const tl = live
        ? (deriveCardCharacteristics(live.card, turnState.continuousEffects ?? [], seats, turnState)?.typeLine ?? live.card.type_line ?? '')
        : String(ev.typeLine ?? ev.eventCardType ?? '')
      if (tl && !/\bLand\b/i.test(tl)) {
        turnState.tappedNonlandSeatTurnBySeatId ??= {}
        turnState.tappedNonlandSeatTurnBySeatId[ev.seatId] = turnState.turnNumber ?? 1
      }
    }
  }
  // PRE44: the chapters Sagas entered with are put on the stack now; from here the stack itself holds their sacrifice back (714.4).
  for (const seat of seats) for (const card of seat.battlefieldCards ?? []) if (card.sagaChapterUnqueued !== undefined) delete card.sagaChapterUnqueued
  // A13: "until an opponent becomes the monarch" ends: the exiled cards return as the crown changes hands (their entering is in this batch).
  if ((events ?? []).some((event) => event?.type === 'monarch-changed')) events = [...events, ...returnExiledUntilOpponentBecomesMonarch(seats, turnState, events)]
  const drawNumberThisTurnByEvent = new Map()
  // TV4: each creature's attacks this turn, counted as they are reported.
  const attackNumberThisTurnByEvent = new Map()
  // TV6: the draw-step draw among the events.
  const firstDrawStepDrawEvents = new Set()
  // TC5: "for the first time each turn": the life gain or surveil events that
  // were their player's first this turn.
  const firstThisTurnEvents = new Set()
  const firstAnyCounterEvents = new Set()
  events = events.flatMap((event) => {
    const copiedSpell = event.type === 'spell-copied'
      ? turnState.stack?.find((item) => item.id === event.stackObjectId)
      : null
    const copiedTargetCardIds = event.type === 'spell-copied'
      ? [...new Set([
        ...(Array.isArray(event.targetCardIds) ? event.targetCardIds : []),
        ...(copiedSpell?.targets ?? [])
          .flatMap((target) => typeof target.cardId === 'string' ? [target.cardId] : []),
      ].filter((cardId) => typeof cardId === 'string'))]
      : []
    const copiedTargetSeatIds = event.type === 'spell-copied'
      ? [...new Set([
        ...(Array.isArray(event.targetSeatIds) ? event.targetSeatIds : []),
        ...(copiedSpell?.targets ?? [])
          .flatMap((target) => Number.isSafeInteger(target.seatId) ? [target.seatId] : []),
      ].filter(Number.isSafeInteger))]
      : []
    return [
      event,
      ...(Array.isArray(event.returnedPermanentEntries) ? event.returnedPermanentEntries : []),
      ...copiedTargetCardIds.map((cardId) => ({
        type: 'spell-targeted',
        cardId,
        targetCardId: cardId,
        seatId: event.seatId,
        spellCardId: event.sourceCardId,
        spellType: event.spellType,
        stackObjectId: event.stackObjectId,
      })),
      ...copiedTargetSeatIds.map((targetSeatId) => ({
        type: 'spell-targeted',
        seatId: event.seatId,
        targetSeatId,
        spellCardId: event.sourceCardId,
        spellType: event.spellType,
        stackObjectId: event.stackObjectId,
      })),
    ]
  })
  applyLandEntries(seats, turnState, events)
  applyPermanentsEnterTapped(seats, events, turnState)
  for (let i = events.length - 1; i >= 0; i -= 1) {
    if (events[i]?.replacedByExile === true) events.splice(i, 1)
  }
  consumeNextEnteringAsCopy(seats, turnState, events)
  removeReturnedCombatants(seats, turnState)
  startEntryChoices(seats, turnState, events)
  startTurnedFaceUpPrograms(seats, turnState, events, startProcedure)
  const untappedSourceCardIds = new Set(events
    .filter((event) => event.type === 'permanent-became-untapped')
    .map((event) => event.cardId)
    .filter((cardId) => typeof cardId === 'string'))
  if (untappedSourceCardIds.size > 0) {
    turnState.continuousEffects = (turnState.continuousEffects ?? []).filter((effect) =>
      effect.duration !== 'whileSourceTapped'
      || !untappedSourceCardIds.has(effect.sourceCardId))
  }
  for (const event of events) {
    if (event.type === 'end-step-begins') {
      for (const exileSeat of seats) {
        for (const card of [...(exileSeat.exileCards ?? [])]) {
          if (card.appleOfEdenReturnAtEndStepTurnNumber !== turnState.turnNumber) continue
          exileSeat.exileCards.splice(exileSeat.exileCards.indexOf(card), 1)
          exileSeat.exileCount = exileSeat.exileCards.length
          const owner = seats.find((seat) => seat.id === card.ownerSeatId && !seat.isEliminated)
            ?? exileSeat
          clearExileState(card)
          delete card.appleOfEdenControllerSeatId
          delete card.appleOfEdenReturnAtEndStepTurnNumber
          owner.handCards ??= []
          owner.handCards.push(card)
          owner.handCount = owner.handCards.length
        }
      }
    } else if (event.type === 'spell-cast' || event.type === 'land-played') {
      const card = event.type === 'spell-cast'
        ? turnState.stack?.find((item) => item.cardSnapshot?.id === event.cardId)?.cardSnapshot
        : findBattlefieldCard(seats, event.cardId)?.card
      if (!Number.isSafeInteger(card?.appleOfEdenControllerSeatId)) continue
      const owner = seats.find((seat) => seat.id === card.ownerSeatId && !seat.isEliminated)
      if (!owner) continue
      const resumable = !turnState.pendingKeywordChoice
      const draw = performDrawEvent(seats, turnState, owner.id, 1, event.cardId, false, false,
        resumable ? { resumable: true } : {})
      events.push(...(draw.events ?? []))
      if (resumable) {
        const programEvents = []
        const started = draw.pendingReplacementOrder
          ? startDrawReplacementOrder(seats, turnState, draw.pendingReplacementOrder, 'Apple of Eden, Isu Relic', events)
          : draw.pendingDredgeChoice
            ? startDrawReplacement(seats, turnState, draw.pendingDredgeChoice, 'Apple of Eden, Isu Relic', events)
            : draw.pendingDrawProgram
              ? startDrawProgramReplacement(seats, turnState, draw.pendingDrawProgram, 'Apple of Eden, Isu Relic', programEvents)
              : null
        if (started?.status === 'done' && draw.pendingDrawProgram && programEvents.length > 0) {
          events.push(...programEvents)
        }
      } else if (draw.pendingDredgeChoice) {
        turnState.pendingDredgeChoice = draw.pendingDredgeChoice
      }
    }
  }
  for (const event of events) {
    if (event.type === 'creature-died') noteP65fCreatureDied(turnState, event)
  }
  events = events.map((event) => event.type === 'creature-died'
    ? { ...event, totalPowerOfControlledDeaths: events.reduce((total, death) =>
      death.type === 'creature-died' && death.seatId === event.seatId
        && Number.isSafeInteger(death.power) && death.power > 0
        ? total + death.power : total, 0) }
    : event)
  // TW1: this turn's entries, drawn and discarded cards, deaths, sacrifices and counters.
  const historyEntriesBefore = turnState.turnHistory && turnState.turnHistory.turnNumber === turnState.turnNumber
    ? (turnState.turnHistory.entries?.length ?? 0) : 0
  recordTurnHistory(seats, turnState, events)
  if (turnState.controlContinuityTurnNumber !== turnState.turnNumber) {
    turnState.controlContinuityTurnNumber = turnState.turnNumber
    turnState.cardsEnteredOrChangedControlThisTurn = []
  }
  if (turnState.damageTrackingTurnNumber !== turnState.turnNumber) {
    turnState.damageTrackingTurnNumber = turnState.turnNumber
    turnState.damageSourceCardIdsBySeatThisTurn = {}
    delete turnState.damageSourceCardIdsByCardThisTurn
  }
  if (turnState.graveyardTrackingTurnNumber !== turnState.turnNumber) {
    turnState.graveyardTrackingTurnNumber = turnState.turnNumber
    turnState.cardsPutIntoGraveyardFromBattlefieldThisTurn = []
  }
  recordGraveyardCardsFromBattlefield(seats, turnState, events)
  turnState.damageSourceCardIdsBySeatThisTurn ??= {}
  for (const event of events) {
    if (['permanent-control-changed', 'temporary-control-changed'].includes(event.type) && typeof event.cardId === 'string' && Number.isSafeInteger(event.seatId)) {
      endControlLinkedOnSourceControlChange(seats, event.cardId, event.seatId, { turnState, events })
    }
    // RV44: control until end of turn counts too: without haste the creature can't attack or use {T} (302.6).
    if (['permanent-entered', 'permanent-control-changed', 'temporary-control-changed'].includes(event.type)
      && typeof event.cardId === 'string') {
      turnState.cardsEnteredOrChangedControlThisTurn = [...new Set([
        ...(turnState.cardsEnteredOrChangedControlThisTurn ?? []),
        event.cardId,
      ])].slice(-1000)
      const changedSinceTurnStarts =
        turnState.cardsEnteredOrChangedControlSinceOwnTurnStartBySeatId ?? {}
      for (const seat of seats) {
        const key = String(seat.id)
        changedSinceTurnStarts[key] = [...new Set([
          ...(changedSinceTurnStarts[key] ?? []),
          event.cardId,
        ])].slice(-1000)
      }
      turnState.cardsEnteredOrChangedControlSinceOwnTurnStartBySeatId = changedSinceTurnStarts
    }
    if (['damage', 'damage-dealt'].includes(event.type)
      && Number.isSafeInteger(event.targetSeatId)
      && typeof event.sourceCardId === 'string' && event.amount > 0) {
      const damagedBySeat = turnState.damageSourceCardIdsBySeatThisTurn
      damagedBySeat[event.targetSeatId] = [...new Set([
        ...(damagedBySeat[event.targetSeatId] ?? []),
        event.sourceCardId,
      ])].slice(-1000)
    }
    // TX6: the sources that dealt damage to each permanent this turn ("a
    // creature dealt damage by this creature this turn").
    if (event.type === 'damage-dealt' && typeof event.targetCardId === 'string'
      && typeof event.sourceCardId === 'string' && event.amount > 0) {
      turnState.damageSourceCardIdsByCardThisTurn ??= {}
      const damagedByCard = turnState.damageSourceCardIdsByCardThisTurn
      damagedByCard[event.targetCardId] = [...new Set([
        ...(damagedByCard[event.targetCardId] ?? []),
        event.sourceCardId,
      ])].slice(-100)
    }
  }
  // A11Q: the first putting of counters of a kind on a permanent this turn (`countersPutFirstTimeThisTurn`).
  for (const event of events) {
    if (event.type !== 'counter-added' || typeof event.cardId !== 'string' || typeof event.counterType !== 'string'
      || !(event.amount > 0)) continue
    const putThisTurn = countersPutThisTurn(turnState)
    // RV42: a permanent that left and came back is a new one (400.7).
    const key = `${event.cardId}\0${findBattlefieldCard(seats, event.cardId)?.card.battlefieldExits ?? 0}\0${event.counterType.toLocaleLowerCase('en')}`
    if (!putThisTurn.has(key)) firstThisTurnEvents.add(event)
    if (putThisTurn.size < 5000) putThisTurn.add(key)
    // B27: the first putting of counters of any kind on it this turn.
    const anyKey = `${key.slice(0, key.lastIndexOf('\0'))}\0*`
    if (!putThisTurn.has(anyKey)) firstAnyCounterEvents.add(event)
    if (putThisTurn.size < 5000) putThisTurn.add(anyKey)
  }
  delete turnState[Symbol.for('mtg.pendingLifeGainBySeat')]
  turnState.lifeChangedBySeatThisTurn ??= {}
  for (const event of events) {
    if (event.type === 'life-changed' && Number.isSafeInteger(event.seatId)
      && Number.isSafeInteger(event.delta) && event.delta > 0) {
      turnState.lifeChangedBySeatThisTurn[event.seatId] =
        (turnState.lifeChangedBySeatThisTurn[event.seatId] ?? 0) + event.delta
      // The life each player gained this turn (W1).
      turnState.lifeGainedBySeatThisTurn ??= {}
      if (!((turnState.lifeGainedBySeatThisTurn[event.seatId] ?? 0) > 0)) firstThisTurnEvents.add(event)
      turnState.lifeGainedBySeatThisTurn[event.seatId] =
        (turnState.lifeGainedBySeatThisTurn[event.seatId] ?? 0) + event.delta
    }
  }
  // TH3: a player's first life loss this turn. Each loss is counted in
  // lifeLostBySeatThisTurn as it happens (markSeatLostLifeThisTurn), so the
  // losses before these events are that count less the losses here.
  const lossesHereBySeat = {}
  for (const event of events) {
    if (event.type === 'life-changed' && Number.isSafeInteger(event.seatId)
      && Number.isSafeInteger(event.delta) && event.delta < 0) {
      lossesHereBySeat[event.seatId] = (lossesHereBySeat[event.seatId] ?? 0) - event.delta
    }
  }
  const firstLossSeen = new Set()
  for (const event of events) {
    if (event.type !== 'life-changed' || !Number.isSafeInteger(event.seatId)
      || !Number.isSafeInteger(event.delta) || event.delta >= 0 || firstLossSeen.has(event.seatId)) continue
    firstLossSeen.add(event.seatId)
    const lostBefore = (turnState.lifeLostBySeatThisTurn?.[event.seatId] ?? 0) - lossesHereBySeat[event.seatId]
    if (lostBefore <= 0) firstThisTurnEvents.add(event)
  }
  // A1Q: "you've scried or surveilled this turn" (read as the fact `scriedOrSurveilledThisTurn`).
  for (const event of events) {
    if (!['scry-completed', 'surveil-completed'].includes(event.type) || !Number.isSafeInteger(event.seatId)) continue
    event.cardsLookedAt ??= seats.find((seat) => seat.id === event.seatId)?.lastCardsLookedAt
    turnState.scriedOrSurveilledTurnBySeatId = { ...turnState.scriedOrSurveilledTurnBySeatId, [event.seatId]: turnState.turnNumber }
  }
  for (const event of events) {
    if (event.type !== 'surveil-completed' || !Number.isSafeInteger(event.seatId)) continue
    turnState.surveilTurnNumberBySeatId ??= {}
    if (turnState.surveilTurnNumberBySeatId[event.seatId] !== turnState.turnNumber) firstThisTurnEvents.add(event)
    turnState.surveilTurnNumberBySeatId[event.seatId] = turnState.turnNumber
  }
  turnState.tokensCreatedThisTurnBySeatId ??= {}
  for (const event of events) {
    if (event.type === 'token-created' && Number.isSafeInteger(event.seatId)) {
      turnState.tokensCreatedThisTurnBySeatId[event.seatId] = turnState.turnNumber
    }
  }
  const damageEquipmentByTarget =
    turnState.damageEquipmentCardIdsByTargetCardIdThisTurn ?? {}
  for (const event of events) {
    if (event.type !== 'spell-cast' || !Number.isSafeInteger(event.seatId)) continue
    for (const effect of findPlayerEffects(turnState, 'radCountersOnSpellCast', event.seatId)) {
      const seat = seats.find((candidate) => candidate.id === effect.seatId && !candidate.isEliminated)
      if (!seat) continue
      seat.radCounters = Math.min(100000, (seat.radCounters ?? 0) + effect.amount)
      events.push({ type: 'rad-counters-added', seatId: seat.id, amount: effect.amount })
    }
  }
  for (const event of events) {
    if (event.type !== 'damage-dealt'
      || !Number.isSafeInteger(event.amount) || event.amount <= 0
      || typeof event.sourceCardId !== 'string'
      || typeof event.targetCardId !== 'string') continue
    const equipmentIds = seats.flatMap((seat) => seat.battlefieldCards ?? [])
      .filter((card) => card.attachedToCardId === event.sourceCardId
        && getCardTriggers(card).some((definition) =>
          definition.requires?.attachedCreatureDealtDamageToDyingCreatureThisTurn === true))
      .map((card) => card.id)
    if (equipmentIds.length > 0) {
      damageEquipmentByTarget[event.targetCardId] ??= []
      damageEquipmentByTarget[event.targetCardId] = [...new Set([
        ...damageEquipmentByTarget[event.targetCardId],
        ...equipmentIds,
      ])].slice(-100)
    }
  }
  if (Object.keys(damageEquipmentByTarget).length > 0) {
    turnState.damageEquipmentCardIdsByTargetCardIdThisTurn = Object.fromEntries(
      Object.entries(damageEquipmentByTarget).slice(-1000),
    )
  } else {
    delete turnState.damageEquipmentCardIdsByTargetCardIdThisTurn
  }
  // TV4: "attacks for the first time each turn": the turn's attacks of each creature.
  for (const event of events) {
    if (event.type !== 'creature-attacks' || typeof event.cardId !== 'string') continue
    if (turnState.attackCountsThisTurn?.turnNumber !== turnState.turnNumber) {
      turnState.attackCountsThisTurn = { turnNumber: turnState.turnNumber, byCardId: {} }
    }
    const counts = turnState.attackCountsThisTurn.byCardId
    counts[event.cardId] = Math.min(1000, (counts[event.cardId] ?? 0) + 1)
    attackNumberThisTurnByEvent.set(event, counts[event.cardId])
  }
  for (const event of events) {
    if (event.type !== 'card-drawn' || !Number.isSafeInteger(event.seatId)) continue
    const drawCounts = turnState.cardsDrawnThisTurnBySeatId ?? {}
    drawCounts[event.seatId] = Math.min(10000, (drawCounts[event.seatId] ?? 0) + 1)
    turnState.cardsDrawnThisTurnBySeatId = drawCounts
    drawNumberThisTurnByEvent.set(event, drawCounts[event.seatId])
    // TV6: the first card the active player draws in their draw step: the turn's draw (marked as the step
    // begins), or the first one later in the step when a replacement choice put it off.
    if ((event.drawStepDraw === true || turnState.step === 'draw' && event.seatId === turnState.activeSeatId)
      && turnState.drawStepFirstDrawTurnNumber !== turnState.turnNumber) {
      turnState.drawStepFirstDrawTurnNumber = turnState.turnNumber
      firstDrawStepDrawEvents.add(event)
    }
    if (typeof event.cardId === 'string') {
      turnState.lastCardDrawnThisTurnBySeatId ??= {}
      turnState.lastCardDrawnThisTurnBySeatId[event.seatId] = {
        cardId: event.cardId, turnNumber: turnState.turnNumber,
      }
    }
  }
  turnState.permanentsSacrificedThisTurnBySeatId ??= {}
  for (const event of events) {
    if (isSacrificeEvent(event) && Number.isSafeInteger(event.seatId)) {
      turnState.permanentsSacrificedThisTurnBySeatId[event.seatId] = turnState.turnNumber
      if (/\bArtifact\b/i.test(event.typeLine ?? '')) {
        turnState.artifactsSacrificedThisTurnBySeatId ??= {}
        turnState.artifactsSacrificedThisTurnBySeatId[event.seatId] = turnState.turnNumber
      }
    }
  }
  for (const event of events) {
    if (!['creature-died', 'creature-exiled', 'permanent-destroyed', 'permanent-sacrificed',
      'permanent-exiled', 'permanent-returned', 'land-returned-to-owner-hand',
      'permanent-left-battlefield'].includes(event.type)) continue
    const card = seats.flatMap((seat) => [
      ...(seat.battlefieldCards ?? []),
      ...(seat.handCards ?? []),
      ...(seat.graveyardCards ?? []),
      ...(seat.exileCards ?? []),
      ...(seat.mainDeck ?? []),
      ...(seat.libraryCards ?? []),
    ]).find((candidate) => candidate.id === event.cardId)
    const typeLine = event.typeLine ?? card?.type_line ?? ''
    if (typeLine && !/\bLand\b/i.test(typeLine)) {
      turnState.nonlandPermanentLeftBattlefieldThisTurn = true
    }
  }
  // TN4: Revolt ("if a permanent you controlled left the battlefield this
  // turn"): the turn a permanent last left (leftBattlefield, LB1), by its
  // controller as it left.
  for (const event of events) {
    if (event.leftBattlefield !== true && event.type !== 'land-returned-to-owner-hand') continue
    const controller = Number.isSafeInteger(event.controllerSeatId) ? event.controllerSeatId : event.seatId
    if (!Number.isSafeInteger(controller)) continue
    turnState.permanentLeftBattlefieldTurnBySeatId = { ...turnState.permanentLeftBattlefieldTurnBySeatId,
      [controller]: turnState.turnNumber }
  }
  // TT5: "if (as long as) you've committed a crime this turn" (700.13): the
  // turn a player last committed one (each `crime-committed` report).
  for (const event of events) {
    if (event.type !== 'crime-committed' || !Number.isSafeInteger(event.seatId)) continue
    turnState.crimeCommittedTurnBySeatId = { ...turnState.crimeCommittedTurnBySeatId, [event.seatId]: turnState.turnNumber }
  }
  const graveyardEntries = []
  const reportedCreatureEntries = new Set(events
    .filter((event) => event.type === 'creature-card-entered-graveyard')
    .map((event) => event.cardId))
  for (const event of events) {
    if (event.type === 'spell-cast'
      && (event.leftGraveyard === true || event.sourceZone === 'graveyard')) {
      graveyardEntries.push({
        type: 'cards-left-graveyard',
        seatId: event.seatId,
        cardIds: Array.isArray(event.leftGraveyardCardIds)
          ? event.leftGraveyardCardIds
          : [event.cardId],
      })
    }
    if (!['card-discarded', 'card-cycled', 'cards-milled', 'creature-died', 'permanent-destroyed',
      'permanent-sacrificed', 'spell-countered'].includes(event.type)
      && event.destination !== 'graveyard') continue
    const cardIds = [
      ...(Array.isArray(event.cardIds) ? event.cardIds : []),
      ...(typeof event.cardId === 'string' ? [event.cardId] : []),
      ...(event.type === 'spell-countered' && typeof event.sourceCardId === 'string'
        ? [event.sourceCardId]
        : []),
    ]
    for (const cardId of cardIds) {
      if (reportedCreatureEntries.has(cardId)) continue
      const owner = seats.find((seat) =>
        seat.graveyardCards?.some((card) => card.id === cardId))
      const card = owner?.graveyardCards.find((candidate) => candidate.id === cardId)
      if (!owner || !card || card.isToken === true
        || !/\bCreature\b/i.test(card.type_line ?? event.typeLine ?? '')) continue
      reportedCreatureEntries.add(cardId)
      graveyardEntries.push({
        type: 'creature-card-entered-graveyard',
        seatId: owner.id,
        cardId,
        typeLine: card.type_line ?? event.typeLine,
        isToken: false,
      })
    }
  }
  events.push(...graveyardEntries)
  // R1H: "if this creature blocked this turn": each creature that blocked
  // (`creature-blocks`), kept for the turn (blockedCardIdsThisTurn).
  for (const event of events) {
    if (event.type !== 'creature-blocks' || typeof event.cardId !== 'string') continue
    turnState.blockedCardIdsThisTurn = [...new Set([...(turnState.blockedCardIdsThisTurn ?? []), event.cardId])].slice(-1000)
  }
  // O21B: "was blocked this turn" / "blocked or was blocked by": each blocker and the attacker it blocks, kept for the turn (blockPairsThisTurn).
  for (const event of events) {
    if (event.type !== 'creature-blocks-creature' || typeof event.cardId !== 'string' || typeof event.targetCardId !== 'string') continue
    const pairs = turnState.blockPairsThisTurn ?? []
    if (pairs.some((pair) => pair.blockerCardId === event.cardId && pair.attackerCardId === event.targetCardId)) continue
    // The two creatures as they were (a creature that has since died is still the one that "was blocked by a legendary creature").
    const snapshot = (id) => {
      const found = seats.flatMap((seat) => (seat.battlefieldCards ?? []).map((card) => ({ card, seat }))).find((entry) => entry.card.id === id)
      return found ? { id, name: found.card.name, type_line: found.card.type_line, colors: found.card.colors, mana_cost: printedManaCost(found.card), controllerSeatId: found.seat.id } : null
    }
    turnState.blockPairsThisTurn = [...pairs, { blockerCardId: event.cardId, attackerCardId: event.targetCardId,
      blocker: snapshot(event.cardId), attacker: snapshot(event.targetCardId) }].slice(-1000)
  }
  // R1C: "if a card left your graveyard this turn": every report of cards
  // leaving a graveyard (effects, costs, casts from a graveyard) records the
  // turn for that graveyard's owner (`cardLeftOwnGraveyardThisTurnBySeatId`).
  for (const event of events) {
    if (event.type !== 'cards-left-graveyard' || !Number.isSafeInteger(event.seatId) || !(event.cardIds ?? []).length) continue
    turnState.cardLeftOwnGraveyardThisTurnBySeatId = { ...turnState.cardLeftOwnGraveyardThisTurnBySeatId,
      [event.seatId]: turnState.turnNumber }
  }
  // TV3: the cards put into graveyards outside effects (dying, costs, cycling,
  // countered spells), and the turn each player last descended (700.14).
  events.push(...eventGraveyardEntries(seats, events))
  events.push(...graveyardEntriesTogether(events))
  // Which of the graveyard entries a mill made (not a surveil's or an effect's other library moves), for `putIntoGraveyard.milled`.
  markMilledEntries(events)
  recordMilledCards(turnState, events)
  recordDescended(seats, turnState, events)
  for (const event of events) {
    if (event.type !== 'permanent-entered') continue
    const entrant = findBattlefieldCard(seats, event.cardId)?.card
    const entrantCharacteristics = entrant
      ? deriveCardCharacteristics(
        entrant,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      )
      : null
    if (entrant && Number.isSafeInteger(event.seatId)) {
      const controller = seats.find((seat) => seat.id === event.seatId)
      const [entrantTypes = '', entrantSubtypes = ''] = (entrantCharacteristics?.typeLine ?? '')
        .split(/\s+[—-]\s+/, 2)
      const isCreatureOrVehicle = /\bCreature\b/i.test(entrantTypes)
        || /\bVehicle\b/i.test(entrantSubtypes)
      if (controller && isCreatureOrVehicle) {
        for (const source of controller.battlefieldCards ?? []) {
          if (source.id === entrant.id
            || cardHasRule(source, 'otherCreaturesAndVehiclesEnterWithPlusOneCountersByManaValue', seats, turnState) !== true) continue
          const amount = Number.isFinite(entrant.cmc) && entrant.cmc > 4 ? 3 : 1
          const added = adjustPermanentCounter(entrant, '+1/+1', amount
            + getAdditionalPlusOneCounters(controller, entrant, amount, seats, turnState))
          if (added > 0) events.push(counterAddedEvent({ cardId: entrant.id,
            seatId: controller.id, counterType: '+1/+1', amount: added }, controller.id))
        }
      }
    }
    if (entrant && isCreature(entrant, entrantCharacteristics)
      && Number.isSafeInteger(event.seatId)) {
      const counts = turnState.creaturesEnteredThisTurnBySeatId ?? {}
      counts[event.seatId] = Math.min(10000, (counts[event.seatId] ?? 0) + 1)
      turnState.creaturesEnteredThisTurnBySeatId = counts
    }
    if (event.seatId != null
      && Number.isSafeInteger(event.seatId)
      && !/\bLand\b/i.test(entrantCharacteristics?.typeLine ?? event.typeLine ?? '')) {
      const counts = turnState.nonlandPermanentsEnteredThisTurnBySeatId ?? {}
      counts[event.seatId] = Math.min(10000, (counts[event.seatId] ?? 0) + 1)
      turnState.nonlandPermanentsEnteredThisTurnBySeatId = counts
    }
    if (entrant && Number.isSafeInteger(event.seatId)
      && /\bArtifact\b/i.test(entrantCharacteristics?.typeLine ?? event.typeLine ?? '')) {
      const counts = turnState.artifactsEnteredThisTurnBySeatId ?? {}
      counts[event.seatId] = Math.min(10000, (counts[event.seatId] ?? 0) + 1)
      turnState.artifactsEnteredThisTurnBySeatId = counts
    }
    if (entrant?.keywords?.some((keyword) =>
      typeof keyword === 'string'
      && keyword.toLocaleLowerCase('en') === 'start your engines!')) {
      const controller = seats.find((seat) => seat.id === event.seatId)
      if (controller) startSeatEngines(controller)
    }
    if (!hasDayboundOrNightbound(entrant)) continue
    if (turnState.dayNight !== 'day' && turnState.dayNight !== 'night') turnState.dayNight = 'day'
    events.push(...applyDayNightToPermanents(seats, turnState.dayNight, entrant.id, turnState))
  }
  const newGraveyardPermanents = events.filter((event) =>
    event.type === 'creature-died'
      || (event.type === 'permanent-destroyed' && event.destination === 'graveyard')
      || (event.type === 'permanent-sacrificed' && event.destination === 'graveyard')).length
  if (newGraveyardPermanents > 0) {
    turnState.permanentsDiedThisTurn = (turnState.permanentsDiedThisTurn ?? 0) + newGraveyardPermanents
  }
  const newCreatureDeaths = events.filter((event) => event.type === 'creature-died').length
  if (newCreatureDeaths > 0) {
    turnState.creaturesDiedThisTurn = Math.min(
      10000,
      (turnState.creaturesDiedThisTurn ?? 0) + newCreatureDeaths,
    )
  }
  for (const event of events) {
    if (event.type !== 'dice-rolled' || !Number.isSafeInteger(event.seatId)) continue
    recordDiceResults(turnState, event)
    const rolled = Array.isArray(event.results) && event.results.length > 0 ? event.results.length : 1
    turnState.diceRolledThisTurnBySeatId ??= {}
    turnState.diceRolledThisTurnBySeatId[event.seatId] = Math.min(
      10000,
      (turnState.diceRolledThisTurnBySeatId[event.seatId] ?? 0) + rolled,
    )
  }
  if (turnState.combatDamageCreatureTurnNumber !== turnState.turnNumber) {
    turnState.combatDamageCreatureTurnNumber = turnState.turnNumber
    turnState.combatDamageCreatureSourceCardIdsThisTurn = []
  }
  const combatDamageCreatureSourceIds = events
    .filter((event) => event.type === 'damage-dealt'
      && event.combatDamage === true
      && event.targetIsCreature === true
      && typeof event.sourceCardId === 'string')
    .map((event) => event.sourceCardId)
  if (combatDamageCreatureSourceIds.length > 0) {
    turnState.combatDamageCreatureSourceCardIdsThisTurn = [...new Set([
      ...(turnState.combatDamageCreatureSourceCardIdsThisTurn ?? []),
      ...combatDamageCreatureSourceIds,
    ])]
  }
  return {
    events,
    drawNumberThisTurnByEvent,
    attackNumberThisTurnByEvent,
    firstDrawStepDrawEvents,
    firstThisTurnEvents,
    firstAnyCounterEvents,
    historyEntriesBefore,
  }
}
