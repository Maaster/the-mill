import type {
  BattlefieldCard,
  CardContextMenuOptions,
  ContextSearchZone,
  LandManaAbilityOption,
  ServerResponse,
} from '../models.ts'
import type { TableSocket } from '../services/socket.ts'
import type { CardMutationEventName } from '../services/table-socket-sync.ts'
import type { TableStore } from '../state/table-store.ts'
import type { createCardPreview } from '../ui/card-preview.ts'
import { getBattlefieldPosition, getDragAnchor } from '../domain/card-placement.ts'

type CardPreview = ReturnType<typeof createCardPreview>
type DragPayload = { source?: string; name?: string; id?: string; pile?: string }

function parseDragPayload(event: DragEvent): DragPayload | null {
  try {
    return JSON.parse(event.dataTransfer?.getData('application/x-the-mill-card') ?? '') as DragPayload
  } catch {
    return null
  }
}

function bindDropZone(
  element: HTMLElement,
  canAccept: () => boolean,
  onDrop: (event: DragEvent, payload: DragPayload) => void,
  checkContainedDragleave = true,
): void {
  element.addEventListener('dragover', (event) => {
    if (!canAccept()) return
    event.preventDefault()
    element.classList.add('is-drop-target')
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
  })
  element.addEventListener('dragleave', (event) => {
    if (checkContainedDragleave && event.relatedTarget instanceof Node && element.contains(event.relatedTarget)) return
    element.classList.remove('is-drop-target')
  })
  element.addEventListener('drop', (event) => {
    element.classList.remove('is-drop-target')
    if (!canAccept()) return
    event.preventDefault()
    const payload = parseDragPayload(event)
    if (payload) onDrop(event, payload)
  })
}

export type TableDndAndSelectionDeps = {
  socket: TableSocket
  store: TableStore
  cardPreview: CardPreview
  playerHandTray: HTMLElement
  playerHandCards: HTMLDivElement
  showTableNotice: (message: string, state?: 'error' | 'success') => void
  emitCardMutation: (eventName: CardMutationEventName, payload: Record<string, string | number>) => Promise<ServerResponse>
  moveBattlefieldCard: (id: string, targetSeatId: number, x: number, y: number) => Promise<void>
  moveTopCardToBattlefield: (targetSeatId: number, x: number, y: number, pile?: 'attraction' | 'contraption') => Promise<void>
  moveSideboardCard: (name: string, x: number, y: number) => Promise<void>
  moveCardToLibrary: (id: string, targetSeatId: number, position?: 'top' | 'bottom') => Promise<void>
  setCommandZoneCard: (id: string, targetSeatId: number, zone: 'commander' | 'companion') => Promise<void>
  moveCardToGraveyard: (id: string, targetSeatId: number) => Promise<void>
  drawTopCard: () => void
  drawSupplementalCard: (pile: 'attraction' | 'contraption') => void
  deleteSelectedBattlefieldCard: () => void
  removeLibrarySearchCard: (cardId: string) => void
  getLandManaAbilityChoices: (card: BattlefieldCard) => LandManaAbilityOption[]
  requestLandManaChoice: (cardId: string, options: LandManaAbilityOption[]) => void
  openCardContextMenu: (event: MouseEvent, trigger: HTMLElement, cardId?: string, options?: CardContextMenuOptions) => void
  openLibraryContextMenu: (event: MouseEvent, trigger: HTMLElement, seatId: number, kind?: ContextSearchZone) => void
}

