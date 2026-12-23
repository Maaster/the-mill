// P6.1C: Mulligan lock-in and CR 103.6 pregame-action window.
//
// Once every active player has locked in their opening hand (CR 103.5):
// 1. Commander pregame color choices (CR 103.2 / card text: Clara Oswald,
//    Faceless One, The Prismatic Piper) run in turn order starting with the
//    starting player.
// 2. Opening-hand pregame actions (CR 103.6) run in turn order starting with
//    the starting player:
//    - Begin the game on the battlefield (Leylines, Quicksilver, Brash Blur),
//      including any "as this enters" replacement choice (Leyline of
//      Transformation).
//    - Begin the game on the battlefield with a luck counter & exile a card
//      from hand (Gemstone Caverns — non-starting players only).
//    - Reveal from opening hand to register delayed triggers (Chancellors,
//      Devourer of Destiny, Providence, Sphinx of Foresight; CR 103.6b: each
//      card may be revealed this way only once).
// 3. Once all pregame actions resolve, transition cleanly into Turn 1
//    (untap -> upkeep when rules are enabled, firing any first-upkeep
//    pregame delayed triggers).

import { randomUUID } from 'node:crypto'
import { initializePlanechaseGame } from './planechase.mjs'
import { beginTurn, advanceCombatStep } from '../combat-rules.mjs'
import { shuffleCards } from '../table/library-actions.mjs'
import {
  getCardLandRulesDefinition,
  getCardRuleDefinition,
  getCardSpellDefinition,
  refreshBattlefieldRuleEffects,
} from '../card-rules.mjs'
import { findAvailableBattlefieldPosition } from '../rules-permanents.mjs'
import {
  registerProcedureCompletionHandler,
  startProcedure,
} from './index.mjs'

const PREGAME_COLORS = Object.freeze([
  { value: 'white', letter: 'W', label: 'White' },
  { value: 'blue', letter: 'U', label: 'Blue' },
  { value: 'black', letter: 'B', label: 'Black' },
  { value: 'red', letter: 'R', label: 'Red' },
  { value: 'green', letter: 'G', label: 'Green' },
])

function startFirstTurnAfterPregame(seats, turnState, startingSeatId, triggerDefinitions = [], events = []) {
  const started = beginTurn(seats, { ...turnState, mulliganWindowOpen: false }, startingSeatId)
  const cleanStart = { ...started, mulliganWindowOpen: false, gemstoneCavernsOpeningWindowOpen: false }
  if (cleanStart.rulesEnabled !== true) return cleanStart
  const upkeep = advanceCombatStep(seats, cleanStart, triggerDefinitions)
  if (!upkeep?.ok) return cleanStart
  if (Array.isArray(upkeep.events)) events.push(...upkeep.events)
  return upkeep.turnState ?? cleanStart
}

export function getCardPregameActions(card) {
  if (!card || typeof card !== 'object') return []
  const actions = [...(getCardRuleDefinition(card)?.pregameActions ?? [])]
  if (getCardLandRulesDefinition(card)?.openingHandLuckCounterEntry === true
    && !actions.some((action) => action?.kind === 'beginOnBattlefieldWithLuckCounter')) {
    actions.push({ kind: 'beginOnBattlefieldWithLuckCounter' })
  }
  return actions
}

export function getPregameSeatOrder(seats, startingSeatId) {
  const activeSeats = (seats ?? [])
    .filter((seat) => seat.resumeToken && !seat.isEliminated)
    .sort((first, second) => first.id - second.id)
  if (activeSeats.length === 0) return []
  const startIndex = activeSeats.findIndex((seat) => seat.id === startingSeatId)
  if (startIndex <= 0) return activeSeats.map((seat) => seat.id)
  return [
    ...activeSeats.slice(startIndex).map((seat) => seat.id),
    ...activeSeats.slice(0, startIndex).map((seat) => seat.id),
  ]
}

