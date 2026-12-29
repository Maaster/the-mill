// @vitest-environment jsdom
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BASE_SECURITY_HEADERS, createSiteAuth } from '../server/app/site-auth.mjs'
import { createHttpRequestHandler } from '../server/app/http-routes.mjs'
import { bootstrapServerExternalData, ensureCompRulesFile } from '../server/bootstrap-external-data.mjs'
import { isValidCardImageUrl, SCRYFALL_CARD_BACK_URL } from '../server/decks/card-images.mjs'
import { buildNameTypeCacheFromRows } from '../server/engine/card-name-filters.mjs'
import { players, sanitizeCardImageUrl } from '../src/domain/card-lookup.ts'
import { mountHomescreen } from '../src/features/homescreen.ts'
import { CARD_BACK_FALLBACK_URL, handleCardBackImageError } from '../src/ui/browser-ux-guards.ts'
import { renderShellDrawersTemplate } from '../src/ui/shell-drawers-template.ts'

const REQUIRED_NOTICE_PHRASES = [
  'The Mill is unofficial Fan Content permitted under the',
  'Fan Content Policy',
  'Not approved/endorsed by Wizards.',
  'Portions of the materials used are property of Wizards of the Coast.',
  'Wizards of the Coast LLC.',
]

describe('WOTC Fan Content Policy pragmatic compliance', () => {
  it('removes bundled WOTC card-back.webp from public/ while shipping trademark-free fallback & brand assets', () => {
    const publicDir = join(process.cwd(), 'public')
    expect(existsSync(join(publicDir, 'card-back.webp'))).toBe(false)
    expect(existsSync(join(publicDir, 'card-back-fallback.svg'))).toBe(true)
    expect(existsSync(join(publicDir, 'the-mill-logo.png'))).toBe(true)
    expect(existsSync(join(publicDir, 'og-image.png'))).toBe(true)

    const fallbackSvg = readFileSync(join(publicDir, 'card-back-fallback.svg'), 'utf8')
    expect(fallbackSvg).not.toMatch(/deckmaster|magic:\s*the\s*gathering/i)
  })

  it('hotlinks /card-back.webp via 302 redirect to backs.scryfall.io and permits backs.scryfall.io in CSP and sanitizers', async () => {
    expect(BASE_SECURITY_HEADERS['Content-Security-Policy']).toContain('https://backs.scryfall.io')
    expect(sanitizeCardImageUrl(SCRYFALL_CARD_BACK_URL)).toBe(SCRYFALL_CARD_BACK_URL)
    expect(isValidCardImageUrl(SCRYFALL_CARD_BACK_URL)).toBe(true)

    const handler = createHttpRequestHandler({
      backendVersion: '1.5.5',
      testMode: true,
      staticDir: join(process.cwd(), 'public'),
      savedDecks: [],
      playerProfiles: [],
      withLocalImages: (v: unknown) => v,
    })

    let statusCode = 0
    let headers: Record<string, string> = {}
    const req: any = { method: 'GET', url: '/card-back.webp', headers: { host: 'localhost:3001' } }
    const res: any = {
      headersSent: false,
      writableEnded: false,
      writeHead(code: number, hdrs: Record<string, string>) {
        statusCode = code
        headers = hdrs
        this.headersSent = true
        return this
      },
      end() {
        this.writableEnded = true
      },
    }

    await handler(req, res)
    expect(statusCode).toBe(302)
    expect(headers.Location).toBe(SCRYFALL_CARD_BACK_URL)
    expect(headers['Content-Security-Policy']).toContain('https://backs.scryfall.io')
  })

  it('falls back to /card-back-fallback.svg when a card-back image fails to load offline', () => {
    const img = document.createElement('img')
    img.setAttribute('src', '/card-back.webp')
    handleCardBackImageError({ target: img } as unknown as Event)
    expect(img.getAttribute('src')).toBe(CARD_BACK_FALLBACK_URL)

    // Calling again on the fallback URL is a no-op (no infinite loop).
    handleCardBackImageError({ target: img } as unknown as Event)
    expect(img.getAttribute('src')).toBe(CARD_BACK_FALLBACK_URL)
  })

  it('renders the required WOTC Fan Content Policy notice across Homescreen, Table drawer, /login, and README', async () => {
    document.body.innerHTML = '<div id="app"></div>'
    const handle = mountHomescreen({ onOpenTable: () => {} })
    const homeNotice = document.querySelector('[data-testid="fan-content-notice"]')?.textContent ?? ''
    for (const phrase of REQUIRED_NOTICE_PHRASES) {
      expect(homeNotice).toContain(phrase)
    }
    handle.destroy()

    const drawersHtml = renderShellDrawersTemplate(players)
    for (const phrase of REQUIRED_NOTICE_PHRASES) {
      expect(drawersHtml).toContain(phrase)
    }

    const siteAuth = createSiteAuth({ sitePassword: 'secret-table-password' })
    let renderedLogin = ''
    siteAuth.serveLoginPage(
      { method: 'GET', url: '/login', headers: { host: 'localhost:3001', accept: 'text/html' } },
      {
        writeHead() { return this },
        end(chunk?: string) { renderedLogin = String(chunk ?? '') },
      },
      '/',
    )
    for (const phrase of REQUIRED_NOTICE_PHRASES) {
      expect(renderedLogin).toContain(phrase)
    }

    const readme = readFileSync(join(process.cwd(), 'README.md'), 'utf8').replace(/\*\*/g, '')
    for (const phrase of REQUIRED_NOTICE_PHRASES) {
      expect(readme).toContain(phrase)
    }

    const licensePath = join(process.cwd(), 'LICENSE')
    expect(existsSync(licensePath)).toBe(true)
    const licenseText = readFileSync(licensePath, 'utf8').replace(/\s+/g, ' ')
    for (const phrase of REQUIRED_NOTICE_PHRASES) {
      expect(licenseText).toContain(phrase)
    }
    expect(licenseText).toContain('MIT License')
  })

  it('excludes cards.sqlite.gz and MagicCompRules.txt from Git and Docker builds while bootstrapping them on first startup', async () => {
    const gitignore = readFileSync(join(process.cwd(), '.gitignore'), 'utf8')
    expect(gitignore).not.toContain('!/data/cards.sqlite.gz')
    expect(gitignore).toContain('docs/reference/MagicCompRules.txt')

    const dockerfile = readFileSync(join(process.cwd(), 'Dockerfile'), 'utf8')
    expect(dockerfile).not.toContain('cards.sqlite.gz')
    expect(dockerfile).not.toContain('MagicCompRules.txt')
    expect(dockerfile).toContain('cr-metadata.json')

    const tempDir = mkdtempSync(join(tmpdir(), 'mill-bootstrap-'))
    try {
      const crPath = join(tempDir, 'MagicCompRules.txt')
      const metaPath = join(tempDir, 'cr-metadata.json')
      writeFileSync(metaPath, JSON.stringify({
        sourceUrl: 'https://media.wizards.com/2026/downloads/MagicCompRules%2020261106.txt',
      }))

      const fakeCrBody = `Magic: The Gathering Comprehensive Rules\n\nThese rules are effective as of November 6, 2026.\n\n${'100.1. Rule text.\n'.repeat(800)}`
      let importedCalls = 0
      let catalogReady = false
      const stubCatalog = {
        getStatus: () => ({ ready: catalogReady, cardCount: catalogReady ? 32681 : 0 }),
        isImporting: () => false,
        async importAll(onProgress?: (n: number) => void) {
          importedCalls += 1
          onProgress?.(1000)
          catalogReady = true
          return 32681
        },
      }
      const emitted: Array<[string, unknown]> = []
      const stubIo = {
        emit(event: string, payload: unknown) {
          emitted.push([event, payload])
        },
      }
      const mockFetch = async (url: string) => ({
        ok: true,
        status: 200,
        text: async () => `Source: ${url}\n${fakeCrBody}`,
      })

      const firstRun = bootstrapServerExternalData({
        cardCatalog: stubCatalog,
        crPath,
        metadataPath: metaPath,
        io: stubIo,
        fetchImpl: mockFetch as any,
        logger: { log() {}, warn() {} },
      })
      const [catRes, crRes] = await firstRun.done
      expect(catRes).toEqual({ bootstrapped: true, cardCount: 32681 })
      expect(crRes.downloaded).toBe(true)
      expect(existsSync(crPath)).toBe(true)
      expect(importedCalls).toBe(1)
      expect(emitted.map((e) => e[0])).toEqual(['card-catalog-progress', 'card-catalog-complete'])

      // Second boot when both exist is a no-op (zero network calls).
      const secondCr = await ensureCompRulesFile({
        crPath,
        metadataPath: metaPath,
        fetchImpl: (async () => {
          throw new Error('Should not fetch when MagicCompRules.txt already exists')
        }) as any,
      })
      expect(secondCr.downloaded).toBe(false)

      const secondRun = bootstrapServerExternalData({
        cardCatalog: stubCatalog,
        crPath,
        metadataPath: metaPath,
        fetchImpl: (async () => {
          throw new Error('Should not fetch on second startup')
        }) as any,
        logger: { log() {}, warn() {} },
      })
      const [catRes2, crRes2] = await secondRun.done
      expect(catRes2.bootstrapped).toBe(false)
      expect(crRes2.downloaded).toBe(false)
      expect(importedCalls).toBe(1)
    } finally {
      rmSync(tempDir, { recursive: true, force: true })
    }
  })

  it('ignores Art Series (Card // Card) and Jumpstart theme (Card) rows when building chooseCardName type cache from fresh Scryfall imports', () => {
    const cache = buildNameTypeCacheFromRows([
      { name: 'Island // Island', type_line: 'Card // Card' },
      { name: 'Sol Ring // Sol Ring', type_line: 'Card // Card' },
      { name: 'Cunning', type_line: 'Card' },
      { name: 'Island', type_line: 'Basic Land — Island' },
      { name: 'Sol Ring', type_line: 'Artifact' },
      { name: 'Cunning', type_line: 'Enchantment — Aura' },
    ])
    expect(cache.get('island')?.typeLine).toBe('Basic Land — Island')
    expect(cache.get('sol ring')?.typeLine).toBe('Artifact')
    expect(cache.get('cunning')?.typeLine).toBe('Enchantment — Aura')
  })
})
