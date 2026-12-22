// Offline deck-pool loader for AI self-play.
// Reads plain-text decklists (.txt / .dec — supporting Moxfield, Archidekt, and MTGA
// export suffixes like `(SET) 123`, `(PLST) MH1-82`, `*F*`, `[Category]`, and single-slash
// MDFC names) as well as saved-decks.json files, resolving all card data offline from
// the local SQLite card catalog.

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { isValidCardImageUrl } from '../decks/card-images.mjs'
import { loadSavedDecks } from '../decks/saved-decks.mjs'
import { isValidKeywordCosts, isValidKeywordValues } from '../rules-characteristics.mjs'
import { isValidCardTokens, sanitizeCardTokens } from '../table/card-movement.mjs'

const SYNTHETIC_IMAGE_PREFIX = 'https://cards.scryfall.io/normal/front/0/0/ai-placeholder.jpg'
const SYNTHETIC_URI_PREFIX = 'https://scryfall.com/card/ai/'

function stripExportSuffixes(rawName) {
  let name = rawName.trim()
  // Strip trailing foil/etched/commander flags like *F*, *E*, *CMDR*
  name = name.replace(/(?:\s+\*[A-Za-z0-9]+\*)+\s*$/g, '').trim()
  // Strip Archidekt/Moxfield trailing category tags like [Ramp], [Commander{top}], ^Have,#37d67a^
  name = name.replace(/\s+\[[^\]]+\]\s*$/g, '').trim()
  name = name.replace(/\s+\^[^^]+\^\s*$/g, '').trim()
  // Strip trailing foil flags again in case they preceded tags
  name = name.replace(/(?:\s+\*[A-Za-z0-9]+\*)+\s*$/g, '').trim()
  // Strip Moxfield / MTGA set & collector number: `(SET) 123`, `(PLST) MH1-82`, `(PWOE) 78p`, `(SET) 123★`, `(SET)`
  name = name.replace(/\s+\([A-Za-z0-9]{2,6}\)(?:\s+[A-Za-z0-9★†-]+)?\s*$/u, '').trim()
  // Strip trailing foil flags if they appeared before set code
  name = name.replace(/(?:\s+\*[A-Za-z0-9]+\*)+\s*$/g, '').trim()
  return name
}

export function parseFlexibleDecklist(text) {
  const commanders = new Map()
  const main = new Map()
  const sideboard = new Map()
  let activeSection = 'main'

  for (const [index, rawLine] of String(text ?? '').split(/\r?\n/).entries()) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#') || line.startsWith('//')) continue

    const header = line.toLowerCase().replace(/:$/, '')
    if (header === 'deck' || header === 'main' || header === 'mainboard' || header === 'main deck') {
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
    if (header === 'maybeboard' || header === 'considering') {
      activeSection = 'ignore'
      continue
    }
    if (activeSection === 'ignore') continue

    const match = line.match(/^(\d+)\s*x?\s+(.+)$/i)
    if (!match) {
      throw new Error(`Line ${index + 1}: could not parse deck line "${line}"`)
    }

    const quantity = Number(match[1])
    const name = stripExportSuffixes(match[2])
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 250 || !name) {
      throw new Error(`Line ${index + 1}: invalid quantity or card name "${line}"`)
    }

    const bucket = activeSection === 'commander' ? commanders : activeSection === 'main' ? main : sideboard
    const key = name.toLowerCase()
    const existing = bucket.get(key)
    bucket.set(key, { name: existing?.name ?? name, quantity: (existing?.quantity ?? 0) + quantity })
  }

  return {
    commanders: [...commanders.values()],
    main: [...main.values()],
    sideboard: [...sideboard.values()],
  }
}

function lookupCatalogCard(catalog, rawName) {
  const candidates = []
  const trimmed = String(rawName ?? '').trim()
  if (trimmed) candidates.push(trimmed)

  // Normalize single slash `A / B` -> `A // B`
  if (trimmed.includes(' / ') && !trimmed.includes(' // ')) {
    candidates.push(trimmed.replace(/\s+\/\s+/g, ' // '))
  }
  // Fallback to front face before ` // ` or ` / `
  const frontFace = trimmed.split(/\s+\/\/?\s+/)[0]?.trim()
  if (frontFace && frontFace !== trimmed) {
    candidates.push(frontFace)
  }

  for (const name of candidates) {
    const found = catalog.findPlayableCardByName(name)
    if (found) return found
  }
  return null
}

function getCardImageUrl(card) {
  if (isValidCardImageUrl(card.imageUrl)) {
    return card.imageUrl
  }
  const uri = card.image_uris?.grid
    ?? card.image_uris?.normal
    ?? card.image_uris?.large
    ?? card.image_uris?.small
    ?? card.card_faces?.[0]?.image_uris?.grid
    ?? card.card_faces?.[0]?.image_uris?.normal
    ?? card.card_faces?.[0]?.image_uris?.large
  if (isValidCardImageUrl(uri)) return uri
  return SYNTHETIC_IMAGE_PREFIX
}