function getCommanderColorChoiceCandidates(seats, seatOrder) {
  const candidates = []
  for (const seatId of seatOrder) {
    const seat = seats.find((item) => item.id === seatId && item.resumeToken && !item.isEliminated)
    if (!seat) continue
    for (const slot of ['commanderCard', 'partnerCommanderCard']) {
      const card = seat[slot]
      if (!card || typeof card.id !== 'string' || typeof card.pregameChosenColor === 'string') continue
      const action = getCardPregameActions(card).find((entry) => entry.kind === 'commanderChooseColor')
      if (action) candidates.push({ seatId, cardId: card.id, slot, card })
    }
  }
  return candidates
}

function getCircleTwoColorsCandidates(seats, seatOrder) {
  const candidates = []
  for (const seatId of seatOrder) {
    const seat = seats.find((item) => item.id === seatId && item.resumeToken && !item.isEliminated)
    if (!seat) continue
    for (const zone of ['mainDeck', 'handCards', 'battlefieldCards']) {
      for (const card of seat[zone] ?? []) {
        if (!card || typeof card.id !== 'string') continue
        if (Array.isArray(card.circledColors) && card.circledColors.length >= 2) continue
        const action = getCardPregameActions(card).find((entry) => entry.kind === 'circleTwoColors')
        if (action) candidates.push({ seatId, cardId: card.id, zone, card })
      }
    }
  }
  return candidates
}

function getOpeningHandActionCandidates(seat, window) {
  if (!seat || !Array.isArray(seat.handCards)) return []
  const acted = new Set(window.actedCardIds ?? [])
  const revealed = new Set(window.revealedCardIds ?? [])
  const isStartingPlayer = seat.id === window.startingSeatId
  const candidates = []
  for (const card of seat.handCards) {
    if (!card || typeof card.id !== 'string' || acted.has(card.id)) continue
    for (const action of getCardPregameActions(card)) {
      if (action.kind === 'beginOnBattlefield') {
        candidates.push({ card, action })
        break
      }
      if (action.kind === 'beginOnBattlefieldWithLuckCounter') {
        // Gemstone Caverns: only if you're NOT the starting player.
        if (!isStartingPlayer) candidates.push({ card, action })
        break
      }
      if (action.kind === 'revealFromOpeningHand') {
        // CR 103.6b: each card may be revealed this way only once.
        if (!revealed.has(card.id)) candidates.push({ card, action })
        break
      }
    }
  }
  return candidates
}

function getEntryChoiceProgram(card) {
  const instructions = getCardSpellDefinition(card)?.instructions
  if (!Array.isArray(instructions)) return null
  for (const instruction of instructions) {
    if (instruction?.type !== 'effectProgram' || !Array.isArray(instruction.program)) continue
    if (instruction.program.some((step) => step?.op === 'recordEntryChoice')) {
      return instruction.program.map((step) => (step?.op === 'recordEntryChoice'
        ? { ...structuredClone(step), card: card.id }
        : structuredClone(step)))
    }
  }
  return null
}

function registerRevealDelayedTriggers(seats, turnState, seat, card, action) {
  const list = turnState.delayedTriggers ??= []
  const base = {
    controllerSeatId: seat.id,
    sourceCardId: card.id,
    sourceName: String(card.name ?? 'Pregame reveal').slice(0, 120),
    label: String(action.label ?? card.name ?? 'Pregame trigger').slice(0, 200),
    program: structuredClone(action.program),
    bindings: {},
    createdTurnNumber: 0,
  }
  if (action.trigger === 'firstUpkeep') {
    list.push({
      ...base,
      id: randomUUID(),
      when: { events: ['turn-upkeep-begins'] },
    })
  } else if (action.trigger === 'yourFirstUpkeep') {
    list.push({
      ...base,
      id: randomUUID(),
      when: { events: ['turn-upkeep-begins'], seatId: seat.id },
    })
  } else if (action.trigger === 'yourFirstMainPhase') {
    list.push({
      ...base,
      id: randomUUID(),
      when: { events: ['first-main-phase-begins'], seatId: seat.id },
    })
  } else if (action.trigger === 'eachOpponentFirstSpell') {
    const opponents = seats.filter((other) => other.resumeToken && !other.isEliminated && other.id !== seat.id)
    for (const opponent of opponents) {
      list.push({
        ...base,
        id: randomUUID(),
        when: { events: ['spell-cast'], seatId: opponent.id },
        eventBindings: { caster: 'eventPlayer' },
      })
    }
  }
}

