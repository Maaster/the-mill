// Postinstall / CLI bootstrapper for local external rules & catalog data:
//   1. If a local `data/cards.sqlite.gz` cache exists, unpacks it into `data/cards.sqlite`
//      and runs any pending SQLite schema migration.
//   2. If `data/cards.sqlite` is still missing or empty (fresh clone without bundled WOTC
//      data), downloads English paper cards directly from Scryfall bulk data.
//   3. If `docs/reference/MagicCompRules.txt` is missing locally, downloads the pinned
//      Magic Comprehensive Rules text referenced by `docs/reference/cr-metadata.json`.
//
// Set `SKIP_DATA_BOOTSTRAP=1` (used during `docker build`) to skip network bootstrap so
// published container images never bundle WOTC card text or rulebooks.

import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { ensureCompRulesFile } from '../server/bootstrap-external-data.mjs'
import { createCardCatalog } from '../server/card-catalog.mjs'
import {
  CARD_CATALOG_SCHEMA_VERSION,
  getSchemaVersion,
  hasRequiredCardColumns,
  migrateCardCatalogData,
  writeSchemaVersion,
} from '../server/catalog/card-hydration.mjs'
import { ensureCardCatalogSync } from '../server/sqlite-compat.mjs'

if (process.env.SKIP_DATA_BOOTSTRAP === '1') {
  process.exit(0)
}

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const dbPath = join(rootDir, 'data', 'cards.sqlite')
const crPath = join(rootDir, 'docs', 'reference', 'MagicCompRules.txt')
const crMetaPath = join(rootDir, 'docs', 'reference', 'cr-metadata.json')

if (ensureCardCatalogSync(dbPath)) {
  console.log('Unpacked data/cards.sqlite from local data/cards.sqlite.gz cache')
}

let existingCardCount = 0
if (existsSync(dbPath)) {
  const probeDb = new DatabaseSync(dbPath, { readOnly: true, timeout: 5000 })
  let needsMigration = false
  try {
    needsMigration = getSchemaVersion(probeDb) !== CARD_CATALOG_SCHEMA_VERSION || !hasRequiredCardColumns(probeDb)
    if (!needsMigration) {
      const countRow = probeDb.prepare('SELECT COUNT(*) AS total FROM cards').get()
      existingCardCount = Number(countRow?.total ?? 0)
    }
  } catch {
    needsMigration = true
  } finally {
    probeDb.close()
  }
  if (needsMigration) {
    const migrationDb = new DatabaseSync(dbPath, { timeout: 5000 })
    let inTransaction = false
    try {
      migrationDb.exec('BEGIN IMMEDIATE')
      inTransaction = true
      migrateCardCatalogData(migrationDb)
      writeSchemaVersion(migrationDb)
      migrationDb.exec('COMMIT')
      inTransaction = false
      const countRow = migrationDb.prepare('SELECT COUNT(*) AS total FROM cards').get()
      existingCardCount = Number(countRow?.total ?? 0)
      console.log(`Migrated data/cards.sqlite to schema_version ${CARD_CATALOG_SCHEMA_VERSION}`)
    } catch (error) {
      if (inTransaction) {
        try { migrationDb.exec('ROLLBACK') } catch {}
      }
      throw error
    } finally {
      migrationDb.close()
    }
  }
}

if (existingCardCount === 0) {
  console.log('Local data/cards.sqlite not found; bootstrapping English paper card catalog from Scryfall bulk data...')
  const catalog = await createCardCatalog(dbPath)
  let lastLogged = 0
  try {
    const total = await catalog.importAll((count) => {
      if (count - lastLogged >= 20000) {
        lastLogged = count
        console.log(`  imported ${count.toLocaleString('en-US')} cards...`)
      }
    })
    console.log(`Bootstrapped ${total.toLocaleString('en-US')} cards into data/cards.sqlite.`)
  } finally {
    catalog.close?.()
  }
}

if (!existsSync(crPath)) {
  console.log('Local docs/reference/MagicCompRules.txt not found; downloading Comprehensive Rules...')
  const result = await ensureCompRulesFile({ crPath, metadataPath: crMetaPath })
  if (result.downloaded) {
    console.log(`Downloaded Comprehensive Rules to docs/reference/MagicCompRules.txt (${result.sourceUrl}).`)
  }
}
