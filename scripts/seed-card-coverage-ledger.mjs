import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isSupplementalCardType } from '../server/card-catalog.mjs'
import { openReadOnlySqlite } from '../server/sqlite-compat.mjs'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_CATALOG_PATH = join(projectRoot, 'data', 'cards.sqlite')
const LEDGER_PATH = join(projectRoot, 'docs', 'card-coverage-ledger.csv')
const CSV_COLUMNS = [
  'card_name',
  'printings',
  'oracle_profiles',
  'coverage_status',
  'exclusion_reason',
  'test_evidence',
]

// Phase 6.1 (#350): 38 playable Commander-banned cards (Power 9, Balance, Primeval Titan,
// Dockside Extortionist, Mana Crypt, Jeweled Lotus, plus Shahrazad now that Subgames are
// supported) tracked alongside Commander-legal cards. Non-feasible banned cards (dexterity,
// ante, Conspiracies, and culturally offensive cards) remain excluded.
// (Griselbrand and Sylvan Primordial were unbanned in Commander on 2026-12-14 and are now
// tracked directly via `commander: "legal"`.)
export const INCLUDED_COMMANDER_BANNED_CARDS = new Set([
  'Ancestral Recall',
  'Balance',
  'Black Lotus',
  'Channel',
  'Dockside Extortionist',
  'Emrakul, the Aeons Torn',
  "Erayo, Soratami Ascendant // Erayo's Essence",
  'Fastbond',
  'Flash',
  'Golos, Tireless Pilgrim',
  'Hullbreacher',
  'Iona, Shield of Emeria',
  'Jeweled Lotus',
  'Karakas',
  'Leovold, Emissary of Trest',
  'Library of Alexandria',
  'Limited Resources',
  'Mana Crypt',
  'Mox Emerald',
  'Mox Jet',
  'Mox Pearl',
  'Mox Ruby',
  'Mox Sapphire',
  'Nadu, Winged Wisdom',
  'Paradox Engine',
  'Primeval Titan',
  'Prophet of Kruphix',
  'Recurring Nightmare',
  'Rofellos, Llanowar Emissary',
  'Shahrazad',
  'Sundering Titan',
  'Time Vault',
  'Time Walk',
  'Tinker',
  'Tolarian Academy',
  'Trade Secrets',
  'Upheaval',
  "Yawgmoth's Bargain",
])

export function isNonPlayableCatalogType(typeLine) {
  if (typeof typeLine !== 'string') return false
  const trimmed = typeLine.trim()
  if (!trimmed) return false
  if (trimmed === 'Card' || trimmed === 'Card // Card') return true
  if (/^Token\b/i.test(trimmed) || /\/\/\s*Token\b/i.test(trimmed)) return true
  if (/\bEmblem\b/i.test(trimmed)) return true
  return isSupplementalCardType(trimmed)
}

// Pre-release spoilers (#342): Scryfall marks unreleased paper cards
// `legalities.commander = 'not_legal'` until release day, with `released_at`
// strictly after the catalog's `imported_at` date. Non-playable types (tokens,
// emblems, Art Series, supplemental) are excluded.
export function isPreReleaseSpoiler({ typeLine, releasedAt, importedAtDate } = {}) {
  if (typeof releasedAt !== 'string' || releasedAt.length < 10) return false
  if (typeof importedAtDate !== 'string' || importedAtDate.length < 10) return false
  if (releasedAt.slice(0, 10) <= importedAtDate.slice(0, 10)) return false
  return !isNonPlayableCatalogType(typeLine)
}

function queryAllRows(database, sql) {
  const statement = database.prepare(sql)
  if (typeof statement.all === 'function') {
    return statement.all()
  }
  const rows = []
  try {
    while (statement.step()) {
      rows.push(statement.getAsObject())
    }
    return rows
  } finally {
    statement.free()
  }
}