function placePregamePermanentOnBattlefield(seats, turnState, seat, cardIndex, extraFields = {}) {
  const [card] = seat.handCards.splice(cardIndex, 1)
  seat.handCount = seat.handCards.length
  seat.battlefieldCards ??= []
  const position = findAvailableBattlefieldPosition(seat)
  const timestamp = Number.isSafeInteger(turnState.nextEffectTimestamp) ? turnState.nextEffectTimestamp : 1
  turnState.nextEffectTimestamp = timestamp + 1
  const entered = {
    ...card,
    ...extraFields,
    ownerSeatId: Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id,
    isFlipped: false,
    isTransformed: false,
    rotation: 0,
    enteredTurnNumber: 0,
    battlefieldTimestamp: timestamp,
    x: position.x,
    y: position.y,
  }
  seat.battlefieldCards.push(entered)
  seat.battlefieldCount = seat.battlefieldCards.length
  return entered
}

function finishPregameWindow(seats, turnState, triggerDefinitions, events) {
  const startingSeatId = turnState.pregameWindow?.startingSeatId ?? turnState.activeSeatId
  delete turnState.pregameWindow
  turnState.mulliganWindowOpen = false
  turnState.gemstoneCavernsOpeningWindowOpen = false
  refreshBattlefieldRuleEffects(seats, turnState)
  events.push({ type: 'pregame-completed', startingSeatId })
  if (Number.isSafeInteger(startingSeatId)) {
    return startFirstTurnAfterPregame(seats, turnState, startingSeatId, triggerDefinitions, events)
  }
  return {
    ...turnState,
    turnNumber: 1,
    activeSeatId: startingSeatId ?? null,
    mulliganWindowOpen: false,
    gemstoneCavernsOpeningWindowOpen: false,
  }
}

function promptActionLabel(card, action) {
  if (action.kind === 'beginOnBattlefield') {
    return `Begin the game with ${card.name} on the battlefield`
  }
  if (action.kind === 'beginOnBattlefieldWithLuckCounter') {
    return `Begin the game with ${card.name} on the battlefield (with a luck counter, exile a card from hand)`
  }
  return `Reveal ${card.name} from your opening hand`
}

