// Hybrid Playwright UI driver for AI-vs-AI browser self-play (#358).
// Uses the Phase 1 AI brain (`chooseAction` / `getCandidateActions`) on each seat's
// read-only `window.__MTG_TEST_STATE__()` snapshot, executes every move through real
// browser UI interactions, and captures traces + screenshots + replayable state
// snapshots on any console/page/socket error or UI deadlock.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { APIRequestContext, Browser, BrowserContext, Dialog, Page } from '@playwright/test'
import { interceptExternalAssets, resetTable, seedTable } from './table-fixture.ts'
import { chooseAction, createRng, getCandidateActions } from '../../server/ai/bot-core.mjs'

export interface AiDeckSpec {
  deckName: string
  commanderCards: Array<Record<string, unknown>>
  mainDeck: Array<Record<string, unknown>>
  sideboard?: Array<Record<string, unknown>>
}

interface SeatBridgeState {
  seatId: number | null
  seats: any[]
  turnState: any
  lastNotice: string
  lastNoticeState: string
}

interface PageErrorLog {
  pageErrors: string[]
  consoleErrors: string[]
  failedRequests: string[]
}

export interface UiSelfPlayResult {
  ok: boolean
  outcome: 'completed' | 'turn-limit-draw' | 'action-limit-draw' | 'error'
  seed: number
  players: number
  deckNames: string[]
  deck1Name: string
  deck2Name: string
  turnNumber: number
  totalActions: number
  durationMs: number
  winnerSeatId?: number | null
  errorKind?: string
  error?: string
  artifactDir?: string
}

const MANDATORY_UI_KINDS = new Set([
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

function attachErrorListeners(page: Page): PageErrorLog {
  const log: PageErrorLog = {
    pageErrors: [],
    consoleErrors: [],
    failedRequests: [],
  }
  page.on('pageerror', (err) => {
    log.pageErrors.push(`${err.message}\n${err.stack ?? ''}`)
  })
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text()
      // Ignore expected blocked external font errors from offline asset interception
      if (/fonts\.googleapis\.com|fonts\.gstatic\.com|ERR_FAILED/i.test(text)) return
      log.consoleErrors.push(text)
    }
  })
  page.on('requestfailed', (req) => {
    const url = req.url()
    if (/fonts\.googleapis\.com|fonts\.gstatic\.com/i.test(url)) return
    log.failedRequests.push(`${req.method()} ${url} (${req.failure()?.errorText ?? 'failed'})`)
  })
  return log
}

function attachNativeDialogHandler(page: Page, getHint: () => Record<string, any> | null): void {
  page.on('dialog', async (dialog: Dialog) => {
    const msg = dialog.message()
    const type = dialog.type()
    const hint = getHint()

    if (type === 'confirm') {
      if (/choose not to untap/i.test(msg)) {
        await dialog.dismiss()
        return
      }
      if (/pay \d+ life/i.test(msg)) {
        if (hint?.payLife === false) await dialog.dismiss()
        else await dialog.accept()
        return
      }
      if (/rad counter/i.test(msg)) {
        await dialog.dismiss()
        return
      }
      // MDFC land back face confirm, etc.
      await dialog.accept()
      return
    }

    if (type === 'prompt') {
      if (/color/i.test(msg)) {
        await dialog.accept(String(hint?.chosenManaColor ?? hint?.manaColor ?? 'blue'))
        return
      }
      if (/basic land type/i.test(msg)) {
        await dialog.accept(String(hint?.chosenBasicLandType ?? 'Island'))
        return
      }
      if (/creature type/i.test(msg)) {
        await dialog.accept(String(hint?.chosenCreatureType ?? 'Human'))
        return
      }
      if (/split|half|face|door|adventure/i.test(msg)) {
        const idx = (hint?.splitFaceIndex ?? hint?.adventureFaceIndex ?? 0) + 1
        await dialog.accept(String(idx))
        return
      }
      // Numbered target-group / target-count / divide prompt: default "1" or preset
      const preset = dialog.defaultValue()
      await dialog.accept(preset || '1')
      return
    }

    await dialog.accept()
  })
}

