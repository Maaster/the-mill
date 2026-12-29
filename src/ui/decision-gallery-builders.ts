// Shared visual card, stack-spell, and player gallery option renderers (single-select & multi-select)
// for PromptDialog, ActivationDialog, and EffectDecision / pendingRulesChoice prompts.

import type { SeatSnapshot, TurnState } from '../models.ts'
import type { InspectableCard } from '../domain/card-inspect-model.ts'
import { findCardAcrossSeats, isStackObjectFaceDown } from '../domain/card-lookup.ts'
import {
  createPlayerTargetGalleryCheckboxTile,
  createPlayerTargetGalleryTile,
  createTargetGalleryCheckboxTile,
  createTargetGalleryTile,
  type TargetGalleryPreview,
} from './target-gallery.ts'

export type DialogGalleryContext = {
  getSeats: () => SeatSnapshot[]
  getTurnState: () => TurnState
  getSeatDisplayName: (seat: Pick<SeatSnapshot, 'id' | 'playerName'>) => string
  cardPreview?: TargetGalleryPreview
}

export type ResolvedGalleryEntry =
  | { kind: 'card'; card: InspectableCard; ownerSeat?: SeatSnapshot; zone?: string }
  | { kind: 'player'; seat: SeatSnapshot }

export function resolveGalleryTargetEntry(opts: {
  seats: readonly SeatSnapshot[]
  turnState?: TurnState
  cardId?: string
  seatId?: number
  stackObjectId?: string
  fallbackCard?: InspectableCard
  fallbackOwnerSeatId?: number
  fallbackZone?: string
  allowNumericSeatId?: boolean
}): ResolvedGalleryEntry | undefined {
  const {
    seats,
    turnState,
    cardId,
    seatId,
    stackObjectId,
    fallbackCard,
    fallbackOwnerSeatId,
    fallbackZone,
    allowNumericSeatId = false,
  } = opts

  if (Number.isSafeInteger(seatId)) {
    const targetSeat = seats.find((s) => s.id === seatId)
    if (targetSeat) return { kind: 'player', seat: targetSeat }
  }

  const rawId = cardId?.trim() ?? ''
  if (rawId.startsWith('seat:')) {
    const parsedSeatId = Number(rawId.slice('seat:'.length))
    const targetSeat = Number.isSafeInteger(parsedSeatId)
      ? seats.find((s) => s.id === parsedSeatId)
      : undefined
    if (targetSeat) return { kind: 'player', seat: targetSeat }
  }

  if (allowNumericSeatId && /^\d+$/.test(rawId)) {
    const parsedSeatId = Number(rawId)
    const targetSeat = seats.find((s) => s.id === parsedSeatId)
    if (targetSeat) return { kind: 'player', seat: targetSeat }
  }

  const lookupStackId = stackObjectId || (rawId.startsWith('stack:') ? rawId.slice('stack:'.length) : rawId)
  if (lookupStackId && turnState?.stack) {
    const stackItem = turnState.stack.find((item) => item.id === lookupStackId)
    if (stackItem) {
      const controllerSeat = seats.find((s) => s.id === stackItem.controllerSeatId)
      const faceDownHidden = isStackObjectFaceDown(stackItem) && !controllerSeat?.isMine
      if (faceDownHidden) {
        return {
          kind: 'card',
          card: {
            id: stackItem.id,
            name: 'Face-down spell',
            type_line: 'Creature',
            imageUrl: '/card-back.webp',
            isFlipped: true,
            power: '2',
            toughness: '2',
          },
          ownerSeat: controllerSeat,
          zone: 'stack',
        }
      }
      if (stackItem.cardSnapshot) {
        return {
          kind: 'card',
          card: stackItem.cardSnapshot,
          ownerSeat: controllerSeat,
          zone: 'stack',
        }
      }
    }
  }

  const normalizedCardId = rawId.replace(/^(?:card|library|graveyard|hand|exile|sideboard|lesson|return):/i, '')
  if (normalizedCardId && seats.length > 0) {
    const found = findCardAcrossSeats(seats, normalizedCardId)
    if (found) {
      const cardObj = found.card as InspectableCard & { isFlipped?: boolean; faceDownIdentityVisible?: boolean }
      if (cardObj.isFlipped === true && cardObj.faceDownIdentityVisible !== true) {
        const isExileZone = found.zone === 'exile'
        const sanitizedFaceDown: InspectableCard = {
          id: cardObj.id,
          name: isExileZone ? 'Face-down card' : 'Face-down creature',
          type_line: isExileZone ? '' : (cardObj.type_line || 'Creature'),
          imageUrl: '/card-back.webp',
          isFlipped: true,
          ...(isExileZone ? {} : {
            power: cardObj.power ?? '2',
            toughness: cardObj.toughness ?? '2',
            ...(typeof cardObj.derivedPower === 'number' ? { derivedPower: cardObj.derivedPower } : {}),
            ...(typeof cardObj.derivedToughness === 'number' ? { derivedToughness: cardObj.derivedToughness } : {}),
            ...(Array.isArray(cardObj.keywords) ? { keywords: cardObj.keywords } : {}),
            ...(Array.isArray(cardObj.activeEffects) ? { activeEffects: cardObj.activeEffects } : {}),
            ...(typeof cardObj.plusOneCounters === 'number' ? { plusOneCounters: cardObj.plusOneCounters } : {}),
            ...(typeof cardObj.minusOneCounters === 'number' ? { minusOneCounters: cardObj.minusOneCounters } : {}),
            ...(cardObj.counters ? { counters: cardObj.counters } : {}),
          }),
        }
        return {
          kind: 'card',
          card: sanitizedFaceDown,
          ownerSeat: found.seat,
          zone: found.zone,
        }
      }
      return {
        kind: 'card',
        card: found.card,
        ownerSeat: found.seat,
        zone: found.zone,
      }
    }
  }

  if (fallbackCard && fallbackCard.imageUrl) {
    const ownerId = fallbackOwnerSeatId ?? fallbackCard.ownerSeatId
    const ownerSeat = Number.isSafeInteger(ownerId) ? seats.find((s) => s.id === ownerId) : undefined
    return {
      kind: 'card',
      card: fallbackCard,
      ownerSeat,
      zone: fallbackZone,
    }
  }

  return undefined
}