function advancePregameWindow(seats, turnState, triggerDefinitions, events) {
  const window = turnState.pregameWindow
  if (!window) return turnState

  // Phase 1: Commander pregame color choices (turn order starting with startingSeatId).
  if (window.phase === 'commander') {
    const nextCommander = getCommanderColorChoiceCandidates(seats, window.seatOrder)[0]
    if (nextCommander) {
      window.pendingStep = {
        kind: 'commanderColor',
        seatId: nextCommander.seatId,
        cardId: nextCommander.cardId,
        slot: nextCommander.slot,
      }
      startProcedure(seats, turnState, {
        kind: 'pregame',
        controllerSeatId: nextCommander.seatId,
        sourceCardId: nextCommander.cardId,
        label: nextCommander.card.name,
        program: [{
          do: 'chooseOption',
          chooser: 'you',
          bind: 'pregameChoice',
          prompt: `Choose a color for ${nextCommander.card.name} before the game begins.`,
          from: { values: PREGAME_COLORS.map(({ value, label }) => ({ value, label })) },
        }],
      }, events)
      return turnState
    }
    const nextCircle = getCircleTwoColorsCandidates(seats, window.seatOrder)[0]
    if (nextCircle) {
      const existing = Array.isArray(nextCircle.card.circledColors) ? nextCircle.card.circledColors : []
      const remaining = PREGAME_COLORS.filter(({ letter }) => !existing.includes(letter))
      window.pendingStep = {
        kind: 'circleColor',
        seatId: nextCircle.seatId,
        cardId: nextCircle.cardId,
        zone: nextCircle.zone,
      }
      startProcedure(seats, turnState, {
        kind: 'pregame',
        controllerSeatId: nextCircle.seatId,
        sourceCardId: nextCircle.cardId,
        label: nextCircle.card.name,
        program: [{
          do: 'chooseOption',
          chooser: 'you',
          bind: 'pregameChoice',
          prompt: `Circle ${existing.length === 0 ? 'the first' : 'the second'} color for ${nextCircle.card.name}.`,
          from: { values: remaining.map(({ value, label }) => ({ value, label })) },
        }],
      }, events)
      return turnState
    }
    window.phase = 'openingHand'
    window.seatIndex = 0
    window.actedCardIds = []
  }

  // Phase 2: CR 103.6 opening-hand actions in turn order starting with startingSeatId.
  while (window.seatIndex < window.seatOrder.length) {
    const seatId = window.seatOrder[window.seatIndex]
    const seat = seats.find((item) => item.id === seatId && item.resumeToken && !item.isEliminated)
    const candidates = getOpeningHandActionCandidates(seat, window)
    if (candidates.length === 0) {
      window.seatIndex += 1
      window.actedCardIds = []
      continue
    }
    const single = candidates.length === 1 ? candidates[0] : null
    window.pendingStep = {
      kind: 'openingHandAction',
      seatId,
      ...(single ? { singleCardId: single.card.id } : {}),
    }
    const values = [
      ...candidates.map(({ card, action }) => ({
        value: card.id,
        label: promptActionLabel(card, action),
      })),
      {
        value: 'decline',
        label: single ? 'Decline' : 'Done with pregame actions',
      },
    ]
    const prompt = single
      ? `Pregame action (CR 103.6): ${promptActionLabel(single.card, single.action)}?`
      : 'Pregame actions (CR 103.6): Choose an opening-hand action to perform, or finish.'
    startProcedure(seats, turnState, {
      kind: 'pregame',
      controllerSeatId: seatId,
      sourceCardId: single?.card.id ?? candidates[0].card.id,
      label: single ? single.card.name : 'Pregame Actions',
      program: [{
        do: 'chooseOption',
        chooser: 'you',
        bind: 'pregameChoice',
        prompt,
        from: { values },
      }],
    }, events)
    return turnState
  }

  // Phase 3: All pregame actions complete — start Turn 1!
  return finishPregameWindow(seats, turnState, triggerDefinitions, events)
}