function getCardBackImageUrl(card) {
  if (isValidCardImageUrl(card.backImageUrl)) {
    return card.backImageUrl
  }
  const uri = card.card_faces?.[1]?.image_uris?.grid
    ?? card.card_faces?.[1]?.image_uris?.normal
    ?? card.card_faces?.[1]?.image_uris?.large
    ?? card.card_faces?.[1]?.image_uris?.small
  if (isValidCardImageUrl(uri)) return uri
  return undefined
}

function getCardScryfallUri(card) {
  if (typeof card.scryfall_uri === 'string' && card.scryfall_uri.startsWith('https://scryfall.com/card/')) {
    return card.scryfall_uri
  }
  const slug = encodeURIComponent(String(card.name ?? 'card').toLowerCase().replace(/[^a-z0-9]+/g, '-'))
  return `${SYNTHETIC_URI_PREFIX}${slug}`
}

export function toImportedDeckCard(localCard, quantity = undefined) {
  const backImageUrl = getCardBackImageUrl(localCard)
  const rawTokens = Array.isArray(localCard.tokens)
    ? localCard.tokens
      .filter((tok) => typeof tok?.id === 'string' && typeof tok?.name === 'string' && tok.name.trim().length > 0 && typeof tok?.type_line === 'string')
      .slice(0, 32)
      .map((tok) => ({
        id: tok.id.slice(0, 64),
        name: tok.name.trim().slice(0, 120),
        type_line: tok.type_line.slice(0, 120),
        imageUrl: isValidCardImageUrl(tok.imageUrl) ? tok.imageUrl : getCardImageUrl(tok),
        scryfall_uri: getCardScryfallUri(tok),
        mana_cost: typeof tok.mana_cost === 'string' && tok.mana_cost.length <= 120 ? tok.mana_cost : undefined,
        power: typeof tok.power === 'string' && tok.power.length <= 24 ? tok.power : undefined,
        toughness: typeof tok.toughness === 'string' && tok.toughness.length <= 24 ? tok.toughness : undefined,
        loyalty: typeof tok.loyalty === 'string' && tok.loyalty.length <= 24 ? tok.loyalty : undefined,
        oracle_text: typeof tok.oracle_text === 'string' && tok.oracle_text.length <= 4000 ? tok.oracle_text : undefined,
        colors: Array.isArray(tok.colors) ? tok.colors.filter((c) => ['W', 'U', 'B', 'R', 'G'].includes(c)).slice(0, 5) : [],
        keywords: Array.isArray(tok.keywords) ? tok.keywords.filter((k) => typeof k === 'string' && k.length > 0 && k.length <= 80).slice(0, 64) : [],
        keywordValues: isValidKeywordValues(tok.keywordValues) ? tok.keywordValues : undefined,
        keywordCosts: isValidKeywordCosts(tok.keywordCosts) ? tok.keywordCosts : undefined,
      }))
    : undefined
  const candidateTokens = rawTokens && rawTokens.length > 0 ? sanitizeCardTokens(rawTokens) : undefined
  const sanitizedTokens = candidateTokens && isValidCardTokens(candidateTokens) ? candidateTokens : undefined
  const cmcVal = typeof localCard.cmc === 'number' && Number.isFinite(localCard.cmc) && localCard.cmc >= 0 ? localCard.cmc : 0
  const keywords = Array.isArray(localCard.keywords)
    ? localCard.keywords.filter((k) => typeof k === 'string' && k.length > 0 && k.length <= 80).slice(0, 64)
    : undefined
  const card = {
    name: String(localCard.name).trim(),
    type_line: String(localCard.type_line ?? ''),
    cmc: cmcVal,
    ...(typeof localCard.mana_cost === 'string' && localCard.mana_cost.length <= 120 ? { mana_cost: localCard.mana_cost } : {}),
    ...(keywords ? { keywords } : {}),
    ...(isValidKeywordValues(localCard.keywordValues) ? { keywordValues: localCard.keywordValues } : {}),
    ...(sanitizedTokens && sanitizedTokens.length > 0 ? { tokens: sanitizedTokens } : {}),
    ...(typeof localCard.power === 'string' && localCard.power.length <= 24 ? { power: localCard.power } : {}),
    ...(typeof localCard.toughness === 'string' && localCard.toughness.length <= 24 ? { toughness: localCard.toughness } : {}),
    ...(typeof localCard.loyalty === 'string' && localCard.loyalty.length <= 24 ? { loyalty: localCard.loyalty } : {}),
    ...(typeof localCard.defense === 'string' && localCard.defense.length <= 24 ? { defense: localCard.defense } : {}),
    ...(typeof localCard.oracle_text === 'string' && localCard.oracle_text.length <= 10000 ? { oracle_text: localCard.oracle_text } : {}),
    imageUrl: getCardImageUrl(localCard),
    ...(backImageUrl ? { backImageUrl } : {}),
    scryfall_uri: getCardScryfallUri(localCard),
  }
  if (quantity !== undefined) card.quantity = quantity
  return card
}