export function buildSingleSelectGalleryNodes(opts: {
  doc: Document
  dialog: HTMLDialogElement
  labels: readonly string[]
  optionCardIds?: readonly (string | undefined)[]
  optionSeatIds?: readonly (number | undefined)[]
  optionStackObjectIds?: readonly (string | undefined)[]
  optionCards?: readonly (InspectableCard | undefined)[]
  optionZones?: readonly (string | undefined)[]
  noneLabel?: string
  galleryContext?: DialogGalleryContext
  testIds?: boolean
  searchMode?: boolean
  onSelect: (index: number) => void
}): HTMLElement[] {
  const {
    doc,
    dialog,
    labels,
    optionCardIds,
    optionSeatIds,
    optionStackObjectIds,
    optionCards,
    optionZones,
    noneLabel,
    galleryContext,
    testIds,
    searchMode = false,
    onSelect,
  } = opts
  const seats = galleryContext?.getSeats() ?? []
  const turnState = galleryContext?.getTurnState()
  const getSeatDisplayName = galleryContext?.getSeatDisplayName
  const cardPreview = galleryContext?.cardPreview

  const resolved = labels.map((_, index) => resolveGalleryTargetEntry({
    seats,
    turnState,
    cardId: optionCardIds?.[index],
    seatId: optionSeatIds?.[index],
    stackObjectId: optionStackObjectIds?.[index],
    fallbackCard: optionCards?.[index],
    fallbackZone: optionZones?.[index],
  }))

  const distinctSearchZones = searchMode
    ? new Set(resolved.map((entry) => (entry?.kind === 'card' ? entry.zone : undefined)).filter(Boolean)).size > 1
    : false
  const hasGallery = resolved.some((entry) => entry !== undefined)
  dialog.classList.toggle('is-blocker-gallery', hasGallery)

  const galleryTiles: HTMLButtonElement[] = []
  const actionButtons: HTMLButtonElement[] = []

  labels.forEach((label, index) => {
    const entry = resolved[index]
    if (hasGallery && entry) {
      const tile = entry.kind === 'player'
        ? createPlayerTargetGalleryTile({
          doc,
          seat: entry.seat,
          displayName: getSeatDisplayName ? getSeatDisplayName(entry.seat) : (entry.seat.playerName ?? `Player ${entry.seat.id}`),
          ariaLabel: label,
          onSelect: () => onSelect(index),
          cardPreview,
          seats,
          turnState,
          getSeatDisplayName,
        })
        : createTargetGalleryTile({
          doc,
          card: entry.card,
          ownerLabel: entry.ownerSeat && getSeatDisplayName ? getSeatDisplayName(entry.ownerSeat) : undefined,
          ariaLabel: label,
          onSelect: () => onSelect(index),
          cardPreview,
          seats,
          turnState,
          getSeatDisplayName,
          zoneLabel: entry.zone,
          searchMode,
          showZoneInSearch: distinctSearchZones,
        })
      if (testIds) {
        tile.dataset.testid = 'prompt-option'
        tile.dataset.optionIndex = String(index)
      }
      galleryTiles.push(tile)
    } else {
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.className = 'rules-cast-target'
      if (testIds) {
        btn.dataset.testid = 'prompt-option'
        btn.dataset.optionIndex = String(index)
      }
      btn.textContent = label
      btn.addEventListener('click', () => onSelect(index))
      actionButtons.push(btn)
    }
  })

  if (noneLabel !== undefined) {
    const noneBtn = doc.createElement('button')
    noneBtn.type = 'button'
    noneBtn.className = 'rules-cast-target'
    if (testIds) noneBtn.dataset.testid = 'prompt-option-none'
    noneBtn.textContent = noneLabel
    noneBtn.addEventListener('click', () => onSelect(-1))
    actionButtons.push(noneBtn)
  }

  if (!hasGallery) {
    const list = doc.createElement('div')
    list.className = 'rules-cast-targets'
    list.append(...actionButtons)
    return [list]
  }

  const out: HTMLElement[] = []
  if (galleryTiles.length > 0) {
    const gallery = doc.createElement('div')
    gallery.className = 'combat-attacker-gallery'
    gallery.setAttribute('role', 'group')
    gallery.setAttribute('aria-label', 'Target options (hold Ctrl to inspect)')
    gallery.append(...galleryTiles)
    out.push(gallery)
  }
  if (actionButtons.length > 0) {
    const row = doc.createElement('div')
    row.className = 'target-gallery-actions'
    row.append(...actionButtons)
    out.push(row)
  }
  return out
}

