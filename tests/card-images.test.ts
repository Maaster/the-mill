import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import { io as createClient } from 'socket.io-client'
import { createCardCatalog } from '../server/card-catalog.mjs'
import {
  createCardImageStore,
  isValidCardImageUrl,
  isWebpBuffer,
  normalizeImageVersion,
  parseCardImageUrl,
  toLocalCardImageUrl,
  toUpstreamCardImageUrl,
} from '../server/decks/card-images.mjs'
import { SCRYFALL_USER_AGENT } from '../server/version.mjs'
import { copyCardToBattlefield, isValidCardTokens } from '../server/table/card-movement.mjs'
import { createTableServer } from '../server.mjs'
import { parseSyncCardImagesArgs, runSyncCardImages } from '../scripts/sync-card-images.mjs'

// Minimal valid RIFF/WEBP header + VP8X chunk bytes for tests.
const SAMPLE_WEBP = Buffer.from([
  0x52, 0x49, 0x46, 0x46, // RIFF
  0x1a, 0x00, 0x00, 0x00, // size
  0x57, 0x45, 0x42, 0x50, // WEBP
  0x56, 0x50, 0x38, 0x20, // VP8
  0x0e, 0x00, 0x00, 0x00,
  0x30, 0x01, 0x00, 0x9d, 0x01, 0x2a, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00,
])
const UPDATED_WEBP = Buffer.concat([SAMPLE_WEBP, Buffer.from([0x01, 0x02, 0x03, 0x04])])

const CARD_A_ID = '000225fc-9bc3-4eb3-905e-02c19c873b0b'
const CARD_B_ID = '11255899-aaaf-46c6-8037-bd0e3c06250c'
const TOKEN_ID = '22355899-aaaf-46c6-8037-bd0e3c06250c'

