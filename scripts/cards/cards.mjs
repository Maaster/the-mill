// Lead tools (docs/phase-5-plan.md, "Plan to 27,500", step 0): the shared loader.
// The catalog cards with their ledger status, and the stored definitions
// (server/card-scripts/generated/data/). Read-only.
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadCatalogCards } from '../load-catalog-cards.mjs'
import { parseCardCoverageCsv } from '../seed-card-coverage-ledger.mjs'

export const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))
export const LEDGER = resolve(ROOT, 'docs/card-coverage-ledger.csv')
const DATA = resolve(ROOT, 'server/card-scripts/generated/data')

// The ledger as rows { name, status, tests }.
export function parseLedger(text = readFileSync(LEDGER, 'utf8')) {
  return parseCardCoverageCsv(text).map((row) => ({
    name: row.card_name,
    status: row.coverage_status,
    tests: row.test_evidence,
  }))
}

// Names whose ledger status is `full` in the given ledger text.
export function fullNames(text) {
  return new Set(parseLedger(text).filter((row) => row.status === 'full').map((row) => row.name))
}

// The catalog cards, one per name: { name, type, cost, power, toughness,
// loyalty, faces, keywords, keywordCosts, oracle, tokens, status, tests }.
export async function loadCards() {
  const ledger = new Map(parseLedger().map((row) => [row.name, row]))
  const seen = new Set()
  const cards = []
  for (const card of await loadCatalogCards()) {
    if (seen.has(card.name)) continue
    seen.add(card.name)
    const row = ledger.get(card.name)
    const faces = card.card_faces ?? []
    cards.push({
      name: card.name, type: card.type_line ?? '', cost: card.mana_cost ?? '', power: card.power ?? null,
      toughness: card.toughness ?? null, loyalty: card.loyalty ?? null, faces,
      keywords: card.keywords ?? [], keywordCosts: card.keywordCosts ?? {},
      oracle: card.oracle_text || faces.map((face) => face.oracle_text ?? '').join('\n//\n'),
      tokens: card.tokens ?? [], status: row?.status ?? 'none', tests: row?.tests ?? '',
    })
  }
  return cards
}

// All stored definitions by card name (every Oracle profile of each name), parsed.
// Excludes tokens.json (token definitions live in a separate namespace).
export function loadStoredDefinitions(dataDir = DATA) {
  const definitions = new Map()
  for (const file of readdirSync(dataDir).filter((name) => name.endsWith('.json') && name !== 'tokens.json')) {
    const shard = JSON.parse(readFileSync(resolve(dataDir, file), 'utf8'))
    for (const [key, definition] of Object.entries(shard)) {
      const name = key.split('\u0000')[0]
      let profiles = definitions.get(name)
      if (!profiles) {
        profiles = []
        definitions.set(name, profiles)
      }
      profiles.push(definition)
    }
  }
  return definitions
}

// Every ability of a stored definition, the faces' included.
export function definitionAbilities(definition) {
  return [...definition?.abilities ?? [], ...(definition?.faces ?? []).flatMap((face) => face.abilities ?? [])]
}

// Command-line options: `--name value` pairs and bare flags; the rest positional.
export function parseArgs(argv = process.argv.slice(2)) {
  const options = { _: [] }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (!arg.startsWith('--')) { options._.push(arg); continue }
    const next = argv[index + 1]
    if (next === undefined || next.startsWith('--')) options[arg.slice(2)] = true
    else { options[arg.slice(2)] = next; index += 1 }
  }
  return options
}
