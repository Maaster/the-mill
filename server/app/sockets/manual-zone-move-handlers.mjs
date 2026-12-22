import { randomUUID } from 'node:crypto'
import { arePartnerCommanders, getCardLandRulesDefinitions } from '../../card-rules.mjs'
import { removeSeatSideboardCardByName } from '../../engine/sideboard.mjs'
import {
  moveCardToBattlefield,
  moveCardToCommandZone,
  moveCardToGraveyard,
  moveCardToHand,
  moveCardToLibrary,
  moveTopCardToBattlefield,
  reorderHandCards,
  sortHandByManaValue,
} from '../../table/card-movement.mjs'
import { isValidSpawnedCard, sanitizeCardTokens } from '../../table/card-validation.mjs'
import { respond } from './session-and-deck-handlers.mjs'

export function registerManualZoneMoveHandlers(socket, ctx) {
  const { seats, cardCatalog, log } = ctx

  const findBattlefieldOwner = (cardId) => seats.find((seat) => seat.battlefieldCards.some((card) => card.id === cardId))
  const findHandOwner = (cardId) => seats.find((seat) => seat.handCards.some((card) => card.id === cardId))
  const findLibraryOwner = (cardId) => seats.find((seat) => seat.mainDeck.some((card) => card.id === cardId))
  const findCommandZoneOwner = (cardId) => seats.find((seat) =>
    seat.commanderCard?.id === cardId || seat.partnerCommanderCard?.id === cardId || seat.companionCard?.id === cardId)
  const findSupplementalOwner = (cardId) => seats.find((seat) =>
    seat.attractionPile?.some((card) => card.id === cardId) || seat.contraptionPile?.some((card) => card.id === cardId))

  socket.on('play-card', (card, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'adding a card')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual card spawning is disabled while rules are enabled.' })
    }
    const seat = auth.seat
    if (!isValidSpawnedCard(card)) {
      return respond(acknowledge, { ok: false, error: 'The card data is invalid.' })
    }

    const catalogCard = typeof cardCatalog?.findPlayableCardByName === 'function'
      ? cardCatalog.findPlayableCardByName(card.name)
      : null
    const keywords = catalogCard?.keywords ?? card.keywords
    const landRulesDefinitions = catalogCard ? getCardLandRulesDefinitions(catalogCard) : []
    seat.battlefieldCards.push({
      id: randomUUID(),
      name: card.name.slice(0, 120),
      type_line: card.type_line.slice(0, 120),
      imageUrl: card.imageUrl,
      cmc: card.cmc ?? undefined,
      mana_cost: card.mana_cost ?? undefined,
      backImageUrl: card.backImageUrl ?? undefined,
      scryfall_uri: card.scryfall_uri,
      tags: card.tags,
      keywords,
      keywordValues: catalogCard?.keywordValues ?? card.keywordValues,
      keywordCosts: catalogCard?.keywordCosts ?? card.keywordCosts,
      card_faces: catalogCard?.card_faces,
      produced_mana: catalogCard?.produced_mana ?? [],
      landRulesDefinitions,
      landRulesDefinition: landRulesDefinitions[0] ?? null,
      colors: catalogCard?.colors ?? card.colors ?? [],
      oracle_text: catalogCard?.oracle_text ?? card.oracle_text,
      ...(keywords?.some((keyword) => keyword.toLocaleLowerCase('en') === 'echo')
        ? { echoDue: true }
        : {}),
      tokens: sanitizeCardTokens(card.tokens),
      power: card.power ?? undefined,
      toughness: card.toughness ?? undefined,
      loyalty: card.loyalty ?? undefined,
      defense: catalogCard?.defense ?? card.defense ?? undefined,
      x: Number.isFinite(card.x) ? Math.max(0, Math.min(100, card.x)) : 50,
      y: Number.isFinite(card.y) ? Math.max(0, Math.min(100, card.y)) : 50,
    })
    ctx.broadcastTable()
    respond(acknowledge, { ok: true })
  })

  socket.on('move-sideboard-card', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'using your sideboard')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Cards cannot be pulled manually from your sideboard while rules are enabled.' })
    }
    const seat = auth.seat
    if (typeof payload?.name !== 'string'
      || !Number.isFinite(payload.x)
      || !Number.isFinite(payload.y)) {
      return respond(acknowledge, { ok: false, error: 'The sideboard move is invalid.' })
    }

    const removed = removeSeatSideboardCardByName(seat, payload.name)
    if (!removed) return respond(acknowledge, { ok: false, error: 'That card is not in your sideboard.' })
    seat.battlefieldCards.push({
      ...removed,
      id: removed.id ?? randomUUID(),
      x: Math.max(0, Math.min(100, payload.x)),
      y: Math.max(0, Math.min(100, payload.y)),
    })
    log.recordCardMove(seat, removed.name, 'sideboard', 'battlefield')
    ctx.broadcastTable()
    respond(acknowledge, { ok: true })
  })

  socket.on('move-card-to-battlefield', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'moving cards')
    if (!auth.ok) return respond(acknowledge, auth)
    const actor = auth.seat
    const trackedMove = log.findTrackedCardSource(payload?.id)
    const libraryOwner = findLibraryOwner(payload?.id)
    if (libraryOwner?.pendingDiscover || libraryOwner?.pendingCascade || libraryOwner?.pendingMadness || libraryOwner?.pendingLandcycling) {
      return respond(acknowledge, { ok: false, error: 'Resolve your current choice first.' })
    }
    if (ctx.getTurnState().rulesEnabled) {
      const ownBattlefieldCard = actor.battlefieldCards.some((card) => card.id === payload?.id)
      if (!ownBattlefieldCard || payload?.targetSeatId !== actor.id) {
        return respond(acknowledge, {
          ok: false,
          error: 'Use rules actions to play or cast cards; you can only reposition permanents on your own battlefield while rules are enabled.',
        })
      }
      const response = moveCardToBattlefield(seats, payload)
      if (!response.ok) return respond(acknowledge, response)
      ctx.broadcastTable()
      respond(acknowledge, response)
      return
    }
    const handOwner = findHandOwner(payload?.id)
    if (handOwner && handOwner.id !== actor.id) {
      return respond(acknowledge, { ok: false, error: 'Only the owner can move a card from their hand.' })
    }
    if (libraryOwner && libraryOwner.id !== actor.id) {
      return respond(acknowledge, { ok: false, error: 'Only the owner can move a card from their library.' })
    }
    const battlefieldOwner = findBattlefieldOwner(payload?.id)
    if (battlefieldOwner && battlefieldOwner.id !== actor.id) {
      return respond(acknowledge, { ok: false, error: 'Only the controller can move that permanent.' })
    }
    const commandZoneOwner = findCommandZoneOwner(payload?.id)
    if (commandZoneOwner && commandZoneOwner.id !== actor.id) {
      return respond(acknowledge, { ok: false, error: 'Only the owner can move a card from their command zone.' })
    }
    const supplementalOwner = findSupplementalOwner(payload?.id)
    if (supplementalOwner && supplementalOwner.id !== actor.id) {
      return respond(acknowledge, { ok: false, error: 'Only the owner can move a card from their extra deck.' })
    }
    const response = moveCardToBattlefield(seats, payload)
    if (!response.ok) return respond(acknowledge, response)
    if (trackedMove) {
      log.recordCardMove(actor, trackedMove.cardName, trackedMove.source, 'battlefield')
    }
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('move-card-to-command-zone', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'setting a command-zone card')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual command-zone moves are disabled while rules are enabled.' })
    }
    const seat = auth.seat
    if (seat.pendingInspection || seat.pendingDiscover || seat.pendingCascade || seat.pendingMadness || seat.pendingLandcycling) {
      return respond(acknowledge, { ok: false, error: 'Resolve your current library choice first.' })
    }
    const existingCommander = payload?.zone === 'commander'
      ? (seat.partnerCommanderCard ?? seat.companionCard)
      : (payload?.zone === 'companion' || payload?.zone === 'partner') ? seat.commanderCard : null
    if (existingCommander) {
      const incomingCard = [
        ...(seat.mainDeck ?? []),
        ...(seat.handCards ?? []),
        ...(seat.graveyardCards ?? []),
        ...(seat.exileCards ?? []),
        ...(seat.battlefieldCards ?? []),
        seat.commanderCard,
        seat.partnerCommanderCard,
        seat.companionCard,
      ].find((card) => card?.id === payload?.id)
      if (incomingCard && !arePartnerCommanders(existingCommander, incomingCard)) {
        return respond(acknowledge, {
          ok: false,
          error: 'Two commanders need a supported Partner, Friends forever, Doctor’s companion, or Choose a Background pairing.',
        })
      }
    }

    const response = moveCardToCommandZone(seats, { ...payload, targetSeatId: seat.id })
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('move-top-card-to-battlefield', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'moving your top card')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual library moves are disabled while rules are enabled.' })
    }
    const seat = auth.seat
    if (seat.pendingInspection || seat.pendingDiscover || seat.pendingCascade || seat.pendingMadness || seat.pendingLandcycling) {
      return respond(acknowledge, { ok: false, error: 'Resolve your current choice first.' })
    }

    const pile = payload?.pile === 'attraction'
      ? seat.attractionPile
      : payload?.pile === 'contraption'
        ? seat.contraptionPile
        : seat.mainDeck
    const topCard = pile?.at(-1)
    const source = payload?.pile === 'attraction' || payload?.pile === 'contraption' ? 'extra cards' : 'library'
    const response = moveTopCardToBattlefield(seats, { ...payload, sourceSeatId: seat.id })
    if (!response.ok) return respond(acknowledge, response)
    log.recordCardMove(seat, topCard?.name, source, 'battlefield', source === 'library')
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('move-card-to-hand', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'moving a card to your hand')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual moves to hand are disabled while rules are enabled.' })
    }
    const seat = auth.seat
    const trackedMove = log.findTrackedCardSource(payload?.id)
    const libraryOwner = findLibraryOwner(payload?.id)
    if (libraryOwner?.pendingDiscover || libraryOwner?.pendingCascade || libraryOwner?.pendingMadness || libraryOwner?.pendingLandcycling) {
      return respond(acknowledge, { ok: false, error: 'Resolve your current choice first.' })
    }
    if (libraryOwner && libraryOwner.id !== seat.id) {
      return respond(acknowledge, { ok: false, error: 'Only the owner can move a card from their library.' })
    }
    const battlefieldOwner = findBattlefieldOwner(payload?.id)
    if (battlefieldOwner && battlefieldOwner.id !== seat.id) {
      return respond(acknowledge, { ok: false, error: 'Only the controller can move that permanent.' })
    }
    const commandZoneOwner = findCommandZoneOwner(payload?.id)
    if (commandZoneOwner && commandZoneOwner.id !== seat.id) {
      return respond(acknowledge, { ok: false, error: 'Only the owner can move a card from their command zone.' })
    }

    const response = moveCardToHand(seats, { ...payload, targetSeatId: seat.id })
    if (!response.ok) return respond(acknowledge, response)
    if (trackedMove && (trackedMove.source === 'library' || trackedMove.source === 'graveyard' || trackedMove.source === 'exile')) {
      log.recordCardMove(seat, trackedMove.cardName, trackedMove.source, 'hand')
    }
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('reorder-hand', (cardIds, acknowledge) => {
    const seat = ctx.getOwnedSeat(socket.id)
    if (!seat) return respond(acknowledge, { ok: false, error: 'Take a seat before reordering your hand.' })

    const response = reorderHandCards(seat, cardIds)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('sort-hand-by-mana-value', (payload, acknowledge) => {
    const seat = ctx.getOwnedSeat(socket.id)
    if (!seat) return respond(acknowledge, { ok: false, error: 'Take a seat before sorting your hand.' })

    const response = sortHandByManaValue(seat, payload?.cmcById)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('move-card-to-library', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'changing your library')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual moves to library are disabled while rules are enabled.' })
    }
    const seat = auth.seat
    if (seat.pendingInspection || seat.pendingDiscover || seat.pendingCascade || seat.pendingMadness || seat.pendingLandcycling) {
      return respond(acknowledge, { ok: false, error: 'Resolve your current choice first.' })
    }

    const handOwner = findHandOwner(payload?.id)
    if (handOwner && handOwner.id !== seat.id) {
      return respond(acknowledge, { ok: false, error: 'Only the owner can move a card from their hand.' })
    }
    const battlefieldOwner = findBattlefieldOwner(payload?.id)
    if (battlefieldOwner && battlefieldOwner.id !== seat.id) {
      return respond(acknowledge, { ok: false, error: 'Only the controller can move that permanent.' })
    }
    const libraryOwner = findLibraryOwner(payload?.id)
    if (libraryOwner && libraryOwner.id !== seat.id) {
      return respond(acknowledge, { ok: false, error: 'Only the owner can move a card from their library.' })
    }
    const commandZoneOwner = findCommandZoneOwner(payload?.id)
    if (commandZoneOwner && commandZoneOwner.id !== seat.id) {
      return respond(acknowledge, { ok: false, error: 'Only the owner can move a card from their command zone.' })
    }

    const response = moveCardToLibrary(seats, { ...payload, targetSeatId: seat.id })
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('move-card-to-graveyard', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'moving a card to a graveyard')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual moves to graveyard are disabled while rules are enabled.' })
    }
    const handOwner = findHandOwner(payload?.id)
    if (handOwner && auth.seat.id !== handOwner.id) {
      return respond(acknowledge, { ok: false, error: 'Only the owner can move a card from their hand.' })
    }
    const battlefieldOwner = findBattlefieldOwner(payload?.id)
    if (battlefieldOwner && battlefieldOwner.id !== auth.seat.id) {
      return respond(acknowledge, { ok: false, error: 'Only the controller can move that permanent.' })
    }
    const libraryOwner = findLibraryOwner(payload?.id)
    if (libraryOwner && libraryOwner.id !== auth.seat.id) {
      return respond(acknowledge, { ok: false, error: 'Only the owner can move a card from their library.' })
    }
    const commandZoneOwner = findCommandZoneOwner(payload?.id)
    if (commandZoneOwner && commandZoneOwner.id !== auth.seat.id) {
      return respond(acknowledge, { ok: false, error: 'Only the owner can move a card from their command zone.' })
    }

    const response = moveCardToGraveyard(seats, payload, undefined)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })
}