export function resolveDeckFromCatalog(parsed, catalog, { deckName = 'AI Deck', sourcePath = null } = {}) {
  const missingCards = []
  const commanderCards = []
  const mainDeck = []
  const sideboard = []

  for (const entry of parsed.commanders ?? []) {
    const localCard = lookupCatalogCard(catalog, entry.name)
    if (!localCard) {
      missingCards.push(entry.name)
      continue
    }
    for (let i = 0; i < entry.quantity; i += 1) {
      commanderCards.push(toImportedDeckCard(localCard))
    }
  }

  for (const entry of parsed.main ?? []) {
    const localCard = lookupCatalogCard(catalog, entry.name)
    if (!localCard) {
      missingCards.push(entry.name)
      continue
    }
    for (let i = 0; i < entry.quantity; i += 1) {
      mainDeck.push(toImportedDeckCard(localCard))
    }
  }

  for (const entry of parsed.sideboard ?? []) {
    const localCard = lookupCatalogCard(catalog, entry.name)
    if (!localCard) {
      missingCards.push(entry.name)
      continue
    }
    sideboard.push(toImportedDeckCard(localCard, entry.quantity))
  }

  const paddedCards = []
  const expectedMainCount = commanderCards.length > 0 ? 100 - commanderCards.length : 0
  if (expectedMainCount > 0 && missingCards.length > 0 && mainDeck.length > 0 && mainDeck.length < expectedMainCount) {
    const deficit = Math.min(missingCards.length, expectedMainCount - mainDeck.length)
    // Pick a basic land already used in this deck (or Wastes) so Commander 99-card start-game succeeds
    const existingBasic = mainDeck.find((c) => /\bBasic\b/i.test(c.type_line) && /\bLand\b/i.test(c.type_line))
    const fallbackBasic = existingBasic
      ?? (() => {
        const wastes = lookupCatalogCard(catalog, 'Wastes')
        return wastes ? toImportedDeckCard(wastes) : null
      })()
    if (fallbackBasic) {
      for (let i = 0; i < deficit; i += 1) {
        mainDeck.push({ ...fallbackBasic })
        paddedCards.push(fallbackBasic.name)
      }
    }
  }

  return {
    deckName: deckName.slice(0, 100),
    sourcePath,
    commanderCards,
    mainDeck,
    sideboard,
    missingCards,
    paddedCards,
  }
}

export function loadDeckPool({
  decksDir = null,
  savedDecksPath = null,
  catalog,
  allowPartial = true,
} = {}) {
  const decks = []
  const warnings = []

  if (decksDir && existsSync(decksDir)) {
    const files = readdirSync(decksDir)
      .filter((name) => ['.txt', '.dec', '.json'].includes(extname(name).toLowerCase()))
      .sort((a, b) => a.localeCompare(b))

    for (const fileName of files) {
      const fullPath = join(decksDir, fileName)
      const ext = extname(fileName).toLowerCase()
      const deckName = basename(fileName, ext)

      if (ext === '.json') {
        const saved = loadSavedDecks(fullPath)
        for (const item of saved) {
          if (item.mainDeck.length > 0) {
            decks.push({
              deckName: item.name.slice(0, 100),
              sourcePath: fullPath,
              commanderCards: item.commanderCards ?? [],
              mainDeck: item.mainDeck,
              sideboard: item.sideboard ?? [],
              missingCards: [],
            })
          }
        }
        continue
      }

      try {
        const text = readFileSync(fullPath, 'utf8')
        const parsed = parseFlexibleDecklist(text)
        const resolved = resolveDeckFromCatalog(parsed, catalog, { deckName, sourcePath: fullPath })
        if (resolved.missingCards.length > 0) {
          const padNote = resolved.paddedCards?.length > 0
            ? `; padded ${resolved.paddedCards.length} slot(s) with ${resolved.paddedCards[0]}`
            : ''
          warnings.push(`${fileName}: ${resolved.missingCards.length} card(s) not found in local catalog (${resolved.missingCards.join(', ')})${padNote}`)
          if (!allowPartial) continue
        }
        if (resolved.mainDeck.length === 0) {
          warnings.push(`${fileName}: skipped because 0 main-deck cards resolved.`)
          continue
        }
        decks.push(resolved)
      } catch (error) {
        warnings.push(`${fileName}: failed to parse (${error instanceof Error ? error.message : String(error)})`)
      }
    }
  }

  if (savedDecksPath && existsSync(savedDecksPath)) {
    const saved = loadSavedDecks(savedDecksPath)
    for (const item of saved) {
      if (item.mainDeck.length === 0) continue
      decks.push({
        deckName: item.name.slice(0, 100),
        sourcePath: savedDecksPath,
        commanderCards: item.commanderCards ?? [],
        mainDeck: item.mainDeck,
        sideboard: item.sideboard ?? [],
        missingCards: [],
      })
    }
  }

  return { decks, warnings }
}

