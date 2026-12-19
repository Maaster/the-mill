// Synthetic/non-catalog card definition fixtures (made-up test cards and real
// card names given custom Oracle text in unit tests). Sharded alphabetically
// under tests/fixtures/card-definitions/<letter>.json, keyed by
// "<cardName>\0<printedIdentityHash>". Read lazily per shard on the first
// lookup that misses the generated catalog definitions (and cached across
// files in the same shared Vitest worker).
//
// When a synthetic test card misses both `server/card-scripts/generated/data/`
// and `tests/fixtures/card-definitions/`, the on-the-fly fallback lazily loads
// and runs `compileOracleCardDefinition` + `compile.mjs` (without importing
// the compiler or authored catalog during worker setup when no cache miss occurs).
import { appendFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import {
  registerTestCardDefinitionFallback,
  registerTestCardDefinitionObserver,
  registerTestCardDefinitionShards,
} from '../../server/card-scripts/generated/index.mjs'

// From the working directory: jsdom tests have no file URL for this module.
const ROOT = process.cwd()
const FIXTURES = join(ROOT, 'tests', 'fixtures', 'card-definitions')

type CompilerDeps = {
  compileOracleCardDefinition: (card: Record<string, any>) => Record<string, any> | null
  buildCardSurfacesFromDefinition: (card: Record<string, any>, def: Record<string, any>) => Record<string, any> | null
  toUnifiedDefinition: (surfaces: any) => any
}

let cachedDeps: CompilerDeps | null = null
function getCompilerDeps(): CompilerDeps {
  if (cachedDeps) return cachedDeps
  const req = createRequire(join(ROOT, 'package.json'))
  const oracleCompiler = req('./server/card-scripts/oracle-compiler/index.mjs')
  const compileMod = req('./server/card-scripts/compile.mjs')
  const cardDef = req('./server/engine/card-definition.mjs')
  cachedDeps = {
    compileOracleCardDefinition: oracleCompiler.compileOracleCardDefinition,
    buildCardSurfacesFromDefinition: compileMod.buildCardSurfacesFromDefinition,
    toUnifiedDefinition: cardDef.toUnifiedDefinition,
  }
  return cachedDeps
}

const canonicalJson = (value: unknown) => JSON.stringify(value, (_key, entry) =>
  entry && typeof entry === 'object' && !Array.isArray(entry)
    ? Object.fromEntries(Object.entries(entry).sort(([a], [b]) => (a < b ? -1 : 1)))
    : entry)

export function compileSyntheticTestCardSurfaces(card: Record<string, any>) {
  if (!card || typeof card !== 'object' || card.isToken) return null
  // Partial test stubs without a printed mana_cost (other than Suspend cards or
  // two-faced cards with a front mana_cost) are intentionally unstored stubs.
  const hasFaces = Array.isArray(card.card_faces) && card.card_faces.length > 0
  if (!hasFaces) {
    const rawMana = typeof card.mana_cost === 'string' ? card.mana_cost.trim() : ''
    if (!rawMana && !/\bSuspend\b/i.test(String(card.oracle_text ?? ''))) return null
  }
  const deps = getCompilerDeps()
  const def = deps.compileOracleCardDefinition(card)
  if (!def) return null
  try {
    return deps.buildCardSurfacesFromDefinition(card, def)
  } catch {
    return null
  }
}

registerTestCardDefinitionShards(FIXTURES)
registerTestCardDefinitionFallback(compileSyntheticTestCardSurfaces)

// Optional tracing hook used by `scripts/prune-test-definitions.mjs --trace`.
const traceDir = process.env.MTG_TRACE_TEST_DEFINITIONS
if (traceDir) {
  const traceFile = join(traceDir, `worker-${process.pid}.jsonl`)
  const seenKeys = new Set<string>()
  registerTestCardDefinitionObserver((card: Record<string, any>, defKey: string, fixtureSurfaces: unknown) => {
    if (seenKeys.has(defKey)) return
    seenKeys.add(defKey)
    const { toUnifiedDefinition } = getCompilerDeps()
    const compiled = compileSyntheticTestCardSurfaces(card)
    const compilableIdentically = compiled !== null
      && canonicalJson(toUnifiedDefinition(compiled)) === canonicalJson(toUnifiedDefinition(fixtureSurfaces))
    appendFileSync(traceFile, `${JSON.stringify({ defKey, compilableIdentically })}\n`, 'utf8')
  })
}