export function initializeTableDndAndSelection(deps: TableDndAndSelectionDeps) {
  const {
    socket, store, cardPreview, playerHandTray, playerHandCards, showTableNotice,
    emitCardMutation, moveBattlefieldCard, moveTopCardToBattlefield, moveSideboardCard,
    moveCardToLibrary, setCommandZoneCard, moveCardToGraveyard, drawTopCard, drawSupplementalCard,
    deleteSelectedBattlefieldCard, removeLibrarySearchCard, getLandManaAbilityChoices,
    requestLandManaChoice, openCardContextMenu, openLibraryContextMenu,
  } = deps

  function setCardDragImage(event: DragEvent, element: HTMLElement): void {
    const bounds = element.getBoundingClientRect()
    const anchor = getDragAnchor(bounds, event.clientX, event.clientY)
    store.setDragAnchor(anchor)
    const transfer = event.dataTransfer
    if (!transfer) return

    if (element instanceof HTMLImageElement) {
      const dragImage = document.createElement('canvas')
      dragImage.width = Math.max(1, Math.round(bounds.width))
      dragImage.height = Math.max(1, Math.round(bounds.height))
      const context = dragImage.getContext('2d')
      if (context) {
        if (element.complete && element.naturalWidth > 0) {
          context.drawImage(element, 0, 0, dragImage.width, dragImage.height)
        }
        transfer.setDragImage(dragImage, anchor.x * dragImage.width, anchor.y * dragImage.height)
        return
      }
    }

    transfer.setDragImage(element, anchor.x * bounds.width, anchor.y * bounds.height)
  }

  window.addEventListener('pointermove', (event) => {
    store.setPointerPosition({ x: event.clientX, y: event.clientY })
  })

  window.addEventListener('keydown', (event) => {
    const key = event.key.toLowerCase()
    const target = event.target
    if (target instanceof HTMLElement && target.closest('input, textarea, select, [contenteditable="true"], dialog[open]')) return

    const tableSeats = store.getSeats()
    const turnState = store.getTurnState()
    const isReadOnly = typeof store.isTableReadOnly === 'function' && store.isTableReadOnly()
    const selectedBattlefieldCardIds = store.getSelectedCardIds()
    const selectedBattlefieldCardId = store.getSelectedCardId()

    if ((event.ctrlKey || event.metaKey) && key === 'c') {
      const card = tableSeats.flatMap((seat) => seat.battlefieldCards)
        .find((item) => item.id === selectedBattlefieldCardId)
      if (!card) return
      store.setCopiedCard({ ...card })
      event.preventDefault()
      return
    }

    if (isReadOnly) return

    if ((event.ctrlKey || event.metaKey) && key === 'v') {
      const copiedCard = store.getCopiedCard()
      const pointerPosition = store.getPointerPosition()
      if (!socket.connected || !store.ownedSeat() || turnState.rulesEnabled || !copiedCard || !pointerPosition) return
      const surface = document.elementFromPoint(pointerPosition.x, pointerPosition.y)
        ?.closest<HTMLElement>('[data-battlefield]')
      if (!surface) return

      const bounds = surface.getBoundingClientRect()
      const position = getBattlefieldPosition(bounds, pointerPosition.x, pointerPosition.y, { x: 0.5, y: 0.5 })
      event.preventDefault()
      socket.timeout(5000).emit('copy-card-to-battlefield', {
        card: copiedCard,
        targetSeatId: Number(surface.dataset.battlefield),
        ...position,
      }, (error: Error | null, response: ServerResponse) => {
        if (error) showTableNotice('The table server did not respond.')
        else if (!response.ok) showTableNotice(response.error ?? 'Unable to paste that card.')
      })
      return
    }

    if (key === 'delete' && selectedBattlefieldCardId) {
      if (!store.ownedSeat() || turnState.rulesEnabled) return
      event.preventDefault()
      deleteSelectedBattlefieldCard()
      return
    }

    if ((key === 'q' || key === 'e') && !event.repeat) {
      const mine = store.ownedSeat()
      if (!mine) return
      const cardIds = selectedBattlefieldCardIds.size > 1
        ? [...selectedBattlefieldCardIds]
        : [cardPreview.getHoveredCard()?.dataset.battlefieldCardId ?? selectedBattlefieldCardId]
          .filter((cardId): cardId is string => Boolean(cardId))
      if (cardIds.length === 0) return
      event.preventDefault()
      let promptedMultiOption = false
      for (const cardId of cardIds) {
        const ownCard = turnState.rulesEnabled === true
          ? mine?.battlefieldCards.find((item) => item.id === cardId)
          : undefined
        const piracyOpponentLand = !ownCard && turnState.rulesEnabled === true && mine?.canTapOpponentLandsForMana === true
          ? tableSeats.filter((seat) => !seat.isMine).flatMap((seat) => seat.battlefieldCards)
            .find((item) => item.id === cardId && /\bLand\b/i.test(item.type_line ?? ''))
          : undefined
        const tappableLandCard = ownCard ?? piracyOpponentLand
        const manaOptions = tappableLandCard && !tappableLandCard.isFlipped && (tappableLandCard.rotation ?? 0) === 0
          ? getLandManaAbilityChoices(tappableLandCard)
          : []
        if (tappableLandCard && manaOptions.length > 0) {
          if (manaOptions.length === 1) {
            requestLandManaChoice(cardId, manaOptions)
          } else if (!promptedMultiOption) {
            promptedMultiOption = true
            requestLandManaChoice(cardId, manaOptions)
          }
          continue
        }
        if (turnState.rulesEnabled) continue
        socket.timeout(5000).emit('rotate-card', cardId, key === 'q' ? -1 : 1, (error: Error | null, response: ServerResponse) => {
          if (error) showTableNotice('The table server did not respond.')
          else if (!response.ok) showTableNotice(response.error ?? 'Unable to rotate that card.')
        })
      }
      return
    }

    if (key !== 'f' || event.repeat || !store.ownedSeat() || turnState.rulesEnabled) return
    const cardId = cardPreview.getHoveredCard()?.dataset.battlefieldCardId
    if (!cardId) return
    event.preventDefault()
    socket.timeout(5000).emit('flip-card', cardId, (error: Error | null, response: ServerResponse) => {
      if (error) showTableNotice('The table server did not respond.')
      else if (!response.ok) showTableNotice(response.error ?? 'Unable to flip that card.')
    })
  })

  document.querySelectorAll<HTMLElement>('[data-battlefield]').forEach((surface) => {
    let selectionDrag: {
      pointerId: number
      startX: number
      startY: number
      additive: boolean
      initialSelection: Set<string>
      initialPrimary: string | null
      marquee: HTMLDivElement
    } | null = null

    const updateSelectionMarquee = (clientX: number, clientY: number): void => {
      if (!selectionDrag) return
      const left = Math.min(selectionDrag.startX, clientX)
      const top = Math.min(selectionDrag.startY, clientY)
      const width = Math.abs(clientX - selectionDrag.startX)
      const height = Math.abs(clientY - selectionDrag.startY)
      const surfaceBounds = surface.getBoundingClientRect()
      selectionDrag.marquee.hidden = Math.max(width, height) <= 4
      selectionDrag.marquee.style.left = `${left - surfaceBounds.left}px`
      selectionDrag.marquee.style.top = `${top - surfaceBounds.top}px`
      selectionDrag.marquee.style.width = `${width}px`
      selectionDrag.marquee.style.height = `${height}px`
      if (selectionDrag.marquee.hidden) return

      const nextSelection = selectionDrag.additive ? new Set(selectionDrag.initialSelection) : new Set<string>()
      let primaryCardId: string | null = null
      surface.querySelectorAll<HTMLButtonElement>('.face-up-card').forEach((card) => {
        const cardBounds = card.getBoundingClientRect()
        if (cardBounds.right < left || cardBounds.left > left + width
          || cardBounds.bottom < top || cardBounds.top > top + height) return
        const cardId = card.dataset.battlefieldCardId
        if (!cardId) return
        nextSelection.add(cardId)
        primaryCardId = cardId
      })
      store.setSelectedCards(nextSelection, primaryCardId ?? selectionDrag.initialPrimary)
    }

    surface.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || !(event.target instanceof Element) || event.target.closest('.face-up-card')) return
      const marquee = document.createElement('div')
      marquee.className = 'card-selection-marquee'
      marquee.hidden = true
      surface.append(marquee)
      selectionDrag = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        additive: event.ctrlKey || event.metaKey,
        initialSelection: new Set(store.getSelectedCardIds()),
        initialPrimary: store.getSelectedCardId(),
        marquee,
      }
      surface.setPointerCapture(event.pointerId)
      event.preventDefault()
    })
    surface.addEventListener('pointermove', (event) => {
      if (selectionDrag?.pointerId === event.pointerId) updateSelectionMarquee(event.clientX, event.clientY)
    })
    surface.addEventListener('pointerup', (event) => {
      if (!selectionDrag || selectionDrag.pointerId !== event.pointerId) return
      updateSelectionMarquee(event.clientX, event.clientY)
      if (selectionDrag.marquee.hidden && !selectionDrag.additive) store.setSelectedCard(null)
      selectionDrag.marquee.remove()
      selectionDrag = null
    })
    surface.addEventListener('pointercancel', (event) => {
      if (!selectionDrag || selectionDrag.pointerId !== event.pointerId) return
      store.setSelectedCards(selectionDrag.initialSelection, selectionDrag.initialPrimary)
      selectionDrag.marquee.remove()
      selectionDrag = null
    })

    surface.addEventListener('dragover', (event) => {
      if (!socket.connected || store.isTableReadOnly()) return
      event.preventDefault()
      surface.classList.add('is-drop-target')
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
    })
    surface.addEventListener('dragleave', (event) => {
      if (event.relatedTarget instanceof Node && surface.contains(event.relatedTarget)) return
      surface.classList.remove('is-drop-target')
    })
    surface.addEventListener('drop', (event) => {
      surface.classList.remove('is-drop-target')
      if (!socket.connected || !store.ownedSeat() || store.isTableReadOnly()) return
      event.preventDefault()
      const payload = parseDragPayload(event)
      if (!payload) return

      const bounds = surface.getBoundingClientRect()
      const { x, y } = getBattlefieldPosition(bounds, event.clientX, event.clientY, store.getDragAnchor())
      store.resetDragAnchor()
      const targetSeatId = Number(surface.dataset.battlefield)
      if (store.getTurnState().rulesEnabled) {
        if (payload.source === 'battlefield' && payload.id && store.ownedSeat()?.id === targetSeatId) {
          void moveBattlefieldCard(payload.id, targetSeatId, x, y)
        }
        return
      }
      if (payload.source === 'library') {
        void moveTopCardToBattlefield(targetSeatId, x, y)
        return
      }
      if (payload.source === 'supplemental-pile') {
        if ((payload.pile === 'attraction' || payload.pile === 'contraption') && store.ownedSeat()?.id === targetSeatId) {
          void moveTopCardToBattlefield(targetSeatId, x, y, payload.pile)
        }
        return
      }
      if (payload.source === 'sideboard' && payload.name && store.ownedSeat()?.id === targetSeatId) {
        void moveSideboardCard(payload.name, x, y)
      }
      if (payload.source === 'supplemental') {
        if (payload.id && store.ownedSeat()?.id === targetSeatId) {
          void emitCardMutation('add-supplemental-card', { cardId: payload.id, x, y }).then((response) => {
            if (!response.ok) showTableNotice(response.error ?? 'Unable to add that supplemental card.')
          }).catch((error: unknown) => {
            showTableNotice(error instanceof Error ? error.message : 'Unable to add that supplemental card.')
          })
        }
        return
      }
      if (payload.source === 'battlefield' && payload.id) {
        const selected = store.getSelectedCardIds()
        if (selected.size > 1 && selected.has(payload.id)) {
          const allCards = store.getSeats().flatMap((s) => s.battlefieldCards)
          const anchor = allCards.find((c) => c.id === payload.id)
          if (anchor) {
            const anchorX = Number.isFinite(anchor.x) ? anchor.x : x
            const anchorY = Number.isFinite(anchor.y) ? anchor.y : y
            for (const cardId of selected) {
              const member = allCards.find((c) => c.id === cardId)
              if (!member) continue
              const mx = Number.isFinite(member.x) ? member.x : anchorX
              const my = Number.isFinite(member.y) ? member.y : anchorY
              const targetX = Math.max(0, Math.min(100, x + (mx - anchorX)))
              const targetY = Math.max(0, Math.min(100, y + (my - anchorY)))
              void moveBattlefieldCard(cardId, targetSeatId, targetX, targetY)
            }
            return
          }
        }
      }
      if ((payload.source === 'battlefield' || payload.source === 'hand' || payload.source === 'graveyard' || payload.source === 'exile' || payload.source === 'library-search' || payload.source === 'commander' || payload.source === 'companion' || payload.source === 'attraction' || payload.source === 'contraption') && payload.id) {
        void moveBattlefieldCard(payload.id, targetSeatId, x, y)
      }
    })
  })

  document.querySelectorAll<HTMLElement>('[data-library-stack]').forEach((stack) => {
    stack.addEventListener('dragstart', (event) => {
      if (store.getTurnState().rulesEnabled || store.isTableReadOnly()) {
        event.preventDefault()
        return
      }
      setCardDragImage(event, stack)
      event.dataTransfer?.setData('application/x-the-mill-card', JSON.stringify({ source: 'library' }))
      if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
    })
  })

  document.querySelectorAll<HTMLElement>('[data-library-zone]').forEach((zone) => {
    const seatId = Number(zone.dataset.libraryZone)
    zone.addEventListener('contextmenu', (event) => openLibraryContextMenu(event, zone, seatId))
    bindDropZone(
      zone,
      () => socket.connected && !store.isTableReadOnly() && store.ownedSeat()?.id === seatId && !store.getTurnState().rulesEnabled,
      (_event, payload) => {
        if (!payload.id || !['battlefield', 'hand', 'graveyard', 'exile', 'commander', 'companion'].includes(payload.source ?? '')) return
        void moveCardToLibrary(payload.id, seatId)
      },
    )
  })

  document.querySelectorAll<HTMLElement>('[data-special-library-zone]').forEach((zone) => {
    const seatId = Number(zone.dataset.specialLibraryZone)
    zone.addEventListener('contextmenu', (event) => {
      const pileButton = event.target instanceof Element
        ? event.target.closest<HTMLButtonElement>('[data-pile-type]') : null
      const pileType = pileButton?.dataset.pileType
      const kind: ContextSearchZone = pileType === 'attraction' || pileType === 'contraption' ? pileType : 'special'
      openLibraryContextMenu(event, pileButton ?? zone, seatId, kind)
    })
  })

  document.querySelectorAll<HTMLElement>('[data-command-zone]').forEach((zone) => {
    const seatId = Number(zone.dataset.seatId)
    const commandZone = zone.dataset.commandZone
    if (commandZone !== 'commander' && commandZone !== 'companion') return
    const seatMatches = () => {
      const seat = store.getSeats().find((item) => item.id === seatId)
      return socket.connected && !store.isTableReadOnly() && Boolean(seat?.isMine) && !store.getTurnState().rulesEnabled ? seat : null
    }
    zone.addEventListener('dragover', (event) => {
      const seat = seatMatches()
      if (!seat || seat[commandZone === 'commander' ? 'commanderCard' : 'companionCard']) return
      event.preventDefault()
      zone.classList.add('is-drop-target')
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
    })
    zone.addEventListener('dragleave', (event) => {
      if (event.relatedTarget instanceof Node && zone.contains(event.relatedTarget)) return
      zone.classList.remove('is-drop-target')
    })
    zone.addEventListener('drop', (event) => {
      zone.classList.remove('is-drop-target')
      if (!seatMatches()) return
      event.preventDefault()
      const payload = parseDragPayload(event)
      if (!payload?.id || !['battlefield', 'hand', 'graveyard', 'exile', 'library-search', 'commander', 'companion'].includes(payload.source ?? '')) return
      void setCommandZoneCard(payload.id, seatId, commandZone)
    })
  })

  document.querySelectorAll<HTMLButtonElement>('[data-public-zone="graveyard"]').forEach((zoneButton) => {
    bindDropZone(
      zoneButton,
      () => socket.connected && !store.isTableReadOnly() && Boolean(store.ownedSeat()) && !store.getTurnState().rulesEnabled,
      (_event, payload) => {
        if (!payload.id || !['battlefield', 'hand', 'graveyard', 'exile', 'commander', 'companion'].includes(payload.source ?? '')) return
        void moveCardToGraveyard(payload.id, Number(zoneButton.dataset.publicZoneOpen))
      },
    )
  })

  playerHandTray.addEventListener('dragover', (event) => {
    if (!socket.connected || !store.ownedSeat() || store.isTableReadOnly()) return
    event.preventDefault()
    playerHandTray.classList.add('is-drop-target')
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
  })
  playerHandTray.addEventListener('contextmenu', (event) => {
    openCardContextMenu(event, playerHandTray, undefined, { showSort: !store.isTableReadOnly() })
  })
  playerHandTray.addEventListener('dragleave', (event) => {
    if (event.relatedTarget instanceof Node && playerHandTray.contains(event.relatedTarget)) return
    playerHandTray.classList.remove('is-drop-target')
  })
  playerHandCards.addEventListener('dragover', (event) => {
    if (store.isTableReadOnly()) return
    const targetImage = event.target instanceof Element
      ? event.target.closest<HTMLImageElement>('img[data-hand-card-id]')
      : null
    playerHandCards.querySelectorAll<HTMLImageElement>('.is-reorder-target').forEach((image) => {
      if (image !== targetImage) image.classList.remove('is-reorder-target')
    })
    targetImage?.classList.add('is-reorder-target')
  })
  playerHandCards.addEventListener('dragleave', (event) => {
    if (event.relatedTarget instanceof Node && playerHandCards.contains(event.relatedTarget)) return
    playerHandCards.querySelectorAll('.is-reorder-target').forEach((image) => image.classList.remove('is-reorder-target'))
  })
  playerHandCards.addEventListener('drop', (event) => {
    playerHandCards.querySelectorAll('.is-reorder-target').forEach((image) => image.classList.remove('is-reorder-target'))
    if (store.isTableReadOnly()) return
    const payload = parseDragPayload(event)
    if (!payload || payload.source !== 'hand' || !payload.id) return

    event.preventDefault()
    event.stopPropagation()
    playerHandTray.classList.remove('is-drop-target')
    const seat = store.ownedSeat()
    if (!socket.connected || !seat) return

    const cards = [...seat.handCards]
    const sourceIndex = cards.findIndex((card) => card.id === payload.id)
    const targetImage = event.target instanceof Element
      ? event.target.closest<HTMLImageElement>('img[data-hand-card-id]')
      : null
    if (sourceIndex < 0 || targetImage?.dataset.handCardId === payload.id) return

    let insertionIndex = cards.length
    if (targetImage) {
      const targetIndex = cards.findIndex((card) => card.id === targetImage.dataset.handCardId)
      if (targetIndex < 0) return
      const bounds = targetImage.getBoundingClientRect()
      insertionIndex = targetIndex + (event.clientX >= bounds.left + bounds.width / 2 ? 1 : 0)
    }

    const [draggedCard] = cards.splice(sourceIndex, 1)
    if (sourceIndex < insertionIndex) insertionIndex -= 1
    cards.splice(insertionIndex, 0, draggedCard)
    if (cards.every((card, index) => card.id === seat.handCards[index]?.id)) return

    socket.timeout(5000).emit('reorder-hand', cards.map((card) => card.id), (error: Error | null, response: ServerResponse) => {
      if (error) showTableNotice('The table server did not respond.')
      else if (!response.ok) showTableNotice(response.error ?? 'Unable to reorder your hand.')
    })
  })
  playerHandTray.addEventListener('drop', (event) => {
    playerHandTray.classList.remove('is-drop-target')
    if (!socket.connected || !store.ownedSeat() || store.getTurnState().rulesEnabled || store.isTableReadOnly()) return
    event.preventDefault()
    const payload = parseDragPayload(event)
    if (!payload) return
    if (payload.source === 'library') { drawTopCard(); return }
    if (payload.source === 'supplemental-pile') {
      if (payload.pile === 'attraction' || payload.pile === 'contraption') drawSupplementalCard(payload.pile)
      return
    }
    if (!payload.id || !['battlefield', 'graveyard', 'exile', 'library-search', 'commander', 'companion'].includes(payload.source ?? '')) return

    socket.timeout(5000).emit('move-card-to-hand', { id: payload.id }, (error: Error | null, response: ServerResponse) => {
      if (error) showTableNotice('The table server did not respond.')
      else if (!response.ok) showTableNotice(response.error ?? 'Unable to move that card to your hand.')
      else removeLibrarySearchCard(payload.id!)
    })
  })

  return { setCardDragImage }
}
