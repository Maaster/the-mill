import { randomUUID } from 'node:crypto'
import { refreshBattlefieldRuleEffects } from '../card-rules.mjs'
import { importBoardstateIntoContext } from '../table/boardstate-export.mjs'
import { readJsonRequest, respondJson } from './http-routes.mjs'

const PLACEHOLDER_CARD_IMAGE = 'https://cards.scryfall.io/normal/front/0/0/00000000-0000-0000-0000-000000000000.jpg'

export function buildSeedCard(ctx, entry, seatId, zone, index = 0) {
  const spec = typeof entry === 'string' ? { name: entry } : { ...(entry ?? {}) }
  const catalogCard = typeof spec.catalogId === 'string' && typeof ctx.cardCatalog?.findCardById === 'function'
    ? ctx.cardCatalog.findCardById(spec.catalogId)
    : (typeof spec.name === 'string' ? ctx.cardCatalog.findPlayableCardByName(spec.name) : null)
  const base = catalogCard
    ? {
      catalogId: catalogCard.catalogId ?? catalogCard.id ?? spec.catalogId ?? null,
      name: catalogCard.name,
      type_line: catalogCard.type_line ?? '',
      mana_cost: catalogCard.mana_cost ?? '',
      cmc: catalogCard.cmc ?? 0,
      oracle_text: catalogCard.oracle_text ?? '',
      keywords: [...(catalogCard.keywords ?? [])],
      ...(catalogCard.keywordValues ? { keywordValues: { ...catalogCard.keywordValues } } : {}),
      ...(catalogCard.keywordCosts ? { keywordCosts: structuredClone(catalogCard.keywordCosts) } : {}),
      ...(catalogCard.all_parts ? { all_parts: structuredClone(catalogCard.all_parts) } : {}),
      ...(catalogCard.tokens ? { tokens: structuredClone(catalogCard.tokens) } : {}),
      colors: [...(catalogCard.colors ?? [])],
      color_identity: [...(catalogCard.color_identity ?? [])],
      power: catalogCard.power,
      toughness: catalogCard.toughness,
      loyalty: catalogCard.loyalty,
      defense: catalogCard.defense,
      ...(typeof catalogCard.rarity === 'string' ? { rarity: catalogCard.rarity } : {}),
      layout: catalogCard.layout,
      card_faces: catalogCard.card_faces,
      produced_mana: catalogCard.produced_mana ?? [],
      scryfall_uri: catalogCard.scryfall_uri ?? '',
      imageUrl: catalogCard.imageUrl ?? PLACEHOLDER_CARD_IMAGE,
      backImageUrl: catalogCard.backImageUrl,
    }
    : {
      name: spec.name ?? 'Test Card',
      type_line: spec.type_line ?? '',
      mana_cost: spec.mana_cost ?? '',
      cmc: spec.cmc ?? 0,
      oracle_text: spec.oracle_text ?? '',
      keywords: [],
      scryfall_uri: '',
      imageUrl: spec.imageUrl ?? PLACEHOLDER_CARD_IMAGE,
    }
  const card = {
    ...base,
    ...spec,
    id: typeof spec.id === 'string' && spec.id.length > 0 ? spec.id : randomUUID(),
    ownerSeatId: spec.ownerSeatId ?? seatId,
  }
  if (zone === 'commander') {
    card.isCommander = true
  }
  if (zone === 'battlefield') {
    if (typeof card.x !== 'number') card.x = 22 + (index % 5) * 14
    if (typeof card.y !== 'number') card.y = 34 + Math.floor(index / 5) * 32
    if (typeof card.rotation !== 'number') card.rotation = 0
  }
  ctx.hydrateLandRules(card)
  return card
}

