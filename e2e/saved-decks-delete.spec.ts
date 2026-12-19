import { expect, test } from '@playwright/test'
import { claimSeatInUi, interceptExternalAssets, resetTable } from './helpers/table-fixture.ts'

test.describe('Delete saved decks (#370)', () => {
  test('anyone can delete duplicate saved decks with a confirmation dialog from list and detail views', async ({ browser, request }) => {
    await resetTable(request)

    const importerCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const viewerCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const importerPage = await importerCtx.newPage()
    const viewerPage = await viewerCtx.newPage()

    try {
      await interceptExternalAssets(importerPage)
      await interceptExternalAssets(viewerPage)

      await importerPage.goto('/table/default')
      await claimSeatInUi(importerPage, 1, 'DeckImporter')

      // Import the same deck twice so duplicate saved deck entries exist
      await importerPage.locator('[data-testid="table-tab"]').click()
      await expect(importerPage.locator('[data-testid="tools-drawer"]')).toBeVisible()
      const importOnce = async () => {
        await importerPage.locator('#open-deck-import').click()
        await importerPage.locator('#deck-name').fill('Duplicate Delete Test')
        await importerPage.locator('#decklist-input').fill('4 Island')
        await importerPage.locator('#deck-import-form button[type="submit"]').click()
        await expect(importerPage.locator('#deck-import-status')).toContainText('Saved Duplicate Delete Test')
        await importerPage.locator('#deck-dialog .dialog-close').click()
      }
      await importOnce()
      await importOnce()

      // Open a second browser tab WITHOUT claiming a seat ("Let anyone be able to do it")
      await viewerPage.goto('/table/default')
      await viewerPage.locator('[data-testid="table-tab"]').click()
      await expect(viewerPage.locator('[data-testid="tools-drawer"]')).toBeVisible()
      await viewerPage.locator('#open-saved-decks').click()

      const duplicateRows = viewerPage.locator('.saved-deck-item', { hasText: 'Duplicate Delete Test' })
      await expect(duplicateRows).toHaveCount(2)

      // 1. Clicking Delete opens confirmation modal; Cancel keeps both decks
      await duplicateRows.first().locator('[data-testid="saved-deck-delete"]').click()
      const confirmDialog = viewerPage.locator('[data-testid="prompt-dialog"]')
      await expect(confirmDialog).toBeVisible()
      await expect(confirmDialog.locator('[data-testid="prompt-question"]')).toContainText('Duplicate Delete Test')
      await confirmDialog.locator('[data-testid="prompt-decline"]').click()
      await expect(confirmDialog).toBeHidden()
      await expect(duplicateRows).toHaveCount(2)

      // 2. Confirming Delete removes only the chosen duplicate
      await duplicateRows.first().locator('[data-testid="saved-deck-delete"]').click()
      await expect(confirmDialog).toBeVisible()
      await confirmDialog.locator('[data-testid="prompt-confirm"]').click()
      await expect(confirmDialog).toBeHidden()
      await expect(viewerPage.locator('#saved-decks-status')).toContainText('Deleted "Duplicate Delete Test".')
      await expect(duplicateRows).toHaveCount(1)

      // 3. Delete the remaining copy from the Full decklist detail dialog
      await duplicateRows.first().getByRole('button', { name: 'Full decklist' }).click()
      await expect(viewerPage.locator('#saved-deck-detail-dialog')).toBeVisible()
      await viewerPage.locator('[data-testid="saved-deck-detail-delete"]').click()
      await expect(confirmDialog).toBeVisible()
      await confirmDialog.locator('[data-testid="prompt-confirm"]').click()
      await expect(confirmDialog).toBeHidden()
      await expect(viewerPage.locator('#saved-deck-detail-dialog')).toBeHidden()
      await expect(viewerPage.locator('#saved-decks-dialog')).toBeVisible()
      await expect(duplicateRows).toHaveCount(0)
    } finally {
      await importerCtx.close()
      await viewerCtx.close()
    }
  })
})
