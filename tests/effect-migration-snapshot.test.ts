// Checks every migrated legacy instruction scenario against its stored,
// verified result. To regenerate the snapshot after an intended engine change,
// run `node scripts/update-effect-snapshot.mjs` or
// `UPDATE_EFFECT_SNAPSHOT=1 npx vitest run tests/effect-migration-snapshot.test.ts`.

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import * as engine from '../server/rules-engine.mjs'
import { writeEffectMigrationSnapshot } from '../scripts/update-effect-snapshot.mjs'
import { SCENARIOS, snapshotScenario } from './support/effect-migration-scenarios.mjs'

const snapshot = process.env.UPDATE_EFFECT_SNAPSHOT === '1'
  ? writeEffectMigrationSnapshot()
  : JSON.parse(readFileSync(new URL('./fixtures/effect-migration-snapshot.json', import.meta.url), 'utf-8'))

describe('effect engine migration snapshot', () => {
  it('has a stored result for exactly the current scenarios', () => {
    expect(Object.keys(snapshot.scenarios).sort()).toEqual(SCENARIOS.map((scenario) => scenario[0]).sort())
  })

  for (const scenario of SCENARIOS) {
    it(scenario[0], () => {
      expect(snapshotScenario(engine, scenario)).toEqual(snapshot.scenarios[scenario[0]])
    })
  }
})
