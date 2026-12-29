import type { InspectableCard } from '../domain/card-inspect-model.ts'
import type { EffectDecision } from '../../shared/types/game-state.ts'

export type Choose = (choice: { value: string }) => void
export type AttachDecisionPreview = (
  element: HTMLElement,
  imageUrl: string,
  name: string,
  inspectCard?: InspectableCard,
  zoneLabel?: string,
) => void

export type CardNamePickerDeps = {
  button: (label: string, disabled: boolean, onClick: () => void, className?: string) => HTMLButtonElement
  cardOptionButton: (
    label: string,
    imageUrl: string,
    cardName: string,
    disabled: boolean,
    onClick: () => void,
    attachPreview?: AttachDecisionPreview,
    inspectCard?: InspectableCard,
  ) => { element: HTMLButtonElement }
  wrapCardGrid: (cardButtons: HTMLElement[], textButtons: HTMLElement[]) => HTMLElement[]
}

let cachedCreatureTypes: string[] | null = null
let creatureTypesPromise: Promise<string[]> | null = null

function loadCreatureTypes(): Promise<string[]> {
  if (cachedCreatureTypes) return Promise.resolve(cachedCreatureTypes)
  if (!creatureTypesPromise) {
    creatureTypesPromise = (async () => {
      if (typeof fetch !== 'function') return []
      try {
        const response = await fetch('/api/cards/creature-types')
        if (!response.ok) return []
        const data = await response.json() as { creatureTypes?: unknown }
        if (Array.isArray(data?.creatureTypes)) {
          const list = data.creatureTypes.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
          if (list.length > 0) cachedCreatureTypes = list
          return list
        }
        return []
      } catch {
        return []
      } finally {
        if (!cachedCreatureTypes) creatureTypesPromise = null
      }
    })()
  }
  return creatureTypesPromise
}

export function creatureTypeControls(
  decision: Extract<EffectDecision, { type: 'chooseName' }>,
  disabled: boolean,
  onChoose: Choose,
  makeButton: CardNamePickerDeps['button'],
): HTMLElement[] {
  const excluded = new Set((decision.excludeCreatureTypes ?? []).map((type) => type.toLocaleLowerCase('en')))
  const suggested = (Array.isArray(decision.suggestions) ? decision.suggestions : []).filter((type) => !excluded.has(type.toLocaleLowerCase('en')))
  const wrapper = document.createElement('div')
  wrapper.className = 'creature-type-picker'

  const input = document.createElement('input')
  input.type = 'search'
  input.className = 'creature-type-picker-input'
  input.maxLength = 60
  input.disabled = disabled
  input.autocomplete = 'off'
  input.setAttribute('aria-label', 'Creature type')
  input.placeholder = 'Search or pick a creature type...'

  const status = document.createElement('div')
  status.className = 'creature-type-picker-status'
  status.setAttribute('aria-live', 'polite')

  const list = document.createElement('div')
  list.className = 'creature-type-picker-list'
  list.setAttribute('role', 'listbox')
  list.setAttribute('aria-label', 'Available creature types')

  let allTypes: string[] = [...new Set(suggested)]
  let catalogLoaded = false

  const findExactMatch = (raw: string): string | undefined => {
    const query = raw.trim().replace(/\s+/g, ' ').toLocaleLowerCase('en')
    if (!query || excluded.has(query)) return undefined
    return allTypes.find((type) => type.toLocaleLowerCase('en') === query)
  }

  const confirm = makeButton('Choose this creature type', true, () => {
    const raw = input.value.trim().replace(/\s+/g, ' ')
    const exact = findExactMatch(raw)
    if (exact) {
      onChoose({ value: exact })
    } else if (!catalogLoaded && raw && !excluded.has(raw.toLocaleLowerCase('en'))) {
      onChoose({ value: raw })
    }
  }, 'load-card-button')

  const renderList = () => {
    const query = input.value.trim().toLocaleLowerCase('en')
    const matches = query
      ? allTypes.filter((type) => type.toLocaleLowerCase('en').includes(query))
      : allTypes
    const exact = findExactMatch(input.value)
    confirm.disabled = disabled || !(exact || (!catalogLoaded && input.value.trim().length > 0 && !excluded.has(query)))
    const sorted = query
      ? [
        ...matches.filter((type) => type.toLocaleLowerCase('en').startsWith(query)),
        ...matches.filter((type) => !type.toLocaleLowerCase('en').startsWith(query)),
      ]
      : matches

    list.replaceChildren(...sorted.map((type) => {
      const option = makeButton(type, disabled, () => onChoose({ value: type }))
      option.setAttribute('role', 'option')
      return option
    }))
    if (sorted.length === 0) {
      status.textContent = catalogLoaded ? 'No matching creature type.' : 'Loading creature types...'
    } else {
      status.textContent = query
        ? `${sorted.length} matching creature type${sorted.length === 1 ? '' : 's'}`
        : `${sorted.length} creature types available`
    }
  }

  input.addEventListener('input', renderList)
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return
    event.preventDefault()
    const exact = findExactMatch(input.value)
    if (exact) {
      onChoose({ value: exact })
      return
    }
    const query = input.value.trim().toLocaleLowerCase('en')
    const matches = query ? allTypes.filter((type) => type.toLocaleLowerCase('en').includes(query)) : []
    if (matches.length === 1) {
      onChoose({ value: matches[0]! })
    } else if (!catalogLoaded && query && !excluded.has(query)) {
      onChoose({ value: input.value.trim().replace(/\s+/g, ' ') })
    }
  })

  wrapper.append(input, status, list, confirm)
  renderList()

  void loadCreatureTypes().then((fetched) => {
    if (!wrapper.isConnected && fetched.length === 0) return
    const merged = new Map<string, string>()
    for (const type of suggested) {
      const key = type.toLocaleLowerCase('en')
      if (!excluded.has(key)) merged.set(key, type)
    }
    for (const type of fetched) {
      const key = type.toLocaleLowerCase('en')
      if (!excluded.has(key) && !merged.has(key)) merged.set(key, type)
    }
    if (merged.size > 0) {
      allTypes = [...merged.values()]
      catalogLoaded = fetched.length > 0
      renderList()
    }
  })

  return [wrapper]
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
  if (decision.nameKind === 'creatureType') {
    return creatureTypeControls(decision, disabled, onChoose, button)
  }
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
  const suggestionSnapshots = decision.suggestionCardSnapshots ?? {}
  if (suggestions.length > 0) {
    const cardButtons: HTMLElement[] = []
    const textButtons: HTMLElement[] = []
    for (const name of suggestions) {
      const imageUrl = suggestionCardByName.get(name)
      if (imageUrl) {
        const snapshot = suggestionSnapshots[name]
        const { element } = cardOptionButton(
          name,
          imageUrl,
          name,
          disabled,
          () => onChoose({ value: name }),
          attachPreview,
          snapshot,
        )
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
      const payload = await response.json() as {
        cards?: Array<Partial<InspectableCard> & { name?: string; type_line?: string; imageUrl?: string }>
      }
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
          const inspectCard: InspectableCard = {
            ...card,
            id: card.id ?? name,
            name,
            type_line: card.type_line ?? '',
            imageUrl: card.imageUrl,
          }
          const { element } = cardOptionButton(
            name,
            card.imageUrl,
            name,
            disabled,
            () => onChoose({ value: name }),
            attachPreview,
            inspectCard,
          )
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
