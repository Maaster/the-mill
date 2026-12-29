import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { io as createSocketClient } from 'socket.io-client'
import { createTableServer } from '../server.mjs'
import {
  buildCorsHeaders,
  isAllowedCorsOrigin,
  resolveAllowedOrigin,
} from '../server/app/http-routes.mjs'

const REPO_ROOT = resolve(import.meta.dirname, '..')

const stubCardCatalog = {
  getStatus: () => ({ ready: false, totalCards: 0, source: 'test' }),
  isImporting: () => false,
}

const stubCardImageStore = {
  getStatus: () => ({ ready: false, cachedCount: 0, syncing: false }),
  handleHttpRequest: () => false,
  resolveCardImagesInValue: <T>(value: T): T => value,
  cancelSync: () => {},
}

describe('Remediation B — CORS helpers', () => {
  it('allows same-origin requests in both dev and production', () => {
    const req = { headers: { host: 'table.example.com:3001' } }
    expect(resolveAllowedOrigin('https://table.example.com:3001', req, { NODE_ENV: 'production' }))
      .toBe('https://table.example.com:3001')
    expect(resolveAllowedOrigin('http://table.example.com:3001', req, { NODE_ENV: 'development' }))
      .toBe('http://table.example.com:3001')
  })

  it('allows requests without an Origin header and omits Access-Control-Allow-Origin', () => {
    const req = { headers: { host: 'table.example.com' } }
    expect(isAllowedCorsOrigin(undefined, req, { NODE_ENV: 'production' })).toBe(true)
    expect(buildCorsHeaders(req, { NODE_ENV: 'production' })).toEqual({})
  })

  it('allows localhost Vite origins in dev when ALLOWED_ORIGINS is unset', () => {
    const req = { headers: { host: '127.0.0.1:3001' } }
    const devEnv = { NODE_ENV: 'development' }

    expect(resolveAllowedOrigin('http://localhost:5173', req, devEnv)).toBe('http://localhost:5173')
    expect(resolveAllowedOrigin('http://127.0.0.1:5173', req, devEnv)).toBe('http://127.0.0.1:5173')
    expect(resolveAllowedOrigin('http://localhost:4173', req, devEnv)).toBe('http://localhost:4173')
    expect(resolveAllowedOrigin('https://evil.example', req, devEnv)).toBeNull()
    expect(resolveAllowedOrigin('http://localhost.evil.example:5173', req, devEnv)).toBeNull()
  })

  it('rejects cross-origin and localhost Vite origins in production unless listed in ALLOWED_ORIGINS', () => {
    const req = { headers: { host: 'table.example.com' } }
    const prodEnv = { NODE_ENV: 'production' }

    expect(resolveAllowedOrigin('http://localhost:5173', req, prodEnv)).toBeNull()
    expect(resolveAllowedOrigin('https://evil.example', req, prodEnv)).toBeNull()
    expect(isAllowedCorsOrigin('https://evil.example', req, prodEnv)).toBe(false)
    expect(buildCorsHeaders({ headers: { host: 'table.example.com', origin: 'https://evil.example' } }, prodEnv))
      .toEqual({})
  })

  it('honors comma-separated ALLOWED_ORIGINS override and echoes exact origin with Vary: Origin', () => {
    const env = {
      NODE_ENV: 'production',
      ALLOWED_ORIGINS: 'https://app.example.com, https://staging.example.com/',
    }
    const allowedReq = { headers: { host: 'api.example.com', origin: 'https://staging.example.com' } }
    const disallowedReq = { headers: { host: 'api.example.com', origin: 'https://other.example.com' } }

    const headers = buildCorsHeaders(allowedReq, env)
    expect(headers['Access-Control-Allow-Origin']).toBe('https://staging.example.com')
    expect(headers['Access-Control-Allow-Origin']).not.toBe('*')
    expect(headers.Vary).toBe('Origin')
    expect(buildCorsHeaders(disallowedReq, env)).toEqual({})
  })
})

