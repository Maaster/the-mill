// Dialog & choice modal executors for Playwright AI browser self-play (#358).

import type { Dialog, Page } from '@playwright/test'

export function attachNativeDialogHandler(page: Page, getHint: () => Record<string, any> | null): void {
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

export async function handleAutoTapDialogIfOpen(page: Page, timeoutMs = 600): Promise<boolean> {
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

export async function completeCastDialogIfOpen(page: Page, action: any, timeoutMs = 800): Promise<boolean> {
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

export async function executeKeywordChoiceViaUi(
  page: Page,
  action: any,
  seat: any,
  uiTimeoutMs: number,
): Promise<{ ok: boolean; error?: string }> {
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
