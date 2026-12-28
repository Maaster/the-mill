// Shared unified decision/targeting dialog chrome:
// 1. Temporary "Hide" button + floating "Show Prompt" restore bar so players can
//    dismiss the modal backdrop to inspect the battlefield, graveyards, and log mid-choice.
// 2. Shared visual card-gallery option renderers (single-select & multi-select) for
//    PromptDialog, ActivationDialog, and EffectDecision / pendingRulesChoice prompts.

import type { SeatSnapshot, TurnState } from '../models.ts'
import { findCardAcrossSeats } from '../domain/card-lookup.ts'
import { createTargetGalleryTile, type TargetGalleryPreview } from './target-gallery.ts'

export type DialogGalleryContext = {
  getSeats: () => SeatSnapshot[]
  getTurnState: () => TurnState
  getSeatDisplayName: (seat: Pick<SeatSnapshot, 'id' | 'playerName'>) => string
  cardPreview?: TargetGalleryPreview
}

type RestoreBarState = {
  bar: HTMLElement
  labelEl: HTMLElement
  restoreBtn: HTMLButtonElement
  activeDialog: HTMLDialogElement | null
  onRestore: (() => void) | null
  onSupersede: (() => void) | null
}

const restoreBarsByDoc = new WeakMap<Document, RestoreBarState>()

function getOrCreateRestoreBar(doc: Document): RestoreBarState {
  const existing = restoreBarsByDoc.get(doc)
  if (existing && existing.bar.isConnected) return existing

  const bar = doc.createElement('div')
  bar.className = 'hidden-decision-restore-bar'
  bar.dataset.testid = 'restore-hidden-dialog'
  bar.hidden = true

  const labelEl = doc.createElement('span')
  labelEl.className = 'hidden-decision-restore-label'

  const restoreBtn = doc.createElement('button')
  restoreBtn.type = 'button'
  restoreBtn.className = 'load-card-button hidden-decision-restore-button'
  restoreBtn.dataset.testid = 'restore-hidden-dialog-button'
  restoreBtn.textContent = 'Show Prompt'

  bar.append(labelEl, restoreBtn)
  doc.body.append(bar)

  const state: RestoreBarState = {
    bar,
    labelEl,
    restoreBtn,
    activeDialog: null,
    onRestore: null,
    onSupersede: null,
  }

  restoreBtn.addEventListener('click', () => {
    const dlg = state.activeDialog
    const cb = state.onRestore
    state.activeDialog = null
    state.onRestore = null
    state.onSupersede = null
    bar.hidden = true
    if (dlg) {
      delete dlg.dataset.temporarilyHidden
      if (!dlg.open) {
        if (typeof dlg.showModal === 'function') dlg.showModal()
        else dlg.setAttribute('open', '')
      }
    }
    cb?.()
  })

  restoreBarsByDoc.set(doc, state)
  return state
}

export function dismissTemporarilyHiddenDialogs(
  doc: Document,
  exceptDialog?: HTMLDialogElement | null,
): void {
  const state = restoreBarsByDoc.get(doc)
  if (state && state.activeDialog && state.activeDialog !== exceptDialog) {
    const prevDialog = state.activeDialog
    const prevOnSupersede = state.onSupersede
    state.activeDialog = null
    state.onRestore = null
    state.onSupersede = null
    state.bar.hidden = true
    delete prevDialog.dataset.temporarilyHidden
    prevOnSupersede?.()
  }
}

export type DialogHideHandle = {
  hideButton: HTMLButtonElement
  hide: () => void
  restore: () => void
  clearHidden: () => void
  supersedeOthers: () => void
  isTemporarilyHidden: () => boolean
}

export function attachDialogHideControl(
  doc: Document,
  dialog: HTMLDialogElement,
  getTitle: () => string,
  opts?: {
    existingButton?: HTMLButtonElement | null
    cardPreview?: Pick<TargetGalleryPreview, 'clearWithin'>
    onSupersede?: () => void
  },
): DialogHideHandle {
  dialog.classList.add('unified-decision-dialog')
  const hideButton = opts?.existingButton ?? doc.createElement('button')
  if (!opts?.existingButton) {
    hideButton.type = 'button'
    hideButton.className = 'dialog-hide-button'
    hideButton.textContent = 'Hide'
  }
  hideButton.dataset.testid = 'dialog-hide-button'
  hideButton.setAttribute('aria-label', 'Hide prompt to inspect battlefield')
  hideButton.title = 'Hide this prompt temporarily so you can inspect the battlefield'

  const clearHidden = () => {
    delete dialog.dataset.temporarilyHidden
    const state = restoreBarsByDoc.get(doc)
    if (state && state.activeDialog === dialog) {
      state.activeDialog = null
      state.onRestore = null
      state.onSupersede = null
      state.bar.hidden = true
    }
  }

  const supersedeOthers = () => {
    dismissTemporarilyHiddenDialogs(doc, dialog)
  }

  const restore = () => {
    if (dialog.dataset.temporarilyHidden !== 'true') return
    clearHidden()
    if (!dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal()
      else dialog.setAttribute('open', '')
    }
  }

  const hide = () => {
    if (!dialog.open && !dialog.hasAttribute('open')) return
    dismissTemporarilyHiddenDialogs(doc, dialog)
    opts?.cardPreview?.clearWithin(dialog)
    dialog.dataset.temporarilyHidden = 'true'
    if (dialog.open && typeof dialog.close === 'function') dialog.close()
    dialog.removeAttribute('open')
    const state = getOrCreateRestoreBar(doc)
    state.activeDialog = dialog
    state.onRestore = null
    state.onSupersede = opts?.onSupersede ?? null
    const title = getTitle().trim() || 'Decision'
    state.labelEl.textContent = `Prompt hidden: ${title}`
    state.bar.hidden = false
  }

  hideButton.addEventListener('click', hide)

  return {
    hideButton,
    hide,
    restore,
    clearHidden,
    supersedeOthers,
    isTemporarilyHidden: () => dialog.dataset.temporarilyHidden === 'true',
  }
}

