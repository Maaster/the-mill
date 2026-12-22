import type { CardCollectionIdentifier, CardTag, CardTypeTag, DeckListEntry, ParsedDecklist, ScryfallCard, ScryfallCollectionResponse, ScryfallRelatedCard } from '../models.ts'

const CARD_TYPE_TAGS: CardTypeTag[] = [
  'Land', 'Creature', 'Planeswalker', 'Artifact', 'Enchantment', 'Instant', 'Sorcery', 'Battle',
]

export function getDeckUrlImporter(value: string): { providerName: string; eventName: 'fetch-moxfield-deck' | 'fetch-archidekt-deck' } {
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    throw new Error('Enter a valid Moxfield or Archidekt deck URL.')
  }

  if (url.protocol !== 'https:' || url.username || url.password || url.port) {
    throw new Error('Use a public HTTPS Moxfield or Archidekt deck link.')
  }
  if (['moxfield.com', 'www.moxfield.com'].includes(url.hostname)) {
    return { providerName: 'Moxfield', eventName: 'fetch-moxfield-deck' }
  }
  if (['archidekt.com', 'www.archidekt.com'].includes(url.hostname)) {
    return { providerName: 'Archidekt', eventName: 'fetch-archidekt-deck' }
  }
  throw new Error('Use a public Moxfield or Archidekt deck URL.')
}

export function getDeckEntryKey(entry: Pick<DeckListEntry, 'name' | 'set' | 'collectorNumber'>): string {
  const nameKey = entry.name.trim().toLowerCase()
  const setKey = entry.set?.trim().toLowerCase() ?? ''
  const cnKey = entry.collectorNumber?.trim().toLowerCase() ?? ''
  if (!setKey) return nameKey
  return cnKey ? `${nameKey} (${setKey}) ${cnKey}` : `${nameKey} (${setKey})`
}

export function parseCardSpec(rawSpec: string): { name: string; set?: string; collectorNumber?: string } {
  let spec = rawSpec.trim()
  let previous: string
  do {
    previous = spec
    spec = spec
      .replace(/(?:\s+\*[A-Za-z0-9]+\*)+\s*$/g, '')
      .replace(/\s+\[[^\]]+\]\s*$/g, '')
      .replace(/\s+\^[^^]+\^\s*$/g, '')
      .trim()
  } while (spec !== previous)

  const withCollectorMatch = spec.match(/^(.+?)\s+\(([A-Za-z0-9]{2,6})\)\s+([^\s]+)$/)
  if (withCollectorMatch && /[A-Za-z]/.test(withCollectorMatch[2])) {
    return {
      name: withCollectorMatch[1].trim(),
      set: withCollectorMatch[2].toLowerCase(),
      collectorNumber: withCollectorMatch[3].trim(),
    }
  }

  const setOnlyMatch = spec.match(/^(.+?)\s+\(([A-Za-z0-9]{2,6})\)$/)
  if (setOnlyMatch
    && /[A-Za-z]/.test(setOnlyMatch[2])
    && (setOnlyMatch[2] === setOnlyMatch[2].toUpperCase() || setOnlyMatch[2] === setOnlyMatch[2].toLowerCase())) {
    return {
      name: setOnlyMatch[1].trim(),
      set: setOnlyMatch[2].toLowerCase(),
    }
  }

  return { name: spec }
}