export function getCatalogImportedAtDate(database) {
  try {
    const tables = queryAllRows(database, "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'metadata'")
    if (!tables.length) return null
    const rows = queryAllRows(database, "SELECT value FROM metadata WHERE key = 'imported_at'")
    const raw = rows[0]?.value
    return typeof raw === 'string' && raw.length >= 10 ? raw.slice(0, 10) : null
  } catch {
    return null
  }
}

export function isTrackedLedgerCard(cardName, commanderLegality, spoilerContext = null) {
  return commanderLegality === 'legal'
    || (commanderLegality === 'banned' && INCLUDED_COMMANDER_BANNED_CARDS.has(cardName))
    || (commanderLegality === 'not_legal' && Boolean(spoilerContext) && isPreReleaseSpoiler(spoilerContext))
}

const DRAFT_MECHANIC_PATTERN = /\b(?:as you draft|after you draft|before you draft|while drafting|during (?:the|a) draft|draft (?:this card|[^\n.]{1,60}) face up|cards? you(?:'ve)? drafted|drafted (?:this|from|a|an)\b|remove it from the draft|booster pack)\b/i
const ANTE_MECHANIC_PATTERN = /\b(?:playing for ante|into the ante|from the ante|to the ante|in the ante|ante zone|owner's ante|put [^\n.]{1,60} into the ante)\b/i
const DEXTERITY_MECHANIC_PATTERN = /\b(?:flip [^\n.]{1,60} onto the playing area|drop [^\n.]{1,60} onto the playing area|from a height of at least|throw [^\n.]{1,60} onto the playing area)\b/i

export function classifyPhase6Exclusion(card) {
  const faces = Array.isArray(card?.card_faces) ? card.card_faces : []
  const typeLines = [card?.type_line ?? '', ...faces.map((face) => face?.type_line ?? '')].join('\n')
  const fullText = [card?.oracle_text ?? '', ...faces.map((face) => face?.oracle_text ?? '')].join('\n')

  if (/\bConspiracy\b/i.test(typeLines)) {
    return 'Excluded: Conspiracy card type (non-feasible in constructed online play)'
  }
  if (DRAFT_MECHANIC_PATTERN.test(fullText)) {
    return 'Excluded: draft-specific mechanic (non-feasible in constructed online play)'
  }
  if (ANTE_MECHANIC_PATTERN.test(fullText)) {
    return 'Excluded: ante mechanic (non-feasible in constructed online play)'
  }
  if (DEXTERITY_MECHANIC_PATTERN.test(fullText)) {
    return 'Excluded: dexterity mechanic (non-feasible in constructed online play)'
  }
  return null
}

function hasOracleText(text) {
  return typeof text === 'string' && text.trim().length > 0
}

export function isVanillaCreatureCard(card) {
  return !hasOracleText(card?.oracle_text)
    && typeof card?.type_line === 'string'
    && !card.type_line.includes('//')
    && /\bCreature\b/i.test(card.type_line)
    && !/\bToken\b/i.test(card.type_line)
    && Array.isArray(card.keywords)
    && card.keywords.length === 0
    && Array.isArray(card.card_faces)
    && card.card_faces.length === 0
}

function getOracleProfile(oracleText, faces) {
  return JSON.stringify({
    oracleText: typeof oracleText === 'string' ? oracleText : '',
    faces: faces.map((face) => ({
      name: typeof face.name === 'string' ? face.name : '',
      oracleText: typeof face.oracle_text === 'string' ? face.oracle_text : '',
    })),
  })
}

function parseCommanderLegality(serializedLegalities, cardName) {
  let legalities
  try {
    legalities = JSON.parse(serializedLegalities)
  } catch (error) {
    throw new Error(`Card "${cardName}" has invalid legality data.`, { cause: error })
  }
  if (!legalities || typeof legalities !== 'object' || Array.isArray(legalities)
    || typeof legalities.commander !== 'string') {
    throw new Error(`Card "${cardName}" has no Commander legality data; refresh the card catalog.`)
  }
  return legalities.commander
}

export function buildCardCoverageRows(database, { includePreReleaseSpoilers = true } = {}) {
  const tableInfo = queryAllRows(database, 'PRAGMA table_info(cards)')
  const columnNames = new Set(tableInfo.map((row) => row.name))
  const hasReleasedAt = columnNames.has('released_at')
  const importedAtDate = includePreReleaseSpoilers && hasReleasedAt ? getCatalogImportedAtDate(database) : null
  const rows = queryAllRows(database, `
    SELECT name, type_line, keywords, oracle_text, card_faces, legalities${hasReleasedAt ? ', released_at' : ''}
    FROM cards
    ORDER BY name, id
  `)
  const cardsByName = new Map()

  for (const {
    name,
    type_line: typeLine,
    keywords: serializedKeywords,
    oracle_text: oracleText,
    card_faces: serializedFaces,
    legalities: serializedLegalities,
    released_at: releasedAt,
  } of rows) {
    if (typeof name !== 'string' || name.trim().length === 0) {
      throw new Error('The card catalog contains a card without a display name.')
    }
    const faces = JSON.parse(serializedFaces)
    if (!Array.isArray(faces)) throw new Error(`Card "${name}" has invalid face data.`)
    const keywords = JSON.parse(serializedKeywords)
    if (!Array.isArray(keywords)) throw new Error(`Card "${name}" has invalid keyword data.`)
    const spoilerContext = importedAtDate ? { typeLine, releasedAt, importedAtDate } : null
    if (!isTrackedLedgerCard(name, parseCommanderLegality(serializedLegalities, name), spoilerContext)) continue
    if (!hasOracleText(oracleText)
      && !faces.some((face) => hasOracleText(face.oracle_text))
      && !isVanillaCreatureCard({
        type_line: typeLine,
        keywords,
        oracle_text: oracleText,
        card_faces: faces,
      })) continue

    let card = cardsByName.get(name)
    if (!card) {
      card = { printings: 0, oracleProfiles: new Set() }
      cardsByName.set(name, card)
    }
    card.printings += 1
    card.oracleProfiles.add(getOracleProfile(oracleText, faces))
  }

  return [...cardsByName]
    .map(([cardName, card]) => ({
      card_name: cardName,
      printings: card.printings,
      oracle_profiles: card.oracleProfiles.size,
      coverage_status: 'unassessed',
      exclusion_reason: '',
      test_evidence: '',
    }))
    .sort((left, right) => left.card_name.localeCompare(right.card_name, 'en'))
}

export function reconcileCardCoverageRows(existingRows, commanderLegalRows) {
  const existingByName = new Map()
  for (const row of existingRows) {
    if (existingByName.has(row.card_name)) {
      throw new Error(`Duplicate ledger entry for "${row.card_name}".`)
    }
    existingByName.set(row.card_name, row)
  }
  return commanderLegalRows.map((currentRow) => ({
    ...currentRow,
    ...(existingByName.get(currentRow.card_name) ?? {}),
    printings: currentRow.printings,
    oracle_profiles: currentRow.oracle_profiles,
  })).sort((left, right) => left.card_name.localeCompare(right.card_name, 'en'))
}

function escapeCsv(value) {
  const text = String(value ?? '')
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

export function formatCardCoverageCsv(rows) {
  const lines = [
    CSV_COLUMNS.join(','),
    ...rows.map((row) => CSV_COLUMNS.map((column) => escapeCsv(row[column])).join(',')),
  ]
  return `${lines.join('\r\n')}\r\n`
}

export function parseCardCoverageCsv(csvText) {
  const content = csvText.startsWith('\uFEFF') ? csvText.slice(1) : csvText
  const records = []
  let record = []
  let field = ''
  let quoted = false
  let closedQuote = false

  for (let index = 0; index < content.length; index += 1) {
    const character = content[index]
    if (quoted) {
      if (character === '"' && content[index + 1] === '"') {
        field += '"'
        index += 1
      } else if (character === '"') {
        quoted = false
        closedQuote = true
      } else {
        field += character
      }
      continue
    }

    if (character === '"') {
      if (field.length !== 0 || closedQuote) {
        throw new Error('The card coverage ledger contains invalid CSV quoting.')
      }
      quoted = true
    } else if (character === ',') {
      record.push(field)
      field = ''
      closedQuote = false
    } else if (character === '\r' || character === '\n') {
      if (character === '\r' && content[index + 1] === '\n') index += 1
      record.push(field)
      records.push(record)
      record = []
      field = ''
      closedQuote = false
    } else if (!closedQuote) {
      field += character
    } else {
      throw new Error('The card coverage ledger contains invalid CSV quoting.')
    }
  }

  if (quoted) throw new Error('The card coverage ledger contains an unterminated quoted field.')
  if (record.length > 0 || field.length > 0) {
    record.push(field)
    records.push(record)
  }

  const [header, ...data] = records
  if (!header || header.length !== CSV_COLUMNS.length
    || header.some((column, index) => column !== CSV_COLUMNS[index])) {
    throw new Error('The card coverage ledger has an unexpected header.')
  }
  return data.map((values, index) => {
    if (values.length !== CSV_COLUMNS.length) {
      throw new Error(`Card coverage ledger row ${index + 2} has an unexpected number of columns.`)
    }
    return Object.fromEntries(CSV_COLUMNS.map((column, columnIndex) => [column, values[columnIndex]]))
  })
}

export async function seedCardCoverageLedger(
  catalogPath = process.env.CARD_DATABASE_PATH ?? DEFAULT_CATALOG_PATH,
  ledgerPath = LEDGER_PATH,
) {
  if (existsSync(ledgerPath)) {
    throw new Error(`Refusing to overwrite the existing coverage ledger: ${ledgerPath}`)
  }

  const database = await openReadOnlySqlite(catalogPath)
  try {
    const rows = buildCardCoverageRows(database)
    if (rows.length === 0) throw new Error(`The card catalog contains no Oracle-text cards: ${catalogPath}`)
    const csv = formatCardCoverageCsv(rows)
    const hash = createHash('sha256').update(csv).digest('hex')
    writeFileSync(ledgerPath, csv, { encoding: 'utf8', flag: 'wx' })
    console.log(`Seeded ${rows.length} card names in ${ledgerPath} (SHA-256 ${hash}).`)
  } finally {
    database.close()
  }
}

export async function reconcileCardCoverageLedger(
  catalogPath = process.env.CARD_DATABASE_PATH ?? DEFAULT_CATALOG_PATH,
  ledgerPath = LEDGER_PATH,
) {
  if (!existsSync(ledgerPath)) {
    throw new Error(`Cannot reconcile a missing coverage ledger: ${ledgerPath}`)
  }

  const database = await openReadOnlySqlite(catalogPath)
  try {
    const existingRows = parseCardCoverageCsv(readFileSync(ledgerPath, 'utf8'))
    const currentRows = buildCardCoverageRows(database)
    if (currentRows.length === 0) {
      throw new Error(`The card catalog contains no Commander-legal Oracle-text cards: ${catalogPath}`)
    }
    const rows = reconcileCardCoverageRows(existingRows, currentRows)
    writeFileSync(ledgerPath, formatCardCoverageCsv(rows), { encoding: 'utf8' })
    const hash = createHash('sha256').update(formatCardCoverageCsv(rows)).digest('hex')
    console.log(`Reconciled ${rows.length} tracked names in ${ledgerPath} (SHA-256 ${hash}).`)
  } finally {
    database.close()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const argv = process.argv.slice(2)
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(`Usage: node scripts/seed-card-coverage-ledger.mjs [options]
  (default)               Seed a new docs/card-coverage-ledger.csv from the local catalog
  --commander-reconcile   Reconcile an existing coverage ledger against the local catalog
  --help, -h              Show this help message`)
  } else if (argv.includes('--commander-reconcile')) {
    await reconcileCardCoverageLedger()
  } else {
    await seedCardCoverageLedger()
  }
}
