import { resolve } from 'node:path'
import { withCardFaceFacts } from '../../server/faces/face-facts.mjs'
import { openReadOnlySqlite } from '../../server/sqlite-compat.mjs'
import { isTrackedLedgerCard } from '../../scripts/seed-card-coverage-ledger.mjs'

type CatalogRow = any
type RelatedPart = { id?: string; component?: string; name?: string; type_line?: string }
type SqliteDb = Awaited<ReturnType<typeof openReadOnlySqlite>>
type SqliteStmt = ReturnType<SqliteDb['prepare']>

// Shared read-only SQLite connection and per-name caches per Vitest worker:
// avoids re-reading the 200 MB data/cards.sqlite and full-table-scanning on
// every test file (2,000+ files share the same worker via isolate: false).
let sharedDbPromise: Promise<{ db: SqliteDb; importedAtDate: string | null; firstByNameStmt: SqliteStmt; allByNameStmt: SqliteStmt; tokenByIdStmt: SqliteStmt }> | null = null

const firstRowByNameCache = new Map<string, CatalogRow | null>()
const allRowsByNameCache = new Map<string, CatalogRow[]>()
const tokenRowByIdCache = new Map<string, CatalogRow | null>()
const commanderCardMapCache = new Map<string, Promise<Map<string, CatalogRow>>>()
const commanderCardProfilesCache = new Map<string, Promise<CatalogRow[]>>()

function getCatalogDb() {
  if (!sharedDbPromise) {
    sharedDbPromise = (async () => {
      const db = await openReadOnlySqlite(resolve(process.cwd(), 'data', 'cards.sqlite'))
      let importedAtDate: string | null = null
      try {
        const meta = db.prepare("SELECT value FROM metadata WHERE key = 'imported_at'").get() as { value?: string } | undefined
        if (typeof meta?.value === 'string' && meta.value.length >= 10) importedAtDate = meta.value.slice(0, 10)
      } catch {
        importedAtDate = null
      }
      const firstByNameStmt = db.prepare(`
        SELECT cards.id, cards.name, cards.type_line, cards.scryfall_uri, cards.cmc, cards.mana_cost,
          cards.colors, cards.keywords, cards.keyword_values, cards.keyword_costs, cards.loyalty,
          cards.defense, cards.oracle_text, cards.power, cards.toughness, cards.produced_mana,
          cards.legalities, cards.card_faces, cards.all_parts, cards.released_at
        FROM cards
        JOIN card_names ON card_names.card_id = cards.id
        WHERE card_names.name_key = ? AND cards.name = ?
        ORDER BY CASE json_extract(cards.legalities, '$.commander') WHEN 'legal' THEN 0 WHEN 'banned' THEN 1 ELSE 2 END,
          cards.released_at DESC, cards.id
      `)
      const allByNameStmt = db.prepare(`
        SELECT cards.id, cards.name, cards.type_line, cards.scryfall_uri, cards.cmc, cards.mana_cost,
          cards.colors, cards.keywords, cards.keyword_values, cards.keyword_costs, cards.loyalty,
          cards.defense, cards.oracle_text, cards.power, cards.toughness, cards.produced_mana,
          cards.legalities, cards.card_faces, cards.all_parts, cards.released_at
        FROM cards
        JOIN card_names ON card_names.card_id = cards.id
        WHERE card_names.name_key = ? AND cards.name = ?
      `)
      const tokenByIdStmt = db.prepare(`
        SELECT id, name, type_line, scryfall_uri, cmc, mana_cost, colors, keywords,
          keyword_values, keyword_costs, loyalty, defense, oracle_text, power, toughness,
          produced_mana
        FROM cards
        WHERE id = ?
      `)
      return { db, importedAtDate, firstByNameStmt, allByNameStmt, tokenByIdStmt }
    })()
  }
  return sharedDbPromise
}

