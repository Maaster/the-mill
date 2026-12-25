import { existsSync, mkdirSync, statSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { dirname } from 'node:path'
import { ensureCardCatalogSync } from './sqlite-compat.mjs'
import { normalizeImageVersion, parseCardImageUrl, toUpstreamCardImageUrl } from './decks/card-images.mjs'
import {
  CARD_CATALOG_SCHEMA_VERSION,
  CARD_SELECT,
  COUNTER_MARKER_CARDS,
  compareReleasedAtAsc,
  createSchema,
  extractCollectorNumber,
  formatTokenCard,
  getCandidateNameKeys,
  getSchemaVersion,
  getScryfallImageUrl,
  getStoredCard,
  hasRequiredCardColumns,
  isCounterMarkerCardId,
  isSupplementalCardType,
  migrateCardCatalogData,
  parseJsonSafe,
  selectPrintingRow,
  writeSchemaVersion,
} from './catalog/card-hydration.mjs'
import { runScryfallBulkImport } from './catalog/scryfall-bulk-importer.mjs'

export {
  CARD_CATALOG_SCHEMA_VERSION,
  extractCollectorNumber,
  getScryfallImageUrl,
  isCounterMarkerCardId,
  isSupplementalCardType,
}

function prepareCatalogStatements(database) {
  return {
    byId: database.prepare(`SELECT ${CARD_SELECT} FROM cards WHERE cards.id = ?`),
    allByName: database.prepare(`
      SELECT ${CARD_SELECT}, cards.legalities FROM cards
      JOIN card_names ON card_names.card_id = cards.id
      WHERE card_names.name_key = ?
      ORDER BY cards.released_at DESC, cards.id
    `),
    bySet: database.prepare(`SELECT ${CARD_SELECT}, cards.legalities FROM cards WHERE LOWER(cards.set_code) = ?`),
    cardCount: database.prepare('SELECT COUNT(*) AS total FROM cards'),
    imageCount: database.prepare('SELECT COUNT(image_url) + COUNT(back_image_url) AS total FROM cards'),
    creatureTypes: database.prepare(`
      SELECT type_line, card_faces FROM cards
      WHERE type_line LIKE '%Creature%' OR card_faces LIKE '%Creature%'
    `),
    nameFragment: database.prepare(`
      SELECT ${CARD_SELECT} FROM cards
      JOIN card_names ON card_names.card_id = cards.id
      WHERE card_names.name_key LIKE ? ESCAPE '\\'
      ORDER BY cards.name COLLATE NOCASE, cards.released_at DESC, cards.id
      LIMIT 150
    `),
    supplemental: database.prepare(`
      SELECT ${CARD_SELECT} FROM cards
      WHERE type_line LIKE '%Conspiracy%'
        OR type_line LIKE '%Dungeon%'
        OR type_line LIKE '%Phenomenon%'
        OR type_line = 'Plane'
        OR type_line LIKE 'Plane %'
        OR type_line LIKE '% Plane %'
        OR type_line LIKE '%Scheme%'
        OR type_line LIKE '%Vanguard%'
        OR cards.id IN (?, ?, ?)
      ORDER BY name COLLATE NOCASE, released_at DESC, id
    `),
    byType: database.prepare(`
      SELECT ${CARD_SELECT} FROM cards
      WHERE type_line LIKE ?
      ORDER BY name COLLATE NOCASE, released_at DESC, id
    `),
    planar: database.prepare(`
      SELECT ${CARD_SELECT} FROM cards
      WHERE (type_line LIKE '%Plane —%' OR type_line = 'Plane' OR type_line LIKE '%Phenomenon%')
        AND LOWER(COALESCE(set_code, '')) NOT IN ('ounk', 'unk', 'cmb1', 'cmb2', 'pssc')
      ORDER BY name COLLATE NOCASE, released_at DESC, id
    `),
  }
}

// Unified SQLite card catalog backed by Node's built-in `node:sqlite` (`DatabaseSync`).
// Opens existing database files with `{ readOnly: true }` during normal gameplay so
// FUSE/shfs shares never encounter WAL `-shm` locking issues and boot uses near-zero RAM.
async function createSqliteCardCatalog(databasePath, { readOnlyOnly = false, fetchImpl = fetch } = {}) {
  const isInMemory = databasePath === ':memory:'
  if (!isInMemory) ensureCardCatalogSync(databasePath)

  let db = null
  let stmts = null

  function bindDatabase(nextDb) {
    db = nextDb
    stmts = prepareCatalogStatements(nextDb)
  }

  function closeDb() {
    if (!db) return
    try {
      db.close()
    } finally {
      db = null
      stmts = null
    }
  }

  function openReadOnlyHandle() {
    bindDatabase(new DatabaseSync(databasePath, { readOnly: true, timeout: 5000 }))
  }

  if (isInMemory) {
    const memoryDb = new DatabaseSync(':memory:', { timeout: 5000 })
    createSchema(memoryDb)
    writeSchemaVersion(memoryDb)
    bindDatabase(memoryDb)
  } else if (readOnlyOnly) {
    openReadOnlyHandle()
  } else if (!existsSync(databasePath) || statSync(databasePath).size === 0) {
    mkdirSync(dirname(databasePath), { recursive: true })
    const initDb = new DatabaseSync(databasePath, { timeout: 5000 })
    try {
      createSchema(initDb)
      writeSchemaVersion(initDb)
    } finally {
      initDb.close()
    }
    openReadOnlyHandle()
  } else {
    const probeDb = new DatabaseSync(databasePath, { readOnly: true, timeout: 5000 })
    let needsMigration = false
    try {
      needsMigration = getSchemaVersion(probeDb) !== CARD_CATALOG_SCHEMA_VERSION || !hasRequiredCardColumns(probeDb)
    } catch (error) {
      probeDb.close()
      throw error
    }
    if (needsMigration) {
      probeDb.close()
      const migrationDb = new DatabaseSync(databasePath, { timeout: 5000 })
      let inTransaction = false
      try {
        migrationDb.exec('BEGIN IMMEDIATE')
        inTransaction = true
        if (getSchemaVersion(migrationDb) !== CARD_CATALOG_SCHEMA_VERSION || !hasRequiredCardColumns(migrationDb)) {
          migrateCardCatalogData(migrationDb)
          writeSchemaVersion(migrationDb)
        }
        migrationDb.exec('COMMIT')
        inTransaction = false
      } catch (error) {
        if (inTransaction) {
          try { migrationDb.exec('ROLLBACK') } catch {}
        }
        throw error
      } finally {
        migrationDb.close()
      }
      openReadOnlyHandle()
    } else {
      try {
        bindDatabase(probeDb)
      } catch (error) {
        probeDb.close()
        throw error
      }
    }
  }

  const tokenCache = new Map()
  let imageCountCache = null
  let creatureTypesCache

  const defaultTokenImageCache = new Map()

  function clearCaches() {
    tokenCache.clear()
    defaultTokenImageCache.clear()
    imageCountCache = null
    creatureTypesCache = undefined
  }

  const lookupToken = (part) => {
    let cached = tokenCache.get(part.id)
    if (cached === undefined) {
      const tokenRow = stmts.byId.get(part.id)
      cached = formatTokenCard(tokenRow ? getStoredCard(tokenRow) : undefined, part)
      tokenCache.set(part.id, cached)
    }
    return { ...cached }
  }

  const hydrate = (row) => {
    if (!row) return undefined
    const card = getStoredCard(row)
    card.tokens = card.all_parts
      .filter((part) => part.component === 'token' || /^Emblem(?:\s|$)/i.test(part.type_line))
      .map(lookupToken)
    return card
  }

  const commanderRank = (legalities) => {
    const leg = parseJsonSafe(legalities, {})
    return leg.commander === 'legal' ? 0 : leg.commander === 'restricted' ? 1 : leg.commander === 'banned' ? 2 : 3
  }
  const isPlayable = (legalities) => typeof legalities === 'string' && /"(?:legal|restricted|banned)"/.test(legalities)

  function getCardCount() {
    const row = stmts.cardCount.get()
    return Number(row?.total ?? 0)
  }

  function getImageCount() {
    if (typeof imageCountCache === 'number') return imageCountCache
    const row = stmts.imageCount.get()
    imageCountCache = Number(row?.total ?? 0)
    return imageCountCache
  }

  function listCardImages({ setCodes = [], cardIds = [] } = {}) {
    const normalizedSets = Array.isArray(setCodes)
      ? [...new Set(setCodes.map((code) => String(code ?? '').trim().toLowerCase()).filter(Boolean))].slice(0, 500)
      : []
    const normalizedIds = Array.isArray(cardIds)
      ? [...new Set(cardIds.map((id) => String(id ?? '').trim().toLowerCase()).filter(Boolean))]
      : []
    const idSet = normalizedIds.length > 0 ? new Set(normalizedIds) : null
    let rows
    if (normalizedIds.length > 0 && normalizedIds.length <= 500 && normalizedSets.length === 0) {
      rows = db.prepare(`
        SELECT id, set_code, image_url, back_image_url, image_updated_at FROM cards
        WHERE LOWER(id) IN (${normalizedIds.map(() => '?').join(', ')})
          AND (image_url IS NOT NULL OR back_image_url IS NOT NULL)
        ORDER BY released_at DESC, id
      `).all(...normalizedIds)
    } else if (normalizedSets.length > 0) {
      rows = db.prepare(`
        SELECT id, set_code, image_url, back_image_url, image_updated_at FROM cards
        WHERE LOWER(set_code) IN (${normalizedSets.map(() => '?').join(', ')})
          AND (image_url IS NOT NULL OR back_image_url IS NOT NULL)
        ORDER BY released_at DESC, id
      `).all(...normalizedSets)
    } else {
      rows = db.prepare(`
        SELECT id, set_code, image_url, back_image_url, image_updated_at FROM cards
        WHERE image_url IS NOT NULL OR back_image_url IS NOT NULL
        ORDER BY released_at DESC, id
      `).all()
    }
    const entries = []
    for (const row of rows) {
      if (idSet && !idSet.has(String(row.id ?? '').toLowerCase())) continue
      for (const rawUrl of [row.image_url, row.back_image_url]) {
        if (!rawUrl) continue
        const descriptor = parseCardImageUrl(rawUrl)
        if (!descriptor) continue
        entries.push({
          id: descriptor.id,
          setCode: String(row.set_code ?? '').toLowerCase(),
          face: descriptor.face,
          url: toUpstreamCardImageUrl(descriptor),
          version: normalizeImageVersion(row.image_updated_at, descriptor.version),
        })
      }
    }
    return entries
  }

  function getStatus() {
    const count = getCardCount()
    let importedAt = null
    try {
      const metaRow = db.prepare("SELECT value FROM metadata WHERE key = 'imported_at'").get()
      importedAt = typeof metaRow?.value === 'string' ? metaRow.value : null
    } catch {
      importedAt = null
    }
    return { ready: count > 0, cardCount: count, importedAt }
  }

  function getCreatureTypes() {
    if (creatureTypesCache) return [...creatureTypesCache]
    const creatureTypes = new Map()
    const addCreatureTypes = (typeLine) => {
      if (typeof typeLine !== 'string') return
      const [cardTypes, subtypeLine = ''] = typeLine.split(/\s+[—-]\s+/, 2)
      if (!/\bCreature\b/i.test(cardTypes)) return
      const subtypes = subtypeLine.split(/\s+/).filter(Boolean)
      for (let index = 0; index < subtypes.length; index += 1) {
        const subtype = subtypes[index]
        if (subtype.toLocaleLowerCase('en') === 'time'
          && subtypes[index + 1]?.toLocaleLowerCase('en') === 'lord') {
          creatureTypes.set('time lord', 'Time Lord')
          index += 1
        } else {
          creatureTypes.set(subtype.toLocaleLowerCase('en'), subtype)
        }
      }
    }
    for (const row of stmts.creatureTypes.all()) {
      addCreatureTypes(row.type_line)
      for (const face of parseJsonSafe(row.card_faces, [])) addCreatureTypes(face.type_line)
    }
    creatureTypesCache = [...creatureTypes.values()].sort((a, b) => a.localeCompare(b, 'en'))
    return [...creatureTypesCache]
  }

  function findCardById(id) {
    return hydrate(stmts.byId.get(id))
  }

  function findCardsByIds(ids) {
    const byId = new Map()
    const chunkSize = 500
    for (let i = 0; i < ids.length; i += chunkSize) {
      const chunk = ids.slice(i, i + chunkSize)
      const stmt = db.prepare(`SELECT ${CARD_SELECT} FROM cards WHERE cards.id IN (${chunk.map(() => '?').join(', ')})`)
      for (const row of stmt.all(...chunk)) byId.set(row.id, row)
    }
    return ids.map((id) => hydrate(byId.get(id)))
  }

  function findCardByName(name) {
    return hydrate(stmts.allByName.all(String(name ?? '').trim().toLocaleLowerCase('en'))[0])
  }

  function findCardsByExactName(name) {
    const key = String(name ?? '').trim().toLocaleLowerCase('en')
    if (!key) return []
    const rows = stmts.allByName.all(key)
    rows.sort((a, b) => {
      const aExact = String(a.name ?? '').toLocaleLowerCase('en') === key ? 0 : 1
      const bExact = String(b.name ?? '').toLocaleLowerCase('en') === key ? 0 : 1
      if (aExact !== bExact) return aExact - bExact
      const aDate = typeof a.released_at === 'string' ? a.released_at : ''
      const bDate = typeof b.released_at === 'string' ? b.released_at : ''
      return aDate > bDate ? -1 : aDate < bDate ? 1 : String(a.id).localeCompare(String(b.id))
    })
    const seenIds = new Set()
    const cards = []
    for (const row of rows) {
      if (!row || seenIds.has(row.id)) continue
      seenIds.add(row.id)
      const card = hydrate(row)
      if (card) cards.push(card)
    }
    return cards
  }

  function findPlayableCardByName(name) {
    const key = String(name ?? '').trim().toLocaleLowerCase('en')
    if (!key) return undefined
    let oldestForKey
    const best = (nameKey, saveFallback = false) => {
      const allRows = stmts.allByName.all(nameKey)
      if (saveFallback && allRows.length) {
        const sortedAll = [...allRows].sort(compareReleasedAtAsc)
        oldestForKey = sortedAll.find((candidate) => String(candidate.name).toLocaleLowerCase('en') === nameKey) ?? sortedAll[0]
      }
      const playable = allRows.filter((row) => isPlayable(row.legalities))
      if (!playable.length) return undefined
      playable.sort((a, b) => commanderRank(a.legalities) - commanderRank(b.legalities) || compareReleasedAtAsc(a, b))
      return playable.find((candidate) => String(candidate.name).toLocaleLowerCase('en') === nameKey) ?? playable[0]
    }
    const row = best(key, true)
      ?? key.split(' // ').slice(0, 4).map((face) => best(face.trim())).find(Boolean)
      ?? oldestForKey
    return hydrate(row)
  }

  function findCardByPrinting(name, set, collectorNumber) {
    const setKey = String(set ?? '').trim().toLocaleLowerCase('en')
    if (!setKey) return undefined
    const cnKey = typeof collectorNumber === 'string' || typeof collectorNumber === 'number'
      ? String(collectorNumber).trim().toLocaleLowerCase('en')
      : ''
    const strippedCnKey = /^0+[1-9]/.test(cnKey) ? cnKey.replace(/^0+/, '') : ''
    const nameKeys = getCandidateNameKeys(name)
    let hadAnyNameMatch = false
    for (const nameKey of nameKeys) {
      const rows = stmts.allByName.all(nameKey)
      if (rows.length > 0) hadAnyNameMatch = true
      const matched = selectPrintingRow(rows, setKey, cnKey, strippedCnKey, nameKey, isPlayable, commanderRank)
      if (matched) return hydrate(matched)
    }
    if (cnKey && !hadAnyNameMatch) {
      const matched = selectPrintingRow(stmts.bySet.all(setKey), setKey, cnKey, strippedCnKey, nameKeys[0] ?? '', isPlayable, commanderRank)
      if (matched) return hydrate(matched)
    }
    return undefined
  }

  function findCardsByNameFragment(fragment) {
    const query = String(fragment ?? '').trim().toLocaleLowerCase('en')
    if (!query) return []
    const escapedQuery = query.replace(/[\\%_]/g, '\\$&')
    const cards = []
    const seenIds = new Set()
    for (const row of stmts.nameFragment.all(`%${escapedQuery}%`)) {
      if (!row || seenIds.has(row.id)) continue
      seenIds.add(row.id)
      const card = hydrate(row)
      if (card) cards.push(card)
    }
    return cards
  }

  function findSupplementalCards() {
    const rows = stmts.supplemental.all(...COUNTER_MARKER_CARDS.map((card) => card.id))
    const cards = []
    const seenNames = new Set()
    for (const row of rows) {
      const card = getStoredCard(row)
      const nameKey = card?.name.toLocaleLowerCase('en')
      const counterMarker = card && COUNTER_MARKER_CARDS.find((marker) => marker.id === card.id)
      if (card && nameKey && !seenNames.has(nameKey) && (isSupplementalCardType(card.type_line) || counterMarker)) {
        seenNames.add(nameKey)
        cards.push({
          id: card.id,
          name: card.name,
          type_line: card.type_line,
          scryfall_uri: card.scryfall_uri,
          imageUrl: getScryfallImageUrl(card.image_uris),
          ...(counterMarker ? { filterType: counterMarker.filterType } : {}),
        })
      }
    }
    return cards.sort((first, second) => first.name.localeCompare(second.name, 'en'))
  }

  function findCardsByType(type) {
    if (type !== 'Attraction' && type !== 'Contraption') return []
    const cards = []
    const seenNames = new Set()
    for (const row of stmts.byType.all(`%— ${type}%`)) {
      const card = getStoredCard(row)
      const subtypes = card?.type_line.split('—')[1]?.split('//')[0] ?? ''
      const nameKey = card?.name.toLocaleLowerCase('en')
      if (!card || !nameKey || seenNames.has(nameKey) || !new RegExp(`\\b${type}\\b`, 'i').test(subtypes)) continue
      seenNames.add(nameKey)
      cards.push({
        id: card.id,
        name: card.name,
        type_line: card.type_line,
        scryfall_uri: card.scryfall_uri,
        imageUrl: getScryfallImageUrl(card.image_uris),
        backImageUrl: getScryfallImageUrl(card.card_faces?.[1]?.image_uris),
        cmc: card.cmc,
        mana_cost: card.mana_cost,
        colors: card.colors,
        oracle_text: card.oracle_text,
        power: card.power,
        toughness: card.toughness,
        all_parts: card.all_parts,
      })
    }
    return cards
  }

  function findPlanarCards() {
    const cards = []
    const seenNames = new Set()
    for (const row of stmts.planar.all()) {
      const card = hydrate(row)
      const nameKey = card?.name?.toLocaleLowerCase('en')
      if (!card || !nameKey || seenNames.has(nameKey)) continue
      if (!/\b(?:Plane|Phenomenon)\b/i.test(String(card.type_line ?? ''))) continue
      if (/\bPlaneswalker\b/i.test(String(card.type_line ?? '')) && !/\bPlane\s*—/i.test(String(card.type_line ?? ''))) continue
      seenNames.add(nameKey)
      cards.push({
        id: card.id,
        name: card.name,
        type_line: card.type_line,
        scryfall_uri: card.scryfall_uri,
        imageUrl: getScryfallImageUrl(card.image_uris),
        cmc: 0,
        colors: [],
        oracle_text: card.oracle_text,
        ...(Array.isArray(card.tokens) && card.tokens.length > 0 ? { tokens: card.tokens } : {}),
      })
    }
    return cards
  }

  function findDefaultTokenImage(tokenSpec) {
    if (!tokenSpec || typeof tokenSpec !== 'object') return ''
    const rawName = String(tokenSpec.name ?? '').trim()
    if (!rawName) return ''
    const nameKey = rawName.toLocaleLowerCase('en')
    const p = tokenSpec.power !== undefined && tokenSpec.power !== null ? String(tokenSpec.power) : ''
    const t = tokenSpec.toughness !== undefined && tokenSpec.toughness !== null ? String(tokenSpec.toughness) : ''
    const colorsKey = Array.isArray(tokenSpec.colors) ? [...tokenSpec.colors].sort().join('') : ''
    const cacheKey = `${nameKey}|${p}/${t}|${colorsKey}`
    if (defaultTokenImageCache.has(cacheKey)) return defaultTokenImageCache.get(cacheKey)

    const rows = stmts.allByName.all(nameKey).filter((row) =>
      row
      && typeof row.image_url === 'string'
      && row.image_url.length > 0
      && /\bToken\b/i.test(String(row.type_line ?? '')),
    )
    if (rows.length === 0) {
      defaultTokenImageCache.set(cacheKey, '')
      return ''
    }
    rows.sort((a, b) => {
      const aExact = String(a.name ?? '').toLocaleLowerCase('en') === nameKey ? 0 : 1
      const bExact = String(b.name ?? '').toLocaleLowerCase('en') === nameKey ? 0 : 1
      if (aExact !== bExact) return aExact - bExact
      return compareReleasedAtAsc(a, b)
    })
    const ptMatches = (p || t)
      ? rows.filter((r) => String(r.power ?? '') === p && String(r.toughness ?? '') === t)
      : rows
    const pool = ptMatches.length > 0 ? ptMatches : rows
    const colorMatches = colorsKey
      ? pool.filter((r) => {
        const parsed = parseJsonSafe(r.colors, [])
        return Array.isArray(parsed) && [...parsed].sort().join('') === colorsKey
      })
      : pool
    const best = (colorMatches.length > 0 ? colorMatches : pool)[0]
    const resolved = best?.image_url ?? ''
    defaultTokenImageCache.set(cacheKey, resolved)
    return resolved
  }

  let importing = false

  async function importAll(onProgress = () => {}, { replaceExisting = false, onComplete } = {}) {
    if (importing) throw new Error('The card catalog import is already running.')
    importing = true
    try {
      return await runScryfallBulkImport({
        databasePath,
        isInMemory,
        fetchImpl,
        getDb: () => db,
        getCardCount,
        closeDb,
        bindDatabase,
        openReadOnlyHandle,
        clearCaches,
        onProgress,
        replaceExisting,
        onComplete,
      })
    } finally {
      importing = false
    }
  }

  const readOnlyApi = {
    findCardById,
    findCardsByIds,
    findCardByName,
    findCardsByExactName,
    findPlayableCardByName,
    findCardByPrinting,
    getStatus,
    getImageCount,
    listCardImages,
    getCreatureTypes,
    findCardsByNameFragment,
    findSupplementalCards,
    findCardsByType,
    findPlanarCards,
    findDefaultTokenImage,
    close: closeDb,
  }

  if (readOnlyOnly) return readOnlyApi

  return {
    ...readOnlyApi,
    importAll,
    isImporting: () => importing,
  }
}

export async function createReadOnlyCardCatalog(databasePath) {
  return createSqliteCardCatalog(databasePath, { readOnlyOnly: true })
}

export async function createCardCatalog(databasePath, { fetchImpl = fetch } = {}) {
  return createSqliteCardCatalog(databasePath, { readOnlyOnly: false, fetchImpl })
}
