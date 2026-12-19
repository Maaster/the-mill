// Runtime loader for the stored card definitions: every card's unified
// definition (server/engine/card-definition.mjs), keyed by name and Oracle
// profile, written by `npm run cards:generate`
// (scripts/generate-card-definitions.mjs). A shard is read the first time a
// name in it is looked up.

import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getOracleProfileHash } from '../../card-rules/oracle-text-normalization.mjs'
import { surfacesFromDefinition, toUnifiedDefinition } from '../../engine/card-definition.mjs'

// The data folder. (jsdom's URL class isn't Node's, so the module URL is
// converted as a string; without a file URL, from the working directory.)
const DATA = import.meta.url.startsWith('file:')
  ? join(dirname(fileURLToPath(import.meta.url)), 'data')
  : join(process.cwd(), 'server', 'card-scripts', 'generated', 'data')

// The shard a card's name is stored in: its first letter, or `other`.
export function shardOf(name) {
  if (typeof name === 'string' && name.length > 0) {
    const code = name.charCodeAt(0)
    if (code >= 97 && code <= 122) return name[0]
    if (code >= 65 && code <= 90) return String.fromCharCode(code + 32)
    if (code < 128) return 'other'
  }
  const first = String(name).normalize('NFD').charAt(0).toLowerCase()
  return /^[a-z]$/.test(first) ? first : 'other'
}
const SHARDS = new Map()

function shard(name) {
  const key = shardOf(name)
  let entries = SHARDS.get(key)
  if (!entries) {
    const path = join(DATA, `${key}.json`)
    entries = existsSync(path) ? new Map(Object.entries(JSON.parse(readFileSync(path, 'utf8')))) : new Map()
    SHARDS.set(key, entries)
  }
  return entries
}

// The stored definition of this card's name and Oracle profile, or null; for
// a card that isn't in the catalog (a test card), its registered test
// definition. Returns the shared stored object: callers copy what they change.
export function getStoredCardDefinition(card) {
  if (typeof card?.name !== 'string') return null
  return shard(card.name).get(`${card.name}\0${getOracleProfileHash(card)}`)
    ?? registeredDefinition(card)
}

// In test mode (Vitest), deep-freeze cached stored card surfaces so any
// accidental in-place mutation across `isolate: false` workers throws immediately.
const FREEZE_SURFACES_IN_TEST = Boolean(process.env.VITEST)

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value
  Object.freeze(value)
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) deepFreeze(value[i])
  } else {
    for (const key in value) {
      if (Object.prototype.hasOwnProperty.call(value, key)) deepFreeze(value[key])
    }
  }
  return value
}

// A definition's surfaces, once per stored object, for the rules code that
// reads them (shared: callers copy what they change).
const surfacesByDefinition = new WeakMap()
function sharedSurfaces(definition) {
  if (!definition) return null
  let surfaces = surfacesByDefinition.get(definition)
  if (!surfaces) {
    surfaces = surfacesFromDefinition(definition)
    if (FREEZE_SURFACES_IN_TEST) deepFreeze(surfaces)
    surfacesByDefinition.set(definition, surfaces)
  }
  return surfaces
}

// Fast per-card WeakMap cache for single-face catalog hits (keyed by card object
// identity and validated against name + oracle_text so mutations never return stale data).
const singleFaceSurfacesCache = new WeakMap()

export function getStoredCardSurfaces(card) {
  if (!card || typeof card !== 'object' || typeof card.name !== 'string') return null
  const faces = card.card_faces
  if (!Array.isArray(faces) || faces.length === 0) {
    const cached = singleFaceSurfacesCache.get(card)
    if (cached && cached.name === card.name && cached.oracle === card.oracle_text) {
      return cached.surfaces
    }
    const fromShard = shard(card.name).get(`${card.name}\0${getOracleProfileHash(card)}`)
    if (fromShard !== undefined) {
      const surfaces = sharedSurfaces(fromShard)
      singleFaceSurfacesCache.set(card, { name: card.name, oracle: card.oracle_text, surfaces })
      return surfaces
    }
    return sharedSurfaces(registeredDefinition(card))
  }
  return sharedSurfaces(getStoredCardDefinition(card))
}

// Phase 5, step C: cards outside the catalog (the test suite's made-up
// cards and real names with other text) get their definitions explicitly.
// Their entries are keyed by name and every printed field a definition is
// derived from, since test cards with one name differ in more than text.
const PRINTED_FIELDS = ['name', 'type_line', 'cmc', 'mana_cost', 'colors', 'color_identity', 'layout',
  'scryfall_uri', 'keywords', 'keywordValues', 'keywordCosts', 'card_faces', 'oracle_text', 'produced_mana',
  'tokens', 'power', 'toughness', 'loyalty', 'defense', 'isToken']

