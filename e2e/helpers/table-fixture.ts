import type { APIRequestContext, Browser, BrowserContext, Page } from '@playwright/test'

const CARD_PALETTES = [
  ['#1d3557', '#457b9d', '#e7be5b'],
  ['#2b2d42', '#8d99ae', '#ef233c'],
  ['#1b4332', '#40916c', '#d8f3dc'],
  ['#3c096c', '#7b2cbf', '#e0aaff'],
  ['#5c2c16', '#bc6c25', '#fefae0'],
]

function makeMockCardSvg(url: string): string {
  let hash = 0
  for (let i = 0; i < url.length; i++) hash = ((hash << 5) - hash + url.charCodeAt(i)) | 0
  const [bg, mid, accent] = CARD_PALETTES[Math.abs(hash) % CARD_PALETTES.length]
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 250 350">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${bg}"/>
        <stop offset="100%" stop-color="${mid}"/>
      </linearGradient>
    </defs>
    <rect width="250" height="350" rx="14" fill="#111622"/>
    <rect x="10" y="10" width="230" height="330" rx="10" fill="url(#g)" stroke="${accent}" stroke-width="4"/>
    <rect x="20" y="42" width="210" height="150" rx="6" fill="rgba(8,12,24,0.45)" stroke="rgba(255,255,255,0.22)" stroke-width="2"/>
    <circle cx="125" cy="117" r="38" fill="${accent}" fill-opacity="0.28" stroke="${accent}" stroke-width="3"/>
    <rect x="20" y="206" width="210" height="114" rx="6" fill="rgba(8,12,24,0.58)" stroke="rgba(255,255,255,0.16)" stroke-width="1.5"/>
  </svg>`
}

export async function interceptExternalAssets(page: Page): Promise<void> {
  const fulfillMockCard = async (route: Parameters<Parameters<Page['route']>[1]>[0]) => {
    await route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: makeMockCardSvg(route.request().url()),
    })
  }
  await page.route('https://cards.scryfall.io/**', fulfillMockCard)
  await page.route('https://backs.scryfall.io/**', fulfillMockCard)
  await page.route('https://fonts.googleapis.com/**', (route) => route.abort())
  await page.route('https://fonts.gstatic.com/**', (route) => route.abort())
}

export async function resetTable(request: APIRequestContext, preserveClaims = false): Promise<void> {
  const res = await request.post('/api/test/reset', {
    data: { preserveClaims },
  })
  if (!res.ok()) throw new Error(`POST /api/test/reset failed with ${res.status()}`)
}

export async function seedTable(
  request: APIRequestContext,
  payload: Record<string, unknown>,
): Promise<void> {
  const res = await request.post('/api/test/seed-state', { data: payload })
  if (!res.ok()) {
    throw new Error(`POST /api/test/seed-state failed (${res.status()}): ${await res.text()}`)
  }
}

export async function claimSeatInUi(page: Page, seatId: number, playerName?: string): Promise<void> {
  await page.locator(`[data-testid="take-seat-${seatId}"]`).waitFor({ state: 'visible' })
  await page.locator(`[data-testid="take-seat-${seatId}"]`).click()
  const dialog = page.locator('[data-testid="seat-name-dialog"]')
  await dialog.waitFor({ state: 'visible' })
  if (playerName !== undefined) {
    await page.locator('[data-testid="seat-name-input"]').fill(playerName)
  }
  await page.locator('[data-testid="seat-name-submit"]').click()
  await dialog.waitFor({ state: 'hidden' })
}

export async function openTable(page: Page, tableId = 'default'): Promise<void> {
  await page.goto(`/table/${encodeURIComponent(tableId)}`)
}

export async function openAndClaimSeat(page: Page, seatId: number, playerName?: string, tableId = 'default'): Promise<void> {
  await interceptExternalAssets(page)
  await openTable(page, tableId)
  await claimSeatInUi(page, seatId, playerName)
  await page.locator(`[data-testid="player-panel-${seatId}"] [data-you-tag="${seatId}"]`).waitFor({ state: 'visible' })
}

export interface TwoSeatSession {
  ctx1: BrowserContext
  ctx2: BrowserContext
  page1: Page
  page2: Page
  close: () => Promise<void>
}

export async function openTwoSeats(browser: Browser): Promise<TwoSeatSession> {
  const ctx1 = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page1 = await ctx1.newPage()
  const page2 = await ctx2.newPage()

  await interceptExternalAssets(page1)
  await interceptExternalAssets(page2)

  await openTable(page1)
  await claimSeatInUi(page1, 1)
  await page1.locator('[data-testid="player-panel-1"][data-view-role="self"]').waitFor({ state: 'visible' })

  await openTable(page2)
  await claimSeatInUi(page2, 2)
  await page2.locator('[data-testid="player-panel-2"][data-view-role="self"]').waitFor({ state: 'visible' })

  return {
    ctx1,
    ctx2,
    page1,
    page2,
    close: async () => {
      await ctx1.close().catch(() => {})
      await ctx2.close().catch(() => {})
    },
  }
}

export async function passPriorityInOrder(firstPage: Page, secondPage: Page): Promise<void> {
  const firstBtn = firstPage.locator('[data-testid="advance-step"]')
  await firstBtn.waitFor({ state: 'visible' })
  await firstPage.waitForFunction(() => {
    const btn = document.querySelector<HTMLButtonElement>('[data-testid="advance-step"]')
    return Boolean(btn && !btn.disabled)
  })
  await firstBtn.click()

  const secondBtn = secondPage.locator('[data-testid="advance-step"]')
  await secondBtn.waitFor({ state: 'visible' })
  await secondPage.waitForFunction(() => {
    const btn = document.querySelector<HTMLButtonElement>('[data-testid="advance-step"]')
    return Boolean(btn && !btn.disabled)
  })
  await secondBtn.click()
}
