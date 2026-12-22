// Browser controls for generic effect-engine decisions. One renderer per
// decision type; the server validates every submitted answer again.

import { sanitizeCardImageUrl } from '../domain/card-lookup.ts'
import type { EffectDecision, PendingKeywordChoice } from '../models.ts'

type DecisionSelection = { value: string } | { values: string[] }
  | { distribution: Record<string, number> }

type ChoiceSelection = DecisionSelection | { seatId: number }

interface ChoiceButtonOption {
  label: string
  value: string
  seatId?: number
}

type Choose = (selection: DecisionSelection) => void
type AttachDecisionPreview = (element: HTMLElement, imageUrl: string, name: string) => void

type PendingChoiceRenderer = (
  pending: PendingKeywordChoice,
  onChoose: (selection: ChoiceSelection) => void,
  disabled: boolean,
  attachPreview?: AttachDecisionPreview,
) => HTMLElement[]

export function createChoiceButton(
  option: ChoiceButtonOption,
  onChoose: (selection: ChoiceSelection) => void,
  disabled: boolean,
): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'rules-cast-target'
  button.textContent = option.label
  button.disabled = disabled
  button.addEventListener('click', () => onChoose(
    option.seatId === undefined ? { value: option.value } : { seatId: option.seatId },
  ))
  return button
}

function button(label: string, disabled: boolean, onClick: () => void, className = 'rules-cast-target') {
  const element = document.createElement('button')
  element.type = 'button'
  element.className = className
  element.textContent = label
  element.disabled = disabled
  element.addEventListener('click', onClick)
  return element
}

function cardOptionButton(
  label: string,
  imageUrl: string,
  previewName: string,
  disabled: boolean,
  onClick: () => void,
  attachPreview?: AttachDecisionPreview,
) {
  const element = document.createElement('button')
  element.type = 'button'
  element.className = 'decision-card-choice landcycling-card-choice'
  element.disabled = disabled
  const image = document.createElement('img')
  image.src = sanitizeCardImageUrl(imageUrl)
  image.alt = ''
  image.loading = 'lazy'
  const caption = document.createElement('span')
  caption.textContent = label
  element.append(image, caption)
  element.addEventListener('click', onClick)
  attachPreview?.(element, imageUrl, previewName)
  return { element, caption }
}

function wrapCardGrid(cards: HTMLElement[], trailing: HTMLElement[] = []): HTMLElement[] {
  if (cards.length === 0) return trailing
  const grid = document.createElement('div')
  grid.className = 'decision-card-grid landcycling-card-choices'
  grid.append(...cards)
  return [grid, ...trailing]
}

function numberInput(label: string, min: number, max: number, value: number, disabled: boolean) {
  const input = document.createElement('input')
  input.type = 'number'
  input.min = String(min)
  input.max = String(max)
  input.step = '1'
  input.value = String(value)
  input.disabled = disabled
  input.setAttribute('aria-label', label)
  return input
}

function parseBoundedInteger(raw: string, min: number, max: number): number | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const parsed = Number(trimmed)
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) return null
  return parsed
}

// Toggle buttons plus a confirm button, for choices of several options.
function multiSelect(
  options: { value: string; label: string; imageUrl?: string; cardName?: string }[],
  min: number,
  max: number,
  disabled: boolean,
  onChoose: Choose,
  attachPreview?: AttachDecisionPreview,
): HTMLElement[] {
  const selected = new Set<string>()
  const confirm = button('', disabled, () => onChoose({ values: [...selected] }), 'load-card-button')
  const refresh = () => {
    confirm.textContent = `Confirm (${selected.size} chosen)`
    confirm.disabled = disabled || selected.size < min || selected.size > max
  }
  const hasCardImages = options.some((option) => Boolean(option.imageUrl))
  const cardToggles: HTMLElement[] = []
  const textToggles: HTMLElement[] = []
  for (const option of options) {
    if (option.imageUrl) {
      const { element, caption } = cardOptionButton(
        option.label,
        option.imageUrl,
        option.cardName ?? option.label,
        disabled,
        () => {
          if (selected.has(option.value)) selected.delete(option.value)
          else if (selected.size < max) selected.add(option.value)
          const isSelected = selected.has(option.value)
          caption.textContent = isSelected ? `✓ ${option.label}` : option.label
          element.setAttribute('aria-pressed', String(isSelected))
          refresh()
        },
        attachPreview,
      )
      element.setAttribute('aria-pressed', 'false')
      cardToggles.push(element)
    } else {
      const toggle = button(option.label, disabled, () => {
        if (selected.has(option.value)) selected.delete(option.value)
        else if (selected.size < max) selected.add(option.value)
        toggle.textContent = selected.has(option.value) ? `✓ ${option.label}` : option.label
        toggle.setAttribute('aria-pressed', String(selected.has(option.value)))
        refresh()
      })
      toggle.setAttribute('aria-pressed', 'false')
      textToggles.push(toggle)
    }
  }
  refresh()
  return hasCardImages
    ? wrapCardGrid(cardToggles, [...textToggles, confirm])
    : [...textToggles, confirm]
}

