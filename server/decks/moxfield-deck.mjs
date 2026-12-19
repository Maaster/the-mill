import { formatDecklistLine } from './decklist-format.mjs'
import { registerTestResetHook } from '../util/test-reset-registry.mjs'

const minimumMoxfieldDelayMs = 3000
export const MAX_MOXFIELD_QUEUE_SIZE = 10
let moxfieldRequestQueue = Promise.resolve()
let pendingMoxfieldRequests = 0
let lastMoxfieldRequestFinishedAt

export function resetMoxfieldThrottleForTests() {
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

function formatBoard(board, boardName) {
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
  const commanders = formatBoard(boards?.commanders ?? {}, 'commanders')
  const mainboard = formatBoard(boards?.mainboard, 'mainboard')
  const sideboard = formatBoard(boards?.sideboard ?? {}, 'sideboard')
  if (mainboard.length === 0) throw new Error('This Moxfield deck has no mainboard cards.')

  if (commanders.length > 2) throw new Error('This Moxfield deck has more than two commanders.')
  return [...(commanders.length ? ['Commander', ...commanders, ''] : []), 'Deck', ...mainboard, '', 'Sideboard', ...sideboard].join('\n')
}