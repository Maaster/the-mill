// Playwright E2E test for Phase 4 (#359): Human player adds an AI opponent
// directly in the table UI, starts a Commander game, and plays against it.

import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import { createReadOnlyCardCatalog } from '../server/card-catalog.mjs'
import { parseFlexibleDecklist, resolveDeckFromCatalog } from '../server/ai/deck-loader.mjs'
import { claimSeatInUi, interceptExternalAssets, resetTable, seedTable } from './helpers/table-fixture.ts'

const HUMAN_DECK = `
Commander
1 Omnath, Locus of Mana

Deck
40 Forest
15 Llanowar Elves
24 Grizzly Bears
20 Leatherback Baloth
`

test.describe('AI Phase 4: Playable AI Opponent in Table UI', () => {
  test('human adds an AI opponent from the switcher, plays turns against it, and can remove it', async ({ page, request }) => {
    test.setTimeout(90_000)
    const pageErrors: string[] = []
    page.on('pageerror', (err) => pageErrors.push(err.message))

    await resetTable(request, false)
    await interceptExternalAssets(page)
    await page.goto('/table/default')

    // 1. Human claims Seat 1
    await claimSeatInUi(page, 1)
    await page.locator('[data-testid="player-panel-1"][data-view-role="self"]').waitFor({ state: 'visible' })

    // 2. Load a valid 100-card Commander deck for Seat 1 (human)
    const catalog = await createReadOnlyCardCatalog(resolve('data/cards.sqlite'))
    try {
      const humanDeck = resolveDeckFromCatalog(parseFlexibleDecklist(HUMAN_DECK), catalog, { deckName: 'Human Green' })
      await seedTable(request, {
        reset: true,
        preserveClaims: true,
        seats: [
          {
            id: 1,
            occupied: true,
            playerName: 'Human Player',
            lifeTotal: 40,
            commanderCard: humanDeck.commanderCards[0].name,
            mainDeck: humanDeck.mainDeck.map((c) => c.name),
          },
        ],
        turnState: {
          rulesEnabled: true,
          gameStarted: false,
          mulliganWindowOpen: false,
          turnNumber: 0,
          activeSeatId: 1,
          prioritySeatId: null,
          step: null,
        },
      })
    } finally {
      catalog.close()
    }

    // 3. Click "+ AI" button on Seat 2 in the top-right switcher
    const addAiBtn = page.locator('[data-testid="add-ai-seat-2"]')
    await expect(addAiBtn).toBeVisible()
    await addAiBtn.click()

    // 4. Verify AI setup dialog opens, defaults difficulty to Medium, allows selecting Hard, and adds AI Opponent
    const aiDialog = page.locator('[data-testid="ai-seat-dialog"]')
    await expect(aiDialog).toBeVisible()
    const diffSelect = page.locator('[data-testid="ai-difficulty-select"]')
    await expect(diffSelect).toBeVisible()
    await expect(diffSelect).toHaveValue('medium')
    await diffSelect.selectOption('hard')
    const confirmBtn = page.locator('[data-testid="confirm-add-ai"]')
    await expect(confirmBtn).toBeEnabled({ timeout: 10_000 })
    await confirmBtn.click()
    await expect(aiDialog).toBeHidden({ timeout: 15_000 })

    // Seat 2 now shows the AI tag, Hard difficulty badge, and Remove AI button
    await expect(page.locator('[data-testid="player-tile-2"] .switcher-seat-tag.is-ai')).toHaveText('AI')
    await expect(page.locator('[data-testid="ai-difficulty-badge-2"]')).toHaveText('Hard')
    await expect(page.locator('[data-testid="remove-ai-seat-2"]')).toBeVisible()

    // 5. Start the game and keep human opening hand
    const startBtn = page.locator('[data-testid="btn-start-game"]')
    await expect(startBtn).toBeEnabled({ timeout: 10_000 })
    await startBtn.click()

    const keepBtn = page.locator('[data-testid="btn-keep-hand"]')
    await expect(keepBtn).toBeVisible({ timeout: 10_000 })
    await keepBtn.click()

    // 6. AI automatically keeps its opening hand and Turn 1 begins; human receives priority!
    const advanceBtn = page.locator('[data-testid="advance-step"]')
    await expect(advanceBtn).toBeEnabled({ timeout: 15_000 })

    // Pass priority a few times and verify the game advances smoothly across steps with AI responding automatically
    for (let i = 0; i < 4; i += 1) {
      await expect(advanceBtn).toBeEnabled({ timeout: 15_000 })
      await advanceBtn.click()
      await page.waitForTimeout(150)
    }

    // 7. Return to pre-game lobby (remove-ai-seat is intentionally blocked mid-game per #414, and gameOver archives the table as read-only), then remove AI opponent cleanly
    await request.post('/api/test/seed-state', {
      data: {
        reset: false,
        turnState: {
          gameStarted: false,
          turnNumber: 0,
          gameOver: false,
          winnerSeatId: null,
          step: null,
          prioritySeatId: null,
        },
      },
    })
    await page.locator('[data-testid="remove-ai-seat-2"]').click()
    await expect(page.locator('[data-testid="remove-ai-seat-2"]')).toBeHidden({ timeout: 10_000 })

    expect(pageErrors).toEqual([])
  })

  test('player with Exploration on the battlefield can play a second land from hand in the UI', async ({ page, request }) => {
    await resetTable(request, false)
    await interceptExternalAssets(page)
    await page.goto('/table/default')

    await claimSeatInUi(page, 1)
    await page.locator('[data-testid="player-panel-1"][data-view-role="self"]').waitFor({ state: 'visible' })

    await seedTable(request, {
      reset: true,
      preserveClaims: true,
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Human',
          lifeTotal: 40,
          battlefieldCards: ['Exploration'],
          handCards: ['Forest', 'Island'],
        },
      ],
      turnState: {
        rulesEnabled: true,
        gameStarted: true,
        mulliganWindowOpen: false,
        turnNumber: 2,
        activeSeatId: 1,
        prioritySeatId: 1,
        step: 'precombatMain',
        landPlaysThisTurn: 0,
      },
    })

    // Play first land (Forest) from hand
    const forestInHand = page.locator('[data-testid="player-hand-cards"] img[alt="Forest"]').first()
    await expect(forestInHand).toHaveClass(/is-rules-castable/)
    await forestInHand.click()
    await expect(page.locator('[data-testid="battlefield-1"] img[alt="Forest"]')).toBeVisible()

    // With Exploration on board, second land (Island) in hand MUST remain playable!
    const islandInHand = page.locator('[data-testid="player-hand-cards"] img[alt="Island"]').first()
    await expect(islandInHand).toHaveClass(/is-rules-castable/)
    await islandInHand.click()
    await expect(page.locator('[data-testid="battlefield-1"] img[alt="Island"]')).toBeVisible()

    // While Automatic rules are on, manual Draw/Untap/Shuffle/Mill/Scry/Surveil are hidden
    // and Sideboard + Hand sit on the same row as the phase track!
    for (const tid of ['btn-draw', 'btn-untap', 'btn-shuffle', 'btn-mill', 'btn-scry', 'btn-surveil']) {
      await expect(page.locator(`[data-testid="${tid}"]`)).toBeHidden()
    }
    await expect(page.locator('#phase-bar-quick-actions')).toBeHidden()
    const phaseTrackBox = await page.locator('[data-testid="phase-track"]').boundingBox()
    const sideboardBox = await page.locator('[data-testid="btn-sideboard"]').boundingBox()
    const handBox = await page.locator('[data-testid="toggle-hand"]').boundingBox()
    expect(phaseTrackBox && sideboardBox && handBox).toBeTruthy()
    expect(Math.abs(sideboardBox!.y - phaseTrackBox!.y)).toBeLessThan(12)
    expect(Math.abs(handBox!.y - phaseTrackBox!.y)).toBeLessThan(12)
  })
})
