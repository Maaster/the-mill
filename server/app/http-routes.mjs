import { createReadStream, existsSync, statSync } from 'node:fs'
import { extname, join, resolve, sep } from 'node:path'
import { getScryfallImageUrl } from '../card-catalog.mjs'
import { SCRYFALL_CARD_BACK_URL } from '../decks/card-images.mjs'
import { isCompRulesAvailable, lookupRule, lookupRuleById } from '../comp-rules.mjs'
import { resolveCatalogCollectionEntry } from '../decks/deck-cards.mjs'
import { listPlayerProfiles } from '../table/player-profiles.mjs'
import { deleteSavedDeck, getSavedDeckSummary, setSavedDeckPlayerAssignment } from '../decks/saved-decks.mjs'
import { SCRYFALL_USER_AGENT } from '../version.mjs'
import { buildBoardstateExport, buildBoardstateExportFilename } from '../table/boardstate-export.mjs'
import {
  BASE_SECURITY_HEADERS,
  createConcurrencyLimiter,
  createSlidingRateLimiter,
  getClientIp,
  isHttpsRequest,
  readBoundedResponseJson,
} from './site-auth.mjs'

const CONTENT_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
}

function parseAllowedOrigins(rawValue) {
  if (typeof rawValue !== 'string' || !rawValue.trim()) return []
  const origins = []
  for (const entry of rawValue.split(',')) {
    const trimmed = entry.trim().replace(/\/+$/, '')
    if (!trimmed) continue
    try {
      const parsed = new URL(trimmed)
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        origins.push(parsed.origin)
      }
    } catch {
      // Ignore malformed origin entries.
    }
  }
  return origins
}

export function resolveAllowedOrigin(origin, req = null, env = process.env) {
  if (typeof origin !== 'string' || !origin.trim()) return null

  let parsedOrigin
  try {
    parsedOrigin = new URL(origin.trim())
  } catch {
    return null
  }
  if (parsedOrigin.protocol !== 'http:' && parsedOrigin.protocol !== 'https:') {
    return null
  }
  const normalizedOrigin = parsedOrigin.origin

  const configuredOrigins = parseAllowedOrigins(env?.ALLOWED_ORIGINS)
  if (configuredOrigins.length > 0) {
    return configuredOrigins.includes(normalizedOrigin) ? normalizedOrigin : null
  }

  const reqHost = typeof req?.headers?.host === 'string' ? req.headers.host.trim() : ''
  if (reqHost) {
    try {
      const normalizedReqHost = new URL(`${parsedOrigin.protocol}//${reqHost}`).host
      if (parsedOrigin.host.toLowerCase() === normalizedReqHost.toLowerCase()) {
        if (isHttpsRequest(req) && parsedOrigin.protocol !== 'https:') {
          return null
        }
        return normalizedOrigin
      }
    } catch {
      // Ignore malformed Host header.
    }
  }

  if (env?.NODE_ENV !== 'production') {
    if (
      parsedOrigin.protocol === 'http:'
      && (parsedOrigin.hostname === 'localhost' || parsedOrigin.hostname === '127.0.0.1')
    ) {
      return normalizedOrigin
    }
  }

  return null
}

export function isAllowedCorsOrigin(origin, req = null, env = process.env) {
  if (origin === undefined || origin === null || origin === '') return true
  return resolveAllowedOrigin(origin, req, env) !== null
}

export function buildCorsHeaders(request, env = process.env) {
  const origin = request?.headers?.origin
  const allowedOrigin = resolveAllowedOrigin(origin, request, env)
  if (!allowedOrigin) {
    if ((origin === undefined || origin === null || origin === '') && request?.method === 'OPTIONS') {
      return {
        'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Accept, Content-Type',
      }
    }
    return {}
  }
  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Accept, Content-Type',
    Vary: 'Origin',
  }
}

export function createSocketIoCorsOptions(env = process.env) {
  return (request, callback) => {
    const allowedOrigin = resolveAllowedOrigin(request?.headers?.origin, request, env)
    if (!allowedOrigin) {
      callback(null, { origin: false })
      return
    }
    callback(null, {
      origin: allowedOrigin,
      methods: ['GET', 'POST', 'OPTIONS'],
    })
  }
}

