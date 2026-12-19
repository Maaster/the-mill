// CLI wrapper for unpacking plain-Git `data/cards.sqlite.gz` into `data/cards.sqlite`
// and ensuring schema_version is stamped in single-process setup before workers spawn.

import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { ensureCardCatalogSync } from '../server/sqlite-compat.mjs'
import {
  CARD_CATALOG_SCHEMA_VERSION,
  getSchemaVersion,
  hasRequiredCardColumns,
  migrateCardCatalogData,
  writeSchemaVersion,
} from '../server/catalog/card-hydration.mjs'

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const dbPath = join(rootDir, 'data', 'cards.sqlite')
if (ensureCardCatalogSync(dbPath)) {
  console.log('Unpacked data/cards.sqlite from data/cards.sqlite.gz')
}

if (existsSync(dbPath)) {
  const probeDb = new DatabaseSync(dbPath, { readOnly: true, timeout: 5000 })
  let needsMigration = false
  try {
    needsMigration = getSchemaVersion(probeDb) !== CARD_CATALOG_SCHEMA_VERSION || !hasRequiredCardColumns(probeDb)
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
