import { formatDecklistLine } from './decklist-format.mjs'

export function getArchidektDeckId(value) {
  if (typeof value !== 'string') throw new Error('Enter an Archidekt deck URL.')

  let url
  try {
    url = new URL(value)
  } catch {
    throw new Error('Enter a valid Archidekt deck URL.')
  }

  if (url.protocol !== 'https:'
    || !['archidekt.com', 'www.archidekt.com'].includes(url.hostname)
    || url.username
    || url.password
    || url.port) {
    throw new Error('Use a public HTTPS deck link from archidekt.com.')
  }

  const match = url.pathname.match(/^\/decks\/(\d+)(?:\/[^/]+)?\/?$/)
  if (!match) throw new Error('Enter an Archidekt deck page URL.')
  return match[1]
}

export function fetchArchidektDeck(deckId, options = {}) {
  if (process.env.NODE_ENV === 'test' && !Object.hasOwn(options, 'fetchImpl')) {
    throw new Error('Archidekt API requests are disabled in tests; provide a mocked fetch.')
  }
  if (typeof deckId !== 'string' || !/^\d+$/.test(deckId)) {
    throw new Error('Enter a valid Archidekt deck ID.')
  }

  const { fetchImpl = fetch } = options
  return fetchImpl(`https://archidekt.com/api/decks/${encodeURIComponent(deckId)}/`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(10000),
  })
}

function getCardName(entry) {
  return [entry?.card?.oracleCard?.name, entry?.card?.name, entry?.oracleCard?.name, entry?.name]
    .find((name) => typeof name === 'string')
}

function getCardSet(entry) {
  return [
    entry?.card?.edition?.editioncode,
    entry?.card?.edition?.editionCode,
    entry?.card?.edition?.code,
    entry?.card?.set,
  ].find((value) => typeof value === 'string' && value.trim())
}

function getCardCollectorNumber(entry) {
  return [
    entry?.card?.collectorNumber,
    entry?.card?.collector_number,
  ].find((value) => (typeof value === 'string' && value.trim()) || (typeof value === 'number' && Number.isFinite(value)))
}

function getCategories(entry) {
  const categories = entry?.categories ?? entry?.category ?? []
  return (Array.isArray(categories) ? categories : [categories])
    .map((category) => typeof category === 'string' ? category : category?.name ?? category?.label)
    .filter((category) => typeof category === 'string')
    .map((category) => category.trim().toLowerCase())
}

export function formatArchidektDecklist(deck) {
  if (!deck || typeof deck !== 'object' || !Array.isArray(deck.cards)) {
    throw new Error('Archidekt returned an invalid deck.')
  }

  const commanders = []
  const mainboard = []
  const sideboard = []

  for (const entry of deck.cards) {
    const categories = getCategories(entry)
    if (categories.some((category) => /maybe|consider/.test(category))) continue

    const name = getCardName(entry)
    const quantity = entry?.quantity
    if (typeof name !== 'string' || !name.trim()
      || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 250) {
      throw new Error('Archidekt returned an invalid deck card.')
    }

    const line = formatDecklistLine(quantity, name, getCardSet(entry), getCardCollectorNumber(entry))
    if (categories.some((category) => category.includes('commander'))) commanders.push(line)
    else if (categories.some((category) => /side\s*board/.test(category))) sideboard.push(line)
    else mainboard.push(line)
  }

  if (mainboard.length === 0) throw new Error('This Archidekt deck has no mainboard cards.')
  if (commanders.length > 2) throw new Error('This Archidekt deck has more than two commanders.')

  return [...(commanders.length ? ['Commander', ...commanders, ''] : []), 'Deck', ...mainboard, '', 'Sideboard', ...sideboard].join('\n')
}