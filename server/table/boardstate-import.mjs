import { randomUUID } from 'node:crypto'
import { refreshBattlefieldRuleEffects } from '../card-rules.mjs'
import { hydrateGameDamageHistory } from '../engine/damage-history.mjs'
import { hydratePlayerGameStats } from '../engine/player-stats.mjs'
import { SUPPLEMENTAL_BY_CATALOG_ID } from './boardstate-redaction.mjs'

function rehydrateHiddenCard(ctx, card) {
  if (!card || typeof card !== 'object') return card
  const needsHydration = card.hidden === true || (!card.name && typeof card.catalogId === 'string')
  if (!needsHydration) return card
  const catalogId = typeof card.catalogId === 'string' ? card.catalogId : null
  const catalogCard = catalogId && typeof ctx.cardCatalog?.findCardById === 'function'
    ? ctx.cardCatalog.findCardById(catalogId)
    : null
  const supplemental = catalogId ? SUPPLEMENTAL_BY_CATALOG_ID.get(catalogId) : null
  const source = catalogCard ?? supplemental
  const { hidden: _stripHidden, ...runtimeFields } = card
  if (!source) return runtimeFields
  return {
    name: source.name,
    type_line: source.type_line ?? '',
    mana_cost: source.mana_cost ?? '',
    cmc: source.cmc ?? 0,
    oracle_text: source.oracle_text ?? '',
    keywords: Array.isArray(source.keywords) ? [...source.keywords] : [],
    ...(source.keywordValues ? { keywordValues: structuredClone(source.keywordValues) } : {}),
    ...(source.keywordCosts ? { keywordCosts: structuredClone(source.keywordCosts) } : {}),
    colors: Array.isArray(source.colors) ? [...source.colors] : [],
    ...(Array.isArray(source.color_identity) ? { color_identity: [...source.color_identity] } : {}),
    ...(source.power !== undefined ? { power: source.power } : {}),
    ...(source.toughness !== undefined ? { toughness: source.toughness } : {}),
    ...(source.loyalty !== undefined ? { loyalty: source.loyalty } : {}),
    ...(source.defense !== undefined ? { defense: source.defense } : {}),
    ...(Array.isArray(source.produced_mana) ? { produced_mana: [...source.produced_mana] } : {}),
    ...(Array.isArray(source.card_faces) ? { card_faces: structuredClone(source.card_faces) } : {}),
    ...(Array.isArray(source.all_parts) ? { all_parts: structuredClone(source.all_parts) } : {}),
    ...(Array.isArray(source.tokens) ? { tokens: structuredClone(source.tokens) } : {}),
    scryfall_uri: source.scryfall_uri ?? '',
    imageUrl: source.imageUrl ?? source.image_url ?? '',
    ...(source.backImageUrl ?? source.back_image_url ? { backImageUrl: source.backImageUrl ?? source.back_image_url } : {}),
    ...runtimeFields,
    catalogId: catalogId ?? source.id ?? null,
  }
}

function hydrateSeatCards(ctx, seat) {
  if (typeof ctx.hydrateLandRules !== 'function') return
  const cardGroups = [
    seat.mainDeck,
    seat.sideboard,
    seat.sideboardCards,
    seat.handCards,
    seat.graveyardCards,
    seat.exileCards,
    seat.battlefieldCards,
    seat.attractionPile,
    seat.junkyardCards,
    seat.contraptionPile,
    seat.scrapyardCards,
    [seat.commanderCard, seat.partnerCommanderCard, seat.companionCard],
    ...(seat.phasedOutPermanentGroups ?? []).map((group) => (group?.cards ?? []).map((entry) => entry?.card ?? entry)),
  ]
  for (const group of cardGroups) {
    if (!Array.isArray(group)) continue
    for (const card of group) {
      if (card && typeof card === 'object') ctx.hydrateLandRules(card)
    }
  }
}

function rehydrateSeatHiddenCards(ctx, seat) {
  if (!seat || typeof seat !== 'object') return seat
  const arrayZones = [
    'mainDeck', 'handCards', 'sideboardCards', 'battlefieldCards', 'graveyardCards',
    'exileCards', 'attractionPile', 'junkyardCards', 'contraptionPile', 'scrapyardCards', 'planarDeck',
  ]
  for (const zone of arrayZones) {
    if (Array.isArray(seat[zone])) {
      seat[zone] = seat[zone].map((card) => rehydrateHiddenCard(ctx, card))
    }
  }
  for (const single of ['commanderCard', 'partnerCommanderCard', 'companionCard']) {
    if (seat[single] && typeof seat[single] === 'object') {
      seat[single] = rehydrateHiddenCard(ctx, seat[single])
    }
  }
  if (Array.isArray(seat.phasedOutPermanentGroups)) {
    for (const group of seat.phasedOutPermanentGroups) {
      if (!Array.isArray(group?.cards)) continue
      group.cards = group.cards.map((entry) => {
        if (entry && typeof entry === 'object' && entry.card) {
          return { ...entry, card: rehydrateHiddenCard(ctx, entry.card) }
        }
        return rehydrateHiddenCard(ctx, entry)
      })
    }
  }
  return seat
}

