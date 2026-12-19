import { cardHasRule } from '../card-rules/surfaces.mjs'
import { getAdditionalPlusOneCounters } from '../rules-state/counter-replacements.mjs'
import { programHasMark } from '../../shared/program-inspect.ts'
import { executeLegacyInstruction, isEngineInstruction, registerProcedureCompletionHandler } from '../engine/index.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../rules-characteristics.mjs'
import { getRuntimeArray, recordLastKnownSpell } from '../rules-state.mjs'
import { getManaPayment, spendManaPayment } from '../rules-mana.mjs'
import { moveResolvedCreatureToBattlefield, returnAugmentCardToHand } from '../rules-permanents.mjs'
import { moveResolvedSpellToGraveyard } from '../rules-casting/rules-spell-zones.mjs'
import { completeSbaDiesReplacement } from '../rules-state/sba.mjs'
import { clockwiseSeats, queueTriggeredAbilities, startNextTriggeredTargetChoice } from '../rules-stack.mjs'
import { getCounterAmount } from '../rules-state/rules-counters.mjs'
import { graveyardEntryEvents, zoneSnapshot } from '../rules-state/graveyard-entries.mjs'
import { annotateEntryOrigins, entrySnapshot } from '../engine/entry-origin.mjs'

const plusOneCounterReplacementEvents = new WeakSet()

function applyPlusOneCounters(seats, turnState, instruction, events) {
  const target = findBattlefieldCard(seats, instruction.targetCardId)
  if (!target || instruction.amount === 0) return
  const characteristics = deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState)
  if (!isCreature(target.card, characteristics)) return
  const currentCounters = Number.isSafeInteger(target.card.plusOneCounters)
    ? target.card.plusOneCounters
    : 0
  const amount = Math.min(instruction.amount, 999 - currentCounters)
  if (amount <= 0) return
  target.card.plusOneCounters = currentCounters + amount
  target.card.showPlusOneCounters = true
  events.push({
    type: 'counter-added',
    cardId: target.card.id,
    seatId: target.seat.id,
    counterType: '+1/+1',
    amount,
  })
  if (typeof instruction.mentorSourceCardId === 'string') {
    events.push({
      type: 'creature-mentored',
      cardId: target.card.id,
      seatId: target.seat.id,
      sourceCardId: instruction.mentorSourceCardId,
    })
  }
}

export function snapshotGraveyardAndEntryTracking(seats) {
  // TM3: cards leaving a graveyard are always reported ("whenever one or more
  // cards leave your graveyard"); creature cards entering one only for the
  // permanents that read it.
  return {
    tracksGraveyardEntries: seats.some((seat) => seat.battlefieldCards?.some((card) =>
      cardHasRule(card, 'tracksOpponentGraveyardCreatureEntries') === true)),
    graveyardsBefore: seats.map((seat) => ({
      seatId: seat.id,
      cards: new Map((seat.graveyardCards ?? [])
        .filter((card) => typeof card.id === 'string')
        .map((card) => [card.id, card])),
    })),
    // TV3: the cards put into graveyards (server/graveyard-entries.mjs).
    zonesBefore: zoneSnapshot(seats),
    // R1B: and the zone each permanent put onto the battlefield came from.
    entryZonesBefore: entrySnapshot(seats),
  }
}

export function collectGraveyardDiffEvents(
  seats,
  snapshot,
  existingEvents,
  extraPutIntoGraveyardEvents = [],
  includeMilledAndDiscarded = false,
) {
  const newEvents = graveyardEntryEvents(
    seats,
    snapshot.zonesBefore,
    new Set([...existingEvents, ...extraPutIntoGraveyardEvents]
      .filter((event) => event.type === 'cards-put-into-graveyard')
      .flatMap((event) => event.cardIds ?? [])),
  )
  const reportedLeft = new Set(existingEvents
    .filter((event) => event.type === 'cards-left-graveyard')
    .flatMap((event) => event.cardIds ?? []))
  const reportedEntered = new Set(existingEvents.flatMap((event) =>
    event.type === 'creature-card-entered-graveyard' ? [event.cardId]
      : includeMilledAndDiscarded && event.type === 'cards-milled' ? (event.cardIds ?? [])
        : includeMilledAndDiscarded && event.type === 'card-discarded' && typeof event.cardId === 'string' ? [event.cardId]
          : []))
  for (const previous of snapshot.graveyardsBefore) {
    const seat = seats.find((item) => item.id === previous.seatId)
    const currentCards = new Map((seat?.graveyardCards ?? [])
      .filter((card) => typeof card.id === 'string')
      .map((card) => [card.id, card]))
    const leftCardIds = [...previous.cards.entries()]
      .filter(([cardId, card]) => !reportedLeft.has(cardId) && !currentCards.has(cardId) && card.isToken !== true)
      .map(([cardId]) => cardId)
    if (leftCardIds.length > 0) {
      newEvents.push({
        type: 'cards-left-graveyard',
        seatId: previous.seatId,
        cardIds: leftCardIds,
      })
    }
    if (seat && snapshot.tracksGraveyardEntries) {
      for (const [cardId, card] of currentCards) {
        if (previous.cards.has(cardId)
          || reportedEntered.has(cardId)
          || card.isToken === true
          || !/\bCreature\b/i.test(card.type_line ?? '')) continue
        newEvents.push({
          type: 'creature-card-entered-graveyard',
          seatId: seat.id,
          cardId,
          typeLine: card.type_line,
          isToken: false,
        })
      }
    }
  }
  return newEvents
}

