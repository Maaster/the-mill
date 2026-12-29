// Shared unified decision/targeting/search dialog chrome:
// Temporary "Hide" button + floating "Show Prompt" restore bar so players can
// dismiss the modal backdrop to inspect the battlefield, graveyards, and log mid-choice,
// plus re-exported gallery option builders from decision-gallery-builders.ts.

import type { TargetGalleryPreview } from './target-gallery.ts'
export {
  buildMultiSelectGalleryNodes,
  buildSingleSelectGalleryNodes,
  resolveGalleryTargetEntry,
  tryRenderDecisionMultiSelectGallery,
  tryRenderDecisionSingleSelectGallery,
  type DecisionGalleryOption,
  type DialogGalleryContext,
  type ResolvedGalleryEntry,
} from './decision-gallery-builders.ts'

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
    const useNonModal = dlg?.dataset.nonModalDialog === 'true'
    state.activeDialog = null
    state.onRestore = null
    state.onSupersede = null
    bar.hidden = true
    if (dlg) {
      delete dlg.dataset.temporarilyHidden
      if (!dlg.open) {
        if (useNonModal && typeof dlg.show === 'function') dlg.show()
        else if (typeof dlg.showModal === 'function') dlg.showModal()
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
    modal?: boolean
  },
): DialogHideHandle {
  dialog.classList.add('unified-decision-dialog')
  if (opts?.modal === false) {
    dialog.dataset.nonModalDialog = 'true'
  }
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
      if (opts?.modal === false && typeof dialog.show === 'function') dialog.show()
      else if (typeof dialog.showModal === 'function') dialog.showModal()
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
