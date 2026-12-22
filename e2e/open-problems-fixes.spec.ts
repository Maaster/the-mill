import { expect, test } from '@playwright/test'
import { interceptExternalAssets, openTwoSeats, passPriorityInOrder, resetTable, seedTable } from './helpers/table-fixture.ts'

test.describe('openProblems.md UI/API fixes', () => {
  test.beforeEach(async ({ request }) => {
    await resetTable(request, false)
  })

  test('Import Deck dialog opens with an empty decklist textarea', async ({ page }) => {
    await interceptExternalAssets(page)
    await page.goto('/table/default')

    await page.locator('[data-testid="table-tab"]').click()
    await expect(page.locator('#tools-drawer')).toBeVisible()
    await page.locator('#open-deck-import').click()

    const dialog = page.locator('#deck-dialog')
    await expect(dialog).toBeVisible()
    const textarea = page.locator('#decklist-input')
    await expect(textarea).toHaveValue('')
    await expect(textarea).toHaveAttribute('placeholder', /Paste a decklist/i)
  })

  test('Blocker dialog displays attacker gallery with Ctrl zoom and assigns the selected attacker', async ({ browser, request }) => {
    const { page1, page2, close } = await openTwoSeats(browser)
    try {
      await seedTable(request, {
        seats: [
          {
            id: 1,
            occupied: true,
            playerName: 'Chris',
            battlefieldCards: [
              { id: 's1-atk-1', name: 'Grizzly Bears', x: 35, y: 50 },
              { id: 's1-atk-2', name: 'Runeclaw Bear', x: 60, y: 50 },
            ],
          },
          {
            id: 2,
            occupied: true,
            playerName: 'Bob',
            battlefieldCards: [
              { id: 's2-blk', name: 'Wall of Omens', x: 50, y: 50 },
            ],
          },
        ],
        turnState: {
          turnNumber: 3,
          activeSeatId: 1,
          prioritySeatId: 1,
          rulesEnabled: true,
          step: 'declareAttackers',
          stack: [],
        },
      })

      for (const attackerId of ['s1-atk-1', 's1-atk-2']) {
        await page1.locator(`[data-battlefield-card-id="${attackerId}"]`).click({ button: 'right' })
        await page1.locator('#card-context-menu [data-card-menu-action="declare-attacker"]').click()
        await expect(page1.locator('#combat-choice-dialog')).toBeVisible()
        await page1.locator('#combat-choice-submit').click()
        await expect(page1.locator('#combat-choice-dialog')).toBeHidden()
      }
      await passPriorityInOrder(page1, page2)

      await page2.locator('[data-battlefield-card-id="s2-blk"]').click({ button: 'right' })
      await page2.locator('#card-context-menu [data-card-menu-action="assign-blocker"]').click()

      const dialog = page2.locator('#combat-choice-dialog')
      const gallery = dialog.locator('#combat-attacker-gallery')
      await expect(dialog).toBeVisible()
      await expect(gallery).toBeVisible()
      await expect(dialog.locator('#combat-choice-select')).toBeHidden()

      const tiles = gallery.locator('.combat-attacker-card')
      await expect(tiles).toHaveCount(2)
      const secondTile = gallery.locator('.combat-attacker-card[data-attacker-card-id="s1-atk-2"]')
      await expect(secondTile).toContainText('Runeclaw Bear')

      // Hold Ctrl over an attacker in the gallery to verify zoomed card preview + inspect info.
      await secondTile.hover()
      await page2.keyboard.down('Control')
      await expect(page2.locator('[data-testid="card-preview"]')).toBeVisible()
      await expect(page2.locator('[data-testid="card-preview-info"]')).toBeVisible()
      await expect(page2.locator('[data-testid="card-preview-info"]')).toContainText('Runeclaw Bear')
      await page2.keyboard.up('Control')

      // Select second attacker and confirm block.
      await secondTile.click()
      await expect(secondTile).toHaveClass(/is-selected/)
      await dialog.locator('#combat-choice-submit').click()
      await expect(dialog).toBeHidden()
    } finally {
      await close()
    }
  })

  test('Roaming Throne creature type picker loads live types from /api/cards/creature-types and filters autocomplete', async ({ browser, request }) => {
    const { page1, page2, close } = await openTwoSeats(browser)
    try {
      const apiRes = await request.get('/api/cards/creature-types')
      expect(apiRes.ok()).toBe(true)
      const apiData = await apiRes.json()
      expect(apiData.ready).toBe(true)
      expect(Array.isArray(apiData.creatureTypes)).toBe(true)
      expect(apiData.creatureTypes).toContain('Golem')

      await seedTable(request, {
        seats: [
          {
            id: 1,
            occupied: true,
            playerName: 'Chris',
            manaCounters: { colorless: 4 },
            handCards: ['Roaming Throne'],
          },
          { id: 2, occupied: true, playerName: 'Bob' },
        ],
        turnState: {
          turnNumber: 4,
          activeSeatId: 1,
          prioritySeatId: 1,
          rulesEnabled: true,
          step: 'precombatMain',
          stack: [],
        },
      })

      await page1.locator('[data-testid="player-hand-cards"] img[alt="Roaming Throne"]').click()
      await expect(page1.locator('[data-testid="stack-item"]').first()).toContainText('Roaming Throne')
      await passPriorityInOrder(page1, page2)

      const dialog = page1.locator('#keyword-choice-dialog')
      await expect(dialog).toBeVisible()
      const input = dialog.locator('.creature-type-picker-input')
      const confirmBtn = dialog.locator('button.load-card-button')
      await expect(input).toBeVisible()
      await expect(confirmBtn).toBeDisabled()

      // Invalid free text cannot be confirmed.
      await input.fill('NotARealCreatureTypeXYZ')
      await expect(confirmBtn).toBeDisabled()

      // Filtering narrows the list to matching valid types and enables confirmation on exact match.
      await input.fill('Golem')
      await expect(confirmBtn).toBeEnabled()
      await dialog.locator('.creature-type-picker-list button', { hasText: /^Golem$/ }).click()
      await expect(dialog).toBeHidden()
      await expect(page1.locator('[data-battlefield-card-id]').first()).toBeVisible()
    } finally {
      await close()
    }
  })
})