// `options.resumable` is set only by stack resolution for the instructions of
// the resolving stack object, so effect-engine programs can stop for a
// decision and resume later.
export function executeRuleInstruction(seats, turnState, stackObject, instruction, events, options = {}) {
  if (!isEngineInstruction(instruction?.type, instruction)) return 'This effect could not be resolved.'
  const eventStart = Array.isArray(events) ? events.length : 0
  const plusOneCountersBefore = new Map(seats.flatMap((seat) => (seat.battlefieldCards ?? [])
    .map((card) => [card.id, Number.isSafeInteger(card.plusOneCounters) ? card.plusOneCounters : 0])))
  const graveyardIdsBefore = new Map(seats.map((seat) => [seat.id,
    new Set((seat.graveyardCards ?? []).map((card) => card.id).filter((id) => typeof id === 'string'))]))
  const oilCounterCardIdsBefore = seats.flatMap((seat) => seat.battlefieldCards ?? [])
    .filter((card) => getCounterAmount(card, 'oil') > 0)
    .map((card) => card.id)
  const movementSnapshot = Array.isArray(events) ? snapshotGraveyardAndEntryTracking(seats) : null
  const result = executeLegacyInstruction(
    seats, turnState, stackObject, instruction, events, options.resumable === true,
    { applyPlusOneCounters, moveResolvedCreatureToBattlefield },
  )
  if (!result) {
    for (const seat of seats) {
      for (const card of seat.battlefieldCards ?? []) {
        const hasPlusOneCounterReplacement = getAdditionalPlusOneCounters(seat, card) > 0
        if (!hasPlusOneCounterReplacement) continue
        const previous = plusOneCountersBefore.get(card.id) ?? 0
        const current = Number.isSafeInteger(card.plusOneCounters) ? card.plusOneCounters : 0
        if (current <= previous || !/\b(?:Artifact|Creature)\b/i.test(card.type_line ?? '')) continue
        const allCounterEvents = Array.isArray(events)
          ? events.slice(eventStart).filter((event) => event.type === 'counter-added'
            && event.cardId === card.id && event.counterType === '+1/+1')
          : []
        if (allCounterEvents.length > 0
          && allCounterEvents.every((event) => plusOneCounterReplacementEvents.has(event))) continue
        const counterEvents = allCounterEvents.filter((event) =>
          !plusOneCounterReplacementEvents.has(event))
        const replacementAmounts = counterEvents.length > 0
          ? counterEvents.map((event) => getAdditionalPlusOneCounters(seat, card, event.amount))
          : [getAdditionalPlusOneCounters(seat, card)]
        const extra = Math.min(999 - current,
          replacementAmounts.reduce((total, amount) => total + amount, 0))
        if (extra <= 0) continue
        card.plusOneCounters = current + extra
        card.showPlusOneCounters = true
        if (counterEvents.length > 0) {
          let remainingExtra = extra
          for (const [index, event] of counterEvents.entries()) {
            const eventExtra = Math.min(replacementAmounts[index], remainingExtra)
            event.amount += eventExtra
            plusOneCounterReplacementEvents.add(event)
            remainingExtra -= eventExtra
            if (remainingExtra <= 0) break
          }
        } else if (Array.isArray(events)) {
          const event = { type: 'counter-added', cardId: card.id, seatId: seat.id,
            counterType: '+1/+1', amount: extra }
          plusOneCounterReplacementEvents.add(event)
          events.push(event)
        }
      }
    }
  }
  for (const seat of seats) {
    const before = graveyardIdsBefore.get(seat.id) ?? new Set()
    const now = new Set((seat.graveyardCards ?? []).map((card) => card.id))
    if ([...before].some((id) => !now.has(id))) {
      turnState.cardLeftOwnGraveyardThisTurnBySeatId ??= {}
      turnState.cardLeftOwnGraveyardThisTurnBySeatId[seat.id] = turnState.turnNumber
    }
  }
  if (Array.isArray(events) && events.slice(eventStart).some((event) =>
    event.type === 'counter-removed' && event.counterType === 'oil')) {
    turnState.oilCounterChangedThisTurn = turnState.turnNumber
  }
  if (oilCounterCardIdsBefore.some((cardId) => seats.some((seat) =>
    (seat.graveyardCards ?? []).some((card) => card.id === cardId)))) {
    turnState.oilCounterChangedThisTurn = turnState.turnNumber
  }
  if (movementSnapshot) {
    annotateEntryOrigins(events, eventStart, movementSnapshot.entryZonesBefore)
    events.push(...collectGraveyardDiffEvents(seats, movementSnapshot, events))
  }
  return result
}

