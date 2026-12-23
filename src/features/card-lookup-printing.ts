import type { ScryfallCard, SeatSnapshot, ServerResponse } from '../models.ts'
import { sanitizeCardImageUrl } from '../domain/card-lookup.ts'
import { getCardTags } from '../services/deck-data.ts'
import { socket } from '../services/socket.ts'

type CardPreview = {
  attach(element: HTMLElement, imageUrl: string, name: string): void
  clearWithin(container: HTMLElement): void
  setHost(host: HTMLElement | null): void
}

export type LocalCatalogCard = ScryfallCard & {
  id: string
  imageUrl?: string
  backImageUrl?: string
}

export type ChangePrintingTarget = {
  cardId: string
  cardName: string
  currentScryfallUri?: string
  currentImageUrl?: string
  type_line?: string
  power?: string | number | null
  toughness?: string | number | null
  colors?: string[]
  keywords?: string[]
  oracle_text?: string
}

function normalizePrintingText(value: string | undefined): string {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLocaleLowerCase('en')
}

function normalizeTypeLine(value: string | undefined): string {
  return normalizePrintingText(value).replace(/\s*[—-]\s*/g, ' — ')
}

function sortedLower(values: readonly string[] | undefined): string {
  return [...(values ?? [])]
    .map((v) => String(v).trim().toLocaleLowerCase('en'))
    .filter(Boolean)
    .sort()
    .join(',')
}

export function filterMatchingPrintings(
  cards: readonly LocalCatalogCard[],
  target: ChangePrintingTarget,
): LocalCatalogCard[] {
  const targetName = normalizePrintingText(target.cardName)
  const targetType = target.type_line ? normalizeTypeLine(target.type_line) : null
  const targetPower = target.power !== undefined && target.power !== null && String(target.power) !== ''
    ? String(target.power).trim()
    : null
  const targetToughness = target.toughness !== undefined && target.toughness !== null && String(target.toughness) !== ''
    ? String(target.toughness).trim()
    : null
  const hasTargetColors = Array.isArray(target.colors)
  const targetColors = hasTargetColors ? sortedLower(target.colors) : ''
  const targetKeywords = Array.isArray(target.keywords) ? sortedLower(target.keywords) : null
  const targetOracle = target.oracle_text !== undefined ? normalizePrintingText(target.oracle_text) : null
  const isToken = Boolean(targetType && /\btoken\b/.test(targetType))

  return cards.filter((card) => {
    if (normalizePrintingText(card.name) !== targetName) return false
    if (targetType && normalizeTypeLine(card.type_line) !== targetType) return false
    if (targetPower !== null && String(card.power ?? '').trim() !== targetPower) return false
    if (targetToughness !== null && String(card.toughness ?? '').trim() !== targetToughness) return false
    if (hasTargetColors && Array.isArray(card.colors) && sortedLower(card.colors) !== targetColors) return false
    if (isToken && targetKeywords !== null && sortedLower(card.keywords) !== targetKeywords) return false
    if (isToken && targetOracle !== null && normalizePrintingText(card.oracle_text) !== targetOracle) return false
    return true
  })
}

type CardLookupPrintingDeps = {
  ownedSeat: () => SeatSnapshot | undefined
  cardPreview: CardPreview
  showTableNotice?: (message: string, state?: 'error' | 'success') => void
}