const tempDirs: string[] = []
function makeTempDir(prefix = 'mtg-card-images-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

async function createSeededCatalog(dir: string, versionA = '1783913949', imageUpdatedAtA = '2026-07-13T03:39:09Z') {
  const dbPath = join(dir, 'cards.sqlite')
  const ndjson = [
    {
      id: CARD_A_ID,
      name: 'Balamb Garden, SeeD Academy // Balamb Garden, Airborne',
      lang: 'en',
      games: ['paper'],
      type_line: 'Land // Artifact — Vehicle',
      scryfall_uri: 'https://scryfall.com/card/fin/272/balamb-garden',
      set: 'fin',
      rarity: 'rare',
      released_at: '2025-06-13',
      image_updated_at: imageUpdatedAtA,
      card_faces: [
        {
          name: 'Balamb Garden, SeeD Academy',
          type_line: 'Land',
          oracle_text: '{T}: Add {G} or {U}.',
          image_uris: {
            grid: `https://cards.scryfall.io/grid/front/0/0/${CARD_A_ID}.webp?${versionA}`,
          },
        },
        {
          name: 'Balamb Garden, Airborne',
          type_line: 'Artifact — Vehicle',
          oracle_text: 'Flying',
          power: '5',
          toughness: '4',
          image_uris: {
            grid: `https://cards.scryfall.io/grid/back/0/0/${CARD_A_ID}.webp?${versionA}`,
          },
        },
      ],
      legalities: { commander: 'legal' },
      all_parts: [
        {
          id: TOKEN_ID,
          component: 'token',
          name: 'Soldier',
          type_line: 'Token Creature — Soldier',
          uri: `https://api.scryfall.com/cards/${TOKEN_ID}`,
        },
      ],
    },
    {
      id: CARD_B_ID,
      name: 'Lightning Bolt',
      lang: 'en',
      games: ['paper'],
      type_line: 'Instant',
      mana_cost: '{R}',
      cmc: 1,
      colors: ['R'],
      oracle_text: 'Lightning Bolt deals 3 damage to any target.',
      scryfall_uri: 'https://scryfall.com/card/trk/101/lightning-bolt',
      set: 'trk',
      rarity: 'common',
      released_at: '2026-05-01',
      image_uris: {
        grid: `https://cards.scryfall.io/grid/front/1/1/${CARD_B_ID}.webp?1783900000`,
      },
      legalities: { commander: 'legal' },
    },
    {
      id: TOKEN_ID,
      name: 'Soldier',
      lang: 'en',
      games: ['paper'],
      type_line: 'Token Creature — Soldier',
      colors: ['W'],
      power: '1',
      toughness: '1',
      scryfall_uri: 'https://scryfall.com/card/tfin/1/soldier',
      set: 'tfin',
      rarity: 'common',
      released_at: '2025-06-13',
      image_uris: {
        grid: `https://cards.scryfall.io/grid/front/2/2/${TOKEN_ID}.webp?1783900001`,
      },
      legalities: { commander: 'not_legal' },
    },
  ].map((row) => JSON.stringify(row)).join('\n')

  const gzipped = gzipSync(Buffer.from(ndjson, 'utf8'))
  const catalogFetch = async (url: string) => {
    if (url.endsWith('/bulk-data')) {
      return new Response(JSON.stringify({
        data: [{ type: 'default_cards', jsonl_download_uri: 'https://data.scryfall.io/default-cards.jsonl.gz' }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    return new Response(gzipped, { status: 200 })
  }

  const catalog = await createCardCatalog(dbPath, { fetchImpl: catalogFetch as typeof fetch })
  openCatalogs.push(catalog)
  await catalog.importAll(() => {}, { replaceExisting: true })
  return { catalog, dbPath }
}

const openCatalogs: Array<{ close?: () => void }> = []

afterEach(() => {
  while (openCatalogs.length > 0) {
    openCatalogs.pop()!.close?.()
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('card-images URL helpers', () => {
  it('parses Scryfall grid .webp, legacy normal .jpg, and local /api/card-images/ URLs bidirectionally', () => {
    const gridUrl = `https://cards.scryfall.io/grid/front/0/0/${CARD_A_ID}.webp?1783913949`
    const parsedGrid = parseCardImageUrl(gridUrl)
    expect(parsedGrid).toEqual({
      face: 'front',
      h1: '0',
      h2: '0',
      id: CARD_A_ID,
      version: '1783913949',
      source: 'scryfall',
    })
    expect(toLocalCardImageUrl(parsedGrid!)).toBe(`/api/card-images/front/0/0/${CARD_A_ID}.webp?v=1783913949`)
    expect(toUpstreamCardImageUrl(parsedGrid!)).toBe(gridUrl)

    const legacyJpg = `https://cards.scryfall.io/normal/back/0/0/${CARD_A_ID}.jpg?1783913949`
    const parsedLegacy = parseCardImageUrl(legacyJpg)
    expect(parsedLegacy?.face).toBe('back')
    expect(toLocalCardImageUrl(parsedLegacy!)).toBe(`/api/card-images/back/0/0/${CARD_A_ID}.webp?v=1783913949`)

    const localUrl = `/api/card-images/front/0/0/${CARD_A_ID}.webp?v=1783913949`
    const parsedLocal = parseCardImageUrl(localUrl)
    expect(parsedLocal?.source).toBe('local')
    expect(toUpstreamCardImageUrl(parsedLocal!)).toBe(gridUrl)
  })

  it('rejects shard mismatches, path traversal, and non-Scryfall external URLs', () => {
    expect(parseCardImageUrl(`https://cards.scryfall.io/grid/front/f/f/${CARD_A_ID}.webp`)).toBeNull()
    expect(parseCardImageUrl(`/api/card-images/front/0/0/../../etc/passwd.webp`)).toBeNull()
    expect(isValidCardImageUrl(`https://cards.scryfall.io/grid/front/0/0/${CARD_A_ID}.webp`)).toBe(true)
    expect(isValidCardImageUrl(`/api/card-images/front/0/0/${CARD_A_ID}.webp?v=123`)).toBe(true)
    expect(isValidCardImageUrl(`/api/card-images/front/f/f/${CARD_A_ID}.webp`)).toBe(false)
    expect(isValidCardImageUrl('https://evil.example.com/card.webp')).toBe(false)
    expect(isWebpBuffer(SAMPLE_WEBP)).toBe(true)
    expect(isWebpBuffer(Buffer.from('<html>not webp</html>'))).toBe(false)
    expect(normalizeImageVersion('2026-07-13T03:39:09Z', '100')).toBe('1783913949')
    expect(normalizeImageVersion(null, '1783913949')).toBe('1783913949')
    const pkg = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), 'utf8'))
    expect(SCRYFALL_USER_AGENT).toBe(`TheMill/${pkg.version} (+https://github.com/Maaster/the-mill)`)
  })

  it('accepts local /api/card-images/ URLs in token and copy-card validators', () => {
    const localUrl = `/api/card-images/front/0/0/${CARD_A_ID}.webp?v=1783913949`
    const localBackUrl = `/api/card-images/back/0/0/${CARD_A_ID}.webp?v=1783913949`
    expect(isValidCardTokens([{
      id: TOKEN_ID,
      name: 'Soldier',
      type_line: 'Token Creature — Soldier',
      scryfall_uri: 'https://scryfall.com/card/tfin/1/soldier',
      imageUrl: `/api/card-images/front/2/2/${TOKEN_ID}.webp`,
      colors: ['W'],
    }])).toBe(true)

    const seats = [{ id: 1, battlefieldCards: [] as unknown[] }]
    const copyResult = copyCardToBattlefield(seats, {
      targetSeatId: 1,
      x: 50,
      y: 50,
      card: {
        name: 'Balamb Garden',
        type_line: 'Land',
        imageUrl: localUrl,
        backImageUrl: localBackUrl,
        scryfall_uri: 'https://scryfall.com/card/fin/272/balamb-garden',
      },
    })
    expect(copyResult.ok).toBe(true)
    expect((seats[0].battlefieldCards[0] as { imageUrl: string; backImageUrl: string }).imageUrl).toBe(localUrl)
    expect((seats[0].battlefieldCards[0] as { backImageUrl: string }).backImageUrl).toBe(localBackUrl)
  })
})

describe('createCardImageStore sync and resolution', () => {
  it('hotlinks uncached URLs, serves local URLs once synced, skips cached images, and updates when version changes', async () => {
    const dir = makeTempDir()
    const imagesDir = join(dir, 'card-images')
    const { catalog } = await createSeededCatalog(dir, '1783913949')

    const requestedUrls: string[] = []
    let serveUpdated = false
    const mockFetch = async (url: string) => {
      requestedUrls.push(url)
      return new Response(serveUpdated ? UPDATED_WEBP : SAMPLE_WEBP, {
        status: 200,
        headers: { 'Content-Type': 'image/webp' },
      })
    }

    const store = createCardImageStore(imagesDir, { fetchImpl: mockFetch as typeof fetch, defaultDelayMs: 0 })
    const frontUrlA = `https://cards.scryfall.io/grid/front/0/0/${CARD_A_ID}.webp?1783913949`
    const backUrlA = `https://cards.scryfall.io/grid/back/0/0/${CARD_A_ID}.webp?1783913949`

    // Before sync: hotlink Scryfall directly (and convert stale local URLs back to Scryfall).
    expect(store.resolveImageUrl(frontUrlA)).toBe(frontUrlA)
    expect(store.resolveImageUrl(`/api/card-images/front/0/0/${CARD_A_ID}.webp?v=1783913949`)).toBe(frontUrlA)

    // Sync only set 'trk' first (Lightning Bolt only).
    const trkResult = await store.syncFromCatalog(catalog, { setCodes: ['trk'], delayMs: 0 })
    expect(trkResult.downloaded).toBe(1)
    expect(trkResult.skipped).toBe(0)
    expect(trkResult.failed).toBe(0)
    expect(store.hasImage('front', CARD_B_ID)).toBe(true)
    expect(store.hasImage('front', CARD_A_ID)).toBe(false)

    // Sync full catalog: skips Lightning Bolt, downloads Balamb Garden front + back + Soldier token (3 images).
    const fullResult = await store.syncFromCatalog(catalog, { delayMs: 0 })
    expect(fullResult.total).toBe(4)
    expect(fullResult.skipped).toBe(1)
    expect(fullResult.downloaded).toBe(3)
    expect(fullResult.failed).toBe(0)
    expect(store.cachedCount).toBe(4)

    // Now Scryfall URLs resolve to local /api/card-images/... URLs.
    expect(store.resolveImageUrl(frontUrlA)).toBe(`/api/card-images/front/0/0/${CARD_A_ID}.webp?v=1783913949`)
    expect(store.resolveImageUrl(backUrlA)).toBe(`/api/card-images/back/0/0/${CARD_A_ID}.webp?v=1783913949`)

    // Repeat sync skips all 4 images with zero HTTP requests.
    requestedUrls.length = 0
    const repeatResult = await store.syncFromCatalog(catalog, { delayMs: 0 })
    expect(repeatResult.downloaded).toBe(0)
    expect(repeatResult.skipped).toBe(4)
    expect(requestedUrls).toEqual([])

    // Startup scan in a fresh store instance discovers all 4 files on disk immediately.
    const reloadedStore = createCardImageStore(imagesDir, { fetchImpl: mockFetch as typeof fetch, defaultDelayMs: 0 })
    expect(reloadedStore.cachedCount).toBe(4)
    expect(reloadedStore.resolveImageUrl(frontUrlA)).toBe(`/api/card-images/front/0/0/${CARD_A_ID}.webp?v=1783913949`)

    // When a card's Scryfall image_updated_at / version timestamp updates, sync re-downloads only that updated card.
    serveUpdated = true
    const updatedDir = makeTempDir()
    const { catalog: updatedCatalog } = await createSeededCatalog(updatedDir, '1799999999')
    // Also update image_updated_at directly via a fresh import with the new timestamp.
    const updateResult = await reloadedStore.syncFromCatalog(updatedCatalog, { delayMs: 0 })
    expect(updateResult.downloaded).toBe(0) // image_updated_at was still identical in createSeededCatalog!
    expect(updateResult.skipped).toBe(4)

    const { catalog: artChangedCatalog } = await createSeededCatalog(makeTempDir(), '1799999999', '2027-01-15T12:00:00Z')
    const artChangedResult = await reloadedStore.syncFromCatalog(artChangedCatalog, { delayMs: 0 })
    expect(artChangedResult.downloaded).toBe(2) // front + back of CARD_A_ID
    expect(artChangedResult.skipped).toBe(2) // Lightning Bolt + Soldier unchanged
    expect(readFileSync(reloadedStore.getImageFilePath('front', CARD_A_ID)!)).toEqual(UPDATED_WEBP)
  })

  it('rejects non-WebP responses and retries 429/503 responses', async () => {
    const dir = makeTempDir()
    const imagesDir = join(dir, 'card-images')
    const { catalog } = await createSeededCatalog(dir)

    const attempts = new Map<string, number>()
    const mockFetch = async (url: string) => {
      const count = (attempts.get(url) ?? 0) + 1
      attempts.set(url, count)
      if (url.includes(CARD_B_ID) && count === 1) {
        return new Response('rate limited', { status: 429, headers: { 'Retry-After': '0' } })
      }
      if (url.includes(TOKEN_ID)) {
        return new Response('<html>error page</html>', { status: 200, headers: { 'Content-Type': 'text/html' } })
      }
      return new Response(SAMPLE_WEBP, { status: 200, headers: { 'Content-Type': 'image/webp' } })
    }

    const store = createCardImageStore(imagesDir, { fetchImpl: mockFetch as typeof fetch, defaultDelayMs: 0, retryLimit: 2 })
    const result = await store.syncFromCatalog(catalog, { delayMs: 0, concurrency: 2 })
    expect(result.downloaded).toBe(3)
    expect(result.failed).toBe(1)
    expect(store.hasImage('front', CARD_B_ID)).toBe(true)
    expect(store.hasImage('front', TOKEN_ID)).toBe(false)
  })
})

describe('table server local card images HTTP & Socket.IO integration', () => {
  it('hotlinks uncached cards, syncs over Socket.IO, serves cached .webp files locally, and resolves API & table URLs', async () => {
    const dir = makeTempDir()
    const imagesDir = join(dir, 'card-images')
    const savedDecksPath = join(dir, 'saved-decks.json')
    const { catalog } = await createSeededCatalog(dir)

    const mockFetch = async () => new Response(SAMPLE_WEBP, {
      status: 200,
      headers: { 'Content-Type': 'image/webp' },
    })

    const tableServer = await createTableServer({
      testMode: true,
      cardCatalog: catalog,
      cardImagesDir: imagesDir,
      savedDecksPath,
      imageFetchImpl: mockFetch as typeof fetch,
      imageSyncDelayMs: 0,
    })
    const port = await tableServer.listen(0, '127.0.0.1')
    const baseUrl = `http://127.0.0.1:${port}`
    const socket = createClient(baseUrl, { transports: ['websocket'], reconnection: false, forceNew: true })

    try {
      await new Promise<void>((resolve, reject) => {
        socket.once('connect', () => resolve())
        socket.once('connect_error', reject)
      })

      // 1. Before sync: status shows 0 / 4 cached, /api/cards/named returns Scryfall hotlink, /api/card-images redirects 302.
      const statusBefore = await (await fetch(`${baseUrl}/api/card-images/status`)).json()
      expect(statusBefore.cachedCount).toBe(0)
      expect(statusBefore.totalCatalogImages).toBe(4)

      const namedBefore = await (await fetch(`${baseUrl}/api/cards/named?exact=Lightning%20Bolt`)).json()
      expect(namedBefore.card.image_uris.grid).toBe(`https://cards.scryfall.io/grid/front/1/1/${CARD_B_ID}.webp?1783900000`)

      const redirectRes = await fetch(`${baseUrl}/api/card-images/front/1/1/${CARD_B_ID}.webp?v=1783900000`, {
        redirect: 'manual',
      })
      expect(redirectRes.status).toBe(302)
      expect(redirectRes.headers.get('location')).toBe(`https://cards.scryfall.io/grid/front/1/1/${CARD_B_ID}.webp?1783900000`)
      expect(redirectRes.headers.get('cache-control')).toBe('no-store')

      // Path traversal / invalid path returns 404.
      const badRes = await fetch(`${baseUrl}/api/card-images/front/0/0/not-a-uuid.webp`)
      expect(badRes.status).toBe(404)

      // 2. Claim a seat, then trigger Socket.IO sync and wait for completion.
      const claimAck = await new Promise<{ ok: boolean }>((resolve) => {
        socket.emit('claim-seat', { seatId: 1, playerName: 'Tester' }, resolve)
      })
      expect(claimAck.ok).toBe(true)
      const completePromise = new Promise<Record<string, unknown>>((resolve) => {
        socket.once('card-images-complete', resolve)
      })
      const ack = await new Promise<{ ok: boolean }>((resolve) => {
        socket.emit('sync-card-images', {}, resolve)
      })
      expect(ack.ok).toBe(true)
      const completeStatus = await completePromise
      expect(completeStatus.downloaded).toBe(4)
      expect(completeStatus.failed).toBe(0)
      expect(completeStatus.cachedCount).toBe(4)

      // 3. After sync: HTTP GET and HEAD serve local .webp bytes with immutable caching!
      const localImageRes = await fetch(`${baseUrl}/api/card-images/front/1/1/${CARD_B_ID}.webp?v=1783900000`)
      expect(localImageRes.status).toBe(200)
      expect(localImageRes.headers.get('content-type')).toBe('image/webp')
      expect(localImageRes.headers.get('x-card-image-source')).toBe('local')
      expect(localImageRes.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
      expect(Buffer.from(await localImageRes.arrayBuffer())).toEqual(SAMPLE_WEBP)

      const headRes = await fetch(`${baseUrl}/api/card-images/front/1/1/${CARD_B_ID}.webp`, { method: 'HEAD' })
      expect(headRes.status).toBe(200)
      expect(headRes.headers.get('content-length')).toBe(String(SAMPLE_WEBP.length))

      // 4. Card catalog endpoints resolve to local /api/card-images/ URLs.
      const namedAfter = await (await fetch(`${baseUrl}/api/cards/named?exact=Lightning%20Bolt`)).json()
      expect(namedAfter.card.image_uris.grid).toBe(`/api/card-images/front/1/1/${CARD_B_ID}.webp?v=1783900000`)

      const searchAfter = await (await fetch(`${baseUrl}/api/cards/search?query=Balamb`)).json()
      expect(searchAfter.cards[0].imageUrl).toBe(`/api/card-images/front/0/0/${CARD_A_ID}.webp?v=1783913949`)
      expect(searchAfter.cards[0].backImageUrl).toBe(`/api/card-images/back/0/0/${CARD_A_ID}.webp?v=1783913949`)
      expect(searchAfter.cards[0].tokens[0].imageUrl).toBe(`/api/card-images/front/2/2/${TOKEN_ID}.webp?v=1783900001`)

      // 5. Import deck with local /api/card-images/ URLs, verify saved deck & table-state work cleanly!
      const deckAck = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
        socket.emit('import-deck', {
          deckName: 'Offline Test Deck',
          commanderCards: [],
          sideboard: [],
          mainDeck: [{
            name: 'Lightning Bolt',
            type_line: 'Instant',
            cmc: 1,
            mana_cost: '{R}',
            tags: ['Instant'],
            imageUrl: `/api/card-images/front/1/1/${CARD_B_ID}.webp?v=1783900000`,
            scryfall_uri: 'https://scryfall.com/card/trk/101/lightning-bolt',
          }],
        }, resolve)
      })
      expect(deckAck.ok).toBe(true)

      const addAck = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
        socket.emit('play-card', {
          name: 'Balamb Garden, SeeD Academy // Balamb Garden, Airborne',
          type_line: 'Land // Artifact — Vehicle',
          tags: ['Land'],
          imageUrl: `/api/card-images/front/0/0/${CARD_A_ID}.webp?v=1783913949`,
          backImageUrl: `/api/card-images/back/0/0/${CARD_A_ID}.webp?v=1783913949`,
          scryfall_uri: 'https://scryfall.com/card/fin/272/balamb-garden',
          x: 50,
          y: 50,
        }, resolve)
      })
      expect(addAck.ok).toBe(true)

      const savedDecksRes = await (await fetch(`${baseUrl}/api/saved-decks`)).json()
      expect(savedDecksRes.decks).toHaveLength(1)
      const savedDeckDetail = await (await fetch(`${baseUrl}/api/saved-decks/${savedDecksRes.decks[0].id}`)).json()
      expect(savedDeckDetail.mainDeck[0].imageUrl).toBe(`/api/card-images/front/1/1/${CARD_B_ID}.webp?v=1783900000`)

      const serialized = tableServer.serializeSeats(socket.id)
      expect(serialized[0].battlefieldCards[0].imageUrl).toBe(`/api/card-images/front/0/0/${CARD_A_ID}.webp?v=1783913949`)
      expect(serialized[0].battlefieldCards[0].backImageUrl).toBe(`/api/card-images/back/0/0/${CARD_A_ID}.webp?v=1783913949`)
    } finally {
      socket.disconnect()
      await tableServer.close()
    }
  })

  it('supports CLI scripts/sync-card-images.mjs status and per-set sync', async () => {
    const dir = makeTempDir()
    const imagesDir = join(dir, 'card-images')
    const { dbPath } = await createSeededCatalog(dir)
    const parsedArgs = parseSyncCardImagesArgs(['--set', 'trk,fin', '--concurrency', '6', '--delay-ms', '10', '--force'])
    expect(parsedArgs.setCodes).toEqual(['trk', 'fin'])
    expect(parsedArgs.concurrency).toBe(6)
    expect(parsedArgs.delayMs).toBe(10)
    expect(parsedArgs.force).toBe(true)

    const logs: string[] = []
    const mockFetch = async () => new Response(SAMPLE_WEBP, {
      status: 200,
      headers: { 'Content-Type': 'image/webp' },
    })

    const statusBefore = await runSyncCardImages({
      dbPath,
      imagesDir,
      setCodes: ['trk'],
      concurrency: 2,
      delayMs: 0,
      force: false,
      statusOnly: true,
      help: false,
    }, { fetchImpl: mockFetch as typeof fetch, log: (line) => logs.push(line) })
    expect(statusBefore.cachedInScope).toBe(0)
    expect(statusBefore.totalInScope).toBe(1)

    const syncResult = await runSyncCardImages({
      dbPath,
      imagesDir,
      setCodes: ['trk'],
      concurrency: 2,
      delayMs: 0,
      force: false,
      statusOnly: false,
      help: false,
    }, { fetchImpl: mockFetch as typeof fetch, log: (line) => logs.push(line) })
    expect(syncResult.downloaded).toBe(1)

    // Pre-seed a manually copied file and confirm status sees both files.
    const manualPath = join(imagesDir, 'front', '2', '2', `${TOKEN_ID}.webp`)
    mkdirSync(dirname(manualPath), { recursive: true })
    writeFileSync(manualPath, SAMPLE_WEBP)

    const statusAfter = await runSyncCardImages({
      dbPath,
      imagesDir,
      setCodes: [],
      concurrency: 2,
      delayMs: 0,
      force: false,
      statusOnly: true,
      help: false,
    }, { fetchImpl: mockFetch as typeof fetch, log: (line) => logs.push(line) })
    expect(statusAfter.cachedTotal).toBe(2)
    expect(statusAfter.totalCatalogImages).toBe(4)
  })

  it('automatically syncs .webp images for newly added cards and cached cards whose image_updated_at changed on catalog refresh', async () => {
    const dir = makeTempDir()
    const imagesDir = join(dir, 'card-images')
    const dbPath = join(dir, 'cards.sqlite')
    const cardB = {
      id: CARD_B_ID,
      name: 'Lightning Bolt',
      lang: 'en',
      games: ['paper'],
      type_line: 'Instant',
      mana_cost: '{R}',
      cmc: 1,
      colors: ['R'],
      oracle_text: 'Lightning Bolt deals 3 damage to any target.',
      scryfall_uri: 'https://scryfall.com/card/trk/101/lightning-bolt',
      set: 'trk',
      rarity: 'common',
      released_at: '2026-05-01',
      image_updated_at: '2026-05-01T00:00:00Z',
      image_uris: {
        grid: `https://cards.scryfall.io/grid/front/1/1/${CARD_B_ID}.webp?1783900000`,
      },
      legalities: { commander: 'legal' },
    }
    const tokenCard = {
      id: TOKEN_ID,
      name: 'Soldier',
      lang: 'en',
      games: ['paper'],
      type_line: 'Token Creature — Soldier',
      colors: ['W'],
      power: '1',
      toughness: '1',
      scryfall_uri: 'https://scryfall.com/card/tfin/1/soldier',
      set: 'tfin',
      rarity: 'common',
      released_at: '2025-06-13',
      image_updated_at: '2025-06-13T00:00:00Z',
      image_uris: {
        grid: `https://cards.scryfall.io/grid/front/2/2/${TOKEN_ID}.webp?1783900001`,
      },
      legalities: { commander: 'not_legal' },
    }
    const cardA = {
      id: CARD_A_ID,
      name: 'Balamb Garden, SeeD Academy // Balamb Garden, Airborne',
      lang: 'en',
      games: ['paper'],
      type_line: 'Land // Artifact — Vehicle',
      scryfall_uri: 'https://scryfall.com/card/fin/272/balamb-garden',
      set: 'fin',
      rarity: 'rare',
      released_at: '2025-06-13',
      image_updated_at: '2026-07-13T03:39:09Z',
      card_faces: [
        {
          name: 'Balamb Garden, SeeD Academy',
          type_line: 'Land',
          oracle_text: '{T}: Add {G} or {U}.',
          image_uris: { grid: `https://cards.scryfall.io/grid/front/0/0/${CARD_A_ID}.webp?1783913949` },
        },
        {
          name: 'Balamb Garden, Airborne',
          type_line: 'Artifact — Vehicle',
          oracle_text: 'Flying',
          power: '5',
          toughness: '4',
          image_uris: { grid: `https://cards.scryfall.io/grid/back/0/0/${CARD_A_ID}.webp?1783913949` },
        },
      ],
      legalities: { commander: 'legal' },
    }

    let currentRows: Array<Record<string, unknown>> = [cardB, tokenCard]
    const catalogFetch = async (url: string) => {
      if (url.endsWith('/bulk-data')) {
        return new Response(JSON.stringify({
          data: [{ type: 'default_cards', jsonl_download_uri: 'https://data.scryfall.io/default-cards.jsonl.gz' }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      const ndjson = currentRows.map((row) => JSON.stringify(row)).join('\n')
      return new Response(gzipSync(Buffer.from(ndjson, 'utf8')), { status: 200 })
    }

    const catalog = await createCardCatalog(dbPath, { fetchImpl: catalogFetch as typeof fetch })
    openCatalogs.push(catalog)
    await catalog.importAll(() => {}, { replaceExisting: true })

    // Pre-cache tokenCard locally (while leaving cardB uncached).
    const tokenPath = join(imagesDir, 'front', '2', '2', `${TOKEN_ID}.webp`)
    mkdirSync(dirname(tokenPath), { recursive: true })
    writeFileSync(tokenPath, SAMPLE_WEBP)

    const fetchedImageUrls: string[] = []
    const sentUserAgents: string[] = []
    const imageFetch = async (url: string, init?: RequestInit) => {
      fetchedImageUrls.push(url)
      const ua = (init?.headers as Record<string, string> | undefined)?.['User-Agent']
      if (ua) sentUserAgents.push(ua)
      const body = url.includes(TOKEN_ID) ? UPDATED_WEBP : SAMPLE_WEBP
      return new Response(body, { status: 200, headers: { 'Content-Type': 'image/webp' } })
    }

    const tableServer = await createTableServer({
      testMode: true,
      cardCatalog: catalog,
      cardImagesDir: imagesDir,
      imageFetchImpl: imageFetch as typeof fetch,
      imageSyncDelayMs: 0,
    })
    const port = await tableServer.listen(0, '127.0.0.1')
    const socket = createClient(`http://127.0.0.1:${port}`, { transports: ['websocket'], reconnection: false, forceNew: true })

    try {
      await new Promise<void>((resolve, reject) => {
        socket.once('connect', () => resolve())
        socket.once('connect_error', reject)
      })

      // Refresh catalog: cardA is newly added; both cardB (uncached) and tokenCard (cached) get new image_updated_at!
      currentRows = [
        { ...cardB, image_updated_at: '2026-12-01T00:00:00Z' },
        { ...tokenCard, image_updated_at: '2026-12-01T00:00:00Z' },
        cardA,
      ]
      const catalogCompletePromise = new Promise<Record<string, unknown>>((resolve) => {
        socket.once('card-catalog-complete', resolve)
      })
      const imagesCompletePromise = new Promise<Record<string, unknown>>((resolve) => {
        socket.once('card-images-complete', resolve)
      })

      const claimAck = await new Promise<{ ok: boolean }>((resolve) => {
        socket.emit('claim-seat', 1, resolve)
      })
      expect(claimAck.ok).toBe(true)

      const ack = await new Promise<{ ok: boolean }>((resolve) => {
        socket.emit('import-card-catalog', { replaceExisting: true }, resolve)
      })
      expect(ack.ok).toBe(true)

      const catalogEvent = await catalogCompletePromise
      expect(catalogEvent).toEqual({
        cardCount: 3,
        addedCardCount: 1,
        updatedImageCardCount: 1,
        autoSyncingImages: true,
      })

      const imagesEvent = await imagesCompletePromise
      expect(imagesEvent.reason).toBe('catalog-refresh')
      expect(imagesEvent.downloaded).toBe(3) // cardA front+back + updated tokenCard
      expect(imagesEvent.failed).toBe(0)
      expect(imagesEvent.cachedCount).toBe(3)

      // Only newly added cardA and cached updated tokenCard were downloaded; uncached cardB was not.
      expect(fetchedImageUrls.some((url) => url.includes(CARD_B_ID))).toBe(false)
      expect(sentUserAgents.every((ua) => ua === SCRYFALL_USER_AGENT)).toBe(true)
      expect(readFileSync(tokenPath)).toEqual(UPDATED_WEBP)
      expect(tableServer.cardImageStore.hasImage('front', CARD_A_ID)).toBe(true)
      expect(tableServer.cardImageStore.hasImage('back', CARD_A_ID)).toBe(true)
      expect(tableServer.cardImageStore.hasImage('front', CARD_B_ID)).toBe(false)
    } finally {
      socket.disconnect()
      await tableServer.close()
    }
  })
})
