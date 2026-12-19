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

function loadNameTypeCache() {
  if (nameTypeCache) return nameTypeCache
  const map = new Map()
  try {
    const db = new DatabaseSync(DEFAULT_DB_PATH, { readOnly: true, timeout: 5000 })
    try {
      const rows = db.prepare('SELECT name, type_line FROM cards').all()
      for (const row of rows) {
        const name = String(row.name ?? '')
        const typeLine = String(row.type_line ?? '')
        if (!name) continue
        const key = name.toLocaleLowerCase('en')
        if (!map.has(key)) map.set(key, { name, typeLine })
        const front = name.split(' // ')[0]
        const frontKey = front.toLocaleLowerCase('en')
        if (front && !map.has(frontKey)) map.set(frontKey, { name: front, typeLine: typeLine.split(' // ')[0] })
      }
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