function completePregameProcedure(seats, turnState, bindings, triggerDefinitions, events) {
  const window = turnState.pregameWindow
  const step = window?.pendingStep
  if (!window || !step) {
    return { ok: false, error: 'There is no active pregame action to resolve.' }
  }
  const seat = seats.find((item) => item.id === step.seatId && item.resumeToken && !item.isEliminated)
  if (!seat) {
    window.pendingStep = null
    const nextState = advancePregameWindow(seats, turnState, triggerDefinitions, events)
    return { ok: true, turnState: nextState }
  }

  const chosenValue = typeof bindings?.pregameChoice === 'object'
    ? bindings.pregameChoice?.value
    : bindings?.pregameChoice

  if (step.kind === 'commanderColor') {
    const color = PREGAME_COLORS.find((entry) => entry.value === chosenValue)
    if (!color) return { ok: false, error: 'Choose a valid color for your commander.' }
    const commander = seat[step.slot]?.id === step.cardId
      ? seat[step.slot]
      : [seat.commanderCard, seat.partnerCommanderCard].find((item) => item?.id === step.cardId)
    if (commander) {
      commander.chosenManaColor = color.value
      commander.pregameChosenColor = color.letter
      commander.colors = [color.letter]
      commander.color_identity = [color.letter]
      events.push({
        type: 'pregame-commander-color-chosen',
        seatId: seat.id,
        cardId: commander.id,
        cardName: commander.name,
        color: color.value,
        colorLetter: color.letter,
      })
    }
    window.pendingStep = null
    const nextState = advancePregameWindow(seats, turnState, triggerDefinitions, events)
    return { ok: true, turnState: nextState }
  }

  if (step.kind === 'circleColor') {
    const color = PREGAME_COLORS.find((entry) => entry.value === chosenValue)
    if (!color) return { ok: false, error: 'Choose a valid color to circle.' }
    const targetCard = ['mainDeck', 'handCards', 'battlefieldCards']
      .flatMap((zone) => seat[zone] ?? [])
      .find((item) => item?.id === step.cardId)
    if (targetCard) {
      const existing = Array.isArray(targetCard.circledColors) ? [...targetCard.circledColors] : []
      if (existing.includes(color.letter)) return { ok: false, error: 'Choose two different colors to circle.' }
      targetCard.circledColors = [...existing, color.letter]
      events.push({
        type: 'pregame-circled-color-chosen',
        seatId: seat.id,
        cardId: targetCard.id,
        cardName: targetCard.name,
        color: color.value,
        colorLetter: color.letter,
        circledColors: [...targetCard.circledColors],
      })
    }
    window.pendingStep = null
    const nextState = advancePregameWindow(seats, turnState, triggerDefinitions, events)
    return { ok: true, turnState: nextState }
  }

  if (step.kind === 'openingHandAction') {
    if (chosenValue === 'decline') {
      if (typeof step.singleCardId === 'string') {
        window.actedCardIds = [...new Set([...(window.actedCardIds ?? []), step.singleCardId])]
      } else {
        window.seatIndex += 1
        window.actedCardIds = []
      }
      window.pendingStep = null
      const nextState = advancePregameWindow(seats, turnState, triggerDefinitions, events)
      return { ok: true, turnState: nextState }
    }

    const candidates = getOpeningHandActionCandidates(seat, window)
    const match = candidates.find((entry) => entry.card.id === chosenValue)
    if (!match) {
      window.pendingStep = null
      const nextState = advancePregameWindow(seats, turnState, triggerDefinitions, events)
      return { ok: true, turnState: nextState }
    }
    const { card, action } = match
    window.actedCardIds = [...new Set([...(window.actedCardIds ?? []), card.id])]

    if (action.kind === 'beginOnBattlefield') {
      const cardIndex = seat.handCards.findIndex((item) => item.id === card.id)
      if (cardIndex >= 0) {
        const entered = placePregamePermanentOnBattlefield(seats, turnState, seat, cardIndex)
        events.push({
          type: 'pregame-permanent-entered',
          seatId: seat.id,
          cardId: entered.id,
          cardName: entered.name,
        })
        const entryProgram = getEntryChoiceProgram(entered)
        if (entryProgram) {
          window.pendingStep = {
            kind: 'entryChoice',
            seatId: seat.id,
            cardId: entered.id,
          }
          startProcedure(seats, turnState, {
            kind: 'pregame',
            controllerSeatId: seat.id,
            sourceCardId: entered.id,
            label: entered.name,
            program: entryProgram,
          }, events)
          return { ok: true, turnState }
        }
        refreshBattlefieldRuleEffects(seats, turnState)
      }
      window.pendingStep = null
      const nextState = advancePregameWindow(seats, turnState, triggerDefinitions, events)
      return { ok: true, turnState: nextState }
    }

    if (action.kind === 'beginOnBattlefieldWithLuckCounter') {
      if (seat.id === window.startingSeatId) {
        return { ok: false, error: 'The starting player cannot use this opening-hand action.' }
      }
      const cardIndex = seat.handCards.findIndex((item) => item.id === card.id)
      if (cardIndex >= 0) {
        const entered = placePregamePermanentOnBattlefield(seats, turnState, seat, cardIndex, { luckCounters: 1 })
        events.push({
          type: 'pregame-permanent-entered',
          seatId: seat.id,
          cardId: entered.id,
          cardName: entered.name,
          luckCounters: 1,
        })
        if (seat.handCards.length > 0) {
          window.pendingStep = {
            kind: 'gemstoneExile',
            seatId: seat.id,
            cardId: entered.id,
          }
          startProcedure(seats, turnState, {
            kind: 'pregame',
            controllerSeatId: seat.id,
            sourceCardId: entered.id,
            label: entered.name,
            program: [{
              do: 'chooseOption',
              chooser: 'you',
              bind: 'pregameChoice',
              prompt: `Exile a card from your hand for ${entered.name}.`,
              from: {
                values: seat.handCards.map((handCard) => ({
                  value: handCard.id,
                  label: handCard.name,
                })),
              },
            }],
          }, events)
          return { ok: true, turnState }
        }
        refreshBattlefieldRuleEffects(seats, turnState)
      }
      window.pendingStep = null
      const nextState = advancePregameWindow(seats, turnState, triggerDefinitions, events)
      return { ok: true, turnState: nextState }
    }

    if (action.kind === 'revealFromOpeningHand') {
      window.revealedCardIds = [...new Set([...(window.revealedCardIds ?? []), card.id])]
      events.push({
        type: 'card-revealed',
        seatId: seat.id,
        cardId: card.id,
        cardName: card.name,
        destination: 'hand',
        pregame: true,
      })
      registerRevealDelayedTriggers(seats, turnState, seat, card, action)
      window.pendingStep = null
      const nextState = advancePregameWindow(seats, turnState, triggerDefinitions, events)
      return { ok: true, turnState: nextState }
    }
  }

  if (step.kind === 'gemstoneExile') {
    const exileIndex = seat.handCards.findIndex((item) => item.id === chosenValue)
    if (exileIndex < 0) return { ok: false, error: 'Choose a card in your hand to exile.' }
    const [exiled] = seat.handCards.splice(exileIndex, 1)
    seat.handCount = seat.handCards.length
    seat.exileCards ??= []
    seat.exileCards.push(exiled)
    seat.exileCount = seat.exileCards.length
    events.push({
      type: 'card-exiled',
      seatId: seat.id,
      cardId: exiled.id,
      cardName: exiled.name,
      from: 'hand',
    })
    refreshBattlefieldRuleEffects(seats, turnState)
    window.pendingStep = null
    const nextState = advancePregameWindow(seats, turnState, triggerDefinitions, events)
    return { ok: true, turnState: nextState }
  }

  if (step.kind === 'entryChoice') {
    refreshBattlefieldRuleEffects(seats, turnState)
    window.pendingStep = null
    const nextState = advancePregameWindow(seats, turnState, triggerDefinitions, events)
    return { ok: true, turnState: nextState }
  }

  window.pendingStep = null
  const nextState = advancePregameWindow(seats, turnState, triggerDefinitions, events)
  return { ok: true, turnState: nextState }
}

