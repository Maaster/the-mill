// UI action executors for Playwright AI browser self-play (#358).

import type { Page } from '@playwright/test'
import {
  completeCastDialogIfOpen,
  executeKeywordChoiceViaUi,
  handleAutoTapDialogIfOpen,
} from './ai-ui-dialogs.ts'
import type { SeatBridgeState } from './ai-ui-driver.ts'

export const MANDATORY_UI_KINDS = new Set([
  'mulligan',
  'keep-hand',
  'resolve-keyword-choice',
  'resolve-ward-payment',
  'resolve-discover',
  'resolve-cascade',
  'resolve-madness',
  'resolve-landcycling',
  'resolve-inspection',
  'advance-combat-step',
  'resolve-combat-damage',
  'unassign-blocker',
  'order-combat-blockers',
  'pass-priority',
])

export async function tapManaViaUi(
  page: Page,
  selection: { cardId: string; manaOptionIndex?: number; manaColor?: string },
): Promise<boolean> {
  const cardEl = page.locator(`[data-battlefield-card-id="${selection.cardId}"]`).first()
  if (!(await cardEl.isVisible())) return false

  await cardEl.click({ button: 'right' })
  const tapBtn = page.locator('#card-context-menu [data-card-menu-action="tap-land"]')
  try {
    await tapBtn.waitFor({ state: 'visible', timeout: 1500 })
  } catch {
    return false
  }
  await tapBtn.click()

  const manaDialog = page.locator('#land-mana-choice-dialog[open]')
  try {
    await manaDialog.waitFor({ state: 'visible', timeout: 400 })
    const select = page.locator('#land-mana-choice-select')
    if (selection.manaOptionIndex !== undefined && (await select.isVisible())) {
      await select.selectOption(String(selection.manaOptionIndex)).catch(() => {})
    }
    await page.locator('#land-mana-choice-submit').click()
  } catch {
    // Simple single-option land taps immediately without opening dialog
  }
  return true
}

