// Browser controls for generic effect-engine decisions. One renderer per
// decision type; the server validates every submitted answer again.

import type { InspectableCard } from '../domain/card-inspect-model.ts'
import { sanitizeCardImageUrl } from '../domain/card-lookup.ts'
import {
  attachCardViewPreview,
  createCardImageElement,
  resolveCardImageUrl,
} from '../ui/card-view.ts'
import {
  resolveGalleryTargetEntry,
  tryRenderDecisionMultiSelectGallery,
  tryRenderDecisionSingleSelectGallery,
  type DecisionGalleryOption,
  type DialogGalleryContext,
} from '../ui/decision-dialog-chrome.ts'
import { createPlayerTargetGalleryTile } from '../ui/target-gallery.ts'
import {
  cardNameSearchControls,
  type AttachDecisionPreview,
} from './decision-card-name-picker.ts'
import type { DecisionUiGroup, EffectDecision, PendingKeywordChoice } from '../models.ts'

type DecisionSelection = { value: string } | { values: string[] }
  | { distribution: Record<string, number> }

type ChoiceSelection = DecisionSelection | { seatId: number }

interface ChoiceButtonOption {
  label: string
  value: string
  seatId?: number
}

type Choose = (selection: DecisionSelection) => void

type PendingChoiceRenderer = (
  pending: PendingKeywordChoice,
  onChoose: (selection: ChoiceSelection) => void,
  disabled: boolean,
  attachPreview?: AttachDecisionPreview,
  galleryContext?: DialogGalleryContext,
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
  inspectCard?: InspectableCard,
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
  attachPreview?.(element, imageUrl, previewName, inspectCard)
  return { element, caption }
}

function wrapCardGrid(cards: HTMLElement[], trailing: HTMLElement[] = []): HTMLElement[] {
  if (cards.length === 0) return trailing
  const grid = document.createElement('div')
  grid.className = 'decision-card-grid landcycling-card-choices'
  grid.append(...cards)
  return [grid, ...trailing]
}

