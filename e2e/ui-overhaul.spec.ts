import { expect, test } from '@playwright/test'
import { openAndClaimSeat, resetTable, seedTable } from './helpers/table-fixture.ts'

test.describe('UI Overhaul (#344, #354, #355, #343, #345)', () => {
  test.beforeEach(async ({ request }) => {
    await resetTable(request, false)
  })

  test('2-player focus view (#354): shows only self + 1 opponent and switches opponents via commander tiles', async ({ page, request }) => {
    await openAndClaimSeat(page, 1)

    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'You',
          lifeTotal: 40,
          commanderCard: 'The Borg Queen',
          battlefieldCards: ['Swamp', 'Island'],
          handCards: ['Arcane Signet', 'Sol Ring', 'Lightning Bolt', 'Counterspell', 'Swords to Plowshares'],
          mainDeck: ['Swamp', 'Island', 'Mountain'],
        },
        {
          id: 2,
          occupied: true,
          playerName: 'Mimeoplasm',
          lifeTotal: 38,
          commanderCard: 'The Mimeoplasm',
          battlefieldCards: [{ name: 'Command Tower', x: 74, y: 42 }],
          handCount: 7,
          mainDeck: ['Forest', 'Island'],
        },
        {
          id: 3,
          occupied: true,
          playerName: 'Atraxa',
          lifeTotal: 35,
          commanderCard: 'Atraxa, Praetors\' Voice',
          battlefieldCards: [{ name: 'Sol Ring', x: 35, y: 45 }],
          handCount: 4,
          mainDeck: ['Plains'],
        },
        {
          id: 4,
          occupied: true,
          playerName: 'Ur-Dragon',
          lifeTotal: 40,
          commanderCard: 'The Ur-Dragon',
          battlefieldCards: [{ name: 'Mountain', x: 50, y: 50 }],
          handCount: 6,
          mainDeck: ['Mountain'],
        },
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

    // Obsolete 4-player / 2-player layout switcher is removed.
    await expect(page.locator('[data-table-layout]')).toHaveCount(0)

    // Exactly two player panels are visible: self (seat 1) on bottom, opponent (seat 2) on top.
    await expect(page.locator('.player-panel:visible')).toHaveCount(2)
    await expect(page.locator('[data-testid="player-panel-1"]')).toHaveAttribute('data-view-role', 'self')
    await expect(page.locator('[data-testid="player-panel-2"]')).toHaveAttribute('data-view-role', 'opponent')
    await expect(page.locator('[data-testid="player-panel-3"]')).toBeHidden()
    await expect(page.locator('[data-testid="player-panel-4"]')).toBeHidden()

    // Opponent 2's battlefield card is visible and has NO overlaid card name text (#344).
    const opponentCard = page.locator('[data-testid="battlefield-2"] .face-up-card').first()
    await expect(opponentCard).toBeVisible()
    await expect(opponentCard).toHaveText('')
    await expect(opponentCard.locator('img')).toBeVisible()

    // Opponent's fanned hand shows 7 cards at top center.
    await expect(page.locator('[data-testid="opponent-hand-fan"]')).toBeVisible()
    await expect(page.locator('[data-testid="opponent-hand-fan"]')).toHaveAttribute('data-hand-count', '7')

    // Optional visual inspection screenshot when requested.
    if (process.env.CAPTURE_UI_SCREENSHOTS) {
      await page.screenshot({ path: `${process.env.CAPTURE_UI_SCREENSHOTS}/overview-2p.png` })
    }

    // Clicking Seat 3's commander switcher tile swaps the top play area to Seat 3!
    await page.locator('[data-testid="switch-seat-3"]').click()
    await expect(page.locator('[data-testid="player-panel-3"]')).toHaveAttribute('data-view-role', 'opponent')
    await expect(page.locator('[data-testid="player-panel-3"]')).toBeVisible()
    await expect(page.locator('[data-testid="player-panel-2"]')).toBeHidden()
    await expect(page.locator('[data-testid="battlefield-3"] .face-up-card')).toHaveCount(1)
    await expect(page.locator('[data-testid="opponent-hand-fan"]')).toHaveAttribute('data-hand-count', '4')
  })

  test('phase overview bar (#355): sits between battlefields and tracks active phase & combat sub-steps', async ({ page, request }) => {
    await openAndClaimSeat(page, 1)

    await seedTable(request, {
      seats: [
        { id: 1, occupied: true, playerName: 'Alice' },
        { id: 2, occupied: true, playerName: 'Bob' },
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

    // All 7 phases are rendered in the phase track.
    for (const phase of ['untap', 'upkeep', 'draw', 'main1', 'combat', 'main2', 'end']) {
      await expect(page.locator(`[data-testid="phase-step-${phase}"]`)).toBeVisible()
    }

    // Phase bar sits geometrically between opponent battlefield (top) and self battlefield (bottom).
    const oppBox = await page.locator('[data-testid="player-panel-2"]').boundingBox()
    const phaseBox = await page.locator('[data-testid="phase-bar"]').boundingBox()
    const selfBox = await page.locator('[data-testid="player-panel-1"]').boundingBox()
    expect(oppBox && phaseBox && selfBox).toBeTruthy()
    expect(phaseBox!.y).toBeGreaterThanOrEqual(oppBox!.y + oppBox!.height - 2)
    expect(selfBox!.y).toBeGreaterThanOrEqual(phaseBox!.y + phaseBox!.height - 2)

    // Active phase indicator tracks step changes including combat sub-steps.
    await expect(page.locator('[data-testid="phase-step-main1"]')).toHaveAttribute('aria-current', 'step')

    await seedTable(request, {
      reset: false,
      turnState: { step: 'declareAttackers' },
    })
    await expect(page.locator('[data-testid="phase-step-combat"]')).toHaveAttribute('aria-current', 'step')
    await expect(page.locator('[data-phase-substep="combat"]')).toHaveText('Attackers')

    await seedTable(request, {
      reset: false,
      turnState: { step: 'postcombatMain' },
    })
    await expect(page.locator('[data-testid="phase-step-main2"]')).toHaveAttribute('aria-current', 'step')
  })

  test('stack visualization (#343) & zone-change animations (#345): casting a spell shows LIFO stack and resolves cleanly', async ({ page, request }) => {
    await openAndClaimSeat(page, 1)

    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          lifeTotal: 40,
          manaCounters: { red: 2 },
          handCards: ['Lightning Bolt'],
          battlefieldCards: ['Mountain'],
          mainDeck: ['Mountain', 'Forest'],
        },
        {
          id: 2,
          occupied: true,
          playerName: 'Bob',
          lifeTotal: 40,
          battlefieldCards: [{ id: 'bob-bear', name: 'Grizzly Bears', x: 50, y: 50 }],
        },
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

    // Stack panel starts hidden when stack is empty.
    await expect(page.locator('[data-testid="stack-panel"]')).toBeHidden()

    // Click Lightning Bolt in hand -> choose Grizzly Bears in cast dialog.
    const boltInHand = page.locator('[data-testid="player-hand-cards"] img[alt="Lightning Bolt"]')
    await expect(boltInHand).toHaveClass(/is-rules-castable/)
    await boltInHand.click()

    const castDialog = page.locator('#rules-cast-dialog')
    await expect(castDialog).toBeVisible()
    await castDialog.getByRole('button', { name: /Grizzly Bears/i }).click()

    // Stack panel auto-opens with Lightning Bolt targeting Grizzly Bears!
    const stackPanel = page.locator('[data-testid="stack-panel"]')
    await expect(stackPanel).toBeVisible()
    await expect(page.locator('[data-testid="stack-count-badge"]')).toHaveText('1')
    const stackItem = stackPanel.locator('[data-testid="stack-item"]').first()
    await expect(stackItem).toContainText('Lightning Bolt')
    await expect(stackItem).toContainText('#1 · Next')
    await expect(stackItem).toContainText('→ Grizzly Bears')

    // Hovering the stack item highlights the targeted permanent on the battlefield!
    await stackItem.hover()
    await expect(page.locator('[data-battlefield-card-id="bob-bear"]')).toHaveClass(/is-stack-target-highlight/)

    if (process.env.CAPTURE_UI_SCREENSHOTS) {
      await page.screenshot({ path: `${process.env.CAPTURE_UI_SCREENSHOTS}/stack-open.png` })
    }

    // Track zone-flight-ghost creation during Draw action (#345).
    await page.evaluate(() => {
      ;(window as unknown as { __flightEvents: string[] }).__flightEvents = []
      const observer = new MutationObserver((records) => {
        for (const rec of records) {
          for (const node of rec.addedNodes) {
            if (node instanceof HTMLElement && node.dataset.testid === 'zone-flight-ghost') {
              ;(window as unknown as { __flightEvents: string[] }).__flightEvents.push(
                `${node.dataset.fromZone}->${node.dataset.toZone}`,
              )
            }
          }
        }
      })
      observer.observe(document.body, { childList: true })
    })

    // Manual Draw button is hidden while Automatic rules are on; finish game before toggling rules off (#414) to verify manual Draw + zone flight (#345).
    await expect(page.locator('[data-testid="btn-draw"]')).toBeHidden()
    await seedTable(request, {
      seats: [
        { id: 1, occupied: true, playerName: 'Alice', lifeTotal: 40, mainDeck: ['Island'] },
        { id: 2, occupied: true, playerName: 'Bob', lifeTotal: 40 },
      ],
      turnState: { turnNumber: 0, activeSeatId: null, prioritySeatId: null, gameStarted: false, rulesEnabled: true, step: 'precombatMain' },
    })
    await page.locator('[data-testid="toggle-rules"]').click()
    await expect(page.locator('[data-testid="btn-draw"]')).toBeVisible()
    await page.locator('[data-testid="btn-draw"]').click()
    await expect(page.locator('[data-testid="player-hand-cards"] img')).toHaveCount(1)
    const flights = await page.evaluate(
      () => (window as unknown as { __flightEvents: string[] }).__flightEvents,
    )
    expect(flights).toContain('library->hand')
  })

  test('slide-out drawers, hand toggle, and life adjustment controls work smoothly', async ({ page, request }) => {
    await openAndClaimSeat(page, 1)

    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          lifeTotal: 40,
          handCards: ['Island', 'Forest'],
        },
        { id: 2, occupied: true, playerName: 'Bob', lifeTotal: 40 },
      ],
      turnState: { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: false, step: 'precombatMain' },
      gameLog: [{ message: 'Alice cast Sol Ring.', kind: 'card', turnNumber: 1 }],
    })

    // Life adjust +1 on switcher tile (manual sandbox adjustment; blocked while rulesEnabled === true per #414).
    await page.locator('[data-testid="life-inc-1"]').click()
    await expect(page.locator('[data-testid="life-value-1"]')).toHaveText('41')

    // Hand collapse/expand toggle.
    const handTray = page.locator('[data-testid="player-hand"]')
    await page.locator('[data-testid="toggle-hand"]').click()
    await expect(handTray).toHaveClass(/is-collapsed/)
    await page.locator('[data-testid="toggle-hand"]').click()
    await expect(handTray).not.toHaveClass(/is-collapsed/)

    // History slide-out drawer opens non-modally and displays game log entries.
    await page.locator('[data-testid="history-tab"]').click()
    await expect(page.locator('#game-log-dialog')).toBeVisible()
    await expect(page.locator('#game-log-entries')).toContainText('Alice cast Sol Ring.')

    // Switching to Table drawer closes History and opens Table tools with Frontend & Backend versions.
    await page.locator('[data-testid="table-tab"]').click()
    await expect(page.locator('#tools-drawer')).toBeVisible()
    await expect(page.locator('#game-log-dialog')).toBeHidden()
    await expect(page.locator('[data-testid="frontend-version"]')).toHaveText(/^v\d+\.\d+\.\d+$/)
    await expect(page.locator('[data-testid="backend-version"]')).toHaveText(/^v\d+\.\d+\.\d+$/)
  })

  test('Start game button enforces Commander readiness, deals 7 cards, allows mulligan & lock-in into Turn 1', async ({ page, request }) => {
    await openAndClaimSeat(page, 1)

    // Without a 99-card deck + commander, Start game is visible and disabled.
    const startBtn = page.locator('[data-testid="btn-start-game"]')
    await expect(startBtn).toBeVisible()
    await expect(startBtn).toBeDisabled()

    // Seed a valid 99-card Commander deck + Commander and empty play area.
    const deck99 = Array.from({ length: 99 }, () => 'Forest')
    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          commanderCard: 'Omnath, Locus of Mana',
          mainDeck: deck99,
          handCards: [],
          battlefieldCards: [],
        },
      ],
      turnState: {
        turnNumber: 0,
        activeSeatId: 1,
        gameStarted: false,
        rulesEnabled: false,
        mulliganWindowOpen: true,
        step: null,
        stack: [],
      },
    })

    await expect(startBtn).toBeEnabled()
    await startBtn.click()

    // Opening hand of 7 is dealt, Start game hides, and Mulligan + Keep / Lock In appear!
    await expect(startBtn).toBeHidden()
    await expect(page.locator('[data-testid="player-hand-cards"] img')).toHaveCount(7)
    await expect(page.locator('[data-testid="btn-mulligan"]')).toBeVisible()
    await expect(page.locator('[data-testid="btn-keep-hand"]')).toBeVisible()

    // Lock in opening hand -> Turn 1 starts automatically with rules enabled!
    await page.locator('[data-testid="btn-keep-hand"]').click()
    await expect(page.locator('[data-testid="btn-keep-hand"]')).toBeHidden()
    await expect(page.locator('#turn-number')).toContainText('TURN 1')
    await expect(page.locator('[data-testid="phase-step-upkeep"]')).toHaveAttribute('aria-current', 'step')
  })

  test('Card Lookup imports a single-faced Sol Ring printing onto the battlefield cleanly', async ({ page }) => {
    await openAndClaimSeat(page, 1)

    await page.locator('[data-testid="table-tab"]').click()
    await page.locator('#open-card-lookup').click()
    const lookupDialog = page.locator('#card-lookup-dialog')
    await expect(lookupDialog).toBeVisible()

    await page.locator('#card-lookup-input').fill('Sol Ring')
    const firstResult = lookupDialog.locator('.card-lookup-result').first()
    await expect(firstResult).toBeVisible()
    await firstResult.click()

    const importBtn = page.locator('#import-selected-card')
    await expect(importBtn).toBeEnabled()
    await importBtn.click()

    await expect(page.locator('#card-lookup-selection-status')).toContainText('Sol Ring added to your battlefield.')
    await page.locator('#card-lookup-close').click()
    await expect(page.locator('[data-testid="battlefield-1"] .face-up-card')).toHaveCount(1)
  })

  test('Ctrl-hover card zoom works inside modal library-search popups (e.g. Rampant Growth / fetchland)', async ({ page, request }) => {
    await openAndClaimSeat(page, 1)

    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          manaCounters: { green: 2 },
          handCards: ['Rampant Growth'],
          mainDeck: ['Forest', 'Mountain'],
        },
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

    // Cast Rampant Growth -> pass priority -> opens #landcycling-dialog ("Your library").
    await page.locator('[data-testid="player-hand-cards"] img[alt="Rampant Growth"]').click()
    await expect(page.locator('[data-testid="stack-panel"]')).toBeVisible()
    await page.locator('[data-testid="advance-step"]').click()

    const landDialog = page.locator('#landcycling-dialog')
    await expect(landDialog).toBeVisible()
    const firstLandCard = landDialog.locator('.landcycling-card-choice').first()
    await expect(firstLandCard).toBeVisible()

    // Hover a card inside the modal dialog and hold Control -> preview pops up visibly on Top Layer!
    const preview = page.locator('[data-testid="card-preview"]')
    await expect(preview).toBeHidden()
    await firstLandCard.hover()
    await page.keyboard.down('Control')
    await expect(preview).toBeVisible()
    await page.keyboard.up('Control')
    await expect(preview).toBeHidden()
  })

  test('Q/E taps a land for mana (or opens mana choice dialog) and casting auto-taps or prompts when ambiguous', async ({ page, request }) => {
    await openAndClaimSeat(page, 1)

    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
          battlefieldCards: [
            { id: 'f1', name: 'Forest', x: 25, y: 50 },
            { id: 'ot1', name: 'Overgrown Tomb', x: 45, y: 50 },
            { id: 'm1', name: 'Mountain', x: 65, y: 50 },
          ],
          handCards: ['Lightning Bolt', 'Rampant Growth'],
          mainDeck: ['Forest'],
        },
        {
          id: 2,
          occupied: true,
          playerName: 'Bob',
          battlefieldCards: [{ id: 'bob-bear', name: 'Grizzly Bears', x: 50, y: 50 }],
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

    // 1. Pressing E while hovering an untapped basic Forest adds {G} directly to mana pool!
    await page.locator('[data-battlefield-card-id="f1"]').hover()
    await page.keyboard.press('e')
    await expect(page.locator('[data-mana-value="green-1"]')).toHaveText('1')

    // 2. Pressing Q while hovering an untapped Overgrown Tomb opens the mana choice dialog!
    await page.locator('[data-battlefield-card-id="ot1"]').hover()
    await page.keyboard.press('q')
    const manaChoiceDialog = page.locator('#land-mana-choice-dialog')
    await expect(manaChoiceDialog).toBeVisible()
    await page.locator('#land-mana-choice-cancel').click()
    await expect(manaChoiceDialog).toBeHidden()

    // 3. Unambiguous auto-tap: 0 red floating, 1 untapped Mountain -> casting Lightning Bolt auto-taps Mountain!
    await page.locator('[data-testid="player-hand-cards"] img[alt="Lightning Bolt"]').click()
    const castDialog = page.locator('#rules-cast-dialog')
    await expect(castDialog).toBeVisible()
    await castDialog.getByRole('button', { name: /Grizzly Bears/i }).click()
    await expect(page.locator('[data-testid="stack-panel"]')).toBeVisible()
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText('Lightning Bolt')

    // 4. Ambiguous auto-tap: seed 1 Forest + 1 Island + 1 Swamp with 0 floating -> casting Rampant Growth ({1}{G}) opens #auto-tap-dialog!
    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
          battlefieldCards: [
            { id: 'f2', name: 'Forest', x: 25, y: 50 },
            { id: 'i2', name: 'Island', x: 45, y: 50 },
            { id: 's2', name: 'Swamp', x: 65, y: 50 },
          ],
          handCards: ['Rampant Growth'],
          mainDeck: ['Forest'],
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

    await page.locator('[data-testid="player-hand-cards"] img[alt="Rampant Growth"]').click()
    const autoTapDialog = page.locator('[data-testid="auto-tap-dialog"]')
    await expect(autoTapDialog).toBeVisible()
    await page.locator('[data-testid="auto-tap-autopick"]').click()
    await expect(page.locator('[data-testid="auto-tap-confirm"]')).toBeEnabled()
    await page.locator('[data-testid="auto-tap-confirm"]').click()
    await expect(autoTapDialog).toBeHidden()
    await expect(page.locator('[data-testid="stack-panel"]')).toBeVisible()
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText('Rampant Growth')

    // 5. Notices auto-dismiss after a few seconds!
    const notice = page.locator('[data-testid="table-notice"]')
    await expect(notice).not.toBeEmpty()
    await expect(notice).toBeEmpty({ timeout: 6500 })
  })
})
