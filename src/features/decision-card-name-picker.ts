import type { EffectDecision } from '../../shared/types/game-state.ts'

export type Choose = (choice: { value: string }) => void
export type AttachDecisionPreview = (element: HTMLElement, imageUrl: string, name: string) => void

export type CardNamePickerDeps = {
  button: (label: string, disabled: boolean, onClick: () => void, className?: string) => HTMLButtonElement
  cardOptionButton: (
    label: string,
    imageUrl: string,
    cardName: string,
    disabled: boolean,
    onClick: () => void,
    attachPreview?: AttachDecisionPreview,
  ) => { element: HTMLButtonElement }
  wrapCardGrid: (cardButtons: HTMLElement[], textButtons: HTMLElement[]) => HTMLElement[]
}

function matchesCardNameDecisionFilter(
  card: { name?: string; type_line?: string },
  decision: Extract<EffectDecision, { type: 'chooseName' }>,
): boolean {
  const typeLine = String(card.type_line ?? '')
  const isLand = /\bLand\b/i.test(typeLine)
  const isBasicLand = /\bBasic\b/i.test(typeLine) && isLand
  if (decision.nameKind === 'landName' && !isLand) return false
  if (decision.excludeLandNames && isLand) return false
  switch (decision.cardNameFilter) {
    case 'creature':
      return /\bCreature\b/i.test(typeLine)
    case 'artifact':
      return /\bArtifact\b/i.test(typeLine)
    case 'nonBasicLand':
      return !isBasicLand
    case 'nonbasicLandCard':
      return isLand && !isBasicLand
    case 'nonartifactNonland':
      return !/\bArtifact\b/i.test(typeLine) && !isLand
    case 'noncreatureNonland':
      return !/\bCreature\b/i.test(typeLine) && !isLand
    default:
      return true
  }
}

export function cardNameSearchControls(
  decision: Extract<EffectDecision, { type: 'chooseName' }>,
  disabled: boolean,
  onChoose: Choose,
  deps: CardNamePickerDeps,
  attachPreview?: AttachDecisionPreview,
): HTMLElement[] {
  const { button, cardOptionButton, wrapCardGrid } = deps
  const suggestions = Array.isArray(decision.suggestions) ? decision.suggestions : []
  if (decision.nameKind === 'planeswalkerType') {
    const input = document.createElement('input')
    input.type = 'text'
    input.maxLength = 120
    input.disabled = disabled
    input.setAttribute('aria-label', 'Planeswalker type')
    input.placeholder = 'Planeswalker type'
    const confirm = button('Choose this type', disabled,
      () => { if (input.value.trim()) onChoose({ value: input.value.trim() }) }, 'load-card-button')
    return [
      ...suggestions.map((name) => button(name, disabled, () => onChoose({ value: name }))),
      input,
      confirm,
    ]
  }

  const label = decision.nameKind === 'landName' ? 'Search land card name...' : 'Search card name...'
  const wrapper = document.createElement('div')
  wrapper.className = 'card-name-search-picker'
  wrapper.dataset.cardNamePicker = decision.nameKind

  const suggestionCards = Array.isArray(decision.suggestionCards) ? decision.suggestionCards : []
  const suggestionCardByName = new Map(suggestionCards.map((entry) => [entry.name, entry.imageUrl]))
  if (suggestions.length > 0) {
    const cardButtons: HTMLElement[] = []
    const textButtons: HTMLElement[] = []
    for (const name of suggestions) {
      const imageUrl = suggestionCardByName.get(name)
      if (imageUrl) {
        const { element } = cardOptionButton(name, imageUrl, name, disabled, () => onChoose({ value: name }), attachPreview)
        cardButtons.push(element)
      } else {
        textButtons.push(button(name, disabled, () => onChoose({ value: name })))
      }
    }
    if (cardButtons.length > 0) {
      wrapper.append(...wrapCardGrid(cardButtons, textButtons))
    } else if (textButtons.length > 0) {
      wrapper.append(...textButtons)
    }
  }

  const searchRow = document.createElement('div')
  searchRow.className = 'card-name-search-row'
  const input = document.createElement('input')
  input.type = 'search'
  input.className = 'card-name-search-input'
  input.maxLength = 120
  input.disabled = disabled
  input.autocomplete = 'off'
  input.setAttribute('aria-label', decision.nameKind === 'landName' ? 'Land card name' : 'Card name')
  input.placeholder = label
  const confirm = button('Choose this name', disabled,
    () => { if (input.value.trim()) onChoose({ value: input.value.trim() }) }, 'load-card-button')
  searchRow.append(input, confirm)

  const status = document.createElement('div')
  status.className = 'card-name-search-status'
  const results = document.createElement('div')
  results.className = 'card-name-search-results'
  wrapper.append(searchRow, status, results)

  let requestId = 0
  let debounceTimer: ReturnType<typeof setTimeout> | null = null
  const runSearch = async (query: string) => {
    const trimmed = query.trim()
    results.replaceChildren()
    if (trimmed.length < 2 || typeof fetch !== 'function') {
      status.textContent = trimmed.length === 1 ? 'Type at least 2 characters to search cards...' : ''
      return
    }
    const currentId = ++requestId
    status.textContent = 'Searching cards...'
    try {
      const response = await fetch(`/api/cards/search?query=${encodeURIComponent(trimmed)}`)
      if (currentId !== requestId) return
      if (!response.ok) {
        status.textContent = ''
        return
      }
      const payload = await response.json() as { cards?: Array<{ name?: string; type_line?: string; imageUrl?: string }> }
      const rawCards = Array.isArray(payload.cards) ? payload.cards : []
      const seen = new Set<string>()
      const legal = rawCards.filter((card) => {
        if (!card?.name || seen.has(card.name)) return false
        if (!matchesCardNameDecisionFilter(card, decision)) return false
        seen.add(card.name)
        return true
      }).slice(0, 24)
      status.textContent = legal.length > 0 ? `Matching cards (${legal.length})` : 'No matching legal cards found.'
      const cardButtons: HTMLElement[] = []
      const textButtons: HTMLElement[] = []
      for (const card of legal) {
        const name = card.name!
        if (card.imageUrl) {
          const { element } = cardOptionButton(name, card.imageUrl, name, disabled, () => onChoose({ value: name }), attachPreview)
          cardButtons.push(element)
        } else {
          textButtons.push(button(name, disabled, () => onChoose({ value: name })))
        }
      }
      if (cardButtons.length > 0) {
        results.append(...wrapCardGrid(cardButtons, textButtons))
      } else {
        results.append(...textButtons)
      }
    } catch {
      if (currentId === requestId) status.textContent = ''
    }
  }

  input.addEventListener('input', () => {
    if (debounceTimer) clearTimeout(debounceTimer)
    debounceTimer = setTimeout(() => { void runSearch(input.value) }, 150)
  })
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && input.value.trim()) {
      event.preventDefault()
      onChoose({ value: input.value.trim() })
    }
  })

  return [wrapper]
}