registerProcedureCompletionHandler('pregame', completePregameProcedure)

export function beginPregameWindow(seats, turnState, startingSeatId, options = {}) {
  const seatOrder = getPregameSeatOrder(seats, startingSeatId)
  if (seatOrder.length === 0) {
    return { ok: false, error: 'At least one seated player is required to start the game.' }
  }
  const resolvedStart = seatOrder[0]
  const events = []
  const nextState = {
    ...turnState,
    gameStarted: true,
    mulliganWindowOpen: false,
    pregameWindow: {
      startingSeatId: resolvedStart,
      seatOrder,
      phase: 'commander',
      seatIndex: 0,
      actedCardIds: [],
      revealedCardIds: [],
      pendingStep: null,
    },
  }
  if (nextState.planechaseEnabled === true
    && (!Array.isArray(nextState.activePlanes) || nextState.activePlanes.length === 0)
    && (!Array.isArray(nextState.planarDeck) || nextState.planarDeck.length === 0)) {
    initializePlanechaseGame(seats, nextState, { planarCards: options.planarCards })
  }
  const finalState = advancePregameWindow(seats, nextState, options.triggerDefinitions ?? [], events)
  return {
    ok: true,
    pregameStarted: true,
    waitingForChoice: Boolean(finalState.pendingKeywordChoice),
    turnStarted: !finalState.pendingKeywordChoice,
    events,
    turnState: finalState,
  }
}

