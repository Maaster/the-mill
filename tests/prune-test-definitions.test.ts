import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { getStoredCardDefinition, getStoredCardSurfaces } from '../server/card-scripts/generated/index.mjs'

describe('on-the-fly test card definition fallback and fixture pruning', () => {
  it('compiles synthetic non-catalog instant spells on the fly via oracle-compiler', () => {
    const syntheticBolt = {
      name: 'Synthetic Test Bolt 2D3',
      type_line: 'Instant',
      mana_cost: '{R}',
      oracle_text: 'Synthetic Test Bolt 2D3 deals 3 damage to any target.',
    }
    const definition = getStoredCardDefinition(syntheticBolt)
    expect(definition).not.toBeNull()
    const surfaces = getStoredCardSurfaces(syntheticBolt)
    expect(surfaces?.spell).toMatchObject({
      speed: 'instant',
      manaCost: { generic: 0, red: 1 },
    })
  })

  it('compiles synthetic non-catalog permanents with abilities on the fly', () => {
    const syntheticSage = {
      name: 'Synthetic Test Sage 2D3',
      type_line: 'Creature — Wizard',
      mana_cost: '{1}{U}',
      oracle_text: 'When Synthetic Test Sage 2D3 enters, draw a card.',
    }
    const surfaces = getStoredCardSurfaces(syntheticSage)
    expect(surfaces?.spell).toMatchObject({
      permanentType: 'creature',
      manaCost: { generic: 1, blue: 1 },
    })
    expect(surfaces?.rule?.triggeredAbilities?.length).toBeGreaterThan(0)
  })

  it('fails closed on partial stubs without mana_cost or uncompilable oracle text', () => {
    expect(getStoredCardDefinition({
      name: 'Partial Stub Without Cost 2D3',
      type_line: 'Artifact',
      mana_cost: '',
      oracle_text: '',
    })).toBeNull()

    expect(getStoredCardDefinition({
      name: 'Uncompilable Synthetic Card 2D3',
      type_line: 'Sorcery',
      mana_cost: '{U}',
      oracle_text: 'Completely invented nonsense mechanic that cannot compile.',
    })).toBeNull()
  })

  it('scripts/prune-test-definitions.mjs --check exits 0 cleanly', () => {
    const script = join(process.cwd(), 'scripts', 'prune-test-definitions.mjs')
    const out = execFileSync(process.execPath, [script, '--check'], { encoding: 'utf8' })
    const summary = JSON.parse(out)
    expect(summary.mode).toBe('check')
    expect(summary.pruned).toBe(0)
    expect(summary.reasons).toMatchObject({
      empty: 0,
      misplaced: 0,
      unsortedShards: 0,
    })
  })
})
