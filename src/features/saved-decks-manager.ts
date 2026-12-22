import type { SavedDeck, SavedDeckCard, SavedDeckSummary, SeatSnapshot, ServerResponse } from '../models.ts'
import { sanitizeCardImageUrl } from '../domain/card-lookup.ts'
import { socket } from '../services/socket.ts'
import type { PromptDialog } from '../ui/prompt-dialog.ts'

type CardPreview = {
  attach(element: HTMLElement, imageUrl: string, name: string): void
  clearWithin(container: HTMLElement): void
  setHost(host: HTMLElement | null): void
}

type SavedDecksManagerDeps = {
  ownedSeat: () => SeatSnapshot | undefined
  cardPreview: CardPreview
  promptDialog: PromptDialog
}

export function createSavedDecksManager({ ownedSeat, cardPreview, promptDialog }: SavedDecksManagerDeps) {
  const savedDecksButton = document.querySelector<HTMLButtonElement>('#open-saved-decks')!
  const savedDecksDialog = document.querySelector<HTMLDialogElement>('#saved-decks-dialog')!
  const savedDecksStatus = document.querySelector<HTMLOutputElement>('#saved-decks-status')!
  const savedDeckList = document.querySelector<HTMLDivElement>('#saved-deck-list')!
  const savedDeckPlayerTabs = document.querySelector<HTMLDivElement>('#saved-deck-player-tabs')!
  const savedDeckNewPlayerDialog = document.querySelector<HTMLDialogElement>('#saved-deck-new-player-dialog')!
  const savedDeckNewPlayerForm = document.querySelector<HTMLFormElement>('#saved-deck-new-player-form')!
  const savedDeckNewPlayerName = document.querySelector<HTMLInputElement>('#saved-deck-new-player-name')!
  const savedDeckNewPlayerStatus = document.querySelector<HTMLOutputElement>('#saved-deck-new-player-status')!
  const savedDeckDetailDialog = document.querySelector<HTMLDialogElement>('#saved-deck-detail-dialog')!
  const savedDeckDetailTitle = document.querySelector<HTMLHeadingElement>('#saved-deck-detail-title')!
  const savedDeckDetailDeleteButton = document.querySelector<HTMLButtonElement>('#saved-deck-detail-delete')!
  const savedDeckCardFilter = document.querySelector<HTMLInputElement>('#saved-deck-card-filter')!
  const savedDeckCardStatus = document.querySelector<HTMLOutputElement>('#saved-deck-card-status')!
  const savedDeckCardResults = document.querySelector<HTMLDivElement>('#saved-deck-card-results')!

  let activeSavedDeck: SavedDeck | null = null
  let savedDeckSummaries: SavedDeckSummary[] = []
  let activeSavedPlayerName: string | null = null
  let pendingNewPlayerDeckId: string | null = null

  async function fetchSavedDeck<T>(url: string, init?: RequestInit): Promise<T> {
    const response = await fetch(url, init ?? { headers: { Accept: 'application/json' } })
    if (!response.headers.get('content-type')?.includes('application/json')) {
      throw new Error('The saved-deck API is unavailable. Restart the table server and try again.')
    }
    const result = await response.json() as T & { error?: string }
    if (!response.ok) throw new Error(result.error ?? 'Unable to load saved decks.')
    return result
  }

  function getSavedPlayerNames(): string[] {
    return [...new Set(savedDeckSummaries.flatMap((deck) => deck.assignedPlayerNames))]
      .sort((first, second) => first.localeCompare(second))
  }

  function createSavedDeckCardRow(card: SavedDeckCard, showQuantity = false): HTMLElement {
    const row = document.createElement('article')
    row.className = 'library-search-card'
    const image = document.createElement('img')
    image.className = 'library-search-card-image'
    image.src = sanitizeCardImageUrl(card.imageUrl)
    image.alt = ''
    image.loading = 'lazy'
    const name = document.createElement('strong')
    name.className = 'library-search-card-name'
    name.textContent = showQuantity && card.quantity && card.quantity > 1
      ? `${card.name} ×${card.quantity}`
      : card.name
    row.append(image, name)
    cardPreview.attach(row, card.imageUrl, card.name)
    return row
  }

  function renderSavedDeckView(): void {
    cardPreview.clearWithin(savedDeckList)
    const playerNames = getSavedPlayerNames()
    if (activeSavedPlayerName !== null && !playerNames.includes(activeSavedPlayerName)) activeSavedPlayerName = null
    const tabs = [null, ...playerNames].map((playerName) => {
      const tab = document.createElement('button')
      tab.className = 'saved-deck-player-tab'
      tab.type = 'button'
      tab.setAttribute('role', 'tab')
      tab.setAttribute('aria-selected', String(playerName === activeSavedPlayerName))
      tab.textContent = playerName ?? 'All'
      tab.addEventListener('click', () => {
        activeSavedPlayerName = playerName
        renderSavedDeckView()
      })
      return tab
    })
    savedDeckPlayerTabs.replaceChildren(...tabs)

    const visibleDecks = activeSavedPlayerName === null
      ? savedDeckSummaries
      : savedDeckSummaries.filter((deck) => deck.assignedPlayerNames.includes(activeSavedPlayerName!))
    savedDecksStatus.dataset.state = 'idle'
    savedDecksStatus.textContent = activeSavedPlayerName === null
      ? `${savedDeckSummaries.length} saved ${savedDeckSummaries.length === 1 ? 'deck' : 'decks'}`
      : `${visibleDecks.length} deck${visibleDecks.length === 1 ? '' : 's'} assigned to ${activeSavedPlayerName}`
    const rows = visibleDecks.map((deck) => {
      const row = document.createElement('article')
      row.className = 'saved-deck-item'
      const imageFrame = document.createElement('div')
      imageFrame.className = 'saved-deck-art-frame'
      if (deck.commanderImageUrl) {
        const image = document.createElement('img')
        image.className = 'saved-deck-art'
        image.src = sanitizeCardImageUrl(deck.commanderImageUrl)
        image.alt = deck.commanderName ?? ''
        image.loading = 'lazy'
        imageFrame.title = `Hold Ctrl to preview ${deck.commanderName ?? 'commander'}`
        imageFrame.append(image)
        cardPreview.attach(imageFrame, deck.commanderImageUrl, deck.commanderName ?? 'Commander')
      } else {
        imageFrame.textContent = 'No commander'
      }

      const details = document.createElement('div')
      details.className = 'saved-deck-details'
      const name = document.createElement('h3')
      name.textContent = deck.name
      const commander = document.createElement('p')
      commander.textContent = deck.commanderName ? `Commander · ${deck.commanderName}` : 'No commander listed'
      const count = document.createElement('p')
      count.textContent = `${deck.cardCount} cards · ${deck.sideboardCount} sideboard`
      details.append(name, commander, count)
      if (activeSavedPlayerName === null) {
        const assignedNames = document.createElement('p')
        assignedNames.textContent = deck.assignedPlayerNames.length
          ? `Assigned to ${deck.assignedPlayerNames.join(', ')}`
          : 'Not assigned'
        details.append(assignedNames)
      }

      const actions = document.createElement('div')
      actions.className = 'saved-deck-actions'
      const importButton = document.createElement('button')
      importButton.className = 'load-card-button saved-deck-import-button'
      importButton.type = 'button'
      importButton.textContent = 'Import deck'
      importButton.disabled = !ownedSeat() || !socket.connected
      importButton.addEventListener('click', () => { void importSavedDeck(deck.id, importButton) })
      const detailButton = document.createElement('button')
      detailButton.className = 'dialog-close'
      detailButton.type = 'button'
      detailButton.textContent = 'Full decklist'
      detailButton.addEventListener('click', () => { void openSavedDeckDetails(deck.id) })
      actions.append(importButton, detailButton)
      if (activeSavedPlayerName === null) {
        const assignControl = document.createElement('div')
        assignControl.className = 'saved-deck-assign-control'
        const playerSelect = document.createElement('select')
        playerSelect.className = 'saved-deck-player-select'
        playerSelect.setAttribute('aria-label', `Assign ${deck.name} to a player`)
        const newPlayerOption = document.createElement('option')
        newPlayerOption.value = '__new_player__'
        newPlayerOption.dataset.newPlayer = 'true'
        newPlayerOption.textContent = 'New'
        playerSelect.append(newPlayerOption)
        for (const playerName of playerNames) {
          const option = document.createElement('option')
          option.value = playerName
          option.textContent = playerName
          playerSelect.append(option)
        }
        const assignButton = document.createElement('button')
        assignButton.className = 'dialog-close saved-deck-assign-button'
        assignButton.type = 'button'
        assignButton.textContent = 'Assign'
        assignButton.disabled = false
        playerSelect.addEventListener('change', () => {
          assignButton.disabled = !playerSelect.value
        })
        assignButton.addEventListener('click', () => {
          const selectedOption = playerSelect.selectedOptions[0]
          if (selectedOption.dataset.newPlayer === 'true') {
            pendingNewPlayerDeckId = deck.id
            savedDeckNewPlayerName.value = ''
            savedDeckNewPlayerStatus.textContent = ''
            if (!savedDeckNewPlayerDialog.open) savedDeckNewPlayerDialog.showModal()
            savedDeckNewPlayerName.focus()
            return
          }
          void setSavedDeckAssignment(deck.id, playerSelect.value, true)
        })
        assignControl.append(playerSelect, assignButton)
        actions.append(assignControl)
      } else {
        const removeButton = document.createElement('button')
        removeButton.className = 'dialog-close'
        removeButton.type = 'button'
        removeButton.textContent = 'Remove'
        removeButton.addEventListener('click', () => {
          void setSavedDeckAssignment(deck.id, activeSavedPlayerName!, false)
        })
        actions.append(removeButton)
      }
      const deleteButton = document.createElement('button')
      deleteButton.className = 'saved-deck-delete-button'
      deleteButton.type = 'button'
      deleteButton.dataset.testid = 'saved-deck-delete'
      deleteButton.dataset.deckId = deck.id
      deleteButton.setAttribute('aria-label', `Delete ${deck.name}`)
      deleteButton.textContent = 'Delete'
      deleteButton.addEventListener('click', () => {
        void deleteSavedDeck(deck, deleteButton)
      })
      actions.append(deleteButton)
      row.append(imageFrame, details, actions)
      return row
    })
    if (!rows.length) {
      const empty = document.createElement('p')
      empty.className = 'library-search-empty'
      empty.textContent = activeSavedPlayerName === null
        ? 'No decks saved yet.'
        : `No decks assigned to ${activeSavedPlayerName}.`
      rows.push(empty)
    }
    savedDeckList.replaceChildren(...rows)
  }

  async function renderSavedDecks(statusNotice?: { state: 'success'; text: string }): Promise<void> {
    savedDecksStatus.dataset.state = 'loading'
    savedDecksStatus.textContent = 'Loading saved decks...'
    try {
      const result = await fetchSavedDeck<{ decks: SavedDeckSummary[] }>('/api/saved-decks')
      savedDeckSummaries = result.decks.map((deck) => ({ ...deck, assignedPlayerNames: deck.assignedPlayerNames ?? [] }))
      renderSavedDeckView()
      if (statusNotice) {
        savedDecksStatus.dataset.state = statusNotice.state
        savedDecksStatus.textContent = `${statusNotice.text} ${savedDecksStatus.textContent}`
      }
    } catch (error) {
      savedDecksStatus.dataset.state = 'error'
      savedDecksStatus.textContent = error instanceof Error ? error.message : 'Unable to load saved decks.'
      savedDeckList.replaceChildren()
    }
  }

  async function deleteSavedDeck(
    deck: Pick<SavedDeckSummary, 'id' | 'name'>,
    button: HTMLButtonElement,
    fromDetail = false,
  ): Promise<void> {
    const confirmed = await promptDialog.confirm(
      'Delete saved deck',
      `Delete "${deck.name}" from saved decks? This removes it for everyone and cannot be undone.`,
      { confirmLabel: 'Delete deck', cancelLabel: 'Cancel', eyebrow: 'DELETE SAVED DECK', danger: true },
    )
    if (!confirmed) return

    button.disabled = true
    const statusTarget = fromDetail ? savedDeckCardStatus : savedDecksStatus
    statusTarget.dataset.state = 'loading'
    statusTarget.textContent = `Deleting ${deck.name}...`
    try {
      await fetchSavedDeck(`/api/saved-decks/${encodeURIComponent(deck.id)}`, {
        method: 'DELETE',
        headers: { Accept: 'application/json' },
      })
      if (activeSavedDeck?.id === deck.id) activeSavedDeck = null
      if (fromDetail) {
        cardPreview.clearWithin(savedDeckCardResults)
        savedDeckDetailDialog.close()
        if (!savedDecksDialog.open) savedDecksDialog.showModal()
        cardPreview.setHost(savedDecksDialog)
      }
      await renderSavedDecks({ state: 'success', text: `Deleted "${deck.name}".` })
    } catch (error) {
      statusTarget.dataset.state = 'error'
      statusTarget.textContent = error instanceof Error ? error.message : 'Unable to delete this saved deck.'
    } finally {
      button.disabled = false
    }
  }

  async function setSavedDeckAssignment(deckId: string, playerName: string, assigned: boolean): Promise<void> {
    const normalizedPlayerName = playerName.trim()
    if (!normalizedPlayerName || normalizedPlayerName.length > 80) return
    savedDecksStatus.dataset.state = 'loading'
    savedDecksStatus.textContent = `${assigned ? 'Assigning to' : 'Removing from'} ${normalizedPlayerName}...`
    try {
      await fetchSavedDeck(`/api/saved-decks/${encodeURIComponent(deckId)}/assignment`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ playerName: normalizedPlayerName, assigned }),
      })
      await renderSavedDecks()
    } catch (error) {
      savedDecksStatus.dataset.state = 'error'
      savedDecksStatus.textContent = error instanceof Error ? error.message : 'Unable to update this assignment.'
    }
  }

  async function importSavedDeck(deckId: string, button: HTMLButtonElement): Promise<void> {
    if (!ownedSeat() || !socket.connected) {
      savedDecksStatus.dataset.state = 'error'
      savedDecksStatus.textContent = 'Take a seat and connect before importing a deck.'
      return
    }
    button.disabled = true
    savedDecksStatus.dataset.state = 'loading'
    savedDecksStatus.textContent = 'Loading saved deck...'
    try {
      const deck = await fetchSavedDeck<SavedDeck>(`/api/saved-decks/${encodeURIComponent(deckId)}`)
      const result = await new Promise<ServerResponse>((resolve, reject) => {
        socket.timeout(5000).emit('import-deck', {
          mainDeck: deck.mainDeck,
          sideboard: deck.sideboard,
          commanderCards: deck.commanderCards,
          deckName: deck.name,
          savedDeckId: deck.id,
          attraction: deck.attraction,
          contraption: deck.contraption,
        }, (error: Error | null, response: ServerResponse) => {
          if (error) reject(new Error('The table server did not respond.'))
          else resolve(response)
        })
      })
      if (!result.ok) throw new Error(result.error ?? 'The server rejected this deck.')
      savedDecksStatus.dataset.state = 'success'
      savedDecksStatus.textContent = `${deck.name} imported to your seat.`
    } catch (error) {
      savedDecksStatus.dataset.state = 'error'
      savedDecksStatus.textContent = error instanceof Error ? error.message : 'Unable to import this saved deck.'
    } finally {
      button.disabled = !ownedSeat() || !socket.connected
    }
  }

  function renderSavedDeckCards(): void {
    if (!activeSavedDeck) return
    const query = savedDeckCardFilter.value.trim().toLocaleLowerCase()
    const matchesSearch = (card: SavedDeckCard): boolean =>
      !query || `${card.name} ${card.type_line}`.toLocaleLowerCase().includes(query)
    const mainCards = [...activeSavedDeck.commanderCards, ...activeSavedDeck.mainDeck].filter(matchesSearch)
    const sideboardCards = activeSavedDeck.sideboard.filter(matchesSearch)
    const totalCardCount = activeSavedDeck.commanderCards.length
      + activeSavedDeck.mainDeck.length
      + activeSavedDeck.sideboard.reduce((total, card) => total + (card.quantity ?? 1), 0)
    const filteredCardCount = mainCards.length
      + sideboardCards.reduce((total, card) => total + (card.quantity ?? 1), 0)
    savedDeckCardStatus.textContent = filteredCardCount === totalCardCount
      ? `${totalCardCount} ${totalCardCount === 1 ? 'card' : 'cards'}`
      : `${filteredCardCount} of ${totalCardCount} cards`

    cardPreview.clearWithin(savedDeckCardResults)
    const rows: HTMLElement[] = mainCards.map((card) => createSavedDeckCardRow(card))

    if (sideboardCards.length) {
      const sideboardHeading = document.createElement('h3')
      sideboardHeading.className = 'saved-deck-sideboard-heading'
      sideboardHeading.textContent = 'Sideboard'
      rows.push(sideboardHeading)
      for (const card of sideboardCards) {
        rows.push(createSavedDeckCardRow(card, true))
      }
    }

    if (!rows.length) {
      const emptyState = document.createElement('p')
      emptyState.className = 'library-search-empty'
      const hasCards = totalCardCount > 0
      emptyState.textContent = hasCards ? 'No cards match this filter.' : 'This saved deck is empty.'
      rows.push(emptyState)
    }
    savedDeckCardResults.replaceChildren(...rows)
  }

  async function openSavedDeckDetails(deckId: string): Promise<void> {
    try {
      activeSavedDeck = await fetchSavedDeck<SavedDeck>(`/api/saved-decks/${encodeURIComponent(deckId)}`)
      savedDeckDetailTitle.textContent = activeSavedDeck.name
      savedDeckCardFilter.value = ''
      renderSavedDeckCards()
      savedDecksDialog.close()
      cardPreview.setHost(savedDeckDetailDialog)
      if (!savedDeckDetailDialog.open) savedDeckDetailDialog.showModal()
    } catch (error) {
      savedDecksStatus.dataset.state = 'error'
      savedDecksStatus.textContent = error instanceof Error ? error.message : 'Unable to load this decklist.'
    }
  }

  savedDecksButton.addEventListener('click', () => {
    if (!savedDecksDialog.open) savedDecksDialog.showModal()
    cardPreview.setHost(savedDecksDialog)
    void renderSavedDecks()
  })
  savedDeckNewPlayerForm.addEventListener('submit', (event) => {
    event.preventDefault()
    const playerName = savedDeckNewPlayerName.value.trim()
    if (!playerName || playerName.length > 80) {
      savedDeckNewPlayerStatus.dataset.state = 'error'
      savedDeckNewPlayerStatus.textContent = 'Enter a player name of 1 to 80 characters.'
      savedDeckNewPlayerName.focus()
      return
    }
    if (!pendingNewPlayerDeckId) return
    const deckId = pendingNewPlayerDeckId
    pendingNewPlayerDeckId = null
    savedDeckNewPlayerDialog.close()
    void setSavedDeckAssignment(deckId, playerName, true)
  })
  document.querySelector<HTMLButtonElement>('#saved-deck-new-player-close')!.addEventListener('click', () => {
    pendingNewPlayerDeckId = null
    savedDeckNewPlayerDialog.close()
  })
  document.querySelector<HTMLButtonElement>('#saved-deck-new-player-cancel')!.addEventListener('click', () => {
    pendingNewPlayerDeckId = null
    savedDeckNewPlayerDialog.close()
  })
  savedDeckNewPlayerDialog.addEventListener('close', () => { pendingNewPlayerDeckId = null })
  document.querySelector<HTMLButtonElement>('#saved-decks-close')!.addEventListener('click', () => savedDecksDialog.close())
  savedDeckDetailDeleteButton.addEventListener('click', () => {
    if (!activeSavedDeck) return
    void deleteSavedDeck(activeSavedDeck, savedDeckDetailDeleteButton, true)
  })
  document.querySelector<HTMLButtonElement>('#saved-deck-detail-close')!.addEventListener('click', () => {
    cardPreview.clearWithin(savedDeckCardResults)
    savedDeckDetailDialog.close()
    if (!savedDecksDialog.open) savedDecksDialog.showModal()
    cardPreview.setHost(savedDecksDialog)
    void renderSavedDecks()
  })
  savedDeckDetailDialog.addEventListener('close', () => {
    cardPreview.clearWithin(savedDeckCardResults)
    if (!savedDecksDialog.open) cardPreview.setHost(null)
  })
  savedDecksDialog.addEventListener('close', () => {
    if (savedDeckDetailDialog.open) return
    cardPreview.clearWithin(savedDeckList)
    cardPreview.setHost(null)
  })
  savedDeckCardFilter.addEventListener('input', renderSavedDeckCards)

  return {
    updateAvailability(hasSeat: boolean): void {
      savedDeckList.querySelectorAll<HTMLButtonElement>('.saved-deck-import-button').forEach((button) => {
        button.disabled = !hasSeat || !socket.connected
      })
    },
  }
}