export function parseDecklist(text: string): ParsedDecklist {
  const commanders = new Map<string, DeckListEntry>()
  const main = new Map<string, DeckListEntry>()
  const sideboard = new Map<string, DeckListEntry>()
  const commanderTotals = new Map<string, number>()
  const mainTotals = new Map<string, number>()
  const sideboardTotals = new Map<string, number>()
  let activeSection: 'commander' | 'main' | 'sideboard' = 'main'

  for (const [index, rawLine] of text.split(/\r?\n/).entries()) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#') || line.startsWith('//')) continue

    const header = line.toLowerCase().replace(/:$/, '')
    if (header === 'deck' || header === 'main' || header === 'mainboard') {
      activeSection = 'main'
      continue
    }
    if (header === 'commander' || header === 'commanders') {
      activeSection = 'commander'
      continue
    }
    if (header === 'sideboard' || header === 'side board') {
      activeSection = 'sideboard'
      continue
    }

    const match = line.match(/^(\d+)\s*x?\s+(.+)$/i)
    if (!match) throw new Error(`Line ${index + 1}: use a quantity followed by a card name.`)

    const quantity = Number(match[1])
    const { name, set, collectorNumber } = parseCardSpec(match[2])
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 250 || !name) {
      throw new Error(`Line ${index + 1}: enter a valid card quantity and name.`)
    }

    const entries = activeSection === 'commander' ? commanders : activeSection === 'main' ? main : sideboard
    const nameTotals = activeSection === 'commander' ? commanderTotals : activeSection === 'main' ? mainTotals : sideboardTotals
    const nameKey = name.toLowerCase()
    const totalForName = (nameTotals.get(nameKey) ?? 0) + quantity
    if (totalForName > 250) throw new Error(`Line ${index + 1}: ${name} exceeds the 250-copy limit.`)
    nameTotals.set(nameKey, totalForName)

    const key = getDeckEntryKey({ name, set, collectorNumber })
    const existing = entries.get(key)
    const combinedQuantity = (existing?.quantity ?? 0) + quantity
    entries.set(key, {
      name: existing?.name ?? name,
      quantity: combinedQuantity,
      ...(set ? { set: existing?.set ?? set } : {}),
      ...(collectorNumber ? { collectorNumber: existing?.collectorNumber ?? collectorNumber } : {}),
    })
  }

  const parsed = { commanders: [...commanders.values()], main: [...main.values()], sideboard: [...sideboard.values()] }
  const commanderCount = parsed.commanders.reduce((total, entry) => total + entry.quantity, 0)
  if (commanderCount > 2) throw new Error('A deck cannot have more than two commanders.')
  const mainCount = parsed.main.reduce((total, entry) => total + entry.quantity, 0)
  if (mainCount === 0) throw new Error('Add at least one card under Deck.')
  if (mainCount > 1000) throw new Error('The main deck cannot exceed 1,000 cards.')
  return parsed
}

export function getDeckMechanicRequirements(cards: ScryfallCard[]): { attraction: boolean; contraption: boolean } {
  const cardText = cards.flatMap((card) => [card.type_line, card.oracle_text, ...(card.card_faces ?? []).map((face) => face.oracle_text ?? '')]).join('\n')
  return {
    attraction: /\battractions?\b/i.test(cardText),
    contraption: /\bcontraptions?\b/i.test(cardText),
  }
}

async function fetchScryfallTokenCards(tokenIds: string[]): Promise<Map<string, ScryfallCard>> {
  const tokenCards = new Map<string, ScryfallCard>()
  if (tokenIds.length === 0) return tokenCards
  for (let offset = 0; offset < tokenIds.length; offset += 75) {
    if (offset > 0) await new Promise((resolve) => setTimeout(resolve, 500))
    const response = await fetch('/api/scryfall/cards/collection', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifiers: tokenIds.slice(offset, offset + 75).map((id) => ({ id })) }),
    })
    if (!response.ok) {
      const error = await response.json().catch(() => null) as { details?: string } | null
      throw new Error(error?.details ?? 'Scryfall could not look up related token cards.')
    }
    const result = await response.json() as ScryfallCollectionResponse
    for (const card of result.data) {
      if (card.id) tokenCards.set(card.id, card)
    }
  }
  return tokenCards
}

async function attachTokenDetails(cards: ScryfallCard[]): Promise<void> {
  const referencesByCard = new Map<ScryfallCard, ScryfallRelatedCard[]>()
  const referencesById = new Map<string, ScryfallRelatedCard>()
  for (const card of cards) {
    if (card.tokens !== undefined) continue
    const references = (card.all_parts ?? []).filter((part) => part.component === 'token' || /^Emblem(?:\s|$)/i.test(part.type_line))
    referencesByCard.set(card, references)
    for (const reference of references) referencesById.set(reference.id, reference)
  }

  const tokenCards = await fetchScryfallTokenCards([...referencesById.keys()])
  for (const [card, references] of referencesByCard) {
    if (references.length === 0) continue
    card.tokens = references.map((reference) => {
      const tokenCard = tokenCards.get(reference.id)
      return {
        id: reference.id,
        name: tokenCard?.name ?? reference.name,
        type_line: tokenCard?.type_line ?? reference.type_line,
        scryfall_uri: tokenCard?.scryfall_uri ?? reference.uri,
        imageUrl: tokenCard ? getCardImageUrl(tokenCard) : undefined,
        power: tokenCard?.power,
        toughness: tokenCard?.toughness,
        loyalty: tokenCard?.loyalty,
        keywords: tokenCard?.keywords,
        colors: tokenCard?.colors ?? [],
        oracle_text: tokenCard?.oracle_text,
      }
    })
  }
}