export function createCardLookupPrintingController({
  ownedSeat,
  cardPreview,
  showTableNotice,
}: CardLookupPrintingDeps) {
  const cardLookupButton = document.querySelector<HTMLButtonElement>('#open-card-lookup')!
  const cardLookupDialog = document.querySelector<HTMLDialogElement>('#card-lookup-dialog')!
  const cardLookupEyebrow = document.querySelector<HTMLElement>('#card-lookup-eyebrow')!
  const cardLookupTitle = document.querySelector<HTMLHeadingElement>('#card-lookup-title')!
  const cardLookupForm = document.querySelector<HTMLFormElement>('#card-lookup-form')!
  const cardLookupInput = document.querySelector<HTMLInputElement>('#card-lookup-input')!
  const cardLookupStatus = document.querySelector<HTMLOutputElement>('#card-lookup-status')!
  const cardLookupResults = document.querySelector<HTMLDivElement>('#card-lookup-results')!
  const cardLookupSelectionStatus = document.querySelector<HTMLOutputElement>('#card-lookup-selection-status')!
  const importSelectedCardButton = document.querySelector<HTMLButtonElement>('#import-selected-card')!

  let selectedLocalCard: LocalCatalogCard | null = null
  let printingTarget: ChangePrintingTarget | null = null
  let cardLookupTimer: number | null = null
  let cardLookupController: AbortController | null = null
  let importingLocalCard = false

  function updateSelectedCardImportAvailability(hasSeat = Boolean(ownedSeat())): void {
    importSelectedCardButton.disabled = !socket.connected || !hasSeat || !selectedLocalCard?.imageUrl || importingLocalCard
  }

  function syncCardLookupModeUi(): void {
    if (printingTarget) {
      cardLookupEyebrow.textContent = 'CHANGE PRINTING'
      cardLookupTitle.textContent = `Change printing — ${printingTarget.cardName}`
      importSelectedCardButton.textContent = 'Use selected printing'
      cardLookupSelectionStatus.dataset.state = 'idle'
      cardLookupSelectionStatus.textContent = `Select a printing for ${printingTarget.cardName}.`
    } else {
      cardLookupEyebrow.textContent = 'LOCAL CARD DATABASE'
      cardLookupTitle.textContent = 'Card lookup'
      importSelectedCardButton.textContent = 'Import selected card'
      cardLookupSelectionStatus.dataset.state = 'idle'
      cardLookupSelectionStatus.textContent = 'Select a card to import it.'
    }
  }

  function openChangePrinting(target: ChangePrintingTarget): void {
    if (cardLookupTimer !== null) window.clearTimeout(cardLookupTimer)
    cardLookupTimer = null
    cardLookupController?.abort()
    cardLookupController = null
    printingTarget = target
    selectedLocalCard = null
    syncCardLookupModeUi()
    updateSelectedCardImportAvailability()
    cardLookupInput.value = target.cardName
    cardPreview.clearWithin(cardLookupResults)
    cardLookupResults.replaceChildren()
    if (!cardLookupDialog.open) cardLookupDialog.showModal()
    cardPreview.setHost(cardLookupDialog)
    cardLookupInput.focus()
    void searchLocalCardCatalog(target.cardName)
  }

  cardLookupButton.addEventListener('click', () => {
    printingTarget = null
    syncCardLookupModeUi()
    updateSelectedCardImportAvailability()
    if (!cardLookupDialog.open) cardLookupDialog.showModal()
    cardPreview.setHost(cardLookupDialog)
    cardLookupInput.focus()
    if (cardLookupInput.value.trim().length >= 2) scheduleLocalCardSearch()
  })
  cardLookupDialog.querySelector<HTMLButtonElement>('.dialog-close')!.addEventListener('click', () => cardLookupDialog.close())
  cardLookupDialog.addEventListener('close', () => {
    if (cardLookupTimer !== null) window.clearTimeout(cardLookupTimer)
    cardLookupTimer = null
    cardLookupController?.abort()
    cardLookupController = null
    cardPreview.clearWithin(cardLookupResults)
    cardPreview.setHost(null)
    if (printingTarget !== null) {
      printingTarget = null
      selectedLocalCard = null
      cardLookupInput.value = ''
      cardLookupResults.replaceChildren()
      cardLookupStatus.dataset.state = 'idle'
      cardLookupStatus.textContent = 'Type at least 2 characters to search.'
      syncCardLookupModeUi()
      updateSelectedCardImportAvailability()
    }
  })

  function renderLocalCardResults(cards: LocalCatalogCard[]): void {
    cardPreview.clearWithin(cardLookupResults)
    const rows: HTMLElement[] = cards.map((card) => {
      const resultButton = document.createElement('button')
      resultButton.className = 'library-search-card card-lookup-result'
      resultButton.type = 'button'
      resultButton.setAttribute('aria-pressed', 'false')
      const image = card.imageUrl ? document.createElement('img') : document.createElement('div')
      image.className = card.imageUrl
        ? 'library-search-card-image'
        : 'library-search-card-image card-lookup-image-missing'
      if (image instanceof HTMLImageElement) {
        image.alt = ''
        image.loading = 'lazy'
        image.src = sanitizeCardImageUrl(card.imageUrl)
      } else {
        image.textContent = 'No image'
        image.setAttribute('aria-label', 'Card image unavailable')
      }
      const name = document.createElement('strong')
      name.className = 'library-search-card-name'
      name.textContent = card.name
      resultButton.append(image, name)
      if (card.set) {
        const printing = document.createElement('small')
        printing.className = 'card-lookup-printing'
        const setLabel = card.collector_number
          ? `${card.set.toUpperCase()} #${card.collector_number}`
          : card.set.toUpperCase()
        const isCurrent = Boolean(printingTarget && (
          (printingTarget.currentScryfallUri && card.scryfall_uri === printingTarget.currentScryfallUri)
          || (!printingTarget.currentScryfallUri && printingTarget.currentImageUrl && card.imageUrl === printingTarget.currentImageUrl)
        ))
        printing.textContent = isCurrent ? `${setLabel} · current` : setLabel
        printing.title = isCurrent ? `Current printing (${setLabel})` : `Set ${setLabel}`
        if (isCurrent) resultButton.dataset.currentPrinting = 'true'
        resultButton.append(printing)
      }
      resultButton.addEventListener('click', () => {
        cardLookupResults.querySelectorAll<HTMLButtonElement>('.card-lookup-result').forEach((button) => {
          button.setAttribute('aria-pressed', String(button === resultButton))
        })
        selectedLocalCard = card
        const printingSuffix = card.set
          ? ` (${card.set.toUpperCase()}${card.collector_number ? ` #${card.collector_number}` : ''})`
          : ''
        cardLookupSelectionStatus.dataset.state = card.imageUrl ? 'idle' : 'error'
        cardLookupSelectionStatus.textContent = card.imageUrl
          ? printingTarget
            ? `${card.name}${printingSuffix} selected.`
            : `${card.name} selected.`
          : printingTarget
            ? `${card.name} has no card image and cannot be used.`
            : `${card.name} has no card image and cannot be imported.`
        updateSelectedCardImportAvailability()
      })
      if (card.imageUrl) cardPreview.attach(resultButton, card.imageUrl, card.name)
      return resultButton
    })
    if (rows.length === 0) {
      const emptyState = document.createElement('p')
      emptyState.className = 'library-search-empty'
      emptyState.textContent = printingTarget ? 'No matching printings.' : 'No matching cards.'
      rows.push(emptyState)
    }
    cardLookupResults.replaceChildren(...rows)
  }

  async function searchLocalCardCatalog(query: string): Promise<void> {
    cardLookupController?.abort()
    const controller = new AbortController()
    cardLookupController = controller
    cardLookupStatus.dataset.state = 'loading'
    cardLookupStatus.textContent = 'Searching local card database...'
    const useExact = Boolean(printingTarget
      && query.trim().toLocaleLowerCase('en') === printingTarget.cardName.trim().toLocaleLowerCase('en'))

    try {
      const response = await fetch(`/api/cards/search?query=${encodeURIComponent(query)}${useExact ? '&exact=1' : ''}`, {
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      })
      if (!response.headers.get('content-type')?.includes('application/json')) {
        throw new Error('The local card search API is unavailable. Restart the table server and try again.')
      }
      const result = await response.json() as { ready: boolean; cards: LocalCatalogCard[]; error?: string }
      if (!response.ok) throw new Error(result.error ?? 'Unable to search the local card database.')
      if (controller.signal.aborted || cardLookupInput.value.trim() !== query) return
      if (!result.ready) {
        cardLookupStatus.dataset.state = 'error'
        cardLookupStatus.textContent = 'The local card database is empty. Import the card catalog from Import Deck first.'
        renderLocalCardResults([])
        return
      }
      const filteredCards = printingTarget && useExact
        ? filterMatchingPrintings(result.cards, printingTarget)
        : result.cards
      cardLookupStatus.dataset.state = 'idle'
      const singular = printingTarget ? 'printing' : 'card'
      const plural = printingTarget ? 'printings' : 'cards'
      cardLookupStatus.textContent = filteredCards.length
        ? `${filteredCards.length.toLocaleString()} ${filteredCards.length === 1 ? singular : plural}`
        : printingTarget ? 'No matching printings.' : 'No matching cards.'
      renderLocalCardResults(filteredCards)
    } catch (error) {
      if (controller.signal.aborted) return
      cardLookupStatus.dataset.state = 'error'
      cardLookupStatus.textContent = error instanceof Error ? error.message : 'Unable to search the local card database.'
      renderLocalCardResults([])
    } finally {
      if (cardLookupController === controller) cardLookupController = null
    }
  }

  function scheduleLocalCardSearch(): void {
    if (cardLookupTimer !== null) window.clearTimeout(cardLookupTimer)
    cardLookupController?.abort()
    cardLookupController = null
    selectedLocalCard = null
    cardLookupSelectionStatus.dataset.state = 'idle'
    cardLookupSelectionStatus.textContent = printingTarget
      ? `Select a printing for ${printingTarget.cardName}.`
      : 'Select a card to import it.'
    updateSelectedCardImportAvailability()
    cardPreview.clearWithin(cardLookupResults)
    cardLookupResults.replaceChildren()

    const query = cardLookupInput.value.trim()
    const isExactTargetQuery = Boolean(printingTarget
      && query.toLocaleLowerCase('en') === printingTarget.cardName.trim().toLocaleLowerCase('en'))
    if (query.length < 2 && !isExactTargetQuery) {
      cardLookupStatus.dataset.state = 'idle'
      cardLookupStatus.textContent = 'Type at least 2 characters to search.'
      return
    }
    cardLookupStatus.dataset.state = 'loading'
    cardLookupStatus.textContent = 'Searching local card database...'
    cardLookupTimer = window.setTimeout(() => {
      cardLookupTimer = null
      void searchLocalCardCatalog(query)
    }, 180)
  }

  cardLookupInput.addEventListener('input', scheduleLocalCardSearch)
  cardLookupForm.addEventListener('submit', (event) => {
    event.preventDefault()
    if (cardLookupTimer !== null) window.clearTimeout(cardLookupTimer)
    cardLookupTimer = null
    const query = cardLookupInput.value.trim()
    const isExactTargetQuery = Boolean(printingTarget
      && query.toLocaleLowerCase('en') === printingTarget.cardName.trim().toLocaleLowerCase('en'))
    if (query.length >= 2 || isExactTargetQuery) void searchLocalCardCatalog(query)
  })

  async function importSelectedLocalCard(): Promise<void> {
    const card = selectedLocalCard
    const seat = ownedSeat()
    const target = printingTarget
    if (!card) return
    if (!seat) {
      cardLookupSelectionStatus.dataset.state = 'error'
      cardLookupSelectionStatus.textContent = target
        ? 'Take a seat before changing a card printing.'
        : 'Take a seat before importing a card.'
      return
    }
    if (!card.imageUrl) {
      cardLookupSelectionStatus.dataset.state = 'error'
      cardLookupSelectionStatus.textContent = target
        ? 'This card has no image and cannot be used.'
        : 'This card has no image and cannot be imported.'
      return
    }
    const seatId = seat.id
    importingLocalCard = true
    updateSelectedCardImportAvailability()
    cardLookupSelectionStatus.dataset.state = 'loading'
    cardLookupSelectionStatus.textContent = target
      ? `Updating printing for ${target.cardName}...`
      : `Importing ${card.name}...`

    try {
      if (ownedSeat()?.id !== seatId) {
        throw new Error(target
          ? 'Your seat changed before the printing updated.'
          : 'Your seat changed before the card imported.')
      }
      if (target) {
        const result = await new Promise<ServerResponse>((resolve, reject) => {
          socket.timeout(5000).emit('change-card-printing', {
            cardId: target.cardId,
            printingCardId: card.id,
            imageUrl: card.imageUrl,
            backImageUrl: card.backImageUrl ?? undefined,
            scryfall_uri: card.scryfall_uri,
          }, (error: Error | null, response: ServerResponse) => {
            if (error) reject(new Error('The table server did not respond.'))
            else resolve(response)
          })
        })
        if (!result.ok) throw new Error(result.error ?? 'The server rejected this printing.')
        cardLookupDialog.close()
        showTableNotice?.(`Updated printing for ${target.cardName}.`, 'success')
        return
      }
      const result = await new Promise<ServerResponse>((resolve, reject) => {
        socket.timeout(5000).emit('play-card', {
          name: card.name,
          type_line: card.type_line,
          keywords: card.keywords,
          keywordValues: card.keywordValues,
          keywordCosts: card.keywordCosts,
          scryfall_uri: card.scryfall_uri,
          imageUrl: card.imageUrl,
          cmc: card.cmc ?? undefined,
          mana_cost: card.mana_cost ?? undefined,
          loyalty: card.loyalty ?? undefined,
          defense: card.defense ?? undefined,
          backImageUrl: card.backImageUrl ?? undefined,
          tags: getCardTags(card),
          tokens: card.tokens ?? [],
          power: card.power ?? undefined,
          toughness: card.toughness ?? undefined,
          oracle_text: card.oracle_text ?? undefined,
          colors: card.colors ?? undefined,
          produced_mana: card.produced_mana ?? undefined,
          card_faces: card.card_faces ?? undefined,
          set: card.set ?? undefined,
          collector_number: card.collector_number ?? undefined,
        }, (error: Error | null, response: ServerResponse) => {
          if (error) reject(new Error('The table server did not respond.'))
          else resolve(response)
        })
      })
      if (!result.ok) throw new Error(result.error ?? 'The server rejected this card.')

      cardLookupSelectionStatus.dataset.state = 'success'
      cardLookupSelectionStatus.textContent = `${card.name} added to your battlefield.`
    } catch (error) {
      cardLookupSelectionStatus.dataset.state = 'error'
      cardLookupSelectionStatus.textContent = error instanceof Error
        ? error.message
        : target ? 'Unable to change this card printing.' : 'Unable to import this card.'
    } finally {
      importingLocalCard = false
      updateSelectedCardImportAvailability()
    }
  }

  importSelectedCardButton.addEventListener('click', () => { void importSelectedLocalCard() })

  function destroy(): void {
    if (cardLookupTimer !== null) {
      window.clearTimeout(cardLookupTimer)
      cardLookupTimer = null
    }
    cardLookupController?.abort()
    cardLookupController = null
    if (cardLookupDialog.open && typeof cardLookupDialog.close === 'function') {
      cardLookupDialog.close()
    }
  }

  return {
    openChangePrinting,
    updateAvailability: updateSelectedCardImportAvailability,
    destroy,
  }
}

export { createCardLookupPrintingController as setupCardLookupAndPrinting }
