// Shared visual card target gallery tile helper for spell, ability, and modal target pickers.
// Reuses the `.combat-attacker-gallery` / `.combat-attacker-card` layout with Ctrl-zoom inspect.

import type { SeatSnapshot, TurnState } from '../models.ts'
import { sanitizeCardImageUrl } from '../domain/card-lookup.ts'
import { buildCardInspectData, type CardInspectData, type InspectableCard } from '../domain/card-inspect-model.ts'

export type TargetGalleryPreview = {
  attach(
    element: HTMLElement,
    imageUrl: string,
    name: string,
    getInspectData?: () => CardInspectData | null,
  ): void
  clearWithin(container: HTMLElement): void
}

export function createTargetGalleryTile(opts: {
  doc: Document
  card: InspectableCard
  ownerLabel?: string
  ariaLabel?: string
  selected?: boolean
  onSelect: () => void
  onDoubleSelect?: () => void
  cardPreview?: TargetGalleryPreview
  seats?: SeatSnapshot[]
  turnState?: TurnState
  getSeatDisplayName?: (seat: Pick<SeatSnapshot, 'id' | 'playerName'>) => string
  zoneLabel?: string
}): HTMLButtonElement {
  const {
    doc,
    card,
    ownerLabel,
    ariaLabel,
    selected = false,
    onSelect,
    onDoubleSelect,
    cardPreview,
    seats,
    turnState,
    getSeatDisplayName,
    zoneLabel,
  } = opts

  const tile = doc.createElement('button')
  tile.type = 'button'
  tile.className = `rules-cast-target combat-attacker-card target-gallery-card${selected ? ' is-selected' : ''}`
  tile.dataset.targetCardId = card.id
  tile.setAttribute('aria-label', ariaLabel ?? card.name)
  if (selected) tile.setAttribute('aria-selected', 'true')

  const imgUrl = card.isTransformed && card.backImageUrl ? card.backImageUrl : card.imageUrl
  const img = doc.createElement('img')
  img.src = sanitizeCardImageUrl(imgUrl)
  img.alt = card.name
  img.draggable = false

  const caption = doc.createElement('span')
  caption.className = 'combat-attacker-caption'

  const nameEl = doc.createElement('span')
  nameEl.className = 'combat-attacker-name'
  nameEl.textContent = card.name

  const statsText = (card.power !== undefined || card.toughness !== undefined)
    ? `${card.power ?? '?'}/${card.toughness ?? '?'}`
    : (card.loyalty !== undefined ? `Loyalty ${card.loyalty}` : '')
  const kwText = (card.keywords ?? []).slice(0, 2).join(', ')
  const metaParts = [statsText, kwText, ownerLabel].filter(Boolean)
  const metaEl = doc.createElement('span')
  metaEl.className = 'combat-attacker-meta'
  metaEl.textContent = metaParts.join(' · ') || card.type_line || ''

  caption.append(nameEl, metaEl)
  tile.append(img, caption)
  tile.addEventListener('click', onSelect)
  if (onDoubleSelect) tile.addEventListener('dblclick', onDoubleSelect)

  if (cardPreview && imgUrl) {
    cardPreview.attach(
      tile,
      imgUrl,
      card.name,
      seats && turnState && getSeatDisplayName
        ? () => buildCardInspectData(card, seats, turnState, getSeatDisplayName, zoneLabel)
        : undefined,
    )
  }

  return tile
}