function indexScryfallCard(cardsByName: Map<string, ScryfallCard>, card: ScryfallCard, aliases: string[] = []): void {
  const faceNames = card.card_faces?.map((face) => face.name).filter((name): name is string => Boolean(name)) ?? []
  for (const name of [card.name, ...faceNames, ...aliases]) cardsByName.set(name.toLowerCase(), card)
}

async function fetchScryfallCardByExactName(name: string): Promise<ScryfallCard | undefined> {
  const response = await fetch(`/api/scryfall/cards/named?exact=${encodeURIComponent(name)}`, {
    headers: { Accept: 'application/json' },
  })
  if (response.status === 404) return undefined
  if (!response.ok) {
    const error = await response.json().catch(() => null) as { details?: string } | null
    throw new Error(error?.details ?? 'Scryfall could not look up a missing card.')
  }
  return await response.json() as ScryfallCard
}

async function fetchLocalCollection(identifiers: CardCollectionIdentifier[]): Promise<ScryfallCollectionResponse & { ready: boolean } | undefined> {
  try {
    const response = await fetch('/api/cards/collection', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifiers }),
    })
    if (!response.ok) return undefined
    return await response.json() as ScryfallCollectionResponse & { ready: boolean }
  } catch {
    return undefined
  }
}

function cardMatchesName(card: ScryfallCard, name: string): boolean {
  const key = name.trim().toLowerCase()
  if (card.name.toLowerCase() === key) return true
  return card.card_faces?.some((face) => face.name?.toLowerCase() === key) ?? false
}

function matchBatchCard(entry: CardCollectionIdentifier, cards: ScryfallCard[]): ScryfallCard | undefined {
  const setKey = entry.set?.trim().toLowerCase()
  const cnKey = entry.collectorNumber?.trim().toLowerCase()
  const strippedCnKey = cnKey && /^0+[1-9]/.test(cnKey) ? cnKey.replace(/^0+/, '') : ''
  if (setKey && cnKey) {
    return cards.find((card) =>
      card.set?.toLowerCase() === setKey
      && card.collector_number?.toLowerCase() === cnKey)
      ?? (strippedCnKey
        ? cards.find((card) =>
          card.set?.toLowerCase() === setKey
          && card.collector_number?.toLowerCase() === strippedCnKey)
        : undefined)
  }
  if (setKey) {
    return cards.find((card) => card.set?.toLowerCase() === setKey && cardMatchesName(card, entry.name))
  }
  return cards.find((card) => cardMatchesName(card, entry.name))
}

function indexResolvedEntry(cardsByKey: Map<string, ScryfallCard>, entry: CardCollectionIdentifier, card: ScryfallCard): void {
  cardsByKey.set(getDeckEntryKey(entry), card)
  if (!entry.set) indexScryfallCard(cardsByKey, card, [entry.name])
}

