import type { CardImageSyncStatus, ServerResponse } from '../models.ts'
import { socket } from '../services/socket.ts'
import type { PromptDialog } from '../ui/prompt-dialog.ts'

export type { CardImageSyncStatus }

type CatalogSyncDeps = {
  promptDialog: PromptDialog
}

export function createCatalogSyncController({ promptDialog }: CatalogSyncDeps) {
  const catalogImportButton = document.querySelector<HTMLButtonElement>('#import-card-catalog')!
  const catalogRefreshButton = document.querySelector<HTMLButtonElement>('#refresh-card-catalog')!
  const catalogStatus = document.querySelector<HTMLOutputElement>('#card-catalog-status')!
  const cardImagesSetsInput = document.querySelector<HTMLInputElement>('#card-images-sets')!
  const syncCardImagesButton = document.querySelector<HTMLButtonElement>('#sync-card-images')!
  const cancelCardImagesButton = document.querySelector<HTMLButtonElement>('#cancel-card-images-sync')!
  const cardImagesStatus = document.querySelector<HTMLOutputElement>('#card-images-status')!

  let catalogReady = false
  let catalogImporting = false
  let cardImagesEnabled = true
  let cardImagesSyncing = false

  function updateCatalogAvailability(): void {
    catalogImportButton.disabled = !socket.connected || catalogReady || catalogImporting
    catalogRefreshButton.hidden = !catalogReady
    catalogRefreshButton.disabled = !socket.connected || !catalogReady || catalogImporting
    cardImagesSetsInput.disabled = !cardImagesEnabled || !catalogReady || cardImagesSyncing
    syncCardImagesButton.disabled = !socket.connected || !cardImagesEnabled || !catalogReady || catalogImporting || cardImagesSyncing
    cancelCardImagesButton.hidden = !cardImagesSyncing
    cancelCardImagesButton.disabled = !socket.connected || !cardImagesSyncing
  }

  function renderCardImageStatus(status: CardImageSyncStatus): void {
    cardImagesEnabled = status.enabled !== false
    cardImagesSyncing = status.syncing === true
    if (!cardImagesEnabled) {
      cardImagesStatus.dataset.state = 'idle'
      cardImagesStatus.textContent = 'Local card image storage is disabled on this server.'
      updateCatalogAvailability()
      return
    }
    if (status.syncing) {
      const scope = status.reason === 'catalog-refresh'
        ? ' new/updated cards'
        : status.setCodes.length > 0 ? ` (${status.setCodes.map((code) => code.toUpperCase()).join(', ')})` : ''
      const failPart = status.failed > 0 ? `, ${status.failed.toLocaleString()} failed` : ''
      cardImagesStatus.dataset.state = 'loading'
      cardImagesStatus.textContent = `Downloading${scope}: ${status.processed.toLocaleString()} / ${status.total.toLocaleString()} (${status.downloaded.toLocaleString()} saved, ${status.skipped.toLocaleString()} already local${failPart})...`
      updateCatalogAvailability()
      return
    }
    const total = typeof status.totalCatalogImages === 'number' && status.totalCatalogImages > 0
      ? status.totalCatalogImages
      : null
    if (!catalogReady) {
      cardImagesStatus.dataset.state = 'idle'
      cardImagesStatus.textContent = status.cachedCount > 0
        ? `${status.cachedCount.toLocaleString()} local .webp images cached · import catalog to sync more.`
        : 'Import the local card catalog first to download .webp images.'
    } else if (total !== null && status.cachedCount >= total) {
      cardImagesStatus.dataset.state = 'success'
      cardImagesStatus.textContent = `All ${status.cachedCount.toLocaleString()} catalog .webp images cached locally.`
    } else if (total !== null) {
      const missing = Math.max(0, total - status.cachedCount)
      cardImagesStatus.dataset.state = status.cachedCount > 0 ? 'success' : 'idle'
      cardImagesStatus.textContent = `${status.cachedCount.toLocaleString()} / ${total.toLocaleString()} .webp images cached locally (${missing.toLocaleString()} still hotlinked from Scryfall).`
    } else {
      cardImagesStatus.dataset.state = 'idle'
      cardImagesStatus.textContent = `${status.cachedCount.toLocaleString()} local .webp images cached.`
    }
    updateCatalogAvailability()
  }

  async function refreshCardImagesStatus(): Promise<void> {
    try {
      const response = await fetch('/api/card-images/status', { headers: { Accept: 'application/json' } })
      if (!response.ok) throw new Error('The server did not return card image status.')
      const status = await response.json() as CardImageSyncStatus
      if (typeof status.catalogReady === 'boolean') catalogReady = status.catalogReady
      renderCardImageStatus(status)
    } catch {
      cardImagesStatus.dataset.state = 'error'
      cardImagesStatus.textContent = 'Unable to check local card image status.'
      updateCatalogAvailability()
    }
  }

  async function refreshCatalogStatus(): Promise<void> {
    try {
      const response = await fetch('/api/card-catalog/status', { headers: { Accept: 'application/json' } })
      if (!response.ok) throw new Error('The server did not return card catalog status.')
      const status = await response.json() as { ready: boolean; cardCount: number; importing: boolean }
      catalogReady = status.ready
      catalogImporting = status.importing
      catalogStatus.dataset.state = status.importing ? 'loading' : status.ready ? 'success' : 'idle'
      catalogStatus.textContent = status.importing
        ? 'Catalog import or refresh in progress...'
        : status.ready ? `Ready · ${status.cardCount.toLocaleString()} cards` : 'Card catalog not imported.'
    } catch {
      catalogStatus.dataset.state = 'error'
      catalogStatus.textContent = 'Unable to check card catalog status.'
    }
    updateCatalogAvailability()
  }

  socket.on('card-catalog-progress', ({ cardCount }: { cardCount: number }) => {
    catalogImporting = true
    catalogStatus.dataset.state = 'loading'
    catalogStatus.textContent = `Imported ${cardCount.toLocaleString()} English paper cards...`
    updateCatalogAvailability()
  })
  socket.on('card-catalog-complete', ({
    cardCount,
    addedCardCount = 0,
    updatedImageCardCount = 0,
    autoSyncingImages,
  }: { cardCount: number; addedCardCount?: number; updatedImageCardCount?: number; autoSyncingImages?: boolean }) => {
    catalogReady = true
    catalogImporting = false
    catalogStatus.dataset.state = 'success'
    const changeParts: string[] = []
    if (addedCardCount > 0) changeParts.push(`${addedCardCount.toLocaleString()} new`)
    if (updatedImageCardCount > 0) changeParts.push(`${updatedImageCardCount.toLocaleString()} updated art`)
    catalogStatus.textContent = changeParts.length > 0
      ? `Ready · ${cardCount.toLocaleString()} cards (${changeParts.join(', ')})`
      : `Ready · ${cardCount.toLocaleString()} cards`
    if (autoSyncingImages) {
      cardImagesSyncing = true
      cardImagesStatus.dataset.state = 'loading'
      cardImagesStatus.textContent = `Downloading .webp images for ${(addedCardCount + updatedImageCardCount).toLocaleString()} new/updated cards...`
    } else {
      void refreshCardImagesStatus()
    }
    updateCatalogAvailability()
  })
  socket.on('card-catalog-failed', ({ error }: { error: string }) => {
    catalogImporting = false
    catalogStatus.dataset.state = 'error'
    catalogStatus.textContent = error
    updateCatalogAvailability()
  })
  socket.on('card-images-progress', (status: CardImageSyncStatus) => {
    renderCardImageStatus(status)
  })
  socket.on('card-images-complete', (status: CardImageSyncStatus) => {
    cardImagesSyncing = false
    const scope = status.reason === 'catalog-refresh'
      ? ' for new/updated cards'
      : status.setCodes.length > 0 ? ` for ${status.setCodes.map((code) => code.toUpperCase()).join(', ')}` : ''
    const verb = status.cancelled ? 'Stopped' : 'Sync complete'
    const failPart = status.failed > 0 ? `, ${status.failed.toLocaleString()} failed` : ''
    cardImagesStatus.dataset.state = status.failed > 0 ? 'error' : 'success'
    cardImagesStatus.textContent = `${verb}${scope}: ${status.downloaded.toLocaleString()} saved, ${status.skipped.toLocaleString()} already local${failPart} (${status.cachedCount.toLocaleString()} total cached).`
    updateCatalogAvailability()
  })
  socket.on('card-images-failed', ({ error }: { error: string }) => {
    cardImagesSyncing = false
    cardImagesStatus.dataset.state = 'error'
    cardImagesStatus.textContent = error
    updateCatalogAvailability()
  })

  async function startCatalogImport(replaceExisting: boolean): Promise<void> {
    if (!socket.connected || catalogImporting || (replaceExisting ? !catalogReady : catalogReady)) return
    const message = replaceExisting
      ? 'Download a fresh copy of all English paper cards from Scryfall and replace the local catalog? The current catalog will remain available unless the refresh completes successfully. This can take several minutes and use disk space.'
      : 'Download all English paper cards from Scryfall and save them in the local database? This can take several minutes and use disk space.'
    const confirmed = await promptDialog.confirm(
      replaceExisting ? 'Refresh local card catalog' : 'Import local card catalog',
      message,
      {
        confirmLabel: replaceExisting ? 'Refresh catalog' : 'Import catalog',
        cancelLabel: 'Cancel',
        eyebrow: 'LOCAL CARD CATALOG',
      },
    )
    if (!confirmed) return

    catalogImporting = true
    catalogStatus.dataset.state = 'loading'
    catalogStatus.textContent = replaceExisting ? 'Starting card catalog refresh...' : 'Starting card catalog import...'
    updateCatalogAvailability()
    socket.timeout(5000).emit('import-card-catalog', { replaceExisting }, (error: Error | null, response: ServerResponse) => {
      if (error || !response.ok) {
        catalogImporting = false
        catalogStatus.dataset.state = 'error'
        catalogStatus.textContent = error
          ? 'The table server did not respond.'
          : response.error ?? `Unable to start the card catalog ${replaceExisting ? 'refresh' : 'import'}.`
        updateCatalogAvailability()
      }
    })
  }

  catalogImportButton.addEventListener('click', () => { void startCatalogImport(false) })
  catalogRefreshButton.addEventListener('click', () => { void startCatalogImport(true) })

  async function startCardImageSync(): Promise<void> {
    if (!socket.connected || !cardImagesEnabled || !catalogReady || catalogImporting || cardImagesSyncing) return
    const setCodes = cardImagesSetsInput.value
      .split(/[\s,]+/)
      .map((code) => code.trim().toLowerCase())
      .filter(Boolean)
    const invalidCode = setCodes.find((code) => !/^[a-z0-9]{2,12}$/.test(code))
    if (invalidCode) {
      cardImagesStatus.dataset.state = 'error'
      cardImagesStatus.textContent = `Invalid set code "${invalidCode}". Use letters/numbers separated by commas.`
      return
    }

    const message = setCodes.length > 0
      ? `Download missing or updated .webp card images from Scryfall for set(s): ${setCodes.map((code) => code.toUpperCase()).join(', ')}? Already cached images are skipped.`
      : 'Download all missing or updated English paper .webp card images from Scryfall to local disk? A full first-time sync is ~4–6 GB, skips already cached images, and can be stopped and resumed anytime.'
    const confirmed = await promptDialog.confirm(
      'Download local card images',
      message,
      { confirmLabel: 'Download images', cancelLabel: 'Cancel', eyebrow: 'LOCAL CARD IMAGES' },
    )
    if (!confirmed) return

    cardImagesSyncing = true
    cardImagesStatus.dataset.state = 'loading'
    cardImagesStatus.textContent = 'Starting .webp card image download...'
    updateCatalogAvailability()
    socket.timeout(5000).emit('sync-card-images', { setCodes }, (error: Error | null, response: ServerResponse) => {
      if (error || !response.ok) {
        cardImagesSyncing = false
        cardImagesStatus.dataset.state = 'error'
        cardImagesStatus.textContent = error
          ? 'The table server did not respond.'
          : response.error ?? 'Unable to start card image download.'
        updateCatalogAvailability()
      }
    })
  }

  syncCardImagesButton.addEventListener('click', () => { void startCardImageSync() })
  cancelCardImagesButton.addEventListener('click', () => {
    if (!socket.connected || !cardImagesSyncing) return
    cancelCardImagesButton.disabled = true
    socket.timeout(5000).emit('cancel-card-images-sync', (error: Error | null, response: ServerResponse) => {
      if (error || !response.ok) {
        cancelCardImagesButton.disabled = false
      }
    })
  })

  return {
    refreshCatalogStatus,
    refreshCardImagesStatus,
    updateAvailability: updateCatalogAvailability,
  }
}
