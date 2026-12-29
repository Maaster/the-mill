// Step-by-step activation dialog builder and validation helpers, unified with
// src/ui/prompt-dialog.ts. Every choice made while activating an ability (which
// ability, targets, a second target, X, mana colors, hybrid payments, a card
// name, and what pays each cost) is asked in turn in one dialog.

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

export type ChooseOneStep = {
  kind: 'one'
  question: string
  options: string[]
  noneLabel?: string
  eyebrow?: string
  optionCardIds?: readonly (string | undefined)[]
  optionSeatIds?: readonly (number | undefined)[]
  optionStackObjectIds?: readonly (string | undefined)[]
  optionCards?: readonly (InspectableCard | undefined)[]
  optionZones?: readonly (string | undefined)[]
  searchMode?: boolean
}
export type ChooseManyStep = {
  kind: 'many'
  question: string
  options: string[]
  min: number
  max: number
  eyebrow?: string
  check?: (indexes: number[]) => string | null
  optionCardIds?: readonly (string | undefined)[]
  optionSeatIds?: readonly (number | undefined)[]
  optionStackObjectIds?: readonly (string | undefined)[]
  optionCards?: readonly (InspectableCard | undefined)[]
  optionZones?: readonly (string | undefined)[]
  searchMode?: boolean
}
export type NumberStep = { kind: 'number'; question: string; min: number; max: number; initial?: number; eyebrow?: string }
export type ColorsStep = {
  kind: 'colors'
  question: string
  colors: { id: string; label: string }[]
  count: number
  distinct?: boolean
  initial?: string[]
  eyebrow?: string
}
export type TextStep = { kind: 'text'; question: string; eyebrow?: string }
export type DivideStep = {
  kind: 'divide'
  question: string
  amount: number
  labels: string[]
  eyebrow?: string
  optionCardIds?: readonly (string | undefined)[]
  optionSeatIds?: readonly (number | undefined)[]
  optionStackObjectIds?: readonly (string | undefined)[]
}
export type CountersStep = { kind: 'counters'; question: string; types: { label: string; max: number }[]; total: number; eyebrow?: string }
export type ActivationStep =
  | ChooseOneStep
  | ChooseManyStep
  | NumberStep
  | ColorsStep
  | TextStep
  | DivideStep
  | CountersStep

// The answer to each kind of step: an option index (-1 for "none"), the
// checked indexes in list order, a number, color ids in order, text, the
// shares in label order, or the amount per counter type.
export type StepAnswer<S extends ActivationStep> =
  S extends ChooseOneStep ? number
    : S extends ChooseManyStep ? number[]
      : S extends NumberStep ? number
        : S extends ColorsStep ? string[]
          : S extends TextStep ? string
            : S extends DivideStep ? number[]
              : number[]

// Why the raw input is not a valid answer to the step, or null.
export function stepError(step: ActivationStep, input: unknown): string | null {
  if (step.kind === 'one') {
    const index = input as number
    return Number.isSafeInteger(index)
      && (index >= 0 && index < step.options.length || index === -1 && step.noneLabel !== undefined)
      ? null
      : 'Choose one of the listed options.'
  }
  if (step.kind === 'many') {
    const indexes = input as number[]
    if (!Array.isArray(indexes) || new Set(indexes).size !== indexes.length
      || indexes.some((index) => !Number.isSafeInteger(index) || index < 0 || index >= step.options.length)) {
      return 'Choose listed options.'
    }
    if (indexes.length < step.min || indexes.length > step.max) {
      return step.min === step.max ? `Choose exactly ${step.min}.` : `Choose ${step.min} to ${step.max}.`
    }
    return step.check?.(indexes) ?? null
  }
  if (step.kind === 'number') {
    const value = input as number
    return Number.isSafeInteger(value) && value >= step.min && value <= step.max
      ? null
      : `Choose a whole number from ${step.min} to ${step.max}.`
  }
  if (step.kind === 'colors') {
    const ids = input as string[]
    if (!Array.isArray(ids) || ids.length !== step.count
      || ids.some((id) => !step.colors.some((color) => color.id === id))) {
      return `Choose ${step.count} color${step.count === 1 ? '' : 's'}.`
    }
    return step.distinct && new Set(ids).size !== ids.length ? 'Choose different colors.' : null
  }
  if (step.kind === 'text') return typeof input === 'string' && input.trim() ? null : 'Enter a name.'
  if (step.kind === 'divide') {
    const shares = input as number[]
    if (!Array.isArray(shares) || shares.length !== step.labels.length
      || shares.some((share) => !Number.isSafeInteger(share) || share < 1)) {
      return 'Give each target at least 1.'
    }
    const total = shares.reduce((sum, share) => sum + share, 0)
    return total === step.amount ? null : `The shares add up to ${total}, not ${step.amount}.`
  }
  const amounts = input as number[]
  if (!Array.isArray(amounts) || amounts.length !== step.types.length
    || amounts.some((amount, index) => !Number.isSafeInteger(amount) || amount < 0 || amount > step.types[index].max)) {
    return 'Choose an amount of each counter type, up to what the permanent has.'
  }
  const total = amounts.reduce((sum, amount) => sum + amount, 0)
  return total === step.total ? null : `Choose exactly ${step.total} counter${step.total === 1 ? '' : 's'} (now ${total}).`
}

