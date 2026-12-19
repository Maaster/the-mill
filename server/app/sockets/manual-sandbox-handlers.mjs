import { randomUUID } from 'node:crypto'
import { findBattlefieldSlot } from '../../table/battlefield-layout.mjs'
import { getScryfallImageUrl, isCounterMarkerCardId, isSupplementalCardType } from '../../card-catalog.mjs'
import { isValidCardImageUrl } from '../../decks/card-images.mjs'
import {
  adjustCardNumberCounter,
  adjustCardPowerToughness,
  adjustPlusOneCounters,
  changeBattlefieldCardPrinting,
  copyCardToBattlefield,
  createTokenOnBattlefield,
  deleteBattlefieldCard,
  denoteCardAsToken,
  isValidCardTokens,
  makeTokenCopy,
  moveCardToBattlefield,
  moveCardToCommandZone,
  moveCardToGraveyard,
  moveCardToHand,
  moveCardToLibrary,
  moveTopCardToBattlefield,
  reorderHandCards,
  rotateBattlefieldCard,
  sanitizeCardTokens,
  setDungeonRoom,
  sortHandByManaValue,
  toggleCardCounters,
  toggleCardFace,
  toggleCardNumberCounter,
  toggleCardPowerToughness,
  toggleCardTransform,
  untapBattlefieldCards,
} from '../../table/card-movement.mjs'
import { arePartnerCommanders, getCardLandRulesDefinitions } from '../../card-rules.mjs'
import { removeSeatSideboardCardByName } from '../../engine/sideboard.mjs'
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
import { isValidKeywordCosts, isValidKeywordValues } from '../../rules-characteristics.mjs'
import { adjustCommandCounter, adjustCommanderDamage, adjustManaCounter } from '../../table/seat-session.mjs'
import {
  hasValidCardKeywords,
  hasValidCardManaValue,
  hasValidCardStat,
  hasValidCardTags,
  hasValidManaCost,
  respond,
} from './session-and-deck-handlers.mjs'

