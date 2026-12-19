import { expect, test } from '@playwright/test'
import { openAndClaimSeat, openTwoSeats, passPriorityInOrder, resetTable, seedTable } from './helpers/table-fixture.ts'

test.describe('Pregame, Sideboard & Multiplayer Archetypes (#346 — #28–#32)', () => {
  test.beforeEach(async ({ request }) => {
    await resetTable(request, false)
  })

  test('Archetype 28: Pre-game sideboard add/Companion, post-lock-in hide, Burning Wish, Divide by Zero (Learn), & Wish', async ({ browser, request }) => {
    const { page1, page2, close } = await openTwoSeats(browser)
    try {
      // 1. Pre-game sideboard add, Companion declaration, and post-lock-in editor lock.
      await seedTable(request, {
        seats: [
          {
            id: 1,
            occupied: true,
            playerName: 'Alice',
            handCards: ['Plains', 'Plains', 'Plains', 'Plains', 'Plains', 'Plains', 'Plains'],
            mainDeck: ['Plains', 'Plains'],
            sideboardCards: ['Wrath of God'],
          },
          {
            id: 2,
            occupied: true,
            playerName: 'Bob',
            openingHandLockedIn: true,
            handCards: ['Forest', 'Forest', 'Forest', 'Forest', 'Forest', 'Forest', 'Forest'],
            mainDeck: ['Forest', 'Forest'],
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

      await page1.locator('[data-testid="btn-sideboard"]').click()
      const drawer = page1.locator('[data-testid="sideboard-drawer"]')
      await expect(drawer).toBeVisible()
      await expect(page1.locator('#sideboard-editor-form')).toBeVisible()

      await page1.locator('#sideboard-card-input').fill('1 Gyruda, Doom of Depths')
      await page1.locator('#sideboard-add-button').click()
      const gyrudaSlot = page1.locator('#owned-sideboard-list .sideboard-card-slot', { hasText: 'Gyruda, Doom of Depths' })
      await expect(gyrudaSlot).toBeVisible()
      await gyrudaSlot.locator('button.sideboard-action-button', { hasText: 'Companion' }).click()
      await expect(page1.locator('[data-command-slot="companion-1"] img[alt="Gyruda, Doom of Depths"]')).toBeVisible()

      // Lock in -> mulligans close -> sideboard editor hides.
      await page1.locator('[data-testid="btn-keep-hand"]').click()
      await expect(page1.locator('#sideboard-editor-form')).toBeHidden()

      // 2. Burning Wish (filters to Sorcery), Retriever Phoenix (Learn Lesson), & Wish (Play sideboard land).
      await seedTable(request, {
        seats: [
          {
            id: 1,
            occupied: true,
            playerName: 'Alice',
            manaCounters: { red: 3, colorless: 6 },
            handCards: ['Burning Wish', 'Retriever Phoenix', 'Wish'],
            sideboardCards: ['Wrath of God', 'Lightning Bolt', 'Environmental Sciences', 'Mountain'],
          },
          {
            id: 2,
            occupied: true,
            playerName: 'Bob',
          },
        ],
        turnState: { turnNumber: 2, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true, step: 'precombatMain', stack: [] },
      })

      // Burning Wish lists Wrath of God (Sorcery) and excludes Lightning Bolt (Instant).
      await page1.locator('[data-testid="player-hand-cards"] img[alt="Burning Wish"]').click()
      await expect(page1.locator('[data-testid="stack-item"]').first()).toContainText('Burning Wish')
      await passPriorityInOrder(page1, page2)
      const d1 = page1.locator('#keyword-choice-dialog')
      await expect(d1).toBeVisible()
      await expect(d1.locator('#keyword-choice-options')).toContainText('Wrath of God')
      await expect(d1.locator('#keyword-choice-options')).not.toContainText('Lightning Bolt')
      await d1.getByRole('button', { name: /Wrath of God/i }).click()
      await d1.locator('#keyword-choice-options button.load-card-button').click()
      await expect(d1).toBeHidden()
      await expect(page1.locator('[data-testid="player-hand-cards"] img[alt="Wrath of God"]')).toBeVisible()

      // Retriever Phoenix resolves and its ETB trigger offers Learn -> Reveal Environmental Sciences from sideboard.
      await page1.locator('[data-testid="player-hand-cards"] img[alt="Retriever Phoenix"]').click()
      await expect(page1.locator('[data-testid="stack-item"]').first()).toContainText('Retriever Phoenix')
      await passPriorityInOrder(page1, page2)
      await expect(page1.locator('[data-testid="stack-item"]')).toHaveCount(1)
      await passPriorityInOrder(page1, page2)
      await expect(d1).toBeVisible()
      await d1.getByRole('button', { name: /Reveal Environmental Sciences/i }).click()
      await expect(d1).toBeHidden()
      await expect(page1.locator('[data-testid="player-hand-cards"] img[alt="Environmental Sciences"]')).toBeVisible()

      // Wish enables single-use sideboard Play button for Mountain.
      await page1.locator('[data-testid="player-hand-cards"] img[alt="Wish"]').click()
      await expect(page1.locator('[data-testid="stack-item"]').first()).toContainText('Wish')
      await passPriorityInOrder(page1, page2)
      if (await drawer.isHidden()) {
        await page1.locator('[data-testid="btn-sideboard"]').click()
      }
      const mtnSlot = page1.locator('#owned-sideboard-list .sideboard-card-slot', { hasText: 'Mountain' })
      const playBtn = mtnSlot.locator('button.sideboard-play-button')
      await expect(playBtn).toBeVisible()
      await playBtn.click()
      await expect(page1.locator('[data-battlefield="1"] img[alt="Mountain"]')).toBeVisible()
    } finally {
      await close()
    }
  })

  test('Archetype 29: Two-seat Keep / Lock In & CR 103.6 sequential pregame (Leyline -> Chancellor -> Turn 1 Upkeep)', async ({ browser, request }) => {
    const { page1, page2, close } = await openTwoSeats(browser)
    try {
      await seedTable(request, {
        seats: [
          {
            id: 1,
            occupied: true,
            playerName: 'Alice',
            handCards: [{ id: 'leyline-1', name: 'Leyline of Sanctity' }, 'Plains', 'Plains', 'Plains', 'Plains', 'Plains', 'Plains'],
            mainDeck: ['Plains', 'Plains'],
          },
          {
            id: 2,
            occupied: true,
            playerName: 'Bob',
            handCards: [{ id: 'chancellor-2', name: 'Chancellor of the Dross' }, 'Swamp', 'Swamp', 'Swamp', 'Swamp', 'Swamp', 'Swamp'],
            mainDeck: ['Swamp', 'Swamp'],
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

      // Seat 1 locks in -> disabled for Seat 1, still open for Seat 2.
      await page1.locator('[data-testid="btn-keep-hand"]').click()
      await expect(page1.locator('[data-testid="btn-keep-hand"]')).toHaveText('Locked In')
      await expect(page1.locator('[data-testid="btn-keep-hand"]')).toBeDisabled()
      await expect(page2.locator('[data-testid="btn-keep-hand"]')).toBeEnabled()

      // Seat 2 locks in -> CR 103.6 pregame sequence opens Leyline strictly on Seat 1.
      await page2.locator('[data-testid="btn-keep-hand"]').click()
      await expect(page1.locator('#keyword-choice-dialog')).toBeVisible()
      await expect(page2.locator('#keyword-choice-dialog')).toBeHidden()
      await page1.locator('#keyword-choice-dialog').getByRole('button', { name: /Begin the game with Leyline of Sanctity/i }).click()
      await expect(page1.locator('[data-battlefield-card-id="leyline-1"]')).toBeVisible()

      // Next: Chancellor of the Dross opens strictly on Seat 2.
      await expect(page2.locator('#keyword-choice-dialog')).toBeVisible()
      await expect(page1.locator('#keyword-choice-dialog')).toBeHidden()
      await page2.locator('#keyword-choice-dialog').getByRole('button', { name: /Reveal Chancellor of the Dross/i }).click()

      // Turn 1 begins in Upkeep with Chancellor trigger on stack and pregame actions logged.
      await expect(page1.locator('#turn-number')).toContainText('TURN 1')
      await expect(page1.locator('[data-testid="phase-step-upkeep"]')).toHaveAttribute('aria-current', 'step')
      await expect(page1.locator('[data-testid="stack-panel"]')).toBeVisible()
      await expect(page1.locator('[data-testid="stack-item"]').first()).toContainText(/Chancellor of the Dross|loses 3 life/i)

      await page1.locator('[data-testid="history-tab"]').click()
      await expect(page1.locator('#game-log-entries')).toContainText(/Leyline of Sanctity/i)
      await expect(page1.locator('#game-log-entries')).toContainText(/Chancellor of the Dross/i)
    } finally {
      await close()
    }
  })

  test('Archetype 30: Pregame Commander & deck setup choices (Clara Oswald & Cryptic Spires)', async ({ page, request }) => {
    await openAndClaimSeat(page, 1)

    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          commanderCard: { id: 'clara-1', name: 'Clara Oswald' },
          battlefieldCards: [{ id: 'spires-1', name: 'Cryptic Spires', x: 40, y: 50 }],
          handCards: ['Plains', 'Plains', 'Plains', 'Plains', 'Plains', 'Plains', 'Plains'],
          mainDeck: ['Plains', 'Plains'],
        },
        {
          id: 2,
          occupied: true,
          playerName: 'Bob',
          openingHandLockedIn: true,
          handCards: ['Forest', 'Forest', 'Forest', 'Forest', 'Forest', 'Forest', 'Forest'],
          mainDeck: ['Forest', 'Forest'],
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

    await page.locator('[data-testid="btn-keep-hand"]').click()
    const d1 = page.locator('#keyword-choice-dialog')
    await expect(d1).toBeVisible()
    // 1. Clara Oswald color choice.
    await expect(d1.locator('#keyword-choice-prompt')).toContainText(/Clara Oswald/i)
    await d1.getByRole('button', { name: 'Blue', exact: true }).click()

    // 2. Cryptic Spires first & second circled colors (Red, Green).
    await expect(d1.locator('#keyword-choice-prompt')).toContainText(/first color.*Cryptic Spires/i)
    await d1.getByRole('button', { name: 'Red', exact: true }).click()
    await expect(d1.locator('#keyword-choice-prompt')).toContainText(/second color.*Cryptic Spires/i)
    await expect(d1.getByRole('button', { name: 'Red', exact: true })).toHaveCount(0)
    await d1.getByRole('button', { name: 'Green', exact: true }).click()
    await expect(d1).toBeHidden()

    // Turn 1 begins; verify Clara in log & Cryptic Spires mana menu offers exactly {R} and {G}.
    await expect(page.locator('#turn-number')).toContainText('TURN 1')
    await page.locator('[data-battlefield-card-id="spires-1"]').click({ button: 'right' })
    await page.locator('#card-context-menu [data-card-menu-action="tap-land"]').click()
    const manaDialog = page.locator('#land-mana-choice-dialog')
    await expect(manaDialog).toBeVisible()
    const optionTexts = await manaDialog.locator('#land-mana-choice-select option').allTextContents()
    expect(optionTexts.length).toBe(2)
    expect(optionTexts.some((t) => /Red/i.test(t))).toBe(true)
    expect(optionTexts.some((t) => /Green/i.test(t))).toBe(true)
    await page.locator('#land-mana-choice-submit').click()
    await expect(page.locator('[data-mana-value="red-1"]')).toHaveText('1')
  })

  test('Archetype 31: Live two-tab Morph cast redaction (stack & battlefield) and Castigate hand reveal', async ({ browser, request }) => {
    const { page1, page2, close } = await openTwoSeats(browser)
    try {
      // 1. Live Morph cast redaction on both stack and battlefield.
      await seedTable(request, {
        seats: [
          {
            id: 1,
            occupied: true,
            playerName: 'Alice',
            manaCounters: { colorless: 3, white: 1, black: 1 },
            handCards: ['Willbender', 'Castigate'],
            sideboardCards: ['Time Walk'],
          },
          {
            id: 2,
            occupied: true,
            playerName: 'Bob',
            lifeTotal: 20,
            handCards: ['Dark Ritual', 'Lightning Bolt', 'Swamp'],
          },
        ],
        turnState: { turnNumber: 2, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true, step: 'precombatMain', stack: [] },
      })

      await expect(page2.locator('body')).not.toContainText('Willbender')
      await expect(page2.locator('body')).not.toContainText('Time Walk')

      await page1.locator('[data-testid="player-hand-cards"] img[alt="Willbender"]').click()
      const castDialog = page1.locator('#rules-cast-dialog')
      await expect(castDialog).toBeVisible()
      await castDialog.locator('#rules-cast-morph').check()
      await castDialog.getByRole('button', { name: /Cast Willbender/i }).click()

      // On the stack: Bob sees "Face-down creature spell", NEVER "Willbender".
      await expect(page2.locator('[data-testid="stack-item"]').first()).toContainText(/Face-down/i)
      await expect(page2.locator('body')).not.toContainText('Willbender')

      await passPriorityInOrder(page1, page2)
      // On the battlefield: Bob sees card-back image and never "Willbender".
      await expect(page2.locator('[data-testid="battlefield-1"] img').first()).toHaveAttribute('src', /card-back\.webp/)
      await expect(page2.locator('body')).not.toContainText('Willbender')

      // 2. Castigate reveals Bob's nonland hand card to Alice only and exiles it.
      await expect(page1.locator('body')).not.toContainText('Dark Ritual')
      await page1.locator('[data-testid="player-hand-cards"] img[alt="Castigate"]').click()
      await expect(castDialog).toBeVisible()
      await castDialog.getByRole('button', { name: /Bob \(20 life\)/i }).click()
      await expect(page1.locator('[data-testid="stack-item"]').first()).toContainText('Castigate')
      await passPriorityInOrder(page1, page2)

      await expect(page1.locator('#keyword-choice-dialog')).toBeVisible()
      await expect(page2.locator('#keyword-choice-dialog')).toBeHidden()
      await expect(page1.locator('#keyword-choice-options')).toContainText('Dark Ritual')
      await expect(page1.locator('#keyword-choice-options')).not.toContainText('Swamp')
      await page1.locator('#keyword-choice-dialog').getByRole('button', { name: 'Dark Ritual', exact: true }).click()

      await expect(page1.locator('[data-exile-count="2"]')).toHaveText('1')
      await expect(page2.locator('[data-testid="player-hand-cards"] img[alt="Dark Ritual"]')).toHaveCount(0)
    } finally {
      await close()
    }
  })

  test('Archetype 32: Opponent turn control + promised extra turn (Emrakul) & game restart (Karn Liberated -14)', async ({ browser, request }) => {
    const { page1, page2, close } = await openTwoSeats(browser)
    try {
      // 1. Emrakul, the Promised End: turn-control handoff on Turn 3, then Bob's promised extra Turn 4.
      await seedTable(request, {
        seats: [
          {
            id: 1,
            occupied: true,
            playerName: 'Alice',
            manaCounters: { colorless: 13 },
            handCards: ['Emrakul, the Promised End'],
            mainDeck: ['Forest', 'Forest'],
          },
          {
            id: 2,
            occupied: true,
            playerName: 'Bob',
            handCards: ['Grizzly Bears', 'Forest'],
            mainDeck: ['Forest', 'Forest'],
          },
        ],
        turnState: { turnNumber: 2, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true, step: 'precombatMain', stack: [] },
      })

      await page1.locator('[data-testid="player-hand-cards"] img[alt="Emrakul, the Promised End"]').click()
      // Cast trigger prompts target opponent on Seat 1.
      const triggerDialog = page1.locator('#keyword-choice-dialog')
      await expect(triggerDialog).toBeVisible()
      await triggerDialog.getByRole('button', { name: /Seat 2|Bob/i }).click()
      await expect(triggerDialog).toBeHidden()
      // Resolve cast trigger, then resolve Emrakul.
      await expect(page1.locator('[data-testid="stack-item"]')).toHaveCount(2)
      await passPriorityInOrder(page1, page2)
      await expect(page1.locator('[data-testid="stack-item"]')).toHaveCount(1)
      await passPriorityInOrder(page1, page2)

      // Advance through the rest of Turn 2 by passing priority -> Bob's Turn 3 is controlled by Alice!
      const advanceToTurn = async (targetTurn: number) => {
        const expected = `TURN ${targetTurn}`
        for (let step = 0; step < 25; step += 1) {
          const text = (await page1.locator('#turn-number').textContent()) ?? ''
          if (text.includes(expected)) return
          const btn1 = page1.locator('[data-testid="advance-step"]')
          const btn2 = page2.locator('[data-testid="advance-step"]')
          if (await btn1.isEnabled()) {
            await btn1.click()
          } else if (await btn2.isEnabled()) {
            await btn2.click()
          }
          await page1.waitForTimeout(80)
        }
      }

      await advanceToTurn(3)
      await expect(page1.locator('#turn-number')).toContainText('TURN 3')
      await expect(page1.locator('#turn-player')).toContainText(/controlled by/i)
      await expect(page1.locator('[data-testid="advance-step"]')).toBeEnabled()
      await expect(page2.locator('[data-testid="advance-step"]')).toBeDisabled()

      // Alice advances Bob's controlled turn -> Bob gets his promised extra Turn 4 under his own control!
      await advanceToTurn(4)
      await expect(page2.locator('#turn-number')).toContainText('TURN 4')
      await expect(page2.locator('#turn-player')).not.toContainText(/controlled by/i)
      await expect(page2.locator('[data-testid="advance-step"]')).toBeEnabled()

      // 2. Karn Liberated (-14): restarts game, resets life & hands, puts linked exiled creature onto Alice's battlefield.
      await seedTable(request, {
        seats: [
          {
            id: 1,
            occupied: true,
            playerName: 'Alice',
            lifeTotal: 17,
            battlefieldCards: [{ id: 'karn-1', name: 'Karn Liberated', numberCounter: 14, x: 40, y: 50 }],
            mainDeck: ['Plains', 'Plains', 'Plains', 'Plains', 'Plains', 'Plains', 'Plains', 'Plains'],
            handCards: ['Plains'],
            graveyardCards: ['Lightning Bolt'],
          },
          {
            id: 2,
            occupied: true,
            playerName: 'Bob',
            lifeTotal: 12,
            exileCards: [{ id: 'exiled-bear', name: 'Grizzly Bears', exiledWithCardId: 'karn-1', ownerSeatId: 2 }],
            mainDeck: ['Forest', 'Forest', 'Forest', 'Forest', 'Forest', 'Forest', 'Forest', 'Forest'],
            handCards: ['Forest'],
          },
        ],
        turnState: { turnNumber: 4, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true, step: 'precombatMain', stack: [] },
      })

      await page1.locator('[data-battlefield-card-id="karn-1"]').click({ button: 'right' })
      await page1.locator('#card-context-menu [data-card-menu-action="activate-land"]').click()
      const actDialog = page1.locator('dialog.rules-activate-dialog')
      await expect(actDialog).toBeVisible()
      await actDialog.getByRole('button', { name: /Restart the game/i }).click()
      await expect(actDialog).toBeHidden()

      await passPriorityInOrder(page1, page2)

      await expect(page1.locator('#turn-number')).toContainText('TURN 1')
      await expect(page1.locator('[data-life-total="1"]')).toHaveText('20')
      await expect(page1.locator('[data-life-total="2"]')).toHaveText('20')
      await expect(page1.locator('[data-battlefield="1"] [data-battlefield-card-id="exiled-bear"]')).toBeVisible()
      await expect(page1.locator('[data-exile-count="2"]')).toHaveText('0')
    } finally {
      await close()
    }
  })
})
