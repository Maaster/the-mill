// Regenerates tests/fixtures/effect-migration-snapshot.json from the current
// effect engine and formats it compactly with one scenario per line.
//
// Usage:
//   node scripts/update-effect-snapshot.mjs
//
// Or via Vitest:
//   UPDATE_EFFECT_SNAPSHOT=1 npx vitest run tests/effect-migration-snapshot.test.ts

import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { registerTestCardDefinitionShards } from '../server/card-scripts/generated/index.mjs'
import * as engine from '../server/rules-engine.mjs'
import { SCENARIOS, snapshotScenario } from '../tests/support/effect-migration-scenarios.mjs'

export const SNAPSHOT_PATH = resolve(process.cwd(), 'tests', 'fixtures', 'effect-migration-snapshot.json')

export function formatEffectMigrationSnapshot(baseline, scenarios) {
  const entries = Object.entries(scenarios).map(
    ([name, result]) => `    ${JSON.stringify(name)}: ${JSON.stringify(result)}`,
  )
  return `{\n  "baseline": ${JSON.stringify(baseline)},\n  "scenarios": {\n${entries.join(',\n')}\n  }\n}\n`
}

export function buildEffectMigrationSnapshot(baseline = '086f991') {
  const scenarios = {}
  for (const scenario of SCENARIOS) {
    scenarios[scenario[0]] = snapshotScenario(engine, scenario)
  }
  return { baseline, scenarios }
}

export function writeEffectMigrationSnapshot(snapshotPath = SNAPSHOT_PATH) {
  let baseline = '086f991'
  try {
    const existing = JSON.parse(readFileSync(snapshotPath, 'utf8'))
    if (typeof existing?.baseline === 'string' && existing.baseline) baseline = existing.baseline
  } catch {
    // Default baseline when creating a new snapshot file.
  }
  const snapshot = buildEffectMigrationSnapshot(baseline)
  writeFileSync(snapshotPath, formatEffectMigrationSnapshot(snapshot.baseline, snapshot.scenarios), 'utf8')
  return snapshot
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  registerTestCardDefinitionShards(join(process.cwd(), 'tests', 'fixtures', 'card-definitions'))
  const snapshot = writeEffectMigrationSnapshot()
  const count = Object.keys(snapshot.scenarios).length
  console.log(`Updated ${SNAPSHOT_PATH} (${count} scenarios).`)
}
