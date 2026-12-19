// Read-only SQLite helper backed by Node's built-in `node:sqlite` (`DatabaseSync`).

import { closeSync, existsSync, openSync, readFileSync, readSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { gunzipSync } from 'node:zlib'

const SQLITE_HEADER = 'SQLite format 3\0'

function isValidSqliteFile(filePath) {
  if (!existsSync(filePath)) return false
  try {
    const stat = statSync(filePath)
    if (stat.size < 1024 * 1024) return false
    const fd = openSync(filePath, 'r')
    try {
      const header = Buffer.alloc(16)
      readSync(fd, header, 0, 16, 0)
      return header.toString('utf8') === SQLITE_HEADER
    } finally {
      closeSync(fd)
    }
  } catch {
    return false
  }
}

// Unpacks plain-Git `data/cards.sqlite.gz` into `data/cards.sqlite` when
// missing or stale, avoiding Git LFS bandwidth on CI and cloud clones.
export function ensureCardCatalogSync(databasePath) {
  const targetPath = resolve(databasePath)
  const gzPath = `${targetPath}.gz`
  if (!existsSync(gzPath)) return false
  if (isValidSqliteFile(targetPath)) {
    try {
      if (statSync(targetPath).mtimeMs >= statSync(gzPath).mtimeMs) return false
    } catch {
      return false
    }
  }
  const tmpPath = `${targetPath}.${process.pid}.tmp`
  try {
    writeFileSync(tmpPath, gunzipSync(readFileSync(gzPath)))
    renameSync(tmpPath, targetPath)
    return true
  } catch (error) {
    try { if (existsSync(tmpPath)) unlinkSync(tmpPath) } catch {}
    if (isValidSqliteFile(targetPath)) return false
    throw error
  }
}

export async function openReadOnlySqlite(databasePath) {
  ensureCardCatalogSync(databasePath)
  return new DatabaseSync(databasePath, { readOnly: true, timeout: 5000 })
}