export function buildMultiSelectGalleryNodes(opts: {
  doc: Document
  dialog: HTMLDialogElement
  labels: readonly string[]
  optionCardIds?: readonly (string | undefined)[]
  optionSeatIds?: readonly (number | undefined)[]
  optionStackObjectIds?: readonly (string | undefined)[]
  optionCards?: readonly (InspectableCard | undefined)[]
  optionZones?: readonly (string | undefined)[]
  galleryContext?: DialogGalleryContext
  searchMode?: boolean
  onChange: () => void
}): { nodes: HTMLElement[]; boxes: HTMLInputElement[] } {
  const {
    doc,
    dialog,
    labels,
    optionCardIds,
    optionSeatIds,
    optionStackObjectIds,
    optionCards,
    optionZones,
    galleryContext,
    searchMode = false,
    onChange,
  } = opts
  const seats = galleryContext?.getSeats() ?? []
  const turnState = galleryContext?.getTurnState()
  const getSeatDisplayName = galleryContext?.getSeatDisplayName
  const cardPreview = galleryContext?.cardPreview

  const resolved = labels.map((_, index) => resolveGalleryTargetEntry({
    seats,
    turnState,
    cardId: optionCardIds?.[index],
    seatId: optionSeatIds?.[index],
    stackObjectId: optionStackObjectIds?.[index],
    fallbackCard: optionCards?.[index],
    fallbackZone: optionZones?.[index],
  }))

  const distinctSearchZones = searchMode
    ? new Set(resolved.map((entry) => (entry?.kind === 'card' ? entry.zone : undefined)).filter(Boolean)).size > 1
    : false
  const hasGallery = resolved.some((entry) => entry !== undefined)
  dialog.classList.toggle('is-blocker-gallery', hasGallery)

  const boxes: HTMLInputElement[] = []
  const galleryTiles: HTMLElement[] = []
  const checkboxRows: HTMLElement[] = []

  labels.forEach((label, index) => {
    const entry = resolved[index]
    const input = doc.createElement('input')
    input.type = 'checkbox'
    input.value = String(index)
    boxes.push(input)

    if (hasGallery && entry) {
      const tile = entry.kind === 'player'
        ? createPlayerTargetGalleryCheckboxTile({
          doc,
          input,
          seat: entry.seat,
          displayName: getSeatDisplayName ? getSeatDisplayName(entry.seat) : (entry.seat.playerName ?? `Player ${entry.seat.id}`),
          ariaLabel: label,
          onToggle: onChange,
          cardPreview,
          seats,
          turnState,
          getSeatDisplayName,
        })
        : createTargetGalleryCheckboxTile({
          doc,
          input,
          card: entry.card,
          ownerLabel: entry.ownerSeat && getSeatDisplayName ? getSeatDisplayName(entry.ownerSeat) : undefined,
          ariaLabel: label,
          onToggle: onChange,
          cardPreview,
          seats,
          turnState,
          getSeatDisplayName,
          zoneLabel: entry.zone,
          searchMode,
          showZoneInSearch: distinctSearchZones,
        })
      galleryTiles.push(tile)
    } else {
      const row = doc.createElement('label')
      row.className = 'rules-activate-option'
      input.addEventListener('change', onChange)
      row.append(input, doc.createTextNode(label))
      checkboxRows.push(row)
    }
  })

  if (!hasGallery) {
    return { nodes: checkboxRows, boxes }
  }

  const nodes: HTMLElement[] = []
  if (galleryTiles.length > 0) {
    const gallery = doc.createElement('div')
    gallery.className = 'combat-attacker-gallery'
    gallery.setAttribute('role', 'group')
    gallery.setAttribute('aria-label', 'Selectable targets (click to toggle, hold Ctrl to inspect)')
    gallery.append(...galleryTiles)
    nodes.push(gallery)
  }
  if (checkboxRows.length > 0) {
    const extra = doc.createElement('div')
    extra.className = 'target-gallery-actions'
    extra.append(...checkboxRows)
    nodes.push(extra)
  }
  return { nodes, boxes }
}

