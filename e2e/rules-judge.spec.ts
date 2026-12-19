import { expect, test } from '@playwright/test'
import { openTwoSeats, resetTable, seedTable } from './helpers/table-fixture.ts'

test.describe('Rules Judge Bot (#371 — Private & Public modes, Card Context Menu, CR Citations)', () => {
  test.beforeEach(async ({ request }) => {
    await resetTable(request, false)
  })

  test('Private vs Public Judge calls, Hideaway diagnostics, clickable CR popover, and hand-card leak lock', async ({ browser, request }) => {
    const { page1, page2, close } = await openTwoSeats(browser)
    try {
      await seedTable(request, {
        preserveClaims: true,
        seats: [
          {
            id: 1,
            occupied: true,
            playerName: 'Alice',
            battlefieldCards: [
              { id: 'bridge-1', name: 'Mosswort Bridge', x: 25, y: 40 },
              { id: 'bears-1', name: 'Grizzly Bears', x: 42, y: 40 },
              { id: 'giant-1', name: 'Hill Giant', x: 58, y: 40 },
            ],
            handCards: [{ id: 'hand-edict', name: "Sheoldred's Edict" }],
            exileCards: [{ id: 'hidden-exile', name: 'Divination', isHideawayFaceDown: true, hideawaySourceCardId: 'bridge-1' }],
          },
          {
            id: 2,
            occupied: true,
            playerName: 'Bob',
            battlefieldCards: [{ id: 'p2-bears', name: 'Grizzly Bears', x: 35, y: 40 }],
          },
        ],
        turnState: {
          gameStarted: true,
          rulesEnabled: true,
          combatRulesEnabled: true,
          turnNumber: 3,
          activeSeatId: 1,
          prioritySeatId: 1,
          step: 'precombatMain',
          stack: [],
        },
      })

      // 1. Right-click Mosswort Bridge -> Ask Judge…
      const bridgeCard = page1.locator('[data-battlefield-card-id="bridge-1"]')
      await expect(bridgeCard).toBeVisible()
      await bridgeCard.click({ button: 'right' })
      await page1.locator('[data-testid="menu-ask-judge"]').click()

      const drawer1 = page1.locator('[data-testid="judge-drawer"]')
      await expect(drawer1).toBeVisible()
      await expect(page1.locator('[data-testid="judge-focus-chip"]')).toContainText('Mosswort Bridge')

      // 2. Ask Privately -> verifies exact power count (5 / 10) + clickable CR 702.75a popover
      await page1.locator('[data-testid="judge-input"]').fill('Why can I not use my hideaway ability?')
      await page1.locator('[data-testid="judge-submit"]').click()

      const privExchange = page1.locator('[data-testid="judge-exchange-private"]').first()
      await expect(privExchange).toBeVisible()
      await expect(privExchange).toContainText('5 / 10')

      const crBadge = privExchange.locator('[data-testid="judge-cr-702.75a"]').first()
      await expect(crBadge).toBeVisible()
      await crBadge.click()
      await expect(privExchange.locator('[data-testid="judge-cr-popover"]')).toContainText('Hideaway')

      // Opponent (Seat 2) received NO public unread badge for Seat 1's Private call
      await expect(page2.locator('[data-testid="judge-tab-unread"]')).toBeHidden()

      // 3. Switch to Public mode and ask -> broadcasts live to Seat 2 with unread badge
      await page1.locator('[data-testid="judge-scope-public"]').click()
      await page1.locator('[data-testid="judge-input"]').fill('Why is Mosswort Bridge blocked?')
      await page1.locator('[data-testid="judge-submit"]').click()

      await expect(page1.locator('[data-testid="judge-exchange-public"]').first()).toContainText('5 / 10')

      // Seat 2 gets the unread badge on the Judge tab, opens it, switches to Public, and sees the ruling
      await expect(page2.locator('[data-testid="judge-tab-unread"]')).toBeVisible()
      await expect(page2.locator('[data-testid="judge-tab-unread"]')).toHaveText('1')
      await page2.locator('[data-testid="judge-tab"]').click()
      await page2.locator('[data-testid="judge-scope-public"]').click()
      await expect(page2.locator('[data-testid="judge-exchange-public"]').first()).toContainText('5 / 10')
      await expect(page2.locator('[data-testid="judge-tab-unread"]')).toBeHidden()

      // 4. Right-click a card in Seat 1's hand -> Ask Judge… forces Private and disables Public tab
      await page1.locator('[data-testid="judge-drawer-close"]').click()
      const handCard = page1.locator('[data-hand-card-id="hand-edict"]')
      await expect(handCard).toBeVisible()
      await handCard.click({ button: 'right' })
      await page1.locator('[data-testid="menu-ask-judge"]').click()

      await expect(page1.locator('[data-testid="judge-scope-private"]')).toHaveAttribute('aria-selected', 'true')
      await expect(page1.locator('[data-testid="judge-scope-public"]')).toBeDisabled()
      await expect(page1.locator('[data-testid="judge-focus-chip"]')).toContainText("Sheoldred's Edict")
    } finally {
      await close()
    }
  })
})
