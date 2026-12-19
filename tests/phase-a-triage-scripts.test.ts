import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  assessCompiledOracleCard,
  assessSupportedCard,
  auditCardCoverage,
} from '../scripts/audit-card-coverage.mjs'
import { triageOpenCards } from '../scripts/new-cards-triage.mjs'
import {
  parseCardCoverageCsv,
  reconcileCardCoverageLedger,
  seedCardCoverageLedger,
} from '../scripts/seed-card-coverage-ledger.mjs'

const projectRoot = process.cwd()
const tempDirs: string[] = []

function makeTempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'phase-a-triage-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('Phase A Section 2: CI & New-Set Triage wiring (#390)', () => {
  it('targets main (not engine/card-expansion) in .github/workflows/update-cr.yml', () => {
    const workflow = readFileSync(resolve(projectRoot, '.github', 'workflows', 'update-cr.yml'), 'utf8')
    expect(workflow).not.toContain('engine/card-expansion')
    expect(workflow).toMatch(/ref:\s*main\b/)
    expect(workflow).toMatch(/git push origin HEAD:main\b/)
  })

  it('wires audit-card-coverage.mjs to compileOracleCardDefinition instead of retired oracle-pattern-compiler.mjs', () => {
    const auditSource = readFileSync(resolve(projectRoot, 'scripts', 'audit-card-coverage.mjs'), 'utf8')
    expect(auditSource).not.toContain('server/oracle-pattern-compiler.mjs')
    expect(auditSource).not.toContain('ORACLE_CLAUSE_COMPILERS')
    expect(auditSource).toContain('../server/card-scripts/oracle-compiler/index.mjs')
    expect(auditSource).toContain('compileOracleCardDefinition')

    // A multi-trigger creature that the clean-room oracle-compiler supports
    // (beyond the retired single-ETB oracle-pattern-compiler).
    const multiTriggerCreature = {
      name: 'Phase A Clean-Room Test Creature',
      type_line: 'Creature — Elf',
      scryfall_uri: 'manual:phase-a-clean-room-creature',
      mana_cost: '{2}{G}',
      keywords: [],
      keywordValues: {},
      keywordCosts: {},
      oracle_text: 'When this creature enters, draw a card.\nWhen this creature dies, you gain 2 life.',
      card_faces: [],
      power: '2',
      toughness: '2',
      legalities: { commander: 'legal' },
      set_code: 'tst',
      released_at: '2026-12-17',
      tokens: [],
    }
    const unsupportedCard = {
      name: 'Phase A Uncompiled Test Card',
      type_line: 'Sorcery',
      scryfall_uri: 'manual:phase-a-uncompiled',
      mana_cost: '{1}{U}',
      keywords: [],
      keywordValues: {},
      keywordCosts: {},
      oracle_text: 'Do a completely fictional unparsed mechanic.',
      card_faces: [],
      legalities: { commander: 'legal' },
      set_code: 'tst',
      released_at: '2026-12-17',
      tokens: [],
    }

    expect(assessCompiledOracleCard(multiTriggerCreature)).toEqual({
      category: 'compiled-oracle-card',
      instructionTypes: ['drawCards', 'gainLife'],
    })
    // AGENTS.md: an imported/compiled definition never marks a card `full` by itself;
    // multi-trigger compiled cards are routed to needsImplementation for per-card tests.
    expect(assessSupportedCard(multiTriggerCreature)).toBeNull()
    expect(assessSupportedCard(unsupportedCard)).toBeNull()

    const report = triageOpenCards({
      ledgerRows: [
        { card_name: multiTriggerCreature.name, coverage_status: 'unassessed' },
        { card_name: unsupportedCard.name, coverage_status: 'unassessed' },
      ],
      catalogCards: [multiTriggerCreature, unsupportedCard],
    })
    expect(report.autoFull).toEqual([])
    expect(report.needsImplementation.map((c) => c.name)).toEqual([
      multiTriggerCreature.name,
      unsupportedCard.name,
    ])
  })

  it('uses openReadOnlySqlite instead of sql.js/initSqlJs in both coverage scripts and runs end-to-end on a SQLite file', async () => {
    const auditSource = readFileSync(resolve(projectRoot, 'scripts', 'audit-card-coverage.mjs'), 'utf8')
    const seedSource = readFileSync(resolve(projectRoot, 'scripts', 'seed-card-coverage-ledger.mjs'), 'utf8')

    for (const source of [auditSource, seedSource]) {
      expect(source).not.toContain("'sql.js'")
      expect(source).not.toContain('initSqlJs')
      expect(source).toContain('../server/sqlite-compat.mjs')
      expect(source).toContain('openReadOnlySqlite')
    }

    // Build a tiny real SQLite file with node:sqlite (or fallback) and exercise
    // seedCardCoverageLedger -> reconcileCardCoverageLedger -> auditCardCoverage.
    const dir = makeTempDir()
    const dbPath = join(dir, 'test-cards.sqlite')
    const ledgerPath = join(dir, 'ledger.csv')

    const { DatabaseSync } = await import('node:sqlite')
    const db = new DatabaseSync(dbPath)
    try {
      db.exec(`
        CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE cards (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          type_line TEXT,
          scryfall_uri TEXT,
          mana_cost TEXT,
          keywords TEXT NOT NULL,
          keyword_values TEXT NOT NULL,
          keyword_costs TEXT NOT NULL,
          oracle_text TEXT,
          card_faces TEXT NOT NULL,
          power TEXT,
          toughness TEXT,
          colors TEXT NOT NULL,
          all_parts TEXT NOT NULL,
          produced_mana TEXT NOT NULL,
          legalities TEXT NOT NULL,
          released_at TEXT NOT NULL
        );
      `)
      db.prepare("INSERT INTO metadata VALUES ('imported_at', '2026-12-17T00:00:00.000Z')").run()
      db.prepare(`
        INSERT INTO cards VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        'card-1',
        'Test Basic Forest',
        'Basic Land — Forest',
        'manual:test-basic-forest',
        '',
        '[]',
        '{}',
        '{}',
        '({T}: Add {G}.)',
        '[]',
        null,
        null,
        '[]',
        '[]',
        '["G"]',
        '{"commander":"legal"}',
        '2026-12-01',
      )
      db.prepare(`
        INSERT INTO cards VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        'card-2',
        'Test Clean-Room Draw',
        'Sorcery',
        'manual:test-clean-room-draw',
        '{1}{U}',
        '[]',
        '{}',
        '{}',
        'Draw a card.',
        '[]',
        null,
        null,
        '["U"]',
        '[]',
        '[]',
        '{"commander":"legal"}',
        '2026-12-01',
      )
    } finally {
      db.close()
    }

    await seedCardCoverageLedger(dbPath, ledgerPath)
    let rows = parseCardCoverageCsv(readFileSync(ledgerPath, 'utf8'))
    expect(rows).toHaveLength(2)
    expect(rows).toMatchObject([
      { card_name: 'Test Basic Forest', coverage_status: 'unassessed' },
      { card_name: 'Test Clean-Room Draw', coverage_status: 'unassessed' },
    ])

    await reconcileCardCoverageLedger(dbPath, ledgerPath)
    // Default auditCardCoverage is read-only (--check) and does not mutate the ledger.
    await auditCardCoverage(dbPath, ledgerPath)
    rows = parseCardCoverageCsv(readFileSync(ledgerPath, 'utf8'))
    expect(rows).toMatchObject([
      { card_name: 'Test Basic Forest', coverage_status: 'unassessed' },
      { card_name: 'Test Clean-Room Draw', coverage_status: 'unassessed' },
    ])

    // Explicit { write: true } (--write) persists audited updates for basic lands,
    // while keeping untested compiled-oracle spells unassessed (AGENTS.md).
    await auditCardCoverage(dbPath, ledgerPath, { write: true })
    rows = parseCardCoverageCsv(readFileSync(ledgerPath, 'utf8'))
    expect(rows).toMatchObject([
      {
        card_name: 'Test Basic Forest',
        coverage_status: 'full',
        test_evidence: 'tests/rules-engine-01.test.ts',
      },
      {
        card_name: 'Test Clean-Room Draw',
        coverage_status: 'unassessed',
        test_evidence: '',
      },
    ])
  })
})
