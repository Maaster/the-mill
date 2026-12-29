// Shared visual card & player target gallery tile helpers for targeting, decision, and search dialogs.
// Reuses the `.combat-attacker-gallery` / `.combat-attacker-card` layout with Ctrl-zoom inspect.

import type { SeatSnapshot, TurnState } from '../models.ts'
import type { InspectableCard } from '../domain/card-inspect-model.ts'
import { players } from '../domain/card-lookup.ts'
import {
  attachCardViewPreview,
  createCardImageElement,
  formatCardStatsMeta,
  resolveCardImageUrl,
  type CardViewPreview,
} from './card-view.ts'

export type TargetGalleryPreview = CardViewPreview

function buildCardTileCaption(
  doc: Document,
  card: InspectableCard,
  opts: {
    ownerLabel?: string
    zoneLabel?: string
    searchMode?: boolean
    showZoneInSearch?: boolean
  },
): HTMLSpanElement {
  const { ownerLabel, zoneLabel, searchMode = false, showZoneInSearch = false } = opts
  const caption = doc.createElement('span')
  caption.className = 'combat-attacker-caption'

  const nameEl = doc.createElement('span')
  nameEl.className = 'combat-attacker-name'
  nameEl.textContent = card.name
  caption.append(nameEl)

  if (searchMode) {
    if (showZoneInSearch && zoneLabel) {
      const zoneEl = doc.createElement('span')
      zoneEl.className = 'combat-attacker-meta'
      zoneEl.textContent = zoneLabel
      caption.append(zoneEl)
    }
    return caption
  }

  const ownerAndZone = [ownerLabel, zoneLabel && zoneLabel !== 'battlefield' ? zoneLabel : undefined]
    .filter(Boolean)
    .join(' · ')
  if (ownerAndZone) {
    const ownerEl = doc.createElement('span')
    ownerEl.className = 'combat-attacker-owner'
    ownerEl.textContent = ownerAndZone
    caption.append(ownerEl)
  }

  const statsMeta = formatCardStatsMeta(card, { maxKeywords: 2 })
  if (statsMeta) {
    const metaEl = doc.createElement('span')
    metaEl.className = 'combat-attacker-meta'
    metaEl.textContent = statsMeta
    caption.append(metaEl)
  }

  return caption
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
  searchMode?: boolean
  showZoneInSearch?: boolean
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
    searchMode = false,
    showZoneInSearch = false,
  } = opts

  const tile = doc.createElement('button')
  tile.type = 'button'
  tile.className = `rules-cast-target combat-attacker-card target-gallery-card${searchMode ? ' is-search-tile' : ''}${selected ? ' is-selected' : ''}`
  tile.dataset.targetCardId = card.id
  tile.setAttribute('aria-label', ariaLabel ?? card.name)
  if (selected) tile.setAttribute('aria-selected', 'true')

  const imgUrl = resolveCardImageUrl(card)
  const img = createCardImageElement(doc, { imageUrl: imgUrl, alt: card.name })
  const caption = buildCardTileCaption(doc, card, {
    ownerLabel,
    zoneLabel,
    searchMode,
    showZoneInSearch,
  })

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
  searchMode?: boolean
  showZoneInSearch?: boolean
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
    searchMode = false,
    showZoneInSearch = false,
  } = opts

  const tile = doc.createElement('label')
  tile.className = `rules-cast-target combat-attacker-card target-gallery-card${searchMode ? ' is-search-tile' : ''}${input.checked ? ' is-selected' : ''}`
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
  const caption = buildCardTileCaption(doc, card, {
    ownerLabel,
    zoneLabel,
    searchMode,
    showZoneInSearch,
  })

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

function resolveSeatRepresentativeCommander(seat: SeatSnapshot): InspectableCard | null {
  if (seat.commanderCard && seat.commanderCard.imageUrl && seat.commanderCard.imageUrl !== '/card-back.webp') {
    return seat.commanderCard
  }
  const bfCommander = (seat.battlefieldCards ?? []).find(
    (card) => card.isCommander && !card.isFlipped && card.imageUrl && card.imageUrl !== '/card-back.webp',
  )
  if (bfCommander) return bfCommander
  return null
}

