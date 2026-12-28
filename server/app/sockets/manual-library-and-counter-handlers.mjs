import { findBattlefieldSlot } from '../../table/battlefield-layout.mjs'
import { millCardFromLibrary } from '../../table/card-movement.mjs'
import {
  beginCascade,
  beginDiscover,
  beginInspection,
  drawCard,
  drawSupplementalCard,
  fetchBasicLand,
  getLibrarySearchCards,
  inspectOneMore,
  shuffleLibrary,
} from '../../table/library-actions.mjs'
import { adjustCommandCounter, adjustCommanderDamage, adjustManaCounter } from '../../table/seat-session.mjs'
import { respond } from './session-and-deck-handlers.mjs'

export function registerManualLibraryAndCounterHandlers(socket, ctx) {
  const { seats, withLocalImages, zoneViewers, log } = ctx

  socket.on('adjust-life', (delta, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'changing life totals')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual life total adjustments are disabled while rules are enabled.' })
    }
    const seat = auth.seat
    if (delta !== 1 && delta !== -1) return respond(acknowledge, { ok: false, error: 'Life totals change one point at a time.' })

    seat.lifeTotal += delta
    log.recordLifeChange(seat, delta)
    ctx.broadcastTable()
    respond(acknowledge, { ok: true })
  })

  socket.on('adjust-command-counter', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'changing command counters')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual command counter adjustments are disabled while rules are enabled.' })
    }
    const seat = auth.seat

    const response = adjustCommandCounter(seat, payload?.zone, payload?.delta)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('adjust-mana-counter', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'changing mana counters')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual mana counter adjustments are disabled while rules are enabled.' })
    }
    const seat = auth.seat

    const response = adjustManaCounter(seat, payload?.color, payload?.delta)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('adjust-commander-damage', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'tracking commander damage')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual commander damage adjustments are disabled while rules are enabled.' })
    }
    const seat = auth.seat
    const sourceSeatId = Number(payload?.sourceSeatId)
    const sourceSeat = seats.find((candidate) => candidate.id === sourceSeatId)
    if (!sourceSeat) {
      return respond(acknowledge, { ok: false, error: 'That damage source does not exist.' })
    }

    const response = adjustCommanderDamage(seat, sourceSeatId, payload?.source, payload?.delta, sourceSeat)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  function drawFromLibrary(direction, acknowledge) {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'drawing cards')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual drawing from your library is disabled while rules are enabled.' })
    }
    const seat = auth.seat
    const response = drawCard(seat, direction)
    if (!response.ok) return respond(acknowledge, response)
    log.recordCardMove(seat, undefined, 'library', 'hand')
    ctx.broadcastTable()
    respond(acknowledge, response)
  }

  socket.on('draw-card', (direction, acknowledge) => {
    if (typeof direction === 'function') {
      acknowledge = direction
      direction = 'top'
    }
    drawFromLibrary(direction ?? 'top', acknowledge)
  })
  socket.on('draw-bottom-card', (acknowledge) => drawFromLibrary('bottom', acknowledge))

  socket.on('draw-supplemental-card', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'drawing cards')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual drawing is disabled while rules are enabled.' })
    }
    const seat = auth.seat
    const pile = payload?.pile === 'attraction' ? seat.attractionPile : seat.contraptionPile
    const card = pile.at(-1)
    const response = drawSupplementalCard(seat, payload?.pile)
    if (!response.ok) return respond(acknowledge, response)
    log.recordCardMove(seat, card?.name, 'extra cards', 'hand')
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('search-library', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'searching a library')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual library searching is disabled while rules are enabled.' })
    }
    const targetSeat = seats.find((seat) => seat.id === Number(payload?.targetSeatId))
    if (!targetSeat) return respond(acknowledge, { ok: false, error: 'That library does not exist.' })
    if (targetSeat.pendingLandcycling && auth.seat.id !== targetSeat.id) {
      return respond(acknowledge, { ok: false, error: 'That player is resolving a private typecycling choice.' })
    }

    const zone = payload?.zone ?? 'library'
    const result = getLibrarySearchCards(targetSeat, zone, seats, ctx.getTurnState())
    if (!result.ok) return respond(acknowledge, result)
    if (zone === 'library') {
      if (zoneViewers?.set?.(socket.id, auth.seat.id, targetSeat.id, 'library')) {
        ctx.emitToTable('zone-viewers', zoneViewers.list())
      }
      const actorName = log.getGameLogPlayerName(auth.seat)
      const targetLabel = auth.seat.id === targetSeat.id
        ? 'their library'
        : `${log.getGameLogPlayerName(targetSeat)}'s library`
      log.appendGameLogEntry(`${actorName} searched ${targetLabel}.`, 'card')
    }
    if (result.assignedIds) {
      try {
        ctx.persistTableState(seats, ctx.getTurnState())
      } catch (error) {
        console.error('Unable to persist searched-deck card IDs:', error)
      }
    }

    respond(acknowledge, {
      ok: true,
      cards: withLocalImages(result.cards),
    })
  })

  socket.on('shuffle-library', (acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'shuffling your library')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual library shuffling is disabled while rules are enabled.' })
    }
    const seat = auth.seat
    if (seat.pendingInspection || seat.pendingDiscover || seat.pendingCascade || seat.pendingMadness || seat.pendingLandcycling) {
      return respond(acknowledge, { ok: false, error: 'Resolve your current choice first.' })
    }

    const response = shuffleLibrary(seat)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('fetch-basic-land', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'fetching a basic land')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual basic land fetching is disabled while rules are enabled.' })
    }
    const seat = auth.seat
    if (seat.pendingDiscover || seat.pendingCascade || seat.pendingMadness || seat.pendingLandcycling) {
      return respond(acknowledge, { ok: false, error: 'Resolve your current choice first.' })
    }

    const response = fetchBasicLand(seat, payload?.landType, Math.random, seats)
    if (!response.ok) return respond(acknowledge, response)
    const fetchedCard = seat.battlefieldCards.at(-1)
    if (fetchedCard) {
      const pos = findBattlefieldSlot(seat, fetchedCard)
      fetchedCard.x = pos.x
      fetchedCard.y = pos.y
    }
    log.recordCardMove(seat, fetchedCard?.name, 'library', 'battlefield')
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('discover', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'using Discover')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual Discover is disabled while rules are enabled.' })
    }
    const seat = auth.seat

    const response = beginDiscover(seat, payload?.manaValue)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('cascade', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'using Cascade')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual Cascade is disabled while rules are enabled.' })
    }
    const seat = auth.seat

    const response = beginCascade(seat, payload?.manaValue)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('mill-card', (acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'milling cards')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual milling is disabled while rules are enabled.' })
    }
    const seat = auth.seat
    if (seat.pendingInspection || seat.pendingDiscover || seat.pendingCascade || seat.pendingMadness || seat.pendingLandcycling) {
      return respond(acknowledge, { ok: false, error: 'Resolve your current choice first.' })
    }

    const response = millCardFromLibrary(seat)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, { ok: true })
  })

  socket.on('inspect-top-card', (mode, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'inspecting your library')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual library inspection is disabled while rules are enabled.' })
    }
    const seat = auth.seat
    if (seat.pendingDiscover || seat.pendingCascade || seat.pendingMadness || seat.pendingLandcycling) {
      return respond(acknowledge, { ok: false, error: 'Resolve your current choice first.' })
    }
    const response = beginInspection(seat, mode)
    if (!response.ok) return respond(acknowledge, response)

    try {
      ctx.persistTableState(seats, ctx.getTurnState())
    } catch (error) {
      console.error('Unable to persist table state:', error)
    }
    respond(acknowledge, withLocalImages(response))
  })

  socket.on('inspect-one-more', (acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'inspecting your library')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual library inspection is disabled while rules are enabled.' })
    }
    const seat = auth.seat

    const response = inspectOneMore(seat)
    if (!response.ok) return respond(acknowledge, response)
    try {
      ctx.persistTableState(seats, ctx.getTurnState())
    } catch (error) {
      console.error('Unable to persist table state:', error)
    }
    respond(acknowledge, withLocalImages(response))
  })
}