function maybeAttachSearchFilter(nodes: HTMLElement[], searchMode: boolean): HTMLElement[] {
  if (!searchMode) return nodes
  const gallery = nodes.find((node) =>
    node.classList.contains('combat-attacker-gallery') || node.classList.contains('decision-card-grid'))
  if (!gallery) return nodes
  const tiles = [...gallery.children].filter((el): el is HTMLElement => el instanceof HTMLElement)
  if (tiles.length <= 6) return nodes

  const filterInput = document.createElement('input')
  filterInput.type = 'search'
  filterInput.className = 'unified-search-filter'
  filterInput.dataset.testid = 'unified-search-filter'
  filterInput.autocomplete = 'off'
  filterInput.placeholder = `Filter ${tiles.length} legal cards by name...`
  filterInput.setAttribute('aria-label', 'Filter legal search targets')
  filterInput.addEventListener('input', () => {
    const query = filterInput.value.trim().toLocaleLowerCase('en')
    for (const tile of tiles) {
      const text = (tile.getAttribute('aria-label') ?? tile.textContent ?? '').toLocaleLowerCase('en')
      tile.hidden = query.length > 0 && !text.includes(query)
    }
  })
  return [filterInput, ...nodes]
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

// Detect power-set modal combination options ("A", "B", "A + B") generated by
// `triggerModeCombinations` (e.g. Black Market Connections) and collapse them
// back into multi-select checkboxes that resolve to the matching combo value.
function detectCombinationOptions(
  options: DecisionGalleryOption[],
): {
  baseOptions: { value: string; label: string }[]
  resolveComboValue: (selectedIndices: string[]) => string | null
} | null {
  if (options.length < 3) return null
  const singles = options.filter((opt) => !opt.label.includes(' + '))
  const combos = options.filter((opt) => opt.label.includes(' + '))
  if (singles.length < 2 || combos.length === 0) return null
  if (singles.some((opt) => opt.imageUrl)) return null

  const comboToValue = new Map<string, string>()
  for (const single of singles) comboToValue.set(single.label, single.value)
  for (const combo of combos) comboToValue.set(combo.label, combo.value)

  const baseOptions = singles.map((single, index) => ({
    value: String(index),
    label: single.label,
  }))
  const resolveComboValue = (selectedIndices: string[]): string | null => {
    const sorted = selectedIndices
      .map((s) => Number(s))
      .filter((n) => Number.isInteger(n) && n >= 0 && n < singles.length)
      .sort((a, b) => a - b)
    if (sorted.length === 0) return null
    const joined = sorted.map((idx) => singles[idx]!.label).join(' + ')
    if (comboToValue.has(joined)) return comboToValue.get(joined)!
    const truncated = joined.slice(0, 200)
    if (comboToValue.has(truncated)) return comboToValue.get(truncated)!
    const prefixMatch = combos.find((opt) => joined.startsWith(opt.label) && opt.label.length >= 180)
    return prefixMatch?.value ?? null
  }
  return { baseOptions, resolveComboValue }
}

function multiSelect(
  options: DecisionGalleryOption[],
  min: number,
  max: number,
  disabled: boolean,
  onChoose: Choose,
  attachPreview?: AttachDecisionPreview,
  galleryContext?: DialogGalleryContext,
  uiGroup?: DecisionUiGroup,
): HTMLElement[] {
  const searchMode = uiGroup === 'search'
  const allowNumericSeatId = uiGroup === 'targeting'
  const selected = new Set<string>()
  const confirm = button('', disabled, () => onChoose({ values: [...selected] }), 'load-card-button')
  const refresh = () => {
    confirm.textContent = `Confirm (${selected.size} chosen)`
    confirm.disabled = disabled || selected.size < min || selected.size > max
  }
  const galleryNodes = tryRenderDecisionMultiSelectGallery({
    options,
    max,
    disabled,
    selected,
    refresh,
    confirmButton: confirm,
    makeTextToggle: (option) => {
      const toggle = button(option.label, disabled, () => {
        if (selected.has(option.value)) selected.delete(option.value)
        else if (selected.size < max) selected.add(option.value)
        toggle.textContent = selected.has(option.value) ? `✓ ${option.label}` : option.label
        toggle.setAttribute('aria-pressed', String(selected.has(option.value)))
        refresh()
      })
      toggle.setAttribute('aria-pressed', 'false')
      return toggle
    },
    galleryContext,
    allowNumericSeatId,
    searchMode,
  })
  if (galleryNodes) return maybeAttachSearchFilter(galleryNodes, searchMode)
  const hasCardImages = options.some((option) => Boolean(option.imageUrl))
  const cardToggles: HTMLElement[] = []
  const textToggles: HTMLElement[] = []
  for (const option of options) {
    if (option.imageUrl) {
      const { element, caption } = cardOptionButton(
        searchMode ? (option.cardName ?? option.label) : option.label,
        option.imageUrl,
        option.cardName ?? option.label,
        disabled,
        () => {
          if (selected.has(option.value)) selected.delete(option.value)
          else if (selected.size < max) selected.add(option.value)
          const isSelected = selected.has(option.value)
          const baseLabel = searchMode ? (option.cardName ?? option.label) : option.label
          caption.textContent = isSelected ? `✓ ${baseLabel}` : baseLabel
          element.setAttribute('aria-pressed', String(isSelected))
          refresh()
        },
        attachPreview,
        option.cardSnapshot,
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
  const out = hasCardImages
    ? wrapCardGrid(cardToggles, [...textToggles, confirm])
    : [...textToggles, confirm]
  return maybeAttachSearchFilter(out, searchMode)
}

function orderControls(
  options: Extract<EffectDecision, { type: 'orderObjects' }>['options'],
  disabled: boolean,
  onChoose: Choose,
  attachPreview?: AttachDecisionPreview,
  galleryContext?: DialogGalleryContext,
) {
  const order: string[] = []
  const confirm = button('', disabled, () => onChoose({ values: [...order] }), 'load-card-button')
  const refresh = () => {
    confirm.textContent = `Confirm order (${order.length}/${options.length})`
    confirm.disabled = disabled || order.length !== options.length
  }
  const seats = galleryContext?.getSeats() ?? []
  const getSeatDisplayName = galleryContext?.getSeatDisplayName
  const distinctOwnerSeats = new Set(
    options.map((opt) => opt.seatId).filter((id): id is number => id !== undefined),
  ).size > 1
  const hasCardImages = options.some((option) => Boolean(option.imageUrl || option.cardSnapshot?.imageUrl))
  const cardButtons: HTMLElement[] = []
  const textButtons: HTMLElement[] = []
  for (const option of options) {
    const imgUrl = option.imageUrl ?? option.cardSnapshot?.imageUrl
    if (imgUrl) {
      const ownerSeat = distinctOwnerSeats && option.seatId !== undefined
        ? seats.find((s) => s.id === option.seatId)
        : undefined
      const ownerSuffix = ownerSeat && getSeatDisplayName ? ` (${getSeatDisplayName(ownerSeat)})` : ''
      const displayLabel = `${option.name}${ownerSuffix}`
      const { element, caption } = cardOptionButton(
        displayLabel,
        imgUrl,
        option.name,
        disabled,
        () => {
          order.push(option.id)
          caption.textContent = `#${order.length}: ${displayLabel}`
          element.disabled = true
          refresh()
        },
        attachPreview,
        option.cardSnapshot,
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

function distributeControls(
  decision: Extract<EffectDecision, { type: 'distribute' }>,
  disabled: boolean,
  onChoose: Choose,
  galleryContext?: DialogGalleryContext,
) {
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
      distribution: Object.fromEntries(decision.options.map((option, index) => [option.value, values[index]!])),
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
  const seats = galleryContext?.getSeats() ?? []
  const turnState = galleryContext?.getTurnState()
  const getSeatDisplayName = galleryContext?.getSeatDisplayName
  const rows = decision.options.map((option, index) => {
    const row = document.createElement('label')
    row.className = 'unified-divide-row'
    const resolved = seats.length > 0
      ? resolveGalleryTargetEntry({
        seats,
        turnState,
        cardId: option.value,
        fallbackCard: option.cardSnapshot,
        fallbackOwnerSeatId: option.seatId,
        fallbackZone: option.zone,
      })
      : undefined
    const info = document.createElement('span')
    info.className = 'unified-divide-target-info'
    if (resolved?.kind === 'card') {
      const imgUrl = resolveCardImageUrl(resolved.card)
      const thumb = createCardImageElement(document, {
        imageUrl: imgUrl,
        alt: resolved.card.name,
        className: 'unified-divide-thumb',
      })
      info.append(thumb)
      const textWrap = document.createElement('span')
      textWrap.className = 'unified-divide-text'
      const nameSpan = document.createElement('span')
      nameSpan.className = 'unified-divide-name'
      nameSpan.textContent = resolved.card.name
      textWrap.append(nameSpan)
      if (resolved.ownerSeat && getSeatDisplayName) {
        const ownerSpan = document.createElement('span')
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
    } else if (resolved?.kind === 'player') {
      const pName = getSeatDisplayName ? getSeatDisplayName(resolved.seat) : option.label
      info.textContent = `${pName} (${resolved.seat.lifeTotal} life) `
    } else {
      info.textContent = `${option.label} `
    }
    inputs[index]!.addEventListener('input', refresh)
    row.append(info, inputs[index]!)
    return row
  })
  refresh()
  return [...rows, confirm]
}

function renderSingleSelectOptions(
  options: DecisionGalleryOption[],
  disabled: boolean,
  onChoose: Choose,
  attachPreview?: AttachDecisionPreview,
  galleryContext?: DialogGalleryContext,
  uiGroup?: DecisionUiGroup,
): HTMLElement[] {
  const searchMode = uiGroup === 'search'
  const allowNumericSeatId = uiGroup === 'targeting'
  const galleryNodes = tryRenderDecisionSingleSelectGallery({
    options,
    disabled,
    onChooseValue: (value) => onChoose({ value }),
    makeTextButton: (label, onClick) => button(label, disabled, onClick),
    galleryContext,
    allowNumericSeatId,
    searchMode,
  })
  if (galleryNodes) return maybeAttachSearchFilter(galleryNodes, searchMode)
  if (!options.some((option) => Boolean(option.imageUrl))) {
    return options.map((option) => button(option.label, disabled, () => onChoose({ value: option.value })))
  }
  const cardButtons: HTMLElement[] = []
  const textButtons: HTMLElement[] = []
  for (const option of options) {
    if (option.imageUrl) {
      const { element } = cardOptionButton(
        searchMode ? (option.cardName ?? option.label) : option.label,
        option.imageUrl,
        option.cardName ?? option.label,
        disabled,
        () => onChoose({ value: option.value }),
        attachPreview,
        option.cardSnapshot,
      )
      cardButtons.push(element)
    } else {
      textButtons.push(button(option.label, disabled, () => onChoose({ value: option.value })))
    }
  }
  return maybeAttachSearchFilter(wrapCardGrid(cardButtons, textButtons), searchMode)
}

export function createEffectDecisionControls(
  decision: EffectDecision | undefined,
  onChoose: Choose,
  disabled: boolean,
  attachPreview?: AttachDecisionPreview,
  galleryContext?: DialogGalleryContext,
  uiGroup?: DecisionUiGroup,
): HTMLElement[] {
  if (!decision) return []
  switch (decision.type) {
    case 'yesNo':
      return [
        button(decision.yesLabel, disabled, () => onChoose({ value: 'yes' })),
        button(decision.noLabel, disabled, () => onChoose({ value: 'no' })),
      ]
    case 'choosePlayer': {
      const seats = galleryContext?.getSeats() ?? []
      const turnState = galleryContext?.getTurnState()
      const getSeatDisplayName = galleryContext?.getSeatDisplayName
      if (seats.length > 0 && decision.options.some((opt) => seats.some((s) => s.id === opt.seatId))) {
        const gallery = document.createElement('div')
        gallery.className = 'combat-attacker-gallery'
        gallery.setAttribute('role', 'group')
        gallery.setAttribute('aria-label', 'Players')
        const trailing: HTMLElement[] = []
        for (const opt of decision.options) {
          const seat = seats.find((s) => s.id === opt.seatId)
          if (seat) {
            const tile = createPlayerTargetGalleryTile({
              doc: document,
              seat,
              displayName: getSeatDisplayName ? getSeatDisplayName(seat) : opt.name,
              ariaLabel: opt.name,
              onSelect: () => { if (!disabled) onChoose({ value: String(opt.seatId) }) },
              cardPreview: galleryContext?.cardPreview,
              seats,
              turnState,
              getSeatDisplayName,
            })
            tile.disabled = disabled
            gallery.append(tile)
          } else {
            trailing.push(button(opt.name, disabled, () => onChoose({ value: String(opt.seatId) })))
          }
        }
        if (decision.optional) {
          trailing.push(button('Choose nobody', disabled, () => onChoose({ value: 'none' })))
        }
        if (trailing.length > 0) {
          const actions = document.createElement('div')
          actions.className = 'target-gallery-actions'
          actions.append(...trailing)
          return [gallery, actions]
        }
        return [gallery]
      }
      return [
        ...decision.options.map((option) => button(option.name, disabled,
          () => onChoose({ value: String(option.seatId) }))),
        ...(decision.optional ? [button('Choose nobody', disabled, () => onChoose({ value: 'none' }))] : []),
      ]
    }
    case 'chooseOption':
      return renderSingleSelectOptions(decision.options, disabled, onChoose, attachPreview, galleryContext, uiGroup)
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
      return cardNameSearchControls(decision, disabled, onChoose, { button, cardOptionButton, wrapCardGrid }, attachPreview)
    case 'look': {
      const seats = galleryContext?.getSeats() ?? []
      const getSeatDisplayName = galleryContext?.getSeatDisplayName
      if (decision.cards.some((card) => Boolean(card.imageUrl || card.cardSnapshot?.imageUrl))) {
        const cardItems = decision.cards.map((card) => {
          const item = document.createElement('div')
          item.className = 'decision-look-card landcycling-card-choice'
          const imgUrl = card.imageUrl ?? card.cardSnapshot?.imageUrl
          if (imgUrl) {
            const image = document.createElement('img')
            image.src = sanitizeCardImageUrl(imgUrl)
            image.alt = card.name
            image.loading = 'lazy'
            item.append(image)
            attachPreview?.(item, imgUrl, card.name, card.cardSnapshot, card.zone)
          }
          const caption = document.createElement('span')
          const ownerSeat = seats.find((s) => s.id === card.seatId)
          const ownerSuffix = ownerSeat && getSeatDisplayName ? ` (${getSeatDisplayName(ownerSeat)})` : ''
          caption.textContent = `${card.name}${ownerSuffix}`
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
      return orderControls(decision.options, disabled, onChoose, attachPreview, galleryContext)
    case 'distribute':
      return distributeControls(decision, disabled, onChoose, galleryContext)
    case 'payCost': {
      const controls: HTMLElement[] = [
        ...(decision.ways && decision.ways.length > 0
          ? decision.ways.map((way) => button(way.label, disabled, () => onChoose({ value: way.value })))
          : [button(decision.payLabel, disabled || !decision.canPay, () => onChoose({ value: 'pay' }))]),
        button(decision.declineLabel, disabled, () => onChoose({ value: 'decline' })),
      ]
      if (!decision.canPay && decision.mana && (!decision.ways || decision.ways.length === 0)) {
        const hint = document.createElement('p')
        hint.className = 'decision-pay-hint'
        hint.style.cssText = 'margin:4px 0 0;font-size:11px;color:var(--muted);'
        hint.textContent = 'Tap mana sources on the battlefield to float the required mana, then click Pay.'
        controls.push(hint)
      }
      return controls
    }
    case 'chooseObjects':
    case 'chooseMode': {
      const options: DecisionGalleryOption[] = decision.type === 'chooseObjects'
        ? decision.options.map((option) => ({
          value: option.id,
          label: option.name,
          seatId: option.seatId,
          ...(option.imageUrl ? { imageUrl: option.imageUrl, cardName: option.name } : {}),
          ...(option.cardSnapshot ? { cardSnapshot: option.cardSnapshot } : {}),
          ...(option.zone ? { zone: option.zone } : {}),
        }))
        : decision.options
      if (decision.min === 1 && decision.max === 1) {
        const comboSpec = decision.type === 'chooseObjects' ? detectCombinationOptions(options) : null
        if (comboSpec) {
          return multiSelect(
            comboSpec.baseOptions,
            1,
            comboSpec.baseOptions.length,
            disabled,
            (answer) => {
              const selected = 'values' in answer && Array.isArray(answer.values) ? answer.values : []
              const resolved = comboSpec.resolveComboValue(selected)
              if (resolved) onChoose({ value: resolved })
            },
            attachPreview,
          )
        }
        return renderSingleSelectOptions(options, disabled, onChoose, attachPreview, galleryContext, uiGroup)
      }
      return multiSelect(options, decision.min, decision.max, disabled, onChoose, attachPreview, galleryContext, uiGroup)
    }
    default:
      return []
  }
}

export const PENDING_KEYWORD_CHOICE_RENDERERS: Partial<
  Record<PendingKeywordChoice['kind'], PendingChoiceRenderer>
> = Object.freeze({
  'effect-decision': (pending, onChoose, disabled, attachPreview, galleryContext) =>
    createEffectDecisionControls(
      pending.decision,
      onChoose,
      disabled,
      attachPreview,
      galleryContext,
      pending.uiGroup,
    ),
})
