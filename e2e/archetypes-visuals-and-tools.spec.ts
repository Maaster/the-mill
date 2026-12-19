import fs from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import {
  openAndClaimSeat,
  openTwoSeats,
  passPriorityInOrder,
  resetTable,
  seedTable,
} from './helpers/table-fixture.ts'

test.describe('Manual-check automation: Tools, Printings, Visuals & Board State (#33, #34, #36, #38)', () => {
  test.beforeEach(async ({ request }) => {
    await resetTable(request)
  })

  test('Check #38: Boardstate export downloads valid redacted JSON and round-trips cleanly via import endpoint', async ({ page, request }) => {
    await openAndClaimSeat(page, 1, 'Alice')

    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          lifeTotal: 37,
          handCards: ['Lightning Bolt'],
          battlefieldCards: [{ name: 'Sol Ring', x: 20, y: 50 }],
        },
        {
          id: 2,
          occupied: true,
          playerName: 'Bob',
          lifeTotal: 34,
          battlefieldCards: [{ name: 'Grizzly Bears', x: 50, y: 50 }],
        },
      ],
      turnState: {
        turnNumber: 3,
        activeSeatId: 1,
        prioritySeatId: 1,
        rulesEnabled: true,
        step: 'precombatMain',
      },
      gameLog: [{ message: 'Alice tapped Sol Ring.', kind: 'card', turnNumber: 3 }],
    })

    await page.locator('[data-testid="table-tab"]').click()
    await expect(page.locator('#tools-drawer')).toBeVisible()

    const downloadPromise = page.waitForEvent('download')
    await page.locator('[data-testid="export-boardstate"]').click()
    const download = await downloadPromise

    const filename = download.suggestedFilename()
    expect(filename).toMatch(/^mtg-boardstate-t3-.*\.json$/)
    await expect(page.locator('#table-notice')).toContainText(`Exported boardstate (${filename}).`)

    const downloadPath = await download.path()
    expect(downloadPath).toBeTruthy()
    const rawJson = await fs.readFile(downloadPath!, 'utf8')
    const snapshot = JSON.parse(rawJson) as Record<string, unknown>

    expect(snapshot.summary).toBeTruthy()
    expect(snapshot.derived).toBeTruthy()
    expect(snapshot.turnState).toBeTruthy()
    expect(Array.isArray(snapshot.seats)).toBe(true)
    expect(Array.isArray(snapshot.gameLog)).toBe(true)
    expect(snapshot.seedStatePayload).toBeTruthy()

    for (const seat of snapshot.seats as Array<Record<string, unknown>>) {
      expect(seat).not.toHaveProperty('resumeToken')
      expect(seat).not.toHaveProperty('ownerSocketId')
    }

    // Round-trip the exported snapshot through the TEST_MODE import endpoint.
    await resetTable(request, true)
    const importRes = await request.post('/api/test/import-boardstate?preserveClaims=1', {
      data: snapshot,
    })
    expect(importRes.ok()).toBe(true)

    await expect(page.locator('[data-testid="life-value-1"]')).toHaveText('37')
    await expect(page.locator('[data-testid="life-value-2"]')).toHaveText('34')
    await expect(page.locator('[data-testid="battlefield-1"] .face-up-card')).toHaveCount(1)
  })

  test('Check #36: Deck import preserves explicit (SET) collectorNumber printings and defaults plain names to oldest printing', async ({ page, request }) => {
    await openAndClaimSeat(page, 1, 'Alice')

    await page.locator('[data-testid="table-tab"]').click()
    await page.locator('#open-deck-import').click()
    const deckDialog = page.locator('#deck-dialog')
    await expect(deckDialog).toBeVisible()

    const mixedDecklist = [
      '1 Lightning Strike (M19) 152',
      '1 Lightning Strike (SLD) 724',
      '1 Sol Ring',
    ].join('\n')

    await page.locator('#deck-name').fill('Printing Fidelity Test')
    await page.locator('#decklist-input').fill(mixedDecklist)
    await expect(page.locator('#decklist-input')).toHaveValue(mixedDecklist)

    await page.locator('#deck-import-form button[type="submit"]').click()
    await expect(page.locator('#deck-import-status')).toContainText('3 cards imported', { timeout: 15_000 })

    // Verify imported library cards via testMode state endpoint (boardstate export intentionally obfuscates mainDeck).
    const exportRes = await request.get('/api/test/state')
    expect(exportRes.ok()).toBe(true)
    const exported = await exportRes.json() as {
      seats: Array<{
        id: number
        mainDeck?: Array<{ name: string; scryfall_uri?: string; imageUrl?: string }>
      }>
    }
    const seat1 = exported.seats.find((s) => s.id === 1)
    const library = seat1?.mainDeck ?? []
    expect(library.length).toBe(3)

    const strikes = library.filter((c) => c.name === 'Lightning Strike')
    expect(strikes).toHaveLength(2)
    // Two distinct printings: M19 152 and SLD 724 (with distinct artwork & Scryfall links).
    const strikeUris = strikes.map((c) => String(c.scryfall_uri ?? '')).sort()
    expect(strikeUris.some((u) => /\/card\/m19\/152\b/i.test(u))).toBe(true)
    expect(strikeUris.some((u) => /\/card\/sld\/724\b/i.test(u))).toBe(true)
    expect(new Set(strikes.map((c) => c.imageUrl)).size).toBe(2)

    const solRing = library.find((c) => c.name === 'Sol Ring')
    expect(solRing).toBeTruthy()
    // Oldest playable printing of Sol Ring is Alpha (lea).
    expect(String(solRing?.scryfall_uri ?? '')).toMatch(/\/card\/lea\//i)
  })

  test('Check #33: Dynamic characteristics (Bastion Protector), Aura attachment (Animate Dead), and Meld (Urza, Planeswalker)', async ({ browser, request }) => {
    const session = await openTwoSeats(browser)
    const { page1, page2 } = session

    try {
      // 1) Bastion Protector buffs only the commander creature; Animate Dead reanimates & attaches with -1/-0.
      await seedTable(request, {
        seats: [
          {
            id: 1,
            occupied: true,
            playerName: 'Alice',
            lifeTotal: 40,
            manaCounters: { black: 1, colorless: 1 },
            handCards: ['Animate Dead'],
            graveyardCards: ['Grizzly Bears'],
            battlefieldCards: [
              { name: 'Bastion Protector', x: 20, y: 50 },
              { name: 'Isamaru, Hound of Konda', isCommander: true, x: 40, y: 50 },
              { name: 'Runeclaw Bear', x: 60, y: 50 },
            ],
          },
          { id: 2, occupied: true, playerName: 'Bob', lifeTotal: 40 },
        ],
        turnState: {
          turnNumber: 4,
          activeSeatId: 1,
          prioritySeatId: 1,
          rulesEnabled: true,
          step: 'precombatMain',
        },
      })

      const isamaru = page1.locator('[data-testid="battlefield-1"] .face-up-card[aria-label^="Isamaru, Hound of Konda"]')
      await expect(isamaru).toBeVisible()
      await expect(isamaru.locator('.card-pt-controls.is-derived')).toHaveAttribute('aria-label', 'Power and toughness: 4/4')

      const runeclaw = page1.locator('[data-testid="battlefield-1"] .face-up-card[aria-label^="Runeclaw Bear"]')
      await expect(runeclaw).toBeVisible()
      await expect(runeclaw.locator('.card-pt-controls.is-derived')).toHaveCount(0)

      // Cast Animate Dead targeting Grizzly Bears in graveyard.
      await page1.locator('[data-testid="player-hand-cards"] img[alt="Animate Dead"]').click()
      const castDialog = page1.locator('#rules-cast-dialog')
      await expect(castDialog).toBeVisible()
      await castDialog.getByRole('button', { name: /Grizzly Bears/i }).click()
      await expect(castDialog).toBeHidden()

      // Resolve Animate Dead spell, then resolve its ETB reanimation trigger.
      await passPriorityInOrder(page1, page2)
      await passPriorityInOrder(page1, page2)

      const reanimatedBear = page1.locator('[data-testid="battlefield-1"] .face-up-card[aria-label^="Grizzly Bears"]')
      await expect(reanimatedBear).toBeVisible()
      await expect(reanimatedBear.locator('.card-pt-controls.is-derived')).toHaveAttribute('aria-label', 'Power and toughness: 1/2')

      const animateDead = page1.locator('[data-testid="battlefield-1"] .face-up-card[aria-label^="Animate Dead"]')
      await expect(animateDead.locator('.card-bottom-badge')).toContainText('Enchanting Grizzly Bears')

      // 2) Meld: Urza, Lord Protector + The Mightstone and Weakstone -> Urza, Planeswalker.
      await seedTable(request, {
        seats: [
          {
            id: 1,
            occupied: true,
            playerName: 'Alice',
            lifeTotal: 40,
            manaCounters: { colorless: 7 },
            battlefieldCards: [
              { name: 'Urza, Lord Protector', x: 30, y: 50 },
              { name: 'The Mightstone and Weakstone', x: 55, y: 50 },
            ],
          },
          { id: 2, occupied: true, playerName: 'Bob', lifeTotal: 40 },
        ],
        turnState: {
          turnNumber: 5,
          activeSeatId: 1,
          prioritySeatId: 1,
          rulesEnabled: true,
          step: 'precombatMain',
        },
      })

      const urzaCard = page1.locator('[data-testid="battlefield-1"] .face-up-card[aria-label^="Urza, Lord Protector"]')
      await expect(urzaCard).toBeVisible()
      await urzaCard.click({ button: 'right' })
      await page1.locator('#card-context-menu button', { hasText: /Activate|Meld|exile/i }).first().click()

      await passPriorityInOrder(page1, page2)

      const meldedUrza = page1.locator('[data-testid="battlefield-1"] .face-up-card[aria-label^="Urza, Planeswalker"]')
      await expect(meldedUrza).toBeVisible()
      await expect(meldedUrza).toHaveClass(/has-loyalty-counter/)
    } finally {
      await session.close()
    }
  })

  test('Check #34: Multi-step state & life-total clarity (World Rule, Yurlok mana loss, Enduring Angel 0-life transform)', async ({ browser, request }) => {
    const session = await openTwoSeats(browser)
    const { page1, page2 } = session

    try {
      // 1) Yurlok of Scorch Thrash: unspent mana drains life on step transition.
      await seedTable(request, {
        seats: [
          {
            id: 1,
            occupied: true,
            playerName: 'Alice',
            lifeTotal: 40,
            manaCounters: { red: 2 },
            battlefieldCards: [{ name: 'Yurlok of Scorch Thrash', x: 30, y: 50 }],
          },
          {
            id: 2,
            occupied: true,
            playerName: 'Bob',
            lifeTotal: 40,
          },
        ],
        turnState: {
          turnNumber: 3,
          activeSeatId: 1,
          prioritySeatId: 1,
          rulesEnabled: true,
          step: 'precombatMain',
        },
      })

      await expect(page1.locator('[data-testid="life-value-1"]')).toHaveText('40')
      await passPriorityInOrder(page1, page2)
      await expect(page1.locator('[data-testid="life-value-1"]')).toHaveText('38')

      // 2) World Rule: casting Hall of Gemstone cleans up opponent's older World enchantment (Concordant Crossroads).
      await seedTable(request, {
        seats: [
          {
            id: 1,
            occupied: true,
            playerName: 'Alice',
            lifeTotal: 40,
            manaCounters: { green: 2, colorless: 1 },
            handCards: ['Hall of Gemstone'],
          },
          {
            id: 2,
            occupied: true,
            playerName: 'Bob',
            lifeTotal: 40,
            battlefieldCards: [{
              name: 'Concordant Crossroads',
              x: 40,
              y: 50,
              battlefieldTimestamp: 1,
              worldSince: { order: 1, exits: 0 },
            }],
          },
        ],
        turnState: {
          turnNumber: 4,
          activeSeatId: 1,
          prioritySeatId: 1,
          rulesEnabled: true,
          step: 'precombatMain',
        },
      })

      await expect(page1.locator('[data-testid="battlefield-2"] .face-up-card[aria-label^="Concordant Crossroads"]')).toBeVisible()
      await page1.locator('[data-testid="player-hand-cards"] img[alt="Hall of Gemstone"]').click()
      await passPriorityInOrder(page1, page2)

      await expect(page1.locator('[data-testid="battlefield-1"] .face-up-card[aria-label^="Hall of Gemstone"]')).toBeVisible()
      await expect(page1.locator('[data-testid="battlefield-2"] .face-up-card[aria-label^="Concordant Crossroads"]')).toHaveCount(0)

      // 3) Enduring Angel: lethal damage brings life to 3 and transforms Enduring Angel.
      await seedTable(request, {
        seats: [
          {
            id: 1,
            occupied: true,
            playerName: 'Alice',
            lifeTotal: 2,
            manaCounters: { red: 1 },
            handCards: ['Lightning Bolt'],
            battlefieldCards: [{ name: 'Enduring Angel // Angelic Enforcer', x: 35, y: 50 }],
          },
          {
            id: 2,
            occupied: true,
            playerName: 'Bob',
            lifeTotal: 40,
          },
        ],
        turnState: {
          turnNumber: 5,
          activeSeatId: 1,
          prioritySeatId: 1,
          rulesEnabled: true,
          step: 'precombatMain',
        },
      })

      await page1.locator('[data-testid="player-hand-cards"] img[alt="Lightning Bolt"]').click()
      const castDialog = page1.locator('#rules-cast-dialog')
      await expect(castDialog).toBeVisible()
      await castDialog.getByRole('button', { name: /^Alice \(/i }).click()
      await expect(castDialog).toBeHidden()

      await passPriorityInOrder(page1, page2)

      await expect(page1.locator('[data-testid="life-value-1"]')).toHaveText('3')
      await expect(
        page1.locator('[data-testid="battlefield-1"] .face-up-card img[alt*="transformed"]'),
      ).toHaveCount(1)
    } finally {
      await session.close()
    }
  })
})