export function buildSingleSelectGalleryNodes(opts: {
  doc: Document
  dialog: HTMLDialogElement
  labels: readonly string[]
  optionCardIds?: readonly (string | undefined)[]
  noneLabel?: string
  galleryContext?: DialogGalleryContext
  testIds?: boolean
  onSelect: (index: number) => void
}): HTMLElement[] {
  const { doc, dialog, labels, optionCardIds, noneLabel, galleryContext, testIds, onSelect } = opts
  const seats = galleryContext?.getSeats() ?? []
  const turnState = galleryContext?.getTurnState()
  const getSeatDisplayName = galleryContext?.getSeatDisplayName
  const cardPreview = galleryContext?.cardPreview

  const resolved = labels.map((_, index) => {
    const cardId = optionCardIds?.[index]
    if (!cardId || seats.length === 0) return undefined
    const found = findCardAcrossSeats(seats, cardId)
    if (!found) return undefined
    const cardObj = found.card as { isFlipped?: boolean; faceDownIdentityVisible?: boolean }
    if (cardObj.isFlipped === true && cardObj.faceDownIdentityVisible !== true) return undefined
    return found
  })

  const hasGallery = resolved.some((entry) => entry !== undefined)
  dialog.classList.toggle('is-blocker-gallery', hasGallery)

  const galleryTiles: HTMLButtonElement[] = []
  const actionButtons: HTMLButtonElement[] = []

  labels.forEach((label, index) => {
    const found = resolved[index]
    if (hasGallery && found) {
      const ownerLabel = getSeatDisplayName ? getSeatDisplayName(found.seat) : undefined
      const tile = createTargetGalleryTile({
        doc,
        card: found.card,
        ownerLabel,
        ariaLabel: label,
        onSelect: () => onSelect(index),
        cardPreview,
        seats,
        turnState,
        getSeatDisplayName,
        zoneLabel: found.zone,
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
    gallery.setAttribute('aria-label', 'Target cards (hold Ctrl to zoom)')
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
  galleryContext?: DialogGalleryContext
  onChange: () => void
}): { nodes: HTMLElement[]; boxes: HTMLInputElement[] } {
  const { doc, dialog, labels, optionCardIds, galleryContext, onChange } = opts
  const seats = galleryContext?.getSeats() ?? []
  const turnState = galleryContext?.getTurnState()
  const getSeatDisplayName = galleryContext?.getSeatDisplayName
  const cardPreview = galleryContext?.cardPreview

  const resolved = labels.map((_, index) => {
    const cardId = optionCardIds?.[index]
    if (!cardId || seats.length === 0) return undefined
    const found = findCardAcrossSeats(seats, cardId)
    if (!found) return undefined
    const cardObj = found.card as { isFlipped?: boolean; faceDownIdentityVisible?: boolean }
    if (cardObj.isFlipped === true && cardObj.faceDownIdentityVisible !== true) return undefined
    return found
  })

  const hasGallery = resolved.some((entry) => entry !== undefined)
  dialog.classList.toggle('is-blocker-gallery', hasGallery)

  const boxes: HTMLInputElement[] = []
  const galleryTiles: HTMLElement[] = []
  const checkboxRows: HTMLElement[] = []

  labels.forEach((label, index) => {
    const found = resolved[index]
    const input = doc.createElement('input')
    input.type = 'checkbox'
    input.value = String(index)
    boxes.push(input)

    if (hasGallery && found) {
      const ownerLabel = getSeatDisplayName ? getSeatDisplayName(found.seat) : undefined
      const syncTile = (tile: HTMLButtonElement) => {
        tile.classList.toggle('is-selected', input.checked)
        tile.setAttribute('aria-pressed', String(input.checked))
        if (input.checked) tile.setAttribute('aria-selected', 'true')
        else tile.removeAttribute('aria-selected')
      }
      const tile = createTargetGalleryTile({
        doc,
        card: found.card,
        ownerLabel,
        ariaLabel: label,
        onSelect: () => {
          input.checked = !input.checked
          syncTile(tile)
          onChange()
        },
        cardPreview,
        seats,
        turnState,
        getSeatDisplayName,
        zoneLabel: found.zone,
      })
      tile.setAttribute('aria-pressed', 'false')
      input.className = 'sr-only-checkbox'
      input.tabIndex = -1
      input.addEventListener('click', (e) => e.stopPropagation())
      input.addEventListener('change', () => {
        syncTile(tile)
        onChange()
      })
      tile.append(input)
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
    gallery.setAttribute('aria-label', 'Selectable cards (click to toggle, hold Ctrl to zoom)')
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

export function tryRenderDecisionSingleSelectGallery(opts: {
  options: readonly { value: string; label: string }[]
  disabled: boolean
  onChooseValue: (value: string) => void
  makeTextButton: (label: string, onClick: () => void) => HTMLElement
  galleryContext?: DialogGalleryContext
}): HTMLElement[] | null {
  const { options, disabled, onChooseValue, makeTextButton, galleryContext } = opts
  const seats = galleryContext?.getSeats() ?? []
  if (seats.length === 0) return null
  const turnState = galleryContext?.getTurnState()
  const getSeatDisplayName = galleryContext?.getSeatDisplayName
  const resolved = options.map((option) => {
    const found = findCardAcrossSeats(seats, option.value)
    if (!found) return undefined
    const cardObj = found.card as { isFlipped?: boolean; faceDownIdentityVisible?: boolean }
    return cardObj.isFlipped === true && cardObj.faceDownIdentityVisible !== true ? undefined : found
  })
  if (!resolved.some((entry) => entry !== undefined)) return null

  const galleryTiles: HTMLButtonElement[] = []
  const textButtons: HTMLElement[] = []
  options.forEach((option, index) => {
    const found = resolved[index]
    if (found) {
      const ownerLabel = getSeatDisplayName ? getSeatDisplayName(found.seat) : undefined
      const tile = createTargetGalleryTile({
        doc: document,
        card: found.card,
        ownerLabel,
        ariaLabel: option.label,
        onSelect: () => {
          if (!disabled) onChooseValue(option.value)
        },
        cardPreview: galleryContext?.cardPreview,
        seats,
        turnState,
        getSeatDisplayName,
        zoneLabel: found.zone,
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
    gallery.setAttribute('aria-label', 'Target cards (hold Ctrl to zoom)')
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
  options: readonly { value: string; label: string }[]
  max: number
  disabled: boolean
  selected: Set<string>
  refresh: () => void
  confirmButton: HTMLElement
  makeTextToggle: (option: { value: string; label: string }) => HTMLElement
  galleryContext?: DialogGalleryContext
}): HTMLElement[] | null {
  const { options, max, disabled, selected, refresh, confirmButton, makeTextToggle, galleryContext } = opts
  const seats = galleryContext?.getSeats() ?? []
  if (seats.length === 0) return null
  const turnState = galleryContext?.getTurnState()
  const getSeatDisplayName = galleryContext?.getSeatDisplayName
  const resolved = options.map((option) => {
    const found = findCardAcrossSeats(seats, option.value)
    if (!found) return undefined
    const cardObj = found.card as { isFlipped?: boolean; faceDownIdentityVisible?: boolean }
    return cardObj.isFlipped === true && cardObj.faceDownIdentityVisible !== true ? undefined : found
  })
  if (!resolved.some((entry) => entry !== undefined)) return null

  const galleryTiles: HTMLButtonElement[] = []
  const textToggles: HTMLElement[] = []
  options.forEach((option, index) => {
    const found = resolved[index]
    if (found) {
      const ownerLabel = getSeatDisplayName ? getSeatDisplayName(found.seat) : undefined
      const tile = createTargetGalleryTile({
        doc: document,
        card: found.card,
        ownerLabel,
        ariaLabel: option.label,
        onSelect: () => {
          if (disabled) return
          if (selected.has(option.value)) selected.delete(option.value)
          else if (selected.size < max) selected.add(option.value)
          const isSelected = selected.has(option.value)
          tile.classList.toggle('is-selected', isSelected)
          tile.setAttribute('aria-pressed', String(isSelected))
          refresh()
        },
        cardPreview: galleryContext?.cardPreview,
        seats,
        turnState,
        getSeatDisplayName,
        zoneLabel: found.zone,
      })
      tile.disabled = disabled
      tile.setAttribute('aria-pressed', 'false')
      galleryTiles.push(tile)
    } else {
      textToggles.push(makeTextToggle(option))
    }
  })
  refresh()
  const gallery = document.createElement('div')
  gallery.className = 'combat-attacker-gallery'
  gallery.setAttribute('role', 'group')
  gallery.setAttribute('aria-label', 'Selectable cards (hold Ctrl to zoom)')
  gallery.append(...galleryTiles)
  const actions = document.createElement('div')
  actions.className = 'target-gallery-actions'
  actions.append(...textToggles, confirmButton)
  return [gallery, actions]
}
