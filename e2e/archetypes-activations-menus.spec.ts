import { expect, test } from '@playwright/test'
import { openAndClaimSeat, resetTable, seedTable } from './helpers/table-fixture.ts'

test.describe('Activations & Dynamic Play Permission Archetypes (#346 — #12–#20 & Vengeance/TRK batch)', () => {
  test.beforeEach(async ({ request }) => {
    await resetTable(request, false)
  })

  test('Archetype 12: Divided activation amounts (Mogg Mob) & filtered graveyard target (Groundskeeper)', async ({ page, request }) => {
    await openAndClaimSeat(page, 1)

    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          manaCounters: { green: 1, colorless: 1 },
          battlefieldCards: [
            { id: 'mogg', name: 'Mogg Mob', x: 35, y: 50 },
            { id: 'gk', name: 'Groundskeeper', x: 55, y: 50 },
          ],
          graveyardCards: [
            { id: 'gy-forest', name: 'Forest' },
            { id: 'gy-bear', name: 'Grizzly Bears' },
          ],
        },
        {
          id: 2,
          occupied: true,
          playerName: 'Bob',
          battlefieldCards: [
            { id: 'b1', name: 'Grizzly Bears', x: 40, y: 50 },
            { id: 'b2', name: 'Runeclaw Bear', x: 60, y: 50 },
          ],
        },
      ],
      turnState: { turnNumber: 2, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true, step: 'precombatMain', stack: [] },
    })

    // 1. Mogg Mob: counted targets + divided shares validation.
    await page.locator('[data-battlefield-card-id="mogg"]').click({ button: 'right' })
    await page.locator('#card-context-menu [data-card-menu-action="activate-land"]').click()
    const dialog = page.locator('dialog.rules-activate-dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog.locator('.rules-activate-continue')).toBeDisabled()

    await dialog.locator('label', { hasText: 'Grizzly Bears' }).locator('input[type="checkbox"]').check()
    await dialog.locator('label', { hasText: 'Runeclaw Bear' }).locator('input[type="checkbox"]').check()
    await expect(dialog.locator('.rules-activate-continue')).toBeEnabled()
    await dialog.locator('.rules-activate-continue').click()

    // Divide step: prior answer shown, invalid 0 share & wrong sum keep Continue disabled.
    await expect(dialog.locator('.rules-activate-answers li')).toHaveCount(1)
    const inputs = dialog.locator('input[type="number"]')
    await expect(inputs).toHaveCount(2)
    await inputs.nth(0).fill('0')
    await expect(dialog.locator('.rules-activate-continue')).toBeDisabled()
    await inputs.nth(0).fill('3')
    await expect(dialog.locator('.rules-activate-continue')).toBeDisabled()
    await inputs.nth(0).fill('2')
    await inputs.nth(1).fill('1')
    await expect(dialog.locator('.rules-activate-continue')).toBeEnabled()
    await dialog.locator('.rules-activate-continue').click()

    await expect(dialog).toBeHidden()
    await expect(page.locator('[data-battlefield-card-id="mogg"]')).toHaveCount(0)
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText('Ability')

    // 2. Groundskeeper: graveyard target picker shows ONLY basic land (Forest, not Island).
    await page.locator('[data-battlefield-card-id="gk"]').click({ button: 'right' })
    await page.locator('#card-context-menu [data-card-menu-action="activate-land"]').click()
    await expect(dialog).toBeVisible()
    const gkTargets = dialog.locator('button.rules-cast-target')
    await expect(gkTargets).toHaveCount(1)
    await expect(gkTargets.first()).toContainText(/Forest.*graveyard/i)
    await gkTargets.first().click()
    await expect(dialog).toBeHidden()
    await expect(page.locator('[data-testid="stack-item"]')).toHaveCount(2)
  })

  test('Archetype 13: Per-turn activation limit (Vampire Bats) & sacrifice prohibition (Yasharn)', async ({ page, request }) => {
    await openAndClaimSeat(page, 1)

    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          manaCounters: { black: 4 },
          battlefieldCards: [
            { id: 'bats', name: 'Vampire Bats', x: 30, y: 50 },
            { id: 'seer', name: 'Viscera Seer', x: 50, y: 50 },
            { id: 'bear', name: 'Grizzly Bears', x: 70, y: 50 },
          ],
        },
        {
          id: 2,
          occupied: true,
          playerName: 'Bob',
          battlefieldCards: [{ id: 'yasharn', name: 'Yasharn, Implacable Earth', x: 50, y: 50 }],
        },
      ],
      turnState: { turnNumber: 2, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true, step: 'precombatMain', stack: [] },
    })

    // Vampire Bats: 2 activations succeed, 3rd refused with notice.
    const bats = page.locator('[data-battlefield-card-id="bats"]')
    for (let i = 1; i <= 2; i += 1) {
      await bats.click({ button: 'right' })
      await page.locator('#card-context-menu [data-card-menu-action="activate-land"]').click()
      await expect(page.locator('[data-testid="stack-item"]')).toHaveCount(i)
    }
    await bats.click({ button: 'right' })
    await page.locator('#card-context-menu [data-card-menu-action="activate-land"]').click()
    await expect(page.locator('[data-testid="stack-item"]')).toHaveCount(2)
    await expect(page.locator('[data-testid="table-notice"]')).toContainText(/2 times each turn/i)

    // Yasharn blocks Viscera Seer sacrificing a nonland permanent.
    await page.locator('[data-battlefield-card-id="seer"]').click({ button: 'right' })
    await page.locator('#card-context-menu [data-card-menu-action="activate-land"]').click()
    const dialog = page.locator('dialog.rules-activate-dialog')
    await expect(dialog).toBeVisible()
    await dialog.locator('label', { hasText: 'Grizzly Bears' }).locator('input[type="checkbox"]').check()
    await dialog.locator('.rules-activate-continue').click()
    await expect(page.locator('[data-testid="table-notice"]')).toContainText(/Yasharn|cannot sacrifice/i)
    await expect(page.locator('[data-battlefield-card-id="bear"]')).toBeVisible()
  })

  test('Archetype 14: Inherited planeswalker loyalty abilities (Kasmina, Enigma Sage -> Jace Beleren)', async ({ page, request }) => {
    await openAndClaimSeat(page, 1)

    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          battlefieldCards: [
            { id: 'kasmina', name: 'Kasmina, Enigma Sage', numberCounter: 2, x: 35, y: 50 },
            { id: 'jace', name: 'Jace Beleren', numberCounter: 3, x: 60, y: 50 },
          ],
          mainDeck: ['Island', 'Swamp'],
        },
        { id: 2, occupied: true, playerName: 'Bob' },
      ],
      turnState: { turnNumber: 2, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true, step: 'precombatMain', stack: [] },
    })

    await page.locator('[data-battlefield-card-id="jace"]').click({ button: 'right' })
    await page.locator('#card-context-menu [data-card-menu-action="activate-land"]').click()
    const dialog = page.locator('dialog.rules-activate-dialog')
    await expect(dialog).toBeVisible()
    // Jace's 3 loyalty abilities + Kasmina's 3 inherited loyalty abilities = 6 buttons.
    await expect(dialog.locator('button.rules-cast-target')).toHaveCount(6)
    await dialog.getByRole('button', { name: /Scry 1/i }).click()
    await expect(dialog).toBeHidden()
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText('Ability')
  })

  test('Archetype 15: Non-battlefield zone activations (Scrapheap Scrounger in GY & Yuriko Commander Ninjutsu)', async ({ page, request }) => {
    await openAndClaimSeat(page, 1)

    // 1. Scrapheap Scrounger from graveyard (excludes itself from exile cost).
    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          manaCounters: { black: 1, colorless: 1 },
          graveyardCards: [
            { id: 'scrounger', name: 'Scrapheap Scrounger' },
            { id: 'gy-bear', name: 'Grizzly Bears' },
          ],
        },
        { id: 2, occupied: true, playerName: 'Bob' },
      ],
      turnState: { turnNumber: 2, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true, step: 'precombatMain', stack: [] },
    })

    await page.locator('[data-testid="zone-graveyard-1"]').click()
    const gyDialog = page.locator('#public-zone-dialog')
    await expect(gyDialog).toBeVisible()
    await gyDialog.locator('.public-zone-card', { hasText: 'Scrapheap Scrounger' }).click({ button: 'right' })
    await page.locator('#card-context-menu [data-card-menu-action="activate-land"]').click()

    const actDialog = page.locator('dialog.rules-activate-dialog')
    await expect(actDialog).toBeVisible()
    const costLabels = actDialog.locator('label')
    await expect(costLabels).toHaveCount(1)
    await expect(costLabels.first()).toContainText('Grizzly Bears')
    await costLabels.first().locator('input[type="checkbox"]').check()
    await actDialog.locator('.rules-activate-continue').click()
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText('Ability')
    await expect(page.locator('[data-exile-count="1"]')).toHaveText('1')
    await gyDialog.getByRole('button', { name: /Close/i }).click()
    await expect(gyDialog).toBeHidden()

    // 2. Yuriko Commander Ninjutsu from command zone.
    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          manaCounters: { blue: 1, black: 1 },
          commanderCard: { id: 'yuriko', name: "Yuriko, the Tiger's Shadow" },
          battlefieldCards: [{ id: 'ornithopter', name: 'Ornithopter', x: 45, y: 50, rotation: 90 }],
        },
        { id: 2, occupied: true, playerName: 'Bob' },
      ],
      turnState: {
        turnNumber: 3,
        activeSeatId: 1,
        prioritySeatId: 1,
        rulesEnabled: true,
        step: 'declareBlockers',
        attackersFinalized: true,
        blockersFinalized: true,
        attackers: [{ cardId: 'ornithopter', defendingSeatId: 2 }],
        blockers: [],
        stack: [],
      },
    })

    await page.locator('[data-command-slot="commander-1"] .command-zone-card').click({ button: 'right' })
    await page.locator('#card-context-menu [data-card-menu-action="ninjutsu"]').click()
    const promptDialog = page.locator('[data-testid="prompt-dialog"]')
    await expect(promptDialog).toBeVisible()
    await promptDialog.getByRole('button', { name: /Ornithopter/i }).click()
    await expect(promptDialog).toBeHidden()
    await expect(page.locator('[data-testid="player-hand-cards"] img[alt="Ornithopter"]')).toBeVisible()
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText('Yuriko')
  })

  test('Archetype 16: Saga Read Ahead chapter selection (Barbara Wright) & Station prompt (Tapestry Warden)', async ({ page, request }) => {
    await openAndClaimSeat(page, 1)

    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          manaCounters: { black: 1, colorless: 4 },
          battlefieldCards: [
            { id: 'bw', name: 'Barbara Wright', x: 25, y: 50 },
            { id: 'seriema', name: 'The Seriema', x: 45, y: 50 },
            { id: 'tw', name: 'Tapestry Warden', x: 65, y: 50 },
            { id: 'wall', name: 'Wall of Omens', x: 85, y: 50 },
          ],
          handCards: [{ id: 'saga', name: 'The Eldest Reborn' }],
        },
        { id: 2, occupied: true, playerName: 'Bob' },
      ],
      turnState: { turnNumber: 3, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true, step: 'precombatMain', stack: [] },
    })

    const castDialog = page.locator('#rules-cast-dialog')

    // 1. Read Ahead chapter selector granted by Barbara Wright.
    await page.locator('[data-testid="player-hand-cards"] img[alt="The Eldest Reborn"]').click()
    await expect(castDialog).toBeVisible()
    await expect(castDialog.locator('#rules-cast-read-ahead-option')).toBeVisible()
    await castDialog.locator('#rules-cast-read-ahead-chapter').selectOption('2')
    await castDialog.getByRole('button', { name: /Cast The Eldest Reborn/i }).click()
    await expect(castDialog).toBeHidden()
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText('The Eldest Reborn')

    // 2. Station prompt on The Seriema tapping Wall of Omens (sorcery speed -> clean empty stack).
    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          battlefieldCards: [
            { id: 'seriema', name: 'The Seriema', x: 45, y: 50 },
            { id: 'tw', name: 'Tapestry Warden', x: 65, y: 50 },
            { id: 'wall', name: 'Wall of Omens', x: 85, y: 50 },
          ],
        },
        { id: 2, occupied: true, playerName: 'Bob' },
      ],
      turnState: { turnNumber: 3, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true, step: 'precombatMain', stack: [] },
    })

    await page.locator('[data-battlefield-card-id="seriema"]').click({ button: 'right' })
    await page.locator('#card-context-menu [data-card-menu-action="station"]').click()
    const stationDialog = page.locator('[data-testid="prompt-dialog"]')
    await expect(stationDialog).toBeVisible()
    await expect(stationDialog.locator('.rules-cast-targets')).not.toContainText('The Seriema')
    await stationDialog.getByRole('button', { name: /Wall of Omens/i }).click()
    await expect(stationDialog).toBeHidden()
    await expect(page.locator('[data-battlefield-card-id="wall"]')).toHaveAttribute('style', /--card-rotation:\s*90deg/)
  })

  test('Archetype 17 & 18: Graveyard (Mayhem, Crucible, Emry) and Exile (cast, land play, expired) permissions', async ({ page, request }) => {
    await openAndClaimSeat(page, 1)

    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          manaCounters: { red: 2, colorless: 2 },
          battlefieldCards: [
            { id: 'gg', name: 'Norman Osborn // Green Goblin', isTransformed: true, x: 30, y: 50 },
            { id: 'crucible', name: 'Crucible of Worlds', x: 50, y: 50 },
          ],
          graveyardCards: [
            { id: 'gy-bolt', name: 'Lightning Bolt' },
            { id: 'gy-forest', name: 'Forest' },
            { id: 'gy-sol', name: 'Sol Ring', graveyardCastPermission: { controllerSeatId: 1, sourceCardId: 'emry', grantedAtTurnNumber: 2 } },
          ],
          exileCards: [
            { id: 'ex-bolt', name: 'Lightning Bolt', landImpulsePermission: { controllerSeatId: 1, grantedAtTurnNumber: 2, duration: 'endOfCurrentTurn', kind: 'play' } },
            { id: 'ex-expired', name: 'Opt', landImpulsePermission: { controllerSeatId: 1, grantedAtTurnNumber: 1, duration: 'endOfCurrentTurn', kind: 'play' } },
          ],
        },
        {
          id: 2,
          occupied: true,
          playerName: 'Bob',
          battlefieldCards: [{ id: 'bob-bear', name: 'Grizzly Bears', x: 50, y: 50 }],
        },
      ],
      turnState: {
        turnNumber: 2,
        activeSeatId: 1,
        prioritySeatId: 1,
        rulesEnabled: true,
        step: 'precombatMain',
        discardedCardIdsThisTurn: ['gy-bolt'],
        stack: [],
      },
    })

    const pubDialog = page.locator('#public-zone-dialog')
    const castDialog = page.locator('#rules-cast-dialog')

    // Graveyard permissions: Play land (empty stack), Emry sorcery-speed artifact cast, then Mayhem instant cast.
    await page.locator('[data-testid="zone-graveyard-1"]').click()
    await expect(pubDialog).toBeVisible()

    await pubDialog.locator('.public-zone-card', { hasText: 'Forest' }).click({ button: 'right' })
    await page.locator('#card-context-menu [data-card-menu-action="play-graveyard-land"]').click()
    await expect(page.locator('[data-battlefield="1"] img[alt="Forest"]')).toBeVisible()

    await pubDialog.locator('.public-zone-card', { hasText: 'Sol Ring' }).click({ button: 'right' })
    await page.locator('#card-context-menu [data-card-menu-action="graveyard-permission-cast"]').click()
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText('Sol Ring')

    await pubDialog.locator('.public-zone-card', { hasText: 'Lightning Bolt' }).click({ button: 'right' })
    await page.locator('#card-context-menu [data-card-menu-action="mayhem"]').click()
    await expect(castDialog).toBeVisible()
    await castDialog.getByRole('button', { name: /Grizzly Bears/i }).click()
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText('Lightning Bolt')
    await pubDialog.getByRole('button', { name: /Close/i }).click()
    await expect(pubDialog).toBeHidden()

    // Exile permissions: expired Opt hides cast action, valid Lightning Bolt casts from exile.
    await page.locator('[data-testid="zone-exile-1"]').click()
    await expect(pubDialog).toBeVisible()

    await pubDialog.locator('.public-zone-card', { hasText: 'Opt' }).click({ button: 'right' })
    await expect(page.locator('#card-context-menu [data-card-menu-action="cast-land-impulse"]')).toBeHidden()
    await page.keyboard.press('Escape')

    await pubDialog.locator('.public-zone-card', { hasText: 'Lightning Bolt' }).click({ button: 'right' })
    await page.locator('#card-context-menu [data-card-menu-action="cast-land-impulse"]').click()
    await expect(castDialog).toBeVisible()
    await castDialog.getByRole('button', { name: /Grizzly Bears/i }).click()
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText('Lightning Bolt')
  })

  test('Archetype 19: Library-top cast (Fourth Doctor), granted Warp/Weftwalking offers, & life commander tax (Liesa)', async ({ page, request }) => {
    await openAndClaimSeat(page, 1)

    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          lifeTotal: 40,
          manaCounters: { red: 3, colorless: 3 },
          battlefieldCards: [
            { id: 'doc', name: 'The Fourth Doctor', x: 25, y: 50 },
            { id: 'tannuk', name: 'Tannuk, Steadfast Second', x: 50, y: 50 },
            { id: 'weft', name: 'Weftwalking', x: 75, y: 50 },
          ],
          handCards: [{ id: 'h-sol', name: 'Sol Ring' }],
          mainDeck: [{ id: 'top-ring', name: 'Sol Ring' }],
        },
        { id: 2, occupied: true, playerName: 'Bob' },
      ],
      turnState: { turnNumber: 2, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true, step: 'precombatMain', stack: [] },
    })

    const castDialog = page.locator('#rules-cast-dialog')

    // 1. Library-top historic cast via The Fourth Doctor exposes Weftwalking free offer & Tannuk Warp option.
    const topBtn = page.locator('[data-library-top-card="1"]')
    await expect(topBtn).toBeVisible()
    await expect(topBtn).toContainText('Top: Sol Ring')
    await topBtn.click()
    await expect(castDialog).toBeVisible()
    await expect(castDialog.locator('#rules-cast-warp-option')).toBeVisible()
    await expect(castDialog.locator('#rules-cast-cost-alternative')).toBeVisible()
    await castDialog.getByRole('button', { name: /Cast Sol Ring/i }).click()
    await expect(castDialog).toBeHidden()
    // Casting historic Sol Ring from top of library stacks Sol Ring + The Fourth Doctor's Food trigger.
    await expect(page.locator('[data-testid="stack-panel"]')).toContainText('Sol Ring')

    // 2. Granted Warp from hand via Tannuk, Steadfast Second.
    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          manaCounters: { red: 1, colorless: 2 },
          battlefieldCards: [{ id: 'tannuk', name: 'Tannuk, Steadfast Second', x: 50, y: 50 }],
          handCards: [{ id: 'h-sol', name: 'Sol Ring' }],
        },
        { id: 2, occupied: true, playerName: 'Bob' },
      ],
      turnState: { turnNumber: 2, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true, step: 'precombatMain', stack: [] },
    })

    await page.locator('[data-testid="player-hand-cards"] img[alt="Sol Ring"]').click()
    await expect(castDialog).toBeVisible()
    await expect(castDialog.locator('#rules-cast-warp-option')).toBeVisible()
    await castDialog.locator('#rules-cast-warp').check()
    await castDialog.getByRole('button', { name: /Cast Sol Ring/i }).click()
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText('Sol Ring')

    // 3. Liesa, Shroud of Dusk pays 2 life commander tax instead of {2} mana.
    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          lifeTotal: 40,
          manaCounters: { white: 2, black: 1, colorless: 2 },
          commanderCard: { id: 'liesa', name: 'Liesa, Shroud of Dusk' },
          commanderCount: 1,
          commanderCastCounts: { liesa: 1 },
        },
        { id: 2, occupied: true, playerName: 'Bob' },
      ],
      turnState: { turnNumber: 2, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true, step: 'precombatMain', stack: [] },
    })

    await page.locator('[data-command-slot="commander-1"] .command-zone-card').click()
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText('Liesa, Shroud of Dusk')
    await expect(page.locator('[data-life-total="1"]')).toHaveText('38')
  })

  test('Archetype 20: Resolution triggered cast offer (Torrential Gearhulk -> Lightning Bolt)', async ({ page, request }) => {
    await openAndClaimSeat(page, 1)

    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          manaCounters: { blue: 2, colorless: 4 },
          handCards: ['Torrential Gearhulk'],
          graveyardCards: [{ id: 'gy-bolt', name: 'Lightning Bolt' }],
        },
        {
          id: 2,
          occupied: false,
          playerName: 'Bob',
          battlefieldCards: [{ id: 'bob-bear', name: 'Grizzly Bears', x: 50, y: 50 }],
        },
      ],
      turnState: { turnNumber: 2, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true, step: 'precombatMain', stack: [] },
    })

    // Cast Torrential Gearhulk -> pass priority -> ETB targets Lightning Bolt -> pass priority -> castOffer -> cast Lightning Bolt.
    await page.locator('[data-testid="player-hand-cards"] img[alt="Torrential Gearhulk"]').click()
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText('Torrential Gearhulk')
    await page.locator('[data-testid="advance-step"]').click()

    const choiceDialog = page.locator('#keyword-choice-dialog')
    await expect(choiceDialog).toBeVisible()
    await choiceDialog.getByRole('button', { name: /Lightning Bolt/i }).click()
    await expect(choiceDialog).toBeHidden()

    await page.locator('[data-testid="advance-step"]').click()
    await expect(choiceDialog).toBeVisible()
    await choiceDialog.getByRole('button', { name: /Cast Lightning Bolt/i }).click()

    const castDialog = page.locator('#rules-cast-dialog')
    await expect(castDialog).toBeVisible()
    await castDialog.getByRole('button', { name: /Alice \(40 life\)/i }).click()
    await expect(castDialog).toBeHidden()
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText('Lightning Bolt')
  })

  test('Batch Vengeance & TRK: Hela Vengeance graveyard cast & Scotty/Energize/Marooned Beam me up', async ({ page, request }) => {
    await openAndClaimSeat(page, 1)

    // 1. Hela from hand casts front face with NO native dialog prompt.
    let nativeDialogFired = false
    page.on('dialog', async (d) => {
      nativeDialogFired = true
      await d.dismiss()
    })

    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          manaCounters: { black: 2, colorless: 4 },
          handCards: [{ id: 'h-hela', name: 'Hela, Mistress of Darkness // Dark Tutor' }],
        },
        { id: 2, occupied: false, playerName: 'Bob' },
      ],
      turnState: { turnNumber: 2, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true, step: 'precombatMain', stack: [] },
    })

    await page.locator('[data-testid="player-hand-cards"] img[alt="Hela, Mistress of Darkness // Dark Tutor"]').click()
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText('Hela')
    expect(nativeDialogFired).toBe(false)

    // 2. Hela in graveyard offers "Cast Vengeance" -> Dark Tutor.
    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          lifeTotal: 40,
          manaCounters: { black: 2, colorless: 1 },
          graveyardCards: [{ id: 'gy-hela', name: 'Hela, Mistress of Darkness // Dark Tutor' }],
          mainDeck: [{ id: 'lib-swamp', name: 'Swamp' }],
        },
        { id: 2, occupied: false, playerName: 'Bob' },
      ],
      turnState: { turnNumber: 2, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true, step: 'precombatMain', stack: [] },
    })

    await page.locator('[data-testid="zone-graveyard-1"]').click()
    const pubDialog = page.locator('#public-zone-dialog')
    await expect(pubDialog).toBeVisible()
    await pubDialog.locator('.public-zone-card', { hasText: 'Hela' }).click({ button: 'right' })
    const vengeanceAction = page.locator('#card-context-menu [data-card-menu-action="aftermath"]')
    await expect(vengeanceAction).toBeVisible()
    await expect(vengeanceAction).toHaveText('Cast Vengeance')
    await vengeanceAction.click()

    const castDialog = page.locator('#rules-cast-dialog')
    await expect(castDialog).toBeVisible()
    await castDialog.locator('#rules-cast-targets button.rules-cast-target').first().click()
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText('Dark Tutor')

    // 3. Scotty, Miracle Worker grants Beam me up (excluding himself) & Marooned excludes enchanted creature.
    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          manaCounters: { blue: 2, colorless: 3 },
          battlefieldCards: [
            { id: 'scotty', name: 'Scotty, Miracle Worker', x: 25, y: 50 },
            { id: 'bear1', name: 'Grizzly Bears', x: 50, y: 50 },
            { id: 'bear2', name: 'Runeclaw Bear', x: 75, y: 50 },
          ],
          graveyardCards: [
            { id: 'gy-opt', name: 'Opt' },
            { id: 'gy-energize', name: 'Energize' },
          ],
          mainDeck: ['Island', 'Swamp'],
        },
        {
          id: 2,
          occupied: false,
          playerName: 'Bob',
          battlefieldCards: [{ id: 'marooned', name: 'Marooned', ownerSeatId: 2, attachedToCardId: 'bear1', x: 50, y: 50 }],
        },
      ],
      turnState: { turnNumber: 2, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true, step: 'precombatMain', stack: [] },
    })

    await page.locator('[data-testid="zone-graveyard-1"]').click()
    await expect(pubDialog).toBeVisible()
    await pubDialog.locator('.public-zone-card', { hasText: 'Opt' }).click({ button: 'right' })
    const beamAction = page.locator('#card-context-menu [data-card-menu-action="beam-me-up"]')
    await expect(beamAction).toBeVisible()
    await beamAction.click()

    await expect(castDialog).toBeVisible()
    await expect(castDialog.locator('#rules-cast-beam-me-up-options')).toBeVisible()
    const beamOptionsText = await castDialog.locator('#rules-cast-beam-me-up-creature').textContent()
    expect(beamOptionsText).toContain('Runeclaw Bear')
    // Both Scotty (self-exclusion) and Grizzly Bears (enchanted by Marooned) are excluded!
    expect(beamOptionsText).not.toContain('Scotty, Miracle Worker')
    expect(beamOptionsText).not.toContain('Grizzly Bears')
    await castDialog.getByRole('button', { name: /Cast Opt/i }).click()
    await expect(castDialog).toBeHidden()
    await expect(page.locator('[data-testid="player-hand-cards"] img[alt="Runeclaw Bear"]')).toBeVisible()
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText('Opt')
  })
})
