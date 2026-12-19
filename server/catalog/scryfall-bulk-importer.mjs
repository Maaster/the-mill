import { createGunzip } from 'node:zlib'
import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'
import { existsSync, mkdirSync, renameSync, unlinkSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { SCRYFALL_USER_AGENT } from '../version.mjs'
import { cardValues, createSchema, writeSchemaVersion } from './card-hydration.mjs'

export async function runScryfallBulkImport({
  databasePath,
  isInMemory,
  fetchImpl,
  getDb,
  getCardCount,
  closeDb,
  bindDatabase,
  openReadOnlyHandle,
  clearCaches,
  onProgress = () => {},
  replaceExisting = false,
  onComplete,
}) {
  const previousCount = getCardCount()
  if (!replaceExisting && previousCount > 0) throw new Error('The card catalog has already been imported.')
  const trackChanges = replaceExisting && previousCount > 0
  const previousCards = trackChanges ? new Map() : null
  if (previousCards) {
    const rows = getDb().prepare('SELECT id, image_updated_at, image_url, back_image_url FROM cards').all()
    for (const row of rows) {
      if (typeof row.id === 'string') {
        previousCards.set(row.id, {
          imageUpdatedAt: typeof row.image_updated_at === 'string' && row.image_updated_at ? row.image_updated_at : null,
          imageUrl: typeof row.image_url === 'string' ? row.image_url : null,
          backImageUrl: typeof row.back_image_url === 'string' ? row.back_image_url : null,
        })
      }
    }
  }
  const addedCardIds = []
  const updatedImageCardIds = []
  let tmpPath = null
  let nextDatabase = null
  let inTransaction = false
  let importedCount = 0

  try {
    const manifestResponse = await fetchImpl('https://api.scryfall.com/bulk-data', {
      headers: { Accept: 'application/json', 'User-Agent': SCRYFALL_USER_AGENT },
    })
    if (!manifestResponse.ok) throw new Error('Scryfall could not provide its bulk-data manifest.')
    const manifest = await manifestResponse.json()
    const defaultCards = manifest.data?.find((entry) => entry.type === 'default_cards')
    const downloadUri = defaultCards?.jsonl_download_uri ?? defaultCards?.download_uri
    if (!downloadUri) throw new Error('Scryfall did not list the default card data file.')

    const downloadResponse = await fetchImpl(downloadUri, {
      headers: { Accept: 'application/json', 'User-Agent': SCRYFALL_USER_AGENT },
    })
    if (!downloadResponse.ok || !downloadResponse.body) throw new Error('Scryfall could not provide the card data file.')

    if (isInMemory) {
      nextDatabase = new DatabaseSync(':memory:')
    } else {
      mkdirSync(dirname(databasePath), { recursive: true })
      tmpPath = `${databasePath}.${process.pid}.tmp`
      if (existsSync(tmpPath)) unlinkSync(tmpPath)
      nextDatabase = new DatabaseSync(tmpPath)
      nextDatabase.exec('PRAGMA journal_mode = MEMORY; PRAGMA synchronous = OFF;')
    }
    createSchema(nextDatabase)
    nextDatabase.exec('BEGIN IMMEDIATE')
    inTransaction = true

    const insertCard = nextDatabase.prepare(`
      INSERT OR IGNORE INTO cards (
        id, name, type_line, scryfall_uri, image_url, back_image_url, cmc, mana_cost,
        colors, keywords, keyword_values, keyword_costs, loyalty, defense, oracle_text, power, toughness, produced_mana,
        set_code, games, rarity, legalities, card_faces, all_parts, released_at, image_updated_at
      ) VALUES (${Array(26).fill('?').join(', ')})
    `)
    const insertName = nextDatabase.prepare('INSERT OR IGNORE INTO card_names (name_key, card_id) VALUES (?, ?)')

    const input = Readable.fromWeb(downloadResponse.body).pipe(createGunzip())
    const lines = createInterface({ input, crlfDelay: Infinity })
    const seenAdded = previousCards ? new Set() : null
    const seenUpdatedImages = previousCards ? new Set() : null
    for await (const line of lines) {
      if (!line) continue
      const card = JSON.parse(line)
      if (card.lang !== 'en' || !card.games?.includes('paper')) continue
      if (!card.id || !card.name || !card.type_line || !card.scryfall_uri || !card.set || !card.rarity) continue

      const values = cardValues(card)
      insertCard.run(...values)
      if (previousCards) {
        const prev = previousCards.get(card.id)
        if (!prev) {
          if (!seenAdded.has(card.id)) {
            seenAdded.add(card.id)
            addedCardIds.push(card.id)
          }
        } else if (!seenUpdatedImages.has(card.id)) {
          const nextImageUpdatedAt = typeof card.image_updated_at === 'string' && card.image_updated_at
            ? card.image_updated_at
            : null
          const nextImageUrl = typeof values[4] === 'string' ? values[4] : null
          const nextBackImageUrl = typeof values[5] === 'string' ? values[5] : null
          const imageChanged = (prev.imageUpdatedAt && nextImageUpdatedAt && prev.imageUpdatedAt !== nextImageUpdatedAt)
            || (!prev.imageUpdatedAt && nextImageUpdatedAt && (nextImageUrl !== prev.imageUrl || nextBackImageUrl !== prev.backImageUrl))
            || (!nextImageUpdatedAt && (nextImageUrl !== prev.imageUrl || nextBackImageUrl !== prev.backImageUrl))
          if (imageChanged) {
            seenUpdatedImages.add(card.id)
            updatedImageCardIds.push(card.id)
          }
        }
      }
      const faceNames = (card.card_faces ?? []).map((face) => face.name).filter(Boolean)
      for (const name of new Set([card.name, ...faceNames])) {
        insertName.run(name.toLocaleLowerCase('en'), card.id)
      }
      importedCount += 1
      if (importedCount % 1000 === 0) onProgress(importedCount)
    }

    if (importedCount === 0) throw new Error('Scryfall returned no English paper cards.')
    nextDatabase.prepare("INSERT OR REPLACE INTO metadata (key, value) VALUES ('imported_at', ?)").run(
      new Date().toISOString(),
    )
    writeSchemaVersion(nextDatabase)
    nextDatabase.exec('COMMIT')
    inTransaction = false

    if (isInMemory) {
      closeDb()
      bindDatabase(nextDatabase)
      nextDatabase = null
    } else {
      nextDatabase.close()
      nextDatabase = null
      // Close active read-only handle before atomic swap so Windows does not
      // reject `renameSync` with EPERM/EBUSY on an open file descriptor.
      closeDb()
      renameSync(tmpPath, databasePath)
      tmpPath = null
      openReadOnlyHandle()
    }
    clearCaches()
    if (typeof onComplete === 'function') onComplete({ importedCount, addedCardIds, updatedImageCardIds })
    return importedCount
  } catch (error) {
    if (nextDatabase) {
      if (inTransaction) {
        try { nextDatabase.exec('ROLLBACK') } catch {}
      }
      try { nextDatabase.close() } catch {}
    }
    if (tmpPath) {
      try { if (existsSync(tmpPath)) unlinkSync(tmpPath) } catch {}
    }
    if (!isInMemory && !getDb() && existsSync(databasePath)) {
      try { openReadOnlyHandle() } catch {}
    }
    throw error
  }
}
