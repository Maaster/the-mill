import type { CardContextMenuOptions, SeatSnapshot, ZoneViewerEntry } from '../models.ts'
import { players } from '../domain/card-lookup.ts'
import type { TableSocket } from '../services/socket.ts'
import { getSeatDisplayName, type PublicZoneKind, type TableStore } from '../state/table-store.ts'
import type { createCardPreview } from './card-preview.ts'
import { attachCardViewPreview, createCardImageElement, resolveCardImageUrl } from './card-view.ts'

type CardPreview = ReturnType<typeof createCardPreview>

export type PublicZoneRendererDeps = {
  socket: TableSocket
  store: TableStore
  cardPreview: CardPreview
  publicZoneDialog: HTMLDialogElement
  publicZoneDialogTitle: HTMLHeadingElement
  publicZoneCardList: HTMLDivElement
  setZoneView: (zone: 'library' | 'graveyard' | 'exile', targetSeatId: number, active: boolean) => void
  setCardDragImage: (event: DragEvent, element: HTMLElement) => void
  openCardContextMenu: (
    event: MouseEvent,
    trigger: HTMLElement,
    cardId?: string,
    options?: CardContextMenuOptions,
  ) => void
}

export function createPublicZoneRenderer(deps: PublicZoneRendererDeps) {
  const {
    socket,
    store,
    cardPreview,
    publicZoneDialog,
    publicZoneDialogTitle,
    publicZoneCardList,
    setZoneView,
    setCardDragImage,
    openCardContextMenu,
  } = deps

  let lastRenderedSeat: SeatSnapshot | null = null
  let lastRenderedZone: PublicZoneKind | null = null
  let searchQuery = ''

  let searchInput = publicZoneDialog.querySelector<HTMLInputElement>('.public-zone-search')
  if (!searchInput) {
    searchInput = document.createElement('input')
    searchInput.type = 'search'
    searchInput.className = 'public-zone-search'
    searchInput.placeholder = 'Search graveyard by name, type, or text…'
    searchInput.setAttribute('aria-label', 'Search graveyard')
    searchInput.style.cssText = 'width:100%;margin:0 0 8px;padding:6px 10px;border-radius:6px;border:1px solid var(--line-strong);background:rgba(15,23,42,0.85);color:#f8fafc;font:12px var(--mono);'
    searchInput.hidden = true
    publicZoneCardList.parentElement?.insertBefore(searchInput, publicZoneCardList)
  }
  searchInput.addEventListener('input', () => {
    searchQuery = searchInput!.value.trim().toLocaleLowerCase('en')
    if (lastRenderedSeat && lastRenderedZone) {
      renderPublicZone(lastRenderedSeat, lastRenderedZone)
    }
  })

  function renderPublicZone(seat: SeatSnapshot, zone: PublicZoneKind): void {
    if (lastRenderedSeat?.id !== seat.id || lastRenderedZone !== zone) {
      searchQuery = ''
      if (searchInput) searchInput.value = ''
    }
    lastRenderedSeat = seat
    lastRenderedZone = zone
    const turnState = store.getTurnState()
    const isGraveyard = zone === 'graveyard'
    const isExile = zone === 'exile'
    const isPhasedOut = zone === 'phasedOut'
    if (searchInput) searchInput.hidden = !isGraveyard
    const zoneName = isGraveyard ? 'graveyard' : isExile ? 'exile' : 'phased out'
    const allCards = isGraveyard ? seat.graveyardCards ?? []
      : isExile ? seat.exileCards ?? []
        : seat.phasedOutCards ?? []
    const cards = isGraveyard && searchQuery
      ? allCards.filter((card) =>
        `${card.name ?? ''} ${card.type_line ?? ''} ${(card as { oracle_text?: string }).oracle_text ?? ''}`.toLocaleLowerCase('en').includes(searchQuery))
      : allCards
    publicZoneDialogTitle.textContent = `${getSeatDisplayName(seat)} ${zoneName}`
    cardPreview.clearWithin(publicZoneCardList)
    const isReadOnly = typeof store.isTableReadOnly === 'function' && store.isTableReadOnly()
    const canDragPublicZone = !isReadOnly && !isPhasedOut && socket.connected && Boolean(store.ownedSeat()) && !turnState.rulesEnabled
    const items: HTMLElement[] = [...cards].reverse().map((card) => {
      const item = document.createElement('article')
      item.className = 'public-zone-card'
      item.draggable = canDragPublicZone
      item.title = isPhasedOut
        ? `${card.name} is phased out`
        : canDragPublicZone
          ? `Drag ${card.name} to a battlefield, your hand, or a graveyard`
          : `${card.name} (${zoneName})`
      if (!isPhasedOut) {
        item.addEventListener('dragstart', (event) => {
          if (!canDragPublicZone) {
            event.preventDefault()
            return
          }
          setCardDragImage(event, item.querySelector('img') ?? item)
          event.dataTransfer?.setData('application/x-the-mill-card', JSON.stringify({ source: zone, id: card.id }))
          if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
        })
        item.addEventListener('contextmenu', (event) => openCardContextMenu(event, item, card.id, {
          isTransformed: Boolean(card.isTransformed),
          showTransform: Boolean(card.backImageUrl),
        }))
      }

      const imgUrl = resolveCardImageUrl(card)
      const image = createCardImageElement(document, {
        imageUrl: imgUrl,
        alt: card.name,
        loading: 'lazy',
      })
      const name = document.createElement('span')
      name.className = 'public-zone-card-name'
      name.textContent = typeof card.timeCounters === 'number' && card.timeCounters > 0
        ? `${card.name} — ${card.timeCounters} time counter${card.timeCounters === 1 ? '' : 's'}`
        : card.name
      item.append(image, name)
      const publicZoneLabel = isPhasedOut ? 'Phased Out' : isGraveyard ? 'Graveyard' : 'Exile'
      attachCardViewPreview({
        element: item,
        cardPreview,
        imageUrl: imgUrl,
        name: card.name,
        inspectCard: card,
        seats: () => store.getSeats(),
        turnState: () => store.getTurnState(),
        getSeatDisplayName,
        zoneLabel: `${publicZoneLabel} · ${getSeatDisplayName(seat)}`,
        disabled: card.isHidden === true || card.name === 'Face-down card',
      })
      return item
    })

    const unavailableCount = isGraveyard ? Math.max(0, seat.graveyardCount - cards.length) : 0
    if (unavailableCount > 0) {
      const unavailable = document.createElement('p')
      unavailable.className = 'public-zone-empty'
      unavailable.textContent = `${unavailableCount} older ${unavailableCount === 1 ? 'card has' : 'cards have'} no saved card details.`
      items.push(unavailable)
    } else if (cards.length === 0) {
      const empty = document.createElement('p')
      empty.className = 'public-zone-empty'
      empty.textContent = isPhasedOut ? 'No cards are phased out.' : `This ${zoneName} is empty.`
      items.push(empty)
    }

    publicZoneCardList.replaceChildren(...items)
    cardPreview.refresh()
  }

  function renderZoneViewers(viewers: ZoneViewerEntry[]): void {
    const tableSeats = store.getSeats()
    document.querySelectorAll<HTMLElement>('[data-zone-view-indicators]').forEach((container) => {
      container.replaceChildren()
      container.hidden = true
      if (container.parentElement instanceof HTMLButtonElement) container.parentElement.style.paddingLeft = ''
    })

    for (const viewer of viewers) {
      const viewerPlayer = players[viewer.viewerSeatId - 1]
      if (!viewerPlayer) continue
      const container = document.querySelector<HTMLElement>(`[data-zone-view-indicators="${viewer.zone}-${viewer.targetSeatId}"]`)
      if (!container) continue

      const indicator = document.createElement('span')
      indicator.className = 'zone-view-indicator'
      indicator.style.setProperty('--viewer-color', `var(--${viewerPlayer.color})`)
      const viewerSeat = tableSeats.find((seat) => seat.id === viewer.viewerSeatId)
      const viewerName = viewerSeat ? getSeatDisplayName(viewerSeat) : viewerPlayer.seat
      indicator.title = `${viewerName} is viewing ${viewer.zone}`
      const eye = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
      eye.setAttribute('viewBox', '0 0 24 24')
      eye.setAttribute('aria-hidden', 'true')
      const outline = document.createElementNS('http://www.w3.org/2000/svg', 'path')
      outline.setAttribute('d', 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z')
      const pupil = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
      pupil.setAttribute('cx', '12')
      pupil.setAttribute('cy', '12')
      pupil.setAttribute('r', '3')
      eye.append(outline, pupil)
      indicator.append(eye)
      container.append(indicator)
      container.hidden = false
      if (container.parentElement instanceof HTMLButtonElement) {
        container.parentElement.style.paddingLeft = `${8 + container.childElementCount * 14}px`
      }
    }
  }

  document.querySelectorAll<HTMLButtonElement>('[data-public-zone-open]').forEach((button) => {
    button.addEventListener('click', () => {
      const seatId = Number(button.dataset.publicZoneOpen)
      const zone = button.dataset.publicZone
      const seat = store.getSeats().find((item) => item.id === seatId)
      if (!seat || (zone !== 'graveyard' && zone !== 'exile' && zone !== 'phased-out')) return
      const publicZone: PublicZoneKind = zone === 'phased-out' ? 'phasedOut' : zone
      const currentViewed = store.getViewedPublicZone()
      if (currentViewed && currentViewed.zone !== 'phasedOut') {
        setZoneView(currentViewed.zone, currentViewed.seatId, false)
      }
      store.setViewedPublicZone({ seatId, zone: publicZone })
      renderPublicZone(seat, publicZone)
      if (publicZone !== 'phasedOut') setZoneView(publicZone, seatId, true)
      if (!publicZoneDialog.open) publicZoneDialog.show()
    })
  })

  document.querySelector<HTMLButtonElement>('#public-zone-dialog-close')!.addEventListener('click', () => publicZoneDialog.close())
  publicZoneDialog.addEventListener('close', () => {
    const currentViewed = store.getViewedPublicZone()
    if (currentViewed && currentViewed.zone !== 'phasedOut') {
      setZoneView(currentViewed.zone, currentViewed.seatId, false)
    }
    store.setViewedPublicZone(null)
    cardPreview.clearWithin(publicZoneCardList)
  })

  return {
    renderPublicZone,
    renderZoneViewers,
  }
}
