import { randomUUID } from 'node:crypto'
import { fetchArchidektDeck, formatArchidektDecklist, getArchidektDeckId } from '../../decks/archidekt-deck.mjs'
import { isValidCardImageUrl } from '../../decks/card-images.mjs'
import { getFetchableBasicLands, isValidCardTokens, sanitizeCardTokens } from '../../table/card-movement.mjs'
import { arePartnerCommanders } from '../../card-rules.mjs'
import { advanceTurnWithCombat, beginTurn } from '../../combat-rules.mjs'
import { toDeckCard, toExtraDeckCard, toSideboardEntry, withLocalCatalogData } from '../../decks/deck-cards.mjs'
import { applySideboardUpdate, setSeatSideboard } from '../../engine/sideboard.mjs'
import { shuffleCards } from '../../table/library-actions.mjs'
import { fetchMoxfieldDeck, formatMoxfieldDecklist, getMoxfieldDeckId } from '../../decks/moxfield-deck.mjs'
import { isDefaultSeatName, normalizePlayerName, upsertPlayerProfile } from '../../table/player-profiles.mjs'
import { validatePriorityPassTarget } from '../../table/priority-automation.mjs'
import { isValidKeywordValues } from '../../rules-characteristics.mjs'
import { saveSavedDeck } from '../../decks/saved-decks.mjs'
import { advanceTurn, disconnectSeat, releaseSeat, resumeSeat } from '../../table/seat-session.mjs'

const VALID_CARD_TYPE_TAGS = new Set([
  'Land', 'Creature', 'Planeswalker', 'Artifact', 'Enchantment', 'Instant', 'Sorcery', 'Battle',
])

export function respond(acknowledge, response) {
  if (typeof acknowledge === 'function') acknowledge(response)
}

