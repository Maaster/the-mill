import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { renderAppShell } from '../src/app-shell.ts'
import {
  AUTO_PASS_STORAGE_KEY,
  PLAYER_NAME_STORAGE_KEY,
  SEAT_RESUME_TOKEN_KEY,
} from '../src/state/table-store.ts'
import { FRONTEND_BUILD_DATE, FRONTEND_VERSION } from '../src/version.ts'

const repoRoot = resolve(import.meta.dirname, '..')

describe('The Mill branding & logo (#388)', () => {
  it('uses The Mill title and cropped Millstone artwork favicon in index.html', () => {
    const html = readFileSync(resolve(repoRoot, 'index.html'), 'utf8')
    expect(html).toContain('<title>The Mill</title>')
    expect(html).toContain('<link rel="icon" type="image/png" href="/the-mill-logo.png" />')
    expect(html).not.toMatch(/open[\s_-]?table/i)
  })

  it('ships a valid PNG logo asset in public/the-mill-logo.png', () => {
    const png = readFileSync(resolve(repoRoot, 'public/the-mill-logo.png'))
    // PNG magic header: 89 50 4E 47 0D 0A 1A 0A
    expect(png.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true)
    expect(png.length).toBeGreaterThan(1000)
  })

  it('renders The Mill brand badge and drawer logo image', () => {
    const markup = renderAppShell()
    expect(markup).toContain('data-testid="brand-badge"')
    expect(markup).toContain('>The Mill<')
    expect(markup).toContain('THE MILL · ROOM 7F2A')
    expect(markup).toContain('class="brand-logo-img" src="/the-mill-logo.png"')
    expect(markup).toContain('class="brand-logo-img tools-drawer-logo" src="/the-mill-logo.png"')
    expect(markup).not.toMatch(/open[\s_-]?table/i)
  })

  it('uses the-mill- prefix for client localStorage keys', () => {
    expect(SEAT_RESUME_TOKEN_KEY).toBe('the-mill-seat-resume-token')
    expect(PLAYER_NAME_STORAGE_KEY).toBe('the-mill-player-name')
    expect(AUTO_PASS_STORAGE_KEY).toBe('the-mill-auto-pass')
  })

  it('keeps src/version.ts fallback in sync with package.json and exposes a build date', () => {
    const pkg = JSON.parse(readFileSync(resolve(repoRoot, 'package.json'), 'utf8')) as { version: string }
    expect(FRONTEND_VERSION).toBe(pkg.version)
    expect(FRONTEND_BUILD_DATE.length).toBeGreaterThan(0)
  })
})