function buildPlayerVisualAndCaption(
  doc: Document,
  seat: SeatSnapshot,
  displayName: string,
): { artEl: HTMLElement; captionEl: HTMLSpanElement; commander: InspectableCard | null } {
  const commander = resolveSeatRepresentativeCommander(seat)
  const artWrap = doc.createElement('span')
  const seatColor = players[(seat.id - 1) % players.length]?.color ?? 'gold'
  artWrap.className = 'player-target-art-wrap'
  artWrap.dataset.seatColor = seatColor

  if (commander) {
    const imgUrl = resolveCardImageUrl(commander)
    const img = createCardImageElement(doc, { imageUrl: imgUrl, alt: displayName })
    artWrap.append(img)
  } else {
    artWrap.classList.add('player-target-emblem')
    const initials = doc.createElement('span')
    initials.className = 'player-target-initials'
    const words = displayName.trim().split(/\s+/).filter(Boolean)
    initials.textContent = (words.length >= 2
      ? `${words[0]![0] ?? ''}${words[1]![0] ?? ''}`
      : displayName.slice(0, 2)
    ).toUpperCase() || `P${seat.id}`
    artWrap.append(initials)
  }

  const badge = doc.createElement('span')
  badge.className = 'player-target-badge'
  badge.textContent = 'PLAYER'
  const lifePill = doc.createElement('span')
  lifePill.className = 'player-target-life-pill'
  lifePill.textContent = `${seat.lifeTotal} life`
  artWrap.append(badge, lifePill)

  const caption = doc.createElement('span')
  caption.className = 'combat-attacker-caption'
  const nameEl = doc.createElement('span')
  nameEl.className = 'combat-attacker-name'
  nameEl.textContent = displayName
  const ownerEl = doc.createElement('span')
  ownerEl.className = 'combat-attacker-owner'
  ownerEl.textContent = `Player · ${seat.lifeTotal} life`
  caption.append(nameEl, ownerEl)

  return { artEl: artWrap, captionEl: caption, commander }
}

export function createPlayerTargetGalleryTile(opts: {
  doc: Document
  seat: SeatSnapshot
  displayName: string
  ariaLabel?: string
  selected?: boolean
  onSelect: () => void
  cardPreview?: TargetGalleryPreview
  seats?: SeatSnapshot[]
  turnState?: TurnState
  getSeatDisplayName?: (seat: Pick<SeatSnapshot, 'id' | 'playerName'>) => string
}): HTMLButtonElement {
  const {
    doc,
    seat,
    displayName,
    ariaLabel,
    selected = false,
    onSelect,
    cardPreview,
    seats,
    turnState,
    getSeatDisplayName,
  } = opts

  const tile = doc.createElement('button')
  tile.type = 'button'
  tile.className = `rules-cast-target combat-attacker-card target-gallery-card player-target-card${selected ? ' is-selected' : ''}`
  tile.dataset.targetSeatId = String(seat.id)
  tile.setAttribute('aria-label', ariaLabel ?? displayName)
  if (selected) tile.setAttribute('aria-selected', 'true')

  const { artEl, captionEl, commander } = buildPlayerVisualAndCaption(doc, seat, displayName)
  tile.append(artEl, captionEl)
  tile.addEventListener('click', onSelect)

  if (commander) {
    const imgUrl = resolveCardImageUrl(commander)
    attachCardViewPreview({
      element: tile,
      cardPreview,
      imageUrl: imgUrl,
      name: commander.name,
      inspectCard: commander,
      seats,
      turnState,
      getSeatDisplayName,
      zoneLabel: `${displayName}'s Commander`,
    })
  }

  return tile
}

export function createPlayerTargetGalleryCheckboxTile(opts: {
  doc: Document
  input: HTMLInputElement
  seat: SeatSnapshot
  displayName: string
  ariaLabel?: string
  onToggle: () => void
  cardPreview?: TargetGalleryPreview
  seats?: SeatSnapshot[]
  turnState?: TurnState
  getSeatDisplayName?: (seat: Pick<SeatSnapshot, 'id' | 'playerName'>) => string
}): HTMLLabelElement {
  const {
    doc,
    input,
    seat,
    displayName,
    ariaLabel,
    onToggle,
    cardPreview,
    seats,
    turnState,
    getSeatDisplayName,
  } = opts

  const tile = doc.createElement('label')
  tile.className = `rules-cast-target combat-attacker-card target-gallery-card player-target-card${input.checked ? ' is-selected' : ''}`
  tile.dataset.targetSeatId = String(seat.id)

  input.className = 'gallery-tile-checkbox'
  input.setAttribute('aria-label', ariaLabel ?? displayName)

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

  const { artEl, captionEl, commander } = buildPlayerVisualAndCaption(doc, seat, displayName)
  tile.append(input, artEl, captionEl)

  if (commander) {
    const imgUrl = resolveCardImageUrl(commander)
    attachCardViewPreview({
      element: tile,
      cardPreview,
      imageUrl: imgUrl,
      name: commander.name,
      inspectCard: commander,
      seats,
      turnState,
      getSeatDisplayName,
      zoneLabel: `${displayName}'s Commander`,
    })
  }

  return tile
}
