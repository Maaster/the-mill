import { expect, test } from '@playwright/test'
import { openAndClaimSeat, resetTable, seedTable } from './helpers/table-fixture.ts'

test.describe('Prompt-Dialog Archetypes (#346 Phase 3 — #1, #2, #4, #5, #9, #12)', () => {
  test.beforeEach(async ({ request }) => {
    await resetTable(request, false)
  })

  test('Archetype 1 (Counted & X-scaled targets): Thrive syncs X to chosen count; Silkguard enforces X bound via PromptDialog', async ({ page, request }) => {
    const nativeDialogs: string[] = []
    page.on('dialog', (d) => {
      nativeDialogs.push(`${d.type()}: ${d.message()}`)
      void d.dismiss()
    })

    await openAndClaimSeat(page, 1)

    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          manaCounters: { green: 2, colorless: 4 },
          handCards: ['Thrive', 'Silkguard'],
          battlefieldCards: [
            { id: 'alice-bears', name: 'Grizzly Bears', x: 30, y: 50 },
            { id: 'alice-elves', name: 'Llanowar Elves', x: 55, y: 50 },
          ],
        },
        {
          id: 2,
          occupied: true,
          playerName: 'Bob',
          battlefieldCards: [{ id: 'bob-giant', name: 'Hill Giant', x: 50, y: 50 }],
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

    // 1. Thrive: choose 2 creatures via PromptDialog.chooseMany -> X syncs to 2 in #rules-cast-dialog.
    await page.locator('[data-testid="player-hand-cards"] img[alt="Thrive"]').click()
    const promptDialog = page.locator('[data-testid="prompt-dialog"]')
    await expect(promptDialog).toBeVisible()
    await expect(promptDialog.locator('[data-testid="prompt-title"]')).toContainText('Thrive')

    await promptDialog.getByLabel(/Grizzly Bears/i).check()
    await promptDialog.getByLabel(/Llanowar Elves/i).check()
    await promptDialog.locator('[data-testid="prompt-confirm"]').click()
    await expect(promptDialog).toBeHidden()

    const castDialog = page.locator('#rules-cast-dialog')
    await expect(castDialog).toBeVisible()
    await expect(castDialog.locator('#rules-cast-x-value')).toHaveValue('2')
    await castDialog.locator('#rules-cast-targets button.rules-cast-target').first().click()
    await expect(castDialog).toBeHidden()
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText('Thrive')

    // 2. Silkguard: choose 2 creatures -> X=1 rejected by server, X=2 succeeds.
    await page.locator('[data-testid="player-hand-cards"] img[alt="Silkguard"]').click()
    await expect(promptDialog).toBeVisible()
    await expect(promptDialog.locator('[data-testid="prompt-title"]')).toContainText('Silkguard')

    await promptDialog.getByLabel(/Grizzly Bears/i).check()
    await promptDialog.getByLabel(/Llanowar Elves/i).check()
    await promptDialog.locator('[data-testid="prompt-confirm"]').click()
    await expect(promptDialog).toBeHidden()

    await expect(castDialog).toBeVisible()
    await castDialog.locator('#rules-cast-x-value').fill('1')
    await castDialog.locator('#rules-cast-targets button.rules-cast-target').first().click()
    await expect(castDialog.locator('#rules-cast-status')).toContainText(/0 to 1 targets/i)

    // Update X=2 in the still-open cast dialog -> succeeds onto the stack.
    await castDialog.locator('#rules-cast-x-value').fill('2')
    await castDialog.locator('#rules-cast-targets button.rules-cast-target').first().click()
    await expect(castDialog).toBeHidden()
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText('Silkguard')

    expect(nativeDialogs).toEqual([])
  })

  test('Archetype 2 (Multi-group target pickers & TRK Common Goal): Prey Upon and Common Goal prompt sequentially via PromptDialog', async ({ page, request }) => {
    const nativeDialogs: string[] = []
    page.on('dialog', (d) => {
      nativeDialogs.push(`${d.type()}: ${d.message()}`)
      void d.dismiss()
    })

    await openAndClaimSeat(page, 1)

    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          manaCounters: { green: 2, colorless: 2 },
          handCards: ['Prey Upon', 'Common Goal'],
          battlefieldCards: [
            { id: 'alice-bears', name: 'Grizzly Bears', x: 30, y: 50 },
            { id: 'alice-elves', name: 'Llanowar Elves', x: 55, y: 50 },
          ],
        },
        {
          id: 2,
          occupied: true,
          playerName: 'Bob',
          battlefieldCards: [{ id: 'bob-giant', name: 'Hill Giant', x: 50, y: 50 }],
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

    const promptDialog = page.locator('[data-testid="prompt-dialog"]')
    const castDialog = page.locator('#rules-cast-dialog')

    // 1. Prey Upon: 2 sequential chooseOne prompts (your creature, then opponent's creature).
    await page.locator('[data-testid="player-hand-cards"] img[alt="Prey Upon"]').click()
    await expect(promptDialog).toBeVisible()
    await expect(promptDialog.locator('[data-testid="prompt-title"]')).toContainText('Prey Upon')
    await promptDialog.locator('[data-testid="prompt-option"]', { hasText: /Grizzly Bears/i }).click()

    await expect(promptDialog).toBeVisible()
    await promptDialog.locator('[data-testid="prompt-option"]', { hasText: /Hill Giant/i }).click()
    await expect(promptDialog).toBeHidden()

    if (await castDialog.isVisible()) {
      await castDialog.locator('#rules-cast-targets button.rules-cast-target').first().click()
      await expect(castDialog).toBeHidden()
    }
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText('Prey Upon')

    // 2. Common Goal (TRK batch, sorcery speed): seed empty stack so sorcery-speed cast is legal.
    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          manaCounters: { green: 1, colorless: 1 },
          handCards: ['Common Goal'],
          battlefieldCards: [
            { id: 'alice-bears', name: 'Grizzly Bears', x: 30, y: 50 },
            { id: 'alice-elves', name: 'Llanowar Elves', x: 55, y: 50 },
          ],
        },
        {
          id: 2,
          occupied: true,
          playerName: 'Bob',
          battlefieldCards: [{ id: 'bob-giant', name: 'Hill Giant', x: 50, y: 50 }],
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
    await page.locator('[data-testid="player-hand-cards"] img[alt="Common Goal"]').click()
    await expect(promptDialog).toBeVisible()
    await expect(promptDialog.locator('[data-testid="prompt-title"]')).toContainText('Common Goal')
    // Confirm disabled until at least 1 creature is selected.
    await expect(promptDialog.locator('[data-testid="prompt-confirm"]')).toBeDisabled()
    await promptDialog.getByLabel(/Grizzly Bears/i).check()
    await promptDialog.getByLabel(/Llanowar Elves/i).check()
    await expect(promptDialog.locator('[data-testid="prompt-confirm"]')).toBeEnabled()
    await promptDialog.locator('[data-testid="prompt-confirm"]').click()

    // Second target group: opponent's creature (Hill Giant).
    await expect(promptDialog).toBeVisible()
    await promptDialog.locator('[data-testid="prompt-option"]', { hasText: /Hill Giant/i }).click()
    await expect(promptDialog).toBeHidden()

    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText('Common Goal')
    expect(nativeDialogs).toEqual([])
  })

  test("Archetype 4 (Targeted multi-mode): Kolaghan's Command picks 2 modes in cast dialog then targets each mode via PromptDialog", async ({ page, request }) => {
    const nativeDialogs: string[] = []
    page.on('dialog', (d) => {
      nativeDialogs.push(`${d.type()}: ${d.message()}`)
      void d.dismiss()
    })

    await openAndClaimSeat(page, 1)

    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          manaCounters: { black: 1, red: 1, colorless: 1 },
          handCards: ["Kolaghan's Command"],
        },
        {
          id: 2,
          occupied: true,
          playerName: 'Bob',
          battlefieldCards: [
            { id: 'bob-ring', name: 'Sol Ring', x: 35, y: 50 },
            { id: 'bob-bears', name: 'Grizzly Bears', x: 60, y: 50 },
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

    await page.locator('[data-testid="player-hand-cards"] img[alt="Kolaghan\'s Command"]').click()
    const castDialog = page.locator('#rules-cast-dialog')
    await expect(castDialog).toBeVisible()

    // Choose 2 targeted modes: Destroy target artifact + deals 2 damage to any target.
    await castDialog.getByLabel(/Destroy target artifact/i).check()
    await castDialog.getByLabel(/deals 2 damage to any target/i).check()
    await castDialog.locator('#rules-cast-targets button.rules-cast-target').first().click()

    // Sequential PromptDialog.chooseOne opens above the cast dialog for each targeted mode.
    const promptDialog = page.locator('[data-testid="prompt-dialog"]')
    await expect(promptDialog).toBeVisible()
    await expect(promptDialog.locator('[data-testid="prompt-question"]')).toContainText(/Destroy target artifact/i)
    await promptDialog.locator('[data-testid="prompt-option"]', { hasText: /Sol Ring/i }).click()

    await expect(promptDialog).toBeVisible()
    await expect(promptDialog.locator('[data-testid="prompt-question"]')).toContainText(/2 damage/i)
    await promptDialog.locator('[data-testid="prompt-option"]', { hasText: /Grizzly Bears/i }).click()
    await expect(promptDialog).toBeHidden()
    await expect(castDialog).toBeHidden()

    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText("Kolaghan's Command")
    expect(nativeDialogs).toEqual([])
  })

  test('Archetype 5 (Divided spell targets): Forked Bolt validates divide sum/minimum for 2 targets and skips divide for 1 target', async ({ page, request }) => {
    const nativeDialogs: string[] = []
    page.on('dialog', (d) => {
      nativeDialogs.push(`${d.type()}: ${d.message()}`)
      void d.dismiss()
    })

    await openAndClaimSeat(page, 1)

    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          manaCounters: { red: 2 },
          handCards: ['Forked Bolt', 'Forked Bolt'],
        },
        {
          id: 2,
          occupied: true,
          playerName: 'Bob',
          battlefieldCards: [
            { id: 'bob-bears', name: 'Grizzly Bears', x: 35, y: 50 },
            { id: 'bob-elves', name: 'Llanowar Elves', x: 60, y: 50 },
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

    const promptDialog = page.locator('[data-testid="prompt-dialog"]')
    const castDialog = page.locator('#rules-cast-dialog')

    // 1. Two targets -> divide dialog enforces minimum 1 per target and exact sum of 2.
    await page.locator('[data-testid="player-hand-cards"] img[alt="Forked Bolt"]').first().click()
    await expect(promptDialog).toBeVisible()
    await promptDialog.getByLabel(/Grizzly Bears/i).check()
    await promptDialog.getByLabel(/Llanowar Elves/i).check()
    await promptDialog.locator('[data-testid="prompt-confirm"]').click()

    // Divide prompt opens with 2 number inputs pre-filled to 1 and 1.
    await expect(promptDialog).toBeVisible()
    await expect(promptDialog.locator('[data-testid="prompt-question"]')).toContainText(/Divide 2/i)
    const inputs = promptDialog.locator('input[type="number"]')
    await expect(inputs).toHaveCount(2)
    const confirmBtn = promptDialog.locator('[data-testid="prompt-confirm"]')

    // Invalid: 0 and 2 -> disabled with status message.
    await inputs.nth(0).fill('0')
    await inputs.nth(1).fill('2')
    await expect(confirmBtn).toBeDisabled()
    await expect(promptDialog.locator('[data-testid="prompt-status"]')).toContainText(/at least 1/i)

    // Invalid: 2 and 2 -> disabled (sum != 2).
    await inputs.nth(0).fill('2')
    await inputs.nth(1).fill('2')
    await expect(confirmBtn).toBeDisabled()
    await expect(promptDialog.locator('[data-testid="prompt-status"]')).toContainText(/add up to 4, not 2/i)

    // Valid: 1 and 1 -> enabled and casts cleanly.
    await inputs.nth(0).fill('1')
    await inputs.nth(1).fill('1')
    await expect(confirmBtn).toBeEnabled()
    await confirmBtn.click()
    await expect(promptDialog).toBeHidden()

    await expect(castDialog).toBeVisible()
    await castDialog.locator('#rules-cast-targets button.rules-cast-target').first().click()
    await expect(castDialog).toBeHidden()
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText('Forked Bolt')

    // 2. Single target (Forked Bolt is a sorcery -> re-seed with empty stack): skips divide dialog completely.
    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          manaCounters: { red: 1 },
          handCards: ['Forked Bolt'],
        },
        {
          id: 2,
          occupied: true,
          playerName: 'Bob',
          battlefieldCards: [
            { id: 'bob-bears', name: 'Grizzly Bears', x: 35, y: 50 },
            { id: 'bob-elves', name: 'Llanowar Elves', x: 60, y: 50 },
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
    await page.locator('[data-testid="player-hand-cards"] img[alt="Forked Bolt"]').first().click()
    await expect(promptDialog).toBeVisible()
    await promptDialog.getByLabel(/Grizzly Bears/i).check()
    await promptDialog.locator('[data-testid="prompt-confirm"]').click()
    await expect(promptDialog).toBeHidden()

    await expect(castDialog).toBeVisible()
    await castDialog.locator('#rules-cast-targets button.rules-cast-target').first().click()
    await expect(castDialog).toBeHidden()
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText('Forked Bolt')

    expect(nativeDialogs).toEqual([])
  })

  test('Archetype 9 (Split, MDFC, Transforming MDFC & Room face pickers): Fire // Ice, Magik // Darkchild, Valki // Tibalt, & Ticket Booth // Tunnel of Hate', async ({ page, request }) => {
    const nativeDialogs: string[] = []
    page.on('dialog', (d) => {
      nativeDialogs.push(`${d.type()}: ${d.message()}`)
      void d.dismiss()
    })

    await openAndClaimSeat(page, 1)

    const seedFaceCard = async (cardName: string) => {
      await seedTable(request, {
        seats: [
          {
            id: 1,
            occupied: true,
            playerName: 'Alice',
            manaCounters: { blue: 2, black: 3, red: 6, colorless: 12 },
            handCards: [cardName],
          },
          {
            id: 2,
            occupied: true,
            playerName: 'Bob',
            battlefieldCards: [{ id: 'bob-bears', name: 'Grizzly Bears', x: 50, y: 50 }],
          },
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
    }

    const promptDialog = page.locator('[data-testid="prompt-dialog"]')
    const castDialog = page.locator('#rules-cast-dialog')

    // 1. Split card (Fire // Ice): pick Ice half -> target Grizzly Bears -> stack shows Ice.
    await seedFaceCard('Fire // Ice')
    await page.locator('[data-testid="player-hand-cards"] img[alt="Fire // Ice"]').click()
    await expect(promptDialog).toBeVisible()
    await promptDialog.locator('[data-testid="prompt-option"]', { hasText: /^Ice/i }).click()
    await expect(promptDialog).toBeHidden()

    await expect(castDialog).toBeVisible()
    await castDialog.getByRole('button', { name: /Grizzly Bears/i }).click()
    await expect(castDialog).toBeHidden()
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText(/Ice|Fire \/\/ Ice/i)

    // 2. Transforming MDFC (Magik // Darkchild — batch check): pick back face -> Darkchild cast directly onto stack.
    await seedFaceCard('Magik, Illyana Rasputin // Darkchild, Demon Uncaged')
    await page.locator('[data-testid="player-hand-cards"] img[alt*="Magik"]').click()
    await expect(promptDialog).toBeVisible()
    await expect(promptDialog.locator('[data-testid="prompt-option"]')).toHaveCount(2)
    await promptDialog.locator('[data-testid="prompt-option"]', { hasText: /Darkchild, Demon Uncaged/i }).click()
    await expect(promptDialog).toBeHidden()
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText(/Darkchild/i)

    // 3. MDFC (Valki // Tibalt): pick Tibalt, Cosmic Impostor -> cast onto stack.
    await seedFaceCard('Valki, God of Lies // Tibalt, Cosmic Impostor')
    await page.locator('[data-testid="player-hand-cards"] img[alt*="Valki"]').click()
    await expect(promptDialog).toBeVisible()
    await promptDialog.locator('[data-testid="prompt-option"]', { hasText: /Tibalt, Cosmic Impostor/i }).click()
    await expect(promptDialog).toBeHidden()
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText(/Tibalt/i)

    // 4. Room (Ticket Booth // Tunnel of Hate): pick Ticket Booth door -> cast onto stack.
    await seedFaceCard('Ticket Booth // Tunnel of Hate')
    await page.locator('[data-testid="player-hand-cards"] img[alt*="Ticket Booth"]').click()
    await expect(promptDialog).toBeVisible()
    await expect(promptDialog.locator('[data-testid="prompt-question"]')).toContainText(/Room door/i)
    await promptDialog.locator('[data-testid="prompt-option"]', { hasText: /Ticket Booth/i }).click()
    await expect(promptDialog).toBeHidden()
    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText(/Ticket Booth/i)

    expect(nativeDialogs).toEqual([])
  })

  test('Archetype 12 (Target-group activation): Goblin Welder prompts sequentially for battlefield artifact and graveyard artifact via PromptDialog', async ({ page, request }) => {
    const nativeDialogs: string[] = []
    page.on('dialog', (d) => {
      nativeDialogs.push(`${d.type()}: ${d.message()}`)
      void d.dismiss()
    })

    await openAndClaimSeat(page, 1)

    await seedTable(request, {
      seats: [
        {
          id: 1,
          occupied: true,
          playerName: 'Alice',
          battlefieldCards: [
            { id: 'alice-welder', name: 'Goblin Welder', x: 30, y: 50, summoningSick: false },
            { id: 'alice-ring', name: 'Sol Ring', x: 55, y: 50 },
          ],
          graveyardCards: ['Arcane Signet'],
        },
        {
          id: 2,
          occupied: true,
          playerName: 'Bob',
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

    const welderCard = page.locator('[data-testid="battlefield-1"] button.face-up-card[data-battlefield-card-id="alice-welder"]')
    await expect(welderCard).toBeVisible()
    await welderCard.click({ button: 'right' })

    const contextMenu = page.locator('#card-context-menu')
    await expect(contextMenu).toBeVisible()
    await contextMenu.locator('[data-card-menu-action="activate-land"]').click()

    const promptDialog = page.locator('[data-testid="prompt-dialog"]')
    // Group 1: target artifact a player controls (Sol Ring).
    await expect(promptDialog).toBeVisible()
    await expect(promptDialog.locator('[data-testid="prompt-title"]')).toContainText('Goblin Welder')
    await promptDialog.locator('[data-testid="prompt-option"]', { hasText: /Sol Ring/i }).click()

    // Group 2: target artifact card in that player's graveyard (Arcane Signet).
    await expect(promptDialog).toBeVisible()
    await promptDialog.locator('[data-testid="prompt-option"]', { hasText: /Arcane Signet/i }).click()
    await expect(promptDialog).toBeHidden()

    await expect(page.locator('[data-testid="stack-item"]').first()).toContainText('Goblin Welder')
    expect(nativeDialogs).toEqual([])
  })
})