function parseJson<T>(value: unknown, fallback: T, field: string, cardName: string): T {
  if (typeof value !== 'string' || value.length === 0) return structuredClone(fallback)
  try {
    return JSON.parse(value) as T
  } catch (error) {
    throw new Error(`Invalid ${field} JSON for "${cardName}".`, { cause: error })
  }
}

async function loadCachedRows(names: string[], tokenNames: string[], firstProfilePerName = false) {
  const sortedNames = [...new Set(names)].sort()
  const sortedTokenNames = new Set(tokenNames)
  if (sortedNames.length === 0) {
    throw new Error('Cannot load card profiles without card names.')
  }
  const { db, importedAtDate, firstByNameStmt: firstStmt, allByNameStmt: allStmt, tokenByIdStmt: tokenStmt } = await getCatalogDb()
  const selectedCards: CatalogRow[] = []
  const missingNames: string[] = []
  for (const name of sortedNames) {
    if (firstProfilePerName) {
      const row = firstRowByNameCache.get(name)
      if (row === undefined) missingNames.push(name)
      else if (row) selectedCards.push(row)
    } else {
      const rows = allRowsByNameCache.get(name)
      if (rows === undefined) missingNames.push(name)
      else selectedCards.push(...rows)
    }
  }
  if (missingNames.length > 32) {
    const chunkSize = 400
    for (let i = 0; i < missingNames.length; i += chunkSize) {
      const chunk = missingNames.slice(i, i + chunkSize)
      const chunkSet = new Set(chunk)
      const keys = chunk.map((n) => n.trim().toLocaleLowerCase('en'))
      const placeholders = keys.map(() => '?').join(', ')
      if (firstProfilePerName) {
        const stmt = db.prepare(`
          SELECT cards.id, cards.name, cards.type_line, cards.scryfall_uri, cards.cmc, cards.mana_cost,
            cards.colors, cards.keywords, cards.keyword_values, cards.keyword_costs, cards.loyalty,
            cards.defense, cards.oracle_text, cards.power, cards.toughness, cards.produced_mana,
            cards.legalities, cards.card_faces, cards.all_parts, cards.released_at
          FROM cards
          JOIN card_names ON card_names.card_id = cards.id
          WHERE card_names.name_key IN (${placeholders})
          ORDER BY CASE json_extract(cards.legalities, '$.commander') WHEN 'legal' THEN 0 WHEN 'banned' THEN 1 ELSE 2 END,
            cards.released_at DESC, cards.id
        `)
        const found = new Map<string, CatalogRow>()
        for (const row of stmt.all(...keys) as CatalogRow[]) {
          const n = String(row.name)
          if (chunkSet.has(n) && !found.has(n) && isTrackedCatalogRow(row, importedAtDate)) found.set(n, row)
        }
        for (const n of chunk) {
          const row = found.get(n) ?? null
          firstRowByNameCache.set(n, row)
          if (row) selectedCards.push(row)
        }
      } else {
        const stmt = db.prepare(`
          SELECT cards.id, cards.name, cards.type_line, cards.scryfall_uri, cards.cmc, cards.mana_cost,
            cards.colors, cards.keywords, cards.keyword_values, cards.keyword_costs, cards.loyalty,
            cards.defense, cards.oracle_text, cards.power, cards.toughness, cards.produced_mana,
            cards.legalities, cards.card_faces, cards.all_parts, cards.released_at
          FROM cards
          JOIN card_names ON card_names.card_id = cards.id
          WHERE card_names.name_key IN (${placeholders})
        `)
        const found = new Map<string, CatalogRow[]>()
        for (const row of stmt.all(...keys) as CatalogRow[]) {
          const n = String(row.name)
          if (!chunkSet.has(n)) continue
          let list = found.get(n)
          if (!list) { list = []; found.set(n, list) }
          list.push(row)
        }
        for (const n of chunk) {
          const rows = found.get(n) ?? []
          allRowsByNameCache.set(n, rows)
          selectedCards.push(...rows)
        }
      }
    }
  } else {
    for (const name of missingNames) {
      const key = name.trim().toLocaleLowerCase('en')
      if (firstProfilePerName) {
        const candidates = firstStmt.all(key, name) as CatalogRow[]
        const row = candidates.find((candidate) => isTrackedCatalogRow(candidate, importedAtDate)) ?? null
        firstRowByNameCache.set(name, row)
        if (row) selectedCards.push(row)
      } else {
        const rows = allStmt.all(key, name) as CatalogRow[]
        allRowsByNameCache.set(name, rows)
        selectedCards.push(...rows)
      }
    }
  }
  const tokensById = new Map<string, CatalogRow>()
  for (const card of selectedCards) {
    if (!sortedTokenNames.has(String(card.name))) continue
    const parts = parseJson(card.all_parts, [] as RelatedPart[], 'all_parts', String(card.name))
    for (const part of Array.isArray(parts) ? parts : []) {
      if (part?.component !== 'token' || typeof part.id !== 'string' || tokensById.has(part.id)) continue
      let token = tokenRowByIdCache.get(part.id)
      if (token === undefined) {
        token = (tokenStmt.get(part.id) as CatalogRow | undefined) ?? null
        tokenRowByIdCache.set(part.id, token)
      }
      if (token) tokensById.set(part.id, token)
    }
  }
  return { cards: selectedCards, tokensById, importedAtDate }
}