function rehydrateTurnStateHiddenCards(ctx, turnState) {
  if (!turnState || typeof turnState !== 'object') return turnState
  if (Array.isArray(turnState.planarDeck)) {
    turnState.planarDeck = turnState.planarDeck.map((card) => rehydrateHiddenCard(ctx, card))
  }
  if (Array.isArray(turnState.subgameStack)) {
    for (const frame of turnState.subgameStack) {
      if (!frame || typeof frame !== 'object') continue
      if (Array.isArray(frame.parentSeats)) {
        for (const parentSeat of frame.parentSeats) {
          rehydrateSeatHiddenCards(ctx, parentSeat)
          hydrateSeatCards(ctx, parentSeat)
        }
      }
      if (frame.parentTurnState) {
        rehydrateTurnStateHiddenCards(ctx, frame.parentTurnState)
      }
      if (frame.subgameEnteredCardsByOwnerId && typeof frame.subgameEnteredCardsByOwnerId === 'object') {
        for (const [seatId, cards] of Object.entries(frame.subgameEnteredCardsByOwnerId)) {
          if (Array.isArray(cards)) {
            frame.subgameEnteredCardsByOwnerId[seatId] = cards.map((card) => rehydrateHiddenCard(ctx, card))
          }
        }
      }
    }
  }
  return turnState
}

export function importBoardstateIntoContext(ctx, rawSnapshot, options = {}) {
  const snapshot = rawSnapshot && typeof rawSnapshot === 'object' && rawSnapshot.snapshot && typeof rawSnapshot.snapshot === 'object'
    ? rawSnapshot.snapshot
    : rawSnapshot
  if (!snapshot || typeof snapshot !== 'object' || !Array.isArray(snapshot.seats)) {
    throw new Error('Boardstate snapshot must be an object containing a seats array.')
  }

  const preserveClaims = options.preserveClaims === true
  ctx.resetTableState({
    preserveClaims,
    removeAiSeats: true,
    clearZoneViewers: false,
  })

  for (const seat of ctx.seats) {
    const incoming = snapshot.seats.find((item) => item && typeof item === 'object' && item.id === seat.id)
    if (!incoming) continue

    const preservedOwnerSocketId = preserveClaims ? seat.ownerSocketId : null
    const preservedResumeToken = preserveClaims ? seat.resumeToken : null

    // Never trust session secrets from an imported JSON payload.
    const {
      ownerSocketId: _ignoredSocketId,
      resumeToken: _ignoredResumeToken,
      occupied,
      connected: _ignoredConnected,
      ...rest
    } = structuredClone(incoming)

    Object.assign(seat, rest, { id: seat.id })

    if (preserveClaims && (preservedOwnerSocketId || preservedResumeToken)) {
      seat.ownerSocketId = preservedOwnerSocketId
      seat.resumeToken = preservedResumeToken
    } else {
      seat.ownerSocketId = null
      seat.resumeToken = occupied === true ? randomUUID() : null
    }

    rehydrateSeatHiddenCards(ctx, seat)

    if (Array.isArray(seat.mainDeck)) seat.deckCount = seat.mainDeck.length
    if (Array.isArray(seat.battlefieldCards)) seat.battlefieldCount = seat.battlefieldCards.length
    if (Array.isArray(seat.handCards)) seat.handCount = seat.handCards.length
    if (Array.isArray(seat.graveyardCards)) seat.graveyardCount = seat.graveyardCards.length
    if (Array.isArray(seat.exileCards)) seat.exileCount = seat.exileCards.length

    hydrateSeatCards(ctx, seat)
  }

  if (snapshot.turnState && typeof snapshot.turnState === 'object') {
    const clonedTurnState = structuredClone(snapshot.turnState)
    const savedPlayerStats = clonedTurnState.persistedPlayerGameStats
    const savedDamageHistory = clonedTurnState.persistedGameDamageHistory
    delete clonedTurnState.persistedPlayerGameStats
    delete clonedTurnState.persistedGameDamageHistory

    const nextTurnState = rehydrateTurnStateHiddenCards(ctx, {
      ...ctx.getTurnState(),
      ...clonedTurnState,
    })
    hydratePlayerGameStats(nextTurnState, savedPlayerStats, ctx.seats)
    hydrateGameDamageHistory(nextTurnState, savedDamageHistory, ctx.seats)
    ctx.setTurnState(nextTurnState)
  }

  const currentTurnState = ctx.getTurnState()
  ctx.markGameStatsRecorded?.(Boolean(currentTurnState?.gameOver === true))
  if (currentTurnState?.rulesEnabled) {
    refreshBattlefieldRuleEffects(ctx.seats, currentTurnState)
  }
  ctx.syncKnownBattlefieldCardIds()

  if (Array.isArray(snapshot.gameLog)) {
    for (const entry of snapshot.gameLog) {
      if (typeof entry?.message === 'string') {
        ctx.log.appendGameLogEntry(
          entry.message,
          entry.kind === 'life' ? 'life' : 'card',
          typeof entry.turnNumber === 'number' ? entry.turnNumber : currentTurnState.turnNumber,
        )
      }
    }
  }

  ctx.broadcastTable()

  return {
    ok: true,
    turnNumber: currentTurnState?.turnNumber ?? 0,
    seatCount: ctx.seats.length,
    importedFormat: typeof snapshot.format === 'string' ? snapshot.format : null,
    schemaVersion: Number.isSafeInteger(snapshot.schemaVersion) ? snapshot.schemaVersion : null,
  }
}
