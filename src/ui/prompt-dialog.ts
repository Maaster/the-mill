// Reusable modal HTML <dialog> prompts that replace native window.prompt / window.confirm calls,
// and re-exports the step-by-step activation dialog from prompt-dialog-builders.ts.
// Exposes stable semantic locators (`data-testid="prompt-dialog"`, `prompt-confirm`, `prompt-cancel`, `prompt-status`).

import type { InspectableCard } from '../domain/card-inspect-model.ts'
import {
  attachCardViewPreview,
  createCardImageElement,
  resolveCardImageUrl,
} from './card-view.ts'
import {
  attachDialogHideControl,
  buildMultiSelectGalleryNodes,
  buildSingleSelectGalleryNodes,
  resolveGalleryTargetEntry,
  type DialogGalleryContext,
} from './decision-dialog-chrome.ts'

export type { DialogGalleryContext }

export {
  answerLabel,
  createActivationDialog,
  stepError,
  type ActivationDialog,
  type ActivationStep,
  type ChooseManyStep,
  type ChooseOneStep,
  type ColorsStep,
  type CountersStep,
  type DivideStep,
  type NumberStep,
  type StepAnswer,
  type TextStep,
} from './prompt-dialog-builders.ts'

export type PromptDialog = {
  confirm(title: string, question: string, options?: {
    confirmLabel?: string
    cancelLabel?: string
    eyebrow?: string
    danger?: boolean
    cardId?: string
    card?: InspectableCard
    zoneLabel?: string
  }): Promise<boolean>
  chooseOne(title: string, question: string, options: readonly string[], opts?: {
    noneLabel?: string
    eyebrow?: string
    optionCardIds?: readonly (string | undefined)[]
    optionSeatIds?: readonly (number | undefined)[]
    optionStackObjectIds?: readonly (string | undefined)[]
    optionCards?: readonly (InspectableCard | undefined)[]
    optionZones?: readonly (string | undefined)[]
    searchMode?: boolean
  }): Promise<number | null>
  chooseMany(title: string, question: string, options: readonly string[], opts: {
    min: number
    max: number
    eyebrow?: string
    hint?: string
    check?: (picked: number[]) => string | null
    optionCardIds?: readonly (string | undefined)[]
    optionSeatIds?: readonly (number | undefined)[]
    optionStackObjectIds?: readonly (string | undefined)[]
    optionCards?: readonly (InspectableCard | undefined)[]
    optionZones?: readonly (string | undefined)[]
    searchMode?: boolean
  }): Promise<number[] | null>
  divide(title: string, question: string, labels: readonly string[], total: number, opts?: {
    eyebrow?: string
    optionCardIds?: readonly (string | undefined)[]
    optionSeatIds?: readonly (number | undefined)[]
    optionStackObjectIds?: readonly (string | undefined)[]
  }): Promise<number[] | null>
  promptNumber(title: string, question: string, opts: {
    min: number
    max: number
    initial?: number
    label?: string
    eyebrow?: string
  }): Promise<number | null>
  promptText(title: string, question: string, opts?: {
    initial?: string
    placeholder?: string
    label?: string
    allowEmpty?: boolean
    eyebrow?: string
  }): Promise<string | null>
  close(): void
  destroy(): void
  readonly isOpen: boolean
}

