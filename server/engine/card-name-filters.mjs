// A10: Local-catalog card name filtering for `chooseName` (`cardNameFilter`)
// and entry choices (`Infinite Obliteration`, `Dispossess`, `Necromentia`,
// `Council of the Absolute`).

import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

const projectRoot = (() => {
  try { return resolve(dirname(fileURLToPath(import.meta.url)), '../..') } catch { return process.cwd() }
})()
const DEFAULT_DB_PATH = resolve(projectRoot, 'data/cards.sqlite')

let nameTypeCache = null

export function buildNameTypeCacheFromRows(rows) {
  const map = new Map()
  const usable = []
  for (const row of rows) {
    const name = String(row?.name ?? '').trim()
    const typeLine = String(row?.type_line ?? '').trim()
    if (!name || !typeLine) continue
    if (
      typeLine === 'Card'
      || /^Card\s*\/\//i.test(typeLine)
      || /^Token\b/i.test(typeLine)
      || /^Emblem\b/i.test(typeLine)
    ) {
      continue
    }
    usable.push({ name, typeLine })
  }
  for (const { name, typeLine } of usable) {
    const key = name.toLocaleLowerCase('en')
    if (!map.has(key)) map.set(key, { name, typeLine })
  }
  for (const { name, typeLine } of usable) {
    if (!name.includes(' // ')) continue
    const front = name.split(' // ')[0]?.trim() ?? ''
    const frontType = typeLine.split(' // ')[0]?.trim() ?? ''
    if (!front || !frontType || frontType === 'Card' || /^Token\b/i.test(frontType)) continue
    const frontKey = front.toLocaleLowerCase('en')
    if (!map.has(frontKey)) map.set(frontKey, { name: front, typeLine: frontType })
  }
  return map
}

function loadNameTypeCache() {
  if (nameTypeCache) return nameTypeCache
  let map = new Map()
  try {
    const db = new DatabaseSync(DEFAULT_DB_PATH, { readOnly: true, timeout: 5000 })
    try {
      const rows = db.prepare(`
        SELECT name, type_line FROM cards
        WHERE type_line != 'Card'
          AND type_line NOT LIKE 'Card //%'
          AND type_line NOT LIKE 'Token%'
          AND type_line NOT LIKE 'Emblem%'
        ORDER BY CASE
          WHEN legalities LIKE '%"legal"%' OR legalities LIKE '%"restricted"%' OR legalities LIKE '%"banned"%' THEN 0
          ELSE 1
        END
      `).all()
      map = buildNameTypeCacheFromRows(rows)
    } finally {
      db.close()
    }
  } catch {
    // If sqlite is unavailable in a minimal test environment, leave empty and fail gracefully.
  }
  nameTypeCache = map
  return map
}

export const CARD_NAME_FILTERS = Object.freeze([
  'creature',
  'artifact',
  'noncreatureNonland',
  'nonBasicLand',
  // A12: "a nonartifact, nonland card name" (Lost Legacy).
  'nonartifactNonland',
  // P6.4F: "a nonbasic land card name" (Alpine Moon).
  'nonbasicLandCard',
])

export function validateFilteredCardName(rawName, filterKind) {
  if (typeof rawName !== 'string' || !rawName.trim()) {
    return { ok: false, error: 'Choose a valid card name.' }
  }
  const cache = loadNameTypeCache()
  const entry = cache.get(rawName.trim().toLocaleLowerCase('en'))
  if (!entry) {
    return { ok: false, error: 'Choose the exact name of a card in the local card catalog.' }
  }
  const typeLine = entry.typeLine
  const isCreature = /\bCreature\b/i.test(typeLine)
  const isArtifact = /\bArtifact\b/i.test(typeLine)
  const isLand = /\bLand\b/i.test(typeLine)
  const isBasicLand = /\bBasic\b/i.test(typeLine) && isLand

  if (filterKind === 'creature' && !isCreature) {
    return { ok: false, error: 'Choose the name of a creature card.' }
  }
  if (filterKind === 'artifact' && !isArtifact) {
    return { ok: false, error: 'Choose the name of an artifact card.' }
  }
  if (filterKind === 'noncreatureNonland' && (isCreature || isLand)) {
    return { ok: false, error: 'Choose the name of a noncreature, nonland card.' }
  }
  if (filterKind === 'nonartifactNonland' && (isArtifact || isLand)) {
    return { ok: false, error: 'Choose the name of a nonartifact, nonland card.' }
  }
  if (filterKind === 'nonBasicLand' && isBasicLand) {
    return { ok: false, error: 'Choose a card name other than a basic land card name.' }
  }
  if (filterKind === 'nonbasicLandCard' && (!isLand || isBasicLand)) {
    return { ok: false, error: 'Choose the name of a nonbasic land card.' }
  }
  return { ok: true, name: entry.name }
}