describe('Remediation B — HTTP and Socket.IO CORS enforcement', () => {
  const originalNodeEnv = process.env.NODE_ENV
  const originalAllowedOrigins = process.env.ALLOWED_ORIGINS
  let server: Awaited<ReturnType<typeof createTableServer>> | null = null

  afterEach(async () => {
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = originalNodeEnv

    if (originalAllowedOrigins === undefined) delete process.env.ALLOWED_ORIGINS
    else process.env.ALLOWED_ORIGINS = originalAllowedOrigins

    if (server) {
      await server.close()
      server = null
    }
  })

  async function startTestServer() {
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
    })
    const port = await server.listen(0, '127.0.0.1')
    return `http://127.0.0.1:${port}`
  }

  it('sets echoed Origin and Vary: Origin for allowed origins and omits them for disallowed origins', async () => {
    const baseUrl = await startTestServer()

    // 1. Same-origin request
    process.env.NODE_ENV = 'production'
    delete process.env.ALLOWED_ORIGINS
    const sameOriginRes = await fetch(`${baseUrl}/api/version`, {
      headers: { Origin: baseUrl },
    })
    expect(sameOriginRes.status).toBe(200)
    expect(sameOriginRes.headers.get('access-control-allow-origin')).toBe(baseUrl)
    expect(sameOriginRes.headers.get('vary')).toBe('Origin')

    // 2. Disallowed cross-origin in production mode
    const prodBlockedRes = await fetch(`${baseUrl}/api/version`, {
      headers: { Origin: 'https://evil.example' },
    })
    expect(prodBlockedRes.status).toBe(200)
    expect(prodBlockedRes.headers.get('access-control-allow-origin')).toBeNull()

    // 3. Disallowed Vite origin in production mode
    const prodViteRes = await fetch(`${baseUrl}/api/version`, {
      headers: { Origin: 'http://localhost:5173' },
    })
    expect(prodViteRes.headers.get('access-control-allow-origin')).toBeNull()

    // 4. Dev Vite origin allowed in non-production mode
    process.env.NODE_ENV = 'development'
    const devViteRes = await fetch(`${baseUrl}/api/version`, {
      headers: { Origin: 'http://localhost:5173' },
    })
    expect(devViteRes.headers.get('access-control-allow-origin')).toBe('http://localhost:5173')
    expect(devViteRes.headers.get('vary')).toBe('Origin')

    // 5. ALLOWED_ORIGINS override in production mode (GET, OPTIONS, and boardstate export)
    process.env.NODE_ENV = 'production'
    process.env.ALLOWED_ORIGINS = 'https://trusted.example'
    const overrideRes = await fetch(`${baseUrl}/api/version`, {
      headers: { Origin: 'https://trusted.example' },
    })
    expect(overrideRes.headers.get('access-control-allow-origin')).toBe('https://trusted.example')
    expect(overrideRes.headers.get('vary')).toBe('Origin')

    const preflightAllowed = await fetch(`${baseUrl}/api/version`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://trusted.example' },
    })
    expect(preflightAllowed.status).toBe(204)
    expect(preflightAllowed.headers.get('access-control-allow-origin')).toBe('https://trusted.example')
    expect(preflightAllowed.headers.get('vary')).toBe('Origin')

    const preflightBlocked = await fetch(`${baseUrl}/api/version`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example' },
    })
    expect(preflightBlocked.status).toBe(204)
    expect(preflightBlocked.headers.get('access-control-allow-origin')).toBeNull()

    const exportBlocked = await fetch(`${baseUrl}/api/boardstate/export`, {
      headers: { Origin: 'https://evil.example' },
    })
    expect(exportBlocked.status).toBe(200)
    expect(exportBlocked.headers.get('access-control-allow-origin')).toBeNull()
  })

  it('rejects disallowed Socket.IO cross-origin connections in production and allows permitted origins', async () => {
    const baseUrl = await startTestServer()
    process.env.NODE_ENV = 'production'
    process.env.ALLOWED_ORIGINS = 'https://trusted.example'

    // Disallowed origin should be rejected
    const blockedResult = await new Promise<'connected' | 'error'>((resolvePromise) => {
      const client = createSocketClient(baseUrl, {
        transports: ['polling'],
        reconnection: false,
        extraHeaders: { Origin: 'https://evil.example' },
      })
      client.once('connect', () => {
        client.close()
        resolvePromise('connected')
      })
      client.once('connect_error', () => {
        client.close()
        resolvePromise('error')
      })
    })
    expect(blockedResult).toBe('error')

    // Allowed origin should connect
    const allowedResult = await new Promise<'connected' | 'error'>((resolvePromise) => {
      const client = createSocketClient(baseUrl, {
        transports: ['polling'],
        reconnection: false,
        extraHeaders: { Origin: 'https://trusted.example' },
      })
      client.once('connect', () => {
        client.close()
        resolvePromise('connected')
      })
      client.once('connect_error', () => {
        client.close()
        resolvePromise('error')
      })
    })
    expect(allowedResult).toBe('connected')
  })
})

describe('Remediation B — .dockerignore, .gitignore, and .env.example', () => {
  it('.dockerignore excludes sensitive/dev paths and bundled WOTC data while preserving cr-metadata.json', () => {
    const content = readFileSync(resolve(REPO_ROOT, '.dockerignore'), 'utf8')
    const lines = content.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)

    expect(lines).toContain('.env')
    expect(lines).toContain('.env.*')
    expect(lines).toContain('tests')
    expect(lines).toContain('e2e')
    expect(lines).toContain('data/*')
    expect(lines).not.toContain('!data/cards.sqlite.gz')
    expect(lines).toContain('docs/*')
    expect(lines).not.toContain('!docs/reference/MagicCompRules.txt')
    expect(lines).toContain('!docs/reference/cr-metadata.json')
    expect(lines).toContain('.claude')
    expect(lines).toContain('test-results')
    expect(lines.indexOf('docs/*')).toBeLessThan(lines.indexOf('!docs/reference/cr-metadata.json'))
  })

  it('.gitignore ignores .env.*, un-ignores .env.example, ignores /.claude/, and preserves local notes', () => {
    const content = readFileSync(resolve(REPO_ROOT, '.gitignore'), 'utf8')
    const lines = content.split(/\r?\n/).map((line) => line.trim())

    expect(lines).toContain('.env.*')
    expect(lines).toContain('!.env.example')
    expect(lines).toContain('/.claude/')
    expect(lines).toContain('# Local scratchpad notes')
    expect(lines).toContain('docs/openProblems.md')
  })

  it('.env.example exists and documents key environment variables', () => {
    const envExamplePath = resolve(REPO_ROOT, '.env.example')
    expect(existsSync(envExamplePath)).toBe(true)

    const content = readFileSync(envExamplePath, 'utf8')
    for (const key of [
      'SOCKET_PORT',
      'NODE_ENV',
      'ALLOWED_ORIGINS',
      'TABLE_STATE_PATH',
      'CARD_DATABASE_PATH',
      'SAVED_DECKS_PATH',
      'JUDGE_API_KEY',
      'GEMINI_API_KEY',
    ]) {
      expect(content).toContain(key)
    }
  })
})
