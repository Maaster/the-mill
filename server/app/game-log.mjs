import { randomUUID } from 'node:crypto'
import { takePublicReveals } from '../engine/damage-history.mjs'
import { getRedactedFaceDownStackLabel, isFaceDownStackItem } from '../faces/face-down-identity.mjs'

const GAME_LOG_LIMIT = 10000
const SEAT_COLORS = ['Coral', 'Cerulean', 'Mint', 'Gold']

export function createGameLog({ getIo, emitToTable, getSeats, getTurnState, initialEntries = [], onLogMutated = null }) {
  const gameLog = Array.isArray(initialEntries) ? [...initialEntries] : []
  const pendingLifeLog = new Map()
  const emitEvent = (event, ...args) => {
    if (typeof emitToTable === 'function') {
      emitToTable(event, ...args)
    } else {
      getIo()?.emit(event, ...args)
    }
  }

  function getGameLogPlayerName(seat) {
    if (seat?.playerName && seat.playerName !== `Player ${seat.id}`) return seat.playerName
    return SEAT_COLORS[seat?.id - 1] ?? 'Unknown player'
  }

  // R45: cards an effect or a cost revealed, also while the effect still waits for a choice; before "... resolved".
  function logPublicReveals() {
    const seats = getSeats()
    for (const { seatId, cardNames } of takePublicReveals(getTurnState())) {
      const revealer = seats.find((item) => item.id === seatId)
      if (revealer) appendGameLogEntry(`${getGameLogPlayerName(revealer)} revealed ${cardNames.join(', ')}.`, 'card')
    }
  }

  function appendGameLogEntry(message, kind, turnNumber = getTurnState().turnNumber) {
    logPublicReveals()
    const entry = { id: randomUUID(), message, kind, timestamp: Date.now(), turnNumber }
    gameLog.push(entry)
    if (gameLog.length > GAME_LOG_LIMIT) gameLog.shift()
    emitEvent('game-log-entry', entry)
    onLogMutated?.()
  }

  function flushLifeLog(seatId) {
    const pending = pendingLifeLog.get(seatId)
    if (!pending) return
    clearTimeout(pending.timer)
    pendingLifeLog.delete(seatId)
    if (pending.delta === 0) return

    const amount = Math.abs(pending.delta)
    const action = pending.delta > 0 ? 'gained' : 'lost'
    appendGameLogEntry(`${getGameLogPlayerName(pending.seat)} ${action} ${amount} life.`, 'life', pending.turnNumber)
  }

  function flushAllLifeLogs() {
    for (const seatId of [...pendingLifeLog.keys()]) {
      flushLifeLog(seatId)
    }
  }

  function recordLifeChange(seat, delta) {
    const turnNumber = getTurnState().turnNumber
    let pending = pendingLifeLog.get(seat.id)
    if (pending && pending.turnNumber !== turnNumber) {
      flushLifeLog(seat.id)
      pending = undefined
    }

    if (pending) {
      clearTimeout(pending.timer)
      pending.delta += delta
    } else {
      pendingLifeLog.set(seat.id, { delta, seat, turnNumber, timer: undefined })
    }

    const nextPending = pendingLifeLog.get(seat.id)
    nextPending.timer = setTimeout(() => flushLifeLog(seat.id), 2500)
  }

  function findTrackedCardSource(cardId) {
    if (typeof cardId !== 'string') return null
    for (const seat of getSeats()) {
      const libraryCard = seat.mainDeck.find((card) => card.id === cardId)
      if (libraryCard) return { source: 'library', cardName: libraryCard.name }

      const extraCard = [...(seat.attractionPile ?? []), ...(seat.contraptionPile ?? [])]
        .find((card) => card.id === cardId)
      if (extraCard) return { source: 'extra cards', cardName: extraCard.name }

      const graveyardCard = seat.graveyardCards?.find((card) => card.id === cardId)
      if (graveyardCard) return { source: 'graveyard', cardName: graveyardCard.name }

      const exileCard = seat.exileCards?.find((card) => card.id === cardId)
      if (exileCard) return { source: 'exile', cardName: exileCard.name }
    }
    return null
  }

  function recordCardMove(seat, cardName, source, destination, hidden = false) {
    const playerName = getGameLogPlayerName(seat)
    const displayName = hidden || source === 'library'
      ? 'a card'
      : String(cardName || 'a card').slice(0, 120)
    appendGameLogEntry(`${playerName} moved ${displayName} from ${source} to ${destination}.`, 'card')
  }

  function clearPendingTimers() {
    for (const pending of pendingLifeLog.values()) clearTimeout(pending.timer)
    pendingLifeLog.clear()
  }

  function clearGameLog() {
    clearPendingTimers()
    gameLog.length = 0
    emitEvent('game-log-cleared')
    onLogMutated?.()
  }

  function restoreGameLog(entries) {
    clearPendingTimers()
    gameLog.length = 0
    if (Array.isArray(entries)) {
      for (const entry of entries) {
        if (entry && typeof entry === 'object') gameLog.push({ ...entry })
      }
    }
    emitEvent('game-log-cleared')
    for (const entry of gameLog) {
      emitEvent('game-log-entry', entry)
    }
    onLogMutated?.()
  }

  function logRulesResolutionEvents(response, {
    actingSeat = null,
    logStackResolution = false,
    logTurnTransition = false,
    logGameOver = false,
    includeEvents = true,
  } = {}) {
    const seats = getSeats()
    const turnState = getTurnState()

    for (const discarded of response.cleanupDiscardedCards ?? []) {
      if (actingSeat) recordCardMove(actingSeat, discarded.cardName, 'hand', 'graveyard')
      appendGameLogEntry(
        `${getGameLogPlayerName(actingSeat)} discarded ${discarded.cardName} to maximum hand size.`,
        'card',
      )
    }

    for (const change of response.lifeChanges ?? []) {
      const targetSeat = seats.find((item) => item.id === change.seatId)
      if (targetSeat && change.delta !== 0) recordLifeChange(targetSeat, change.delta)
    }

    for (const destroyed of response.destroyedCards ?? []) {
      const owner = seats.find((item) => item.id === destroyed.seatId)
      appendGameLogEntry(`${getGameLogPlayerName(owner)}'s ${destroyed.name} was destroyed in combat.`, 'card')
    }

    const eliminatedSeatIds = [...new Set([
      ...(response.eliminatedSeatIds ?? []),
      ...(response.stateBasedActions?.eliminatedSeatIds ?? []),
    ])]
    if (eliminatedSeatIds.length > 0) flushAllLifeLogs()
    for (const seatId of eliminatedSeatIds) {
      const eliminated = seats.find((item) => item.id === seatId)
      appendGameLogEntry(`${getGameLogPlayerName(eliminated)} lost the game.`, 'card')
    }

    for (const destroyed of response.stateBasedActions?.destroyedCards ?? []) {
      const owner = seats.find((item) => item.id === destroyed.seatId)
      appendGameLogEntry(`${getGameLogPlayerName(owner)}'s ${destroyed.name} died.`, 'card')
    }

    if (logStackResolution && response.stackObject) {
      const isFaceDown = isFaceDownStackItem(response.stackObject)
      const redactedLabel = isFaceDown ? getRedactedFaceDownStackLabel(response.stackObject) : null
      const allTargetsIllegal = response.events?.some((event) => event.type === 'all-targets-illegal') ?? false
      if (allTargetsIllegal) {
        const controller = seats.find((item) => item.id === response.stackObject.controllerSeatId)
        appendGameLogEntry(
          isFaceDown
            ? `A ${redactedLabel.toLowerCase()} fizzled because it had no legal targets.`
            : `${getGameLogPlayerName(controller)}'s ${response.stackObject.label} fizzled because it had no legal targets.`,
          'card',
        )
      } else {
        appendGameLogEntry(
          isFaceDown
            ? `A ${redactedLabel.toLowerCase()} resolved.`
            : `${response.stackObject.label} resolved.`,
          'card',
        )
      }
    }

    if (includeEvents) {
      for (const event of response.events ?? []) {
        if (event.type === 'card-drawn') {
          const drawingSeat = seats.find((item) => item.id === event.seatId)
          if (drawingSeat) recordCardMove(drawingSeat, undefined, 'library', 'hand', true)
        } else if (event.type === 'landcycling-choice-created') {
          const searchingSeat = seats.find((item) => item.id === event.seatId)
          if (searchingSeat) {
            appendGameLogEntry(
              `${getGameLogPlayerName(searchingSeat)} is searching for a ${event.landType} card.`,
              'card',
            )
          }
        } else if (event.type === 'landcycling-search') {
          const searchingSeat = seats.find((item) => item.id === event.seatId)
          if (searchingSeat && event.found) {
            recordCardMove(searchingSeat, event.cardName, 'library', 'hand')
            appendGameLogEntry(
              `${getGameLogPlayerName(searchingSeat)} searched for a ${event.landType} card and revealed ${event.cardName}.`,
              'card',
            )
          } else if (searchingSeat) {
            appendGameLogEntry(
              `${getGameLogPlayerName(searchingSeat)} searched for a ${event.landType} card but found none.`,
              'card',
            )
          }
        } else if (event.type === 'land-impulse-card-exiled') {
          const owner = seats.find((item) => item.id === event.seatId)
          if (owner) recordCardMove(owner, event.cardName, 'library', 'exile')
        } else if (event.type === 'life-changed') {
          const changedSeat = seats.find((item) => item.id === event.seatId)
          if (changedSeat) recordLifeChange(changedSeat, event.delta)
        } else if (event.type === 'card-revealed' && event.destination === 'library') {
          const revealer = seats.find((item) => item.id === event.seatId)
          appendGameLogEntry(
            `${getGameLogPlayerName(revealer)} revealed ${event.cardName} and put it on top of its owner's library.`,
            'card',
          )
        } else if (event.type === 'card-revealed' && event.pregame === true) {
          const revealer = seats.find((item) => item.id === event.seatId)
          appendGameLogEntry(
            `${getGameLogPlayerName(revealer)} revealed ${event.cardName} from their opening hand.`,
            'card',
          )
        } else if (event.type === 'card-revealed' && (event.name || event.cardName)) {
          const revealer = seats.find((item) => item.id === event.seatId)
          const revealedName = event.cardName ?? event.name
          const reasonSuffix = typeof event.reason === 'string' && event.reason.trim()
            ? ` (${event.reason.trim()})`
            : ''
          appendGameLogEntry(
            `${getGameLogPlayerName(revealer)} revealed ${revealedName}${reasonSuffix}.`,
            'card',
          )
        } else if (event.type === 'pregame-permanent-entered') {
          const controller = seats.find((item) => item.id === event.seatId)
          appendGameLogEntry(
            `${getGameLogPlayerName(controller)} began the game with ${event.cardName} on the battlefield.`,
            'card',
          )
        } else if (event.type === 'pregame-commander-color-chosen') {
          const controller = seats.find((item) => item.id === event.seatId)
          appendGameLogEntry(
            `${getGameLogPlayerName(controller)} chose ${event.color} for ${event.cardName} before the game begins.`,
            'card',
          )
        } else if (event.type === 'pregame-completed') {
          const starter = seats.find((item) => item.id === event.startingSeatId)
          appendGameLogEntry(
            `Pregame actions complete. ${getGameLogPlayerName(starter)} begins Turn 1.`,
            'card',
          )
        } else if (event.type === 'sticker-placed') {
          const player = seats.find((item) => item.id === event.seatId)
          appendGameLogEntry(
            `${getGameLogPlayerName(player)} put ${event.stickerKind} sticker "${event.stickerText}" on ${event.cardName}.`,
            'card',
          )
        } else if (event.type === 'attraction-opened') {
          const player = seats.find((item) => item.id === event.seatId)
          appendGameLogEntry(
            `${getGameLogPlayerName(player)} opened Attraction ${event.cardName} (lit: ${(event.lights ?? []).join(', ')}).`,
            'card',
          )
        } else if (event.type === 'attraction-visited') {
          const player = seats.find((item) => item.id === event.seatId)
          appendGameLogEntry(
            `${getGameLogPlayerName(player)} visited ${event.cardName} (rolled ${event.result}).`,
            'card',
          )
        } else if (event.type === 'attraction-prize-claimed') {
          const player = seats.find((item) => item.id === event.seatId)
          appendGameLogEntry(
            `${getGameLogPlayerName(player)} claimed the prize of ${event.cardName}!`,
            'card',
          )
        } else if (event.type === 'subgame-started') {
          const starter = seats.find((item) => item.id === event.startingSeatId)
          appendGameLogEntry(
            `Subgame (depth ${event.depth}) started by ${event.sourceName} at ${event.startingLife} life. ${getGameLogPlayerName(starter)} goes first.`,
            'card',
          )
        } else if (event.type === 'subgame-conceded') {
          const player = seats.find((item) => item.id === event.seatId)
          appendGameLogEntry(
            `${getGameLogPlayerName(player)} conceded subgame (depth ${event.depth}, ${event.sourceName}).`,
            'card',
          )
        } else if (event.type === 'subgame-ended') {
          const winner = Number.isSafeInteger(event.winnerSeatId)
            ? seats.find((item) => item.id === event.winnerSeatId)
            : null
          appendGameLogEntry(
            `Subgame (depth ${event.depth}, ${event.sourceName}) ended${winner ? ` — ${getGameLogPlayerName(winner)} won!` : ' in a draw.'} Returning to parent game.`,
            'card',
          )
        } else if (event.type === 'contraption-assembled') {
          const player = seats.find((item) => item.id === event.seatId)
          appendGameLogEntry(
            `${getGameLogPlayerName(player)} assembled Contraption ${event.cardName} on Sprocket ${event.sprocket}.`,
            'card',
          )
        } else if (event.type === 'contraption-cranked') {
          const player = seats.find((item) => item.id === event.seatId)
          appendGameLogEntry(
            `${getGameLogPlayerName(player)} cranked ${event.cardName} (Sprocket ${event.sprocket}).`,
            'card',
          )
        } else if (event.type === 'planar-die-rolled') {
          const player = seats.find((item) => item.id === event.seatId)
          const label = event.face === 'planeswalk' ? 'Planeswalk symbol' : event.face === 'chaos' ? 'Chaos symbol' : 'Blank'
          appendGameLogEntry(
            `${getGameLogPlayerName(player)} rolled the planar die: ${label}.`,
            'card',
          )
        } else if (event.type === 'planeswalked') {
          const player = seats.find((item) => item.id === event.seatId)
          appendGameLogEntry(
            `${getGameLogPlayerName(player)} planeswalked to ${event.toPlane}${event.isPhenomenon ? ' (Phenomenon)' : ''}.`,
            'card',
          )
        } else if (event.type === 'chaos-ensues') {
          const player = seats.find((item) => item.id === event.seatId)
          const planeLabel = Array.isArray(event.planeNames) && event.planeNames.length > 0
            ? ` on ${event.planeNames.join(', ')}`
            : ''
          appendGameLogEntry(
            `Chaos ensues${planeLabel} (${getGameLogPlayerName(player)})!`,
            'card',
          )
        } else if ((event.type === 'scry-completed' || event.type === 'player-scried') && !event._logged) {
          event._logged = true
          const player = seats.find((item) => item.id === event.seatId)
          const sum = event.inspectionSummary ?? event
          const total = Number.isSafeInteger(sum.count) ? sum.count : ((sum.topCount ?? 0) + (sum.bottomCount ?? 0))
          const bottomCount = Number.isSafeInteger(sum.bottomCount) ? sum.bottomCount : Math.max(0, total - (sum.topCount ?? 0))
          const topCount = Number.isSafeInteger(sum.topCount) ? sum.topCount : Math.max(0, total - bottomCount)
          const msg = `${getGameLogPlayerName(player)} scried ${total}: ${topCount} on top, ${bottomCount} on bottom.`
          appendGameLogEntry(msg, 'card')
          emitEvent('table-notice', { message: msg, state: 'success' })
        } else if (event.type === 'surveil-completed' && !event._logged) {
          event._logged = true
          const player = seats.find((item) => item.id === event.seatId)
          const sum = event.inspectionSummary ?? event
          const total = Number.isSafeInteger(sum.count) ? sum.count : ((sum.topCount ?? 0) + (sum.graveyardCount ?? 0))
          const gyCount = Number.isSafeInteger(sum.graveyardCount) ? sum.graveyardCount : 0
          const topCount = Number.isSafeInteger(sum.topCount) ? sum.topCount : Math.max(0, total - gyCount)
          const msg = `${getGameLogPlayerName(player)} surveiled ${total}: ${gyCount} to graveyard, ${topCount} on top.`
          appendGameLogEntry(msg, 'card')
          emitEvent('table-notice', { message: msg, state: 'success' })
        } else if (event.type === 'planar-choice-made' && !event._logged) {
          event._logged = true
          const player = seats.find((item) => item.id === event.seatId)
          const choiceLabel = event.choice === 'greenAnchor'
            ? 'Green Anchor (+1 land/turn)'
            : 'Red Waterfall (+2/+0 & haste)'
          const msg = `${getGameLogPlayerName(player)} chose ${choiceLabel} (${event.planeName ?? 'Two Streams Facility'}).`
          appendGameLogEntry(msg, 'card')
          emitEvent('table-notice', { message: msg, state: 'success' })
        } else if (event.type === 'planar-choices-flipped' && !event._logged) {
          event._logged = true
          const entries = Object.entries(event.choices ?? {}).map(([sid, val]) => {
            const p = seats.find((item) => item.id === Number(sid))
            const label = val === 'greenAnchor' ? 'Green Anchor' : 'Red Waterfall'
            return `${getGameLogPlayerName(p)} → ${label}`
          })
          const detail = entries.length > 0 ? ` (${entries.join('; ')})` : ''
          const msg = `Chaos on ${event.planeName ?? 'Two Streams Facility'} inverted choices${detail}!`
          appendGameLogEntry(msg, 'card')
          emitEvent('table-notice', { message: msg, state: 'success' })
        } else if (event.type === 'turn-order-reversed' && !event._logged) {
          event._logged = true
          const msg = `Turn order reversed (now ${event.reversed ? 'counterclockwise' : 'clockwise'})!`
          appendGameLogEntry(msg, 'card')
          emitEvent('table-notice', { message: msg, state: 'success' })
        } else if (event.type === 'creature-died') {
          const owner = seats.find((item) => item.id === event.seatId)
          appendGameLogEntry(`${getGameLogPlayerName(owner)}'s ${event.name} died.`, 'card')
        } else if (event.type === 'creature-returned' || event.type === 'creature-exiled') {
          const owner = seats.find((item) => item.id === event.ownerSeatId)
          if (event.isToken) {
            const controller = seats.find((item) => item.id === event.controllerSeatId)
            appendGameLogEntry(
              `${getGameLogPlayerName(controller)}'s ${event.cardName} token left the battlefield and ceased to exist.`,
              'card',
            )
          } else {
            recordCardMove(owner, event.cardName, 'battlefield', event.type === 'creature-returned' ? 'hand' : 'exile')
          }
        } else if (event.type === 'token-created') {
          const controller = seats.find((item) => item.id === event.seatId)
          appendGameLogEntry(`${getGameLogPlayerName(controller)} created a ${event.cardName} token.`, 'card')
        } else if (event.type === 'spell-countered') {
          const owner = seats.find((item) => item.id === event.seatId)
          if (owner && event.cardName) recordCardMove(owner, event.cardName, 'stack', event.destination ?? 'graveyard')
          appendGameLogEntry('A spell was countered.', 'card')
        } else if (event.type === 'spell-resolved') {
          const owner = seats.find((item) => item.id === event.seatId)
          if (owner && event.cardName) {
            const destination = ['battlefield', 'exile', 'hand'].includes(event.destination)
              ? event.destination
              : 'graveyard'
            recordCardMove(owner, event.cardName, 'stack', destination)
          }
        }
      }
    }

    if (logTurnTransition && response.turnEnded && !turnState.gameOver) {
      const nextPlayer = seats.find((item) => item.id === turnState.activeSeatId)
      appendGameLogEntry(`${getGameLogPlayerName(nextPlayer)} began their turn after the active player was eliminated.`, 'card')
    }

    if (logGameOver && (response.gameOver || turnState.gameOver)) {
      flushAllLifeLogs()
      const winnerSeatId = response.gameOver ? response.winnerSeatId : turnState.winnerSeatId
      const winner = seats.find((item) => item.id === winnerSeatId)
      appendGameLogEntry(winner ? `${getGameLogPlayerName(winner)} won the game.` : 'The game ended with no winner.', 'card')
    }

    return { eliminatedSeatIds }
  }

  return {
    gameLog,
    getGameLogPlayerName,
    logPublicReveals,
    appendGameLogEntry,
    flushLifeLog,
    flushAllLifeLogs,
    recordLifeChange,
    findTrackedCardSource,
    recordCardMove,
    clearGameLog,
    restoreGameLog,
    clearPendingTimers,
    logRulesResolutionEvents,
  }
}