// Click cards in the wanted order, then confirm.
function orderControls(
  options: { id: string; name: string; imageUrl?: string }[],
  disabled: boolean,
  onChoose: Choose,
  attachPreview?: AttachDecisionPreview,
) {
  const order: string[] = []
  const confirm = button('', disabled, () => onChoose({ values: [...order] }), 'load-card-button')
  const refresh = () => {
    confirm.textContent = `Confirm order (${order.length}/${options.length})`
    confirm.disabled = disabled || order.length !== options.length
  }
  const hasCardImages = options.some((option) => Boolean(option.imageUrl))
  const cardButtons: HTMLElement[] = []
  const textButtons: HTMLElement[] = []
  for (const option of options) {
    if (option.imageUrl) {
      const { element, caption } = cardOptionButton(
        option.name,
        option.imageUrl,
        option.name,
        disabled,
        () => {
          order.push(option.id)
          caption.textContent = `#${order.length}: ${option.name}`
          element.disabled = true
          refresh()
        },
        attachPreview,
      )
      cardButtons.push(element)
    } else {
      const pick = button(option.name, disabled, () => {
        order.push(option.id)
        pick.textContent = `#${order.length}: ${option.name}`
        pick.disabled = true
        refresh()
      })
      textButtons.push(pick)
    }
  }
  refresh()
  return hasCardImages
    ? wrapCardGrid(cardButtons, [...textButtons, confirm])
    : [...textButtons, confirm]
}

// One number per recipient; confirm when they add up to the total.
function distributeControls(decision: Extract<EffectDecision, { type: 'distribute' }>, disabled: boolean,
  onChoose: Choose) {
  const inputs = decision.options.map((option) => numberInput(option.label, decision.minEach, decision.total,
    decision.minEach, disabled))
  const readValues = (): number[] | null => {
    const parsed: number[] = []
    for (const input of inputs) {
      const value = parseBoundedInteger(input.value, decision.minEach, decision.total)
      if (value === null) return null
      parsed.push(value)
    }
    return parsed
  }
  const confirm = button('', disabled, () => {
    const values = readValues()
    if (!values) return
    const total = values.reduce((sum, value) => sum + value, 0)
    if (decision.upTo === true ? total > decision.total : total !== decision.total) return
    onChoose({
      distribution: Object.fromEntries(decision.options.map((option, index) => [option.value, values[index]])),
    })
  }, 'load-card-button')
  const refresh = () => {
    const values = readValues()
    const total = values
      ? values.reduce((sum, value) => sum + value, 0)
      : inputs.reduce((sum, input) => sum + (Number.isFinite(Number(input.value)) ? Number(input.value) : 0), 0)
    confirm.textContent = `Confirm (${total}/${decision.total})`
    confirm.disabled = disabled || values === null
      || (decision.upTo === true ? total > decision.total : total !== decision.total)
  }
  const rows = decision.options.map((option, index) => {
    const row = document.createElement('label')
    row.textContent = `${option.label} `
    inputs[index].addEventListener('input', refresh)
    row.append(inputs[index])
    return row
  })
  refresh()
  return [...rows, confirm]
}

// Suggested names as buttons, plus a text field for any other name.
function nameControls(decision: Extract<EffectDecision, { type: 'chooseName' }>, disabled: boolean, onChoose: Choose) {
  const label = decision.nameKind === 'creatureType' ? 'Creature type' : decision.nameKind === 'landName' ? 'Land card name' : 'Card name'
  const input = document.createElement('input')
  input.type = 'text'
  input.maxLength = 120
  input.disabled = disabled
  input.setAttribute('aria-label', label)
  input.placeholder = label
  const confirm = button(`Choose this ${decision.nameKind === 'creatureType' ? 'creature type' : 'name'}`, disabled,
    () => { if (input.value.trim()) onChoose({ value: input.value.trim() }) }, 'load-card-button')
  return [
    ...decision.suggestions.map((name) => button(name, disabled, () => onChoose({ value: name }))),
    input,
    confirm,
  ]
}