function isCommanderLegal(card: CatalogRow) {
  const legalities = parseJson(
    card.legalities,
    {} as { commander?: string },
    'legalities',
    String(card.name),
  )
  return legalities?.commander === 'legal'
}

function isTrackedCatalogRow(card: CatalogRow, importedAtDate: string | null) {
  const legalities = parseJson(
    card.legalities,
    {} as { commander?: string },
    'legalities',
    String(card.name),
  )
  return isTrackedLedgerCard(
    String(card.name),
    legalities?.commander ?? '',
    importedAtDate ? { typeLine: card.type_line, releasedAt: card.released_at, importedAtDate } : null,
  )
}

function normalizeCatalogCard(
  card: CatalogRow,
  tokensById: Map<string, CatalogRow>,
  includeTokens = true,
  includeExtendedFields = true,
) {
  const name = String(card.name)
  const allParts = parseJson(card.all_parts, [] as RelatedPart[], 'all_parts', name)
  const tokens = includeTokens ? (Array.isArray(allParts) ? allParts : [])
    .filter((part) => part?.component === 'token')
    .map((part) => {
      const token = tokensById.get(String(part.id))
      if (!token) {
        throw new Error(`Missing local token "${String(part.name ?? part.id)}" referenced by "${name}".`)
      }
      const tokenName = String(token.name)
      return {
        id: String(token.id),
        name: tokenName,
        type_line: String(token.type_line),
        scryfall_uri: token.scryfall_uri,
        mana_cost: token.mana_cost,
        cmc: Number(token.cmc),
        colors: parseJson(token.colors, [] as string[], 'colors', tokenName),
        keywords: parseJson(token.keywords, [] as string[], 'keywords', tokenName),
        keywordValues: parseJson(
          token.keyword_values,
          {} as Record<string, unknown>,
          'keyword_values',
          tokenName,
        ),
        keywordCosts: parseJson(
          token.keyword_costs,
          {} as Record<string, unknown>,
          'keyword_costs',
          tokenName,
        ),
        oracle_text: token.oracle_text,
        power: token.power,
        toughness: token.toughness,
        ...(includeExtendedFields ? {
          loyalty: token.loyalty,
          defense: token.defense,
          produced_mana: parseJson(
            token.produced_mana,
            [] as string[],
            'produced_mana',
            tokenName,
          ),
        } : {}),
      }
    }) : []
  return withCardFaceFacts({
    id: String(card.id),
    name,
    type_line: String(card.type_line),
    mana_cost: card.mana_cost,
    cmc: Number(card.cmc),
    colors: parseJson(card.colors, [] as string[], 'colors', name),
    keywords: parseJson(card.keywords, [] as string[], 'keywords', name),
    oracle_text: card.oracle_text,
    power: card.power,
    toughness: card.toughness,
    card_faces: parseJson(card.card_faces, [] as Record<string, unknown>[], 'card_faces', name),
    ...(includeExtendedFields ? {
      scryfall_uri: card.scryfall_uri,
      keywordValues: parseJson(
        card.keyword_values,
        {} as Record<string, unknown>,
        'keyword_values',
        name,
      ),
      keywordCosts: parseJson(
        card.keyword_costs,
        {} as Record<string, unknown>,
        'keyword_costs',
        name,
      ),
      loyalty: card.loyalty,
      defense: card.defense,
      produced_mana: parseJson(card.produced_mana, [] as string[], 'produced_mana', name),
      all_parts: allParts,
    } : {}),
    ...(includeTokens ? { tokens } : {}),
  })
}