export function respondJson(response, status, data, request = response?.req, extraHeaders = {}) {
  response.writeHead(status, {
    ...BASE_SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...buildCorsHeaders(request),
    ...extraHeaders,
  })
  response.end(JSON.stringify(data))
}

export async function readJsonRequest(request, { maxBytes = 1_000_000 } = {}) {
  const chunks = []
  let bodyLength = 0
  for await (const chunk of request) {
    bodyLength += chunk.length
    if (bodyLength > maxBytes) {
      request.destroy?.()
      throw new Error('Request body is too large.')
    }
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

function isValidScryfallIdentifier(identifier) {
  if (!identifier || typeof identifier !== 'object') return false
  const hasId = typeof identifier.id === 'string' && identifier.id.trim().length > 0 && identifier.id.length <= 200
  const hasName = typeof identifier.name === 'string' && identifier.name.trim().length > 0 && identifier.name.length <= 200
  const hasSet = typeof identifier.set === 'string' && identifier.set.trim().length > 0 && identifier.set.length <= 16
  const hasCollector = typeof identifier.collector_number === 'string'
    && identifier.collector_number.trim().length > 0 && identifier.collector_number.length <= 32
  if (hasId) return identifier.name === undefined && identifier.set === undefined && identifier.collector_number === undefined
  if (hasSet && hasCollector) return identifier.id === undefined && identifier.name === undefined
  if (hasName) {
    return identifier.id === undefined && identifier.collector_number === undefined
      && (identifier.set === undefined || hasSet)
  }
  return false
}

export function createHttpRequestHandler(ctx, testRouteHandler = null) {
  const {
    tableManager = null,
    backendVersion,
    testMode,
    savedDecksPath,
    persistSavedDecks,
    staticDir,
    crPath,
    cardCatalog,
    cardImageStore,
    withLocalImages,
    savedDecks,
    playerProfiles,
    siteAuth = null,
    trustProxy = true,
  } = ctx

  const rootStaticDir = typeof staticDir === 'string' && staticDir ? resolve(staticDir) : staticDir
  const apiRateLimiter = testMode
    ? null
    : createSlidingRateLimiter({ windowMs: 10_000, maxRequests: 400 })
  const scryfallProxyLimiter = createConcurrencyLimiter(4, 40)

  const resolveTableCtx = (tableIdParam) => {
    if (!tableManager) return ctx
    const id = typeof tableIdParam === 'string' && tableIdParam.trim() ? tableIdParam.trim() : 'default'
    return tableManager.getTable(id)
  }

  const safeCatalogStatus = () => {
    try {
      return cardCatalog?.getStatus?.() ?? { ready: false, cardCount: 0, importedAt: null }
    } catch {
      return { ready: false, cardCount: 0, importedAt: null }
    }
  }

  const safeCatalogCall = (fn, fallback) => {
    try {
      return fn()
    } catch {
      return fallback
    }
  }

  async function routeHttpRequest(request, response) {
    let requestPath
    let requestUrl
    try {
      requestUrl = new URL(request.url ?? '/', 'http://localhost')
      requestPath = decodeURIComponent(requestUrl.pathname)
    } catch {
      response.writeHead(400, BASE_SECURITY_HEADERS).end('Bad request')
      return
    }
    if (requestPath.includes('\0')) {
      response.writeHead(400, BASE_SECURITY_HEADERS).end('Bad request')
      return
    }

    if (requestPath.startsWith('/socket.io')) return

    if (requestPath.startsWith('/api/') && request.method === 'OPTIONS') {
      response.writeHead(204, { ...BASE_SECURITY_HEADERS, ...buildCorsHeaders(request) }).end()
      return
    }

    if (siteAuth && requestPath.startsWith('/api/auth/')) {
      const handled = await siteAuth.handleAuthRoute(request, response, requestPath, buildCorsHeaders(request))
      if (handled) return
    }

    if (siteAuth?.enabled && !siteAuth.isAuthenticated(request)) {
      const isPublicLoginAsset = (request.method === 'GET' || request.method === 'HEAD')
        && (requestPath === '/the-mill-logo.png' || requestPath === '/og-image.png' || requestPath === '/favicon.ico')
      if (!isPublicLoginAsset) {
        if (requestPath.startsWith('/api/')) {
          return respondJson(response, 401, { ok: false, error: 'Authentication required.' }, request)
        }
        if ((request.method === 'GET' || request.method === 'HEAD') && (!extname(requestPath) || requestPath === '/index.html')) {
          siteAuth.serveLoginPage(request, response, request.url ?? '/', buildCorsHeaders(request))
          return
        }
        response.writeHead(401, {
          ...BASE_SECURITY_HEADERS,
          'Content-Type': 'text/plain; charset=utf-8',
        }).end('Authentication required')
        return
      }
    }

    if (apiRateLimiter && requestPath.startsWith('/api/') && !requestPath.startsWith('/api/card-images/')) {
      const ip = getClientIp(request, { trustProxy })
      const rateCheck = apiRateLimiter.allow(ip)
      if (!rateCheck.allowed) {
        return respondJson(
          response,
          429,
          { ok: false, error: 'Too many requests. Please slow down.' },
          request,
          { 'Retry-After': String(rateCheck.retryAfterSec) },
        )
      }
    }

    if (requestPath === '/api/version' && request.method === 'GET') {
      return respondJson(response, 200, { backendVersion })
    }

    if (tableManager && requestPath === '/api/tables' && request.method === 'GET') {
      return respondJson(response, 200, { ok: true, tables: tableManager.listTables() })
    }

    if (tableManager && requestPath === '/api/tables' && request.method === 'POST') {
      let body = {}
      try {
        body = await readJsonRequest(request)
      } catch {
        return respondJson(response, 400, { ok: false, error: 'Invalid table creation payload.' })
      }
      const res = tableManager.createTable({
        id: typeof body?.id === 'string' ? body.id : undefined,
        name: typeof body?.name === 'string' ? body.name : undefined,
        rulesEnabled: body?.rulesEnabled === true,
        planechaseEnabled: body?.planechaseEnabled === true,
      })
      return respondJson(response, res.ok ? 201 : 400, res.ok
        ? { ok: true, table: res.table }
        : { ok: false, error: res.error })
    }

    const tableActionMatch = tableManager
      ? requestPath.match(/^\/api\/tables\/([^/]+)\/(pause|resume|complete|rename)$/)
      : null
    if (tableActionMatch && request.method === 'POST') {
      const [, tableId, action] = tableActionMatch
      if (action === 'pause') {
        const res = tableManager.pauseTable(tableId)
        return respondJson(response, res.ok ? 200 : 400, res)
      }
      if (action === 'resume') {
        const res = await tableManager.resumeTable(tableId)
        return respondJson(response, res.ok ? 200 : 400, res)
      }
      if (action === 'complete') {
        const res = tableManager.completeTable(tableId)
        return respondJson(response, res.ok ? 200 : 400, res)
      }
      if (action === 'rename') {
        let body = {}
        try {
          body = await readJsonRequest(request)
        } catch {
          return respondJson(response, 400, { ok: false, error: 'Invalid rename payload.' })
        }
        const res = tableManager.renameTable(tableId, body?.name)
        return respondJson(response, res.ok ? 200 : 400, res)
      }
    }

    const tableMatch = tableManager ? requestPath.match(/^\/api\/tables\/([^/]+)$/) : null
    if (tableMatch && request.method === 'GET') {
      const meta = tableManager.getTableMeta(tableMatch[1])
      return respondJson(response, meta ? 200 : 404, meta ? { ok: true, table: meta } : { ok: false, error: 'Table not found.' })
    }
    const replayMatch = tableManager && requestPath.match(/^\/api\/tables\/([^/]+)\/replay(?:\/(\d+))?$/)
    if (replayMatch && request.method === 'GET') {
      const tableId = decodeURIComponent(replayMatch[1])
      const meta = tableManager.getTableMeta(tableId)
      if (!meta) {
        return respondJson(response, 404, { ok: false, error: 'Table not found.' })
      }
      if (meta.status !== 'completed') {
        return respondJson(response, 409, { ok: false, error: 'Replay is only available for completed games.' })
      }
      if (replayMatch[2] === undefined) {
        const summary = tableManager.getTableReplaySummary(tableId)
        if (!summary) {
          return respondJson(response, 404, { ok: false, error: 'No replay timeline saved for this table.' })
        }
        return respondJson(response, 200, { ok: true, replay: summary })
      }
      const frameIndex = Number(replayMatch[2])
      const frame = tableManager.getTableReplayFrame(tableId, frameIndex)
      if (!frame) {
        return respondJson(response, 404, { ok: false, error: 'Replay frame not found.' })
      }
      return respondJson(response, 200, { ok: true, frame })
    }
    if (tableMatch && request.method === 'DELETE') {
      const targetId = tableMatch[1]
      const existed = tableManager.hasTable(targetId) || targetId === 'default'
      const res = tableManager.deleteTable(targetId)
      return respondJson(response, res.ok ? 200 : (existed ? 400 : 404), res)
    }

    if (requestPath === '/api/boardstate/export' && request.method === 'GET') {
      const targetCtx = resolveTableCtx(requestUrl.searchParams.get('tableId'))
      if (!targetCtx) {
        return respondJson(response, 404, { ok: false, error: 'Table not found.' })
      }
      const frontendVersion = requestUrl.searchParams.get('frontendVersion') ?? undefined
      const asDownload = requestUrl.searchParams.get('download') === '1'
        || requestUrl.searchParams.get('download') === 'true'
      const currentTurnState = typeof targetCtx.getTurnState === 'function' ? targetCtx.getTurnState() : null
      const occupiedCount = (targetCtx.seats ?? []).filter((seat) => Boolean(seat?.resumeToken || seat?.ownerSocketId)).length
      const tableStatus = targetCtx.getTableMeta?.()?.status
      if (tableStatus !== 'completed' && tableStatus !== 'paused'
        && currentTurnState?.gameStarted === true && currentTurnState?.gameOver !== true && occupiedCount >= 2) {
        targetCtx.log?.appendGameLogEntry?.('A debug boardstate snapshot was exported.', 'card')
      }
      const payload = buildBoardstateExport(targetCtx, { frontendVersion })
      const filename = buildBoardstateExportFilename(payload)
      const headers = {
        ...BASE_SECURITY_HEADERS,
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        ...buildCorsHeaders(request),
        'X-Boardstate-Filename': filename,
        ...(asDownload ? { 'Content-Disposition': `attachment; filename="${filename}"` } : {}),
      }
      response.writeHead(200, headers)
      response.end(JSON.stringify(payload, null, 2))
      return
    }

    if (requestPath === '/api/judge/status' && request.method === 'GET') {
      const targetCtx = resolveTableCtx(requestUrl.searchParams.get('tableId'))
      if (!targetCtx) return respondJson(response, 404, { error: 'Table not found.' })
      return respondJson(response, 200, targetCtx.judgeService.getStatus())
    }

    if (requestPath.startsWith('/api/cr/') && request.method === 'GET') {
      if (!isCompRulesAvailable(crPath)) {
        return respondJson(response, 503, { error: 'Comprehensive Rules are not available on this server.' })
      }
      const ruleQuery = requestPath.slice('/api/cr/'.length).trim()
      if (!ruleQuery) return respondJson(response, 400, { error: 'Rule ID is required.' })
      const exact = lookupRuleById(ruleQuery, crPath)
      const rules = exact ? [exact] : lookupRule(ruleQuery, crPath).slice(0, 12)
      if (rules.length === 0) {
        return respondJson(response, 404, { error: `Comprehensive Rule "${ruleQuery}" not found.` })
      }
      return respondJson(response, 200, { id: rules[0].id, text: rules[0].text, rules })
    }

    if (requestPath === '/api/card-catalog/status' && request.method === 'GET') {
      const status = safeCatalogStatus()
      const importing = safeCatalogCall(() => Boolean(cardCatalog?.isImporting?.()), false)
      return respondJson(response, 200, { ...status, importing })
    }

    if (requestPath === '/api/card-images/status' && request.method === 'GET') {
      const catalogStatus = safeCatalogStatus()
      const imageCount = catalogStatus.ready && typeof cardCatalog?.getImageCount === 'function'
        ? safeCatalogCall(() => cardCatalog.getImageCount(), 0)
        : 0
      const { imagesDir: _omitImagesDir, ...publicImageStatus } = cardImageStore.getStatus({ imageCount })
      return respondJson(response, 200, {
        catalogReady: catalogStatus.ready,
        ...publicImageStatus,
      })
    }

    if (requestPath.startsWith('/api/card-images/')
      && cardImageStore.handleHttpRequest(
        request,
        response,
        requestPath,
        requestUrl,
        { ...BASE_SECURITY_HEADERS, ...buildCorsHeaders(request) },
      )) {
      return
    }

    if (requestPath === '/api/scryfall/cards/collection' && request.method === 'POST') {
      let payload
      try {
        payload = await readJsonRequest(request)
      } catch (error) {
        return respondJson(response, 400, {
          details: error instanceof Error ? error.message : 'Scryfall card identifiers are invalid.',
        })
      }
      const identifiers = payload?.identifiers
      if (!Array.isArray(identifiers) || identifiers.length > 75 || !identifiers.every(isValidScryfallIdentifier)) {
        return respondJson(response, 400, { details: 'Scryfall card identifiers are invalid.' })
      }

      try {
        const { status: upstreamStatus, result } = await scryfallProxyLimiter(async () => {
          const upstream = await fetch('https://api.scryfall.com/cards/collection', {
            method: 'POST',
            headers: {
              Accept: 'application/json',
              'Content-Type': 'application/json',
              'User-Agent': SCRYFALL_USER_AGENT,
            },
            body: JSON.stringify({ identifiers }),
            redirect: 'error',
            signal: AbortSignal.timeout(10000),
          })
          return {
            status: upstream.status,
            result: await readBoundedResponseJson(upstream, 5_000_000),
          }
        })
        return respondJson(response, upstreamStatus, result)
      } catch (error) {
        return respondJson(response, 502, {
          details: error instanceof Error ? `Scryfall collection lookup failed: ${error.message}` : 'Scryfall collection lookup failed.',
        })
      }
    }

    if (requestPath === '/api/scryfall/cards/named' && request.method === 'GET') {
      const exactName = requestUrl.searchParams.get('exact')?.trim() ?? ''
      if (!exactName || exactName.length > 200) {
        return respondJson(response, 400, { details: 'Enter a valid exact card name.' })
      }
      try {
        const upstreamUrl = new URL('https://api.scryfall.com/cards/named')
        upstreamUrl.searchParams.set('exact', exactName)
        const { status: upstreamStatus, result } = await scryfallProxyLimiter(async () => {
          const upstream = await fetch(upstreamUrl, {
            headers: { Accept: 'application/json', 'User-Agent': SCRYFALL_USER_AGENT },
            redirect: 'error',
            signal: AbortSignal.timeout(10000),
          })
          return {
            status: upstream.status,
            result: await readBoundedResponseJson(upstream, 5_000_000),
          }
        })
        return respondJson(response, upstreamStatus, result)
      } catch (error) {
        return respondJson(response, 502, {
          details: error instanceof Error ? `Scryfall named-card lookup failed: ${error.message}` : 'Scryfall named-card lookup failed.',
        })
      }
    }

    if (requestPath === '/api/saved-decks' && request.method === 'GET') {
      const decks = savedDecks
        .map(getSavedDeckSummary)
        .sort((first, second) => second.updatedAt.localeCompare(first.updatedAt))
      return respondJson(response, 200, { decks: withLocalImages(decks) })
    }

    if (requestPath === '/api/ai-decks' && request.method === 'GET') {
      const targetCtx = resolveTableCtx(requestUrl.searchParams.get('tableId')) ?? tableManager?.getDefaultTable?.()
      const decks = targetCtx?.aiSeatManager ? targetCtx.aiSeatManager.listAvailableDecks() : []
      return respondJson(response, 200, { decks })
    }

    if (requestPath === '/api/players' && request.method === 'GET') {
      return respondJson(response, 200, {
        players: listPlayerProfiles(playerProfiles, savedDecks),
      })
    }

    const savedDeckAssignmentMatch = requestPath.match(/^\/api\/saved-decks\/([^/]+)\/assignment$/)
    if (savedDeckAssignmentMatch && request.method === 'POST') {
      try {
        const body = await readJsonRequest(request)
        const playerName = typeof body.playerName === 'string' ? body.playerName.trim() : ''
        if (!playerName || playerName.length > 80 || typeof body.assigned !== 'boolean') {
          return respondJson(response, 400, { error: 'Choose a valid player name and assignment state.' })
        }
        const deck = setSavedDeckPlayerAssignment(
          savedDecksPath,
          savedDecks,
          savedDeckAssignmentMatch[1],
          playerName,
          body.assigned,
          { persist: persistSavedDecks },
        )
        return respondJson(response, deck ? 200 : 404, deck
          ? { deck: getSavedDeckSummary(deck) }
          : { error: 'Saved deck not found.' })
      } catch {
        return respondJson(response, 400, { error: 'The saved-deck assignment request is invalid.' })
      }
    }

    const savedDeckMatch = requestPath.match(/^\/api\/saved-decks\/([^/]+)$/)
    if (savedDeckMatch && request.method === 'GET') {
      const deck = savedDecks.find((savedDeck) => savedDeck.id === savedDeckMatch[1])
      return respondJson(response, deck ? 200 : 404, deck ? withLocalImages(deck) : { error: 'Saved deck not found.' })
    }
    if (savedDeckMatch && request.method === 'DELETE') {
      try {
        const deletedDeck = deleteSavedDeck(savedDecksPath, savedDecks, savedDeckMatch[1], { persist: persistSavedDecks })
        return respondJson(response, deletedDeck ? 200 : 404, deletedDeck
          ? { deletedId: deletedDeck.id, deck: getSavedDeckSummary(deletedDeck) }
          : { error: 'Saved deck not found.' })
      } catch {
        return respondJson(response, 500, { error: 'The saved deck could not be deleted.' })
      }
    }

    if (requestPath === '/api/cards/named' && request.method === 'GET') {
      const status = safeCatalogStatus()
      const card = status.ready
        ? safeCatalogCall(() => cardCatalog.findPlayableCardByName(requestUrl.searchParams.get('exact') ?? ''), undefined)
        : undefined
      return respondJson(response, 200, { ready: status.ready, card: withLocalImages(card ?? null) })
    }

    if (requestPath === '/api/cards/creature-types' && request.method === 'GET') {
      const status = safeCatalogStatus()
      const creatureTypes = status.ready && typeof cardCatalog.getCreatureTypes === 'function'
        ? safeCatalogCall(() => cardCatalog.getCreatureTypes(), [])
        : []
      return respondJson(response, 200, { ready: status.ready, creatureTypes })
    }

    if (requestPath === '/api/cards/search' && request.method === 'GET') {
      const query = requestUrl.searchParams.get('query')?.trim() ?? ''
      const exact = requestUrl.searchParams.get('exact') === '1' || requestUrl.searchParams.get('exact') === 'true'
      if (query.length > 120) return respondJson(response, 400, { error: 'The card search query is too long.' })
      const status = safeCatalogStatus()
      const rawCards = status.ready && query.length >= (exact ? 1 : 2)
        ? safeCatalogCall(() => (
          exact && typeof cardCatalog.findCardsByExactName === 'function'
            ? cardCatalog.findCardsByExactName(query)
            : cardCatalog.findCardsByNameFragment(query)
        ), [])
        : []
      const cards = withLocalImages(rawCards.map((card) => ({
        id: card.id,
        name: card.name,
        type_line: card.type_line,
        scryfall_uri: card.scryfall_uri,
        image_updated_at: card.image_updated_at,
        set: card.set,
        collector_number: card.collector_number,
        imageUrl: getScryfallImageUrl(card.image_uris),
        backImageUrl: getScryfallImageUrl(card.card_faces?.[1]?.image_uris),
        card_faces: card.card_faces,
        oracle_text: card.oracle_text ?? '',
        colors: card.colors ?? [],
        keywords: card.keywords ?? [],
        keywordValues: card.keywordValues ?? {},
        cmc: card.cmc,
        mana_cost: card.mana_cost,
        loyalty: card.loyalty,
        defense: card.defense,
        tokens: card.tokens ?? [],
        power: card.power,
        toughness: card.toughness,
      })))
      return respondJson(response, 200, { ready: status.ready, cards })
    }

    if (requestPath === '/api/cards/supplemental' && request.method === 'GET') {
      const status = safeCatalogStatus()
      const cards = status.ready
        ? safeCatalogCall(() => cardCatalog.findSupplementalCards(), [])
        : []
      return respondJson(response, 200, {
        ready: status.ready,
        cards: status.ready ? withLocalImages(cards) : [],
      })
    }

    if (requestPath === '/api/cards/collection' && request.method === 'POST') {
      try {
        const payload = await readJsonRequest(request)
        let identifiers
        if (Array.isArray(payload?.identifiers)) {
          const isValidIdentifier = (entry) => entry && typeof entry === 'object'
            && typeof entry.name === 'string' && entry.name.trim().length > 0 && entry.name.length <= 200
            && (entry.set === undefined || (typeof entry.set === 'string' && entry.set.trim().length > 0 && entry.set.length <= 16))
            && (entry.collectorNumber === undefined || (typeof entry.collectorNumber === 'string' && entry.collectorNumber.trim().length > 0 && entry.collectorNumber.length <= 32))
            && (entry.id === undefined || (typeof entry.id === 'string' && entry.id.trim().length > 0 && entry.id.length <= 200))
          if (payload.identifiers.length > 1000 || !payload.identifiers.every(isValidIdentifier)) {
            return respondJson(response, 400, { error: 'Card identifiers are invalid.' })
          }
          identifiers = payload.identifiers
        } else if (Array.isArray(payload?.names) && payload.names.length <= 1000
          && payload.names.every((name) => typeof name === 'string' && name.length <= 200)) {
          identifiers = payload.names.map((name) => ({ name }))
        } else {
          return respondJson(response, 400, { error: 'Card names are invalid.' })
        }
        const status = safeCatalogStatus()
        if (!status.ready) return respondJson(response, 200, { ready: false, data: [], not_found: [], results: [] })
        const data = []
        const not_found = []
        const results = []
        for (const identifier of identifiers) {
          const card = safeCatalogCall(() => resolveCatalogCollectionEntry(cardCatalog, identifier), undefined)
          if (card) {
            data.push(card)
            results.push(card)
          } else {
            results.push(null)
            not_found.push({
              name: identifier.name,
              ...(identifier.set ? { set: identifier.set } : {}),
              ...(identifier.collectorNumber ? { collectorNumber: identifier.collectorNumber } : {}),
            })
          }
        }
        return respondJson(response, 200, {
          ready: true,
          data: withLocalImages(data),
          not_found,
          results: withLocalImages(results),
        })
      } catch (error) {
        return respondJson(response, 400, { error: error instanceof Error ? error.message : 'Invalid request.' })
      }
    }

    if (requestPath.startsWith('/api/test/')) {
      if (!testMode || !testRouteHandler) {
        return respondJson(response, 404, { ok: false, error: 'Not found' })
      }
      const handled = await testRouteHandler(request, response, requestPath, requestUrl)
      if (handled) return
    }

    if ((request.method === 'GET' || request.method === 'HEAD') && requestPath === '/card-back.webp') {
      response.writeHead(302, {
        ...BASE_SECURITY_HEADERS,
        Location: SCRYFALL_CARD_BACK_URL,
        'Cache-Control': 'public, max-age=86400',
      }).end()
      return
    }

    let filePath = resolve(rootStaticDir, `.${requestPath}`)
    if (filePath !== rootStaticDir && !filePath.startsWith(`${rootStaticDir}${sep}`)) {
      response.writeHead(403, BASE_SECURITY_HEADERS).end('Forbidden')
      return
    }

    if (!existsSync(filePath) || !statSync(filePath).isFile()) {
      if (extname(requestPath)) {
        response.writeHead(404, BASE_SECURITY_HEADERS).end('Not found')
        return
      }
      filePath = join(rootStaticDir, 'index.html')
      if (!existsSync(filePath) || !statSync(filePath).isFile()) {
        response.writeHead(503, { ...BASE_SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' }).end('Frontend build not available')
        return
      }
    }

    for (const [headerName, headerVal] of Object.entries(BASE_SECURITY_HEADERS)) {
      response.setHeader(headerName, headerVal)
    }
    const ext = extname(filePath)
    response.setHeader('Content-Type', CONTENT_TYPES[ext] ?? 'application/octet-stream')
    if (ext === '.html') {
      response.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate')
      response.setHeader('Pragma', 'no-cache')
      response.setHeader('Expires', '0')
    } else if (requestPath.startsWith('/assets/')) {
      response.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
    }
    const stream = createReadStream(filePath)
    stream.on('error', () => {
      if (!response.headersSent) {
        response.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Frontend build not available')
      } else if (!response.writableEnded) {
        response.end()
      }
    })
    stream.pipe(response)
  }

  return async function handleHttpRequest(request, response) {
    try {
      await routeHttpRequest(request, response)
    } catch (error) {
      console.error('Unhandled error in HTTP request handler:', error)
      if (!response.headersSent) {
        respondJson(response, 500, { ok: false, error: 'Internal server error.' }, request)
      } else if (!response.writableEnded) {
        response.end()
      }
    }
  }
}
