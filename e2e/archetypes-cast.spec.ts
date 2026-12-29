import { expect, test } from '@playwright/test'
import { openAndClaimSeat, resetTable, seedTable } from './helpers/table-fixture.ts'

test.describe('Cast Dialog Archetypes (#346 — #1, #3, #4, #6, #7, #8, #10 & TRK batch)', () => {
  test.beforeEach(async ({ request }) => {
    await resetTable(request, false)
  })

  test('Archetype 1 (X-value): Cast dialog sets X value on Blaze and adds it to the stack', async ({ page, request }) => {
    await openAndClaimSeat(page, 1)

    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          manaCounters: { red: 1, colorless: 3 },
          handCards: ['Blaze'],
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
        stack: [],
      },
    })

    await page.locator('[data-testid="player-hand-cards"] img[alt="Blaze"]').click()
    const castDialog = page.locator('#rules-cast-dialog')
    await expect(castDialog).toBeVisible()
    await expect(castDialog.locator('#rules-cast-x-value')).toBeVisible()
    await castDialog.locator('#rules-cast-x-value').fill('3')
    await castDialog.locator('[data-testid="cast-decision-continue"]').click()
    await castDialog.getByRole('button', { name: /Grizzly Bears/i }).click()

    await expect(castDialog).toBeHidden()
    const topStack = page.locator('[data-testid="stack-item"]').first()
    await expect(topStack).toContainText('Blaze')
    await expect(topStack).toContainText('→ Grizzly Bears')
  })

  test('Archetype 3: Target filters (Despark, Celestial Purge) and restrictions (Aegis, Flagbearer, Fatal Blow)', async ({ page, request }) => {
    await openAndClaimSeat(page, 1)

    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          manaCounters: { white: 2, black: 1, colorless: 1 },
          handCards: ['Despark', 'Celestial Purge'],
        },
        {
          id: 2,
          occupied: true,
          playerName: 'Bob',
          battlefieldCards: [
            { id: 'sol', name: 'Sol Ring', x: 30, y: 50 },
            { id: 'spider', name: 'Giant Spider', x: 50, y: 50 },
            { id: 'artist', name: 'Blood Artist', x: 70, y: 50 },
          ],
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

    // Despark (MV >= 4) lists only Giant Spider.
    await page.locator('[data-testid="player-hand-cards"] img[alt="Despark"]').click()
    const castDialog = page.locator('#rules-cast-dialog')
    await expect(castDialog).toBeVisible()
    const desparkTargets = castDialog.locator('#rules-cast-targets button.rules-cast-target')
    await expect(desparkTargets).toHaveCount(1)
    await expect(desparkTargets.first()).toContainText('Giant Spider')
    await castDialog.locator('#rules-cast-close').click()
    await expect(castDialog).toBeHidden()

    // Celestial Purge (black or red permanent) lists only Blood Artist.
    await page.locator('[data-testid="player-hand-cards"] img[alt="Celestial Purge"]').click()
    await expect(castDialog).toBeVisible()
    const purgeTargets = castDialog.locator('#rules-cast-targets button.rules-cast-target')
    await expect(purgeTargets).toHaveCount(1)
    await expect(purgeTargets.first()).toContainText('Blood Artist')
    await purgeTargets.first().click()
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText('Celestial Purge')

    // Restrictions: Aegis of the Gods (player hexproof), Coalition Honor Guard (Flagbearer), Fatal Blow (damaged this turn).
    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          manaCounters: { red: 1, black: 1 },
          handCards: ['Lightning Bolt', 'Fatal Blow'],
        },
        {
          id: 2,
          occupied: true,
          playerName: 'Bob',
          lifeTotal: 20,
          battlefieldCards: [
            { id: 'chg', name: 'Coalition Honor Guard', x: 25, y: 50 },
            { id: 'aegis', name: 'Aegis of the Gods', x: 45, y: 50 },
            { id: 'bear', name: 'Grizzly Bears', x: 65, y: 50 },
            { id: 'spider', name: 'Giant Spider', x: 85, y: 50, damagedTurnNumber: 2 },
          ],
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

    await page.locator('[data-testid="player-hand-cards"] img[alt="Lightning Bolt"]').click()
    await expect(castDialog).toBeVisible()
    // Hexproof player (Aegis of the Gods) is filtered out from TARGETING choices at cast time.
    await expect(castDialog.locator('.player-target-card[data-target-seat-id="2"]')).toHaveCount(0)
    await expect(castDialog.locator('.player-target-card[data-target-seat-id="1"]')).toHaveCount(1)
    await expect(castDialog.getByRole('button', { name: /Bob \(20 life\)/i })).toHaveCount(0)

    // Non-Flagbearer creature refused while Coalition Honor Guard is on the battlefield.
    await castDialog.getByRole('button', { name: /Grizzly Bears/i }).click()
    await expect(castDialog).toBeVisible()
    await expect(castDialog.locator('#rules-cast-status')).toContainText(/Flagbearer/i)

    // Targeting Coalition Honor Guard succeeds.
    await castDialog.getByRole('button', { name: /Coalition Honor Guard/i }).click()
    await expect(castDialog).toBeHidden()
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText('Coalition Honor Guard')

    // Fatal Blow refuses undamaged creature and accepts damaged-this-turn creature.
    await page.locator('[data-testid="player-hand-cards"] img[alt="Fatal Blow"]').click()
    await expect(castDialog).toBeVisible()
    await castDialog.getByRole('button', { name: /Grizzly Bears/i }).click()
    await expect(castDialog).toBeVisible()
    await expect(castDialog.locator('#rules-cast-status')).toContainText(/not a legal target/i)

    await castDialog.getByRole('button', { name: /Giant Spider/i }).click()
    await expect(castDialog).toBeHidden()
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText('Fatal Blow')
  })

  test('Archetype 4: Repeatable modal budget enforcement (Fiery Confluence) & untargeted mode (Selesnya Charm)', async ({ page, request }) => {
    await openAndClaimSeat(page, 1)

    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          manaCounters: { red: 2, green: 1, white: 1, colorless: 2 },
          handCards: ['Fiery Confluence', 'Selesnya Charm'],
          battlefieldCards: [{ id: 'a1', name: 'Grizzly Bears', x: 40, y: 50 }],
        },
        {
          id: 2,
          occupied: true,
          playerName: 'Bob',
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

    const castDialog = page.locator('#rules-cast-dialog')

    // Fiery Confluence: repeatable number modes, over-budget rejected, valid 3-pick accepted.
    await page.locator('[data-testid="player-hand-cards"] img[alt="Fiery Confluence"]').click()
    await expect(castDialog).toBeVisible()
    await expect(castDialog.locator('#rules-cast-modes')).toBeVisible()
    const mode0 = castDialog.locator('#rules-cast-mode-options input[type="number"][data-mode-index="0"]')
    const mode1 = castDialog.locator('#rules-cast-mode-options input[type="number"][data-mode-index="1"]')
    await mode0.fill('2')
    await mode1.fill('2')
    await castDialog.getByRole('button', { name: /Cast Fiery Confluence/i }).click()
    await expect(castDialog).toBeVisible()
    await expect(castDialog.locator('#rules-cast-status')).not.toBeEmpty()

    await mode0.fill('1')
    await mode1.fill('2')
    await castDialog.getByRole('button', { name: /Cast Fiery Confluence/i }).click()
    await expect(castDialog).toBeHidden()
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText('Fiery Confluence')

    // Selesnya Charm: radio modes including untargeted Knight token mode casts directly from DECISION.
    await page.locator('[data-testid="player-hand-cards"] img[alt="Selesnya Charm"]').click()
    await expect(castDialog).toBeVisible()
    const radios = castDialog.locator('#rules-cast-mode-options input[type="radio"]')
    await expect(radios).toHaveCount(3)
    await radios.nth(2).check()
    await castDialog.getByRole('button', { name: /Cast Selesnya Charm/i }).click()
    await expect(castDialog).toBeHidden()
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText('Selesnya Charm')
  })

  test('Archetype 6: Additional costs, self-exclusion, X-or-Y radio toggle, random discard, and tapped exclusion', async ({ page, request }) => {
    await openAndClaimSeat(page, 1)

    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          manaCounters: { black: 2, red: 2, blue: 1, colorless: 4 },
          handCards: ['Village Rites', 'Thrill of Possibility', 'Bone Shards', 'Acceptable Losses', 'Shared Discovery', 'Forest'],
          battlefieldCards: [
            { id: 'a1', name: 'Grizzly Bears', x: 35, y: 50, rotation: 0 },
            { id: 'a2', name: 'Llanowar Elves', x: 55, y: 50, rotation: 90 },
          ],
        },
        {
          id: 2,
          occupied: true,
          playerName: 'Bob',
          battlefieldCards: [{ id: 'b1', name: 'Giant Spider', x: 50, y: 50 }],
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

    const castDialog = page.locator('#rules-cast-dialog')

    // 1. Thrill of Possibility excludes itself from discard choices.
    await page.locator('[data-testid="player-hand-cards"] img[alt="Thrill of Possibility"]').click()
    await expect(castDialog).toBeVisible()
    const thrillLabels = await castDialog.locator('#rules-cast-cost-parts label').allTextContents()
    expect(thrillLabels.some((text) => text.includes('Forest'))).toBe(true)
    expect(thrillLabels.some((text) => text.includes('Thrill of Possibility'))).toBe(false)
    await castDialog.locator('#rules-cast-close').click()

    // 2. Acceptable Losses shows plain random-discard line with 0 checkboxes.
    await page.locator('[data-testid="player-hand-cards"] img[alt="Acceptable Losses"]').click()
    await expect(castDialog).toBeVisible()
    await expect(castDialog.locator('#rules-cast-cost-parts')).toContainText(/at random/i)
    await expect(castDialog.locator('#rules-cast-cost-parts input[type="checkbox"]')).toHaveCount(0)
    await castDialog.locator('#rules-cast-close').click()

    // 3. Shared Discovery excludes tapped creature (Llanowar Elves) from tap-cost choices.
    await page.locator('[data-testid="player-hand-cards"] img[alt="Shared Discovery"]').click()
    await expect(castDialog).toBeVisible()
    await expect(castDialog.locator('#rules-cast-cost-parts')).toContainText('Grizzly Bears')
    await expect(castDialog.locator('#rules-cast-cost-parts')).not.toContainText('Llanowar Elves')
    await castDialog.locator('#rules-cast-close').click()

    // 4. Bone Shards toggles "Sacrifice a creature" -> "Discard a card" and discards Forest.
    await page.locator('[data-testid="player-hand-cards"] img[alt="Bone Shards"]').click()
    await expect(castDialog).toBeVisible()
    await castDialog.getByRole('radio', { name: /Discard a card/i }).check()
    await expect(castDialog.locator('#rules-cast-cost-parts')).toContainText('Forest')
    await castDialog.locator('#rules-cast-cost-parts label', { hasText: 'Forest' }).locator('input[type="checkbox"]').check()
    await castDialog.locator('[data-testid="cast-decision-continue"]').click()
    await castDialog.getByRole('button', { name: /Giant Spider/i }).click()
    await expect(castDialog).toBeHidden()
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText('Bone Shards')

    // 5. Village Rites opens for untargeted spell, rejects 0 checked, then sacrifices Grizzly Bears.
    await page.locator('[data-testid="player-hand-cards"] img[alt="Village Rites"]').click()
    await expect(castDialog).toBeVisible()
    await castDialog.getByRole('button', { name: /Cast Village Rites/i }).click()
    await expect(castDialog).toBeVisible()
    await expect(castDialog.locator('#rules-cast-status')).not.toBeEmpty()

    await castDialog.locator('#rules-cast-cost-parts label', { hasText: 'Grizzly Bears' }).locator('input[type="checkbox"]').check()
    await castDialog.getByRole('button', { name: /Cast Village Rites/i }).click()
    await expect(castDialog).toBeHidden()
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText('Village Rites')
    await expect(page.locator('[data-battlefield-card-id="a1"]')).toHaveCount(0)
  })

  test('Archetype 7: Alternative cost (Snuff Out) & Compleated Phyrexian life payment blocked by Angel of Jubilation', async ({ page, request }) => {
    await openAndClaimSeat(page, 1)
    const castDialog = page.locator('#rules-cast-dialog')

    // Snuff Out without Swamp refuses Pay 4 life alt cost.
    await seedTable(request, {
      seats: [
        { id: 1, occupied: true, playerName: 'Alice', lifeTotal: 20, handCards: ['Snuff Out'] },
        { id: 2, occupied: true, playerName: 'Bob', battlefieldCards: [{ id: 'b1', name: 'Grizzly Bears', x: 50, y: 50 }] },
      ],
      turnState: { turnNumber: 2, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true, step: 'precombatMain', stack: [] },
    })

    await page.locator('[data-testid="player-hand-cards"] img[alt="Snuff Out"]').click()
    await expect(castDialog).toBeVisible()
    await castDialog.locator('#rules-cast-cost-alternative input[value="0"]').check()
    await castDialog.locator('[data-testid="cast-decision-continue"]').click()
    await castDialog.getByRole('button', { name: /Grizzly Bears/i }).click()
    await expect(castDialog).toBeVisible()
    await expect(castDialog.locator('#rules-cast-status')).toContainText(/not available/i)
    await castDialog.locator('#rules-cast-close').click()
    await expect(castDialog).toBeHidden()

    // Snuff Out WITH Swamp succeeds for 4 life.
    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          lifeTotal: 20,
          handCards: ['Snuff Out'],
          battlefieldCards: [{ id: 'sw1', name: 'Swamp', x: 35, y: 50 }],
        },
        { id: 2, occupied: true, playerName: 'Bob', battlefieldCards: [{ id: 'b1', name: 'Grizzly Bears', x: 50, y: 50 }] },
      ],
      turnState: { turnNumber: 2, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true, step: 'precombatMain', stack: [] },
    })

    await page.locator('[data-testid="player-hand-cards"] img[alt="Snuff Out"]').click()
    await expect(castDialog).toBeVisible()
    await castDialog.locator('#rules-cast-cost-alternative input[value="0"]').check()
    await castDialog.locator('[data-testid="cast-decision-continue"]').click()
    await castDialog.getByRole('button', { name: /Grizzly Bears/i }).click()
    await expect(castDialog).toBeHidden()
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText('Snuff Out')
    await expect(page.locator('[data-life-total="1"]')).toHaveText('16')

    // Compleated Phyrexian life payment (Jace, the Perfected Mind) blocked by Angel of Jubilation, allowed without it.
    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          lifeTotal: 20,
          manaCounters: { blue: 1, colorless: 2 },
          handCards: ['Jace, the Perfected Mind'],
        },
        {
          id: 2,
          occupied: true,
          playerName: 'Bob',
          battlefieldCards: [{ id: 'angel', name: 'Angel of Jubilation', x: 50, y: 50 }],
        },
      ],
      turnState: { turnNumber: 2, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true, step: 'precombatMain', stack: [] },
    })

    await page.locator('[data-testid="player-hand-cards"] img[alt="Jace, the Perfected Mind"]').click()
    await expect(castDialog).toBeVisible()
    await castDialog.locator('#rules-cast-phyrexian-payments input[data-color="blue"]').fill('1')
    await castDialog.getByRole('button', { name: /Cast Jace, the Perfected Mind/i }).click()
    await expect(castDialog).toBeVisible()
    await expect(castDialog.locator('#rules-cast-status')).toContainText(/paying life/i)
    await castDialog.locator('#rules-cast-close').click()
    await expect(castDialog).toBeHidden()

    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          lifeTotal: 20,
          manaCounters: { blue: 1, colorless: 2 },
          handCards: ['Jace, the Perfected Mind'],
        },
        { id: 2, occupied: true, playerName: 'Bob' },
      ],
      turnState: { turnNumber: 2, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true, step: 'precombatMain', stack: [] },
    })

    await page.locator('[data-testid="player-hand-cards"] img[alt="Jace, the Perfected Mind"]').click()
    await expect(castDialog).toBeVisible()
    await castDialog.locator('#rules-cast-phyrexian-payments input[data-color="blue"]').fill('1')
    await castDialog.getByRole('button', { name: /Cast Jace, the Perfected Mind/i }).click()
    await expect(castDialog).toBeHidden()
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText('Jace, the Perfected Mind')
    await expect(page.locator('[data-life-total="1"]')).toHaveText('18')
  })

  test('Archetype 8: Target-dependent cost reduction (Ajani\'s Response)', async ({ page, request }) => {
    await openAndClaimSeat(page, 1)

    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          manaCounters: { white: 1, colorless: 1 },
          handCards: ["Ajani's Response"],
        },
        {
          id: 2,
          occupied: true,
          playerName: 'Bob',
          battlefieldCards: [
            { id: 'untapped', name: 'Grizzly Bears', x: 35, y: 50, rotation: 0 },
            { id: 'tapped', name: 'Giant Spider', x: 65, y: 50, rotation: 90 },
          ],
        },
      ],
      turnState: { turnNumber: 2, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true, step: 'precombatMain', stack: [] },
    })

    await page.locator('[data-testid="player-hand-cards"] img[alt="Ajani\'s Response"]').click()
    const castDialog = page.locator('#rules-cast-dialog')
    await expect(castDialog).toBeVisible()

    // Untapped creature costs {4}{W} -> refused when only {1}{W} available.
    await castDialog.getByRole('button', { name: /Grizzly Bears/i }).click()
    await expect(castDialog).toBeVisible()
    await expect(castDialog.locator('#rules-cast-status')).toContainText(/enough mana/i)

    // Tapped creature costs {1}{W} -> succeeds.
    await castDialog.getByRole('button', { name: /Giant Spider/i }).click()
    await expect(castDialog).toBeHidden()
    const topStack = page.locator('[data-testid="stack-item"]').first()
    await expect(topStack).toContainText("Ajani's Response")
    await expect(topStack).toContainText('→ Giant Spider')
  })

  test('Archetype 8 (mana conversion & spend): False Dawn converts colored mana to white and spends white as any color', async ({ browser, request }) => {
    const ctx1 = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page1 = await ctx1.newPage()
    const page2 = await ctx2.newPage()
    try {
      await openAndClaimSeat(page1, 1)
      await openAndClaimSeat(page2, 2)

      await seedTable(request, {
        seats: [
          {
            id: 1,
            occupied: true,
            playerName: 'Alice',
            manaCounters: { white: 1, colorless: 1 },
            mainDeck: ['Plains'],
            handCards: ['False Dawn', 'Lightning Bolt'],
            battlefieldCards: [{ id: 'mtn-1', name: 'Mountain', x: 30, y: 50 }],
          },
          {
            id: 2,
            occupied: true,
            playerName: 'Bob',
            lifeTotal: 40,
          },
        ],
        turnState: { turnNumber: 3, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true, step: 'precombatMain', stack: [] },
      })

      // Cast and resolve False Dawn.
      await page1.locator('[data-testid="player-hand-cards"] img[alt="False Dawn"]').click()
      await expect(page1.locator('[data-testid="stack-item"]').first()).toContainText('False Dawn')
      await page1.locator('[data-testid="advance-step"]').click()
      await page2.locator('[data-testid="advance-step"]').click()
      await expect(page1.locator('[data-testid="stack-item"]')).toHaveCount(0)

      // Tap Mountain for mana -> False Dawn converts {R} to {W}.
      await page1.locator('[data-battlefield-card-id="mtn-1"]').click({ button: 'right' })
      await page1.locator('#card-context-menu [data-card-menu-action="tap-land"]').click()
      await expect(page1.locator('[data-testid="player-panel-1"] button[aria-label*="White mana: 1"]')).toBeVisible()

      // Cast Lightning Bolt ({R}) using the {W} mana under False Dawn.
      await page1.locator('[data-testid="player-hand-cards"] img[alt="Lightning Bolt"]').click()
      const castDialog = page1.locator('#rules-cast-dialog')
      await expect(castDialog).toBeVisible()
      await castDialog.getByRole('button', { name: /^Bob \(/i }).click()
      await expect(castDialog).toBeHidden()
      await expect(page1.locator('[data-testid="stack-item"]').first()).toContainText('Lightning Bolt')
    } finally {
      await ctx1.close()
      await ctx2.close()
    }
  })

  test('Archetype 10: Split second, Lavinia, Mana Maze, and Experimental Frenzy play restrictions', async ({ page, request }) => {
    await openAndClaimSeat(page, 1)
    const castDialog = page.locator('#rules-cast-dialog')
    const notice = page.locator('[data-testid="table-notice"]')

    // 1. Split second blocks casting Lightning Bolt while Krosan Grip is on the stack.
    await seedTable(request, {
      seats: [
        { id: 1, occupied: true, playerName: 'Alice', manaCounters: { red: 1 }, handCards: ['Lightning Bolt'] },
        { id: 2, occupied: true, playerName: 'Bob', lifeTotal: 20 },
      ],
      turnState: {
        turnNumber: 2,
        activeSeatId: 2,
        prioritySeatId: 1,
        rulesEnabled: true,
        step: 'precombatMain',
        stack: [{ id: 'st-kg', kind: 'spell', cardName: 'Krosan Grip', controllerSeatId: 2 }],
      },
    })

    await page.locator('[data-testid="player-hand-cards"] img[alt="Lightning Bolt"]').click()
    await expect(castDialog).toBeVisible()
    await castDialog.getByRole('button', { name: /Bob \(20 life\)/i }).click()
    await expect(castDialog).toBeVisible()
    await expect(castDialog.locator('#rules-cast-status')).toContainText(/split second/i)
    await castDialog.locator('#rules-cast-close').click()

    // 2. Lavinia refuses noncreature spell with MV > lands controlled (0).
    await seedTable(request, {
      seats: [
        { id: 1, occupied: true, playerName: 'Alice', manaCounters: { blue: 1, colorless: 2 }, handCards: ['Divination'] },
        { id: 2, occupied: true, playerName: 'Bob', battlefieldCards: [{ id: 'lav', name: 'Lavinia, Azorius Renegade', x: 50, y: 50 }] },
      ],
      turnState: { turnNumber: 2, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true, step: 'precombatMain', stack: [] },
    })

    await page.locator('[data-testid="player-hand-cards"] img[alt="Divination"]').click()
    await expect(notice).toContainText(/noncreature spells with mana value greater than the number of lands/i)

    // 3. Experimental Frenzy locks hand casts while allowing library-top casts.
    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          manaCounters: { green: 1, blue: 1, colorless: 3 },
          handCards: ['Divination'],
          mainDeck: ['Grizzly Bears'],
          battlefieldCards: [{ id: 'ef', name: 'Experimental Frenzy', x: 40, y: 50 }],
        },
        { id: 2, occupied: true, playerName: 'Bob' },
      ],
      turnState: { turnNumber: 2, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true, step: 'precombatMain', stack: [] },
    })

    await page.locator('[data-testid="player-hand-cards"] img[alt="Divination"]').click()
    await expect(notice).toContainText(/Experimental Frenzy/i)
    const topCardBtn = page.locator('[data-library-top-card="1"]')
    await expect(topCardBtn).toBeVisible()
    await expect(topCardBtn).toContainText('Top: Grizzly Bears')
    await topCardBtn.click()
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText('Grizzly Bears')

    // 4. Mana Maze refuses second blue spell cast after a blue spell.
    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          manaCounters: { blue: 2 },
          handCards: ['Opt', 'Opt'],
          mainDeck: ['Island', 'Swamp'],
        },
        { id: 2, occupied: true, playerName: 'Bob', battlefieldCards: [{ id: 'mm', name: 'Mana Maze', x: 50, y: 50 }] },
      ],
      turnState: { turnNumber: 2, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true, step: 'precombatMain', stack: [] },
    })

    await page.locator('[data-testid="player-hand-cards"] img[alt="Opt"]').first().click()
    await expect(page.locator('[data-testid="stack-item"]')).toHaveCount(1)
    await page.locator('[data-testid="player-hand-cards"] img[alt="Opt"]').first().click()
    await expect(notice).toContainText(/share a color/i)
  })

  test('Batch TRK: Highly Illogical rejects unkicked MV 3+ spell and counters when kicked', async ({ page, request }) => {
    await openAndClaimSeat(page, 1)

    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          manaCounters: { blue: 2, colorless: 2 },
          handCards: ['Highly Illogical'],
        },
        { id: 2, occupied: true, playerName: 'Bob' },
      ],
      turnState: {
        turnNumber: 2,
        activeSeatId: 2,
        prioritySeatId: 1,
        rulesEnabled: true,
        step: 'precombatMain',
        stack: [{ id: 'st-div', kind: 'spell', cardName: 'Divination', controllerSeatId: 2 }],
      },
    })

    await page.locator('[data-testid="player-hand-cards"] img[alt="Highly Illogical"]').click()
    const castDialog = page.locator('#rules-cast-dialog')
    await expect(castDialog).toBeVisible()

    // Without kicker: Divination (MV 3) is rejected.
    await castDialog.locator('[data-testid="cast-decision-continue"]').click()
    await castDialog.getByRole('button', { name: /Divination \(Bob\)/i }).click()
    await expect(castDialog).toBeVisible()
    await expect(castDialog.locator('#rules-cast-status')).toContainText(/not a legal target/i)

    // Return to DECISION step, check kicker {1}{U}, then target Divination on the stack.
    await castDialog.locator('[data-testid="cast-back-to-decisions"]').click()
    await castDialog.getByRole('checkbox', { name: /Pay Kicker: \{1\}\{U\}/i }).check()
    await castDialog.locator('[data-testid="cast-decision-continue"]').click()
    await castDialog.getByRole('button', { name: /Divination \(Bob\)/i }).click()
    await expect(castDialog).toBeHidden()
    const topStack = page.locator('[data-testid="stack-item"]').first()
    await expect(topStack).toContainText('Highly Illogical')
    await expect(topStack).toContainText(/→ #1 Divination/)
  })
})