export function createTestRouteHandler(tableManagerOrCtx) {
  const resolveCtx = (requestUrl, payload = null) => {
    if (typeof tableManagerOrCtx?.getTable === 'function') {
      const tableId = requestUrl?.searchParams?.get('tableId')
        ?? (typeof payload?.tableId === 'string' && payload.tableId.trim() ? payload.tableId.trim() : 'default')
      return tableManagerOrCtx.getTable(tableId) ?? (tableId === 'default' ? tableManagerOrCtx.getDefaultTable() : null)
    }
    return tableManagerOrCtx
  }

  return async function handleTestRoute(request, response, requestPath, requestUrl) {
    if (requestPath === '/api/test/state' && request.method === 'GET') {
      const ctx = resolveCtx(requestUrl)
      if (!ctx) {
        respondJson(response, 404, { ok: false, error: 'Table not found.' })
        return true
      }
      respondJson(response, 200, {
        ok: true,
        seats: ctx.seats,
        turnState: ctx.getTurnState(),
      })
      return true
    }

    if (requestPath === '/api/test/import-boardstate' && request.method === 'POST') {
      let payload
      try {
        payload = await readJsonRequest(request, { maxBytes: 10_000_000 })
      } catch (error) {
        respondJson(response, 400, {
          ok: false,
          error: error instanceof Error ? error.message : 'Invalid boardstate snapshot.',
        })
        return true
      }
      const ctx = resolveCtx(requestUrl, payload)
      if (!ctx) {
        respondJson(response, 404, { ok: false, error: 'Table not found.' })
        return true
      }
      const queryPreserveClaims = requestUrl?.searchParams?.get('preserveClaims') === '1'
        || requestUrl?.searchParams?.get('preserveClaims') === 'true'
      const preserveClaims = payload?.preserveClaims === true || queryPreserveClaims
      try {
        const result = importBoardstateIntoContext(ctx, payload, { preserveClaims })
        respondJson(response, 200, result)
      } catch (error) {
        respondJson(response, 400, {
          ok: false,
          error: error instanceof Error ? error.message : 'Failed to import boardstate snapshot.',
        })
      }
      return true
    }

    if (requestPath === '/api/test/reset' && request.method === 'POST') {
      let payload = {}
      try {
        payload = await readJsonRequest(request)
      } catch {
        payload = {}
      }
      const ctx = resolveCtx(requestUrl, payload)
      if (!ctx) {
        respondJson(response, 404, { ok: false, error: 'Table not found.' })
        return true
      }
      const preserveClaims = payload?.preserveClaims === true
      ctx.resetTableState({
        preserveClaims,
        removeAiSeats: !preserveClaims,
        clearZoneViewers: true,
      })
      ctx.broadcastTable()
      if (!preserveClaims) ctx.emitToTable('board-reset')
      respondJson(response, 200, { ok: true })
      return true
    }

    if (requestPath === '/api/test/seed-state' && request.method === 'POST') {
      let payload
      try {
        payload = await readJsonRequest(request)
      } catch (error) {
        respondJson(response, 400, {
          ok: false,
          error: error instanceof Error ? error.message : 'Invalid seed payload.',
        })
        return true
      }
      const ctx = resolveCtx(requestUrl, payload)
      if (!ctx) {
        respondJson(response, 404, { ok: false, error: 'Table not found.' })
        return true
      }
      const preserveClaims = payload?.preserveClaims !== false

      if (payload?.reset !== false) {
        ctx.resetTableState({
          preserveClaims,
          removeAiSeats: false,
          clearZoneViewers: false,
          initialTurnState: {
            turnNumber: 1,
            activeSeatId: 1,
            mulliganWindowOpen: false,
            rulesEnabled: true,
            step: 'precombatMain',
            attackers: [],
            blockers: [],
            damageResolved: false,
            prioritySeatId: 1,
            passedPrioritySeatIds: [],
            gameOver: false,
            winnerSeatId: null,
            stack: [],
          },
        })
      }

      if (Array.isArray(payload?.seats)) {
        for (const patch of payload.seats) {
          const seat = ctx.seats.find((item) => item.id === patch?.id)
          if (!seat) continue
          if (patch.occupied === true && !seat.resumeToken) {
            seat.resumeToken = randomUUID()
          } else if (patch.occupied === false) {
            seat.ownerSocketId = null
            seat.resumeToken = null
          }
          if (typeof patch.playerName === 'string' || patch.playerName === null) {
            seat.playerName = patch.playerName
          }
          if (typeof patch.playerId === 'string' || patch.playerId === null) {
            seat.playerId = patch.playerId
          }
          if (typeof patch.autoPassEnabled === 'boolean') {
            seat.autoPassEnabled = patch.autoPassEnabled
          }
          if (patch.priorityPassTarget === null) {
            seat.priorityPassTarget = null
          }
          if (typeof patch.lifeTotal === 'number') seat.lifeTotal = patch.lifeTotal
          if (typeof patch.poisonCounters === 'number') seat.poisonCounters = patch.poisonCounters
          if (typeof patch.energyCounters === 'number') seat.energyCounters = patch.energyCounters
          if (typeof patch.ticketCounters === 'number') seat.ticketCounters = patch.ticketCounters
          if (Array.isArray(patch.stickerSheets)) seat.stickerSheets = [...patch.stickerSheets]
          if (typeof patch.crankSprocket === 'number') seat.crankSprocket = patch.crankSprocket
          if (patch.lastAttractionRoll && typeof patch.lastAttractionRoll === 'object') {
            seat.lastAttractionRoll = structuredClone(patch.lastAttractionRoll)
          }
          if (typeof patch.speed === 'number') seat.speed = patch.speed
          if (typeof patch.isEliminated === 'boolean') seat.isEliminated = patch.isEliminated
          if (typeof patch.hasCityBlessing === 'boolean') seat.hasCityBlessing = patch.hasCityBlessing
          if (typeof patch.openingHandLockedIn === 'boolean') seat.openingHandLockedIn = patch.openingHandLockedIn
          if (typeof patch.commanderCount === 'number') seat.commanderCount = patch.commanderCount
          if (patch.commanderCastCounts && typeof patch.commanderCastCounts === 'object') {
            seat.commanderCastCounts = { ...(seat.commanderCastCounts ?? {}), ...patch.commanderCastCounts }
          }
          if (typeof patch.partnerCount === 'number') seat.partnerCount = patch.partnerCount
          if (patch.manaCounters && typeof patch.manaCounters === 'object') {
            seat.manaCounters = { ...seat.manaCounters, ...patch.manaCounters }
          }
          if (patch.commanderDamage && typeof patch.commanderDamage === 'object') {
            seat.commanderDamage = { ...seat.commanderDamage, ...patch.commanderDamage }
          }
          if (Array.isArray(patch.mainDeck)) {
            seat.mainDeck = patch.mainDeck.map((c, i) => buildSeedCard(ctx, c, seat.id, 'library', i))
            seat.deckCount = seat.mainDeck.length
          }
          if (Array.isArray(patch.handCards)) {
            seat.handCards = patch.handCards.map((c, i) => buildSeedCard(ctx, c, seat.id, 'hand', i))
            seat.handCount = seat.handCards.length
          } else if (typeof patch.handCount === 'number') {
            seat.handCount = patch.handCount
          }
          if (Array.isArray(patch.battlefieldCards)) {
            seat.battlefieldCards = patch.battlefieldCards.map((c, i) => buildSeedCard(ctx, c, seat.id, 'battlefield', i))
            seat.battlefieldCount = seat.battlefieldCards.length
          }
          if (Array.isArray(patch.graveyardCards)) {
            seat.graveyardCards = patch.graveyardCards.map((c, i) => buildSeedCard(ctx, c, seat.id, 'graveyard', i))
            seat.graveyardCount = seat.graveyardCards.length
          } else if (typeof patch.graveyardCount === 'number') {
            seat.graveyardCount = patch.graveyardCount
          }
          if (Array.isArray(patch.exileCards)) {
            seat.exileCards = patch.exileCards.map((c, i) => buildSeedCard(ctx, c, seat.id, 'exile', i))
            seat.exileCount = seat.exileCards.length
          } else if (typeof patch.exileCount === 'number') {
            seat.exileCount = patch.exileCount
          }
          if (Array.isArray(patch.sideboardCards)) {
            seat.sideboardCards = patch.sideboardCards.map((c, i) => buildSeedCard(ctx, c, seat.id, 'sideboard', i))
            seat.sideboard = seat.sideboardCards.map((c) => ({
              quantity: 1,
              name: c.name,
              type_line: c.type_line ?? '',
              imageUrl: c.imageUrl,
            }))
          }
          if (Array.isArray(patch.attractionPile)) {
            seat.attractionPile = patch.attractionPile.map((c, i) => buildSeedCard(ctx, c, seat.id, 'attractionPile', i))
          }
          if (Array.isArray(patch.junkyardCards)) {
            seat.junkyardCards = patch.junkyardCards.map((c, i) => buildSeedCard(ctx, c, seat.id, 'junkyard', i))
          }
          if (Array.isArray(patch.contraptionPile)) {
            seat.contraptionPile = patch.contraptionPile.map((c, i) => buildSeedCard(ctx, c, seat.id, 'contraptionPile', i))
          }
          if (Array.isArray(patch.scrapyardCards)) {
            seat.scrapyardCards = patch.scrapyardCards.map((c, i) => buildSeedCard(ctx, c, seat.id, 'scrapyard', i))
          }
          if (patch.commanderCard !== undefined) {
            seat.commanderCard = patch.commanderCard
              ? buildSeedCard(ctx, patch.commanderCard, seat.id, 'commander', 0)
              : null
          }
          if (patch.partnerCommanderCard !== undefined) {
            seat.partnerCommanderCard = patch.partnerCommanderCard
              ? buildSeedCard(ctx, patch.partnerCommanderCard, seat.id, 'commander', 1)
              : null
          }
          if (patch.companionCard !== undefined) {
            seat.companionCard = patch.companionCard
              ? buildSeedCard(ctx, patch.companionCard, seat.id, 'companion', 0)
              : null
          }
          if (Array.isArray(patch.phasedOutPermanentGroups)) {
            seat.phasedOutPermanentGroups = patch.phasedOutPermanentGroups
          }
        }
      }

      if (payload?.turnState && typeof payload.turnState === 'object') {
        const nextTurn = { ...ctx.getTurnState(), ...payload.turnState }
        if (Array.isArray(payload.turnState.stack)) {
          nextTurn.stack = payload.turnState.stack.map((item, idx) => {
            const cardSnapshot = item.cardSnapshot
              ? buildSeedCard(ctx, item.cardSnapshot, item.controllerSeatId ?? 1, 'stack', idx)
              : item.cardName
                ? buildSeedCard(ctx, item.cardName, item.controllerSeatId ?? 1, 'stack', idx)
                : null
            return {
              id: item.id ?? randomUUID(),
              kind: item.kind ?? 'spell',
              label: item.label ?? cardSnapshot?.name ?? 'Spell',
              controllerSeatId: item.controllerSeatId ?? 1,
              ownerSeatId: item.ownerSeatId ?? item.controllerSeatId ?? 1,
              sourceCardId: item.sourceCardId ?? cardSnapshot?.id ?? null,
              cardSnapshot,
              targets: Array.isArray(item.targets) ? item.targets : [],
              instructions: Array.isArray(item.instructions) ? item.instructions : [],
              ...item,
              ...(cardSnapshot ? { cardSnapshot } : {}),
            }
          })
        }
        ctx.setTurnState(nextTurn)
      }

      const currentTurnState = ctx.getTurnState()
      if (currentTurnState.rulesEnabled) refreshBattlefieldRuleEffects(ctx.seats, currentTurnState)
      ctx.syncKnownBattlefieldCardIds()

      if (Array.isArray(payload?.gameLog)) {
        for (const entry of payload.gameLog) {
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
      respondJson(response, 200, { ok: true })
      return true
    }

    return false
  }
}
