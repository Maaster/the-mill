import { createConcurrencyLimiter } from '../app/site-auth.mjs'
import { registerTestResetHook } from '../util/test-reset-registry.mjs'

function formatDecklistLine(quantity, name, setCode, collectorNumber) {
  const trimmedName = name.trim()
  const set = typeof setCode === 'string' ? setCode.trim().toUpperCase() : ''
  const cn = typeof collectorNumber === 'string' || typeof collectorNumber === 'number'
    ? String(collectorNumber).trim()
    : ''
  const validSet = /^[A-Z0-9]{2,6}$/.test(set) && /[A-Z]/.test(set)
  if (validSet && cn && !/\s/.test(cn)) return `${quantity} ${trimmedName} (${set}) ${cn}`
  if (validSet) return `${quantity} ${trimmedName} (${set})`
  return `${quantity} ${trimmedName}`
}

// --- Archidekt deck importer ---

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

const archidektLimiter = createConcurrencyLimiter(3, 15)

export function fetchArchidektDeck(deckId, options = {}) {
  if (process.env.NODE_ENV === 'test' && !Object.hasOwn(options, 'fetchImpl')) {
    throw new Error('Archidekt API requests are disabled in tests; provide a mocked fetch.')
  }
  if (typeof deckId !== 'string' || !/^\d+$/.test(deckId)) {
    throw new Error('Enter a valid Archidekt deck ID.')
  }

  const { fetchImpl = fetch } = options
  return archidektLimiter(() => fetchImpl(`https://archidekt.com/api/decks/${encodeURIComponent(deckId)}/`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(10000),
  }))
}

function getArchidektCardName(entry) {
  return [entry?.card?.oracleCard?.name, entry?.card?.name, entry?.oracleCard?.name, entry?.name]
    .find((name) => typeof name === 'string')
}

function getArchidektCardSet(entry) {
  return [
    entry?.card?.edition?.editioncode,
    entry?.card?.edition?.editionCode,
    entry?.card?.edition?.code,
    entry?.card?.set,
  ].find((value) => typeof value === 'string' && value.trim())
}

function getArchidektCardCollectorNumber(entry) {
  return [
    entry?.card?.collectorNumber,
    entry?.card?.collector_number,
  ].find((value) => (typeof value === 'string' && value.trim()) || (typeof value === 'number' && Number.isFinite(value)))
}

function getArchidektCategories(entry) {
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
    const categories = getArchidektCategories(entry)
    if (categories.some((category) => /maybe|consider/.test(category))) continue

    const name = getArchidektCardName(entry)
    const quantity = entry?.quantity
    if (typeof name !== 'string' || !name.trim()
      || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 250) {
      throw new Error('Archidekt returned an invalid deck card.')
    }

    const line = formatDecklistLine(quantity, name, getArchidektCardSet(entry), getArchidektCardCollectorNumber(entry))
    if (categories.some((category) => category.includes('commander'))) commanders.push(line)
    else if (categories.some((category) => /side\s*board/.test(category))) sideboard.push(line)
    else mainboard.push(line)
  }

  if (mainboard.length === 0) throw new Error('This Archidekt deck has no mainboard cards.')
  if (commanders.length > 2) throw new Error('This Archidekt deck has more than two commanders.')

  return [...(commanders.length ? ['Commander', ...commanders, ''] : []), 'Deck', ...mainboard, '', 'Sideboard', ...sideboard].join('\n')
}

// --- Moxfield deck importer ---

const minimumMoxfieldDelayMs = 3000
const MAX_MOXFIELD_QUEUE_SIZE = 10
let moxfieldRequestQueue = Promise.resolve()
let pendingMoxfieldRequests = 0
let lastMoxfieldRequestFinishedAt

function resetMoxfieldThrottleForTests() {
  moxfieldRequestQueue = Promise.resolve()
  pendingMoxfieldRequests = 0
  lastMoxfieldRequestFinishedAt = undefined
}

registerTestResetHook(resetMoxfieldThrottleForTests)

