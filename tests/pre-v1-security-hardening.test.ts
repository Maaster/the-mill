import { afterEach, describe, expect, it } from 'vitest'
import { io as createSocketClient, type Socket as ClientSocket } from 'socket.io-client'
import { createTableServer } from '../server.mjs'
import { resolveAllowedOrigin } from '../server/app/http-routes.mjs'
import { readBoundedResponseBuffer } from '../server/app/site-auth.mjs'
import { createTableManager } from '../server/app/table-manager.mjs'
import { saveSavedDeck } from '../server/decks/saved-decks.mjs'
import { resolveJudgeConfig } from '../server/judge/llm-client.mjs'
import { isValidSpawnedCard } from '../server/table/card-validation.mjs'
import { upsertPlayerProfile } from '../server/table/player-profiles.mjs'
import { copyCardToBattlefield } from '../server/table/sandbox-permanent-mutations.mjs'
import { escapeHtml, sanitizeCardImageUrl } from '../src/domain/card-lookup.ts'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const stubCardCatalog = {
  getStatus: () => ({ ready: false, cardCount: 0, importedAt: null }),
  isImporting: () => false,
  findPlayableCardByName: () => null,
}

const stubCardImageStore = {
  getStatus: () => ({ enabled: true, cachedCount: 0, syncing: false, imagesDir: '/secret/host/path/card-images' }),
  handleHttpRequest: () => false,
  resolveCardImagesInValue: <T>(value: T): T => value,
  cancelSync: () => {},
}

