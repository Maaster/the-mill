// CR 123: Stickers and Sticker Sheets (#383) & Ticket Counters (#384).
//
// Canonical registry of all 48 Commander-legal Unfinity sticker sheets,
// sticker sheet pregame/lazy initialization (CR 123.2a), discrete sticker
// availability tracking (CR 123.3), name-sticker text modification (CR 123.6),
// vowel/letter counting (CR 123.6d-e), and hidden-zone cleanup (CR 123.5).

import { randomInt } from './random.mjs'
import { RAW_SHEETS } from './sticker-sheets-data.mjs'

export const STICKER_KINDS = Object.freeze(['name', 'ability', 'pt', 'art'])
export const HIDDEN_STICKER_ZONES = new Set(['hand', 'library'])
export const PUBLIC_STICKER_ZONES = new Set(['battlefield', 'graveyard', 'exile', 'stack', 'command'])


// Normalize every sheet with deterministic discrete sticker IDs.
export const STICKER_SHEETS = Object.freeze(
  RAW_SHEETS.map((sheet) => Object.freeze({
    name: sheet.name,
    stickers: Object.freeze([
      ...sheet.names.map((text, index) => Object.freeze({
        id: `${sheet.name}::name::${index}`,
        sheetName: sheet.name,
        kind: 'name',
        index,
        cost: 0,
        text,
      })),
      ...sheet.abilities.map((ab, index) => Object.freeze({
        id: `${sheet.name}::ability::${index}`,
        sheetName: sheet.name,
        kind: 'ability',
        index,
        cost: ab.cost,
        text: ab.text,
        spec: Object.freeze(ab),
      })),
      ...sheet.pt.map((pt, index) => Object.freeze({
        id: `${sheet.name}::pt::${index}`,
        sheetName: sheet.name,
        kind: 'pt',
        index,
        cost: pt.cost,
        power: pt.power,
        toughness: pt.toughness,
        text: `${pt.power}/${pt.toughness}`,
      })),
      ...sheet.arts.map((text, index) => Object.freeze({
        id: `${sheet.name}::art::${index}`,
        sheetName: sheet.name,
        kind: 'art',
        index,
        cost: 0,
        text,
      })),
    ]),
  })),
)

export const STICKER_SHEET_BY_NAME = new Map(STICKER_SHEETS.map((sheet) => [sheet.name, sheet]))
export const STICKER_BY_ID = new Map(
  STICKER_SHEETS.flatMap((sheet) => sheet.stickers.map((sticker) => [sticker.id, sticker])),
)
export const ALL_LEGAL_STICKER_SHEET_NAMES = Object.freeze(STICKER_SHEETS.map((sheet) => sheet.name))

export function getStickerSheet(sheetName) {
  return typeof sheetName === 'string' ? STICKER_SHEET_BY_NAME.get(sheetName) ?? null : null
}

export function getStickerDefinition(stickerId) {
  return typeof stickerId === 'string' ? STICKER_BY_ID.get(stickerId) ?? null : null
}

// CR 123.2a: Select 3 unique sticker sheets at random from a player's 10+
// sticker sheet pool (or from all 48 legal sheets if no custom pool is set).
export function selectThreeRandomStickerSheets(pool = ALL_LEGAL_STICKER_SHEET_NAMES, rng = null) {
  const valid = [...new Set((Array.isArray(pool) ? pool : [])
    .filter((name) => STICKER_SHEET_BY_NAME.has(name)))]
  const source = valid.length >= 10 ? valid : [...ALL_LEGAL_STICKER_SHEET_NAMES]
  const chosen = []
  const remaining = [...source]
  while (chosen.length < 3 && remaining.length > 0) {
    const idx = typeof rng === 'function'
      ? Math.floor(rng() * remaining.length) % remaining.length
      : randomInt(remaining.length)
    chosen.push(remaining.splice(idx, 1)[0])
  }
  return chosen
}