export type DecisionGalleryOption = {
  value: string
  label: string
  imageUrl?: string
  cardName?: string
  cardSnapshot?: InspectableCard
  seatId?: number
  zone?: string
}

export function tryRenderDecisionSingleSelectGallery(opts: {
  options: readonly DecisionGalleryOption[]
  disabled: boolean
  onChooseValue: (value: string) => void
  makeTextButton: (label: string, onClick: () => void) => HTMLElement
  galleryContext?: DialogGalleryContext
  allowNumericSeatId?: boolean
  searchMode?: boolean
}): HTMLElement[] | null {
  const {
    options,
    disabled,
    onChooseValue,
    makeTextButton,
    galleryContext,
    allowNumericSeatId = false,
    searchMode = false,
  } = opts
  const seats = galleryContext?.getSeats() ?? []
  const turnState = galleryContext?.getTurnState()
  const getSeatDisplayName = galleryContext?.getSeatDisplayName
  const resolved = options.map((option) => resolveGalleryTargetEntry({
    seats,
    turnState,
    cardId: option.value,
    fallbackCard: option.cardSnapshot ?? (option.imageUrl
      ? {
        id: option.value,
        name: option.cardName ?? option.label,
        type_line: '',
        imageUrl: option.imageUrl,
      }
      : undefined),
    fallbackOwnerSeatId: option.seatId,
    fallbackZone: option.zone,
    allowNumericSeatId,
  }))
  if (!resolved.some((entry) => entry !== undefined)) return null

  const distinctSearchZones = searchMode
    ? new Set(resolved.map((entry) => (entry?.kind === 'card' ? entry.zone : undefined)).filter(Boolean)).size > 1
    : false
  const galleryTiles: HTMLButtonElement[] = []
  const textButtons: HTMLElement[] = []
  options.forEach((option, index) => {
    const entry = resolved[index]
    if (entry) {
      const tile = entry.kind === 'player'
        ? createPlayerTargetGalleryTile({
          doc: document,
          seat: entry.seat,
          displayName: getSeatDisplayName ? getSeatDisplayName(entry.seat) : (entry.seat.playerName ?? `Player ${entry.seat.id}`),
          ariaLabel: option.label,
          onSelect: () => {
            if (!disabled) onChooseValue(option.value)
          },
          cardPreview: galleryContext?.cardPreview,
          seats,
          turnState,
          getSeatDisplayName,
        })
        : createTargetGalleryTile({
          doc: document,
          card: entry.card,
          ownerLabel: entry.ownerSeat && getSeatDisplayName ? getSeatDisplayName(entry.ownerSeat) : undefined,
          ariaLabel: option.label,
          onSelect: () => {
            if (!disabled) onChooseValue(option.value)
          },
          cardPreview: galleryContext?.cardPreview,
          seats,
          turnState,
          getSeatDisplayName,
          zoneLabel: entry.zone,
          searchMode,
          showZoneInSearch: distinctSearchZones,
        })
      tile.disabled = disabled
      galleryTiles.push(tile)
    } else {
      textButtons.push(makeTextButton(option.label, () => onChooseValue(option.value)))
    }
  })
  const out: HTMLElement[] = []
  if (galleryTiles.length > 0) {
    const gallery = document.createElement('div')
    gallery.className = 'combat-attacker-gallery'
    gallery.setAttribute('role', 'group')
    gallery.setAttribute('aria-label', 'Target options (hold Ctrl to inspect)')
    gallery.append(...galleryTiles)
    out.push(gallery)
  }
  if (textButtons.length > 0) {
    const row = document.createElement('div')
    row.className = 'target-gallery-actions'
    row.append(...textButtons)
    out.push(row)
  }
  return out
}

