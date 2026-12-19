import { expect, test } from '@playwright/test'
import { claimSeatInUi, interceptExternalAssets } from './helpers/table-fixture.ts'

test.describe('Homescreen & Multi-table workflows', () => {
  test('creates concurrent tables, plays without cross-talk, pauses/resumes, archives for review, and deletes', async ({ browser, request }) => {
    const ctx1 = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page1 = await ctx1.newPage()
    const page2 = await ctx2.newPage()

    await interceptExternalAssets(page1)
    await interceptExternalAssets(page2)

    try {
      // 1. Open Homescreen on page1 and create Table Alpha
      await page1.goto('/')
      await expect(page1.locator('[data-testid="homescreen"]')).toBeVisible()
      await page1.locator('[data-testid="home-new-game-btn"]').click()
      await page1.locator('[data-testid="new-game-name"]').fill('Table Alpha')
      await page1.locator('[data-testid="new-game-submit"]').click()

      await page1.waitForURL(/\/table\/table-/)
      const alphaUrl = new URL(page1.url())
      const alphaId = alphaUrl.pathname.replace(/^\/table\//, '')
      await expect(page1.locator('[data-testid="table-name-badge"]')).toHaveText('Table Alpha')
      await claimSeatInUi(page1, 1, 'Alice')

      // 2. Open Homescreen on page2, see Table Alpha live, and create Table Beta
      await page2.goto('/')
      await expect(page2.locator(`[data-testid="table-card-${alphaId}"]`)).toBeVisible()
      await page2.locator('[data-testid="home-new-game-btn"]').click()
      await page2.locator('[data-testid="new-game-name"]').fill('Table Beta')
      await page2.locator('[data-testid="new-game-submit"]').click()

      await page2.waitForURL(/\/table\/table-/)
      const betaId = new URL(page2.url()).pathname.replace(/^\/table\//, '')
      await expect(page2.locator('[data-testid="table-name-badge"]')).toHaveText('Table Beta')
      await claimSeatInUi(page2, 2, 'Bob')

      // 3. Verify concurrent isolation: mutate life on Table Alpha, Table Beta stays untouched
      await page1.locator('[data-testid="table-tab"]').click()
      await page1.locator('[data-life-seat="1"][data-life-adjust="-1"]').click()
      await expect(page1.locator('[data-life-total="1"]')).toHaveText('39')

      await page2.locator('[data-testid="table-tab"]').click()
      await expect(page2.locator('[data-life-total="1"]')).toHaveText('40')
      await expect(page2.locator('[data-life-total="2"]')).toHaveText('40')

      // 4. Pause Table Alpha from inside the Table drawer & verify paused banner survives reload
      await page1.locator('[data-testid="toggle-pause-table"]').click()
      await expect(page1.locator('[data-testid="table-status-label"]')).toHaveText('Paused')
      await expect(page1.locator('[data-testid="table-lifecycle-banner"]')).toContainText('Table Paused')

      await page1.reload()
      await expect(page1.locator('[data-testid="table-status-label"]')).toHaveText('Paused')
      await expect(page1.locator('[data-testid="banner-resume-table"]')).toBeVisible()

      // Resume from banner
      await page1.locator('[data-testid="banner-resume-table"]').click()
      await expect(page1.locator('[data-testid="table-status-label"]')).toHaveText('Active')
      await expect(page1.locator('[data-testid="table-lifecycle-banner"]')).toBeHidden()

      // 5. Seed a secret hand card on Table Alpha and archive/complete it, then review as spectator on page2
      await request.post(`/api/test/seed-state?tableId=${encodeURIComponent(alphaId)}`, {
        data: {
          reset: false,
          seats: [
            {
              id: 1,
              handCards: [{ name: 'Black Lotus', type_line: 'Artifact' }],
            },
          ],
          turnState: {
            turnNumber: 5,
            gameStarted: true,
            gameOver: true,
            winnerSeatId: 1,
          },
        },
      })

      await expect(page1.locator('[data-testid="table-status-label"]')).toHaveText('Completed')
      await expect(page1.locator('[data-testid="table-lifecycle-banner"]')).toContainText('Completed Game Review')

      // Navigate page2 back to Homescreen, filter Completed, and open Table Alpha in Review mode
      await page2.locator('[data-testid="back-to-homescreen"]').click()
      await expect(page2.locator('[data-testid="homescreen"]')).toBeVisible()
      await page2.locator('[data-testid="filter-completed"]').click()
      await expect(page2.locator(`[data-testid="table-card-${alphaId}"]`)).toBeVisible()
      await page2.locator(`[data-testid="table-review-${alphaId}"]`).click()

      await page2.waitForURL(new RegExp(`/table/${alphaId}$`))
      await expect(page2.locator('[data-testid="table-lifecycle-banner"]')).toContainText('Completed Game Review')
      await expect(page2.locator('[data-testid="table-lifecycle-banner"]')).toContainText('Winner: Alice')
      // Revealed hand card visible to spectator in completed review mode
      await expect(page2.locator('#player-hand-cards img[alt="Black Lotus"]')).toBeVisible()

      // 6. Return to Homescreen and delete both test tables
      await page2.locator('[data-testid="back-to-homescreen"]').click()
      await expect(page2.locator('[data-testid="homescreen"]')).toBeVisible()

      await page2.locator(`[data-testid="table-delete-${alphaId}"]`).click()
      await page2.locator('[data-testid="delete-table-confirm"]').click()
      await expect(page2.locator(`[data-testid="table-card-${alphaId}"]`)).toHaveCount(0)

      await page2.locator(`[data-testid="table-delete-${betaId}"]`).click()
      await page2.locator('[data-testid="delete-table-confirm"]').click()
      await expect(page2.locator(`[data-testid="table-card-${betaId}"]`)).toHaveCount(0)
    } finally {
      await ctx1.close()
      await ctx2.close()
    }
  })
})