export function lockInOpeningHand(seats, turnState, actorSeatId, options = {}) {
  if (turnState?.rulesEnabled === true && turnState?.gameStarted === false) {
    return { ok: false, error: 'Start the game before locking in your opening hand.' }
  }
  if (turnState?.mulliganWindowOpen !== true) {
    return { ok: false, error: 'The opening-hand mulligan window has closed.' }
  }
  const seat = seats.find((item) => item.id === actorSeatId && item.resumeToken && !item.isEliminated)
  if (!seat) {
    return { ok: false, error: 'Only a seated player can lock in an opening hand.' }
  }
  if (seat.pendingInspection || seat.pendingDiscover || seat.pendingCascade
    || seat.pendingMadness || seat.pendingLandcycling || turnState.pendingKeywordChoice) {
    return { ok: false, error: 'Resolve your current choice before locking in your opening hand.' }
  }
  if (seat.openingHandLockedIn === true) {
    return { ok: false, error: 'You have already locked in your opening hand.' }
  }

  seat.openingHandLockedIn = true
  const activeSeats = seats
    .filter((item) => item.resumeToken && !item.isEliminated)
    .sort((first, second) => first.id - second.id)
  const remainingSeatIds = activeSeats
    .filter((item) => item.openingHandLockedIn !== true)
    .map((item) => item.id)

  if (remainingSeatIds.length > 0) {
    return {
      ok: true,
      lockedIn: true,
      allLockedIn: false,
      remainingSeatIds,
      turnState,
    }
  }

  const requestedStart = Number.isSafeInteger(options.startingSeatId)
    && activeSeats.some((item) => item.id === options.startingSeatId)
    ? options.startingSeatId
    : Number.isSafeInteger(turnState.activeSeatId)
      && activeSeats.some((item) => item.id === turnState.activeSeatId)
      ? turnState.activeSeatId
      : activeSeats[0].id
  const pregame = beginPregameWindow(seats, turnState, requestedStart, options)
  if (!pregame.ok) return pregame
  return {
    ...pregame,
    lockedIn: true,
    allLockedIn: true,
    remainingSeatIds: [],
  }
}

export function sanitizePregameWindow(value, validSeatIds) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  if (!Number.isSafeInteger(value.startingSeatId) || (validSeatIds && !validSeatIds.has(value.startingSeatId))) return null
  if (!Array.isArray(value.seatOrder) || value.seatOrder.length === 0 || value.seatOrder.length > 10
    || !value.seatOrder.every((id) => Number.isSafeInteger(id) && (!validSeatIds || validSeatIds.has(id)))) return null
  if (!['commander', 'openingHand'].includes(value.phase)) return null
  if (!Number.isSafeInteger(value.seatIndex) || value.seatIndex < 0 || value.seatIndex > value.seatOrder.length) return null
  const stringIds = (list) => Array.isArray(list)
    ? [...new Set(list.filter((id) => typeof id === 'string' && id.length > 0 && id.length <= 64))].slice(0, 100)
    : []
  const rawStep = value.pendingStep
  const pendingStep = rawStep && typeof rawStep === 'object' && !Array.isArray(rawStep)
    && ['commanderColor', 'openingHandAction', 'gemstoneExile', 'entryChoice'].includes(rawStep.kind)
    && Number.isSafeInteger(rawStep.seatId)
    ? {
      kind: rawStep.kind,
      seatId: rawStep.seatId,
      ...(typeof rawStep.cardId === 'string' && rawStep.cardId.length <= 64 ? { cardId: rawStep.cardId } : {}),
      ...(typeof rawStep.singleCardId === 'string' && rawStep.singleCardId.length <= 64 ? { singleCardId: rawStep.singleCardId } : {}),
      ...(['commanderCard', 'partnerCommanderCard'].includes(rawStep.slot) ? { slot: rawStep.slot } : {}),
    }
    : null
  return {
    startingSeatId: value.startingSeatId,
    seatOrder: [...value.seatOrder],
    phase: value.phase,
    seatIndex: value.seatIndex,
    actedCardIds: stringIds(value.actedCardIds),
    revealedCardIds: stringIds(value.revealedCardIds),
    pendingStep,
  }
}

export function getPublicPregameStatus(turnState) {
  const window = turnState?.pregameWindow
  if (!window) return null
  return {
    active: true,
    phase: window.phase,
    awaitingSeatId: Number.isSafeInteger(window.pendingStep?.seatId) ? window.pendingStep.seatId : null,
  }
}