export function registerManualSandboxHandlers(socket, ctx) {
  const { seats, cardCatalog, withLocalImages, zoneViewers, log } = ctx

  const findBattlefieldOwner = (cardId) => seats.find((seat) => seat.battlefieldCards.some((card) => card.id === cardId))
  const findHandOwner = (cardId) => seats.find((seat) => seat.handCards.some((card) => card.id === cardId))
  const findLibraryOwner = (cardId) => seats.find((seat) => seat.mainDeck.some((card) => card.id === cardId))
  const findCommandZoneOwner = (cardId) => seats.find((seat) =>
    seat.commanderCard?.id === cardId || seat.partnerCommanderCard?.id === cardId || seat.companionCard?.id === cardId)
  const findSupplementalOwner = (cardId) => seats.find((seat) =>
    seat.attractionPile?.some((card) => card.id === cardId) || seat.contraptionPile?.some((card) => card.id === cardId))
  const requireOwnBattlefieldCard = (actor, cardId, actionLabel) => {
    const owner = findBattlefieldOwner(cardId)
    if (owner && owner.id !== actor.id) {
      return { ok: false, error: `Only the controller can ${actionLabel} that permanent.` }
    }
    return { ok: true, owner }
  }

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
    if (!seats.some((sourceSeat) => sourceSeat.id === sourceSeatId)) {
      return respond(acknowledge, { ok: false, error: 'That damage source does not exist.' })
    }

    const response = adjustCommanderDamage(seat, sourceSeatId, payload?.source, payload?.delta)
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
      if (zoneViewers?.set(socket.id, auth.seat.id, targetSeat.id, 'library')) {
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
    if (seat.mainDeck.length === 0) return respond(acknowledge, { ok: false, error: 'Your library is empty.' })

    const card = seat.mainDeck.pop()
    seat.graveyardCards.push({ ...card, id: randomUUID() })
    seat.graveyardCount += 1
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

  socket.on('play-card', (card, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'adding a card')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual card spawning is disabled while rules are enabled.' })
    }
    const seat = auth.seat
    if (typeof card?.name !== 'string'
      || typeof card?.type_line !== 'string'
      || !hasValidCardManaValue(card.cmc)
      || !hasValidManaCost(card.mana_cost)
      || !hasValidCardTags(card.tags)
      || !hasValidCardKeywords(card.keywords)
      || !isValidKeywordValues(card.keywordValues)
      || !isValidKeywordCosts(card.keywordCosts)
      || !hasValidCardStat(card.power)
      || !hasValidCardStat(card.toughness)
      || !hasValidCardStat(card.loyalty)
      || !hasValidCardStat(card.defense)
      || !isValidCardImageUrl(card?.imageUrl)
      || (card.backImageUrl != null && !isValidCardImageUrl(card.backImageUrl))
      || !isValidCardTokens(card.tokens)
      || typeof card?.scryfall_uri !== 'string'
      || !card.scryfall_uri.startsWith('https://scryfall.com/card/')) {
      return respond(acknowledge, { ok: false, error: 'The card data is invalid.' })
    }

    const catalogCard = cardCatalog.findPlayableCardByName(card.name)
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
    const libraryOwner = seats.find((seat) => seat.mainDeck.some((card) => card.id === payload?.id))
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
      ? seat.companionCard
      : payload?.zone === 'companion' ? seat.commanderCard : null
    if (existingCommander) {
      const incomingCard = [
        ...(seat.mainDeck ?? []),
        ...(seat.handCards ?? []),
        ...(seat.graveyardCards ?? []),
        ...(seat.exileCards ?? []),
        ...(seat.battlefieldCards ?? []),
        seat.commanderCard,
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

    const pile = payload.pile === 'attraction' ? seat.attractionPile : payload.pile === 'contraption' ? seat.contraptionPile : seat.mainDeck
    const topCard = pile.at(-1)
    const source = payload.pile === 'attraction' || payload.pile === 'contraption' ? 'extra cards' : 'library'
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

    const response = moveCardToGraveyard(seats, payload)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('flip-card', (cardId, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'flipping a card')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual card flipping is disabled while rules are enabled.' })
    }
    const ownCheck = requireOwnBattlefieldCard(auth.seat, cardId, 'flip')
    if (!ownCheck.ok) return respond(acknowledge, ownCheck)
    const handOwner = findHandOwner(cardId)
    if (handOwner && handOwner.id !== auth.seat.id) {
      return respond(acknowledge, { ok: false, error: 'Only the owner can flip a card in their hand.' })
    }
    const response = toggleCardFace(seats, cardId)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('transform-card', (cardId, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'transforming a card')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual card transforming is disabled while rules are enabled.' })
    }
    const handOwner = findHandOwner(cardId)
    if (handOwner && auth.seat.id !== handOwner.id) {
      return respond(acknowledge, { ok: false, error: 'Only the owner can transform a card in their hand.' })
    }
    const ownCheck = requireOwnBattlefieldCard(auth.seat, cardId, 'transform')
    if (!ownCheck.ok) return respond(acknowledge, ownCheck)

    const response = toggleCardTransform(seats, cardId)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('rotate-card', (cardId, direction, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'rotating a card')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Use card abilities to tap or untap permanents while rules are enabled.' })
    }
    const ownCheck = requireOwnBattlefieldCard(auth.seat, cardId, 'rotate')
    if (!ownCheck.ok) return respond(acknowledge, ownCheck)
    const response = rotateBattlefieldCard(seats, cardId, direction)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('untap-battlefield', (acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'untapping your battlefield')
    if (!auth.ok) return respond(acknowledge, auth)
    const seat = auth.seat
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: "Permanents untap automatically during their controller's untap step while rules are enabled." })
    }
    const response = untapBattlefieldCards(seat)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('delete-card', (cardId, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'deleting a card')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual card deletion is disabled while rules are enabled.' })
    }
    const ownCheck = requireOwnBattlefieldCard(auth.seat, cardId, 'delete')
    if (!ownCheck.ok) return respond(acknowledge, ownCheck)
    const response = deleteBattlefieldCard(seats, cardId)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('copy-card-to-battlefield', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'copying a card')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual card copying is disabled while rules are enabled.' })
    }
    if (payload?.targetSeatId !== undefined && Number(payload.targetSeatId) !== auth.seat.id) {
      return respond(acknowledge, { ok: false, error: 'You can only copy cards onto your own battlefield.' })
    }
    const response = copyCardToBattlefield(seats, payload)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('add-supplemental-card', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'adding a supplemental card')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual supplemental card spawning is disabled while rules are enabled.' })
    }
    const seat = auth.seat
    if (seat.pendingInspection || seat.pendingDiscover || seat.pendingCascade || seat.pendingMadness || seat.pendingLandcycling) {
      return respond(acknowledge, { ok: false, error: 'Resolve your current library choice first.' })
    }
    if (typeof payload?.cardId !== 'string' || !Number.isFinite(payload.x) || !Number.isFinite(payload.y)) {
      return respond(acknowledge, { ok: false, error: 'The supplemental card request is invalid.' })
    }

    const card = cardCatalog.findCardById(payload.cardId)
    if (!card || (!isSupplementalCardType(card.type_line) && !isCounterMarkerCardId(card.id))) {
      return respond(acknowledge, { ok: false, error: 'That card is not in the supplemental catalog.' })
    }
    const response = copyCardToBattlefield(seats, {
      card: {
        name: card.name,
        type_line: card.type_line,
        scryfall_uri: card.scryfall_uri,
        imageUrl: getScryfallImageUrl(card.image_uris),
        backImageUrl: getScryfallImageUrl(card.card_faces?.[1]?.image_uris),
        cmc: card.cmc,
        mana_cost: card.mana_cost,
        keywords: card.keywords ?? [],
        keywordValues: card.keywordValues ?? {},
        tokens: card.tokens ?? [],
        enteredTapped: (card.rotation ?? 0) !== 0,
        power: card.power,
        toughness: card.toughness,
        loyalty: card.loyalty,
        colors: card.colors ?? [],
        oracle_text: card.oracle_text ?? card.card_faces?.find((face) => /^Dungeon\b/i.test(face.type_line ?? ''))?.oracle_text,
      },
      targetSeatId: seat.id,
      x: payload.x,
      y: payload.y,
    })
    if (!response.ok) return respond(acknowledge, response)
    log.recordCardMove(seat, card.name, 'extra cards', 'battlefield')
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('create-token', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'creating a token')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual token creation is disabled while rules are enabled.' })
    }
    if (payload?.targetSeatId !== undefined && Number(payload.targetSeatId) !== auth.seat.id) {
      return respond(acknowledge, { ok: false, error: 'You can only create tokens on your own battlefield.' })
    }
    const response = createTokenOnBattlefield(seats, payload)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('make-token-copy', (cardId, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'creating a token copy')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual token copying is disabled while rules are enabled.' })
    }
    const ownCheck = requireOwnBattlefieldCard(auth.seat, cardId, 'create a token copy of')
    if (!ownCheck.ok) return respond(acknowledge, ownCheck)
    const response = makeTokenCopy(seats, cardId)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('denote-token', (cardId, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'marking a token')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual token toggling is disabled while rules are enabled.' })
    }
    const ownCheck = requireOwnBattlefieldCard(auth.seat, cardId, 'mark as a token')
    if (!ownCheck.ok) return respond(acknowledge, ownCheck)
    const response = denoteCardAsToken(seats, cardId)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('toggle-card-counters', (cardId, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'changing counters')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual counter toggling is disabled while rules are enabled.' })
    }
    const ownCheck = requireOwnBattlefieldCard(auth.seat, cardId, 'change counters on')
    if (!ownCheck.ok) return respond(acknowledge, ownCheck)
    const response = toggleCardCounters(seats, cardId)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('toggle-card-number-counter', (cardId, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'changing counters')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual counter toggling is disabled while rules are enabled.' })
    }
    const ownCheck = requireOwnBattlefieldCard(auth.seat, cardId, 'change counters on')
    if (!ownCheck.ok) return respond(acknowledge, ownCheck)
    const response = toggleCardNumberCounter(seats, cardId)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('toggle-card-power-toughness', (cardId, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'toggling power and toughness')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual power and toughness toggling is disabled while rules are enabled.' })
    }
    const ownCheck = requireOwnBattlefieldCard(auth.seat, cardId, 'toggle power and toughness on')
    if (!ownCheck.ok) return respond(acknowledge, ownCheck)
    const response = toggleCardPowerToughness(seats, cardId)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('change-card-printing', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'changing a card printing')
    if (!auth.ok) return respond(acknowledge, auth)
    const printingCardId = typeof payload?.printingCardId === 'string' ? payload.printingCardId.trim() : ''
    const catalogPrinting = printingCardId && typeof cardCatalog.findCardById === 'function'
      ? cardCatalog.findCardById(printingCardId)
      : undefined
    const printingPayload = catalogPrinting
      ? {
        cardId: payload?.cardId,
        imageUrl: getScryfallImageUrl(catalogPrinting.image_uris)
          ?? getScryfallImageUrl(catalogPrinting.card_faces?.[0]?.image_uris)
          ?? payload?.imageUrl,
        backImageUrl: getScryfallImageUrl(catalogPrinting.card_faces?.[1]?.image_uris) ?? undefined,
        scryfall_uri: catalogPrinting.scryfall_uri,
        image_updated_at: catalogPrinting.image_updated_at,
        faceImageUris: catalogPrinting.card_faces?.map((face) => face?.image_uris),
      }
      : {
        cardId: payload?.cardId,
        imageUrl: payload?.imageUrl,
        backImageUrl: payload?.backImageUrl ?? undefined,
        scryfall_uri: payload?.scryfall_uri,
      }
    const response = changeBattlefieldCardPrinting(seats, printingPayload, auth.seat.id)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('adjust-card-power-toughness', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'adjusting power and toughness')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual power and toughness adjustments are disabled while rules are enabled.' })
    }
    const ownCheck = requireOwnBattlefieldCard(auth.seat, payload?.cardId, 'adjust power and toughness on')
    if (!ownCheck.ok) return respond(acknowledge, ownCheck)
    const response = adjustCardPowerToughness(seats, payload)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('set-dungeon-room', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'changing a Dungeon room')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual dungeon room adjustments are disabled while rules are enabled.' })
    }
    const seat = auth.seat
    const response = setDungeonRoom(seats, seat.id, payload)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('adjust-plus-one-counters', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'adjusting +1/+1 counters')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual counter adjustments are disabled while rules are enabled.' })
    }
    const ownCheck = requireOwnBattlefieldCard(auth.seat, payload?.cardId, 'adjust counters on')
    if (!ownCheck.ok) return respond(acknowledge, ownCheck)
    const response = adjustPlusOneCounters(seats, payload)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('adjust-card-number-counter', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'adjusting counters')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual counter adjustments are disabled while rules are enabled.' })
    }
    const ownCheck = requireOwnBattlefieldCard(auth.seat, payload?.cardId, 'adjust counters on')
    if (!ownCheck.ok) return respond(acknowledge, ownCheck)
    const response = adjustCardNumberCounter(seats, payload)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })
}