async function readBridgeState(page: Page): Promise<SeatBridgeState | null> {
  return page.evaluate(() => {
    const fn = (window as Window & { __MTG_TEST_STATE__?: () => SeatBridgeState }).__MTG_TEST_STATE__
    return typeof fn === 'function' ? fn() : null
  })
}

async function waitForBridgeReady(page: Page, seatId: number, timeoutMs = 8000): Promise<SeatBridgeState> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const state = await readBridgeState(page)
    if (state && state.seatId === seatId && Array.isArray(state.seats) && state.turnState) {
      return state
    }
    await page.waitForTimeout(50)
  }
  throw new Error(`TEST_MODE bridge (__MTG_TEST_STATE__) not ready for seat ${seatId} within ${timeoutMs}ms`)
}

function stateFingerprint(state: SeatBridgeState | null): string {
  if (!state?.turnState || !Array.isArray(state.seats)) return ''
  const ts = state.turnState
  const seatBits = state.seats
    .filter((s) => s.occupied)
    .map((s) => [
      s.id,
      s.lifeTotal,
      s.handCount,
      s.deckCount,
      s.battlefieldCards?.length ?? 0,
      s.graveyardCards?.length ?? 0,
      s.exileCards?.length ?? 0,
      Object.values(s.manaCounters ?? {}).join(','),
      s.openingHandLockedIn ? 1 : 0,
      s.pendingRulesChoice?.decision?.type ?? s.pendingRulesChoice?.kind ?? '',
      s.pendingDiscover ? 'D' : '',
      s.pendingCascade ? 'C' : '',
      s.pendingMadness ? 'M' : '',
      s.pendingLandcycling ? 'L' : '',
      s.pendingInspection ? 'I' : '',
    ].join(':'))
    .join('|')

  return [
    ts.turnNumber,
    ts.activeSeatId,
    ts.prioritySeatId,
    ts.step,
    ts.mulliganWindowOpen ? 1 : 0,
    ts.stack?.length ?? 0,
    ts.attackers?.length ?? 0,
    ts.attackersFinalized ? 1 : 0,
    ts.blockers?.length ?? 0,
    ts.blockersFinalized ? 1 : 0,
    ts.damageResolved ? 1 : 0,
    ts.blockerCorrectionRequired ? 1 : 0,
    ts.landPlaysThisTurn ?? 0,
    ts.pendingWardPayment ? 'W' : '',
    seatBits,
  ].join('#')
}

async function handleAutoTapDialogIfOpen(page: Page, timeoutMs = 600): Promise<boolean> {
  const dialog = page.locator('[data-testid="auto-tap-dialog"][open]')
  try {
    await dialog.waitFor({ state: 'visible', timeout: timeoutMs })
  } catch {
    return false
  }
  const autoPick = page.locator('[data-testid="auto-tap-autopick"]')
  if (await autoPick.isVisible()) {
    await autoPick.click()
  }
  const confirm = page.locator('[data-testid="auto-tap-confirm"]')
  await confirm.waitFor({ state: 'visible', timeout: 2000 })
  if (await confirm.isEnabled()) {
    await confirm.click()
    return true
  }
  const cancel = page.locator('#auto-tap-cancel')
  if (await cancel.isVisible()) await cancel.click()
  return false
}