export async function fetchScryfallCollection(entries: Array<string | CardCollectionIdentifier>): Promise<Map<string, ScryfallCard>> {
  const normalized: CardCollectionIdentifier[] = entries.map((entry) =>
    typeof entry === 'string'
      ? { name: entry }
      : {
        name: entry.name,
        ...(entry.set ? { set: entry.set.trim().toLowerCase() } : {}),
        ...(entry.collectorNumber ? { collectorNumber: entry.collectorNumber.trim() } : {}),
      })
  const cardsByKey = new Map<string, ScryfallCard>()
  const missingEntries: CardCollectionIdentifier[] = []

  for (let offset = 0; offset < normalized.length; offset += 75) {
    const batch = normalized.slice(offset, offset + 75)
    const localResult = await fetchLocalCollection(batch)
    if (localResult?.ready) {
      if (Array.isArray(localResult.results) && localResult.results.length === batch.length) {
        for (let index = 0; index < batch.length; index += 1) {
          const card = localResult.results[index]
          if (card) indexResolvedEntry(cardsByKey, batch[index], card)
          else missingEntries.push(batch[index])
        }
      } else {
        for (const card of localResult.data) indexScryfallCard(cardsByKey, card)
        for (const entry of batch) {
          const matched = matchBatchCard(entry, localResult.data)
          if (matched) indexResolvedEntry(cardsByKey, entry, matched)
        }
        for (const identifier of localResult.not_found) {
          missingEntries.push({
            name: identifier.name ?? 'Unknown card',
            ...(identifier.set ? { set: identifier.set } : {}),
            ...(identifier.collectorNumber ?? identifier.collector_number
              ? { collectorNumber: identifier.collectorNumber ?? identifier.collector_number }
              : {}),
          })
        }
      }
      continue
    }

    if (offset > 0) await new Promise((resolve) => setTimeout(resolve, 500))

    const response = await fetch('/api/scryfall/cards/collection', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifiers: batch.map((entry) =>
          entry.set && entry.collectorNumber
            ? { set: entry.set, collector_number: entry.collectorNumber }
            : entry.set
              ? { name: entry.name, set: entry.set }
              : { name: entry.name }),
      }),
    })

    if (!response.ok) {
      const error = await response.json().catch(() => null) as { details?: string } | null
      throw new Error(error?.details ?? 'Scryfall could not look up this deck.')
    }

    const result = await response.json() as ScryfallCollectionResponse
    for (const entry of batch) {
      const matched = matchBatchCard(entry, result.data)
      if (matched) indexResolvedEntry(cardsByKey, entry, matched)
      else missingEntries.push(entry)
    }
    for (const card of result.data) {
      if (!batch.some((entry) => entry.set && matchBatchCard(entry, [card]))) {
        indexScryfallCard(cardsByKey, card)
      }
    }
  }

  const missingByName = new Map<string, CardCollectionIdentifier[]>()
  for (const entry of missingEntries) {
    const key = entry.name.trim().toLowerCase()
    const list = missingByName.get(key)
    if (list) list.push(entry)
    else missingByName.set(key, [entry])
  }

  const unresolvedNames: string[] = []
  for (const entriesForName of missingByName.values()) {
    const canonicalName = entriesForName[0].name
    await new Promise((resolve) => setTimeout(resolve, 500))
    const card = await fetchScryfallCardByExactName(canonicalName)
    if (card) {
      for (const entry of entriesForName) indexResolvedEntry(cardsByKey, entry, card)
      indexScryfallCard(cardsByKey, card, [canonicalName])
    } else {
      unresolvedNames.push(canonicalName)
    }
  }

  if (unresolvedNames.length) {
    const preview = unresolvedNames.slice(0, 5).join(', ')
    const remainder = unresolvedNames.length > 5 ? `, and ${unresolvedNames.length - 5} more` : ''
    throw new Error(`Cards not found on Scryfall: ${preview}${remainder}.`)
  }

  await attachTokenDetails([...new Set(cardsByKey.values())])
  return cardsByKey
}

export function getCardImageUrl(card: ScryfallCard): string | undefined {
  return getScryfallImageUrl(card.image_uris)
    ?? getScryfallImageUrl(card.card_faces?.[0]?.image_uris)
}

export function getCardBackImageUrl(card: ScryfallCard): string | undefined {
  return card.backImageUrl ?? getScryfallImageUrl(card.card_faces?.[1]?.image_uris)
}

function getScryfallImageUrl(imageUris: ScryfallCard['image_uris']): string | undefined {
  return imageUris?.grid ?? imageUris?.jpeg ?? imageUris?.normal
}

export function getCardTags(card: Pick<ScryfallCard, 'type_line'>): CardTag[] {
  const faces = card.type_line.split('//')
  const typeWords = new Set(faces.flatMap((face) => face.split('—', 1)[0].trim().split(/\s+/)))
  const tags: CardTag[] = CARD_TYPE_TAGS.filter((tag) => typeWords.has(tag))
  if (typeWords.has('Basic') && typeWords.has('Land')) tags.push('Basic Land')

  const subtypes = faces.flatMap((face) => {
    const subtypeStart = face.indexOf('—')
    return subtypeStart < 0 ? [] : face.slice(subtypeStart + 1).trim().split(/\s+/).filter(Boolean)
  })
  return [...new Set([...tags, ...subtypes])]
}

export function filterLibraryCards<T extends { name: string; type_line: string; tags?: CardTag[] }>(cards: T[], query: string): T[] {
  const normalizedQuery = query.trim().toLowerCase()
  if (!normalizedQuery) return cards

  return cards.filter((card) => {
    const tags = new Set([...getCardTags(card), ...(card.tags ?? [])])
    return [card.name, ...tags].some((value) => value.toLowerCase().includes(normalizedQuery))
  })
}