export const BUILTIN_FALLBACK_CARDS = Object.freeze({
  'omnath, locus of mana': {
    name: 'Omnath, Locus of Mana',
    type_line: 'Legendary Creature — Elemental',
    mana_cost: '{2}{G}',
    cmc: 3,
    power: '1',
    toughness: '1',
    oracle_text: "You don't lose unspent green mana as steps and phases end.\nOmnath, Locus of Mana gets +1/+1 for each unspent green mana you have.",
  },
  forest: {
    name: 'Forest',
    type_line: 'Basic Land — Forest',
    cmc: 0,
    oracle_text: '({T}: Add {G}.)',
  },
  'llanowar elves': {
    name: 'Llanowar Elves',
    type_line: 'Creature — Elf Druid',
    mana_cost: '{G}',
    cmc: 1,
    power: '1',
    toughness: '1',
    oracle_text: '{T}: Add {G}.',
  },
  'grizzly bears': {
    name: 'Grizzly Bears',
    type_line: 'Creature — Bear',
    mana_cost: '{1}{G}',
    cmc: 2,
    power: '2',
    toughness: '2',
    oracle_text: '',
  },
  'leatherback baloth': {
    name: 'Leatherback Baloth',
    type_line: 'Creature — Beast',
    mana_cost: '{G}{G}{G}',
    cmc: 3,
    power: '4',
    toughness: '5',
    oracle_text: '',
  },
  'krenko, mob boss': {
    name: 'Krenko, Mob Boss',
    type_line: 'Legendary Creature — Goblin Warrior',
    mana_cost: '{2}{R}{R}',
    cmc: 4,
    power: '3',
    toughness: '3',
    oracle_text: '{T}: Create X 1/1 red Goblin creature tokens, where X is the number of Goblins you control.',
  },
  mountain: {
    name: 'Mountain',
    type_line: 'Basic Land — Mountain',
    cmc: 0,
    oracle_text: '({T}: Add {R}.)',
  },
  'goblin piker': {
    name: 'Goblin Piker',
    type_line: 'Creature — Goblin Warrior',
    mana_cost: '{1}{R}',
    cmc: 2,
    power: '2',
    toughness: '1',
    oracle_text: '',
  },
  'lightning bolt': {
    name: 'Lightning Bolt',
    type_line: 'Instant',
    mana_cost: '{R}',
    cmc: 1,
    oracle_text: 'Lightning Bolt deals 3 damage to any target.',
  },
  'shivan dragon': {
    name: 'Shivan Dragon',
    type_line: 'Creature — Dragon',
    mana_cost: '{4}{R}{R}',
    cmc: 6,
    power: '5',
    toughness: '5',
    keywords: ['Flying'],
    oracle_text: 'Flying\n{R}: Shivan Dragon gets +1/+0 until end of turn.',
  },
})

export const BUILTIN_FALLBACK_DECK_SPECS = Object.freeze([
  {
    deckName: 'Mono-Green Baseline',
    decklist: `
Commander
1 Omnath, Locus of Mana

Deck
40 Forest
15 Llanowar Elves
24 Grizzly Bears
20 Leatherback Baloth
`,
  },
  {
    deckName: 'Mono-Red Baseline',
    decklist: `
Commander
1 Krenko, Mob Boss

Deck
40 Mountain
24 Goblin Piker
15 Lightning Bolt
20 Shivan Dragon
`,
  },
])

export function getBuiltinFallbackDecks(cardCatalog = null) {
  const fallbackCatalog = {
    findPlayableCardByName(name) {
      const fromCatalog = typeof cardCatalog?.findPlayableCardByName === 'function'
        ? cardCatalog.findPlayableCardByName(name)
        : null
      if (fromCatalog) return fromCatalog
      return BUILTIN_FALLBACK_CARDS[String(name ?? '').trim().toLowerCase()] ?? null
    },
  }
  return BUILTIN_FALLBACK_DECK_SPECS.map((spec) =>
    resolveDeckFromCatalog(parseFlexibleDecklist(spec.decklist), fallbackCatalog, {
      deckName: spec.deckName,
    }))
}