export function hasValidCardTags(tags) {
  return tags === undefined || (Array.isArray(tags)
    && tags.length <= 32
    && tags.every((tag) => typeof tag === 'string' && tag.length <= 40
      && (VALID_CARD_TYPE_TAGS.has(tag) || tag === 'Basic Land' || /^[\p{L}\p{N}'’\-]+$/u.test(tag)))
    && new Set(tags).size === tags.length
    && (!tags.includes('Basic Land') || tags.includes('Land')))
}

export function hasValidCardKeywords(keywords) {
  return keywords === undefined || (Array.isArray(keywords)
    && keywords.length <= 64
    && keywords.every((keyword) => typeof keyword === 'string' && keyword.length > 0 && keyword.length <= 80))
}

export function hasValidCardManaValue(cmc) {
  return cmc == null || (typeof cmc === 'number' && Number.isFinite(cmc) && cmc >= 0)
}

export function hasValidCardStat(stat) {
  return stat == null || (typeof stat === 'string' && stat.length <= 24)
}

export function hasValidManaCost(manaCost) {
  return manaCost == null || (typeof manaCost === 'string' && manaCost.length <= 120)
}

export function isValidSideboard(entries) {
  return Array.isArray(entries)
    && entries.every((entry) => typeof entry?.name === 'string'
      && entry.name.trim().length > 0
      && typeof entry.type_line === 'string'
      && hasValidCardManaValue(entry.cmc)
      && hasValidManaCost(entry.mana_cost)
      && hasValidCardTags(entry.tags)
      && hasValidCardKeywords(entry.keywords)
      && isValidKeywordValues(entry.keywordValues)
      && isValidCardTokens(entry.tokens)
      && hasValidCardStat(entry.power)
      && hasValidCardStat(entry.toughness)
      && hasValidCardStat(entry.loyalty)
      && isValidCardImageUrl(entry.imageUrl)
      && (entry.backImageUrl === undefined || isValidCardImageUrl(entry.backImageUrl))
      && typeof entry.scryfall_uri === 'string'
      && entry.scryfall_uri.startsWith('https://scryfall.com/card/')
      && Number.isInteger(entry.quantity)
      && entry.quantity > 0
      && entry.quantity <= 250)
    && entries.reduce((count, entry) => count + entry.quantity, 0) <= 1000
}

export function isValidImportedCard(card) {
  return typeof card?.name === 'string'
    && card.name.trim().length > 0
    && typeof card.type_line === 'string'
    && hasValidCardManaValue(card.cmc)
    && hasValidManaCost(card.mana_cost)
    && hasValidCardTags(card.tags)
    && hasValidCardKeywords(card.keywords)
    && isValidKeywordValues(card.keywordValues)
    && isValidCardTokens(card.tokens)
    && hasValidCardStat(card.power)
    && hasValidCardStat(card.toughness)
    && hasValidCardStat(card.loyalty)
    && hasValidCardStat(card.defense)
    && (card.oracle_text == null
      || (typeof card.oracle_text === 'string' && card.oracle_text.length <= 10000))
    && isValidCardImageUrl(card.imageUrl)
    && (card.backImageUrl == null || isValidCardImageUrl(card.backImageUrl))
    && typeof card.scryfall_uri === 'string'
    && card.scryfall_uri.startsWith('https://scryfall.com/card/')
}

export function registerSessionAndDeckHandlers(socket, ctx) {
  const {
    seats,
    savedDecks,
    savedDecksPath,
    persistSavedDecks,
    playerProfiles,
    playersPath,
    persistPlayers,
    defaultAutoPassEnabled,
    cardCatalog,
    cardImageStore,
    zoneViewers,
    log,
  } = ctx

  socket.on('ask-judge', async (payload, acknowledge) => {
    const callerSeat = ctx.getSocketSeat(socket.id) ?? ctx.getOwnedSeat(socket.id) ?? null
    const scope = payload?.scope === 'public' ? 'public' : 'private'
    const result = await ctx.judgeService.ask({
      callerSeat,
      callerKey: callerSeat ? `seat:${callerSeat.id}` : `socket:${socket.id}`,
      question: payload?.question,
      scope,
      focusCardId: typeof payload?.focusCardId === 'string' ? payload.focusCardId : null,
      focusStackObjectId: typeof payload?.focusStackObjectId === 'string' ? payload.focusStackObjectId : null,
      resetThread: payload?.resetThread === true,
    })
    if (result.ok && result.scope === 'public' && result.entry) {
      ctx.emitToTable('judge-public-message', result.entry)
    }
    respond(acknowledge, result)
  })

  socket.on('clear-judge-chat', (payload, acknowledge) => {
    if (typeof payload === 'function') {
      acknowledge = payload
      payload = {}
    }
    const scope = payload?.scope === 'public' ? 'public' : 'private'
    const callerSeat = ctx.getSocketSeat(socket.id) ?? ctx.getOwnedSeat(socket.id) ?? null
    if (scope === 'public') {
      if (!callerSeat) {
        return respond(acknowledge, { ok: false, error: 'Take a seat before clearing the shared judge chat.' })
      }
      ctx.judgeService.clearHistory({ scope: 'public' })
      ctx.emitToTable('judge-public-cleared')
      return respond(acknowledge, { ok: true, scope: 'public' })
    }
    ctx.judgeService.clearHistory({ scope: 'private', seatId: callerSeat?.id ?? null })
    respond(acknowledge, { ok: true, scope: 'private' })
  })

  socket.on('zone-view', (payload) => {
    const viewerSeat = ctx.getOwnedSeat(socket.id)
    if (!viewerSeat) return

    const zone = payload?.zone
    if (payload?.active !== true) {
      zoneViewers.remove(socket.id, zone)
    } else {
      const targetSeatId = Number(payload?.targetSeatId)
      if (!seats.some((seat) => seat.id === targetSeatId)) return
      if (!zoneViewers.set(socket.id, viewerSeat.id, targetSeatId, zone)) return
    }
    ctx.emitToTable('zone-viewers', zoneViewers.list())
  })

  socket.on('claim-seat', (payload, acknowledge) => {
    const isObjectPayload = payload !== null && typeof payload === 'object'
    const seatId = Number(isObjectPayload ? payload.seatId : payload)
    const target = seats.find((seat) => seat.id === seatId)
    if (!target) return respond(acknowledge, { ok: false, error: 'That seat does not exist.' })

    if (ctx.getSocketSeat(socket.id)) {
      return respond(acknowledge, { ok: false, error: 'Leave your current seat before choosing another.' })
    }
    if (ctx.isGameOngoing()) {
      return respond(acknowledge, { ok: false, error: 'Cannot take a seat while a game is in progress.' })
    }
    if (target.resumeToken) return respond(acknowledge, { ok: false, error: 'That seat is already taken.' })

    const rawName = isObjectPayload ? payload.playerName : undefined
    const cleanName = normalizePlayerName(rawName)
    let profile = null
    if (cleanName && !isDefaultSeatName(cleanName, seatId)) {
      profile = upsertPlayerProfile(playersPath, playerProfiles, cleanName, { persist: persistPlayers })
    }

    target.ownerSocketId = socket.id
    target.resumeToken = randomUUID()
    target.playerName = profile ? profile.name : `Player ${seatId}`
    target.playerId = profile ? profile.id : null
    target.autoPassEnabled = isObjectPayload && typeof payload.autoPassEnabled === 'boolean'
      ? payload.autoPassEnabled
      : defaultAutoPassEnabled
    target.priorityPassTarget = null
    const turnState = ctx.getTurnState()
    if (turnState.activeSeatId === null) ctx.setTurnState(beginTurn(seats, turnState, target.id))
    ctx.broadcastTable()
    respond(acknowledge, {
      ok: true,
      resumeToken: target.resumeToken,
      playerName: target.playerName,
      playerId: target.playerId,
      autoPassEnabled: target.autoPassEnabled,
    })
  })

  socket.on('set-player-name', (payload, acknowledge) => {
    const seat = ctx.getSocketSeat(socket.id)
    if (!seat) return respond(acknowledge, { ok: false, error: 'Take a seat before setting a player name.' })
    const rawName = typeof payload === 'string' ? payload : payload?.playerName
    if (rawName !== undefined && rawName !== null && typeof rawName !== 'string') {
      return respond(acknowledge, { ok: false, error: 'Enter a valid player name.' })
    }
    const previousLabel = log.getGameLogPlayerName(seat)
    const cleanName = normalizePlayerName(rawName ?? '')
    if (cleanName && !isDefaultSeatName(cleanName, seat.id)) {
      const profile = upsertPlayerProfile(playersPath, playerProfiles, cleanName, { persist: persistPlayers })
      seat.playerName = profile.name
      seat.playerId = profile.id
    } else {
      seat.playerName = `Player ${seat.id}`
      seat.playerId = null
    }
    const nextLabel = log.getGameLogPlayerName(seat)
    if (previousLabel !== nextLabel) {
      log.appendGameLogEntry(`${previousLabel} is now playing as ${nextLabel}.`, 'card')
    }
    ctx.broadcastTable()
    respond(acknowledge, { ok: true, playerName: seat.playerName, playerId: seat.playerId })
  })

  socket.on('set-auto-pass', (payload, acknowledge) => {
    const seat = ctx.getOwnedSeat(socket.id)
    if (!seat) return respond(acknowledge, { ok: false, error: 'Take a seat before changing auto-pass.' })
    const enabled = typeof payload === 'boolean' ? payload : Boolean(payload?.enabled)
    seat.autoPassEnabled = enabled
    ctx.broadcastTable()
    respond(acknowledge, { ok: true, autoPassEnabled: seat.autoPassEnabled })
  })

  socket.on('set-priority-pass-target', (payload, acknowledge) => {
    const seat = ctx.getOwnedSeat(socket.id)
    if (!seat) return respond(acknowledge, { ok: false, error: 'Take a seat before skipping phases.' })
    const targetPhase = typeof payload === 'string'
      ? payload
      : payload && typeof payload === 'object'
        ? payload.targetPhase
        : null
    if (!targetPhase) {
      seat.priorityPassTarget = null
      ctx.broadcastTable()
      return respond(acknowledge, { ok: true, priorityPassTarget: null })
    }
    const validation = validatePriorityPassTarget(targetPhase, ctx.getTurnState())
    if (!validation.ok) return respond(acknowledge, validation)
    seat.priorityPassTarget = validation.target
    ctx.broadcastTable()
    respond(acknowledge, { ok: true, priorityPassTarget: { ...seat.priorityPassTarget } })
  })

  socket.on('resume-seat', (resumeToken, acknowledge) => {
    const response = resumeSeat(seats, socket.id, resumeToken)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('import-card-catalog', (payload, acknowledge) => {
    if (typeof payload === 'function') {
      acknowledge = payload
      payload = undefined
    }
    if (!ctx.getSocketSeat(socket.id)) {
      return respond(acknowledge, { ok: false, error: 'Take a seat before importing the card catalog.' })
    }
    const replaceExisting = payload?.replaceExisting === true
    if (cardCatalog.isImporting()) {
      return respond(acknowledge, { ok: false, error: 'The card catalog import is already running.' })
    }
    if (cardCatalog.getStatus().ready && !replaceExisting) {
      return respond(acknowledge, { ok: false, error: 'The card catalog has already been imported.' })
    }

    respond(acknowledge, { ok: true })
    let addedCardIds = []
    let updatedImageCardIds = []
    void cardCatalog.importAll(
      (cardCount) => ctx.io.emit('card-catalog-progress', { cardCount }),
      {
        replaceExisting,
        onComplete: (summary) => {
          addedCardIds = Array.isArray(summary?.addedCardIds) ? summary.addedCardIds : []
          updatedImageCardIds = Array.isArray(summary?.updatedImageCardIds) ? summary.updatedImageCardIds : []
        },
      },
    )
      .then((cardCount) => {
        const cachedUpdatedImageCardIds = replaceExisting && cardImageStore.enabled
          ? updatedImageCardIds.filter((id) => cardImageStore.hasImage('front', id) || cardImageStore.hasImage('back', id))
          : []
        const syncCardIds = [...addedCardIds, ...cachedUpdatedImageCardIds]
        const autoSyncNewImages = replaceExisting
          && syncCardIds.length > 0
          && cardImageStore.enabled
          && !cardImageStore.isSyncing()
        ctx.io.emit('card-catalog-complete', {
          cardCount,
          addedCardCount: addedCardIds.length,
          updatedImageCardCount: cachedUpdatedImageCardIds.length,
          autoSyncingImages: autoSyncNewImages,
        })
        if (autoSyncNewImages) {
          void cardImageStore.syncFromCatalog(cardCatalog, {
            cardIds: syncCardIds,
            forceCardIds: cachedUpdatedImageCardIds,
            reason: 'catalog-refresh',
            onProgress: (status) => ctx.io.emit('card-images-progress', status),
          })
            .then((status) => {
              if (status.downloaded > 0) ctx.broadcastTable()
              ctx.io.emit('card-images-complete', status)
            })
            .catch((error) => ctx.io.emit('card-images-failed', {
              error: error instanceof Error ? error.message : 'Unable to sync images for new or updated cards.',
            }))
        }
      })
      .catch((error) => ctx.io.emit('card-catalog-failed', {
        error: error instanceof Error ? error.message : 'Unable to import the card catalog.',
      }))
  })

  socket.on('sync-card-images', (payload, acknowledge) => {
    if (typeof payload === 'function') {
      acknowledge = payload
      payload = undefined
    }
    if (!ctx.getSocketSeat(socket.id)) {
      return respond(acknowledge, { ok: false, error: 'Take a seat before syncing card images.' })
    }
    if (!cardImageStore.enabled) {
      return respond(acknowledge, { ok: false, error: 'Local card image storage is not enabled on this server.' })
    }
    if (cardImageStore.isSyncing()) {
      return respond(acknowledge, { ok: false, error: 'A card image sync is already running.' })
    }
    if (!cardCatalog.getStatus().ready) {
      return respond(acknowledge, { ok: false, error: 'Import the local card catalog before downloading images.' })
    }
    const rawSetCodes = Array.isArray(payload?.setCodes)
      ? payload.setCodes
      : typeof payload?.setCodes === 'string'
        ? payload.setCodes.split(/[\s,]+/).filter(Boolean)
        : []
    const force = payload?.force === true

    respond(acknowledge, { ok: true })
    void cardImageStore.syncFromCatalog(cardCatalog, {
      setCodes: rawSetCodes,
      force,
      onProgress: (status) => ctx.io.emit('card-images-progress', status),
    })
      .then((status) => {
        if (status.downloaded > 0) ctx.broadcastTable()
        ctx.io.emit('card-images-complete', status)
      })
      .catch((error) => ctx.io.emit('card-images-failed', {
        error: error instanceof Error ? error.message : 'Unable to sync card images.',
      }))
  })

  socket.on('cancel-card-images-sync', (acknowledge) => {
    if (!ctx.getSocketSeat(socket.id)) {
      return respond(acknowledge, { ok: false, error: 'Take a seat before cancelling a card image sync.' })
    }
    const cancelled = cardImageStore.cancelSync()
    respond(acknowledge, { ok: cancelled, ...(cancelled ? {} : { error: 'No card image sync is running.' }) })
  })

  socket.on('leave-seat', (acknowledge) => {
    const seat = ctx.getSocketSeat(socket.id)
    if (!seat) return respond(acknowledge, { ok: false, error: 'You do not currently have a seat.' })

    zoneViewers.remove(socket.id)
    ctx.emitToTable('zone-viewers', zoneViewers.list())
    const turnState = ctx.getTurnState()
    const wasCurrentPlayer = turnState.activeSeatId === seat.id
    releaseSeat(seat, seats)
    ctx.clearPlayerControlForSeat(seat.id)
    if (wasCurrentPlayer) {
      ctx.setTurnState(turnState.rulesEnabled
        ? advanceTurnWithCombat(seats, turnState, seat.id)
        : advanceTurn(seats, turnState, seat.id))
    }
    ctx.broadcastTable()
    respond(acknowledge, { ok: true })
  })

  socket.on('fetch-moxfield-deck', async (payload, acknowledge) => {
    if (!ctx.getSocketSeat(socket.id)) return respond(acknowledge, { ok: false, error: 'Take a seat before importing a deck.' })

    try {
      const deckId = getMoxfieldDeckId(payload?.url)
      const response = await fetchMoxfieldDeck(deckId)
      if (response.status === 403) {
        throw new Error('Moxfield rejected this server request (403). Check the configured Moxfield User-Agent and API access.')
      }
      if (!response.ok) throw new Error('Moxfield could not provide that deck. Check that it is public and try again.')

      const deck = await response.json()
      respond(acknowledge, {
        ok: true,
        decklist: formatMoxfieldDecklist(deck),
        deckName: typeof deck?.name === 'string' ? deck.name.trim() : undefined,
      })
    } catch (error) {
      respond(acknowledge, {
        ok: false,
        error: error instanceof Error ? error.message : 'Unable to load this Moxfield deck.',
      })
    }
  })

  socket.on('fetch-archidekt-deck', async (payload, acknowledge) => {
    if (!ctx.getSocketSeat(socket.id)) return respond(acknowledge, { ok: false, error: 'Take a seat before importing a deck.' })

    try {
      const deckId = getArchidektDeckId(payload?.url)
      const response = await fetchArchidektDeck(deckId)
      if (response.status === 404) throw new Error('Archidekt could not find that public deck.')
      if (!response.ok) throw new Error('Archidekt could not provide that deck. Check that it is public and try again.')

      const deck = await response.json()
      respond(acknowledge, {
        ok: true,
        decklist: formatArchidektDecklist(deck),
        deckName: typeof deck?.name === 'string' ? deck.name.trim() : undefined,
      })
    } catch (error) {
      respond(acknowledge, {
        ok: false,
        error: error instanceof Error ? error.message : 'Unable to load this Archidekt deck.',
      })
    }
  })

  socket.on('import-deck', (payload, acknowledge) => {
    const seat = ctx.getSocketSeat(socket.id)
    if (!seat) return respond(acknowledge, { ok: false, error: 'Take a seat before importing a deck.' })
    if (ctx.isGameOngoing()) return respond(acknowledge, { ok: false, error: 'Cannot import a deck while a game is in progress.' })
    if (seat.pendingDiscover || seat.pendingCascade || seat.pendingMadness || seat.pendingLandcycling) {
      return respond(acknowledge, { ok: false, error: 'Resolve your current choice first.' })
    }

    const attachLocalFaces = (card) => withLocalCatalogData(card, cardCatalog.findPlayableCardByName(card.name))
    const mainDeck = Array.isArray(payload?.mainDeck) ? payload.mainDeck.map(attachLocalFaces) : payload?.mainDeck
    const sideboard = Array.isArray(payload?.sideboard) ? payload.sideboard.map(attachLocalFaces) : payload?.sideboard
    const commanderCards = Array.isArray(payload?.commanderCards)
      ? payload.commanderCards.map(attachLocalFaces)
      : payload?.commanderCards ?? []
    const deckName = typeof payload?.deckName === 'string' ? payload.deckName.trim() : ''
    const savedDeckId = payload?.savedDeckId
    if (!Array.isArray(mainDeck)
      || mainDeck.length === 0
      || mainDeck.length > 1000
      || !mainDeck.every(isValidImportedCard)
      || !Array.isArray(commanderCards)
      || commanderCards.length > 2
      || !commanderCards.every(isValidImportedCard)
      || !deckName
      || deckName.length > 100
      || (savedDeckId !== undefined && !savedDecks.some((deck) => deck.id === savedDeckId))
      || (payload.attraction !== undefined && typeof payload.attraction !== 'boolean')
      || (payload.contraption !== undefined && typeof payload.contraption !== 'boolean')
      || !isValidSideboard(sideboard)) {
      return respond(acknowledge, { ok: false, error: 'The decklist data is invalid.' })
    }
    if (commanderCards.length === 2 && !arePartnerCommanders(commanderCards[0], commanderCards[1])) {
      return respond(acknowledge, {
        ok: false,
        error: 'Two commanders need a supported Partner, Friends forever, Doctor’s companion, or Choose a Background pairing.',
      })
    }

    const importedCards = [...mainDeck, ...sideboard, ...commanderCards]
    const needsAttraction = payload.attraction === true || importedCards.some((card) => /\battraction\b/i.test(card.type_line))
    const needsContraption = payload.contraption === true || importedCards.some((card) => /\bcontraption\b/i.test(card.type_line))
    if ((needsAttraction || needsContraption) && !cardCatalog.getStatus().ready) {
      return respond(acknowledge, { ok: false, error: 'Import the local card catalog before loading Attraction or Contraption cards.' })
    }
    const deckId = savedDeckId ?? randomUUID()
    if (seat.isAi !== true) {
      try {
        saveSavedDeck(savedDecksPath, savedDecks, {
          id: deckId,
          name: deckName,
          mainDeck,
          sideboard,
          commanderCards,
          attraction: needsAttraction,
          contraption: needsContraption,
          updatedAt: new Date().toISOString(),
        }, { persist: persistSavedDecks })
      } catch {
        return respond(acknowledge, { ok: false, error: 'The deck could not be saved to the local deck database.' })
      }
    }
    const attractionPile = needsAttraction
      ? cardCatalog.findCardsByType('Attraction').map((card) => toExtraDeckCard(card, randomUUID()))
      : []
    const contraptionPile = needsContraption
      ? cardCatalog.findCardsByType('Contraption').map((card) => toExtraDeckCard(card, randomUUID()))
      : []
    shuffleCards(attractionPile)
    shuffleCards(contraptionPile)

    ctx.clearCommanderDamageFromSeat(seat.id)
    seat.commanderDamage = {}
    seat.mainDeck = mainDeck.map((card) => toDeckCard(card, randomUUID()))
    seat.startingDeckSize = mainDeck.length + commanderCards.length
    seat.fetchableBasicLands = getFetchableBasicLands(mainDeck)
    shuffleCards(seat.mainDeck)
    setSeatSideboard(seat, sideboard.map(toSideboardEntry))
    seat.handCount = 0
    seat.handCards = []
    seat.phasedOutPermanentGroups = []
    seat.graveyardCount = 0
    seat.graveyardCards = []
    seat.exileCount = 0
    seat.exileCards = []
    seat.pendingInspection = null
    seat.pendingInspectionCount = 0
    seat.pendingDiscover = null
    seat.pendingCascade = null
    seat.attractionPile = attractionPile
    seat.contraptionPile = contraptionPile
    seat.commanderCard = commanderCards[0]
      ? { ...commanderCards[0], id: randomUUID(), isCommander: true }
      : null
    seat.partnerCommanderCard = commanderCards[1]
      ? { ...commanderCards[1], id: randomUUID(), isCommander: true }
      : null
    seat.commanderIds = [seat.commanderCard?.id, seat.partnerCommanderCard?.id].filter(Boolean)
    seat.companionCard = null
    seat.commanderCount = 0
    seat.partnerCount = 0
    seat.manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
    seat.energyCounters = 0
    ctx.broadcastTable()
    respond(acknowledge, { ok: true, savedDeckId: deckId })
  })

  socket.on('update-sideboard', (payload, acknowledge) => {
    const seat = ctx.getOwnedSeat(socket.id)
    if (!seat) return respond(acknowledge, { ok: false, error: 'Only the seated player can edit their sideboard.' })
    const result = applySideboardUpdate(
      seat,
      ctx.getTurnState(),
      payload,
      (name) => cardCatalog.findPlayableCardByName(name),
    )
    if (!result.ok) return respond(acknowledge, result)
    if (result.companionName) {
      log.appendGameLogEntry(`${log.getGameLogPlayerName(seat)} revealed ${result.companionName} as their Companion from outside the game.`, 'card')
    }
    ctx.broadcastTable()
    respond(acknowledge, result)
  })

  socket.on('add-ai-seat', async (payload, acknowledge) => {
    if (!ctx.getSocketSeat(socket.id)) {
      return respond(acknowledge, { ok: false, error: 'Take a seat before adding an AI opponent.' })
    }
    if (ctx.isGameOngoing()) {
      return respond(acknowledge, { ok: false, error: 'Cannot add an AI opponent while a game is in progress.' })
    }
    const response = await ctx.aiSeatManager.addAiSeat({
      seatId: payload?.seatId,
      deckSource: payload?.deckSource ?? 'random',
      deckId: payload?.deckId ?? null,
      aiName: payload?.aiName ?? null,
      policy: payload?.policy === 'v0' ? 'v0' : 'v1',
      stepDelayMs: payload?.stepDelayMs,
    })
    if (response.ok) {
      log.appendGameLogEntry(`${response.playerName} joined Seat ${response.seatId} with ${response.deckName}.`, 'card')
      ctx.broadcastTable()
    }
    respond(acknowledge, response)
  })

  socket.on('remove-ai-seat', async (payload, acknowledge) => {
    if (!ctx.getSocketSeat(socket.id)) {
      return respond(acknowledge, { ok: false, error: 'Take a seat before removing an AI opponent.' })
    }
    if (ctx.isGameOngoing()) {
      return respond(acknowledge, { ok: false, error: 'Cannot remove an AI opponent while a game is in progress.' })
    }
    const response = await ctx.aiSeatManager.removeAiSeat(payload?.seatId)
    if (response.ok) {
      log.appendGameLogEntry(`AI opponent left Seat ${response.seatId}.`, 'card')
      ctx.broadcastTable()
    }
    respond(acknowledge, response)
  })

  socket.on('reset-board', (acknowledge) => {
    const anyActiveHumanSeat = seats.some((seat) =>
      (seat.ownerSocketId !== null || Boolean(seat.resumeToken)) && seat.isAi !== true)
    if (anyActiveHumanSeat && !ctx.getSocketSeat(socket.id)) {
      return respond(acknowledge, { ok: false, error: 'Only a seated player can reset the board.' })
    }
    ctx.resetTableState({
      preserveClaims: false,
      removeAiSeats: true,
      clearZoneViewers: true,
    })
    ctx.broadcastTable()
    ctx.emitToTable('board-reset')
    respond(acknowledge, { ok: true })
  })

  socket.on('disconnect', () => {
    if (ctx.isShuttingDown?.()) return
    zoneViewers.remove(socket.id)
    ctx.emitToTable('zone-viewers', zoneViewers.list())
    const seat = ctx.getSocketSeat(socket.id)
    if (seat) {
      const disconnected = disconnectSeat(seat, socket.id)
      if (disconnected) ctx.broadcastTable()
    }
  })
}