function renderSingleSelectOptions(
  options: { value: string; label: string; imageUrl?: string; cardName?: string }[],
  disabled: boolean,
  onChoose: Choose,
  attachPreview?: AttachDecisionPreview,
): HTMLElement[] {
  if (!options.some((option) => Boolean(option.imageUrl))) {
    return options.map((option) => button(option.label, disabled, () => onChoose({ value: option.value })))
  }
  const cardButtons: HTMLElement[] = []
  const textButtons: HTMLElement[] = []
  for (const option of options) {
    if (option.imageUrl) {
      const { element } = cardOptionButton(
        option.label,
        option.imageUrl,
        option.cardName ?? option.label,
        disabled,
        () => onChoose({ value: option.value }),
        attachPreview,
      )
      cardButtons.push(element)
    } else {
      textButtons.push(button(option.label, disabled, () => onChoose({ value: option.value })))
    }
  }
  return wrapCardGrid(cardButtons, textButtons)
}

export function createEffectDecisionControls(
  decision: EffectDecision | undefined,
  onChoose: Choose,
  disabled: boolean,
  attachPreview?: AttachDecisionPreview,
): HTMLElement[] {
  if (!decision) return []
  switch (decision.type) {
    case 'yesNo':
      return [
        button(decision.yesLabel, disabled, () => onChoose({ value: 'yes' })),
        button(decision.noLabel, disabled, () => onChoose({ value: 'no' })),
      ]
    case 'choosePlayer':
      return [
        ...decision.options.map((option) => button(option.name, disabled,
          () => onChoose({ value: String(option.seatId) }))),
        ...(decision.optional ? [button('Choose nobody', disabled, () => onChoose({ value: 'none' }))] : []),
      ]
    case 'chooseOption':
      return renderSingleSelectOptions(decision.options, disabled, onChoose, attachPreview)
    case 'chooseNumber': {
      const input = numberInput('Number', decision.min, decision.max, decision.min, disabled)
      const confirm = button('Confirm', disabled, () => {
        const parsed = parseBoundedInteger(input.value, decision.min, decision.max)
        if (parsed === null) return
        onChoose({ value: String(parsed) })
      }, 'load-card-button')
      const refresh = () => {
        confirm.disabled = disabled || parseBoundedInteger(input.value, decision.min, decision.max) === null
      }
      input.addEventListener('input', refresh)
      refresh()
      return [input, confirm]
    }
    case 'chooseName':
      return nameControls(decision, disabled, onChoose)
    case 'look': {
      if (decision.cards.some((card) => Boolean(card.imageUrl))) {
        const cardItems = decision.cards.map((card) => {
          const item = document.createElement('div')
          item.className = 'decision-look-card landcycling-card-choice'
          if (card.imageUrl) {
            const image = document.createElement('img')
            image.src = sanitizeCardImageUrl(card.imageUrl)
            image.alt = ''
            image.loading = 'lazy'
            item.append(image)
            attachPreview?.(item, card.imageUrl, card.name)
          }
          const caption = document.createElement('span')
          caption.textContent = card.name
          item.append(caption)
          return item
        })
        return wrapCardGrid(cardItems, [button('Done looking', disabled, () => onChoose({ value: 'done' }), 'load-card-button')])
      }
      const list = document.createElement('p')
      list.textContent = decision.cards.map((card) => card.name).join(', ')
      return [list, button('Done looking', disabled, () => onChoose({ value: 'done' }), 'load-card-button')]
    }
    case 'orderObjects':
      return orderControls(decision.options, disabled, onChoose, attachPreview)
    case 'distribute':
      return distributeControls(decision, disabled, onChoose)
    case 'payCost':
      // With hybrid mana, one button per affordable way to pay.
      return [
        ...(decision.ways && decision.ways.length > 0
          ? decision.ways.map((way) => button(way.label, disabled, () => onChoose({ value: way.value })))
          : [button(decision.payLabel, disabled || !decision.canPay, () => onChoose({ value: 'pay' }))]),
        button(decision.declineLabel, disabled, () => onChoose({ value: 'decline' })),
      ]
    case 'chooseObjects':
    case 'chooseMode': {
      const options = decision.type === 'chooseObjects'
        ? decision.options.map((option) => ({
          value: option.id,
          label: option.name,
          ...(option.imageUrl ? { imageUrl: option.imageUrl, cardName: option.name } : {}),
        }))
        : decision.options
      if (decision.min === 1 && decision.max === 1) {
        return renderSingleSelectOptions(options, disabled, onChoose, attachPreview)
      }
      return multiSelect(options, decision.min, decision.max, disabled, onChoose, attachPreview)
    }
    default:
      return []
  }
}

export const PENDING_KEYWORD_CHOICE_RENDERERS: Partial<
  Record<PendingKeywordChoice['kind'], PendingChoiceRenderer>
> = Object.freeze({
  'effect-decision': (pending, onChoose, disabled, attachPreview) =>
    createEffectDecisionControls(pending.decision, onChoose, disabled, attachPreview),
})