// Ensure a seat has 3 active sticker sheets (CR 123.2a / 123.2c).
export function ensureSeatStickerSheets(seat, rng = null) {
  if (!seat || typeof seat !== 'object') return []
  if (Array.isArray(seat.stickerSheets) && seat.stickerSheets.length > 0) {
    const valid = seat.stickerSheets.filter((name) => STICKER_SHEET_BY_NAME.has(name)).slice(0, 3)
    if (valid.length > 0) {
      seat.stickerSheets = valid
      return valid
    }
  }
  const chosen = selectThreeRandomStickerSheets(seat.stickerSheetPool, rng)
  seat.stickerSheets = chosen
  return chosen
}

// Return every card owned by `seatId` across all game zones.
export function getAllOwnedCards(seats, seatId) {
  const owned = []
  for (const seat of seats ?? []) {
    for (const zone of ['battlefieldCards', 'graveyardCards', 'exileCards', 'handCards', 'mainDeck']) {
      for (const card of seat[zone] ?? []) {
        if (card && (card.ownerSeatId ?? seat.id) === seatId) owned.push(card)
      }
    }
    for (const slot of ['commanderCard', 'partnerCommanderCard']) {
      const card = seat[slot]
      if (card && (card.ownerSeatId ?? seat.id) === seatId) owned.push(card)
    }
  }
  return owned
}

// CR 123.3: A sticker currently on any object owned by `seatId` cannot be placed again.
export function getUsedStickerIdsForSeat(seats, seatId, turnState = null) {
  const used = new Set()
  for (const card of getAllOwnedCards(seats, seatId)) {
    for (const sticker of card.stickers ?? []) {
      if (typeof sticker?.id === 'string') used.add(sticker.id)
    }
  }
  for (const stackObj of turnState?.stack ?? []) {
    const snap = stackObj?.cardSnapshot
    if (snap && (snap.ownerSeatId ?? stackObj.ownerSeatId ?? stackObj.controllerSeatId) === seatId) {
      for (const sticker of snap.stickers ?? []) {
        if (typeof sticker?.id === 'string') used.add(sticker.id)
      }
    }
  }
  return used
}

// Return all stickers available for `seat` to place right now (CR 123.3, 123.3c).
export function getAvailableStickersForSeat(seat, seats, {
  kind = 'any',
  free = false,
  maxTicketCost = null,
  turnState = null,
} = {}) {
  const sheetNames = ensureSeatStickerSheets(seat)
  const used = getUsedStickerIdsForSeat(seats, seat.id, turnState)
  const tickets = Math.max(0, Number.isSafeInteger(seat.ticketCounters) ? seat.ticketCounters : 0)
  const available = []
  for (const sheetName of sheetNames) {
    const sheet = getStickerSheet(sheetName)
    if (!sheet) continue
    for (const sticker of sheet.stickers) {
      if (used.has(sticker.id)) continue
      if (kind !== 'any' && sticker.kind !== kind) continue
      if (maxTicketCost !== null && sticker.cost > maxTicketCost) continue
      if (!free && sticker.cost > tickets) continue
      available.push(sticker)
    }
  }
  return available
}

// CR 123.6a: Split a card's name into words (blank lines like "_____" are not words).
export function splitNameWords(name) {
  if (typeof name !== 'string' || !name.trim()) return []
  return name.trim().split(/\s+/).filter((word) => !/^_+$/.test(word) && word.length > 0)
}

// CR 123.6b-c: Apply name stickers to a base name in timestamp order.
export function applyNameStickersToName(baseName, nameStickers) {
  if (!Array.isArray(nameStickers) || nameStickers.length === 0) return baseName
  const words = splitNameWords(baseName)
  const ordered = [...nameStickers].sort((a, b) => (a.timestamp ?? 0) - (b.timestamp ?? 0))
  for (const sticker of ordered) {
    if (typeof sticker?.text !== 'string' || !sticker.text.trim()) continue
    const pos = Number.isSafeInteger(sticker.position)
      ? Math.max(0, Math.min(words.length, sticker.position))
      : words.length
    words.splice(pos, 0, sticker.text.trim())
  }
  return words.join(' ')
}