export async function executeActionViaUi(
  page: Page,
  seatId: number,
  state: SeatBridgeState,
  action: any,
  uiTimeoutMs: number,
): Promise<{ ok: boolean; deadlock?: boolean; error?: string }> {
  const seat = state.seats.find((s) => s.id === seatId)

  switch (action.kind) {
    case 'keep-hand': {
      const btn = page.locator('[data-testid="btn-keep-hand"]')
      try {
        await btn.waitFor({ state: 'visible', timeout: uiTimeoutMs })
      } catch {
        return { ok: false, deadlock: true, error: 'UI deadlock: Keep / Lock In button not visible during mulligan window' }
      }
      if (!(await btn.isEnabled())) {
        return { ok: false, deadlock: true, error: 'UI deadlock: Keep / Lock In button disabled for unlocked seat' }
      }
      await btn.click()
      return { ok: true }
    }

    case 'mulligan': {
      const btn = page.locator('[data-testid="btn-mulligan"]')
      try {
        await btn.waitFor({ state: 'visible', timeout: uiTimeoutMs })
      } catch {
        return { ok: false, deadlock: true, error: 'UI deadlock: Mulligan button not visible' }
      }
      await btn.click()
      return { ok: true }
    }

    case 'advance-combat-step':
    case 'resolve-combat-damage':
    case 'pass-priority': {
      const btn = page.locator('[data-testid="advance-step"]')
      try {
        await btn.waitFor({ state: 'visible', timeout: uiTimeoutMs })
        await page.waitForFunction(
          () => {
            const el = document.querySelector<HTMLButtonElement>('[data-testid="advance-step"]')
            return Boolean(el && !el.disabled)
          },
          undefined,
          { timeout: uiTimeoutMs },
        )
      } catch {
        const text = await btn.textContent().catch(() => '<missing>')
        return {
          ok: false,
          deadlock: true,
          error: `UI deadlock: [data-testid="advance-step"] stayed disabled/hidden for ${action.kind} (text="${text?.trim()}")`,
        }
      }
      await btn.click()
      return { ok: true }
    }

    case 'resolve-keyword-choice':
    case 'cast-offer': {
      const res = await executeKeywordChoiceViaUi(page, action, seat, uiTimeoutMs)
      return res.ok ? { ok: true } : { ok: false, deadlock: true, error: res.error }
    }

    case 'resolve-ward-payment': {
      const dialog = page.locator('dialog.rules-cast-dialog[open]', { hasText: 'Ward payment' })
      try {
        await dialog.waitFor({ state: 'visible', timeout: uiTimeoutMs })
      } catch {
        return { ok: false, deadlock: true, error: 'UI deadlock: Ward payment dialog did not open' }
      }
      const btn = action.payload === true
        ? dialog.getByRole('button', { name: 'Pay Ward cost' })
        : dialog.getByRole('button', { name: /Decline/i })
      if (!(await btn.isEnabled())) {
        await dialog.getByRole('button', { name: /Decline/i }).click()
      } else {
        await btn.click()
      }
      return { ok: true }
    }

    case 'resolve-landcycling': {
      const dialog = page.locator('#landcycling-dialog[open]')
      try {
        await dialog.waitFor({ state: 'visible', timeout: uiTimeoutMs })
      } catch {
        return { ok: false, deadlock: true, error: 'UI deadlock: #landcycling-dialog did not open' }
      }
      const choices = dialog.locator('#landcycling-card-choices button.landcycling-card-choice')
      if (action.payload?.cardId && (await choices.count()) > 0) {
        await choices.first().click()
      } else {
        const decline = dialog.locator('#landcycling-decline-search')
        if (await decline.isVisible()) await decline.click()
        else await dialog.locator('#landcycling-fail-to-find').click()
      }
      return { ok: true }
    }

    case 'resolve-discover':
    case 'cast-discover':
    case 'resolve-cascade':
    case 'cast-cascade':
    case 'resolve-madness': {
      const dialog = page.locator('#discover-dialog[open]')
      try {
        await dialog.waitFor({ state: 'visible', timeout: uiTimeoutMs })
      } catch {
        return { ok: false, deadlock: true, error: `UI deadlock: #discover-dialog did not open for ${action.kind}` }
      }
      const isCast = action.kind === 'cast-discover' || action.kind === 'cast-cascade'
      const choiceBtn = dialog.locator(`#discover-choices [data-discover-choice="${isCast ? 'cast' : 'hand'}"]`)
      await choiceBtn.click({ timeout: uiTimeoutMs })
      if (isCast) {
        await completeCastDialogIfOpen(page, action, 800)
        await handleAutoTapDialogIfOpen(page, 600)
      }
      return { ok: true }
    }

    case 'resolve-inspection': {
      const container = page.locator('#inspection-choice')
      try {
        await container.waitFor({ state: 'visible', timeout: uiTimeoutMs })
      } catch {
        return { ok: false, deadlock: true, error: 'UI deadlock: #inspection-choice did not open' }
      }
      const placements: string[] = action.payload?.placements ?? []
      const items = container.locator('#inspection-cards .inspection-card-item')
      const count = await items.count()
      for (let i = 0; i < count; i += 1) {
        const item = items.nth(i)
        const placement = placements[i] ?? 'top'
        const pattern = placement === 'bottom'
          ? /bottom/i
          : placement === 'graveyard'
            ? /graveyard/i
            : placement === 'hand'
              ? /hand/i
              : /top|draw/i
        const matchingBtn = item.locator('.inspection-card-actions button', { hasText: pattern }).first()
        if (await matchingBtn.isVisible()) await matchingBtn.click()
        else await item.locator('.inspection-card-actions button').first().click()
      }
      return { ok: true }
    }

    case 'play-land': {
      if (action.sourceZone && action.sourceZone !== 'hand') {
        // Non-hand land plays: skip for v0 UI driver (handled in later zone-dialog expansion)
        return { ok: false, error: `UI driver skips non-hand land zone ${action.sourceZone}` }
      }
      const cardImg = page.locator(`[data-testid="player-hand-cards"] img[data-hand-card-id="${action.cardId}"]`).first()
      if (!(await cardImg.isVisible())) {
        return { ok: false, error: `Hand land card ${action.cardName} not visible in hand tray` }
      }
      await cardImg.click()

      // Handle #land-entry-choice-dialog if it opens
      const entryDialog = page.locator('#land-entry-choice-dialog[open]')
      try {
        await entryDialog.waitFor({ state: 'visible', timeout: 400 })
        const decline = entryDialog.locator('#land-entry-choice-decline')
        const submit = entryDialog.locator('#land-entry-choice-submit')
        if (await submit.isVisible() && (await submit.isEnabled())) await submit.click()
        else if (await decline.isVisible()) await decline.click()
      } catch {
        // Normal land entered directly
      }
      return { ok: true }
    }

    case 'cast-spell': {
      const zone = action.sourceZone ?? 'hand'
      let clicked = false

      // If manaPlan uses fallback sources (pain land / manaChoice) that UI auto-tap skips, pre-tap them via UI
      const needsPreTap = Array.isArray(action.manaPlan) && action.manaPlan.some((sel: any) => sel.manaColor)
      if (needsPreTap) {
        for (const sel of action.manaPlan) {
          await tapManaViaUi(page, sel)
        }
      }

      if (zone === 'hand') {
        const cardImg = page.locator(`[data-testid="player-hand-cards"] img[data-hand-card-id="${action.cardId}"]`).first()
        if (await cardImg.isVisible()) {
          await cardImg.click()
          clicked = true
        }
      } else if (zone === 'commander') {
        const cmdBtn = page.locator(`[data-command-slot="commander-${seatId}"] button.command-zone-card`).first()
        if (await cmdBtn.isVisible()) {
          await cmdBtn.click()
          clicked = true
        }
      } else {
        return { ok: false, error: `UI driver skips cast from zone ${zone}` }
      }

      if (!clicked) return { ok: false, error: `Castable card ${action.cardName} (${zone}) not clickable` }

      await completeCastDialogIfOpen(page, action, 700)
      await handleAutoTapDialogIfOpen(page, 800)
      return { ok: true }
    }

    case 'declare-attacker': {
      const cardEl = page.locator(`[data-battlefield-card-id="${action.cardId}"]`).first()
      if (!(await cardEl.isVisible())) return { ok: false, error: `Attacker ${action.cardName} not visible` }
      await cardEl.click({ button: 'right' })
      const menuItem = page.locator('#card-context-menu [data-card-menu-action="declare-attacker"]')
      try {
        await menuItem.waitFor({ state: 'visible', timeout: 1500 })
      } catch {
        return { ok: false, error: `Declare attacker menu item not visible for ${action.cardName}` }
      }
      await menuItem.click()
      const dialog = page.locator('#combat-choice-dialog[open]')
      await dialog.waitFor({ state: 'visible', timeout: 2000 })
      const select = dialog.locator('#combat-choice-select')
      if (action.payload?.defenderSeatId) {
        await select.selectOption(`player:${action.payload.defenderSeatId}`).catch(() => {})
      }
      await dialog.locator('#combat-choice-submit').click()
      return { ok: true }
    }

    case 'declare-blocker': {
      const cardEl = page.locator(`[data-battlefield-card-id="${action.cardId}"]`).first()
      if (!(await cardEl.isVisible())) return { ok: false, error: `Blocker ${action.cardName} not visible` }
      await cardEl.click({ button: 'right' })
      const menuItem = page.locator('#card-context-menu [data-card-menu-action="assign-blocker"]')
      try {
        await menuItem.waitFor({ state: 'visible', timeout: 1500 })
      } catch {
        return { ok: false, error: `Assign blocker menu item not visible for ${action.cardName}` }
      }
      await menuItem.click()
      const dialog = page.locator('#combat-choice-dialog[open]')
      await dialog.waitFor({ state: 'visible', timeout: 2000 })
      if (action.payload?.attackerId) {
        const galleryCard = dialog.locator(`.combat-attacker-card[data-attacker-card-id="${action.payload.attackerId}"]`)
        if (await galleryCard.isVisible().catch(() => false)) {
          await galleryCard.click()
        } else {
          await dialog.locator('#combat-choice-select').selectOption(String(action.payload.attackerId)).catch(() => {})
        }
      }
      await dialog.locator('#combat-choice-submit').click()
      return { ok: true }
    }

    case 'unassign-blocker': {
      const cardEl = page.locator(`[data-battlefield-card-id="${action.payload?.cardId}"]`).first()
      if (!(await cardEl.isVisible())) return { ok: false, deadlock: true, error: 'Blocker to unassign not visible' }
      await cardEl.click({ button: 'right' })
      const menuItem = page.locator('#card-context-menu [data-card-menu-action="unassign-blocker"]')
      await menuItem.waitFor({ state: 'visible', timeout: uiTimeoutMs })
      await menuItem.click()
      return { ok: true }
    }

    case 'order-combat-blockers': {
      const btn = page.locator('#order-combat-blockers')
      if (!(await btn.isVisible())) return { ok: false, error: '#order-combat-blockers button not visible' }
      await btn.click()
      const dialog = page.locator('#combat-order-dialog[open]')
      await dialog.waitFor({ state: 'visible', timeout: 2000 })
      await dialog.locator('#combat-order-save').click()
      return { ok: true }
    }

    case 'activate-land-ability': {
      // Pre-tap planned mana, then right-click -> activate-land -> rules-activate-dialog
      for (const sel of action.manaPlan ?? []) {
        await tapManaViaUi(page, sel)
      }
      const cardEl = page.locator(`[data-battlefield-card-id="${action.cardId}"]`).first()
      if (!(await cardEl.isVisible())) return { ok: false, error: `Ability source ${action.cardName} not visible` }
      await cardEl.click({ button: 'right' })
      const menuItem = page.locator('#card-context-menu [data-card-menu-action="activate-land"]')
      try {
        await menuItem.waitFor({ state: 'visible', timeout: 1000 })
      } catch {
        return { ok: false, error: `Activate ability menu item not visible for ${action.cardName}` }
      }
      await menuItem.click()
      const actDialog = page.locator('dialog.rules-activate-dialog[open]')
      try {
        await actDialog.waitFor({ state: 'visible', timeout: 600 })
        const continueBtn = actDialog.locator('.rules-activate-continue, button.rules-cast-target:not([disabled])').first()
        if (await continueBtn.isVisible()) await continueBtn.click()
      } catch {
        // Activated directly without dialog
      }
      return { ok: true }
    }

    default:
      return { ok: false, error: `Unsupported UI action kind ${action.kind}` }
  }
}
