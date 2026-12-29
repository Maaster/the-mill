// Library search (#library-search-dialog), supplemental cards browser (#supplemental-dialog),
// and Dungeon room tracker modal dialog (#dungeon-room-dialog).

import type {
  BattlefieldCard,
  CardContextMenuOptions,
  ContextSearchZone,
  SeatSnapshot,
  ServerResponse,
} from '../models.ts'
import { sanitizeCardImageUrl } from '../domain/card-lookup.ts'
import type { TableSocket } from '../services/socket.ts'
import type { createCardPreview } from '../ui/card-preview.ts'
import { attachCardViewPreview } from '../ui/card-view.ts'
import { attachDialogHideControl } from '../ui/decision-dialog-chrome.ts'
import { filterLibraryCards } from '../services/deck-data.ts'
import { getDungeonRooms, isDungeonCard, type DungeonRoom } from '../../shared/dungeon-rooms.ts'

export type DungeonDialogDeps = {
  socket: TableSocket
  cardPreview: ReturnType<typeof createCardPreview>
  getSeats: () => SeatSnapshot[]
  isTableReadOnly?: () => boolean
  getSeatDisplayName: (seat: Pick<SeatSnapshot, 'id' | 'playerName'>) => string
  showTableNotice: (message: string, state?: 'error' | 'success') => void
  emitSetDungeonRoom: (cardId: string, roomIndex: number) => Promise<ServerResponse>
}