// CR 123.6e: Count unique vowels (A, E, I, O, U, Y — case-insensitive).
export function countUniqueVowels(text) {
  if (typeof text !== 'string') return 0
  const seen = new Set()
  for (const ch of text.toUpperCase()) {
    if ('AEIOUY'.includes(ch)) seen.add(ch)
  }
  return seen.size
}

// CR 123.6d: Count occurrences of a specific letter (case-insensitive).
export function countLetterOccurrences(text, letter) {
  if (typeof text !== 'string' || typeof letter !== 'string' || letter.length === 0) return 0
  const target = letter[0].toUpperCase()
  let count = 0
  for (const ch of text.toUpperCase()) {
    if (ch === target) count += 1
  }
  return count
}

// Count alphabetic letters on a name sticker (for "eight or more letters", "seven or fewer letters").
export function countStickerLetters(text) {
  if (typeof text !== 'string') return 0
  let count = 0
  for (const ch of text) {
    if (/[A-Za-z]/.test(ch)) count += 1
  }
  return count
}

// CR 123.4: An object is "stickered" if it currently has any kind of sticker on it.
export function isCardStickered(card, kind = null) {
  if (!card || !Array.isArray(card.stickers) || card.stickers.length === 0) return false
  if (!kind || kind === 'any') return true
  return card.stickers.some((sticker) => sticker?.kind === kind)
}

export function getCardStickers(card, kind = null) {
  if (!card || !Array.isArray(card.stickers)) return []
  if (!kind || kind === 'any') return card.stickers
  return card.stickers.filter((sticker) => sticker?.kind === kind)
}

export function syncLegacyNameStickers(card) {
  if (!card || typeof card !== 'object') return
  const nameStickers = getCardStickers(card, 'name')
  if (nameStickers.length > 0) {
    card.nameStickers = nameStickers.map((s) => ({ id: s.id, text: s.text, position: s.position ?? 0 }))
  } else {
    delete card.nameStickers
  }
}

// CR 123.5: Clear stickers when moving to a hidden zone (hand / library).
export function clearStickersOnHiddenZone(card) {
  if (!card || typeof card !== 'object') return
  if (Array.isArray(card.stickers) && card.stickers.length > 0) {
    delete card.stickers
  }
  if (card.nameStickers !== undefined) {
    delete card.nameStickers
  }
}

// Build a serializable placed sticker record and attach it to `card`.
export function attachStickerToCard(card, stickerDef, { timestamp, position = null } = {}) {
  if (!card || !stickerDef) return null
  const placed = {
    id: stickerDef.id,
    sheetName: stickerDef.sheetName,
    kind: stickerDef.kind,
    text: stickerDef.text,
    cost: stickerDef.cost ?? 0,
    timestamp: Number.isSafeInteger(timestamp) ? timestamp : 1,
    ...(stickerDef.kind === 'name' ? { position: Number.isSafeInteger(position) ? position : 0 } : {}),
    ...(stickerDef.kind === 'pt' ? { power: stickerDef.power, toughness: stickerDef.toughness } : {}),
    ...(stickerDef.kind === 'ability' ? { abilityIndex: stickerDef.index } : {}),
  }
  if (!Array.isArray(card.stickers)) card.stickers = []
  card.stickers.push(placed)
  syncLegacyNameStickers(card)
  return placed
}