// How an answer is listed once given.
export function answerLabel(step: ActivationStep, answer: unknown): string {
  if (step.kind === 'one') return answer === -1 ? step.noneLabel ?? 'None' : step.options[answer as number]
  if (step.kind === 'many') return (answer as number[]).map((index) => step.options[index]).join(', ') || 'None'
  if (step.kind === 'colors') {
    return (answer as string[])
      .map((id) => step.colors.find((color) => color.id === id)?.label ?? id)
      .join(', ')
  }
  if (step.kind === 'divide') {
    return (answer as number[]).map((share, index) => `${step.labels[index]}: ${share}`).join(', ')
  }
  if (step.kind === 'counters') {
    return (answer as number[])
      .flatMap((amount, index) => (amount ? [`${amount} ${step.types[index].label}`] : []))
      .join(', ') || 'None'
  }
  return String(answer)
}

export type ActivationDialog = {
  // Opens the dialog (or keeps it open) with this heading.
  open(title: string, eyebrowText?: string): void
  // Asks the step; resolves with the answer, or null when cancelled.
  ask<S extends ActivationStep>(step: S): Promise<StepAnswer<S> | null>
  close(): void
  destroy(): void
  readonly isOpen: boolean
}

export function createActivationDialog(doc: Document, galleryContext?: DialogGalleryContext): ActivationDialog {
  const dialog = doc.createElement('dialog')
  dialog.className = 'deck-dialog combat-choice-dialog rules-activate-dialog unified-decision-dialog'
  dialog.setAttribute('aria-labelledby', 'rules-activate-title')
  const panel = doc.createElement('section')
  panel.className = 'deck-dialog-panel'
  const header = doc.createElement('header')
  header.className = 'deck-dialog-heading'
  const heading = doc.createElement('div')
  const eyebrow = doc.createElement('span')
  eyebrow.className = 'eyebrow'
  eyebrow.textContent = 'DECISION'
  const title = doc.createElement('h2')
  title.id = 'rules-activate-title'
  heading.append(eyebrow, title)
  const headerActions = doc.createElement('div')
  headerActions.className = 'dialog-header-actions'
  const hideCtrl = attachDialogHideControl(doc, dialog, () => title.textContent ?? '', {
    cardPreview: galleryContext?.cardPreview,
    onSupersede: () => close(),
  })
  const cancel = doc.createElement('button')
  cancel.type = 'button'
  cancel.className = 'dialog-close'
  cancel.textContent = 'Cancel'
  cancel.setAttribute('aria-label', 'Cancel activation')
  headerActions.append(hideCtrl.hideButton, cancel)
  header.append(heading, headerActions)
  const answers = doc.createElement('ol')
  answers.className = 'rules-activate-answers'
  const body = doc.createElement('form')
  body.className = 'rules-activate-step'
  panel.append(header, answers, body)
  dialog.append(panel)
  doc.body.append(dialog)

  let pending: ((answer: unknown) => void) | null = null
  const settle = (answer: unknown) => {
    const resolve = pending
    pending = null
    resolve?.(answer)
  }
  cancel.addEventListener('click', () => {
    settle(null)
    close()
  })
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault()
    settle(null)
    close()
  })

  function open(text: string, eyebrowText?: string) {
    hideCtrl.clearHidden()
    hideCtrl.supersedeOthers()
    title.textContent = text
    if (eyebrowText) eyebrow.textContent = eyebrowText
    if (!dialog.open) {
      if (!eyebrowText) eyebrow.textContent = 'DECISION'
      dialog.classList.remove('is-blocker-gallery')
      answers.replaceChildren()
      body.replaceChildren()
      if (typeof dialog.showModal === 'function') dialog.showModal()
      else dialog.setAttribute('open', '')
    }
  }
  function close() {
    hideCtrl.clearHidden()
    galleryContext?.cardPreview?.clearWithin(body)
    dialog.classList.remove('is-blocker-gallery')
    settle(null)
    body.replaceChildren()
    answers.replaceChildren()
    if (dialog.open && typeof dialog.close === 'function') dialog.close()
    dialog.removeAttribute('open')
  }

  function ask<S extends ActivationStep>(step: S): Promise<StepAnswer<S> | null> {
    hideCtrl.clearHidden()
    hideCtrl.supersedeOthers()
    galleryContext?.cardPreview?.clearWithin(body)
    dialog.classList.remove('is-blocker-gallery')
    if (!dialog.open) open(title.textContent ?? '', step.eyebrow)
    else if (step.eyebrow) eyebrow.textContent = step.eyebrow
    settle(null)
    const question = doc.createElement('p')
    question.className = 'rules-cast-prompt'
    question.textContent = step.question
    const status = doc.createElement('p')
    status.className = 'rules-activate-status'
    status.setAttribute('role', 'status')
    const controls = doc.createElement('div')
    controls.className = 'rules-cast-targets'
    const submit = doc.createElement('button')
    submit.type = 'submit'
    submit.className = 'rules-activate-continue'
    submit.textContent = 'Continue'
    let read: () => unknown = () => undefined
    const finish = (answer: unknown) => {
      const item = doc.createElement('li')
      item.textContent = `${step.question} ${answerLabel(step, answer)}`
      answers.append(item)
      body.replaceChildren()
      settle(answer)
    }
    const refresh = () => {
      const error = stepError(step, read())
      submit.disabled = error !== null
      status.textContent = error ?? ''
    }
    const numberInput = (min: number, max: number, value: number, label: string) => {
      const wrapper = doc.createElement('label')
      const input = doc.createElement('input')
      input.type = 'number'
      input.min = String(min)
      input.max = String(max)
      input.step = '1'
      input.value = String(value)
      input.addEventListener('input', refresh)
      wrapper.append(doc.createTextNode(label), input)
      controls.append(wrapper)
      return input
    }
    if (step.kind === 'one') {
      const nodes = buildSingleSelectGalleryNodes({
        doc,
        dialog,
        labels: step.options,
        optionCardIds: step.optionCardIds,
        optionSeatIds: step.optionSeatIds,
        optionStackObjectIds: step.optionStackObjectIds,
        optionCards: step.optionCards,
        optionZones: step.optionZones,
        noneLabel: step.noneLabel,
        galleryContext,
        searchMode: step.searchMode,
        onSelect: (index) => finish(index),
      })
      body.replaceChildren(question, ...nodes)
    } else {
      if (step.kind === 'many') {
        const { nodes, boxes } = buildMultiSelectGalleryNodes({
          doc,
          dialog,
          labels: step.options,
          optionCardIds: step.optionCardIds,
          optionSeatIds: step.optionSeatIds,
          optionStackObjectIds: step.optionStackObjectIds,
          optionCards: step.optionCards,
          optionZones: step.optionZones,
          galleryContext,
          searchMode: step.searchMode,
          onChange: refresh,
        })
        controls.append(...nodes)
        read = () => boxes.flatMap((box, index) => (box.checked ? [index] : []))
      } else if (step.kind === 'number') {
        const input = numberInput(step.min, step.max, step.initial ?? step.min, 'Value ')
        read = () => (input.value.trim() === '' ? NaN : Number(input.value))
      } else if (step.kind === 'colors') {
        const selects = Array.from({ length: step.count }, (_, slot) => {
          const select = doc.createElement('select')
          select.setAttribute('aria-label', `Color ${slot + 1}`)
          select.append(...step.colors.map((color) => {
            const option = doc.createElement('option')
            option.value = color.id
            option.textContent = color.label
            return option
          }))
          select.value = step.initial?.[slot] ?? step.colors[step.distinct ? slot % step.colors.length : 0]?.id ?? ''
          select.addEventListener('change', refresh)
          controls.append(select)
          return select
        })
        read = () => selects.map((select) => select.value)
      } else if (step.kind === 'text') {
        const input = doc.createElement('input')
        input.type = 'text'
        input.className = 'card-name-input'
        input.setAttribute('aria-label', step.question)
        input.addEventListener('input', refresh)
        controls.append(input)
        read = () => input.value.trim()
      } else if (step.kind === 'divide') {
        const seats = galleryContext?.getSeats() ?? []
        const turnState = galleryContext?.getTurnState()
        const getSeatDisplayName = galleryContext?.getSeatDisplayName
        const inputs = step.labels.map((label, index) => {
          const resolved = resolveGalleryTargetEntry({
            seats,
            turnState,
            cardId: step.optionCardIds?.[index],
            seatId: step.optionSeatIds?.[index],
            stackObjectId: step.optionStackObjectIds?.[index],
          })
          const wrapper = doc.createElement('label')
          wrapper.className = 'unified-divide-row'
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
              element: wrapper,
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
            info.textContent = `${label} `
          }
          const input = doc.createElement('input')
          input.type = 'number'
          input.min = '1'
          input.max = String(step.amount)
          input.step = '1'
          input.value = String(index === 0 ? step.amount - (step.labels.length - 1) : 1)
          input.addEventListener('input', refresh)
          wrapper.append(info, input)
          controls.append(wrapper)
          return input
        })
        read = () => inputs.map((input) => Number(input.value))
      } else {
        const inputs = step.types.map((type) => numberInput(0, type.max, 0, `${type.label} (${type.max}) `))
        read = () => inputs.map((input) => Number(input.value))
      }
      body.replaceChildren(question, controls, status, submit)
      refresh()
    }
    body.onsubmit = (event) => {
      event.preventDefault()
      if (step.kind === 'one' || stepError(step, read()) !== null) return
      finish(read())
    }
    return new Promise((resolve) => {
      pending = resolve as (answer: unknown) => void
    })
  }

  function destroy() {
    close()
    dialog.remove()
  }

  return { open, ask, close, destroy, get isOpen() { return dialog.open || hideCtrl.isTemporarilyHidden() } }
}
