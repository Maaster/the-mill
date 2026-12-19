import { withCardFaceFacts } from '../faces/face-facts.mjs'
import {
  extractCardKeywords,
  extractKeywordCosts,
  extractKeywordValues,
  extractStartingIntensity,
  mergeKeywordCosts,
} from './keyword-extraction.mjs'

export const COUNTER_MARKER_CARDS = [
  { id: '40255bfa-0004-45f1-a31b-17d385f09a95', filterType: 'counter' },
  { id: 'edf99449-b176-460b-afb3-14a35e3ae35a', filterType: 'counter' },
  { id: '6a2c1fa5-deed-48ba-afe4-6c8ea8d9135e', filterType: 'counter' },
]

export const CARD_SELECT = `
  cards.id, cards.name, cards.type_line, cards.scryfall_uri, cards.image_url,
  cards.back_image_url, cards.cmc, cards.mana_cost, cards.colors, cards.keywords, cards.loyalty, cards.defense,
  cards.keyword_values, cards.keyword_costs,
  cards.oracle_text, cards.power, cards.toughness, cards.produced_mana,
  cards.set_code, cards.games, cards.rarity, cards.card_faces, cards.all_parts,
  cards.released_at, cards.image_updated_at
`

export const CARD_CATALOG_SCHEMA_VERSION = '2'
const SCHEMA_VERSION_KEY = 'schema_version'
const REQUIRED_CARD_COLUMNS = [
  'keyword_values',
  'keyword_costs',
  'mana_cost',
  'defense',
  'image_updated_at',
  'legalities',
]