export async function loadCatalogCardMap(names: string[]) {
  const { cards, tokensById } = await loadCachedRows(names, names, false)
  const requestedNames = new Set(names)
  const normalized = new Map<string, CatalogRow>()
  // Prefer Commander-legal printings, then oldest non-token playable printings (matching findPlayableCardByName), then any catalog printing.
  for (const row of cards) {
    const name = String(row.name)
    if (!requestedNames.has(name) || !isCommanderLegal(row) || normalized.has(name)) continue
    normalized.set(name, normalizeCatalogCard(row, tokensById, true, false))
  }
  const byReleasedAsc = [...cards].sort((a, b) => {
    const ra = String(a.released_at ?? '') || '9999-99-99'
    const rb = String(b.released_at ?? '') || '9999-99-99'
    return ra < rb ? -1 : ra > rb ? 1 : String(a.id ?? '').localeCompare(String(b.id ?? ''))
  })
  for (const row of byReleasedAsc) {
    const name = String(row.name)
    if (!requestedNames.has(name) || normalized.has(name)) continue
    if (/^Token\b|\bEmblem\b/i.test(String(row.type_line ?? ''))) continue
    normalized.set(name, normalizeCatalogCard(row, tokensById, true, false))
  }
  for (const row of cards) {
    const name = String(row.name)
    if (!requestedNames.has(name) || normalized.has(name)) continue
    normalized.set(name, normalizeCatalogCard(row, tokensById, true, false))
  }
  const missingNames = names.filter((name) => !normalized.has(name))
  if (missingNames.length > 0) {
    throw new Error(`Missing local card data: ${missingNames.join(', ')}.`)
  }
  return new Map([...normalized].map(([name, card]) => [name, structuredClone(card)]))
}

export async function loadCommanderCardMap(names: string[]) {
  const key = JSON.stringify([...new Set(names)].sort())
  let cached = commanderCardMapCache.get(key)
  if (!cached) {
    cached = (async () => {
      const { cards, tokensById, importedAtDate } = await loadCachedRows(names, names, true)
      const requestedNames = new Set(names)
      const normalized = new Map<string, CatalogRow>()
      for (const row of cards) {
        const name = String(row.name)
        if (!requestedNames.has(name) || !isTrackedCatalogRow(row, importedAtDate) || normalized.has(name)) continue
        normalized.set(name, normalizeCatalogCard(row, tokensById, true, true))
      }
      const missingNames = names.filter((name) => !normalized.has(name))
      if (missingNames.length > 0) {
        throw new Error(`Missing Commander-legal local card data: ${missingNames.join(', ')}.`)
      }
      return normalized
    })()
    commanderCardMapCache.set(key, cached)
  }
  const normalized = await cached
  return new Map([...normalized].map(([name, card]) => [name, structuredClone(card)]))
}

