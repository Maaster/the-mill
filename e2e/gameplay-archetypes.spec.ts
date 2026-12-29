import { expect, test } from '@playwright/test'
import { claimSeatInUi, interceptExternalAssets, openAndClaimSeat, resetTable, seedTable } from './helpers/table-fixture.ts'

test.describe('Automated UI Interaction Archetypes (#346)', () => {
  test.beforeEach(async ({ request }) => {
    await resetTable(request, false)
  })

  test('Archetype 4 & 7: Cast dialog offers modal choices and Kicker option cleanly', async ({ page, request }) => {
    await openAndClaimSeat(page, 1)

    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          manaCounters: { blue: 4, colorless: 2 },
          handCards: ['Into the Roil'],
        },
        {
          id: 2,
          occupied: true,
          playerName: 'Bob',
          battlefieldCards: [{ id: 'bob-sol', name: 'Sol Ring', x: 50, y: 50 }],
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

    await page.locator('[data-testid="player-hand-cards"] img[alt="Into the Roil"]').click()
    const castDialog = page.locator('#rules-cast-dialog')
    await expect(castDialog).toBeVisible()
    const kickerCheckbox = castDialog.getByRole('checkbox', { name: /Pay Kicker: \{1\}\{U\}/i })
    await expect(kickerCheckbox).toBeVisible()
    await kickerCheckbox.check()
    await castDialog.locator('[data-testid="cast-decision-continue"]').click()
    await castDialog.getByRole('button', { name: /Sol Ring/i }).click()

    await expect(page.locator('[data-testid="stack-panel"]')).toBeVisible()
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText('Into the Roil')
  })

  test('Archetype 17: Graveyard context menu exposes Flashback cast permission', async ({ page, request }) => {
    await openAndClaimSeat(page, 1)

    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          manaCounters: { blue: 1, colorless: 2 },
          graveyardCards: ['Think Twice'],
          mainDeck: ['Island', 'Swamp'],
        },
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

    // Open Alice's graveyard rail tile, right-click Think Twice -> Cast with Flashback.
    await page.locator('[data-testid="zone-graveyard-1"]').click()
    const gyDialog = page.locator('#public-zone-dialog')
    await expect(gyDialog).toBeVisible()
    const flashbackCard = gyDialog.locator('.public-zone-card', { hasText: 'Think Twice' })
    await expect(flashbackCard).toBeVisible()
    await flashbackCard.click({ button: 'right' })

    const flashbackMenuItem = page.locator('#card-context-menu [data-card-menu-action="flashback"]')
    await expect(flashbackMenuItem).toBeVisible()
    await flashbackMenuItem.click()

    await expect(page.locator('[data-testid="stack-panel"]')).toBeVisible()
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText('Think Twice')
  })

  test('Archetype 28 & 29: Pregame mulligan, Keep / Lock In, and Sideboard editor', async ({ page, request }) => {
    await openAndClaimSeat(page, 1)

    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          handCards: ['Mountain', 'Swamp', 'Island', 'Forest', 'Plains', 'Sol Ring', 'Lightning Bolt'],
          mainDeck: ['Mountain', 'Swamp', 'Island', 'Forest', 'Plains', 'Sol Ring', 'Lightning Bolt'],
          sideboardCards: ['Negate'],
        },
        {
          id: 2,
          occupied: true,
          playerName: 'Bob',
          handCards: ['Forest', 'Forest', 'Forest', 'Forest', 'Forest', 'Forest', 'Forest'],
        },
      ],
      turnState: {
        turnNumber: 0,
        activeSeatId: 1,
        prioritySeatId: 1,
        gameStarted: true,
        mulliganWindowOpen: true,
        rulesEnabled: true,
        step: 'untap',
        stack: [],
      },
    })

    // Mulligan & Keep buttons are visible during pregame.
    await expect(page.locator('[data-testid="btn-mulligan"]')).toBeVisible()
    await expect(page.locator('[data-testid="btn-keep-hand"]')).toBeVisible()

    // Manual library controls (Shuffle, Scry, etc.) are hidden while Automatic rules are on;
    // Sideboard and Hand live directly on the main phase bar!
    await expect(page.locator('[data-testid="btn-shuffle"]')).toBeHidden()
    await expect(page.locator('[data-testid="btn-scry"]')).toBeHidden()
    await page.locator('[data-testid="btn-sideboard"]').click()
    const sideboardDrawer = page.locator('[data-testid="sideboard-drawer"]')
    await expect(sideboardDrawer).toBeVisible()
    await expect(sideboardDrawer).toContainText('Negate')
    await expect(page.locator('#sideboard-editor-form')).toBeVisible()

    // Lock in opening hand -> button transitions to "Locked In" and disables.
    await page.locator('[data-testid="btn-keep-hand"]').click()
    await expect(page.locator('[data-testid="btn-keep-hand"]')).toHaveText('Locked In')
    await expect(page.locator('[data-testid="btn-keep-hand"]')).toBeDisabled()
  })

  test('Archetype 27 & 31: Two-browser-context redaction & opponent-chooser prompt isolation', async ({ browser, request }) => {
    const ctx1 = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page1 = await ctx1.newPage()
    const page2 = await ctx2.newPage()

    try {
      await interceptExternalAssets(page1)
      await interceptExternalAssets(page2)

      await page1.goto('/table/default')
      await claimSeatInUi(page1, 1)
      await page1.locator('[data-testid="player-panel-1"][data-view-role="self"]').waitFor({ state: 'visible' })

      await page2.goto('/table/default')
      await claimSeatInUi(page2, 2)
      await page2.locator('[data-testid="player-panel-2"][data-view-role="self"]').waitFor({ state: 'visible' })

      await seedTable(request, {
        seats: [
          {
            id: 1,
            occupied: true,
            playerName: 'Alice',
            handCards: ['Black Lotus'],
            sideboardCards: ['Ancestral Recall'],
            battlefieldCards: [{
              id: 'secret-morph',
              name: 'Willbender',
              isFlipped: true,
              faceDownIdentityVisible: false,
              x: 45,
              y: 50,
            }],
          },
          {
            id: 2,
            occupied: true,
            playerName: 'Bob',
            handCards: ['Forest'],
          },
        ],
        turnState: {
          turnNumber: 2,
          activeSeatId: 1,
          prioritySeatId: 2,
          rulesEnabled: true,
          step: 'precombatMain',
          stack: [],
          pendingKeywordChoice: {
            kind: 'effect-decision',
            chooserSeatId: 2,
            controllerSeatId: 1,
            sourceCardName: 'Opponent Prompt Test',
            prompt: 'Bob, choose an option.',
            decision: {
              type: 'yesNo',
              prompt: 'Bob, accept this offer?',
              yesLabel: 'Accept',
              noLabel: 'Decline',
            },
          },
        },
      })

      // Seat 1 sees Black Lotus in hand; Seat 2 must NEVER see Black Lotus or Willbender's identity.
      await expect(page1.locator('[data-testid="player-hand-cards"] img[alt="Black Lotus"]')).toBeVisible()
      await expect(page2.locator('body')).not.toContainText('Black Lotus')
      await expect(page2.locator('body')).not.toContainText('Ancestral Recall')

      const morphSeenByBob = page2.locator('[data-battlefield-card-id="secret-morph"] img')
      await expect(morphSeenByBob).toBeVisible()
      await expect(morphSeenByBob).toHaveAttribute('src', /card-back\.webp/)

      // Opponent-chooser modal opens ONLY in Seat 2's browser tab, NOT Seat 1's!
      await expect(page2.locator('#keyword-choice-dialog')).toBeVisible()
      await expect(page2.locator('#keyword-choice-dialog')).toContainText('Accept')
      await expect(page1.locator('#keyword-choice-dialog')).toBeHidden()
    } finally {
      await ctx1.close()
      await ctx2.close()
    }
  })

  test('Archetype 11: Multi-step activation dialog adds activated ability onto the visualized stack', async ({ page, request }) => {
    await openAndClaimSeat(page, 1)

    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          manaCounters: { red: 2 },
          battlefieldCards: [
            { id: 'lavamancer', name: 'Grim Lavamancer', x: 35, y: 50 },
          ],
          graveyardCards: ['Mountain', 'Island'],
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

    // Right-click Grim Lavamancer on battlefield -> Activate ability -> multi-step dialog.
    const lavamancer = page.locator('[data-battlefield-card-id="lavamancer"]')
    await expect(lavamancer).toBeVisible()
    await lavamancer.click({ button: 'right' })

    const activateMenuItem = page.locator('#card-context-menu [data-card-menu-action="activate-land"]')
    await expect(activateMenuItem).toBeVisible()
    await activateMenuItem.click()

    const activateDialog = page.locator('dialog.rules-activate-dialog')
    await expect(activateDialog).toBeVisible()

    // Step 1: Choose target (Grizzly Bears).
    await activateDialog.getByRole('button', { name: /Grizzly Bears/i }).click()

    // Step 2: Exile 2 cards from graveyard cost part -> select both checkboxes, then Continue.
    const checkboxes = activateDialog.locator('input[type="checkbox"]')
    await expect(checkboxes).toHaveCount(2)
    await checkboxes.nth(0).check()
    await checkboxes.nth(1).check()
    await activateDialog.locator('.rules-activate-continue').click()

    // Activated ability lands on the visualized Stack panel targeting Grizzly Bears!
    await expect(page.locator('[data-testid="stack-panel"]')).toBeVisible()
    const topStack = page.locator('[data-testid="stack-item"]').first()
    await expect(topStack).toContainText('Ability')
    await expect(topStack).toContainText('→ Grizzly Bears')
  })

  test('Archetype 24: Combat attacker declaration updates battlefield badge and phase overview', async ({ page, request }) => {
    await openAndClaimSeat(page, 1)

    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          battlefieldCards: [{ id: 'alice-bear', name: 'Grizzly Bears', x: 45, y: 50 }],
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
        step: 'declareAttackers',
        stack: [],
      },
    })

    await expect(page.locator('[data-testid="phase-step-combat"]')).toHaveAttribute('aria-current', 'step')
    await expect(page.locator('[data-phase-substep="combat"]')).toHaveText('Attackers')

    const attacker = page.locator('[data-battlefield-card-id="alice-bear"]')
    await attacker.click({ button: 'right' })
    const declareMenu = page.locator('#card-context-menu [data-card-menu-action="declare-attacker"]')
    await expect(declareMenu).toBeVisible()
    await declareMenu.click()

    const combatDialog = page.locator('#combat-choice-dialog')
    await expect(combatDialog).toBeVisible()
    await page.locator('#combat-choice-submit').click()

    await expect(attacker.locator('.combat-declaration-badge')).toContainText('Attacking Bob')
  })
})