export function tryRenderDecisionMultiSelectGallery(opts: {
  options: readonly DecisionGalleryOption[]
  max: number
  disabled: boolean
  selected: Set<string>
  refresh: () => void
  confirmButton: HTMLElement
  makeTextToggle: (option: DecisionGalleryOption) => HTMLElement
  galleryContext?: DialogGalleryContext
  allowNumericSeatId?: boolean
  searchMode?: boolean
}): HTMLElement[] | null {
  const {
    options,
    max,
    disabled,
    selected,
    refresh,
    confirmButton,
    makeTextToggle,
    galleryContext,
    allowNumericSeatId = false,
    searchMode = false,
  } = opts
  const seats = galleryContext?.getSeats() ?? []
  const turnState = galleryContext?.getTurnState()
  const getSeatDisplayName = galleryContext?.getSeatDisplayName
  const resolved = options.map((option) => resolveGalleryTargetEntry({
    seats,
    turnState,
    cardId: option.value,
    fallbackCard: option.cardSnapshot ?? (option.imageUrl
      ? {
        id: option.value,
        name: option.cardName ?? option.label,
        type_line: '',
        imageUrl: option.imageUrl,
      }
      : undefined),
    fallbackOwnerSeatId: option.seatId,
    fallbackZone: option.zone,
    allowNumericSeatId,
  }))
  if (!resolved.some((entry) => entry !== undefined)) return null

  const distinctSearchZones = searchMode
    ? new Set(resolved.map((entry) => (entry?.kind === 'card' ? entry.zone : undefined)).filter(Boolean)).size > 1
    : false
  const galleryTiles: HTMLButtonElement[] = []
  const textToggles: HTMLElement[] = []
  options.forEach((option, index) => {
    const entry = resolved[index]
    if (entry) {
      const onSelect = () => {
        if (disabled) return
        if (selected.has(option.value)) selected.delete(option.value)
        else if (selected.size < max) selected.add(option.value)
        const isSelected = selected.has(option.value)
        tile.classList.toggle('is-selected', isSelected)
        tile.setAttribute('aria-pressed', String(isSelected))
        refresh()
      }
      const tile = entry.kind === 'player'
        ? createPlayerTargetGalleryTile({
          doc: document,
          seat: entry.seat,
          displayName: getSeatDisplayName ? getSeatDisplayName(entry.seat) : (entry.seat.playerName ?? `Player ${entry.seat.id}`),
          ariaLabel: option.label,
          selected: selected.has(option.value),
          onSelect,
          cardPreview: galleryContext?.cardPreview,
          seats,
          turnState,
          getSeatDisplayName,
        })
        : createTargetGalleryTile({
          doc: document,
          card: entry.card,
          ownerLabel: entry.ownerSeat && getSeatDisplayName ? getSeatDisplayName(entry.ownerSeat) : undefined,
          ariaLabel: option.label,
          selected: selected.has(option.value),
          onSelect,
          cardPreview: galleryContext?.cardPreview,
          seats,
          turnState,
          getSeatDisplayName,
          zoneLabel: entry.zone,
          searchMode,
          showZoneInSearch: distinctSearchZones,
        })
      tile.disabled = disabled
      tile.setAttribute('aria-pressed', String(selected.has(option.value)))
      galleryTiles.push(tile)
    } else {
      textToggles.push(makeTextToggle(option))
    }
  })
  refresh()
  const gallery = document.createElement('div')
  gallery.className = 'combat-attacker-gallery'
  gallery.setAttribute('role', 'group')
  gallery.setAttribute('aria-label', 'Selectable targets (hold Ctrl to inspect)')
  gallery.append(...galleryTiles)
  const actions = document.createElement('div')
  actions.className = 'target-gallery-actions'
  actions.append(...textToggles, confirmButton)
  return [gallery, actions]
}