export function fetchMoxfieldDeck(deckId, options = {}) {
  if (process.env.NODE_ENV === 'test' && !Object.hasOwn(options, 'fetchImpl')) {
    throw new Error('Moxfield API requests are disabled in tests; provide a mocked fetch.')
  }

  const {
    fetchImpl = fetch,
    userAgent = process.env.MOXFIELD_USER_AGENT,
    maxQueueSize = MAX_MOXFIELD_QUEUE_SIZE,
    delayMs = minimumMoxfieldDelayMs,
  } = options
  if (typeof userAgent !== 'string' || !userAgent.trim()) {
    throw new Error('Moxfield API User-Agent is not configured.')
  }

  const effectiveLimit = Number.isSafeInteger(maxQueueSize) && maxQueueSize > 0
    ? maxQueueSize
    : MAX_MOXFIELD_QUEUE_SIZE
  if (pendingMoxfieldRequests >= effectiveLimit) {
    return Promise.reject(new Error('Too many Moxfield deck imports are already queued. Please try again shortly.'))
  }
  pendingMoxfieldRequests += 1

  const effectiveDelayMs = Number.isFinite(delayMs) && delayMs >= 0 ? delayMs : minimumMoxfieldDelayMs
  const request = moxfieldRequestQueue.then(async () => {
    try {
      if (lastMoxfieldRequestFinishedAt !== undefined && effectiveDelayMs > 0) {
        const delay = lastMoxfieldRequestFinishedAt + effectiveDelayMs - Date.now()
        if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay))
      }

      try {
        return await fetchImpl(`https://api2.moxfield.com/v3/decks/all/${encodeURIComponent(deckId)}`, {
          headers: {
            Accept: 'application/json',
            'User-Agent': userAgent.trim(),
          },
          signal: AbortSignal.timeout(10000),
        })
      } finally {
        lastMoxfieldRequestFinishedAt = Date.now()
      }
    } finally {
      pendingMoxfieldRequests = Math.max(0, pendingMoxfieldRequests - 1)
    }
  })

  moxfieldRequestQueue = request.then(() => undefined, () => undefined)
  return request
}

export function getMoxfieldDeckId(value) {
  if (typeof value !== 'string') throw new Error('Enter a Moxfield deck URL.')

  let url
  try {
    url = new URL(value)
  } catch {
    throw new Error('Enter a valid Moxfield deck URL.')
  }

  if (url.protocol !== 'https:'
    || !['moxfield.com', 'www.moxfield.com'].includes(url.hostname)
    || url.username
    || url.password
    || url.port) {
    throw new Error('Use a public HTTPS deck link from moxfield.com.')
  }

  const match = url.pathname.match(/^\/decks\/([A-Za-z0-9_-]+)\/?$/)
  if (!match) throw new Error('Enter a Moxfield deck page URL.')
  return match[1]
}

function formatMoxfieldBoard(board, boardName) {
  if (!board || typeof board !== 'object' || Array.isArray(board)) {
    throw new Error(`Moxfield returned an invalid ${boardName}.`)
  }

  const cards = Object.hasOwn(board, 'count') && Object.hasOwn(board, 'cards') ? board.cards : board
  if (!cards || typeof cards !== 'object' || Array.isArray(cards)) {
    throw new Error(`Moxfield returned an invalid ${boardName}.`)
  }

  return Object.entries(cards).map(([key, entry]) => {
    const name = typeof entry?.card?.name === 'string' ? entry.card.name : key
    const quantity = entry?.quantity
    if (!name.trim() || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 250) {
      throw new Error(`Moxfield returned an invalid ${boardName} card.`)
    }
    return formatDecklistLine(quantity, name, entry?.card?.set, entry?.card?.cn ?? entry?.card?.collector_number)
  })
}

export function formatMoxfieldDecklist(deck) {
  const boards = deck?.boards ?? deck
  const commanders = formatMoxfieldBoard(boards?.commanders ?? {}, 'commanders')
  const mainboard = formatMoxfieldBoard(boards?.mainboard, 'mainboard')
  const sideboard = formatMoxfieldBoard(boards?.sideboard ?? {}, 'sideboard')
  if (mainboard.length === 0) throw new Error('This Moxfield deck has no mainboard cards.')

  if (commanders.length > 2) throw new Error('This Moxfield deck has more than two commanders.')
  return [...(commanders.length ? ['Commander', ...commanders, ''] : []), 'Deck', ...mainboard, '', 'Sideboard', ...sideboard].join('\n')
}
