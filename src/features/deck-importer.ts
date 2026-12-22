import type { DeckListEntry, ScryfallCard, SeatSnapshot, ServerResponse } from '../models.ts'
import type { PromptDialog } from '../ui/prompt-dialog.ts'
import {
  fetchScryfallCollection,
  getCardBackImageUrl,
  getCardImageUrl,
  getCardTags,
  getDeckEntryKey,
  getDeckMechanicRequirements,
  getDeckUrlImporter,
  parseDecklist,
} from '../services/deck-data.ts'
import { socket } from '../services/socket.ts'
import { createCatalogSyncController } from './catalog-sync.ts'
import { createSavedDecksManager } from './saved-decks-manager.ts'
import {
  createCardLookupPrintingController,
  type ChangePrintingTarget,
  type LocalCatalogCard,
} from './card-lookup-printing.ts'

export type { ChangePrintingTarget, LocalCatalogCard }

export type CardPreview = {
  attach(element: HTMLElement, imageUrl: string, name: string): void
  clearWithin(container: HTMLElement): void
  setHost(host: HTMLElement | null): void
}

export type NormalizedDeckCard = {
  name: string
  type_line: string
  keywords: ScryfallCard['keywords']
  keywordValues: ScryfallCard['keywordValues']
  keywordCosts: ScryfallCard['keywordCosts']
  scryfall_uri: string
  imageUrl: string
  cmc: ScryfallCard['cmc']
  mana_cost: ScryfallCard['mana_cost']
  loyalty: ScryfallCard['loyalty']
  defense: ScryfallCard['defense']
  backImageUrl: string | undefined
  tags: ReturnType<typeof getCardTags>
  tokens: NonNullable<ScryfallCard['tokens']>
  power: ScryfallCard['power']
  toughness: ScryfallCard['toughness']
  oracle_text: ScryfallCard['oracle_text']
  colors: ScryfallCard['colors']
  produced_mana: ScryfallCard['produced_mana']
  card_faces: ScryfallCard['card_faces']
  set: ScryfallCard['set']
  collector_number: ScryfallCard['collector_number']
}

export function normalizeDeckCard(card: ScryfallCard, entryName = card.name): NormalizedDeckCard {
  const imageUrl = getCardImageUrl(card)
  if (!imageUrl) throw new Error(`Scryfall did not provide an image for ${entryName}.`)
  return {
    name: card.name,
    type_line: card.type_line,
    keywords: card.keywords,
    keywordValues: card.keywordValues,
    keywordCosts: card.keywordCosts,
    scryfall_uri: card.scryfall_uri,
    imageUrl,
    cmc: card.cmc,
    mana_cost: card.mana_cost,
    loyalty: card.loyalty,
    defense: card.defense,
    backImageUrl: getCardBackImageUrl(card),
    tags: getCardTags(card),
    tokens: card.tokens ?? [],
    power: card.power,
    toughness: card.toughness,
    oracle_text: card.oracle_text,
    colors: card.colors,
    produced_mana: card.produced_mana,
    card_faces: card.card_faces,
    set: card.set,
    collector_number: card.collector_number,
  }
}

type DeckImporterDeps = {
  ownedSeat: () => SeatSnapshot | undefined
  onOpenDialog?: () => void
}

