// Build every card's stored definition in the unified schema
// (server/engine/card-definition.mjs) and write deterministic first-letter
// shards to server/card-scripts/generated/data/.
//
// Sources (precedence: authored > active base > oracle-compiler):
//   - server/card-scripts/base/             clean native baseline + tokens
//   - server/card-scripts/oracle-compiler/  deterministic clean-room Oracle compiler
//   - server/card-scripts/authored/         hand-authored card scripts & tokens
//
// Usage: node scripts/generate-card-definitions.mjs [--check]
//   --check: compare with the stored files instead of writing them.

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import '../server/rules-engine.mjs'
import { loadCatalogCards, loadOtherCardNames } from './load-catalog-cards.mjs'
import { definitionCards, openCatalogCopy, specTokenDefinitionInput, tokenSpecs }
  from '../server/card-scripts/generated/surfaces.mjs'
import { loadBaseLayer, mergeCardSurfaces } from '../server/card-scripts/generated/merge.mjs'
import { shardOf } from '../server/card-scripts/generated/index.mjs'
import { toUnifiedDefinition } from '../server/engine/card-definition.mjs'
import { getOracleProfileHash } from '../server/card-rules/oracle-text-normalization.mjs'

const OUTPUT = fileURLToPath(new URL('../server/card-scripts/generated/data/', import.meta.url))
const check = process.argv.includes('--check')

const shards = new Map()
let stored = 0
const base = loadBaseLayer()
// Each Commander-legal name, as the local catalog gives it to a deck import.
// (Opened from a temporary copy: opening the catalog migrates it and writes it back.)
const catalog = await openCatalogCopy(fileURLToPath(new URL('../data/cards.sqlite', import.meta.url)))
// (The exact Commander-legal printing, by id: a lookup by name can return
// another card with a face of that name, #334.)
let cards
try {
  const rows = (await loadCatalogCards()).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
  cards = definitionCards(catalog, rows, await loadOtherCardNames())
} finally {
  catalog.close?.()
}
const seen = new Set()
const allSurfaces = []
for (const card of cards) {
  const profile = getOracleProfileHash(card)
  const key = `${card.name}\0${profile}`
  if (seen.has(key)) continue
  seen.add(key)
  const surfaces = mergeCardSurfaces(card, base.entries.get(key))
  if (!surfaces) continue
  allSurfaces.push(surfaces)
  const shard = shardOf(card.name)
  if (!shards.has(shard)) shards.set(shard, [])
  shards.get(shard).push(`${JSON.stringify(key)}:${JSON.stringify(toUnifiedDefinition(surfaces))}`)
  stored += 1
}

// Tokens with text of their own that no stored token definition covers.
const storedTokens = base.tokens
const tokensWithoutDefinition = [...new Set(tokenSpecs(allSurfaces).map(specTokenDefinitionInput)
  .filter((token) => token.oracle_text && !storedTokens.has(`${token.name}\0${getOracleProfileHash(token)}`))
  .map((token) => token.name))].sort()

const files = new Map([...shards].sort(([a], [b]) => a < b ? -1 : 1)
  .map(([shard, lines]) => [`${shard}.json`, `{\n${lines.join(',\n')}\n}\n`]))
files.set('tokens.json', `{\n${[...storedTokens].map(([key, surfaces]) =>
  `${JSON.stringify(key)}:${JSON.stringify(toUnifiedDefinition(surfaces))}`).join(',\n')}\n}\n`)

if (check) {
  const existing = existsSync(OUTPUT) ? readdirSync(OUTPUT).filter((name) => name.endsWith('.json')).sort() : []
  const changed = [...new Set([...existing, ...files.keys()])].filter((name) =>
    !files.has(name) || !existing.includes(name) || readFileSync(OUTPUT + name, 'utf8') !== files.get(name))
  console.log(JSON.stringify({ stored, shards: files.size, changed, tokensWithoutDefinition }, null, 2))
  process.exit(changed.length === 0 ? 0 : 1)
}

if (existsSync(OUTPUT)) rmSync(OUTPUT, { recursive: true })
mkdirSync(OUTPUT, { recursive: true })
for (const [name, text] of files) writeFileSync(OUTPUT + name, text)
const bytes = [...files.values()].reduce((total, text) => total + Buffer.byteLength(text), 0)
console.log(JSON.stringify({ stored, tokens: storedTokens.size, profiles: seen.size, shards: files.size,
  megabytes: Math.round(bytes / 1e5) / 10, tokensWithoutDefinition }))