// The card's printed fields: what a test definition is derived from.
export function printedCardIdentity(card) {
  const identity = {}
  for (const field of PRINTED_FIELDS) {
    if (card?.[field] !== undefined && (field !== 'isToken' || card[field] === true)) identity[field] = card[field]
  }
  return identity
}

// The key of a card's test definition: its name and a hash of its printed fields.
export function testDefinitionKey(card) {
  return `${card.name}\0${createHash('sha256').update(JSON.stringify(printedCardIdentity(card)))
    .digest('hex').slice(0, 32)}`
}

let registeredShardsDir = null
let registeredShards = null
let testDefinitionFallback = null
let testFallbackCache = null
let testDefinitionHitObserver = null

// Register a directory of first-letter JSON shards (`a.json`..`z.json`, `other.json`)
// for test definitions. Idempotent across shared-worker setup re-runs, and loads
// each shard + converts each hit lazily on demand.
export function registerTestCardDefinitionShards(dir) {
  if (registeredShardsDir === dir && registeredShards !== null) return
  registeredShardsDir = dir
  registeredShards = new Map()
}

// Register an optional test-only fallback resolver `(card) => surfaces | null`
// used when a card misses both `generated/data/` and registered test shards.
// Runtime behavior is unchanged when no fallback is registered.
export function registerTestCardDefinitionFallback(resolver) {
  if (testDefinitionFallback === resolver) return
  testDefinitionFallback = typeof resolver === 'function' ? resolver : null
  testFallbackCache = testDefinitionFallback ? new Map() : null
}

// Register an optional test-only observer `(card, defKey, surfaces) => void`
// invoked when a registered test shard entry is hit (used by pruning traces).
export function registerTestCardDefinitionObserver(observer) {
  testDefinitionHitObserver = typeof observer === 'function' ? observer : null
}

function registeredDefinition(card) {
  let defKey = null
  if (registeredShardsDir !== null) {
    const key = shardOf(card.name)
    let shardMap = registeredShards.get(key)
    if (!shardMap) {
      const path = join(registeredShardsDir, `${key}.json`)
      shardMap = existsSync(path)
        ? { raw: JSON.parse(readFileSync(path, 'utf8')), unified: new Map() }
        : { raw: null, unified: new Map() }
      registeredShards.set(key, shardMap)
    }
    if (shardMap.raw) {
      defKey = testDefinitionKey(card)
      if (shardMap.unified.has(defKey)) {
        if (testDefinitionHitObserver) testDefinitionHitObserver(card, defKey, shardMap.raw[defKey])
        return shardMap.unified.get(defKey)
      }
      const surfaces = Object.hasOwn(shardMap.raw, defKey) ? shardMap.raw[defKey] : null
      if (surfaces) {
        const unified = toUnifiedDefinition(surfaces)
        shardMap.unified.set(defKey, unified)
        if (testDefinitionHitObserver) testDefinitionHitObserver(card, defKey, surfaces)
        return unified
      }
    }
  }
  if (testDefinitionFallback !== null) {
    if (defKey === null) defKey = testDefinitionKey(card)
    if (testFallbackCache.has(defKey)) return testFallbackCache.get(defKey)
    const surfaces = testDefinitionFallback(card)
    const unified = surfaces ? toUnifiedDefinition(surfaces) : null
    testFallbackCache.set(defKey, unified)
    return unified
  }
  return null
}

// Phase 5, step C: tokens. A token's stored definition (data/tokens.json), by
// name and Oracle profile, derived from the catalog's tokens as a token
// instance (isToken); a token without text (one a definition builds from a
// name and types) has an entry for its name alone. Null when none is stored.
let tokenEntries = null
function storedTokens() {
  if (!tokenEntries) {
    const path = join(DATA, 'tokens.json')
    tokenEntries = existsSync(path) ? new Map(Object.entries(JSON.parse(readFileSync(path, 'utf8')))) : new Map()
  }
  return tokenEntries
}

export function getStoredTokenSurfaces(card) {
  if (typeof card?.name !== 'string') return null
  return sharedSurfaces(storedTokens().get(`${card.name}\0${getOracleProfileHash(card)}`) ?? registeredDefinition(card))
}

// Every stored token entry, for checks and tools.
export function allStoredTokenSurfaces() {
  return new Map([...storedTokens()].map(([key, definition]) => [key, sharedSurfaces(definition)]))
}

// Every stored entry (`name\0profile` -> surfaces), for checks and tools.
export function allStoredCardSurfaces() {
  const all = new Map()
  for (const key of [...'abcdefghijklmnopqrstuvwxyz', 'other']) {
    for (const [entry, definition] of shard(key === 'other' ? '0' : key)) all.set(entry, sharedSurfaces(definition))
  }
  return all
}
