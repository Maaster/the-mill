import type { SeatSnapshot, TurnState } from '../models.ts'
import { sanitizeCardImageUrl } from '../domain/card-lookup.ts'
import { buildCardInspectData } from '../domain/card-inspect-model.ts'
import { getSeatDisplayName } from '../state/table-store.ts'
import type { createCardPreview } from './card-preview.ts'

type CardPreview = ReturnType<typeof createCardPreview>

type TrackedCardInfo = {
  id: string
  name: string
  type_line: string
  imageUrl: string
  zone: 'battlefield' | 'graveyard' | 'exile'
  seatId: number
  seatName: string
  cardRef: Record<string, unknown>
}

export type ZoneChangeSidebarController = {
  observeSeats: (seats: SeatSnapshot[], turnState: TurnState) => void
  clear: () => void
  destroy: () => void
}

const MAX_ITEMS = 6

/**
 * Lightweight, dismissible sidebar displaying recently moved cards whose
 * origin zone was public (battlefield / graveyard / exile) so all players
 * can inspect them (Ctrl-zoom) even if they moved to a hidden zone.
 */
export function createZoneChangeSidebar(cardPreview: CardPreview): ZoneChangeSidebarController {
  let prevByCardId: Map<string, TrackedCardInfo> | null = null
  const recentItems: Array<{
    key: string
    name: string
    type_line: string
    imageUrl: string
    summary: string
    cardRef: Record<string, unknown>
    seatName: string
  }> = []

  const root = document.createElement('aside')
  root.className = 'zone-change-sidebar'
  root.setAttribute('aria-label', 'Recent public zone changes')
  root.hidden = true

  const header = document.createElement('div')
  header.className = 'zone-change-sidebar-header'
  const title = document.createElement('span')
  title.textContent = 'Moved cards'
  const closeBtn = document.createElement('button')
  closeBtn.type = 'button'
  closeBtn.className = 'zone-change-sidebar-close'
  closeBtn.textContent = '×'
  closeBtn.setAttribute('aria-label', 'Dismiss moved cards')
  closeBtn.addEventListener('click', () => {
    recentItems.length = 0
    render()
  })
  header.append(title, closeBtn)

  const list = document.createElement('div')
  list.className = 'zone-change-sidebar-list'
  root.append(header, list)
  document.body.append(root)

  function render(): void {
    cardPreview.clearWithin(list)
    root.hidden = recentItems.length === 0
    if (recentItems.length === 0) {
      list.replaceChildren()
      return
    }
    list.replaceChildren(...recentItems.map((entry) => {
      const row = document.createElement('div')
      row.className = 'zone-change-sidebar-item'
      row.title = `${entry.name} (${entry.summary}) — hold Ctrl to inspect`
      const img = document.createElement('img')
      img.src = sanitizeCardImageUrl(entry.imageUrl)
      img.alt = entry.name
      img.loading = 'lazy'
      img.draggable = false
      const meta = document.createElement('div')
      meta.className = 'zone-change-sidebar-meta'
      const nameEl = document.createElement('span')
      nameEl.className = 'zone-change-sidebar-name'
      nameEl.textContent = entry.name
      const subEl = document.createElement('span')
      subEl.className = 'zone-change-sidebar-sub'
      subEl.textContent = entry.summary
      meta.append(nameEl, subEl)
      row.append(img, meta)
      cardPreview.attach(
        row,
        entry.imageUrl,
        entry.name,
        () => buildCardInspectData(
          entry.cardRef as never,
          [],
          { turnNumber: 0, activeSeatId: 0 } as never,
          getSeatDisplayName,
          entry.summary,
        ),
      )
      return row
    }))
  }

  function snapshotPublicZones(seats: SeatSnapshot[]): Map<string, TrackedCardInfo> {
    const map = new Map<string, TrackedCardInfo>()
    for (const seat of seats) {
      const seatName = getSeatDisplayName(seat)
      for (const [zone, cards] of [
        ['battlefield', seat.battlefieldCards ?? []],
        ['graveyard', seat.graveyardCards ?? []],
        ['exile', seat.exileCards ?? []],
      ] as const) {
        for (const card of cards) {
          if (!card || typeof card.id !== 'string' || !card.name) continue
          if ((card as { isFlipped?: boolean }).isFlipped === true) continue
          if ((card as { isHidden?: boolean }).isHidden === true) continue
          map.set(card.id, {
            id: card.id,
            name: card.name,
            type_line: card.type_line ?? '',
            imageUrl: card.imageUrl ?? '',
            zone,
            seatId: seat.id,
            seatName,
            cardRef: card as unknown as Record<string, unknown>,
          })
        }
      }
    }
    return map
  }

  function observeSeats(seats: SeatSnapshot[], turnState: TurnState): void {
    const next = snapshotPublicZones(seats)
    if (prevByCardId === null || turnState.gameStarted !== true) {
      prevByCardId = next
      return
    }
    let changed = false
    for (const [id, prev] of prevByCardId.entries()) {
      const cur = next.get(id)
      // Only show cards that left a public zone for another public zone or left public view (e.g. graveyard -> hand).
      if (cur && cur.zone === prev.zone && cur.seatId === prev.seatId) continue
      if (prev.zone === 'battlefield' && !cur && /\bToken\b/i.test(prev.type_line)) continue
      const destLabel = cur ? cur.zone : 'hand / library'
      if (cur && prev.zone === 'battlefield' && cur.zone === 'graveyard') continue
      const summary = `${prev.zone} → ${destLabel} · ${prev.seatName}`
      const key = `${id}:${prev.zone}:${destLabel}`
      if (!recentItems.some((item) => item.key === key)) {
        recentItems.unshift({
          key,
          name: prev.name,
          type_line: prev.type_line,
          imageUrl: prev.imageUrl,
          summary,
          cardRef: prev.cardRef,
          seatName: prev.seatName,
        })
        while (recentItems.length > MAX_ITEMS) recentItems.pop()
        changed = true
      }
    }
    prevByCardId = next
    if (changed) render()
  }

  return {
    observeSeats,
    clear: () => {
      recentItems.length = 0
      prevByCardId = null
      render()
    },
    destroy: () => {
      cardPreview.clearWithin(list)
      root.remove()
    },
  }
}