export async function loadCommanderCardProfiles(names: string[], tokenNames: string[] = []) {
  const sortedTokenNames = [...new Set(tokenNames)].sort()
  const key = JSON.stringify([[...new Set(names)].sort(), sortedTokenNames])
  let cached = commanderCardProfilesCache.get(key)
  if (!cached) {
    cached = (async () => {
      const { cards, tokensById, importedAtDate } = await loadCachedRows(names, sortedTokenNames)
      const profiles = cards
        .filter((card) => isTrackedCatalogRow(card, importedAtDate))
        .map((card) => normalizeCatalogCard(
          card,
          tokensById,
          sortedTokenNames.includes(String(card.name)),
        ))
      const foundNames = new Set(profiles.map((card) => String(card.name)))
      const missingNames = names.filter((name) => !foundNames.has(name))
      if (missingNames.length > 0) {
        throw new Error(`Missing Commander-legal local card profiles: ${missingNames.join(', ')}.`)
      }
      return profiles.map((profile, index) => {
        return createCardFixture(
          `profile-${index}`,
          String(profile.name),
          String(profile.type_line),
          String(profile.oracle_text ?? ''),
          {
            cmc: profile.cmc,
            mana_cost: profile.mana_cost,
            colors: profile.colors,
            keywords: profile.keywords,
            keywordValues: profile.keywordValues,
            keywordCosts: profile.keywordCosts,
            loyalty: profile.loyalty,
            defense: profile.defense,
            produced_mana: profile.produced_mana,
            card_faces: profile.card_faces,
            ...(sortedTokenNames.includes(String(profile.name)) ? { tokens: profile.tokens } : {}),
          },
        )
      })
    })()
    commanderCardProfilesCache.set(key, cached)
  }
  return (await cached).map((profile) => structuredClone(profile))
}

export function createCardFixture(
  id: string,
  name: string,
  type_line: string,
  oracle_text = '',
  options: Record<string, unknown> = {},
): any {
  return {
    id,
    ownerSeatId: 1,
    name,
    type_line,
    mana_cost: '',
    cmc: 0,
    colors: [],
    keywords: [],
    keywordValues: {},
    keywordCosts: {},
    produced_mana: [],
    oracle_text,
    card_faces: [],
    tokens: [],
    scryfall_uri: `local:${name}`,
    imageUrl: '',
    rotation: 0,
    power: '1',
    toughness: '1',
    x: 50,
    y: 50,
    ...options,
  }
}

export function createSeatFixture(id = 1, overrides: Record<string, unknown> = {}): any {
  return {
    id,
    resumeToken: `seat-${id}`,
    isEliminated: false,
    lifeTotal: 40,
    mainDeck: [] as CatalogRow[],
    sideboard: [] as CatalogRow[],
    handCards: [] as CatalogRow[],
    handCount: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    restrictedManaCounters: {},
    battlefieldCards: [] as CatalogRow[],
    graveyardCards: [] as CatalogRow[],
    graveyardCount: 0,
    exileCards: [] as CatalogRow[],
    exileCount: 0,
    ...overrides,
  }
}

export function createSeatFixtures(count = 2) {
  return Array.from({ length: count }, (_, index) =>
    createSeatFixture(index + 1, {
      resumeToken: index === 0 ? 'one' : index === 1 ? 'two' : `seat-${index + 1}`,
    }))
}

export function createTurnStateFixture(overrides: Record<string, unknown> = {}): any {
  return {
    turnNumber: 1,
    activeSeatId: 1,
    rulesEnabled: true,
    step: 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [] as number[],
    attackers: [] as CatalogRow[],
    blockers: [] as CatalogRow[],
    stack: [] as CatalogRow[],
    continuousEffects: [] as CatalogRow[],
    replacementEffects: [],
    landPlayUsedThisTurn: false,
    attackedCardIdsThisTurn: [] as string[],
    ...overrides,
  }
}

export function createCreatureFixture(id: string, overrides: Record<string, unknown> = {}): any {
  return {
    id,
    name: id,
    ownerSeatId: 1,
    type_line: 'Creature — Test',
    power: '2',
    toughness: '2',
    keywords: [],
    rotation: 0,
    ...overrides,
  }
}