// Collect all ability sticker specs active on `card`, including:
// - ability stickers directly on `card`
// - ability stickers on an attached `Pin Collection` Equipment
// - ability stickers on other permanents you own and cards in your graveyard (for `Clandestine Chameleon`)
export function getAbilityStickerSpecsForCard(card, seats = [], { includeSharedSources = true, cardHasRule = null } = {}) {
  if (!card || typeof card !== 'object') return []
  const specs = []
  const pushFromCard = (sourceCard, timestampOverride = null) => {
    for (const placed of getCardStickers(sourceCard, 'ability')) {
      const def = getStickerDefinition(placed.id)
      if (!def?.spec) continue
      specs.push({
        placed,
        def,
        spec: def.spec,
        timestamp: timestampOverride ?? placed.timestamp ?? 1,
      })
    }
  }

  pushFromCard(card)

  if (includeSharedSources && Array.isArray(seats) && typeof cardHasRule === 'function') {
    // Equipment with `grantEquippedAbilityStickers` (e.g. Pin Collection).
    for (const seat of seats) {
      for (const perm of seat.battlefieldCards ?? []) {
        if (perm.attachedToCardId === card.id && cardHasRule(perm, 'grantEquippedAbilityStickers') === true) {
          pushFromCard(perm, perm.battlefieldTimestamp ?? placedTimestamp(perm))
        }
      }
    }

    // #407 (Solaflora, Intergalactic Icon): stickers on Solaflora affect other creatures you control.
    const controllerSeat = seats.find((s) => (s.battlefieldCards ?? []).some((p) => p.id === card.id))
    for (const perm of controllerSeat?.battlefieldCards ?? []) {
      if (perm.id !== card.id && Array.isArray(perm.stickers) && perm.stickers.length > 0 && cardHasRule(perm, 'shareAttachmentsCountersStickers') === true) {
        const beforeLen = specs.length
        pushFromCard(perm)
        for (let idx = beforeLen; idx < specs.length; idx += 1) {
          specs[idx].sharedRequireCreature = true
        }
      }
    }

    // Creature with `shareOwnedAndGraveyardAbilityStickers` (e.g. Clandestine Chameleon).
    if (cardHasRule(card, 'shareOwnedAndGraveyardAbilityStickers') === true) {
      const ownerId = card.ownerSeatId
      for (const seat of seats) {
        for (const perm of seat.battlefieldCards ?? []) {
          if (perm.id !== card.id && (perm.ownerSeatId ?? seat.id) === ownerId) {
            pushFromCard(perm)
          }
        }
        if (seat.id === ownerId) {
          for (const gyCard of seat.graveyardCards ?? []) {
            if (gyCard.id !== card.id) {
              pushFromCard(gyCard)
            }
          }
        }
      }
    }
  }

  return specs
}

function placedTimestamp(card) {
  const list = getCardStickers(card, 'ability')
  return list.length > 0 ? Math.max(...list.map((s) => s.timestamp ?? 1)) : 1
}

// Sanitize a sticker array loaded from saved table state.
export function sanitizeCardStickers(raw) {
  if (!Array.isArray(raw) || raw.length === 0) return undefined
  const out = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    if (typeof item.id !== 'string' || typeof item.sheetName !== 'string') continue
    if (!STICKER_KINDS.includes(item.kind)) continue
    if (typeof item.text !== 'string') continue
    out.push({
      id: item.id,
      sheetName: item.sheetName,
      kind: item.kind,
      text: item.text,
      cost: Number.isSafeInteger(item.cost) ? Math.max(0, item.cost) : 0,
      timestamp: Number.isSafeInteger(item.timestamp) ? item.timestamp : 1,
      ...(item.kind === 'name' ? { position: Number.isSafeInteger(item.position) ? Math.max(0, item.position) : 0 } : {}),
      ...(item.kind === 'pt' && Number.isSafeInteger(item.power) && Number.isSafeInteger(item.toughness)
        ? { power: item.power, toughness: item.toughness }
        : {}),
      ...(item.kind === 'ability' && Number.isSafeInteger(item.abilityIndex)
        ? { abilityIndex: item.abilityIndex }
        : {}),
    })
  }
  return out.length > 0 ? out : undefined
}
