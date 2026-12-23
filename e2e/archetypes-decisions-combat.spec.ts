import { expect, test } from '@playwright/test'
import { openTwoSeats, passPriorityInOrder, resetTable, seedTable } from './helpers/table-fixture.ts'

test.describe('Pending Decision & Combat Dialog Archetypes (#346 — #21–#27)', () => {
  test.beforeEach(async ({ request }) => {
    await resetTable(request, false)
  })

  test('Archetype 21: Modal ETB trigger (Deceiver Exarch) & counted divided ETB trigger (Inferno Titan)', async ({ browser, request }) => {
    const { page1, page2, close } = await openTwoSeats(browser)
    try {
      await seedTable(request, {
        seats: [
          {
            id: 1,
            occupied: true,
            playerName: 'Alice',
            manaCounters: { blue: 1, red: 2, colorless: 6 },
            handCards: ['Deceiver Exarch', 'Inferno Titan'],
          },
          {
            id: 2,
            occupied: true,
            playerName: 'Bob',
            lifeTotal: 40,
            battlefieldCards: [
              { id: 's2-giant', name: 'Hill Giant', x: 40, y: 50 },
              { id: 's2-bear', name: 'Grizzly Bears', x: 65, y: 50 },
            ],
          },
        ],
        turnState: { turnNumber: 3, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true, step: 'precombatMain', stack: [] },
      })

      // 1. Deceiver Exarch: modal ETB -> tap opponent permanent.
      await page1.locator('[data-testid="player-hand-cards"] img[alt="Deceiver Exarch"]').click()
      await expect(page1.locator('[data-testid="stack-item"]').first()).toContainText('Deceiver Exarch')
      await passPriorityInOrder(page1, page2)

      const d1 = page1.locator('#keyword-choice-dialog')
      await expect(d1).toBeVisible()
      await d1.getByRole('button', { name: /Tap target permanent an opponent controls/i }).click()
      await expect(d1).toBeVisible()
      await d1.getByRole('button', { name: /Hill Giant/i }).click()
      await expect(d1).toBeHidden()
      await passPriorityInOrder(page1, page2)
      await expect(page1.locator('[data-battlefield-card-id="s2-giant"]')).toHaveAttribute('style', /--card-rotation:\s*90deg/)

      // 2. Inferno Titan: counted targets (Grizzly Bears + Seat 2) -> named divided split (2 & 1).
      await page1.locator('[data-testid="player-hand-cards"] img[alt="Inferno Titan"]').click()
      await expect(page1.locator('[data-testid="stack-item"]').first()).toContainText('Inferno Titan')
      await passPriorityInOrder(page1, page2)

      await expect(d1).toBeVisible()
      const confirmBtn = d1.locator('#keyword-choice-options button.load-card-button')
      await expect(confirmBtn).toBeDisabled()
      await d1.getByRole('button', { name: 'Grizzly Bears', exact: true }).click()
      await d1.getByRole('button', { name: /Seat 2|Bob/i }).click()
      await expect(confirmBtn).toBeEnabled()
      await confirmBtn.click()

      await expect(d1).toBeVisible()
      await d1.getByRole('button', { name: /Grizzly Bears: 2,.*: 1/i }).click()
      await expect(d1).toBeHidden()
      await passPriorityInOrder(page1, page2)

      await expect(page1.locator('[data-life-total="2"]')).toHaveText('39')
      await expect(page1.locator('[data-graveyard-count="2"]')).toHaveText('1')
    } finally {
      await close()
    }
  })

  test('Archetype 22: Dig + bottom order (Stock Up), Scry 2 (Omen of the Sea), & Mindcensor search (Merchant Scroll)', async ({ browser, request }) => {
    const { page1, page2, close } = await openTwoSeats(browser)
    try {
      // 1. Stock Up: pick 2 cards to hand, order remaining 3 for bottom of library.
      await seedTable(request, {
        seats: [
          {
            id: 1,
            occupied: true,
            playerName: 'Alice',
            manaCounters: { blue: 1, colorless: 2 },
            handCards: ['Stock Up'],
            mainDeck: ['Island', 'Forest', 'Mountain', 'Plains', 'Swamp'],
          },
          { id: 2, occupied: true, playerName: 'Bob' },
        ],
        turnState: { turnNumber: 2, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true, step: 'precombatMain', stack: [] },
      })

      await page1.locator('[data-testid="player-hand-cards"] img[alt="Stock Up"]').click()
      await expect(page1.locator('[data-testid="stack-item"]').first()).toContainText('Stock Up')
      await passPriorityInOrder(page1, page2)

      const d1 = page1.locator('#keyword-choice-dialog')
      await expect(d1).toBeVisible()
      const confirmBtn = d1.locator('#keyword-choice-options button.load-card-button')
      await expect(confirmBtn).toBeDisabled()
      await d1.getByRole('button', { name: 'Island', exact: true }).click()
      await d1.getByRole('button', { name: 'Forest', exact: true }).click()
      await expect(confirmBtn).toBeEnabled()
      await confirmBtn.click()

      // Order 3 remaining cards for bottom.
      await expect(d1).toBeVisible()
      const orderConfirm = d1.locator('#keyword-choice-options button.load-card-button')
      await expect(orderConfirm).toBeDisabled()
      await d1.getByRole('button', { name: 'Mountain', exact: true }).click()
      await d1.getByRole('button', { name: 'Plains', exact: true }).click()
      await d1.getByRole('button', { name: 'Swamp', exact: true }).click()
      await expect(orderConfirm).toBeEnabled()
      await orderConfirm.click()

      await expect(d1).toBeHidden()
      await expect(page1.locator('[data-testid="player-hand-cards"] img[alt="Island"]')).toBeVisible()
      await expect(page1.locator('[data-testid="player-hand-cards"] img[alt="Forest"]')).toBeVisible()
      await expect(page1.locator('[data-deck-count="1"]')).toHaveText('3')

      // 2. Omen of the Sea: Scry 2 in #inspection-choice then draw 1.
      await seedTable(request, {
        seats: [
          {
            id: 1,
            occupied: true,
            playerName: 'Alice',
            manaCounters: { blue: 1, colorless: 1 },
            handCards: ['Omen of the Sea'],
            mainDeck: ['Mountain', 'Forest', 'Island'],
          },
          { id: 2, occupied: true, playerName: 'Bob' },
        ],
        turnState: { turnNumber: 2, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true, step: 'precombatMain', stack: [] },
      })

      await page1.locator('[data-testid="player-hand-cards"] img[alt="Omen of the Sea"]').click()
      await expect(page1.locator('[data-testid="stack-item"]').first()).toContainText('Omen of the Sea')
      await passPriorityInOrder(page1, page2)
      await expect(page1.locator('[data-testid="stack-item"]')).toHaveCount(1)
      await passPriorityInOrder(page1, page2)

      const inspect = page1.locator('#inspection-choice')
      await expect(inspect).toBeVisible()
      const items = inspect.locator('#inspection-cards .inspection-card-item')
      await expect(items).toHaveCount(2)
      await items.nth(0).getByRole('button', { name: /Put on bottom/i }).click()
      await items.nth(1).getByRole('button', { name: /Keep on top/i }).click()
      await expect(inspect).toBeHidden()
      await expect(page1.locator('[data-testid="player-hand-cards"] img')).toHaveCount(1)

      // 3. Merchant Scroll under Aven Mindcensor: only top-4 blue instant (Opt) appears, Counterspell (5th) is excluded.
      await seedTable(request, {
        seats: [
          {
            id: 1,
            occupied: true,
            playerName: 'Alice',
            manaCounters: { blue: 1, colorless: 1 },
            handCards: ['Merchant Scroll'],
            mainDeck: ['Counterspell', 'Island', 'Forest', 'Mountain', 'Opt'],
          },
          {
            id: 2,
            occupied: true,
            playerName: 'Bob',
            battlefieldCards: [{ id: 'mindcensor', name: 'Aven Mindcensor', x: 50, y: 50 }],
          },
        ],
        turnState: { turnNumber: 2, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true, step: 'precombatMain', stack: [] },
      })

      await page1.locator('[data-testid="player-hand-cards"] img[alt="Merchant Scroll"]').click()
      await expect(page1.locator('[data-testid="stack-item"]').first()).toContainText('Merchant Scroll')
      await passPriorityInOrder(page1, page2)

      const searchDialog = page1.locator('#landcycling-dialog')
      await expect(searchDialog).toBeVisible()
      const choices = searchDialog.locator('#landcycling-card-choices button.landcycling-card-choice')
      await expect(choices).toHaveCount(1)
      await expect(choices.first()).toContainText('Opt')
      await choices.first().click()
      await expect(searchDialog).toBeHidden()
      await expect(page1.locator('[data-testid="player-hand-cards"] img[alt="Opt"]')).toBeVisible()
    } finally {
      await close()
    }
  })

  test('Archetype 23: Fabricate (Glint-Sleeve Artisan), Devour (Gorger Wurm), and Tap/Untap/Neither (Twiddle)', async ({ browser, request }) => {
    const { page1, page2, close } = await openTwoSeats(browser)
    try {
      await seedTable(request, {
        seats: [
          {
            id: 1,
            occupied: true,
            playerName: 'Alice',
            manaCounters: { white: 1, red: 1, green: 1, blue: 1, colorless: 5 },
            handCards: ['Glint-Sleeve Artisan', 'Gorger Wurm', 'Twiddle'],
            battlefieldCards: [{ id: 's1-elf', name: 'Llanowar Elves', x: 35, y: 50 }],
          },
          {
            id: 2,
            occupied: true,
            playerName: 'Bob',
            battlefieldCards: [{ id: 's2-bear', name: 'Grizzly Bears', x: 50, y: 50 }],
          },
        ],
        turnState: { turnNumber: 2, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true, step: 'precombatMain', stack: [] },
      })

      const d1 = page1.locator('#keyword-choice-dialog')

      // 1. Fabricate 1 -> Create Servo token.
      await page1.locator('[data-testid="player-hand-cards"] img[alt="Glint-Sleeve Artisan"]').click()
      await expect(page1.locator('[data-testid="stack-item"]').first()).toContainText('Glint-Sleeve Artisan')
      await passPriorityInOrder(page1, page2)
      await expect(page1.locator('[data-testid="stack-item"]')).toHaveCount(1)
      await passPriorityInOrder(page1, page2)
      await expect(d1).toBeVisible()
      await d1.getByRole('button', { name: /Create 1 Servo/i }).click()
      await expect(d1).toBeHidden()
      await expect(page1.locator('[data-battlefield="1"] img[alt="Servo"]')).toBeVisible()

      // 2. Devour 1 (Gorger Wurm) -> sacrifice Llanowar Elves -> +1/+1 counter.
      await page1.locator('[data-testid="player-hand-cards"] img[alt="Gorger Wurm"]').click()
      await expect(page1.locator('[data-testid="stack-item"]').first()).toContainText('Gorger Wurm')
      await passPriorityInOrder(page1, page2)
      await expect(d1).toBeVisible()
      await d1.getByRole('button', { name: 'Llanowar Elves', exact: true }).click()
      await d1.locator('#keyword-choice-options button.load-card-button').click()
      await expect(d1).toBeHidden()
      await expect(page1.locator('[data-graveyard-count="1"]')).toHaveText('1')
      await expect(page1.locator('[data-battlefield="1"] .card-plus-one-counters')).toContainText('+1/+1')

      // 3. Twiddle -> Tap Grizzly Bears.
      await page1.locator('[data-testid="player-hand-cards"] img[alt="Twiddle"]').click()
      const castDialog = page1.locator('#rules-cast-dialog')
      await expect(castDialog).toBeVisible()
      await castDialog.getByRole('button', { name: /Grizzly Bears/i }).click()
      await expect(page1.locator('[data-testid="stack-item"]').first()).toContainText('Twiddle')
      await passPriorityInOrder(page1, page2)
      await expect(d1).toBeVisible()
      await d1.getByRole('button', { name: 'Tap', exact: true }).click()
      await expect(d1).toBeHidden()
      await expect(page1.locator('[data-battlefield-card-id="s2-bear"]')).toHaveAttribute('style', /--card-rotation:\s*90deg/)
    } finally {
      await close()
    }
  })

  test('Archetype 24: Multi-blocker order dialog (#combat-order-dialog) & Raging River combat piles', async ({ browser, request }) => {
    const { page1, page2, close } = await openTwoSeats(browser)
    try {
      // 1. Hill Giant (3/3) blocked by two 2/2s -> reorder so Runeclaw Bear is 1st -> only Runeclaw Bear dies!
      await seedTable(request, {
        seats: [
          {
            id: 1,
            occupied: true,
            playerName: 'Alice',
            battlefieldCards: [{ id: 's1-giant', name: 'Hill Giant', enteredTurnNumber: 1, x: 45, y: 50 }],
          },
          {
            id: 2,
            occupied: true,
            playerName: 'Bob',
            battlefieldCards: [
              { id: 's2-bear1', name: 'Grizzly Bears', enteredTurnNumber: 1, x: 35, y: 50 },
              { id: 's2-bear2', name: 'Runeclaw Bear', enteredTurnNumber: 1, x: 65, y: 50 },
            ],
          },
        ],
        turnState: { turnNumber: 3, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true, step: 'declareAttackers', stack: [] },
      })

      // Seat 1 declares Hill Giant attacking Bob.
      await page1.locator('[data-battlefield-card-id="s1-giant"]').click({ button: 'right' })
      await page1.locator('#card-context-menu [data-card-menu-action="declare-attacker"]').click()
      await expect(page1.locator('#combat-choice-dialog')).toBeVisible()
      await page1.locator('#combat-choice-submit').click()
      await passPriorityInOrder(page1, page2)

      // Seat 2 assigns both 2/2 blockers.
      for (const blockerId of ['s2-bear1', 's2-bear2']) {
        await page2.locator(`[data-battlefield-card-id="${blockerId}"]`).click({ button: 'right' })
        await page2.locator('#card-context-menu [data-card-menu-action="assign-blocker"]').click()
        await expect(page2.locator('#combat-choice-dialog')).toBeVisible()
        await page2.locator('#combat-choice-submit').click()
      }

      // Seat 1 opens #combat-order-dialog and moves Runeclaw Bear ahead of Grizzly Bears.
      const orderBtn = page1.locator('#order-combat-blockers')
      await expect(orderBtn).toBeVisible()
      await orderBtn.click()
      const orderDialog = page1.locator('#combat-order-dialog')
      await expect(orderDialog).toBeVisible()
      await orderDialog.locator('button[aria-label="Move Runeclaw Bear earlier in damage order"]').click()
      await expect(orderDialog.locator('#combat-order-list li').first()).toContainText('Runeclaw Bear')
      await page1.locator('#combat-order-save').click()
      await expect(orderDialog).toBeHidden()

      // Advance to combatDamage and resolve damage.
      await passPriorityInOrder(page1, page2)
      await page1.locator('[data-testid="advance-step"]').click()

      // Runeclaw Bear (first in order) took 2 lethal damage and died; Grizzly Bears (second, took 1) survived!
      await expect(page1.locator('[data-battlefield-card-id="s2-bear2"]')).toHaveCount(0)
      await expect(page1.locator('[data-battlefield-card-id="s2-bear1"]')).toBeVisible()

      // 2. Raging River dual-context combat piles.
      await seedTable(request, {
        seats: [
          {
            id: 1,
            occupied: true,
            playerName: 'Alice',
            battlefieldCards: [
              { id: 'river', name: 'Raging River', x: 30, y: 50 },
              { id: 's1-ogre', name: 'Hill Giant', enteredTurnNumber: 1, x: 55, y: 50 },
            ],
          },
          {
            id: 2,
            occupied: true,
            playerName: 'Bob',
            battlefieldCards: [
              { id: 's2-bear', name: 'Grizzly Bears', x: 35, y: 50 },
              { id: 's2-elf', name: 'Llanowar Elves', x: 65, y: 50 },
            ],
          },
        ],
        turnState: { turnNumber: 3, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true, step: 'declareAttackers', stack: [] },
      })

      await page1.locator('[data-battlefield-card-id="s1-ogre"]').click({ button: 'right' })
      await page1.locator('#card-context-menu [data-card-menu-action="declare-attacker"]').click()
      await page1.locator('#combat-choice-submit').click()
      await expect(page1.locator('[data-battlefield-card-id="s1-ogre"] .combat-declaration-badge')).toContainText('Attacking Bob')
      // Pass priority to finalize attackers -> Raging River trigger stacks -> both pass to resolve it.
      await passPriorityInOrder(page1, page2)
      await expect(page1.locator('[data-testid="stack-item"]')).toHaveCount(1)
      await passPriorityInOrder(page1, page2)

      // Bob splits creatures into Left (Grizzly Bears) vs Right (Llanowar Elves).
      await expect(page2.locator('#keyword-choice-dialog')).toBeVisible()
      await expect(page1.locator('#keyword-choice-dialog')).toBeHidden()
      await page2.locator('#keyword-choice-dialog').getByRole('button', { name: 'Grizzly Bears', exact: true }).click()
      await page2.locator('#keyword-choice-options button.load-card-button').click()

      // Alice chooses Left for Hill Giant.
      await expect(page1.locator('#keyword-choice-dialog')).toBeVisible()
      await expect(page2.locator('#keyword-choice-dialog')).toBeHidden()
      await page1.locator('#keyword-choice-dialog').getByRole('button', { name: 'Left', exact: true }).click()
      await expect(page1.locator('#keyword-choice-dialog')).toBeHidden()
    } finally {
      await close()
    }
  })

  test('Archetype 25: Multi-seat voting (Tivit) & opponent pile split (Make an Example)', async ({ browser, request }) => {
    const { page1, page2, close } = await openTwoSeats(browser)
    try {
      // 1. Tivit, Seller of Secrets: Alice votes + additional vote, then Bob votes -> 1 Clue + 2 Treasures.
      await seedTable(request, {
        seats: [
          {
            id: 1,
            occupied: true,
            playerName: 'Alice',
            manaCounters: { white: 1, blue: 1, black: 1, colorless: 3 },
            handCards: ['Tivit, Seller of Secrets'],
          },
          { id: 2, occupied: true, playerName: 'Bob' },
        ],
        turnState: { turnNumber: 2, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true, step: 'precombatMain', stack: [] },
      })

      await page1.locator('[data-testid="player-hand-cards"] img[alt="Tivit, Seller of Secrets"]').click()
      await expect(page1.locator('[data-testid="stack-item"]').first()).toContainText('Tivit, Seller of Secrets')
      await passPriorityInOrder(page1, page2)
      await expect(page1.locator('[data-testid="stack-item"]')).toHaveCount(1)
      await passPriorityInOrder(page1, page2)

      await expect(page1.locator('#keyword-choice-dialog')).toBeVisible()
      await expect(page2.locator('#keyword-choice-dialog')).toBeHidden()
      await page1.locator('#keyword-choice-dialog').getByRole('button', { name: /Evidence/i }).click()

      // Additional vote on Alice.
      await expect(page1.locator('#keyword-choice-dialog')).toBeVisible()
      await page1.locator('#keyword-choice-dialog').getByRole('button', { name: /Bribery/i }).click()

      // Bob's vote.
      await expect(page2.locator('#keyword-choice-dialog')).toBeVisible()
      await expect(page1.locator('#keyword-choice-dialog')).toBeHidden()
      await page2.locator('#keyword-choice-dialog').getByRole('button', { name: /Bribery/i }).click()

      await expect(page2.locator('#keyword-choice-dialog')).toBeHidden()
      await expect(page1.locator('[data-battlefield="1"] img[alt="Clue"]')).toHaveCount(1)
      await expect(page1.locator('[data-battlefield="1"] img[alt="Treasure"]')).toHaveCount(1)
      await expect(page1.locator('[data-battlefield="1"] .face-up-card:has(img[alt="Treasure"]) .card-token-badge')).toHaveText('Token ×2')

      // 2. Make an Example: Bob splits creatures into Pile 1 / Pile 2 -> Alice picks Pile 2 to sacrifice.
      await seedTable(request, {
        seats: [
          {
            id: 1,
            occupied: true,
            playerName: 'Alice',
            manaCounters: { black: 1, colorless: 3 },
            handCards: ['Make an Example'],
          },
          {
            id: 2,
            occupied: true,
            playerName: 'Bob',
            battlefieldCards: [
              { id: 's2-bear', name: 'Grizzly Bears', x: 35, y: 50 },
              { id: 's2-giant', name: 'Hill Giant', x: 65, y: 50 },
            ],
          },
        ],
        turnState: { turnNumber: 2, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true, step: 'precombatMain', stack: [] },
      })

      await page1.locator('[data-testid="player-hand-cards"] img[alt="Make an Example"]').click()
      await expect(page1.locator('[data-testid="stack-item"]').first()).toContainText('Make an Example')
      await passPriorityInOrder(page1, page2)

      await expect(page2.locator('#keyword-choice-dialog')).toBeVisible()
      await expect(page1.locator('#keyword-choice-dialog')).toBeHidden()
      await page2.locator('#keyword-choice-dialog').getByRole('button', { name: 'Grizzly Bears', exact: true }).click()
      await page2.locator('#keyword-choice-options button.load-card-button').click()

      await expect(page1.locator('#keyword-choice-dialog')).toBeVisible()
      await expect(page2.locator('#keyword-choice-dialog')).toBeHidden()
      await page1.locator('#keyword-choice-dialog').getByRole('button', { name: 'Pile 2', exact: true }).click()

      await expect(page1.locator('[data-battlefield-card-id="s2-giant"]')).toHaveCount(0)
      await expect(page1.locator('[data-battlefield-card-id="s2-bear"]')).toBeVisible()
    } finally {
      await close()
    }
  })

  test('Archetype 26: Look + card name (Anointed Peacekeeper), free-text name (Runed Halo), & text rewrite (Mind Bend)', async ({ browser, request }) => {
    const { page1, page2, close } = await openTwoSeats(browser)
    try {
      await seedTable(request, {
        seats: [
          {
            id: 1,
            occupied: true,
            playerName: 'Alice',
            manaCounters: { white: 3, blue: 1, colorless: 2 },
            handCards: ['Anointed Peacekeeper', 'Runed Halo', 'Mind Bend'],
            battlefieldCards: [{ id: 's1-isl', name: 'Island', x: 35, y: 50 }],
          },
          {
            id: 2,
            occupied: true,
            playerName: 'Bob',
            handCards: ['Lightning Bolt', 'Forest'],
          },
        ],
        turnState: { turnNumber: 2, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true, step: 'precombatMain', stack: [] },
      })

      const d1 = page1.locator('#keyword-choice-dialog')

      // 1. Anointed Peacekeeper: sole opponent Bob is auto-selected -> look at Bob's hand -> choose Lightning Bolt.
      await page1.locator('[data-testid="player-hand-cards"] img[alt="Anointed Peacekeeper"]').click()
      await expect(page1.locator('[data-testid="stack-item"]').first()).toContainText('Anointed Peacekeeper')
      await passPriorityInOrder(page1, page2)
      await expect(d1).toBeVisible()
      await expect(d1).toContainText('Lightning Bolt')
      await d1.getByRole('button', { name: /Done looking/i }).click()
      await expect(d1).toBeVisible()
      await d1.getByRole('button', { name: 'Lightning Bolt', exact: true }).click()
      await expect(d1).toBeHidden()

      // 2. Runed Halo: free-text card-name input.
      await page1.locator('[data-testid="player-hand-cards"] img[alt="Runed Halo"]').click()
      await expect(page1.locator('[data-testid="stack-item"]').first()).toContainText('Runed Halo')
      await passPriorityInOrder(page1, page2)
      await expect(d1).toBeVisible()
      await d1.locator('input[aria-label="Card name"]').fill('Lightning Bolt')
      await d1.getByRole('button', { name: /Choose this name/i }).click()
      await expect(d1).toBeHidden()
      await expect(page1.locator('[data-battlefield="1"] img[alt="Runed Halo"]')).toBeVisible()

      // 3. Mind Bend: multi-step basic land type replacement on Island.
      await page1.locator('[data-testid="player-hand-cards"] img[alt="Mind Bend"]').click()
      const castDialog = page1.locator('#rules-cast-dialog')
      await expect(castDialog).toBeVisible()
      await castDialog.getByRole('button', { name: /Island/i }).click()
      await expect(page1.locator('[data-testid="stack-item"]').first()).toContainText('Mind Bend')
      await passPriorityInOrder(page1, page2)

      await expect(d1).toBeVisible()
      await d1.getByRole('button', { name: /Basic land type/i }).click()
      await d1.getByRole('button', { name: 'Island', exact: true }).click()
      await d1.getByRole('button', { name: 'Mountain', exact: true }).click()
      await expect(d1).toBeHidden()
      await expect(page1.locator('[data-graveyard-count="1"]')).toHaveText('1')
    } finally {
      await close()
    }
  })

  test("Archetype 26 (retargeting): Wyll's Reversal rolls d20 and retargets Lightning Bolt on the stack", async ({ browser, request }) => {
    const { page1, page2, close } = await openTwoSeats(browser)
    try {
      await seedTable(request, {
        seats: [
          {
            id: 1,
            occupied: true,
            playerName: 'Alice',
            lifeTotal: 40,
            manaCounters: { red: 2, colorless: 2 },
            handCards: ['Lightning Bolt', "Wyll's Reversal"],
          },
          {
            id: 2,
            occupied: true,
            playerName: 'Bob',
            lifeTotal: 40,
            battlefieldCards: [{ id: 'bob-bear', name: 'Grizzly Bears', x: 50, y: 50 }],
          },
        ],
        turnState: { turnNumber: 3, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true, step: 'precombatMain', stack: [] },
      })

      const castDialog = page1.locator('#rules-cast-dialog')
      const d1 = page1.locator('#keyword-choice-dialog')

      await page1.locator('[data-testid="player-hand-cards"] img[alt="Lightning Bolt"]').click()
      await expect(castDialog).toBeVisible()
      await castDialog.getByRole('button', { name: /^Bob \(/i }).click()
      await expect(page1.locator('[data-testid="stack-item"]').first()).toContainText('Lightning Bolt')

      await page1.locator('[data-testid="player-hand-cards"] img[alt="Wyll\'s Reversal"]').click()
      await expect(castDialog).toBeVisible()
      await castDialog.getByRole('button', { name: /Lightning Bolt/i }).click()
      await expect(page1.locator('[data-testid="stack-item"]').first()).toContainText("Wyll's Reversal")

      await passPriorityInOrder(page1, page2)
      // Wyll's Reversal opens target-change prompt on resolution -> retarget to Grizzly Bears.
      // On a 15-20 roll, it also copies the spell and opens a second retarget prompt for the copy.
      await expect(d1).toBeVisible()
      await d1.getByRole('button', { name: /Grizzly Bears/i }).click()
      await page1.waitForTimeout(200)
      if (await d1.isVisible()) {
        await d1.getByRole('button', { name: /Grizzly Bears/i }).click()
      }
      await expect(d1).toBeHidden()
    } finally {
      await close()
    }
  })

  test('Archetype 27: Real end-to-end opponent-chooser routing (Chittering Rats & Diaochan, Artful Beauty)', async ({ browser, request }) => {
    const { page1, page2, close } = await openTwoSeats(browser)
    try {
      // 1. Chittering Rats: Alice casts -> Bob chooses a card from his own hand (Alice stays hidden).
      await seedTable(request, {
        seats: [
          {
            id: 1,
            occupied: true,
            playerName: 'Alice',
            manaCounters: { black: 2, colorless: 1 },
            handCards: ['Chittering Rats'],
          },
          {
            id: 2,
            occupied: true,
            playerName: 'Bob',
            handCards: ['Forest', 'Mountain'],
            mainDeck: ['Plains'],
          },
        ],
        turnState: { turnNumber: 2, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true, step: 'precombatMain', stack: [] },
      })

      await page1.locator('[data-testid="player-hand-cards"] img[alt="Chittering Rats"]').click()
      await passPriorityInOrder(page1, page2)

      // Alice chooses target opponent (Seat 2).
      await expect(page1.locator('#keyword-choice-dialog')).toBeVisible()
      await page1.locator('#keyword-choice-dialog').getByRole('button', { name: /Seat 2|Bob/i }).click()
      await passPriorityInOrder(page1, page2)

      // ONLY Bob sees his own hand choice dialog!
      await expect(page2.locator('#keyword-choice-dialog')).toBeVisible()
      await expect(page1.locator('#keyword-choice-dialog')).toBeHidden()
      await page2.locator('#keyword-choice-dialog').getByRole('button', { name: 'Forest', exact: true }).click()
      await expect(page2.locator('#keyword-choice-dialog')).toBeHidden()
      await expect(page2.locator('[data-testid="player-hand-cards"] img[alt="Forest"]')).toHaveCount(0)
      await expect(page2.locator('[data-deck-count="2"]')).toHaveText('2')

      // 2. Diaochan, Artful Beauty: Alice activates & picks Grizzly Bears + Bob -> Bob picks Llanowar Elves -> both die.
      await seedTable(request, {
        seats: [
          {
            id: 1,
            occupied: true,
            playerName: 'Alice',
            battlefieldCards: [
              { id: 'diao', name: 'Diaochan, Artful Beauty', enteredTurnNumber: 1, x: 35, y: 50 },
              { id: 's1-elf', name: 'Llanowar Elves', x: 60, y: 50 },
            ],
          },
          {
            id: 2,
            occupied: true,
            playerName: 'Bob',
            battlefieldCards: [{ id: 's2-bear', name: 'Grizzly Bears', x: 50, y: 50 }],
          },
        ],
        turnState: { turnNumber: 3, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true, step: 'precombatMain', stack: [] },
      })

      await page1.locator('[data-battlefield-card-id="diao"]').click({ button: 'right' })
      await page1.locator('#card-context-menu [data-card-menu-action="activate-land"]').click()
      const actDialog = page1.locator('dialog.rules-activate-dialog')
      await expect(actDialog).toBeVisible()
      await actDialog.getByRole('button', { name: /Grizzly Bears/i }).click()
      await actDialog.getByRole('button', { name: /Bob/i }).click()
      await expect(actDialog).toBeHidden()

      // Bob receives the opponent-chooser target prompt, NOT Alice.
      await expect(page2.locator('#keyword-choice-dialog')).toBeVisible()
      await expect(page1.locator('#keyword-choice-dialog')).toBeHidden()
      await page2.locator('#keyword-choice-dialog').getByRole('button', { name: /Llanowar Elves/i }).click()
      await expect(page2.locator('#keyword-choice-dialog')).toBeHidden()

      await passPriorityInOrder(page1, page2)
      await expect(page1.locator('[data-graveyard-count="1"]')).toHaveText('1')
      await expect(page1.locator('[data-graveyard-count="2"]')).toHaveText('1')
    } finally {
      await close()
    }
  })
})