registerProcedureCompletionHandler('sbaDiesReplacement', (seats, turnState, bindings, triggerDefinitions, events = []) => {
  const stateBasedActions = completeSbaDiesReplacement(seats, turnState, bindings)
  events.push(...(stateBasedActions.events ?? []))
  const queuedTriggerCount = queueTriggeredAbilities(seats, turnState, events, triggerDefinitions)
  if (stateBasedActions.gameOver) {
    turnState.step = null
    turnState.activeSeatId = null
    turnState.prioritySeatId = null
    turnState.passedPrioritySeatIds = []
    turnState.gameOver = true
    turnState.winnerSeatId = stateBasedActions.winnerSeatId
  } else if (!turnState.pendingKeywordChoice) {
    askNextTriggerTargets(seats, turnState, triggerDefinitions)
    if (!turnState.pendingKeywordChoice) {
      const activePlayers = seats.filter((seat) => seat.resumeToken && !seat.isEliminated)
      turnState.prioritySeatId = activePlayers.some((seat) => seat.id === turnState.activeSeatId)
        ? turnState.activeSeatId : activePlayers[0]?.id ?? null
      turnState.passedPrioritySeatIds = []
    }
  }
  return {
    ok: true,
    stateBasedActions,
    ...(queuedTriggerCount > 0 ? { queuedTriggerCount } : {}),
  }
})



export function askNextTriggerTargets(seats, turnState, triggerDefinitions) {
  const targetEvents = []
  startNextTriggeredTargetChoice(seats, turnState, targetEvents)
  if (targetEvents.length > 0) queueTriggeredAbilities(seats, turnState, targetEvents, triggerDefinitions)
}

// Answer a procedure's decision. When the procedure is done, its rules work
// goes on: state-based actions are checked again, the triggers its events
// caused are put on the stack, and priority is given.

export function resolveWardPayment(seats, turnState, actorSeatId, pay) {
  const pending = turnState.pendingWardPayment
  if (!pending) return { ok: false, error: 'There is no Ward payment choice to resolve.' }
  if (pending.payerSeatId !== actorSeatId) {
    return { ok: false, error: 'Only the targeted object’s controller can resolve this Ward payment.' }
  }
  if (typeof pay !== 'boolean') return { ok: false, error: 'Choose whether to pay the Ward cost.' }
  const payer = seats.find((seat) => seat.id === actorSeatId && seat.resumeToken && !seat.isEliminated)
  if (!payer) return { ok: false, error: 'The Ward payer is no longer in the game.' }
  const stack = getRuntimeArray(turnState, 'stack')
  const targetIndex = stack.findIndex((item) => item.id === pending.targetStackObjectId
    && ['spell', 'activatedAbility', 'triggeredAbility'].includes(item.kind))
  if (targetIndex < 0) return { ok: false, error: 'The targeted spell or ability is no longer on the stack.' }
  let counteredCardName
  let counteredDestination
  let counteredKind
  if (pay) {
    const payment = getManaPayment(payer, { generic: pending.amount }, undefined, false, false, seats)
    if (!payment) return { ok: false, error: 'You do not have enough mana to pay this Ward cost.' }
    payer.manaCounters ??= { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
    spendManaPayment(payer, payment)
  } else {
    const [countered] = stack.splice(targetIndex, 1)
    if (countered.kind === 'spell') recordLastKnownSpell(turnState, countered)
    counteredKind = countered.kind
    returnAugmentCardToHand(seats, countered)
    if (countered.instructions?.some((instruction) => programHasMark(instruction, 'specialized'))) {
      const source = findBattlefieldCard(seats, countered.sourceCardId)
      if (source) delete source.card.specializePending
    }
    if (countered.kind === 'spell') {
      counteredDestination = moveResolvedSpellToGraveyard(seats, countered, false, false, turnState)
      counteredCardName = countered.cardSnapshot?.name
    }
  }
  turnState.pendingWardPayment = null
  turnState.prioritySeatId = clockwiseSeats(
    seats, turnState.activeSeatId, turnState.turnOrderReversed === true,
  )[0]?.id ?? null
  turnState.passedPrioritySeatIds = []
  return {
    ok: true,
    paid: pay,
    ...(counteredCardName ? { counteredCardName } : {}),
    ...(counteredDestination ? { destination: counteredDestination } : {}),
    ...(counteredKind ? { counteredKind } : {}),
  }
}
