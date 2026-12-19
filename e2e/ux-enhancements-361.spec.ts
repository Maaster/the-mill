import { expect, test } from '@playwright/test'
import { claimSeatInUi, interceptExternalAssets, openTwoSeats, resetTable, seedTable } from './helpers/table-fixture.ts'

test.describe('UX Enhancements (#361: #362 Phase skipping, #363 Auto-pass, #364 Player names)', () => {
  test.beforeEach(async ({ request }) => {
    await resetTable(request, false)
  })

  test('#364 Player Names: offers name prompt on seat claim, persists returning players, and supports renaming', async ({ page, request }) => {
    await interceptExternalAssets(page)
    await page.goto('/table/default')

    // Clicking "Take seat" opens the Player Name modal.
    await page.locator('[data-testid="take-seat-1"]').click()
    const dialog = page.locator('[data-testid="seat-name-dialog"]')
    await expect(dialog).toBeVisible()

    // Enter name "Tim" and take seat.
    await page.locator('[data-testid="seat-name-input"]').fill('Tim')
    await page.locator('[data-testid="seat-name-submit"]').click()
    await expect(dialog).toBeHidden()

    await expect(page.locator('[data-testid="player-panel-1"] [data-seat-pill="1"]')).toHaveText('Tim')
    await expect(page.locator('[data-testid="player-tile-1"]')).toContainText('Tim')

    // Rename directly from the seat bar.
    await page.locator('[data-testid="rename-seat-1"]').click()
    await expect(dialog).toBeVisible()
    await expect(page.locator('[data-testid="seat-name-input"]')).toHaveValue('Tim')
    await page.locator('[data-testid="seat-name-input"]').fill('Timmy')
    await page.locator('[data-testid="seat-name-submit"]').click()
    await expect(dialog).toBeHidden()

    await expect(page.locator('[data-testid="player-panel-1"] [data-seat-pill="1"]')).toHaveText('Timmy')

    // After resetting the board, previously used names appear as quick-pick returning-player chips!
    await resetTable(request, false)
    await page.reload()
    await page.locator('[data-testid="take-seat-2"]').click()
    await expect(dialog).toBeVisible()
    await expect(page.locator('[data-testid="player-suggestion-Timmy"]')).toBeVisible()
    await page.locator('[data-testid="player-suggestion-Timmy"]').click()
    await expect(page.locator('[data-testid="seat-name-input"]')).toHaveValue('Timmy')
    await page.locator('[data-testid="seat-name-submit"]').click()
    await expect(page.locator('[data-testid="player-panel-2"] [data-seat-pill="2"]')).toHaveText('Timmy')
  })

  test('#362 Phase skipping: clicking a phase on your turn fast-forwards your priority without passing opponents', async ({ browser, request }) => {
    const session = await openTwoSeats(browser)
    const { page1, page2, close } = session
    try {
      await seedTable(request, {
        preserveClaims: true,
        seats: [
          { id: 1, occupied: true, playerName: 'Alice', handCards: ['Mountain'] },
          { id: 2, occupied: true, playerName: 'Bob', handCards: ['Island'] },
        ],
        turnState: {
          turnNumber: 2,
          activeSeatId: 1,
          prioritySeatId: 1,
          rulesEnabled: true,
          step: 'precombatMain',
          stack: [],
        },
      })

      await expect(page1.locator('[data-testid="phase-step-main1"]')).toHaveAttribute('aria-current', 'step')

      // Seat 1 clicks Combat to fast-forward from Main 1 to Combat.
      await page1.locator('[data-testid="phase-step-combat"]').click()
      await expect(page1.locator('[data-testid="phase-step-combat"]')).toHaveAttribute('aria-pressed', 'true')

      // Seat 1's priority passes automatically, while Seat 2 MUST still hold priority in Main 1!
      await expect(page2.locator('[data-testid="advance-step"]')).toBeEnabled()
      await expect(page2.locator('[data-testid="advance-step"]')).toHaveText('Pass priority')
      await expect(page2.locator('[data-testid="phase-step-main1"]')).toHaveAttribute('aria-current', 'step')
      // Seat 2 does NOT see Seat 1's skip highlight (no info leaked).
      await expect(page2.locator('[data-testid="phase-step-combat"]')).toHaveAttribute('aria-pressed', 'false')

      // Once Seat 2 manually passes, turn advances to Combat and Seat 1's skip target clears.
      await page2.locator('[data-testid="advance-step"]').click()
      await expect(page1.locator('[data-testid="phase-step-combat"]')).toHaveAttribute('aria-current', 'step')
      await expect(page1.locator('[data-testid="phase-step-combat"]')).toHaveAttribute('aria-pressed', 'false')
      await expect(page1.locator('[data-testid="advance-step"]')).toBeEnabled()
    } finally {
      await close()
    }
  })

  test('#363 Auto-pass priority toggle & opponent-turn "Pass priority until <Phase>" menu', async ({ browser, request }) => {
    const session = await openTwoSeats(browser)
    const { page1, page2, close } = session
    try {
      await seedTable(request, {
        preserveClaims: true,
        seats: [
          { id: 1, occupied: true, playerName: 'Alice' },
          { id: 2, occupied: true, playerName: 'Bob' },
        ],
        turnState: {
          turnNumber: 2,
          activeSeatId: 1,
          prioritySeatId: 1,
          rulesEnabled: true,
          step: 'precombatMain',
          stack: [],
        },
      })

      // 1. Toggle Auto-pass ON for Seat 2 (no cards in hand / no abilities -> should auto-pass).
      const autoPassBtn2 = page2.locator('[data-testid="toggle-auto-pass"]')
      await expect(autoPassBtn2).toHaveText('Auto-pass: Off')
      await autoPassBtn2.click()
      await expect(autoPassBtn2).toHaveText('Auto-pass: On')
      await expect(autoPassBtn2).toHaveAttribute('aria-pressed', 'true')

      // Seat 1 passes Main 1 -> Seat 2 auto-passes -> directly in Combat with Seat 1 holding priority!
      await page1.locator('[data-testid="advance-step"]').click()
      await expect(page1.locator('[data-testid="phase-step-combat"]')).toHaveAttribute('aria-current', 'step')
      await expect(page1.locator('[data-testid="advance-step"]')).toBeEnabled()

      // 2. Toggle Auto-pass OFF for Seat 2 (bluff mode) -> priority waits on Seat 2 even with no plays.
      await autoPassBtn2.click()
      await expect(autoPassBtn2).toHaveText('Auto-pass: Off')
      await page1.locator('[data-testid="advance-step"]').click()
      await expect(page2.locator('[data-testid="advance-step"]')).toBeEnabled()
      await expect(page2.locator('[data-testid="advance-step"]')).toHaveText('Pass priority')

      // 3. Opponent-turn "Pass priority until End" menu when Seat 2 holds an instant + untapped Mountain!
      await seedTable(request, {
        preserveClaims: true,
        seats: [
          { id: 1, occupied: true, playerName: 'Alice' },
          {
            id: 2,
            occupied: true,
            playerName: 'Bob',
            battlefieldCards: ['Mountain'],
            handCards: ['Lightning Bolt'],
            autoPassEnabled: true,
          },
        ],
        turnState: {
          turnNumber: 3,
          activeSeatId: 1,
          prioritySeatId: 1,
          rulesEnabled: true,
          step: 'precombatMain',
          stack: [],
        },
      })

      // On Seat 1's turn, Seat 2 clicks the End phase pill -> opens anchored menu with "Pass priority until End".
      await page2.locator('[data-testid="phase-step-end"]').click()
      const menu = page2.locator('[data-testid="phase-action-menu"]')
      await expect(menu).toBeVisible()
      await expect(page2.locator('[data-testid="phase-menu-until"]')).toHaveText('Pass priority until End')
      await page2.locator('[data-testid="phase-menu-until"]').click()
      await expect(menu).toBeHidden()
      await expect(page2.locator('[data-testid="phase-step-end"]')).toHaveAttribute('aria-pressed', 'true')

      // Seat 1 skips to End -> both glide through Main 1, Combat, Main 2 into End Step!
      await page1.locator('[data-testid="phase-step-end"]').click()
      await expect(page1.locator('[data-testid="phase-step-end"]')).toHaveAttribute('aria-current', 'step')
      await expect(page1.locator('[data-testid="advance-step"]')).toBeEnabled()

      // Seat 1 passes in End Step -> Seat 2 receives priority in End Step AND keeps it (has Lightning Bolt + Mountain)!
      await page1.locator('[data-testid="advance-step"]').click()
      await expect(page2.locator('[data-testid="advance-step"]')).toBeEnabled()
      await expect(page2.locator('[data-testid="phase-step-end"]')).toHaveAttribute('aria-current', 'step')
      await expect(page2.locator('[data-testid="phase-step-end"]')).toHaveAttribute('aria-pressed', 'false')
    } finally {
      await close()
    }
  })

  test('claimSeatInUi works seamlessly with empty name (defaults to Player N)', async ({ page }) => {
    await interceptExternalAssets(page)
    await page.goto('/table/default')
    await claimSeatInUi(page, 1, '')
    await expect(page.locator('[data-testid="player-panel-1"] [data-you-tag="1"]')).toBeVisible()
  })
})