describe('Pre-v1.0 Security Hardening & SITE_PASSWORD Login Gate (v1.0.0)', () => {
  let server: Awaited<ReturnType<typeof createTableServer>> | null = null
  const sockets: ClientSocket[] = []
  const tempDirs: string[] = []

  afterEach(async () => {
    for (const sock of sockets.splice(0)) {
      sock.disconnect()
    }
    if (server) {
      await server.close()
      server = null
    }
    for (const dir of tempDirs.splice(0)) {
      try {
        rmSync(dir, { recursive: true, force: true })
      } catch {
        // Ignore Windows temp cleanup race
      }
    }
  })

  async function bootServer(extraOptions: Record<string, any> = {}) {
    server = await createTableServer({
      port: 0,
      host: '127.0.0.1',
      testMode: true,
      persistState: false,
      loadSavedTableState: false,
      loadSavedDecksFromDisk: false,
      persistSavedDecks: false,
      loadSavedPlayersFromDisk: false,
      persistPlayers: false,
      cardCatalog: stubCardCatalog,
      cardImageStore: stubCardImageStore,
      ...extraOptions,
    })
    const port = await server.listen(0, '127.0.0.1')
    return `http://127.0.0.1:${port}`
  }

  function connectSocket(
    baseUrl: string,
    extraHeaders: Record<string, string> = {},
    auth?: Record<string, unknown>,
  ): Promise<ClientSocket> {
    return new Promise((resolvePromise, rejectPromise) => {
      const client = createSocketClient(baseUrl, {
        transports: ['polling', 'websocket'],
        reconnection: false,
        extraHeaders,
        ...(auth ? { auth } : {}),
      })
      sockets.push(client)
      client.once('connect', () => resolvePromise(client))
      client.once('connect_error', (err) => rejectPromise(err))
    })
  }

  function emitAck<T = any>(client: ClientSocket, event: string, payload?: unknown): Promise<T> {
    return new Promise((resolvePromise) => {
      if (payload === undefined) {
        client.emit(event, (res: T) => resolvePromise(res))
      } else {
        client.emit(event, payload, (res: T) => resolvePromise(res))
      }
    })
  }

  it('enforces SITE_PASSWORD across HTML routes, /api/* endpoints, brute-force lockout, and Socket.IO handshakes', async () => {
    const baseUrl = await bootServer({ sitePassword: 'friends-secret-pw' })

    // 1. Unauthenticated browser visit renders self-contained login page with security headers
    const pageRes = await fetch(`${baseUrl}/table/friday-commander`)
    expect(pageRes.status).toBe(200)
    expect(pageRes.headers.get('x-content-type-options')).toBe('nosniff')
    expect(pageRes.headers.get('x-frame-options')).toBe('DENY')
    expect(pageRes.headers.get('referrer-policy')).toBe('no-referrer')
    expect(pageRes.headers.get('content-security-policy')).toContain("script-src 'self'")
    const html = await pageRes.text()
    expect(html).toContain('Enter the table password to continue')
    expect(html).toContain('value="/table/friday-commander"')

    // 2. Unauthenticated API calls return 401 (while /api/auth/status remains accessible)
    const statusBefore = await (await fetch(`${baseUrl}/api/auth/status`)).json()
    expect(statusBefore).toEqual({ ok: true, passwordProtected: true, authenticated: false })

    const unauthTables = await fetch(`${baseUrl}/api/tables`)
    expect(unauthTables.status).toBe(401)

    // 3. Unauthenticated Socket.IO connection (and forged internal AI token) is rejected with authentication-required
    await expect(connectSocket(baseUrl)).rejects.toThrow('authentication-required')
    await expect(
      connectSocket(baseUrl, {}, { internalAiToken: '0'.repeat(64) }),
    ).rejects.toThrow('authentication-required')

    // 4. Wrong password attempts fail with 401 and lock out after 5 failed attempts (429)
    for (let i = 0; i < 5; i += 1) {
      const badRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.99' },
        body: JSON.stringify({ password: `wrong-${i}` }),
      })
      expect(badRes.status).toBe(401)
    }
    const lockedRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.99' },
      body: JSON.stringify({ password: 'friends-secret-pw' }),
    })
    expect(lockedRes.status).toBe(429)
    expect(Number(lockedRes.headers.get('retry-after'))).toBeGreaterThanOrEqual(1)

    // 5. Correct password from unblocked IP issues HttpOnly (+ Secure behind HTTPS proxy) cookie
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '198.51.100.12',
        'X-Forwarded-Proto': 'https',
      },
      body: JSON.stringify({ password: 'friends-secret-pw', next: '/table/friday-commander' }),
    })
    expect(loginRes.status).toBe(200)
    const setCookie = loginRes.headers.get('set-cookie') ?? ''
    expect(setCookie).toContain('the_mill_auth=')
    expect(setCookie).toContain('HttpOnly')
    expect(setCookie).toContain('SameSite=Lax')
    expect(setCookie).toContain('Secure')
    const loginJson = await loginRes.json()
    expect(loginJson).toEqual({ ok: true, redirectTo: '/table/friday-commander' })

    const cookiePair = setCookie.split(';')[0]

    // 6. Authenticated cookie unlocks /api/* (and /api/card-images/status hides host imagesDir) and Socket.IO!
    const imgStatusRes = await fetch(`${baseUrl}/api/card-images/status`, {
      headers: { Cookie: cookiePair },
    })
    expect(imgStatusRes.status).toBe(200)
    const imgStatus = await imgStatusRes.json()
    expect(imgStatus.imagesDir).toBeUndefined()
    expect(imgStatus.enabled).toBe(true)

    const authedSocket = await connectSocket(baseUrl, { Cookie: cookiePair })
    const tablesAck = await emitAck(authedSocket, 'list-tables')
    expect(tablesAck.ok).toBe(true)

    // 7. Logout clears cookie
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: cookiePair },
    })
    expect(logoutRes.status).toBe(200)
    expect(logoutRes.headers.get('set-cookie')).toContain('Max-Age=0')
  })

  it('requires unanimous vote to reset-board when 2+ humans are connected, while resetting solo play immediately', async () => {
    const baseUrl = await bootServer({ enableResetVote: true })
    const p1 = await connectSocket(baseUrl)
    const p2 = await connectSocket(baseUrl)

    expect((await emitAck(p1, 'join-table', { tableId: 'default' })).ok).toBe(true)
    expect((await emitAck(p2, 'join-table', { tableId: 'default' })).ok).toBe(true)

    // Solo player seated -> immediate reset without vote
    expect((await emitAck(p1, 'claim-seat', { seatId: 1, playerName: 'Alice' })).ok).toBe(true)
    const soloReset = await emitAck(p1, 'reset-board')
    expect(soloReset).toEqual({ ok: true, votePending: false })

    // Re-claim 2 human seats -> reset-board initiates vote
    expect((await emitAck(p1, 'claim-seat', { seatId: 1, playerName: 'Alice' })).ok).toBe(true)
    expect((await emitAck(p2, 'claim-seat', { seatId: 2, playerName: 'Bob' })).ok).toBe(true)

    const voteReqPromise = new Promise<any>((resolvePromise) => {
      p2.once('reset-board-vote-requested', (payload) => resolvePromise(payload))
    })
    const voteInit = await emitAck(p1, 'reset-board')
    expect(voteInit.ok).toBe(true)
    expect(voteInit.votePending).toBe(true)
    const voteReq = await voteReqPromise
    expect(voteReq.initiatorName).toBe('Alice')
    expect(voteReq.requiredCount).toBe(2)

    // Bob declines -> reset cancelled, seats remain occupied
    const declineResolvedPromise = new Promise<any>((resolvePromise) => {
      p1.once('reset-board-vote-resolved', (payload) => resolvePromise(payload))
    })
    const declineRes = await emitAck(p2, 'respond-reset-board-vote', {
      voteId: voteReq.voteId,
      approve: false,
    })
    expect(declineRes).toEqual({ ok: true, approved: false })
    const declineEvent = await declineResolvedPromise
    expect(declineEvent.approved).toBe(false)
    expect(declineEvent.declinedByName).toBe('Bob')

    // Second vote: Bob approves -> board resets!
    const voteReq2Promise = new Promise<any>((resolvePromise) => {
      p2.once('reset-board-vote-requested', (payload) => resolvePromise(payload))
    })
    const voteInit2 = await emitAck(p1, 'reset-board')
    expect(voteInit2.votePending).toBe(true)
    const voteReq2 = await voteReq2Promise

    const boardResetPromise = new Promise<void>((resolvePromise) => {
      p1.once('board-reset', () => resolvePromise())
    })
    const approveRes = await emitAck(p2, 'respond-reset-board-vote', {
      voteId: voteReq2.voteId,
      approve: true,
    })
    expect(approveRes).toEqual({ ok: true, approved: true, votePending: false })
    await boardResetPromise
  })

  it('enforces CORS scheme & ALLOWED_ORIGINS precedence, resource bounds, URL allowlist, and OPENAI_API_KEY fallback', async () => {
    // H-6: ALLOWED_ORIGINS takes precedence over matching Host, and HTTPS blocks http:// downgrade
    const httpsForwardedReq = {
      headers: { host: 'mill.example.com', 'x-forwarded-proto': 'https' },
    }
    expect(resolveAllowedOrigin('http://mill.example.com', httpsForwardedReq, { NODE_ENV: 'production' })).toBeNull()
    expect(resolveAllowedOrigin('https://mill.example.com', httpsForwardedReq, { NODE_ENV: 'production' }))
      .toBe('https://mill.example.com')
    expect(
      resolveAllowedOrigin(
        'http://mill.example.com',
        { headers: { host: 'mill.example.com' } },
        { NODE_ENV: 'production', ALLOWED_ORIGINS: 'https://mill.example.com' },
      ),
    ).toBeNull()

    // L-1 & H-4: Windows reserved device names rejected in TableManager
    const dir = mkdtempSync(join(tmpdir(), 'mill-sec-tm-'))
    tempDirs.push(dir)
    const tm = createTableManager({
      tablesDir: dir,
      backendVersion: '1.0.0',
      testMode: true,
      persistState: false,
      loadSavedTableState: false,
      persistSavedDecks: false,
      persistPlayers: false,
      defaultAutoPassEnabled: false,
      cardCatalog: stubCardCatalog,
      cardImageStore: stubCardImageStore,
      savedDecks: [],
      playerProfiles: [],
    })
    for (const reserved of ['CON', 'nul', 'Aux', 'COM1', 'lpt9']) {
      expect(tm.createTable({ id: reserved }).ok).toBe(false)
    }
    tm.closeAll()

    // H-4: Spawned/copied card oracle_text & 500-card battlefield bounds
    const validCard = {
      name: 'Grizzly Bears',
      type_line: 'Creature — Bear',
      cmc: 2,
      mana_cost: '{1}{G}',
      imageUrl: 'https://cards.scryfall.io/grid/front/1/2/12345678-1234-1234-1234-123456789abc.webp',
      scryfall_uri: 'https://scryfall.com/card/10e/268/grizzly-bears',
      oracle_text: 'A'.repeat(10001),
    }
    expect(isValidSpawnedCard(validCard)).toBe(false)
    expect(isValidSpawnedCard({ ...validCard, oracle_text: 'Bear.' })).toBe(true)

    const fullSeat: any = { id: 1, battlefieldCards: Array.from({ length: 500 }, (_, i) => ({ id: `c-${i}` })) }
    expect(
      copyCardToBattlefield([fullSeat], {
        card: { ...validCard, oracle_text: '' },
        targetSeatId: 1,
        x: 50,
        y: 50,
      }).ok,
    ).toBe(false)

    // H-4: savedDecks & playerProfiles caps (500)
    const decks: any[] = []
    for (let i = 0; i < 505; i += 1) {
      saveSavedDeck('', decks, {
        id: `d-${i}`,
        name: `Deck ${i}`,
        mainDeck: [],
        commanderCards: [],
        sideboard: [],
        updatedAt: `2026-12-22T00:00:${String(i).padStart(4, '0')}Z`,
      }, { persist: false })
    }
    expect(decks.length).toBe(500)

    const profiles: any[] = []
    for (let i = 0; i < 505; i += 1) {
      upsertPlayerProfile('', profiles, `Player ${i}`, { persist: false })
    }
    expect(profiles.length).toBe(500)

    // M-2 & L-1: Client image URL sanitizer & escapeHtml non-string safety
    expect(sanitizeCardImageUrl('https://cards.scryfall.io/grid/front/a/b/abc.webp'))
      .toBe('https://cards.scryfall.io/grid/front/a/b/abc.webp')
    expect(sanitizeCardImageUrl('/api/card-images/front/a/b/abc.webp'))
      .toBe('/api/card-images/front/a/b/abc.webp')
    expect(sanitizeCardImageUrl('https://tracker.evil.example/pixel.png')).toBe('/card-back.webp')
    expect(sanitizeCardImageUrl('/api/auth/logout')).toBe('/card-back.webp')
    expect(sanitizeCardImageUrl('javascript:alert(1)')).toBe('/card-back.webp')
    expect(escapeHtml(42)).toBe('42')
    expect(escapeHtml(null)).toBe('')

    // M-5: OPENAI_API_KEY fallback & bounded response buffer
    const cfg = resolveJudgeConfig({}, { OPENAI_API_KEY: 'sk-test-openai-key' })
    expect(cfg.configured).toBe(true)
    expect(cfg.apiKey).toBe('sk-test-openai-key')

    const hugeResp = new Response(new Uint8Array(2048))
    await expect(readBoundedResponseBuffer(hugeResp, 1024)).rejects.toThrow(/exceeds maximum allowed size/)
  })

  it('allows internal loopback AI opponent connections when SITE_PASSWORD is enabled', async () => {
    const baseUrl = await bootServer({ sitePassword: 'friends-secret-pw' })
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'friends-secret-pw' }),
    })
    expect(loginRes.status).toBe(200)
    const cookiePair = (loginRes.headers.get('set-cookie') ?? '').split(';')[0]

    const human = await connectSocket(baseUrl, { Cookie: cookiePair })
    expect((await emitAck(human, 'claim-seat', 1)).ok).toBe(true)

    const aiRes = await emitAck(human, 'add-ai-seat', { seatId: 2, deckSource: 'random' })
    expect(aiRes.ok).toBe(true)
    expect(aiRes.seatId).toBe(2)
  })
})
