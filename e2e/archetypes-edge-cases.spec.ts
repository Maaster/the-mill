import { expect, test } from '@playwright/test'
import { openAndClaimSeat, resetTable, seedTable } from './helpers/table-fixture.ts'

test.describe('Client/Server UI Edge-Case Fixes (#346 follow-up)', () => {
  test.beforeEach(async ({ request }) => {
    await resetTable(request, false)
  })

  test('Cunning Giant: resolve-combat-damage forwards pendingKeywordChoice to #keyword-choice-dialog and finishes damage cleanly', async ({ page, request }) => {
    await openAndClaimSeat(page, 1)

    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          lifeTotal: 20,
          battlefieldCards: [
            { id: 'alice-giant', name: 'Cunning Giant', x: 40, y: 50, summoningSick: false },
          ],
        },
        {
          id: 2,
          occupied: true,
          playerName: 'Bob',
          lifeTotal: 20,
          battlefieldCards: [
            { id: 'bob-wurm', name: 'Craw Wurm', x: 50, y: 50 },
          ],
        },
      ],
      turnState: {
        turnNumber: 4,
        activeSeatId: 1,
        prioritySeatId: 1,
        rulesEnabled: true,
        step: 'combatDamage',
        damageResolved: false,
        attackers: [{ cardId: 'alice-giant', attackerSeatId: 1, defenderSeatId: 2 }],
        blockers: [],
        stack: [],
      },
    })

    // Click Resolve Combat Damage -> server pauses for Cunning Giant's custom damage assignment choice.
    const advanceBtn = page.locator('[data-testid="advance-step"]')
    await expect(advanceBtn).toBeVisible()
    await expect(advanceBtn).toBeEnabled()
    await advanceBtn.click()

    const choiceDialog = page.locator('#keyword-choice-dialog')
    await expect(choiceDialog).toBeVisible()
    await expect(choiceDialog).toContainText(/Cunning Giant/i)

    // Assign Cunning Giant's 4 damage to Bob's Craw Wurm (6/4 -> lethal).
    await choiceDialog.getByRole('button', { name: /Craw Wurm/i }).click()
    await expect(choiceDialog).toBeHidden()

    // Craw Wurm died in combat, Bob stayed at 20 life, and Alice regained priority (damageResolved = true).
    await expect(page.locator('[data-testid="battlefield-2"] button.face-up-card[data-battlefield-card-id="bob-wurm"]')).toHaveCount(0)
    await expect(page.locator('[data-testid="life-value-2"]')).toHaveText('20')
    await expect(advanceBtn).toBeEnabled()
  })

  test('Piracy: opponent land tap menu is disabled without Piracy and enabled with Piracy active', async ({ page, request }) => {
    await openAndClaimSeat(page, 1)

    // 1. Without Piracy: right-clicking Bob's Forest shows tap-land disabled.
    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          manaCounters: { green: 0 },
        },
        {
          id: 2,
          occupied: true,
          playerName: 'Bob',
          battlefieldCards: [
            { id: 'bob-forest', name: 'Forest', x: 45, y: 50 },
          ],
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

    const bobForest = page.locator('[data-testid="battlefield-2"] button.face-up-card[data-battlefield-card-id="bob-forest"]')
    await expect(bobForest).toBeVisible()
    await bobForest.click({ button: 'right' })
    const contextMenu = page.locator('#card-context-menu')
    await expect(contextMenu).toBeVisible()
    const tapLandItem = contextMenu.locator('[data-card-menu-action="tap-land"]')
    await expect(tapLandItem).toBeVisible()
    await expect(tapLandItem).toBeDisabled()
    await page.keyboard.press('Escape')

    // 2. With Piracy active for Alice: tapping Bob's Forest via context menu succeeds and taps Bob's Forest!
    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          manaCounters: { green: 0 },
        },
        {
          id: 2,
          occupied: true,
          playerName: 'Bob',
          battlefieldCards: [
            { id: 'bob-forest', name: 'Forest', x: 45, y: 50 },
          ],
        },
      ],
      turnState: {
        turnNumber: 3,
        activeSeatId: 1,
        prioritySeatId: 1,
        rulesEnabled: true,
        step: 'precombatMain',
        playerEffects: [
          { kind: 'tapOpponentLandsForMana', seatId: 1, expiresAtTurnNumber: 3 },
        ],
        stack: [],
      },
    })

    await expect(bobForest).toBeVisible()
    await bobForest.click({ button: 'right' })
    await expect(contextMenu).toBeVisible()
    await expect(tapLandItem).toBeEnabled()
    await tapLandItem.click()
    await expect(contextMenu).toBeHidden()

    // Bob's Forest is now tapped (rotation 90deg) and table notice confirms tapping for Green mana.
    await expect(page.locator('#table-notice')).toContainText(/Forest|Green/i)
    await expect.poll(() => bobForest.evaluate((el) => (el as HTMLElement).style.getPropertyValue('--card-rotation').trim())).toBe('90deg')
  })

  test('Nowhere to Run: opponent Hexproof creature is hidden from #rules-cast-dialog without it and targetable with it', async ({ page, request }) => {
    await openAndClaimSeat(page, 1)

    // 1. Without Nowhere to Run: Invisible Stalker (Hexproof) is excluded from Lightning Bolt's targets.
    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          manaCounters: { red: 1 },
          handCards: ['Lightning Bolt'],
        },
        {
          id: 2,
          occupied: true,
          playerName: 'Bob',
          battlefieldCards: [
            { id: 'bob-stalker', name: 'Invisible Stalker', x: 45, y: 50 },
          ],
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

    await page.locator('[data-testid="player-hand-cards"] img[alt="Lightning Bolt"]').click()
    const castDialog = page.locator('#rules-cast-dialog')
    await expect(castDialog).toBeVisible()
    await expect(castDialog.locator('#rules-cast-targets button.rules-cast-target', { hasText: /Invisible Stalker/i })).toHaveCount(0)
    await castDialog.locator('#rules-cast-close').click()
    await expect(castDialog).toBeHidden()

    // 2. With Nowhere to Run on Alice's battlefield: Invisible Stalker IS targetable and cast succeeds!
    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          manaCounters: { red: 1 },
          handCards: ['Lightning Bolt'],
          battlefieldCards: [
            { id: 'alice-nowhere', name: 'Nowhere to Run', x: 40, y: 50 },
          ],
        },
        {
          id: 2,
          occupied: true,
          playerName: 'Bob',
          battlefieldCards: [
            { id: 'bob-stalker', name: 'Invisible Stalker', x: 45, y: 50 },
          ],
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

    await page.locator('[data-testid="player-hand-cards"] img[alt="Lightning Bolt"]').click()
    await expect(castDialog).toBeVisible()
    const stalkerTarget = castDialog.locator('#rules-cast-targets button.rules-cast-target', { hasText: /Invisible Stalker/i })
    await expect(stalkerTarget).toHaveCount(1)
    await stalkerTarget.click()
    await expect(castDialog).toBeHidden()
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText('Lightning Bolt')
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText('Invisible Stalker')
  })

  test('Valgavoth, Terror Eater & Share the Spoils: exilePlaySeatIds exposes Cast from exile and Play exiled land on opponent exile cards', async ({ page, request }) => {
    await openAndClaimSeat(page, 1)

    // 1. Valgavoth, Terror Eater: cast Bob's linked exiled Grizzly Bears by paying 2 life (0 mana).
    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          lifeTotal: 20,
          manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
          battlefieldCards: [
            { id: 'alice-valg', name: 'Valgavoth, Terror Eater', x: 40, y: 50 },
          ],
        },
        {
          id: 2,
          occupied: true,
          playerName: 'Bob',
          exileCards: [
            { id: 'bob-exiled-bear', name: 'Grizzly Bears', ownerSeatId: 2, exiledWithCardId: 'alice-valg' },
          ],
        },
      ],
      turnState: {
        turnNumber: 5,
        activeSeatId: 1,
        prioritySeatId: 1,
        rulesEnabled: true,
        step: 'precombatMain',
        stack: [],
      },
    })

    await page.getByRole('button', { name: /View Northeast seat exile/i }).click()
    const zoneDialog = page.locator('#public-zone-dialog')
    await expect(zoneDialog).toBeVisible()
    const exiledBear = zoneDialog.locator('img[alt="Grizzly Bears"]')
    await expect(exiledBear).toBeVisible()
    await exiledBear.click({ button: 'right' })

    const contextMenu = page.locator('#card-context-menu')
    await expect(contextMenu).toBeVisible()
    const castFromExile = contextMenu.locator('[data-card-menu-action="cast-land-impulse"]')
    await expect(castFromExile).toBeVisible()
    await expect(castFromExile).toBeEnabled()
    await castFromExile.click()

    // Valgavoth cast succeeds with 0 mana (pays 2 life -> 18) and places Grizzly Bears on stack!
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText('Grizzly Bears')
    await expect(page.locator('[data-testid="life-value-1"]')).toHaveText('18')
    if (await zoneDialog.isVisible()) {
      await zoneDialog.locator('#public-zone-dialog-close').click()
      await expect(zoneDialog).toBeHidden()
    }

    // 2. Share the Spoils: play Bob's linked exiled Island onto Alice's battlefield during Alice's turn.
    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          battlefieldCards: [
            { id: 'alice-sts', name: 'Share the Spoils', x: 40, y: 50 },
          ],
        },
        {
          id: 2,
          occupied: true,
          playerName: 'Bob',
          exileCards: [
            { id: 'bob-exiled-island', name: 'Island', ownerSeatId: 2, exiledWithCardId: 'alice-sts' },
          ],
        },
      ],
      turnState: {
        turnNumber: 5,
        activeSeatId: 1,
        prioritySeatId: 1,
        rulesEnabled: true,
        step: 'precombatMain',
        stack: [],
      },
    })

    await page.getByRole('button', { name: /View Northeast seat exile/i }).click()
    await expect(zoneDialog).toBeVisible()
    const exiledIsland = zoneDialog.locator('img[alt="Island"]')
    await expect(exiledIsland).toBeVisible()
    await exiledIsland.click({ button: 'right' })

    await expect(contextMenu).toBeVisible()
    const playExiledLand = contextMenu.locator('[data-card-menu-action="play-land-impulse"]')
    await expect(playExiledLand).toBeVisible()
    await expect(playExiledLand).toBeEnabled()
    await playExiledLand.click()

    // Bob's exiled Island is now on Alice's battlefield!
    await expect(page.locator('[data-testid="battlefield-1"] button.face-up-card[data-battlefield-card-id="bob-exiled-island"]')).toBeVisible()
  })
})
