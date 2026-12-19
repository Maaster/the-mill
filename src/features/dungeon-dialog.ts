// Dungeon room tracker modal dialog (#dungeon-room-dialog).
// Extracted from library-search-controller.ts.

import type { Socket } from 'socket.io-client'
import type { BattlefieldCard, SeatSnapshot, ServerResponse } from '../models.ts'
import type { createCardPreview } from '../ui/card-preview.ts'
import { getDungeonRooms, isDungeonCard, type DungeonRoom } from '../../shared/dungeon-rooms.ts'

export type DungeonDialogDeps = {
  socket: Socket
  cardPreview: ReturnType<typeof createCardPreview>
  getSeats: () => SeatSnapshot[]
  getSeatDisplayName: (seat: Pick<SeatSnapshot, 'id' | 'playerName'>) => string
  showTableNotice: (message: string, state?: 'error' | 'success') => void
  emitSetDungeonRoom: (cardId: string, roomIndex: number) => Promise<ServerResponse>
}

export function createDungeonDialog(deps: DungeonDialogDeps) {
  const { socket, cardPreview, getSeats, getSeatDisplayName, showTableNotice, emitSetDungeonRoom } = deps

  const dungeonRoomDialog = document.querySelector<HTMLDialogElement>('#dungeon-room-dialog')!
  const dungeonRoomTitle = document.querySelector<HTMLHeadingElement>('#dungeon-room-title')!
  const dungeonRoomOwner = document.querySelector<HTMLElement>('#dungeon-room-owner')!
  const dungeonRoomImage = document.querySelector<HTMLImageElement>('#dungeon-room-image')!
  const dungeonRoomList = document.querySelector<HTMLDivElement>('#dungeon-room-list')!
  const dungeonRoomStatus = document.querySelector<HTMLOutputElement>('#dungeon-room-status')!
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
    const canChangeRoom = socket.connected && seat.isMine
    dungeonRoomTitle.textContent = card.name
    dungeonRoomOwner.textContent = canChangeRoom ? 'YOUR DUNGEON' : `${getSeatDisplayName(seat)}'S DUNGEON`
    dungeonRoomImage.src = card.imageUrl
    dungeonRoomImage.alt = card.name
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
          if (!activeDungeon || !canChangeRoom) return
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
    if (!dungeonRoomDialog.open) dungeonRoomDialog.showModal()
    renderDungeonRoomDialog()
  }

  document.querySelector<HTMLButtonElement>('#dungeon-room-close')!.addEventListener('click', () => dungeonRoomDialog.close())
  dungeonRoomImage.addEventListener('pointerenter', () => {
    const imageUrl = dungeonRoomImage.getAttribute('src')
    if (imageUrl) cardPreview.setHoveredCard(dungeonRoomImage, imageUrl, dungeonRoomImage.alt || 'Dungeon')
  })
  dungeonRoomImage.addEventListener('pointerleave', () => cardPreview.clearWithin(dungeonRoomDialog))
  dungeonRoomDialog.addEventListener('close', () => {
    activeDungeon = null
    cardPreview.clearWithin(dungeonRoomDialog)
  })

  return {
    openDungeonRoomDialog,
    renderDungeonRoomDialog,
  }
}
