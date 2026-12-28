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

  const metaOwner = [ownerLabel, zoneLabel && zoneLabel !== 'battlefield' ? zoneLabel : undefined]
    .filter(Boolean)
    .join(' · ') || undefined
  const metaEl = doc.createElement('span')
  metaEl.className = 'combat-attacker-meta'
  metaEl.textContent = formatCardStatsMeta(card, { ownerLabel: metaOwner, maxKeywords: 2 })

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

export function createTargetGalleryCheckboxTile(opts: {
  doc: Document
  input: HTMLInputElement
  card: InspectableCard
  ownerLabel?: string
  ariaLabel?: string
  onToggle: () => void
  cardPreview?: TargetGalleryPreview
  seats?: SeatSnapshot[]
  turnState?: TurnState
  getSeatDisplayName?: (seat: Pick<SeatSnapshot, 'id' | 'playerName'>) => string
  zoneLabel?: string
}): HTMLLabelElement {
  const {
    doc,
    input,
    card,
    ownerLabel,
    ariaLabel,
    onToggle,
    cardPreview,
    seats,
    turnState,
    getSeatDisplayName,
    zoneLabel,
  } = opts

  const tile = doc.createElement('label')
  tile.className = `rules-cast-target combat-attacker-card target-gallery-card${input.checked ? ' is-selected' : ''}`
  tile.dataset.targetCardId = card.id

  input.className = 'gallery-tile-checkbox'
  input.setAttribute('aria-label', ariaLabel ?? card.name)

  const syncVisualState = () => {
    tile.classList.toggle('is-selected', input.checked)
    if (input.checked) tile.setAttribute('aria-selected', 'true')
    else tile.removeAttribute('aria-selected')
  }
  syncVisualState()
  input.addEventListener('change', () => {
    syncVisualState()
    onToggle()
  })

  const imgUrl = resolveCardImageUrl(card)
  const img = createCardImageElement(doc, { imageUrl: imgUrl, alt: card.name })

  const caption = doc.createElement('span')
  caption.className = 'combat-attacker-caption'

  const nameEl = doc.createElement('span')
  nameEl.className = 'combat-attacker-name'
  nameEl.textContent = card.name

  const metaOwner = [ownerLabel, zoneLabel && zoneLabel !== 'battlefield' ? zoneLabel : undefined]
    .filter(Boolean)
    .join(' · ') || undefined
  const metaEl = doc.createElement('span')
  metaEl.className = 'combat-attacker-meta'
  metaEl.textContent = formatCardStatsMeta(card, { ownerLabel: metaOwner, maxKeywords: 2 })

  caption.append(nameEl, metaEl)
  tile.append(input, img, caption)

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
