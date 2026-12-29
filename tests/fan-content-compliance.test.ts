// @vitest-environment jsdom
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BASE_SECURITY_HEADERS, createSiteAuth } from '../server/app/site-auth.mjs'
import { createHttpRequestHandler } from '../server/app/http-routes.mjs'
import { isValidCardImageUrl, SCRYFALL_CARD_BACK_URL } from '../server/decks/card-images.mjs'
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
})