export function createDungeonDialog(deps: DungeonDialogDeps) {
  const {
    socket,
    cardPreview,
    getSeats,
    isTableReadOnly = () => false,
    getSeatDisplayName,
    showTableNotice,
    emitSetDungeonRoom,
  } = deps

  const dungeonRoomDialog = document.querySelector<HTMLDialogElement>('#dungeon-room-dialog')!
  const dungeonRoomTitle = document.querySelector<HTMLHeadingElement>('#dungeon-room-title')!
  const dungeonRoomOwner = document.querySelector<HTMLElement>('#dungeon-room-owner')!
  const dungeonRoomImage = document.querySelector<HTMLImageElement>('#dungeon-room-image')!
  const dungeonRoomList = document.querySelector<HTMLDivElement>('#dungeon-room-list')!
  const dungeonRoomStatus = document.querySelector<HTMLOutputElement>('#dungeon-room-status')!
  const dungeonCloseButton = document.querySelector<HTMLButtonElement>('#dungeon-room-close')!
  const dungeonHideCtrl = attachDialogHideControl(
    document,
    dungeonRoomDialog,
    () => dungeonRoomTitle.textContent ?? 'Dungeon',
    { cardPreview },
  )
  dungeonCloseButton.parentElement?.insertBefore(dungeonHideCtrl.hideButton, dungeonCloseButton)
  let activeDungeon: { seatId: number; cardId: string } | null = null

  function renderDungeonRoomDialog(): void {
    if (!dungeonRoomDialog.open || !activeDungeon) return
    const seat = getSeats().find((item) => item.id === activeDungeon?.seatId)
    const card = seat?.battlefieldCards.find((item) => item.id === activeDungeon?.cardId)
    if (!seat || !card || card.isFlipped || !isDungeonCard(card.type_line)) {
      dungeonRoomDialog.close()
      return
    }

    const rooms = getDungeonRooms(card.oracle_text)
    const canChangeRoom = !isTableReadOnly() && socket.connected && seat.isMine
    dungeonRoomTitle.textContent = card.name
    dungeonRoomOwner.textContent = seat.isMine ? 'YOUR DUNGEON' : `${getSeatDisplayName(seat)}'S DUNGEON`
    dungeonRoomImage.src = sanitizeCardImageUrl(card.imageUrl)
    dungeonRoomImage.alt = card.name
    cardPreview.clearWithin(dungeonRoomDialog)
    attachCardViewPreview({
      element: dungeonRoomImage,
      cardPreview,
      imageUrl: card.imageUrl,
      name: card.name,
      inspectCard: card,
      seats: getSeats,
      getSeatDisplayName,
      zoneLabel: 'Dungeon',
    })
    const currentRoom = Number.isInteger(card.dungeonRoom) ? rooms[card.dungeonRoom!] : undefined
    dungeonRoomStatus.textContent = canChangeRoom
      ? card.dungeonCompleted
        ? `Completed ${card.name}. Choose a room to restart tracking.`
        : currentRoom ? `Currently exploring ${currentRoom.name}. Choose a room to update.` : 'Choose the room you are currently exploring.'
      : 'Only this seat can change the current room.'

    const roomGroups = new Map<number, DungeonRoom[]>()
    rooms.forEach((room) => roomGroups.set(room.depth, [...(roomGroups.get(room.depth) ?? []), room]))
    const roomRows = [...roomGroups.entries()].sort(([firstDepth], [secondDepth]) => firstDepth - secondDepth).map(([, rowRooms]) => {
      const row = document.createElement('div')
      row.className = 'dungeon-room-row'
      for (const room of rowRooms) {
        const index = rooms.indexOf(room)
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'dungeon-room-choice'
        button.disabled = !canChangeRoom
        button.setAttribute('aria-pressed', String(card.dungeonRoom === index))
        button.setAttribute('aria-label', `Room ${index + 1}: ${room.name}. ${room.text}`)
        const number = document.createElement('span')
        number.className = 'dungeon-room-number'
        number.textContent = String(index + 1)
        const details = document.createElement('span')
        details.className = 'dungeon-room-details'
        const name = document.createElement('strong')
        name.textContent = room.name
        const text = document.createElement('span')
        text.textContent = room.text
        details.append(name, text)
        button.append(number, details)
        button.addEventListener('click', () => {
          if (!activeDungeon || !canChangeRoom || isTableReadOnly()) return
          void emitSetDungeonRoom(activeDungeon.cardId, index)
            .then((response) => {
              if (!response.ok) showTableNotice(response.error ?? 'Unable to update the Dungeon room.')
            })
            .catch((error: unknown) => showTableNotice(error instanceof Error ? error.message : 'Unable to update the Dungeon room.'))
        })
        row.append(button)
      }
      return row
    })
    if (roomRows.length === 0) {
      const emptyState = document.createElement('p')
      emptyState.className = 'library-search-empty'
      emptyState.textContent = 'Room details are unavailable for this Dungeon.'
      dungeonRoomList.replaceChildren(emptyState)
    } else {
      dungeonRoomList.replaceChildren(...roomRows)
    }
  }

  function openDungeonRoomDialog(seat: SeatSnapshot, card: BattlefieldCard): void {
    activeDungeon = { seatId: seat.id, cardId: card.id }
    dungeonHideCtrl.clearHidden()
    dungeonHideCtrl.supersedeOthers()
    if (!dungeonRoomDialog.open) dungeonRoomDialog.showModal()
    renderDungeonRoomDialog()
  }

  dungeonCloseButton.addEventListener('click', () => {
    dungeonHideCtrl.clearHidden()
    dungeonRoomDialog.close()
  })
  dungeonRoomDialog.addEventListener('close', () => {
    if (dungeonHideCtrl.isTemporarilyHidden()) return
    dungeonHideCtrl.clearHidden()
    activeDungeon = null
    cardPreview.clearWithin(dungeonRoomDialog)
  })

  return {
    openDungeonRoomDialog,
    renderDungeonRoomDialog,
  }
}

type SupplementalCard = { id: string; name: string; type_line: string; imageUrl?: string; filterType?: string }

type LibrarySearchControllerDeps = {
  socket: TableSocket
  cardPreview: ReturnType<typeof createCardPreview>
  getSeats: () => SeatSnapshot[]
  ownedSeat: () => SeatSnapshot | undefined
  isTableReadOnly?: () => boolean
  getSeatDisplayName: (seat: Pick<SeatSnapshot, 'id' | 'playerName'>) => string
  showTableNotice: (message: string, state?: 'error' | 'success') => void
  setZoneView: (zone: 'graveyard' | 'exile' | 'library', targetSeatId: number, active: boolean) => void
  emitSetDungeonRoom: (cardId: string, roomIndex: number) => Promise<ServerResponse>
  setCardDragImage: (event: DragEvent, element: HTMLElement) => void
  closeLibraryContextMenu: () => void
  openCardContextMenu: (event: MouseEvent, trigger: HTMLElement, cardId: string | undefined, options?: CardContextMenuOptions) => void
}