async function tapManaViaUi(page: Page, selection: { cardId: string; manaOptionIndex?: number; manaColor?: string }): Promise<boolean> {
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

async function executeKeywordChoiceViaUi(page: Page, action: any, seat: any, uiTimeoutMs: number): Promise<{ ok: boolean; error?: string }> {
  const dialog = page.locator('#keyword-choice-dialog[open]')
  try {
    await dialog.waitFor({ state: 'visible', timeout: uiTimeoutMs })
  } catch {
    return { ok: false, error: `UI deadlock: #keyword-choice-dialog did not open for ${action.label}` }
  }

  const pending = seat?.pendingRulesChoice
  const decision = pending?.decision
  const optionsRoot = page.locator('#keyword-choice-options')

  if (!decision) {
    // Legacy rocketship or fallback: click first enabled button
    const btn = optionsRoot.locator('button:not([disabled])').first()
    if (!(await btn.isVisible())) return { ok: false, error: 'UI deadlock: no enabled button in #keyword-choice-options' }
    await btn.click()
    return { ok: true }
  }

  switch (decision.type) {
    case 'yesNo': {
      const targetLabel = action.payload?.value === 'yes' ? decision.yesLabel : decision.noLabel
      const btn = optionsRoot.locator('button.rules-cast-target', { hasText: targetLabel }).first()
      await btn.click({ timeout: uiTimeoutMs })
      return { ok: true }
    }

    case 'chooseObjects': {
      const chosenIds: string[] = Array.isArray(action.payload?.values) ? action.payload.values : []
      const options: Array<{ id: string; name: string }> = decision.options ?? []
      const isSingle = decision.min === 1 && decision.max === 1

      if (isSingle) {
        const idx = Math.max(0, options.findIndex((o) => o.id === chosenIds[0]))
        await optionsRoot.locator('button.rules-cast-target').nth(idx).click({ timeout: uiTimeoutMs })
        return { ok: true }
      }

      const buttons = optionsRoot.locator('button.rules-cast-target')
      for (const id of chosenIds) {
        const idx = options.findIndex((o) => o.id === id)
        if (idx >= 0) await buttons.nth(idx).click({ timeout: uiTimeoutMs })
      }
      const confirm = optionsRoot.locator('button.load-card-button')
      await confirm.click({ timeout: uiTimeoutMs })
      return { ok: true }
    }

    case 'chooseMode': {
      const chosenVals: string[] = Array.isArray(action.payload?.values) ? action.payload.values : []
      const options: Array<{ value: string; label: string }> = decision.options ?? []
      const isSingle = decision.min === 1 && decision.max === 1

      if (isSingle) {
        const idx = Math.max(0, options.findIndex((o) => String(o.value) === String(chosenVals[0])))
        await optionsRoot.locator('button.rules-cast-target').nth(idx).click({ timeout: uiTimeoutMs })
        return { ok: true }
      }

      const buttons = optionsRoot.locator('button.rules-cast-target')
      for (const val of chosenVals) {
        const idx = options.findIndex((o) => String(o.value) === String(val))
        if (idx >= 0) await buttons.nth(idx).click({ timeout: uiTimeoutMs })
      }
      await optionsRoot.locator('button.load-card-button').click({ timeout: uiTimeoutMs })
      return { ok: true }
    }

    case 'choosePlayer': {
      const val = String(action.payload?.value ?? '')
      const options: Array<{ seatId: number; name: string }> = decision.options ?? []
      const idx = options.findIndex((o) => String(o.seatId) === val)
      if (idx >= 0) {
        await optionsRoot.locator('button.rules-cast-target').nth(idx).click({ timeout: uiTimeoutMs })
      } else {
        await optionsRoot.locator('button.rules-cast-target').last().click({ timeout: uiTimeoutMs })
      }
      return { ok: true }
    }

    case 'chooseOption': {
      const val = String(action.payload?.value ?? '')
      const options: Array<{ value: string; label: string }> = decision.options ?? []
      const idx = Math.max(0, options.findIndex((o) => String(o.value) === val))
      await optionsRoot.locator('button.rules-cast-target').nth(idx).click({ timeout: uiTimeoutMs })
      return { ok: true }
    }

    case 'chooseNumber': {
      const input = optionsRoot.locator('input[type="number"]').first()
      await input.fill(String(action.payload?.value ?? decision.min ?? 0))
      await optionsRoot.locator('button.load-card-button').click({ timeout: uiTimeoutMs })
      return { ok: true }
    }

    case 'orderObjects': {
      const orderedIds: string[] = Array.isArray(action.payload?.values) ? action.payload.values : []
      const options: Array<{ id: string; name: string }> = decision.options ?? []
      const buttons = optionsRoot.locator('button.rules-cast-target')
      for (const id of orderedIds) {
        const idx = options.findIndex((o) => o.id === id)
        if (idx >= 0) await buttons.nth(idx).click({ timeout: uiTimeoutMs })
      }
      await optionsRoot.locator('button.load-card-button').click({ timeout: uiTimeoutMs })
      return { ok: true }
    }

    case 'distribute': {
      const dist: Record<string, number> = action.payload?.distribution ?? {}
      const options: Array<{ value: string; label: string }> = decision.options ?? []
      const inputs = optionsRoot.locator('input[type="number"]')
      for (let i = 0; i < options.length; i += 1) {
        const share = dist[options[i].value] ?? 0
        await inputs.nth(i).fill(String(share))
      }
      await optionsRoot.locator('button.load-card-button').click({ timeout: uiTimeoutMs })
      return { ok: true }
    }

    case 'look': {
      await optionsRoot.locator('button.load-card-button').click({ timeout: uiTimeoutMs })
      return { ok: true }
    }

    case 'chooseName': {
      const val = String(action.payload?.value ?? 'Human')
      const textInput = optionsRoot.locator('input[type="text"]').first()
      if (await textInput.isVisible()) {
        await textInput.fill(val)
        await optionsRoot.locator('button.load-card-button').click({ timeout: uiTimeoutMs })
      } else {
        await optionsRoot.locator('button.rules-cast-target').first().click({ timeout: uiTimeoutMs })
      }
      return { ok: true }
    }

    case 'castOffer': {
      // Decline via UI button or click offered cast button
      if (action.kind === 'resolve-keyword-choice') {
        const declineBtn = optionsRoot.locator('button.rules-cast-target').last()
        await declineBtn.click({ timeout: uiTimeoutMs })
        return { ok: true }
      }
      const options: Array<{ id: string; name: string }> = decision.options ?? []
      const idx = Math.max(0, options.findIndex((o) => o.id === action.cardId))
      await optionsRoot.locator('button.rules-cast-target').nth(idx).click({ timeout: uiTimeoutMs })
      await completeCastDialogIfOpen(page, action, 1000)
      await handleAutoTapDialogIfOpen(page, 600)
      return { ok: true }
    }

    case 'payCost': {
      if (action.payload?.value === 'decline') {
        await optionsRoot.locator('button.rules-cast-target').last().click({ timeout: uiTimeoutMs })
      } else {
        const payBtn = optionsRoot.locator('button.rules-cast-target:not([disabled])').first()
        await payBtn.click({ timeout: uiTimeoutMs })
      }
      return { ok: true }
    }

    default: {
      const btn = optionsRoot.locator('button:not([disabled])').first()
      await btn.click({ timeout: uiTimeoutMs })
      return { ok: true }
    }
  }
}

async function completeCastDialogIfOpen(page: Page, action: any, timeoutMs = 800): Promise<boolean> {
  const castDialog = page.locator('#rules-cast-dialog[open]')
  try {
    await castDialog.waitFor({ state: 'visible', timeout: timeoutMs })
  } catch {
    return false
  }

  // Fill X value if present
  if (action.payload?.xValue !== undefined) {
    const xInput = castDialog.locator('#rules-cast-x-value')
    if (await xInput.isVisible()) {
      await xInput.fill(String(action.payload.xValue))
    }
  }

  // Select modal checkboxes if present
  if (Array.isArray(action.payload?.modeIndexes) && action.payload.modeIndexes.length > 0) {
    const modeInputs = castDialog.locator('#rules-cast-mode-options input[type="checkbox"]')
    const count = await modeInputs.count()
    for (const idx of action.payload.modeIndexes) {
      if (idx < count) {
        const cb = modeInputs.nth(idx)
        if (!(await cb.isChecked())) await cb.check()
      }
    }
  }

  // Click first enabled target/cast button in #rules-cast-targets
  const targetBtn = castDialog.locator('#rules-cast-targets button.rules-cast-target:not([disabled])').first()
  if (await targetBtn.isVisible()) {
    await targetBtn.click()
    return true
  }

  // Otherwise cancel cleanly so dialog doesn't stay stuck open
  const closeBtn = castDialog.locator('#rules-cast-close')
  if (await closeBtn.isVisible()) await closeBtn.click()
  return false
}

async function executeActionViaUi(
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
        await dialog.locator('#combat-choice-select').selectOption(String(action.payload.attackerId)).catch(() => {})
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

export async function runUiSelfPlayGame({
  browser,
  request,
  decks,
  deck1,
  deck2,
  seed = 1,
  maxTurns = 12,
  maxTotalActions = 350,
  uiTimeoutMs = 5000,
  artifactsRoot = 'test-results/ai-ui-selfplay',
}: {
  browser: Browser
  request: APIRequestContext
  decks?: AiDeckSpec[]
  deck1?: AiDeckSpec
  deck2?: AiDeckSpec
  seed?: number
  maxTurns?: number
  maxTotalActions?: number
  uiTimeoutMs?: number
  artifactsRoot?: string
}): Promise<UiSelfPlayResult> {
  const seatDecks: AiDeckSpec[] = Array.isArray(decks) && decks.length >= 2
    ? decks.slice(0, 4)
    : ([deck1, deck2].filter(Boolean) as AiDeckSpec[])
  if (seatDecks.length < 2 || seatDecks.length > 4) {
    throw new Error(`runUiSelfPlayGame requires 2 to 4 decks (received ${seatDecks.length}).`)
  }
  const deckNames = seatDecks.map((d) => d.deckName)

  const rng = createRng(seed)
  const startedAt = Date.now()
  const actionHistory: Array<Record<string, unknown>> = []

  interface SeatSession {
    seatId: number
    deck: AiDeckSpec
    ctx: BrowserContext
    page: Page
    errors: PageErrorLog
    startedTracing: boolean
    hint: Record<string, any> | null
  }

  const sessions: SeatSession[] = []

  const stopAllTraces = async (dir?: string): Promise<void> => {
    for (const s of sessions) {
      if (!s.startedTracing) continue
      const pathOpt = dir ? { path: join(dir, `trace-seat${s.seatId}.zip`) } : undefined
      await s.ctx.tracing.stop(pathOpt).catch(() => {})
    }
  }

  const saveFailureBundle = async (
    errorKind: string,
    errorMsg: string,
    statesBySeat: Map<number, SeatBridgeState | null>,
  ): Promise<string> => {
    const dir = join(artifactsRoot, `ui-fail-${seatDecks.length}p-seed${seed}-${errorKind}-${Date.now()}`)
    mkdirSync(dir, { recursive: true })
    await stopAllTraces(dir)
    for (const s of sessions) {
      await s.page.screenshot({ path: join(dir, `seat${s.seatId}.png`), fullPage: true }).catch(() => {})
    }

    const firstValid = [...statesBySeat.values()].find((st) => st?.turnState) ?? null
    const seats = firstValid?.seats ?? []
    const turnState = firstValid?.turnState ?? {}
    const seatErrors = Object.fromEntries(sessions.map((s) => [`seat${s.seatId}`, s.errors]))
    const bundle = {
      seed,
      players: seatDecks.length,
      errorKind,
      error: errorMsg,
      decks: deckNames,
      turnNumber: turnState?.turnNumber ?? 0,
      step: turnState?.step ?? null,
      seatErrors,
      actionHistory: actionHistory.slice(-100),
      seedStatePayload: {
        reset: true,
        preserveClaims: true,
        seats: seats.filter((s: any) => s.occupied).map((s: any) => ({
          id: s.id,
          occupied: true,
          playerName: s.playerName,
          lifeTotal: s.lifeTotal,
          manaCounters: s.manaCounters,
          openingHandLockedIn: s.openingHandLockedIn,
          commanderCard: s.commanderCard ?? null,
          handCards: (s.handCards ?? []).map((c: any) => c.name),
          battlefieldCards: (s.battlefieldCards ?? []).map((c: any) => ({ name: c.name, rotation: c.rotation })),
          graveyardCards: (s.graveyardCards ?? []).map((c: any) => c.name),
          exileCards: (s.exileCards ?? []).map((c: any) => c.name),
        })),
        turnState,
      },
      createdAt: new Date().toISOString(),
    }
    writeFileSync(join(dir, 'bundle.json'), JSON.stringify(bundle, null, 2), 'utf8')
    return dir
  }

  try {
    await resetTable(request, false)

    for (let i = 0; i < seatDecks.length; i += 1) {
      const seatId = i + 1
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
      let startedTracing = false
      try {
        await ctx.tracing.start({ screenshots: true, snapshots: true })
        startedTracing = true
      } catch {
        // Playwright's test runner already owns tracing for this context; do not nest/stop its chunks.
      }
      const page = await ctx.newPage()
      await interceptExternalAssets(page)
      const errors = attachErrorListeners(page)
      const session: SeatSession = {
        seatId,
        deck: seatDecks[i],
        ctx,
        page,
        errors,
        startedTracing,
        hint: null,
      }
      attachNativeDialogHandler(page, () => session.hint)
      sessions.push(session)
    }

    await Promise.all(sessions.map((s) => s.page.goto('/table/default')))

    for (const s of sessions) {
      await s.page.locator(`[data-testid="take-seat-${s.seatId}"]`).click()
      await s.page.locator('[data-testid="seat-name-dialog"]').waitFor({ state: 'visible', timeout: 5000 })
      await s.page.locator('[data-testid="seat-name-submit"]').click()
      await s.page
        .locator(`[data-testid="player-panel-${s.seatId}"][data-view-role="self"]`)
        .waitFor({ state: 'visible', timeout: 8000 })
    }

    // Seed all N decks cleanly via /api/test/seed-state while preserving browser seat claims
    await seedTable(request, {
      reset: true,
      preserveClaims: true,
      seats: sessions.map((s) => ({
        id: s.seatId,
        occupied: true,
        playerName: `AI ${s.seatId} (${s.deck.deckName})`,
        lifeTotal: 40,
        commanderCard: s.deck.commanderCards[0]?.name ?? null,
        mainDeck: s.deck.mainDeck.map((c) => c.name),
        sideboardCards: (s.deck.sideboard ?? []).flatMap((c: any) => Array(c.quantity ?? 1).fill(c.name)),
      })),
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

    for (const s of sessions) {
      await waitForBridgeReady(s.page, s.seatId)
    }

    // Start the game via the real Start Game button!
    const primaryPage = sessions[0].page
    const startBtn = primaryPage.locator('[data-testid="btn-start-game"]')
    await startBtn.waitFor({ state: 'visible', timeout: uiTimeoutMs })
    await startBtn.click()

    // Wait for mulligan window to open
    await primaryPage.waitForFunction(
      () => (window as any).__MTG_TEST_STATE__?.()?.turnState?.mulliganWindowOpen === true,
      undefined,
      { timeout: uiTimeoutMs },
    )

    let totalActions = 0
    let lastTurnNumber = -1
    let lastFp = ''
    let sameFpCount = 0
    const failedActionKeys = new Set<string>()
    const activationCounts = new Map<string, number>()
    const mulligansTaken: Record<number, number> = Object.fromEntries(sessions.map((s) => [s.seatId, 0]))

    while (totalActions < maxTotalActions) {
      const statePairs = await Promise.all(
        sessions.map(async (s) => [s.seatId, await readBridgeState(s.page)] as const),
      )
      const statesBySeat = new Map<number, SeatBridgeState | null>(statePairs)

      // Check for any browser console / uncaught page errors across ALL N browser contexts
      const runtimeErrors: string[] = []
      for (const s of sessions) {
        for (const e of s.errors.pageErrors) runtimeErrors.push(`S${s.seatId} pageerror: ${e}`)
        for (const e of s.errors.consoleErrors) runtimeErrors.push(`S${s.seatId} console.error: ${e}`)
      }
      const primaryState = statesBySeat.get(1) ?? [...statesBySeat.values()].find(Boolean) ?? null
      if (runtimeErrors.length > 0) {
        const artifactDir = await saveFailureBundle('browser-runtime-error', runtimeErrors[0], statesBySeat)
        return {
          ok: false,
          outcome: 'error',
          seed,
          players: seatDecks.length,
          deckNames,
          deck1Name: deckNames[0],
          deck2Name: deckNames[1],
          turnNumber: primaryState?.turnState?.turnNumber ?? 0,
          totalActions,
          durationMs: Date.now() - startedAt,
          errorKind: 'browser-runtime-error',
          error: runtimeErrors[0],
          artifactDir,
        }
      }

      const ts = primaryState?.turnState
      if (!ts) {
        await primaryPage.waitForTimeout(50)
        continue
      }

      if (ts.gameOver) {
        await stopAllTraces()
        return {
          ok: true,
          outcome: 'completed',
          seed,
          players: seatDecks.length,
          deckNames,
          deck1Name: deckNames[0],
          deck2Name: deckNames[1],
          winnerSeatId: ts.winnerSeatId ?? null,
          turnNumber: ts.turnNumber ?? 0,
          totalActions,
          durationMs: Date.now() - startedAt,
        }
      }

      if ((ts.turnNumber ?? 0) > maxTurns) {
        await stopAllTraces()
        return {
          ok: true,
          outcome: 'turn-limit-draw',
          seed,
          players: seatDecks.length,
          deckNames,
          deck1Name: deckNames[0],
          deck2Name: deckNames[1],
          winnerSeatId: null,
          turnNumber: ts.turnNumber ?? 0,
          totalActions,
          durationMs: Date.now() - startedAt,
        }
      }

      if ((ts.turnNumber ?? 0) !== lastTurnNumber) {
        lastTurnNumber = ts.turnNumber ?? 0
        activationCounts.clear()
      }

      const fp = stateFingerprint(primaryState)
      if (fp !== lastFp) {
        lastFp = fp
        sameFpCount = 0
        failedActionKeys.clear()
      } else {
        sameFpCount += 1
        if (sameFpCount > 15) {
          const artifactDir = await saveFailureBundle(
            'ui-state-stall',
            `UI state did not advance after ${sameFpCount} actions (T${ts.turnNumber} ${ts.step})`,
            statesBySeat,
          )
          return {
            ok: false,
            outcome: 'error',
            seed,
            players: seatDecks.length,
            deckNames,
            deck1Name: deckNames[0],
            deck2Name: deckNames[1],
            turnNumber: ts.turnNumber ?? 0,
            totalActions,
            durationMs: Date.now() - startedAt,
            errorKind: 'ui-state-stall',
            error: `UI state did not advance after ${sameFpCount} actions`,
            artifactDir,
          }
        }
      }

      const orderedSessions = [...sessions].sort((a, b) => {
        const sa = statesBySeat.get(a.seatId)?.seats?.find((s: any) => s.id === a.seatId)
        const sb = statesBySeat.get(b.seatId)?.seats?.find((s: any) => s.id === b.seatId)
        const rank = (s: any) => (s?.pendingRulesChoice ? 0
          : (s?.pendingLandcycling || s?.pendingDiscover || s?.pendingCascade || s?.pendingMadness || s?.pendingInspection) ? 1
          : 2)
        return rank(sa) - rank(sb)
      })

      let chosen: { session: SeatSession; state: SeatBridgeState; action: any } | null = null
      for (const session of orderedSessions) {
        const st = statesBySeat.get(session.seatId)
        if (!st) continue
        const candidates = getCandidateActions(st.seats, st.turnState, session.seatId, {
          rng,
          failedActionKeys,
          activationCounts,
          mulligansTaken: mulligansTaken[session.seatId],
        })
        if (candidates.length === 0) continue
        const action = chooseAction(st.seats, st.turnState, session.seatId, { rng, candidates })
        if (action) {
          chosen = { session, state: st, action }
          break
        }
      }

      if (!chosen) {
        await primaryPage.waitForTimeout(80)
        continue
      }

      const { session, state, action } = chosen
      totalActions += 1
      if (action.kind === 'mulligan') mulligansTaken[session.seatId] += 1
      if (action.capKey) activationCounts.set(action.capKey, (activationCounts.get(action.capKey) ?? 0) + 1)

      session.hint = action.payload ?? null
      const beforeFp = fp
      const res = await executeActionViaUi(session.page, session.seatId, state, action, uiTimeoutMs)
      session.hint = null

      actionHistory.push({
        step: totalActions,
        turn: ts.turnNumber,
        phase: ts.step,
        seatId: session.seatId,
        kind: action.kind,
        label: action.label,
        ok: res.ok,
        ...(res.error ? { error: res.error } : {}),
      })

      if (!res.ok) {
        if (res.deadlock || MANDATORY_UI_KINDS.has(action.kind)) {
          const afterPairs = await Promise.all(
            sessions.map(async (s) => [s.seatId, await readBridgeState(s.page)] as const),
          )
          const artifactDir = await saveFailureBundle(
            'ui-deadlock',
            res.error ?? 'UI deadlock',
            new Map(afterPairs),
          )
          return {
            ok: false,
            outcome: 'error',
            seed,
            players: seatDecks.length,
            deckNames,
            deck1Name: deckNames[0],
            deck2Name: deckNames[1],
            turnNumber: ts.turnNumber ?? 0,
            totalActions,
            durationMs: Date.now() - startedAt,
            errorKind: 'ui-deadlock',
            error: res.error ?? 'UI deadlock',
            artifactDir,
          }
        }
        if (action.actionKey) failedActionKeys.add(action.actionKey)
      } else {
        const waitStart = Date.now()
        while (Date.now() - waitStart < 600) {
          const nextState = await readBridgeState(primaryPage)
          if (stateFingerprint(nextState) !== beforeFp) break
          await primaryPage.waitForTimeout(25)
        }
        const checkAfter = await readBridgeState(primaryPage)
        if (stateFingerprint(checkAfter) === beforeFp && action.actionKey && !MANDATORY_UI_KINDS.has(action.kind)) {
          failedActionKeys.add(action.actionKey)
        }
      }
    }

    await stopAllTraces()
    return {
      ok: true,
      outcome: 'action-limit-draw',
      seed,
      players: seatDecks.length,
      deckNames,
      deck1Name: deckNames[0],
      deck2Name: deckNames[1],
      winnerSeatId: null,
      turnNumber: (await readBridgeState(primaryPage))?.turnState?.turnNumber ?? 0,
      totalActions,
      durationMs: Date.now() - startedAt,
    }
  } finally {
    for (const s of sessions) {
      await s.ctx.close().catch(() => {})
    }
  }
}