export function getStartGameReadiness(seats, turnState) {
  if (turnState?.gameStarted === true || turnState?.pregameWindow) {
    return { canStart: false, reason: 'The game has already started.' }
  }
  const activeSeats = (seats ?? [])
    .filter((seat) => seat.resumeToken && !seat.isEliminated)
    .sort((first, second) => first.id - second.id)
  if (activeSeats.length === 0) {
    return { canStart: false, reason: 'At least one player must take a seat before starting.' }
  }

  for (const seat of activeSeats) {
    const label = seat.playerName || `Seat ${seat.id}`
    const hasCardsInPlay = (seat.battlefieldCards?.length ?? 0) > 0
      || (seat.handCards?.length ?? 0) > 0
      || (seat.handCount ?? 0) > 0
      || (seat.graveyardCards?.length ?? 0) > 0
      || (seat.graveyardCount ?? 0) > 0
      || (seat.exileCards?.length ?? 0) > 0
      || (seat.exileCount ?? 0) > 0
      || (seat.phasedOutPermanentGroups?.length ?? 0) > 0
    if (hasCardsInPlay) {
      return {
        canStart: false,
        reason: `${label} has cards in their play area. Clear all battlefields, hands, graveyards, and exile before starting.`,
      }
    }
    if (!seat.commanderCard) {
      return {
        canStart: false,
        reason: `${label} needs a Commander in their Commander slot.`,
      }
    }
    const expectedLibrarySize = seat.partnerCommanderCard ? 98 : 99
    const actualLibrarySize = seat.mainDeck?.length ?? 0
    if (actualLibrarySize !== expectedLibrarySize) {
      return {
        canStart: false,
        reason: `${label} needs ${expectedLibrarySize} cards in their library (currently ${actualLibrarySize}).`,
      }
    }
  }

  return { canStart: true, reason: null }
}

export function startGame(seats, turnState, options = {}) {
  const readiness = getStartGameReadiness(seats, turnState)
  if (!readiness.canStart) {
    return { ok: false, error: readiness.reason }
  }

  const activeSeats = (seats ?? [])
    .filter((seat) => seat.resumeToken && !seat.isEliminated)
    .sort((first, second) => first.id - second.id)
  const random = typeof options.random === 'function' ? options.random : Math.random
  const startingSeatId = Number.isSafeInteger(options.startingSeatId)
    && activeSeats.some((seat) => seat.id === options.startingSeatId)
    ? options.startingSeatId
    : activeSeats[Math.floor(random() * activeSeats.length)].id

  for (const seat of activeSeats) {
    seat.openingHandLockedIn = false
    shuffleCards(seat.mainDeck, random)
    seat.handCards = []
    for (let i = 0; i < 7; i++) {
      const drawn = seat.mainDeck.pop()
      if (!drawn) break
      seat.handCards.push({ id: randomUUID(), ...drawn })
    }
    seat.handCount = seat.handCards.length
  }

  const nextTurnState = {
    ...turnState,
    gameStarted: true,
    rulesEnabled: true,
    mulliganWindowOpen: true,
    turnNumber: 0,
    activeSeatId: startingSeatId,
    prioritySeatId: null,
    passedPrioritySeatIds: [],
    step: null,
    attackers: [],
    blockers: [],
    damageResolved: false,
    stack: [],
    gameOver: false,
    winnerSeatId: null,
    pregameWindow: null,
    pendingKeywordChoice: null,
    landPlayUsedThisTurn: false,
    landPlaysThisTurn: 0,
    additionalLandPlaysThisTurn: 0,
    landPlayedSeatIdsThisTurn: [],
    planechaseEnabled: options.planechaseEnabled ?? turnState.planechaseEnabled ?? false,
    planechaseSharedDeck: options.planechaseSharedDeck ?? turnState.planechaseSharedDeck ?? true,
  }

  if (nextTurnState.planechaseEnabled === true) {
    initializePlanechaseGame(seats, nextTurnState, { planarCards: options.planarCards })
  }

  refreshBattlefieldRuleEffects(seats, nextTurnState)
  return {
    ok: true,
    startingSeatId,
    turnState: nextTurnState,
  }
}