export function extractCollectorNumber(scryfallUri) {
  if (typeof scryfallUri !== 'string') return undefined
  const match = scryfallUri.match(/^https:\/\/scryfall\.com\/card\/[^/]+\/([^/?#]+)/i)
  if (!match) return undefined
  try {
    return decodeURIComponent(match[1])
  } catch {
    return match[1]
  }
}

export function getCandidateNameKeys(name) {
  const key = String(name ?? '').trim().toLocaleLowerCase('en')
  if (!key) return []
  const keys = [key]
  if (key.includes(' / ') && !key.includes(' // ')) {
    const doubleSlash = key.replace(/\s+\/\s+/g, ' // ')
    if (!keys.includes(doubleSlash)) keys.push(doubleSlash)
  }
  for (const face of key.split(/\s+\/\/?\s+/).slice(0, 4)) {
    const trimmedFace = face.trim()
    if (trimmedFace && !keys.includes(trimmedFace)) keys.push(trimmedFace)
  }
  return keys
}

export function compareReleasedAtAsc(a, b) {
  const aDate = typeof a.released_at === 'string' && a.released_at ? a.released_at : '\uffff'
  const bDate = typeof b.released_at === 'string' && b.released_at ? b.released_at : '\uffff'
  return aDate < bDate ? -1 : aDate > bDate ? 1 : String(a.id).localeCompare(String(b.id))
}

export function selectPrintingRow(rows, setKey, cnKey, strippedCnKey, nameKey, isPlayable, commanderRank) {
  const inSet = rows.filter((row) => String(row.set_code ?? '').toLocaleLowerCase('en') === setKey)
  if (!inSet.length) return undefined
  if (cnKey) {
    return inSet.find((row) => extractCollectorNumber(row.scryfall_uri)?.toLocaleLowerCase('en') === cnKey)
      ?? (strippedCnKey
        ? inSet.find((row) => extractCollectorNumber(row.scryfall_uri)?.toLocaleLowerCase('en') === strippedCnKey)
        : undefined)
  }
  const playable = inSet.filter((row) => isPlayable(row.legalities))
  const pool = playable.length ? playable : inSet
  const sorted = [...pool].sort((a, b) =>
    (playable.length ? commanderRank(a.legalities) - commanderRank(b.legalities) : 0)
    || compareReleasedAtAsc(a, b))
  return sorted.find((candidate) => String(candidate.name).toLocaleLowerCase('en') === nameKey) ?? sorted[0]
}

export function isSupplementalCardType(typeLine) {
  if (typeof typeLine !== 'string') return false
  const [cardTypes] = typeLine.split('—', 2)
  return /\b(?:Conspiracy|Dungeon|Phenomenon|Plane|Scheme|Vanguard)\b/i.test(cardTypes)
}

export function isCounterMarkerCardId(id) {
  return COUNTER_MARKER_CARDS.some((card) => card.id === id)
}

export function createSchema(database) {
  database.exec(`
    CREATE TABLE cards (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      type_line TEXT NOT NULL,
      scryfall_uri TEXT NOT NULL,
      image_url TEXT,
      back_image_url TEXT,
      cmc REAL,
      mana_cost TEXT,
      colors TEXT NOT NULL,
      keywords TEXT NOT NULL,
      keyword_values TEXT NOT NULL DEFAULT '{}',
      keyword_costs TEXT NOT NULL DEFAULT '{}',
      loyalty TEXT,
      defense TEXT,
      oracle_text TEXT,
      power TEXT,
      toughness TEXT,
      produced_mana TEXT NOT NULL,
      set_code TEXT NOT NULL,
      games TEXT NOT NULL,
      rarity TEXT NOT NULL,
      legalities TEXT NOT NULL DEFAULT '{}',
      card_faces TEXT NOT NULL,
      all_parts TEXT NOT NULL,
      released_at TEXT NOT NULL,
      image_updated_at TEXT
    );
    CREATE TABLE card_names (
      name_key TEXT NOT NULL,
      card_id TEXT NOT NULL REFERENCES cards(id),
      PRIMARY KEY (name_key, card_id)
    );
    CREATE INDEX card_names_lookup ON card_names(name_key);
    CREATE TABLE metadata (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `)
}

export function writeSchemaVersion(database) {
  database.exec('CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT)')
  database.prepare('INSERT OR REPLACE INTO metadata (key, value) VALUES (?, ?)').run(
    SCHEMA_VERSION_KEY,
    CARD_CATALOG_SCHEMA_VERSION,
  )
}

export function getSchemaVersion(database) {
  try {
    const row = database.prepare('SELECT value FROM metadata WHERE key = ?').get(SCHEMA_VERSION_KEY)
    return typeof row?.value === 'string' ? row.value : null
  } catch {
    return null
  }
}

export function hasRequiredCardColumns(database) {
  const tableInfo = database.prepare('PRAGMA table_info(cards)').all()
  if (!tableInfo.length) return false
  const columnNames = new Set(tableInfo.map((row) => row.name))
  return REQUIRED_CARD_COLUMNS.every((column) => columnNames.has(column))
}

export function toWebpImageUrl(imageUrl) {
  if (typeof imageUrl !== 'string') return imageUrl
  return imageUrl.replace(
    /^(https:\/\/cards\.scryfall\.io)\/normal\/(.+)\.jpg([?#].*)?$/i,
    '$1/grid/$2.webp$3',
  )
}

export function getScryfallImageUrl(imageUris) {
  return imageUris?.grid
    ?? toWebpImageUrl(imageUris?.jpeg)
    ?? toWebpImageUrl(imageUris?.normal)
    ?? null
}

export function parseJsonSafe(value, fallback) {
  try {
    return JSON.parse(value)
  } catch {
    return fallback
  }
}

export function migrateCardCatalogData(database) {
  const tableInfo = database.prepare('PRAGMA table_info(cards)').all()
  if (!tableInfo.length) throw new Error('The card catalog database has no cards table.')
  const columnNames = new Set(tableInfo.map((row) => row.name))
  const needsColumn = !columnNames.has('keyword_values')
  const needsKeywordCosts = !columnNames.has('keyword_costs')
  const needsManaCost = !columnNames.has('mana_cost')
  const needsDefense = !columnNames.has('defense')
  const needsImageUpdatedAt = !columnNames.has('image_updated_at')
  const needsLegalities = !columnNames.has('legalities')
  if (needsColumn) {
    database.exec("ALTER TABLE cards ADD COLUMN keyword_values TEXT NOT NULL DEFAULT '{}'")
  }
  if (needsKeywordCosts) {
    database.exec("ALTER TABLE cards ADD COLUMN keyword_costs TEXT NOT NULL DEFAULT '{}'")
  }
  if (needsManaCost) database.exec('ALTER TABLE cards ADD COLUMN mana_cost TEXT')
  if (needsDefense) database.exec('ALTER TABLE cards ADD COLUMN defense TEXT')
  if (needsImageUpdatedAt) database.exec('ALTER TABLE cards ADD COLUMN image_updated_at TEXT')
  if (needsLegalities) database.exec("ALTER TABLE cards ADD COLUMN legalities TEXT NOT NULL DEFAULT '{}'")

  const rows = database.prepare(`
    SELECT id, keywords, oracle_text, card_faces, keyword_values, keyword_costs, defense, image_url, back_image_url FROM cards
  `).all()
  const update = database.prepare(`
    UPDATE cards
    SET keywords = ?, keyword_values = ?, keyword_costs = ?, card_faces = ?, defense = ?, image_url = ?, back_image_url = ?
    WHERE id = ?
  `)
  let changed = needsColumn || needsKeywordCosts || needsManaCost || needsDefense || needsImageUpdatedAt || needsLegalities
  for (const row of rows) {
    const faces = parseJsonSafe(row.card_faces, [])
    const updatedFaces = faces.map((face) => {
      const values = { ...extractKeywordValues(face), ...(face.keywordValues ?? {}) }
      const keywordCosts = mergeKeywordCosts(face, face.keywordCosts)
      const imageUris = face.image_uris
      const legacyImageUrl = imageUris?.normal ?? imageUris?.jpeg
      const gridImageUrl = legacyImageUrl ? toWebpImageUrl(legacyImageUrl) : undefined
      const updatedImageUris = imageUris && !imageUris.grid && gridImageUrl !== legacyImageUrl
        ? { ...imageUris, grid: gridImageUrl }
        : imageUris
      return {
        ...face,
        keywords: extractCardKeywords(face),
        ...(Object.keys(values).length > 0 ? { keywordValues: values } : {}),
        ...(Object.keys(keywordCosts).length > 0 ? { keywordCosts } : {}),
        ...(updatedImageUris ? { image_uris: updatedImageUris } : {}),
      }
    })
    const keywordValues = {
      ...extractKeywordValues(faces[0] ?? {
        keywords: parseJsonSafe(row.keywords, []),
        oracle_text: row.oracle_text,
      }),
      ...parseJsonSafe(row.keyword_values, {}),
    }
    const keywordCosts = mergeKeywordCosts(faces[0] ?? {
      keywords: parseJsonSafe(row.keywords, []),
      oracle_text: row.oracle_text,
    }, parseJsonSafe(row.keyword_costs, {}))
    const keywords = extractCardKeywords(faces[0] ?? {
      keywords: parseJsonSafe(row.keywords, []),
      oracle_text: row.oracle_text,
    })
    const serializedKeywords = JSON.stringify(keywords)
    const serializedValues = JSON.stringify(keywordValues)
    const serializedCosts = JSON.stringify(keywordCosts)
    const serializedFaces = JSON.stringify(updatedFaces)
    const defense = row.defense ?? faces[0]?.defense ?? null
    const imageUrl = toWebpImageUrl(row.image_url)
    const backImageUrl = toWebpImageUrl(row.back_image_url)
    if (serializedKeywords === row.keywords && serializedValues === row.keyword_values && serializedCosts === row.keyword_costs
      && serializedFaces === row.card_faces
      && defense === row.defense
      && imageUrl === row.image_url && backImageUrl === row.back_image_url) continue
    update.run(serializedKeywords, serializedValues, serializedCosts, serializedFaces, defense, imageUrl, backImageUrl, row.id)
    changed = true
  }
  return changed
}

function serializeFace(face) {
  const imageUris = face.image_uris
  const legacyImageUrl = imageUris?.normal ?? imageUris?.jpeg
  const gridImageUrl = legacyImageUrl ? toWebpImageUrl(legacyImageUrl) : undefined
  return {
    name: face.name,
    type_line: face.type_line,
    cmc: face.cmc,
    mana_cost: face.mana_cost,
    colors: face.colors ?? [],
    keywords: extractCardKeywords(face),
    keywordValues: extractKeywordValues(face),
    keywordCosts: extractKeywordCosts(face),
    loyalty: face.loyalty,
    defense: face.defense,
    oracle_text: face.oracle_text,
    power: face.power,
    toughness: face.toughness,
    produced_mana: face.produced_mana ?? [],
    image_uris: imageUris && !imageUris.grid && gridImageUrl !== legacyImageUrl
      ? { ...imageUris, grid: gridImageUrl }
      : imageUris,
  }
}

function serializeRelatedPart(part) {
  return {
    id: part.id,
    component: part.component,
    name: part.name,
    type_line: part.type_line,
    uri: part.uri,
  }
}

export function cardValues(card) {
  const faces = (card.card_faces ?? []).map(serializeFace)
  const imageUrl = getScryfallImageUrl(card.image_uris)
    ?? getScryfallImageUrl(faces[0]?.image_uris)
  const backImageUrl = getScryfallImageUrl(faces[1]?.image_uris)
  return [
    card.id,
    card.name,
    card.type_line,
    card.scryfall_uri,
    imageUrl,
    backImageUrl,
    card.cmc ?? null,
    card.mana_cost ?? null,
    JSON.stringify(card.colors ?? []),
    JSON.stringify(extractCardKeywords(card)),
    JSON.stringify(card.card_faces?.length
      ? extractKeywordValues(card.card_faces[0])
      : extractKeywordValues(card)),
    JSON.stringify(card.card_faces?.length
      ? extractKeywordCosts(card.card_faces[0])
      : extractKeywordCosts(card)),
    card.loyalty ?? null,
    card.defense ?? card.card_faces?.[0]?.defense ?? null,
    card.oracle_text ?? null,
    card.power ?? null,
    card.toughness ?? null,
    JSON.stringify(card.produced_mana ?? []),
    card.set,
    JSON.stringify(card.games),
    card.rarity,
    JSON.stringify(card.legalities ?? {}),
    JSON.stringify(faces),
    JSON.stringify((card.all_parts ?? []).map(serializeRelatedPart)),
    card.released_at ?? '',
    card.image_updated_at ?? null,
  ]
}

export function getStoredCard(row) {
  if (!row) return undefined
  const faces = parseJsonSafe(row.card_faces, [])
  const keywords = parseJsonSafe(row.keywords, [])
  const keywordCosts = mergeKeywordCosts({
    keywords,
    oracle_text: row.oracle_text,
    card_faces: faces,
  }, parseJsonSafe(row.keyword_costs, {}))
  return withCardFaceFacts({
    id: row.id,
    name: row.name,
    type_line: row.type_line,
    scryfall_uri: row.scryfall_uri,
    image_uris: row.image_url ? { grid: row.image_url } : undefined,
    cmc: row.cmc ?? undefined,
    mana_cost: row.mana_cost ?? undefined,
    colors: parseJsonSafe(row.colors, []),
    keywords,
    keywordValues: parseJsonSafe(row.keyword_values, {}),
    keywordCosts,
    loyalty: row.loyalty ?? undefined,
    defense: row.defense ?? faces[0]?.defense ?? undefined,
    oracle_text: row.oracle_text ?? undefined,
    power: row.power ?? undefined,
    toughness: row.toughness ?? undefined,
    produced_mana: parseJsonSafe(row.produced_mana, []),
    set: row.set_code,
    collector_number: extractCollectorNumber(row.scryfall_uri),
    games: parseJsonSafe(row.games, []),
    rarity: row.rarity,
    card_faces: faces.length ? faces : undefined,
    all_parts: parseJsonSafe(row.all_parts, []),
    image_updated_at: row.image_updated_at ?? undefined,
    startingIntensity: extractStartingIntensity({
      oracle_text: row.oracle_text,
      card_faces: faces,
    }),
  })
}

export function formatTokenCard(tokenCard, part) {
  return tokenCard ? {
    id: tokenCard.id,
    name: tokenCard.name,
    type_line: tokenCard.type_line,
    scryfall_uri: tokenCard.scryfall_uri,
    imageUrl: getScryfallImageUrl(tokenCard.image_uris),
    cmc: tokenCard.cmc,
    mana_cost: tokenCard.mana_cost,
    colors: tokenCard.colors ?? [],
    keywords: tokenCard.keywords ?? [],
    keywordValues: tokenCard.keywordValues ?? {},
    keywordCosts: tokenCard.keywordCosts ?? {},
    loyalty: tokenCard.loyalty,
    oracle_text: tokenCard.oracle_text,
    power: tokenCard.power,
    toughness: tokenCard.toughness,
    produced_mana: tokenCard.produced_mana ?? [],
    set: tokenCard.set,
    games: tokenCard.games ?? [],
    rarity: tokenCard.rarity,
  } : {
    id: part.id,
    name: part.name,
    type_line: part.type_line,
    scryfall_uri: part.uri.replace('api.scryfall.com/cards/', 'scryfall.com/card/'),
    colors: [],
  }
}