export function createLibrarySearchController(deps: LibrarySearchControllerDeps) {
  const {
    socket,
    cardPreview,
    getSeats,
    ownedSeat,
    isTableReadOnly = () => false,
    getSeatDisplayName,
    setZoneView,
    setCardDragImage,
    closeLibraryContextMenu,
    openCardContextMenu,
  } = deps
  const dungeonDialog = createDungeonDialog(deps)

  const librarySearchDialog = document.querySelector<HTMLDialogElement>('#library-search-dialog')!
  const librarySearchEyebrow = document.querySelector<HTMLElement>('#library-search-eyebrow')!
  const librarySearchTitle = document.querySelector<HTMLHeadingElement>('#library-search-title')!
  const librarySearchFilter = document.querySelector<HTMLInputElement>('#library-search-filter')!
  const librarySearchStatus = document.querySelector<HTMLOutputElement>('#library-search-status')!
  const librarySearchResults = document.querySelector<HTMLDivElement>('#library-search-results')!
  const librarySearchCloseButton = document.querySelector<HTMLButtonElement>('#library-search-close')!
  const librarySearchHideCtrl = attachDialogHideControl(
    document,
    librarySearchDialog,
    () => librarySearchTitle.textContent ?? 'Search library',
    { cardPreview, modal: false },
  )
  librarySearchCloseButton.parentElement?.insertBefore(librarySearchHideCtrl.hideButton, librarySearchCloseButton)
  let librarySearchCards: NonNullable<ServerResponse['cards']> = []
  let librarySearchRequestId = 0
  let viewingLibrarySeatId: number | null = null

  const supplementalDialog = document.querySelector<HTMLDialogElement>('#supplemental-dialog')!
  const supplementalTitle = document.querySelector<HTMLElement>('#supplemental-title')
  const supplementalCloseButton = document.querySelector<HTMLButtonElement>('#supplemental-close')!
  const supplementalHideCtrl = attachDialogHideControl(
    document,
    supplementalDialog,
    () => supplementalTitle?.textContent ?? 'Supplemental cards',
    { cardPreview, modal: false },
  )
  supplementalCloseButton.parentElement?.insertBefore(supplementalHideCtrl.hideButton, supplementalCloseButton)
  const supplementalTypeFilter = document.querySelector<HTMLSelectElement>('#supplemental-type-filter')!
  const supplementalCardFilter = document.querySelector<HTMLInputElement>('#supplemental-card-filter')!
  const supplementalCardStatus = document.querySelector<HTMLOutputElement>('#supplemental-card-status')!
  const supplementalCardResults = document.querySelector<HTMLDivElement>('#supplemental-card-results')!
  let supplementalCards: SupplementalCard[] = []
  let supplementalCardsLoaded = false
  let supplementalCardsCanAdd = false

  function renderLibrarySearchResults(): void {
    cardPreview.clearWithin(librarySearchResults)
    const filteredCards = filterLibraryCards(librarySearchCards, librarySearchFilter.value)
    librarySearchStatus.textContent = filteredCards.length === librarySearchCards.length
      ? `${filteredCards.length} ${filteredCards.length === 1 ? 'card' : 'cards'}`
      : `${filteredCards.length} of ${librarySearchCards.length} cards`

    if (filteredCards.length === 0) {
      const emptyState = document.createElement('p')
      emptyState.className = 'library-search-empty'
      emptyState.textContent = librarySearchCards.length === 0 ? 'This deck is empty.' : 'No cards match this filter.'
      librarySearchResults.replaceChildren(emptyState)
      return
    }

    const canDrag = !isTableReadOnly() && socket.connected && Boolean(ownedSeat())
    const rows = filteredCards.map((card) => {
      const row = document.createElement('article')
      row.className = 'library-search-card'
      row.draggable = canDrag
      const image = document.createElement('img')
      image.className = 'library-search-card-image'
      image.src = sanitizeCardImageUrl(card.imageUrl)
      image.alt = ''
      image.loading = 'lazy'
      row.addEventListener('dragstart', (event) => {
        if (isTableReadOnly()) {
          event.preventDefault()
          return
        }
        setCardDragImage(event, image)
        event.dataTransfer?.setData('application/x-the-mill-card', JSON.stringify({ source: 'library-search', id: card.id }))
        if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
      })
      row.addEventListener('contextmenu', (event) => openCardContextMenu(event, row, card.id))
      const name = document.createElement('strong')
      name.className = 'library-search-card-name'
      name.textContent = card.name
      row.append(image, name)
      attachCardViewPreview({
        element: row,
        cardPreview,
        imageUrl: card.imageUrl,
        name: card.name,
        inspectCard: card,
        seats: getSeats,
        getSeatDisplayName,
        zoneLabel: 'library',
      })
      return row
    })
    librarySearchResults.replaceChildren(...rows)
  }

  function renderSupplementalCards(): void {
    cardPreview.clearWithin(supplementalCardResults)
    const query = supplementalCardFilter.value.trim().toLocaleLowerCase('en')
    const type = supplementalTypeFilter.value
    const canAddCards = !isTableReadOnly() && socket.connected && Boolean(ownedSeat())
    supplementalCardsCanAdd = canAddCards
    const filteredCards = supplementalCards.filter((card) => {
      const [cardTypes] = card.type_line.split('—', 2)
      const matchesType = type === 'all' || card.filterType === type || cardTypes.toLocaleLowerCase('en').split(/\s+/).includes(type)
      const matchesQuery = !query || `${card.name} ${card.type_line}`.toLocaleLowerCase('en').includes(query)
      return matchesType && matchesQuery
    })
    supplementalCardStatus.textContent = `${filteredCards.length} of ${supplementalCards.length} cards${canAddCards ? '' : ' · Take a seat to place cards'}`
    if (filteredCards.length === 0) {
      const emptyState = document.createElement('p')
      emptyState.className = 'library-search-empty'
      emptyState.textContent = supplementalCards.length === 0 ? 'No supplemental cards in the local catalog.' : 'No cards match this filter.'
      supplementalCardResults.replaceChildren(emptyState)
      return
    }

    const rows = filteredCards.map((card) => {
      const row = document.createElement('article')
      row.className = 'library-search-card supplemental-card-row'
      row.draggable = canAddCards && Boolean(card.imageUrl)
      row.title = !canAddCards ? 'Take a seat to place cards' : card.imageUrl ? `Drag ${card.name} onto your battlefield` : card.name
      if (card.imageUrl) {
        const image = document.createElement('img')
        image.className = 'library-search-card-image'
        image.src = sanitizeCardImageUrl(card.imageUrl)
        image.alt = ''
        image.loading = 'lazy'
        row.append(image)
      } else {
        const placeholder = document.createElement('span')
        placeholder.className = 'supplemental-card-placeholder'
        placeholder.setAttribute('aria-hidden', 'true')
        row.append(placeholder)
      }
      const name = document.createElement('strong')
      name.className = 'library-search-card-name'
      name.textContent = card.name
      row.append(name)
      if (card.imageUrl) {
        attachCardViewPreview({
          element: row,
          cardPreview,
          imageUrl: card.imageUrl,
          name: card.name,
          inspectCard: { ...card, imageUrl: card.imageUrl },
          seats: getSeats,
          getSeatDisplayName,
          zoneLabel: 'catalog',
        })
      }
      row.addEventListener('dragstart', (event) => {
        if (!card.imageUrl || isTableReadOnly()) {
          event.preventDefault()
          return
        }
        setCardDragImage(event, row)
        event.dataTransfer?.setData('application/x-the-mill-card', JSON.stringify({ source: 'supplemental', id: card.id }))
        if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
      })
      return row
    })
    supplementalCardResults.replaceChildren(...rows)
  }

  async function openSupplementalCards(): Promise<void> {
    supplementalHideCtrl.clearHidden()
    supplementalHideCtrl.supersedeOthers()
    if (!supplementalDialog.open) supplementalDialog.show()
    supplementalCardFilter.value = ''
    supplementalTypeFilter.value = 'all'
    if (supplementalCardsLoaded) {
      renderSupplementalCards()
      supplementalCardFilter.focus()
      return
    }

    supplementalCardStatus.textContent = 'Loading supplemental cards...'
    supplementalCardResults.replaceChildren()
    supplementalCardFilter.focus()
    try {
      const response = await fetch('/api/cards/supplemental')
      if (!response.ok) throw new Error('Unable to load supplemental cards.')
      const result = await response.json() as { ready: boolean; cards?: SupplementalCard[] }
      if (!result.ready) {
        supplementalCardStatus.textContent = 'Import the local card catalog first.'
        return
      }
      supplementalCards = result.cards ?? []
      supplementalCardsLoaded = true
      renderSupplementalCards()
    } catch (error) {
      supplementalCardStatus.textContent = error instanceof Error ? error.message : 'Unable to load supplemental cards.'
    }
  }

  function openLibrarySearch(seatId: number, zone: ContextSearchZone = 'library'): void {
    closeLibraryContextMenu()
    const seat = getSeats().find((item) => item.id === seatId)
    if (!socket.connected || !ownedSeat() || !seat || isTableReadOnly()) return

    librarySearchCards = []
    librarySearchFilter.value = ''
    librarySearchEyebrow.textContent = zone === 'library' ? (seat.isMine ? 'YOUR LIBRARY' : 'OPPONENT LIBRARY') : 'EXTRA DECK'
    const deckLabel = zone === 'attraction' ? 'Attractions' : zone === 'contraption' ? 'Contraptions' : zone === 'special' ? 'extra decks' : 'library'
    librarySearchTitle.textContent = `Search ${getSeatDisplayName(seat)}'s ${deckLabel}`
    librarySearchStatus.textContent = `Loading ${deckLabel.toLowerCase()}...`
    librarySearchResults.replaceChildren()
    if (viewingLibrarySeatId !== null && (zone !== 'library' || viewingLibrarySeatId !== seatId)) {
      setZoneView('library', viewingLibrarySeatId, false)
      viewingLibrarySeatId = null
    }
    librarySearchHideCtrl.clearHidden()
    librarySearchHideCtrl.supersedeOthers()
    if (!librarySearchDialog.open) librarySearchDialog.show()
    if (zone === 'library') {
      viewingLibrarySeatId = seatId
      setZoneView('library', seatId, true)
    }
    librarySearchFilter.focus()
    const requestId = ++librarySearchRequestId

    socket.timeout(5000).emit('search-library', { targetSeatId: seatId, zone }, (error: Error | null, response: ServerResponse) => {
      if (requestId !== librarySearchRequestId || !librarySearchDialog.open) return
      if (error) {
        librarySearchStatus.textContent = 'The table server did not respond.'
        return
      }
      if (!response.ok) {
        librarySearchStatus.textContent = response.error ?? 'Unable to search this library.'
        return
      }
      librarySearchCards = response.cards ?? []
      renderLibrarySearchResults()
    })
  }

  function removeLibrarySearchCard(id: string): void {
    const remainingCards = librarySearchCards.filter((card) => card.id !== id)
    if (remainingCards.length === librarySearchCards.length) return
    librarySearchCards = remainingCards
    renderLibrarySearchResults()
  }

  function syncOnTableUpdate(): void {
    if (supplementalDialog.open && supplementalCardsLoaded
      && supplementalCardsCanAdd !== (!isTableReadOnly() && socket.connected && Boolean(ownedSeat()))) {
      renderSupplementalCards()
    }
    dungeonDialog.renderDungeonRoomDialog()
  }

  librarySearchFilter.addEventListener('input', renderLibrarySearchResults)
  librarySearchCloseButton.addEventListener('click', () => {
    librarySearchHideCtrl.clearHidden()
    librarySearchDialog.close()
  })
  document.querySelector<HTMLButtonElement>('#open-supplemental-cards')!.addEventListener('click', () => { void openSupplementalCards() })
  supplementalCardFilter.addEventListener('input', renderSupplementalCards)
  supplementalTypeFilter.addEventListener('change', renderSupplementalCards)
  supplementalCloseButton.addEventListener('click', () => {
    supplementalHideCtrl.clearHidden()
    supplementalDialog.close()
  })
  librarySearchDialog.addEventListener('close', () => {
    if (librarySearchHideCtrl.isTemporarilyHidden()) return
    librarySearchRequestId += 1
    if (viewingLibrarySeatId !== null) setZoneView('library', viewingLibrarySeatId, false)
    viewingLibrarySeatId = null
  })

  return {
    openLibrarySearch,
    openSupplementalCards,
    openDungeonRoomDialog: dungeonDialog.openDungeonRoomDialog,
    removeLibrarySearchCard,
    syncOnTableUpdate,
  }
}