export function createDeckImporterController({ ownedSeat, onOpenDialog }: DeckImporterDeps) {
  const deckDialog = document.querySelector<HTMLDialogElement>('#deck-dialog')!
  const deckNameInput = document.querySelector<HTMLInputElement>('#deck-name')!
  const deckImportForm = document.querySelector<HTMLFormElement>('#deck-import-form')!
  const decklistInput = deckImportForm.querySelector<HTMLTextAreaElement>('#decklist-input')!
  const deckSubmitButton = deckImportForm.querySelector<HTMLButtonElement>('button[type="submit"]')!
  const deckUrlImportForm = document.querySelector<HTMLFormElement>('#deck-url-import-form')!
  const deckUrlImportButton = deckUrlImportForm.querySelector<HTMLButtonElement>('button[type="submit"]')!
  const deckUrlInput = deckUrlImportForm.querySelector<HTMLInputElement>('#deck-url')!
  const deckUrlImportButtons = [deckUrlImportButton]
  const deckImportStatus = document.querySelector<HTMLOutputElement>('#deck-import-status')!

  document.querySelector<HTMLButtonElement>('#open-deck-import')!.addEventListener('click', () => {
    deckImportStatus.dataset.state = 'idle'
    deckImportStatus.textContent = 'Edit the example or paste a decklist.'
    if (!deckDialog.open) deckDialog.showModal()
    onOpenDialog?.()
  })
  deckDialog.querySelector<HTMLButtonElement>('.dialog-close')!.addEventListener('click', () => deckDialog.close())

  async function importDecklist(decklistText = decklistInput.value, deckName = deckNameInput.value.trim()): Promise<void> {
    const seat = ownedSeat()
    if (!seat) {
      deckImportStatus.dataset.state = 'error'
      deckImportStatus.textContent = 'Take a seat before importing a deck.'
      return
    }
    const seatId = seat.id
    deckSubmitButton.disabled = true
    deckUrlImportButtons.forEach((button) => { button.disabled = true })
    deckImportStatus.dataset.state = 'loading'

    try {
      const normalizedDeckName = deckName.trim()
      if (!normalizedDeckName || normalizedDeckName.length > 100) throw new Error('Enter a deck name (up to 100 characters).')
      const parsed = parseDecklist(decklistText)
      const uniqueEntries = [...new Map(
        [...parsed.commanders, ...parsed.main, ...parsed.sideboard].map((entry) => [
          getDeckEntryKey(entry),
          {
            name: entry.name,
            ...(entry.set ? { set: entry.set } : {}),
            ...(entry.collectorNumber ? { collectorNumber: entry.collectorNumber } : {}),
          },
        ]),
      ).values()]
      deckImportStatus.textContent = `Looking up ${uniqueEntries.length} unique card ${uniqueEntries.length === 1 ? 'printing' : 'printings'}...`

      const cardsByEntry = await fetchScryfallCollection(uniqueEntries)
      if (ownedSeat()?.id !== seatId) throw new Error('Your seat changed before the import completed.')
      const mechanicRequirements = getDeckMechanicRequirements([...new Set(cardsByEntry.values())])
      const resolveEntry = (entry: DeckListEntry): NormalizedDeckCard => {
        const card = cardsByEntry.get(getDeckEntryKey(entry)) ?? cardsByEntry.get(entry.name.toLowerCase())
        if (!card) throw new Error(`Scryfall did not return ${entry.name}.`)
        return normalizeDeckCard(card, entry.name)
      }
      const sideboard = parsed.sideboard.map((entry) => ({
        ...resolveEntry(entry),
        quantity: entry.quantity,
      }))
      const commanderCards = parsed.commanders.flatMap((entry) => {
        const commanderCard = resolveEntry(entry)
        return Array.from({ length: entry.quantity }, () => ({ ...commanderCard }))
      })
      const mainDeck = parsed.main.flatMap((entry) => {
        const deckCard = resolveEntry(entry)
        return Array.from({ length: entry.quantity }, () => ({ ...deckCard }))
      })
      const response = await new Promise<ServerResponse>((resolve, reject) => {
        socket.timeout(5000).emit('import-deck', { mainDeck, sideboard, commanderCards, deckName: normalizedDeckName, ...mechanicRequirements }, (error: Error | null, result: ServerResponse) => {
          if (error) reject(new Error('The table server did not respond.'))
          else resolve(result)
        })
      })
      if (!response.ok) throw new Error(response.error ?? 'The server rejected this decklist.')

      deckImportStatus.dataset.state = 'success'
      const deckCount = commanderCards.length + parsed.main.reduce((total, entry) => total + entry.quantity, 0)
      deckImportStatus.textContent = `Saved ${normalizedDeckName} · ${deckCount} cards imported, including ${commanderCards.length} commander cards, and ${parsed.sideboard.reduce((total, entry) => total + entry.quantity, 0)} sideboard cards.`
    } catch (error) {
      deckImportStatus.dataset.state = 'error'
      deckImportStatus.textContent = error instanceof Error ? error.message : 'Unable to import this deck.'
    } finally {
      deckSubmitButton.disabled = !ownedSeat()
      deckUrlImportButtons.forEach((button) => { button.disabled = !ownedSeat() })
    }
  }

  deckImportForm.addEventListener('submit', (event) => {
    event.preventDefault()
    void importDecklist()
  })

  deckUrlImportForm.addEventListener('submit', async (event) => {
    event.preventDefault()
    if (!ownedSeat()) {
      deckImportStatus.dataset.state = 'error'
      deckImportStatus.textContent = 'Take a seat before importing a deck.'
      return
    }

    deckSubmitButton.disabled = true
    deckUrlImportButtons.forEach((button) => { button.disabled = true })
    deckImportStatus.dataset.state = 'loading'
    try {
      const importer = getDeckUrlImporter(deckUrlInput.value)
      deckImportStatus.textContent = `Loading deck from ${importer.providerName}...`
      const response = await new Promise<ServerResponse>((resolve, reject) => {
        socket.timeout(15000).emit(importer.eventName, { url: deckUrlInput.value.trim() }, (error: Error | null, result: ServerResponse) => {
          if (error) reject(new Error('The table server did not respond.'))
          else resolve(result)
        })
      })
      if (!response.ok || !response.decklist) throw new Error(response.error ?? `Unable to load this ${importer.providerName} deck.`)
      if (response.deckName) deckNameInput.value = response.deckName.trim().slice(0, 100)
      if (!deckNameInput.value.trim()) throw new Error('Enter a name for this deck before importing it.')

      decklistInput.value = response.decklist
      await importDecklist(response.decklist, deckNameInput.value.trim())
    } catch (error) {
      deckImportStatus.dataset.state = 'error'
      deckImportStatus.textContent = error instanceof Error ? error.message : 'Unable to load this deck.'
    } finally {
      deckSubmitButton.disabled = !ownedSeat()
      deckUrlImportButtons.forEach((button) => { button.disabled = !ownedSeat() })
    }
  })

  return {
    updateAvailability(hasSeat: boolean): void {
      deckSubmitButton.disabled = !hasSeat
      deckUrlImportButtons.forEach((button) => { button.disabled = !hasSeat })
    },
  }
}

export function initializeDeckImport(
  ownedSeat: () => SeatSnapshot | undefined,
  cardPreview: CardPreview,
  promptDialog: PromptDialog,
  showTableNotice?: (message: string, state?: 'error' | 'success') => void,
) {
  const catalogSync = createCatalogSyncController({ promptDialog })
  const deckImporter = createDeckImporterController({
    ownedSeat,
    onOpenDialog: () => {
      void catalogSync.refreshCatalogStatus()
      void catalogSync.refreshCardImagesStatus()
    },
  })
  const savedDecks = createSavedDecksManager({ ownedSeat, cardPreview, promptDialog })
  const cardLookup = createCardLookupPrintingController({ ownedSeat, cardPreview, showTableNotice })

  return {
    openChangePrinting: cardLookup.openChangePrinting,
    updateAvailability(hasSeat: boolean): void {
      cardLookup.updateAvailability(hasSeat)
      deckImporter.updateAvailability(hasSeat)
      savedDecks.updateAvailability(hasSeat)
      catalogSync.updateAvailability()
    },
    destroy(): void {
      cardLookup.destroy()
    },
  }
}
