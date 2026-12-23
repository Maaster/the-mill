// Shared visual card target gallery tile helper for spell, ability, and modal target pickers.
// Reuses the `.combat-attacker-gallery` / `.combat-attacker-card` layout with Ctrl-zoom inspect.

import type { SeatSnapshot, TurnState } from '../models.ts'
import type { InspectableCard } from '../domain/card-inspect-model.ts'
import {
  attachCardViewPreview,
  createCardImageElement,
  formatCardStatsMeta,
  resolveCardImageUrl,
  type CardViewPreview,
} from './card-view.ts'

export type TargetGalleryPreview = CardViewPreview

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

  const imgUrl = resolveCardImageUrl(card)
  const img = createCardImageElement(doc, { imageUrl: imgUrl, alt: card.name })

  const caption = doc.createElement('span')
  caption.className = 'combat-attacker-caption'

  const nameEl = doc.createElement('span')
  nameEl.className = 'combat-attacker-name'
  nameEl.textContent = card.name

  const metaEl = doc.createElement('span')
  metaEl.className = 'combat-attacker-meta'
  metaEl.textContent = formatCardStatsMeta(card, { ownerLabel, maxKeywords: 2 })

  caption.append(nameEl, metaEl)
  tile.append(img, caption)
  tile.addEventListener('click', onSelect)
  if (onDoubleSelect) tile.addEventListener('dblclick', onDoubleSelect)

  attachCardViewPreview({
    element: tile,
    cardPreview,
    imageUrl: imgUrl,
    name: card.name,
    inspectCard: card,
    seats,
    turnState,
    getSeatDisplayName,
    zoneLabel,
  })

  return tile
}
