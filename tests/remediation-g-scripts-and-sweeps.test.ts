import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parseArgs as parseSelfplayArgs } from '../scripts/ai-selfplay.mjs'
import {
  assessCompiledOracleCard,
  assessSupportedCard,
  auditCardCoverage,
  parseAuditArgs,
} from '../scripts/audit-card-coverage.mjs'
import { loadStoredDefinitions } from '../scripts/cards/cards.mjs'
import { parseOnlyOption, runSweeps } from '../scripts/cards/sweeps.mjs'
import { triageOpenCards } from '../scripts/new-cards-triage.mjs'
import { classifyPhase6Exclusion, parseCardCoverageCsv, seedCardCoverageLedger } from '../scripts/seed-card-coverage-ledger.mjs'
import {
  assertMonotonicCrUpdate,
  discoverLatestUrl,
  parseCrDateStamp,
} from '../scripts/update-cr.mjs'

const projectRoot = process.cwd()
const tempDirs: string[] = []

function makeTempDir(prefix = 'remediation-g-') {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function runNodeScript(scriptRelPath: string, args: string[]) {
  return spawnSync(process.execPath, [resolve(projectRoot, scriptRelPath), ...args], {
    cwd: projectRoot,
    encoding: 'utf8',
    timeout: 60_000,
  })
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('Remediation G — Item 1: Comprehensive Rules auto-downgrade protection', () => {
  it('has no stale 20260925 fallback and fails closed when upstream discovery fails', async () => {
    const source = readFileSync(resolve(projectRoot, 'scripts', 'update-cr.mjs'), 'utf8')
    expect(source).not.toContain('20260925')
    expect(source).not.toContain('FALLBACK_URL')

    await expect(
      discoverLatestUrl(async () => ({ ok: false, status: 503, text: async () => '' })),
    ).rejects.toThrow(/HTTP 503/)

    await expect(
      discoverLatestUrl(async () => ({ ok: true, status: 200, text: async () => '<html>No rules link here</html>' })),
    ).rejects.toThrow(/Could not discover/)
  })

  it('enforces monotonic CR date comparison unless --force is passed', () => {
    const existing = {
      sourceUrl: 'https://media.wizards.com/2026/downloads/MagicCompRules%2020261106.txt',
      effectiveDate: 'November 6, 2026',
    }
    const olderByText = {
      sourceUrl: 'https://media.wizards.com/2026/downloads/MagicCompRules%2020260925.txt',
      effectiveDate: 'September 25, 2026',
    }
    const olderByUrlOnly = {
      sourceUrl: 'https://media.wizards.com/2026/downloads/MagicCompRules%2020260925.txt',
      effectiveDate: 'unknown',
    }
    const newer = {
      sourceUrl: 'https://media.wizards.com/2026/downloads/MagicCompRules%2020261218.txt',
      effectiveDate: 'December 18, 2026',
    }
    const unparseable = {
      sourceUrl: 'https://media.wizards.com/downloads/MagicCompRules.txt',
      effectiveDate: 'unknown',
    }

    expect(parseCrDateStamp(existing)).toBe('20261106')
    expect(parseCrDateStamp(olderByText)).toBe('20260925')
    expect(parseCrDateStamp(olderByUrlOnly)).toBe('20260925')
    expect(parseCrDateStamp(unparseable)).toBeNull()

    expect(() => assertMonotonicCrUpdate(existing, olderByText)).toThrow(/Refusing to downgrade/)
    expect(() => assertMonotonicCrUpdate(existing, olderByUrlOnly)).toThrow(/Refusing to downgrade/)
    expect(() => assertMonotonicCrUpdate(existing, unparseable)).toThrow(/could not determine effective date/)
    expect(() => assertMonotonicCrUpdate(existing, unparseable, { force: true })).not.toThrow()
    expect(() => assertMonotonicCrUpdate(existing, olderByText, { force: true })).not.toThrow()
    expect(() => assertMonotonicCrUpdate(existing, existing)).not.toThrow()
    expect(() => assertMonotonicCrUpdate(existing, newer)).not.toThrow()
  })

  it('hardens .github/workflows/update-cr.yml commit message and validation before push', () => {
    const workflow = readFileSync(resolve(projectRoot, '.github', 'workflows', 'update-cr.yml'), 'utf8')
    expect(workflow).not.toContain('${EFFECTIVE}')
    expect(workflow).not.toContain('pull-requests:')
    expect(workflow).toContain('CR_COMMIT_MESSAGE')
    expect(workflow).toContain('npm test && npm run build')
  })
})

describe('Remediation G — Item 2: cards:sweeps exit codes, --only validation, tokens.json, and multi-profile checks', () => {
  it('excludes tokens.json and preserves all Oracle profiles per card name in loadStoredDefinitions()', () => {
    const dir = makeTempDir('sweeps-data-')
    writeFileSync(join(dir, 'tokens.json'), JSON.stringify({
      'Soldier\u0000token1': { abilities: [{ kind: 'spell', cost: { mana: { red: 9 } } }] },
    }), 'utf8')
    writeFileSync(join(dir, 'a.json'), JSON.stringify({
      'Alpha Card\u0000profile1': { abilities: [{ kind: 'spell', cost: { mana: { red: 1 } } }] },
      'Alpha Card\u0000profile2': { abilities: [{ kind: 'spell', cost: { mana: { blue: 1 } } }] },
    }), 'utf8')

    const defs = loadStoredDefinitions(dir)
    expect(defs.has('Soldier')).toBe(false)
    expect(defs.get('Alpha Card')).toHaveLength(2)
  })

  it('checks all Oracle profiles per card name and detects regressions in non-first profiles', () => {
    const cards = [{
      name: 'Alpha Card',
      type: 'Instant',
      cost: '{R}',
      faces: [],
      keywords: [],
      oracle: 'Deal 1 damage.',
      status: 'full',
    }]
    const definitions = new Map([[
      'Alpha Card',
      [
        { abilities: [{ kind: 'spell', cost: { mana: { red: 1 } } }] },
        { abilities: [{ kind: 'spell', cost: { mana: { blue: 1 } } }] },
      ],
    ]])

    const logs: string[] = []
    const { totalHits, results } = runSweeps({
      cards,
      definitions,
      only: new Set(['cost']),
      log: (msg) => logs.push(msg),
    })
    expect(totalHits).toBe(1)
    expect(results.cost.hits).toBe(1)
    expect(logs.some((line) => line.includes('cost | Alpha Card'))).toBe(true)
  })

  it('rejects unknown --only sweep names with non-zero exit code', () => {
    expect(() => parseOnlyOption('notARealSweep')).toThrow(/Unknown sweep/)
    expect(() => parseOnlyOption(true)).toThrow(/requires one or more sweep names/)

    const res = runNodeScript('scripts/cards/sweeps.mjs', ['--only', 'nonexistentSweep'])
    expect(res.status).toBe(1)
    expect(res.stderr).toMatch(/Unknown sweep/)
  })

  it('exits 0 on clean repo and exits 1 on an injected sweep regression via CLI', () => {
    const clean = runNodeScript('scripts/cards/sweeps.mjs', ['--only', 'cost'])
    expect(clean.status).toBe(0)

    const dir = makeTempDir('sweeps-cli-')
    const namesPath = join(dir, 'names.json')
    writeFileSync(namesPath, JSON.stringify(['Lightning Bolt']), 'utf8')
    writeFileSync(join(dir, 'l.json'), JSON.stringify({
      'Lightning Bolt\u0000bad': {
        abilities: [{ kind: 'spell', cost: { mana: { blue: 2 } } }],
      },
    }), 'utf8')

    const failing = runNodeScript('scripts/cards/sweeps.mjs', [
      '--only', 'cost',
      '--names', namesPath,
      '--data-dir', dir,
    ])
    expect(failing.status).toBe(1)
    expect(failing.stdout).toContain('cost | Lightning Bolt')
  }, 30_000)
})

describe('Remediation G — Item 3: audit-card-coverage.mjs read-only default and AGENTS.md compliance', () => {
  it('defaults to read-only --check mode and requires explicit --write to mutate the ledger', async () => {
    expect(parseAuditArgs([])).toEqual({ write: false, help: false })
    expect(parseAuditArgs(['--check'])).toEqual({ write: false, help: false })
    expect(parseAuditArgs(['--write'])).toEqual({ write: true, help: false })
    expect(() => parseAuditArgs(['--bogus'])).toThrow(/Unknown option/)

    const dir = makeTempDir('audit-ro-')
    const dbPath = join(dir, 'cards.sqlite')
    const ledgerPath = join(dir, 'ledger.csv')
    const { DatabaseSync } = await import('node:sqlite')
    const db = new DatabaseSync(dbPath)
    try {
      db.exec(`
        CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE cards (
          id TEXT PRIMARY KEY, name TEXT NOT NULL, type_line TEXT, scryfall_uri TEXT,
          mana_cost TEXT, keywords TEXT NOT NULL, keyword_values TEXT NOT NULL,
          keyword_costs TEXT NOT NULL, oracle_text TEXT, card_faces TEXT NOT NULL,
          power TEXT, toughness TEXT, colors TEXT NOT NULL, all_parts TEXT NOT NULL,
          produced_mana TEXT NOT NULL, legalities TEXT NOT NULL, released_at TEXT NOT NULL
        );
      `)
      db.prepare("INSERT INTO metadata VALUES ('imported_at', '2026-12-17T00:00:00.000Z')").run()
      db.prepare('INSERT INTO cards VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
        'c1', 'Read Only Test Forest', 'Basic Land — Forest', 'manual:ro-forest', '',
        '[]', '{}', '{}', '({T}: Add {G}.)', '[]', null, null, '[]', '[]', '["G"]',
        '{"commander":"legal"}', '2026-12-01',
      )
    } finally {
      db.close()
    }

    await seedCardCoverageLedger(dbPath, ledgerPath)
    const beforeCsv = readFileSync(ledgerPath, 'utf8')

    await auditCardCoverage(dbPath, ledgerPath)
    expect(readFileSync(ledgerPath, 'utf8')).toBe(beforeCsv)

    await auditCardCoverage(dbPath, ledgerPath, { write: true })
    const rows = parseCardCoverageCsv(readFileSync(ledgerPath, 'utf8'))
    expect(rows[0].coverage_status).toBe('full')
  })

  it('does not auto-promote untested compiled-oracle cards to full and routes them in triage', () => {
    const compiledCreature = {
      name: 'Untested Multi-Trigger Elf',
      type_line: 'Creature — Elf',
      scryfall_uri: 'manual:untested-elf',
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

    expect(assessCompiledOracleCard(compiledCreature)).not.toBeNull()
    expect(assessSupportedCard(compiledCreature)).toBeNull()

    const report = triageOpenCards({
      ledgerRows: [{ card_name: compiledCreature.name, coverage_status: 'unassessed' }],
      catalogCards: [compiledCreature],
    })
    expect(report.autoFull).toEqual([])
    expect(report.needsImplementation.map((c) => c.name)).toEqual([compiledCreature.name])
  })
})

describe('Remediation G — Item 4: CLI arg handling and direct process.execPath spawns', () => {
  it('ai-selfplay.mjs does not swallow a following --flag after bare --saved-decks', () => {
    const bareFollowedByFlag = parseSelfplayArgs(['--saved-decks', '--games', '5', '--verbose'])
    expect(bareFollowedByFlag.savedDecksPath).toBe('data/saved-decks.json')
    expect(bareFollowedByFlag.games).toBe(5)
    expect(bareFollowedByFlag.verbose).toBe(true)

    const withExplicitFile = parseSelfplayArgs(['--saved-decks', 'custom/decks.json', '--games', '3'])
    expect(withExplicitFile.savedDecksPath).toBe('custom/decks.json')
    expect(withExplicitFile.games).toBe(3)
  })

  it('cr-lookup.mjs rejects unknown --* flags with non-zero exit code', () => {
    const res = runNodeScript('scripts/cr-lookup.mjs', ['--not-a-flag'])
    expect(res.status).toBe(1)
    expect(res.stderr).toMatch(/Unknown option/)
  })

  it('cr-diff.mjs validates --out and creates missing parent directories', () => {
    const dir = makeTempDir('cr-diff-')
    const oldFile = join(dir, 'old.txt')
    const newFile = join(dir, 'new.txt')
    const sample = 'Magic: The Gathering Comprehensive Rules\nThese rules are effective as of November 6, 2026.\n100. General\n100.1. These Magic rules apply.\n'
    writeFileSync(oldFile, sample, 'utf8')
    writeFileSync(newFile, sample, 'utf8')

    const missingOut = runNodeScript('scripts/cr-diff.mjs', [oldFile, newFile, '--out'])
    expect(missingOut.status).toBe(1)

    const flagAsOut = runNodeScript('scripts/cr-diff.mjs', [oldFile, newFile, '--out', '--json'])
    expect(flagAsOut.status).toBe(1)

    const nestedOut = join(dir, 'nested', 'deep', 'report.md')
    const ok = runNodeScript('scripts/cr-diff.mjs', [oldFile, newFile, '--out', nestedOut])
    expect(ok.status).toBe(0)
    expect(existsSync(nestedOut)).toBe(true)
  })

  it('seed-card-coverage-ledger.mjs supports --help and refines exclusion matching', () => {
    const help = runNodeScript('scripts/seed-card-coverage-ledger.mjs', ['--help'])
    expect(help.status).toBe(0)
    expect(help.stdout).toMatch(/Usage:/)

    // Non-draft / non-conspiracy / non-ante / non-dexterity cards must NOT be excluded.
    expect(classifyPhase6Exclusion({
      name: 'Conspiracy',
      type_line: 'Enchantment',
      oracle_text: 'As Conspiracy enters, choose a creature type.',
      card_faces: [],
    })).toBeNull()
    expect(classifyPhase6Exclusion({
      name: 'Draft Horse',
      type_line: 'Creature — Horse',
      oracle_text: 'When Draft Horse enters, draw a card.',
      card_faces: [],
    })).toBeNull()
    expect(classifyPhase6Exclusion({
      name: 'Lantern of Insight',
      type_line: 'Artifact',
      oracle_text: 'Players play with the top card of their libraries revealed.',
      card_faces: [],
    })).toBeNull()

    // Genuine Conspiracy / draft / ante / dexterity cards ARE excluded.
    expect(classifyPhase6Exclusion({
      name: 'Backup Plan',
      type_line: 'Conspiracy',
      oracle_text: 'Draw an additional hand of seven cards as the game begins.',
      card_faces: [],
    })).toMatch(/Conspiracy/i)
    expect(classifyPhase6Exclusion({
      name: 'Cogwork Librarian',
      type_line: 'Artifact Creature — Construct',
      oracle_text: 'Draft this card face up.\nAs you draft a card, you may draft an additional card from that booster pack.',
      card_faces: [],
    })).toMatch(/draft/i)
    expect(classifyPhase6Exclusion({
      name: 'Contract from Below',
      type_line: 'Sorcery',
      oracle_text: "Remove Contract from Below from your deck before playing if you're not playing for ante.",
      card_faces: [],
    })).toMatch(/ante/i)
    expect(classifyPhase6Exclusion({
      name: 'Chaos Orb',
      type_line: 'Artifact',
      oracle_text: '{1}, {T}: Flip Chaos Orb onto the playing area from a height of at least one foot.',
      card_faces: [],
    })).toMatch(/dexterity/i)
  })

  it('prune-test-definitions.mjs, ai-ui-selfplay.mjs, and run-e2e.mjs avoid shell: true spawns', () => {
    const pruneSource = readFileSync(resolve(projectRoot, 'scripts', 'prune-test-definitions.mjs'), 'utf8')
    const uiSelfplaySource = readFileSync(resolve(projectRoot, 'scripts', 'ai-ui-selfplay.mjs'), 'utf8')
    const runE2eSource = readFileSync(resolve(projectRoot, 'scripts', 'run-e2e.mjs'), 'utf8')
    expect(pruneSource).not.toContain('shell:')
    expect(pruneSource).toContain('process.execPath')
    expect(uiSelfplaySource).not.toContain('shell:')
    expect(uiSelfplaySource).toContain('process.execPath')
    expect(runE2eSource).not.toContain('shell:')
    expect(runE2eSource).toContain('process.execPath')
  })
})