export function createPromptDialog(doc: Document, galleryContext?: DialogGalleryContext): PromptDialog {
  const dialog = doc.createElement('dialog')
  dialog.className = 'deck-dialog combat-choice-dialog rules-prompt-dialog unified-decision-dialog'
  dialog.dataset.testid = 'prompt-dialog'
  dialog.setAttribute('aria-labelledby', 'rules-prompt-title')

  const panel = doc.createElement('section')
  panel.className = 'deck-dialog-panel'

  const header = doc.createElement('header')
  header.className = 'deck-dialog-heading'
  const heading = doc.createElement('div')
  const eyebrow = doc.createElement('span')
  eyebrow.className = 'eyebrow'
  eyebrow.textContent = 'CHOICE'
  const titleEl = doc.createElement('h2')
  titleEl.id = 'rules-prompt-title'
  titleEl.dataset.testid = 'prompt-title'
  heading.append(eyebrow, titleEl)

  const headerActions = doc.createElement('div')
  headerActions.className = 'dialog-header-actions'
  let pendingResolve: ((value: unknown) => void) | null = null
  let cancelValue: unknown = null

  const hideCtrl = attachDialogHideControl(doc, dialog, () => titleEl.textContent ?? '', {
    cardPreview: galleryContext?.cardPreview,
    onSupersede: () => {
      if (pendingResolve) settle(cancelValue)
    },
  })

  const closeBtn = doc.createElement('button')
  closeBtn.type = 'button'
  closeBtn.className = 'dialog-close'
  closeBtn.dataset.testid = 'prompt-cancel'
  closeBtn.textContent = 'Cancel'
  closeBtn.setAttribute('aria-label', 'Cancel choice')
  headerActions.append(hideCtrl.hideButton, closeBtn)
  header.append(heading, headerActions)

  const body = doc.createElement('form')
  body.className = 'rules-activate-step'
  panel.append(header, body)
  dialog.append(panel)
  doc.body.append(dialog)

  const settle = (value: unknown) => {
    const resolve = pendingResolve
    pendingResolve = null
    hideCtrl.clearHidden()
    galleryContext?.cardPreview?.clearWithin(body)
    dialog.classList.remove('is-blocker-gallery')
    if (dialog.open && typeof dialog.close === 'function') dialog.close()
    dialog.removeAttribute('open')
    body.replaceChildren()
    resolve?.(value)
  }

  closeBtn.addEventListener('click', () => settle(cancelValue))
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault()
    settle(cancelValue)
  })

  function openModal(title: string, eyebrowText: string, onCancelValue: unknown): void {
    if (pendingResolve) settle(cancelValue)
    hideCtrl.clearHidden()
    hideCtrl.supersedeOthers()
    dialog.classList.remove('is-blocker-gallery')
    cancelValue = onCancelValue
    eyebrow.textContent = eyebrowText
    titleEl.textContent = title
    body.replaceChildren()
    if (!dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal()
      else dialog.setAttribute('open', '')
    }
  }

  function makeQuestion(text: string): HTMLParagraphElement {
    const p = doc.createElement('p')
    p.className = 'rules-cast-prompt'
    p.dataset.testid = 'prompt-question'
    p.textContent = text
    return p
  }

  function makeStatus(): HTMLOutputElement {
    const out = doc.createElement('output')
    out.className = 'rules-activate-status'
    out.dataset.testid = 'prompt-status'
    return out
  }

  function makeSubmit(label: string): HTMLButtonElement {
    const btn = doc.createElement('button')
    btn.type = 'submit'
    btn.className = 'rules-activate-continue'
    btn.dataset.testid = 'prompt-confirm'
    btn.textContent = label
    return btn
  }

  function confirm(
    title: string,
    question: string,
    options?: {
      confirmLabel?: string
      cancelLabel?: string
      eyebrow?: string
      danger?: boolean
      cardId?: string
      card?: InspectableCard
      zoneLabel?: string
    },
  ): Promise<boolean> {
    openModal(title, options?.eyebrow ?? 'DECISION', false)
    return new Promise((resolve) => {
      pendingResolve = resolve as (value: unknown) => void
      body.append(makeQuestion(question))
      if (options?.cardId || options?.card) {
        const seats = galleryContext?.getSeats() ?? []
        const turnState = galleryContext?.getTurnState()
        const getSeatDisplayName = galleryContext?.getSeatDisplayName
        const entry = resolveGalleryTargetEntry({
          seats,
          turnState,
          cardId: options.cardId ?? options.card?.id,
          fallbackCard: options.card,
          fallbackZone: options.zoneLabel,
        })
        if (entry?.kind === 'card') {
          const feature = doc.createElement('div')
          feature.className = 'unified-feature-card-box'
          const imgUrl = resolveCardImageUrl(entry.card)
          feature.append(createCardImageElement(doc, { imageUrl: imgUrl, alt: entry.card.name }))
          const meta = doc.createElement('div')
          meta.className = 'unified-feature-card-meta'
          const nameEl = doc.createElement('span')
          nameEl.className = 'unified-feature-card-name'
          nameEl.textContent = entry.card.name
          const ownerLabel = entry.ownerSeat && getSeatDisplayName ? getSeatDisplayName(entry.ownerSeat) : undefined
          const subEl = doc.createElement('span')
          subEl.className = 'unified-feature-card-sub'
          subEl.textContent = [ownerLabel, entry.card.type_line, entry.zone].filter(Boolean).join(' · ')
          meta.append(nameEl, subEl)
          feature.append(meta)
          attachCardViewPreview({
            element: feature,
            cardPreview: galleryContext?.cardPreview,
            imageUrl: imgUrl,
            name: entry.card.name,
            inspectCard: entry.card,
            seats,
            turnState,
            getSeatDisplayName,
            zoneLabel: entry.zone,
          })
          body.append(feature)
        }
      }
      const actions = doc.createElement('div')
      actions.className = 'rules-cast-targets'
      const yesBtn = doc.createElement('button')
      yesBtn.type = 'button'
      yesBtn.className = options?.danger ? 'rules-activate-continue rules-confirm-danger' : 'rules-activate-continue'
      yesBtn.dataset.testid = 'prompt-confirm'
      yesBtn.textContent = options?.confirmLabel ?? 'Yes'
      yesBtn.addEventListener('click', () => settle(true))

      const noBtn = doc.createElement('button')
      noBtn.type = 'button'
      noBtn.className = 'rules-cast-target'
      noBtn.dataset.testid = 'prompt-decline'
      noBtn.textContent = options?.cancelLabel ?? 'No'
      noBtn.addEventListener('click', () => settle(false))

      actions.append(yesBtn, noBtn)
      body.append(actions)
      ;(options?.danger ? noBtn : yesBtn).focus()
    })
  }

  function chooseOne(
    title: string,
    question: string,
    options: readonly string[],
    opts?: {
      noneLabel?: string
      eyebrow?: string
      optionCardIds?: readonly (string | undefined)[]
      optionSeatIds?: readonly (number | undefined)[]
      optionStackObjectIds?: readonly (string | undefined)[]
      optionCards?: readonly (InspectableCard | undefined)[]
      optionZones?: readonly (string | undefined)[]
      searchMode?: boolean
    },
  ): Promise<number | null> {
    openModal(title, opts?.eyebrow ?? 'DECISION', null)
    return new Promise((resolve) => {
      pendingResolve = resolve as (value: unknown) => void
      body.append(makeQuestion(question))
      const nodes = buildSingleSelectGalleryNodes({
        doc,
        dialog,
        labels: options,
        optionCardIds: opts?.optionCardIds,
        optionSeatIds: opts?.optionSeatIds,
        optionStackObjectIds: opts?.optionStackObjectIds,
        optionCards: opts?.optionCards,
        optionZones: opts?.optionZones,
        noneLabel: opts?.noneLabel,
        galleryContext,
        testIds: true,
        searchMode: opts?.searchMode,
        onSelect: (index) => settle(index),
      })
      body.append(...nodes)
      body.querySelector('button')?.focus()
    })
  }

  function chooseMany(
    title: string,
    question: string,
    options: readonly string[],
    opts: {
      min: number
      max: number
      eyebrow?: string
      hint?: string
      check?: (picked: number[]) => string | null
      optionCardIds?: readonly (string | undefined)[]
      optionSeatIds?: readonly (number | undefined)[]
      optionStackObjectIds?: readonly (string | undefined)[]
      optionCards?: readonly (InspectableCard | undefined)[]
      optionZones?: readonly (string | undefined)[]
      searchMode?: boolean
    },
  ): Promise<number[] | null> {
    openModal(title, opts.eyebrow ?? 'TARGETING', null)
    return new Promise((resolve) => {
      pendingResolve = resolve as (value: unknown) => void
      body.append(makeQuestion(question))
      if (opts.hint) {
        const hint = doc.createElement('p')
        hint.className = 'rules-activate-hint'
        hint.textContent = opts.hint
        body.append(hint)
      }
      const status = makeStatus()
      const submit = makeSubmit('Continue')
      const { nodes, boxes } = buildMultiSelectGalleryNodes({
        doc,
        dialog,
        labels: options,
        optionCardIds: opts.optionCardIds,
        optionSeatIds: opts.optionSeatIds,
        optionStackObjectIds: opts.optionStackObjectIds,
        optionCards: opts.optionCards,
        optionZones: opts.optionZones,
        galleryContext,
        searchMode: opts.searchMode,
        onChange: () => refresh(),
      })
      body.append(...nodes)
      const current = () => boxes.flatMap((box, idx) => (box.checked ? [idx] : []))
      const validate = (picked: number[]): string | null => {
        if (opts.check) {
          const customErr = opts.check(picked)
          if (customErr !== null) return customErr
        }
        if (picked.length < opts.min || picked.length > opts.max) {
          return opts.min === opts.max
            ? `Choose exactly ${opts.min}.`
            : `Choose ${opts.min} to ${opts.max}.`
        }
        return null
      }
      function refresh() {
        const err = validate(current())
        status.textContent = err ?? ''
        submit.disabled = err !== null
      }
      body.onsubmit = (event) => {
        event.preventDefault()
        const picked = current()
        if (validate(picked) !== null) return
        settle(picked)
      }
      body.append(status, submit)
      refresh()
      ;(boxes[0] ?? submit).focus()
    })
  }

  function divide(
    title: string,
    question: string,
    labels: readonly string[],
    total: number,
    opts?: {
      eyebrow?: string
      optionCardIds?: readonly (string | undefined)[]
      optionSeatIds?: readonly (number | undefined)[]
      optionStackObjectIds?: readonly (string | undefined)[]
    },
  ): Promise<number[] | null> {
    openModal(title, opts?.eyebrow ?? 'DECISION', null)
    return new Promise((resolve) => {
      pendingResolve = resolve as (value: unknown) => void
      body.append(makeQuestion(question))
      const status = makeStatus()
      const submit = makeSubmit('Continue')
      const base = Math.max(1, Math.floor(total / Math.max(1, labels.length)))
      const remainder = Math.max(0, total - base * labels.length)
      const seats = galleryContext?.getSeats() ?? []
      const turnState = galleryContext?.getTurnState()
      const getSeatDisplayName = galleryContext?.getSeatDisplayName
      const inputs = labels.map((label, index) => {
        const row = doc.createElement('label')
        row.className = 'unified-divide-row'
        const resolved = resolveGalleryTargetEntry({
          seats,
          turnState,
          cardId: opts?.optionCardIds?.[index],
          seatId: opts?.optionSeatIds?.[index],
          stackObjectId: opts?.optionStackObjectIds?.[index],
        })
        const info = doc.createElement('span')
        info.className = 'unified-divide-target-info'
        if (resolved?.kind === 'card') {
          const imgUrl = resolveCardImageUrl(resolved.card)
          const thumb = createCardImageElement(doc, {
            imageUrl: imgUrl,
            alt: resolved.card.name,
            className: 'unified-divide-thumb',
          })
          info.append(thumb)
          const textWrap = doc.createElement('span')
          textWrap.className = 'unified-divide-text'
          const nameSpan = doc.createElement('span')
          nameSpan.className = 'unified-divide-name'
          nameSpan.textContent = resolved.card.name
          textWrap.append(nameSpan)
          if (resolved.ownerSeat && getSeatDisplayName) {
            const ownerSpan = doc.createElement('span')
            ownerSpan.className = 'unified-divide-owner'
            ownerSpan.textContent = getSeatDisplayName(resolved.ownerSeat)
            textWrap.append(ownerSpan)
          }
          info.append(textWrap)
          attachCardViewPreview({
            element: row,
            cardPreview: galleryContext?.cardPreview,
            imageUrl: imgUrl,
            name: resolved.card.name,
            inspectCard: resolved.card,
            seats,
            turnState,
            getSeatDisplayName,
            zoneLabel: resolved.zone,
          })
        } else {
          info.textContent = label
        }
        const input = doc.createElement('input')
        input.type = 'number'
        input.min = '1'
        input.max = String(total)
        input.value = String(base + (index < remainder ? 1 : 0))
        input.setAttribute('aria-label', label)
        input.addEventListener('input', refresh)
        row.append(info, input)
        body.append(row)
        return input
      })
      const current = () => inputs.map((input) => Number(input.value))
      const validate = (shares: number[]): string | null => {
        if (shares.some((share) => !Number.isSafeInteger(share) || share < 1)) {
          return 'Give each target at least 1.'
        }
        const sum = shares.reduce((acc, share) => acc + share, 0)
        return sum === total ? null : `The shares add up to ${sum}, not ${total}.`
      }
      function refresh() {
        const err = validate(current())
        status.textContent = err ?? ''
        submit.disabled = err !== null
      }
      body.onsubmit = (event) => {
        event.preventDefault()
        const shares = current()
        if (validate(shares) !== null) return
        settle(shares)
      }
      body.append(status, submit)
      refresh()
      inputs[0]?.focus()
    })
  }

  function promptNumber(
    title: string,
    question: string,
    opts: { min: number; max: number; initial?: number; label?: string; eyebrow?: string },
  ): Promise<number | null> {
    openModal(title, opts.eyebrow ?? 'DECISION', null)
    return new Promise((resolve) => {
      pendingResolve = resolve as (value: unknown) => void
      body.append(makeQuestion(question))
      const status = makeStatus()
      const submit = makeSubmit('Continue')
      const row = doc.createElement('label')
      const input = doc.createElement('input')
      input.type = 'number'
      input.min = String(opts.min)
      input.max = String(opts.max)
      input.value = String(opts.initial ?? opts.min)
      input.setAttribute('aria-label', opts.label ?? 'Number')
      const validate = (value: number): string | null =>
        Number.isSafeInteger(value) && value >= opts.min && value <= opts.max
          ? null
          : `Choose a whole number from ${opts.min} to ${opts.max}.`
      function refresh() {
        const err = validate(Number(input.value))
        status.textContent = err ?? ''
        submit.disabled = err !== null
      }
      input.addEventListener('input', refresh)
      row.append(doc.createTextNode(opts.label ?? 'Value'), input)
      body.onsubmit = (event) => {
        event.preventDefault()
        const val = Number(input.value)
        if (validate(val) !== null) return
        settle(val)
      }
      body.append(row, status, submit)
      refresh()
      input.focus()
    })
  }

  function promptText(
    title: string,
    question: string,
    opts?: { initial?: string; placeholder?: string; label?: string; allowEmpty?: boolean; eyebrow?: string },
  ): Promise<string | null> {
    openModal(title, opts?.eyebrow ?? 'DECISION', null)
    return new Promise((resolve) => {
      pendingResolve = resolve as (value: unknown) => void
      body.append(makeQuestion(question))
      const status = makeStatus()
      const submit = makeSubmit('Continue')
      const row = doc.createElement('label')
      const input = doc.createElement('input')
      input.type = 'text'
      input.value = opts?.initial ?? ''
      if (opts?.placeholder) input.placeholder = opts.placeholder
      input.setAttribute('aria-label', opts?.label ?? 'Text')
      const validate = (value: string): string | null =>
        opts?.allowEmpty || value.trim().length > 0 ? null : 'Enter a value.'
      function refresh() {
        const err = validate(input.value)
        status.textContent = err ?? ''
        submit.disabled = err !== null
      }
      input.addEventListener('input', refresh)
      row.append(doc.createTextNode(opts?.label ?? 'Value'), input)
      body.onsubmit = (event) => {
        event.preventDefault()
        if (validate(input.value) !== null) return
        settle(input.value.trim())
      }
      body.append(row, status, submit)
      refresh()
      input.focus()
    })
  }

  function close(): void {
    if (pendingResolve) settle(cancelValue)
    else {
      if (dialog.open && typeof dialog.close === 'function') dialog.close()
      dialog.removeAttribute('open')
      body.replaceChildren()
    }
  }

  function destroy(): void {
    close()
    dialog.remove()
  }

  return {
    confirm,
    chooseOne,
    chooseMany,
    divide,
    promptNumber,
    promptText,
    close,
    destroy,
    get isOpen() {
      return dialog.open || dialog.hasAttribute('open') || hideCtrl.isTemporarilyHidden()
    },
  }
}
