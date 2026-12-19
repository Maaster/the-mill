import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { diffCompRules, formatCompRulesDiffMarkdown } from '../scripts/cr-diff.mjs'
import {
  buildCardCoverageRows,
  isNonPlayableCatalogType,
  isPreReleaseSpoiler,
  isTrackedLedgerCard,
} from '../scripts/seed-card-coverage-ledger.mjs'
import {
  diffCatalogSnapshots,
  formatCatalogDiffMarkdown,
  snapshotCatalogUniverse,
} from '../scripts/update-catalog.mjs'
import {
  emitWorkPackages,
  formatTriageMarkdown,
  triageOpenCards,
} from '../scripts/new-cards-triage.mjs'

const tempDirs: string[] = []
function makeTempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'new-set-workflow-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('CR diff tool (scripts/cr-diff.mjs)', () => {
  it('separates pure renumbering from substantive rule and glossary changes', () => {
    const oldCr = [
      'Magic: The Gathering Comprehensive Rules',
      'These rules are effective as of September 25, 2026.',
      '',
      'Glossary',
      'Credits',
      '',
      '100. General',
      '',
      '100.1. These Magic rules apply to any Magic game with two or more players.',
      '',
      '701. Keyword Actions',
      '',
      '701.65. Suspect',
      '701.65a Certain spells and abilities instruct a player to suspect a creature.',
      '',
      '903. Commander',
      '',
      '903.3. Each deck has a legendary creature card designated as its commander.',
      '903.3a Some cards have an ability that states the card can be your commander.',
      '',
      'Glossary',
      '',
      'Commander',
      'A designation given to a legendary creature card in the Commander variant.',
      '',
      'Suspect',
      'A designation a creature can have.',
      '',
      'Credits',
    ].join('\n')

    const newCr = [
      'Magic: The Gathering Comprehensive Rules',
      'These rules are effective as of November 13, 2026.',
      '',
      'Glossary',
      'Credits',
      '',
      '100. General',
      '',
      '100.1. These Magic rules apply to any Magic game with two or more players.',
      '',
      '701. Keyword Actions',
      '',
      '701.65. Assimilate',
      '701.65a To assimilate a card, put it onto the battlefield under your control with a +1/+1 counter.',
      '',
      '701.66. Suspect',
      '701.66a Certain spells and abilities instruct a player to suspect a creature.',
      '',
      '903. Commander',
      '',
      '903.3. Each deck has a legendary card with a printed power and toughness box designated as its commander.',
      '903.3a Some cards have an ability that states the card can be your commander.',
      '',
      'Glossary',
      '',
      'Assimilate',
      'A keyword action that puts a card onto the battlefield as a Borg artifact creature.',
      '',
      'Commander',
      'A designation given to a legendary creature, Vehicle, or Spacecraft with printed P/T.',
      '',
      'Suspect',
      'A designation a creature can have.',
      '',
      'Credits',
    ].join('\n')

    const diff = diffCompRules(oldCr, newCr)
    expect(diff.totals.renumbered).toBe(2) // 701.65 -> 701.66 and 701.65a -> 701.66a
    expect(diff.totals.added).toBe(2) // 701.65 Assimilate & 701.65a
    expect(diff.totals.removed).toBe(0)
    expect(diff.totals.modified).toBe(1) // 903.3
    expect(diff.totals.glossaryAdded).toBe(1) // Assimilate
    expect(diff.totals.glossaryModified).toBe(1) // Commander
    expect(diff.totals.glossaryRemoved).toBe(0)

    const md = formatCompRulesDiffMarkdown(diff)
    expect(md).toContain('Engine-Impact Review Checklist')
    expect(md).toContain('903. Commander')
    expect(md).toContain('701. Keyword Actions')
    expect(md).toContain('MODIFIED `903.3`')
    expect(md).toContain('ADDED `701.65`')
    expect(md).toContain('ADDED `Assimilate`')
  })
})

describe('pre-release spoiler tracking', () => {
  it('tracks future-released playable spoilers while excluding tokens, emblems, Art Series, and supplemental cards', async () => {
    expect(isNonPlayableCatalogType('Token Creature — Human')).toBe(true)
    expect(isNonPlayableCatalogType('Emblem — Elspeth')).toBe(true)
    expect(isNonPlayableCatalogType('Card')).toBe(true)
    expect(isNonPlayableCatalogType('Card // Card')).toBe(true)
    expect(isNonPlayableCatalogType('Plane — Dominaria')).toBe(true)
    expect(isNonPlayableCatalogType('Legendary Artifact — Spacecraft')).toBe(false)

    expect(isPreReleaseSpoiler({
      typeLine: 'Legendary Artifact — Spacecraft',
      releasedAt: '2026-11-13',
      importedAtDate: '2026-10-27',
    })).toBe(true)
    expect(isPreReleaseSpoiler({
      typeLine: 'Legendary Artifact — Spacecraft',
      releasedAt: '2026-10-27',
      importedAtDate: '2026-10-27',
    })).toBe(false)
    expect(isTrackedLedgerCard('Deep Space 9', 'not_legal', {
      typeLine: 'Legendary Artifact — Spacecraft',
      releasedAt: '2026-11-13',
      importedAtDate: '2026-10-27',
    })).toBe(true)

    const db = new DatabaseSync(':memory:')
    try {
      db.exec(`
        CREATE TABLE cards (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          type_line TEXT NOT NULL,
          keywords TEXT NOT NULL,
          oracle_text TEXT,
          card_faces TEXT NOT NULL,
          legalities TEXT NOT NULL,
          released_at TEXT NOT NULL
        );
        CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      `)
      db.exec("INSERT INTO metadata VALUES ('imported_at', '2026-10-27T16:02:35.376Z')")
      const ins = db.prepare('INSERT INTO cards VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      ins.run('1', 'Released Card', 'Instant', '[]', 'Draw a card.', '[]', '{"commander":"legal"}', '2026-10-01')
      ins.run('2', 'Deep Space 9', 'Legendary Artifact — Spacecraft', '["Station"]', 'Station', '[]', '{"commander":"not_legal"}', '2026-11-13')
      ins.run('3', 'Old Silver Card', 'Creature — Clown', '[]', 'Do a funny thing.', '[]', '{"commander":"not_legal"}', '2022-10-07')
      ins.run('4', 'Future Token', 'Token Creature — Borg', '[]', 'Flying', '[]', '{"commander":"not_legal"}', '2026-11-13')
      ins.run('5', 'Celebration Card', 'Card', '[]', 'Promo text', '[]', '{"commander":"not_legal"}', '2027-02-05')

      const rows = buildCardCoverageRows(db)
      expect(rows.map((r) => r.card_name)).toEqual(['Deep Space 9', 'Released Card'])
    } finally {
      db.close()
    }
  })
})

describe('catalog update diffing (scripts/update-catalog.mjs)', () => {
  it('detects newly released cards, spoilers, graduated spoilers, Oracle drift on full cards, and new keywords', async () => {
    const dir = makeTempDir()

    const writeDb = (fileName: string, importedAt: string, rows: Array<Array<string | number | null>>) => {
      const filePath = join(dir, fileName)
      const db = new DatabaseSync(filePath)
      db.exec(`
        CREATE TABLE cards (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          type_line TEXT NOT NULL,
          keywords TEXT NOT NULL,
          oracle_text TEXT,
          card_faces TEXT NOT NULL,
          legalities TEXT NOT NULL,
          set_code TEXT NOT NULL,
          released_at TEXT NOT NULL
        );
        CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      `)
      db.prepare('INSERT INTO metadata VALUES (?, ?)').run('imported_at', importedAt)
      const ins = db.prepare('INSERT INTO cards VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      for (const r of rows) ins.run(...r)
      db.close()
      return filePath
    }

    const beforePath = writeDb('before.sqlite', '2026-10-27T00:00:00.000Z', [
      ['1', 'Existing Full Card', 'Instant', '[]', 'Draw a card.', '[]', '{"commander":"legal"}', 'm21', '2020-07-03'],
      ['2', 'Deep Space 9', 'Legendary Artifact — Spacecraft', '["Station"]', 'Station', '[]', '{"commander":"not_legal"}', 'trk', '2026-11-13'],
      ['3', 'Soon Banned Card', 'Sorcery', '[]', 'Draw three cards.', '[]', '{"commander":"legal"}', 'cmr', '2020-11-20'],
    ])
    const afterPath = writeDb('after.sqlite', '2026-12-14T00:00:00.000Z', [
      ['1', 'Existing Full Card', 'Instant', '[]', 'Draw a card. (Updated reminder)', '[]', '{"commander":"legal"}', 'm21', '2020-07-03'],
      ['2', 'Deep Space 9', 'Legendary Artifact — Spacecraft', '["Station"]', 'Station', '[]', '{"commander":"legal"}', 'trk', '2026-11-13'],
      ['3', 'Soon Banned Card', 'Sorcery', '[]', 'Draw three cards.', '[]', '{"commander":"banned"}', 'cmr', '2020-11-20'],
      ['4', 'Single Secret Lair Drop', 'Creature — Elf', '["Assimilate"]', 'Assimilate.', '[]', '{"commander":"legal"}', 'sld', '2026-12-01'],
      ['5', 'Future Marvel Spoiler', 'Instant', '[]', 'Counter target spell.', '[]', '{"commander":"not_legal"}', 'mdd', '2027-04-09'],
    ])

    const before = await snapshotCatalogUniverse(beforePath)
    const after = await snapshotCatalogUniverse(afterPath)
    const diff = diffCatalogSnapshots(before, after, new Set(['Existing Full Card', 'Soon Banned Card']))

    expect(diff.added.map((c) => [c.name, c.isSpoilerOnly])).toEqual([
      ['Future Marvel Spoiler', true],
      ['Single Secret Lair Drop', false],
    ])
    expect(diff.graduatedSpoilers.map((c) => c.name)).toEqual(['Deep Space 9'])
    expect(diff.removed.map((c) => c.name)).toEqual(['Soon Banned Card'])
    expect(diff.fullCardDrift.map((c) => c.name)).toEqual(['Existing Full Card'])
    expect(diff.newKeywords).toEqual(['Assimilate'])

    const md = formatCatalogDiffMarkdown(diff)
    expect(md).toContain('Oracle-Profile Drift on Existing `full` Cards')
    expect(md).toContain('Existing Full Card')
    expect(md).toContain('Single Secret Lair Drop')
    expect(md).toContain('Graduated Spoilers (1)')
  })
})

describe('new-cards triage & package generator (scripts/new-cards-triage.mjs)', () => {
  it('classifies auto-excluded, auto-full, new mechanics, uncovered tokens, and chooses fast vs staged track', () => {
    const ledgerRows = [
      { card_name: 'Known Card', coverage_status: 'full' },
      { card_name: 'Snow-Covered Forest', coverage_status: 'unassessed' },
      { card_name: 'Draft Promo', coverage_status: 'unassessed' },
      { card_name: 'Borg Queen', coverage_status: 'unassessed' },
    ]
    const catalogCards = [
      {
        name: 'Known Card',
        type_line: 'Creature — Human',
        mana_cost: '{1}{W}',
        keywords: ['Flying'],
        oracle_text: 'Flying',
        card_faces: [],
        legalities: { commander: 'legal' },
        set_code: 'm21',
        released_at: '2020-07-03',
        tokens: [],
      },
      {
        name: 'Snow-Covered Forest',
        type_line: 'Basic Snow Land — Forest',
        scryfall_uri: 'manual:snow-covered-forest',
        cmc: 0,
        mana_cost: '',
        colors: [],
        keywords: [],
        keywordValues: {},
        keywordCosts: {},
        oracle_text: '({T}: Add {G}.)',
        card_faces: [],
        legalities: { commander: 'legal' },
        set_code: 'sld',
        released_at: '2026-12-01',
        tokens: [],
      },
      {
        name: 'Draft Promo',
        type_line: 'Artifact',
        mana_cost: '{2}',
        keywords: [],
        oracle_text: 'Reveal this card as you draft it. Note the name of the next card you draft.',
        card_faces: [],
        legalities: { commander: 'legal' },
        set_code: 'sld',
        released_at: '2026-12-01',
        tokens: [],
      },
      {
        name: 'Borg Queen',
        type_line: 'Legendary Artifact Creature — Borg Noble',
        mana_cost: '{4}{B}{B}',
        power: '4',
        toughness: '4',
        keywords: ['Assimilate'],
        oracle_text: 'When Borg Queen enters, assimilate target creature card from an opponent\'s graveyard.',
        card_faces: [],
        legalities: { commander: 'not_legal' },
        set_code: 'trk',
        released_at: '2026-11-13',
        tokens: [
          {
            name: 'Drone',
            type_line: 'Token Artifact Creature — Borg',
            oracle_text: 'Whenever this creature attacks, surveil 1.',
          },
        ],
      },
    ]

    const report = triageOpenCards({ ledgerRows, catalogCards })
    expect(report.recommendedTrack).toBe('fast-single-batch')
    expect(report.autoExcluded.map((c) => c.name)).toEqual(['Draft Promo'])
    expect(report.autoFull.map((c) => c.name)).toEqual(['Snow-Covered Forest'])
    expect(report.needsImplementation.map((c) => c.name)).toEqual(['Borg Queen'])
    expect(report.newKeywords).toEqual([{ keyword: 'Assimilate', count: 1 }])
    expect(report.uncoveredTokens.map((t) => t.name)).toEqual(['Drone'])

    const md = formatTriageMarkdown(report)
    expect(md).toContain('Fast Single-Batch Track')
    expect(md).toContain('Assimilate')
    expect(md).toContain('Drone')

    const outDir = join(makeTempDir(), 'pkgs')
    const pkgs = emitWorkPackages(report, outDir, { maxPerPackage: 10 })
    expect(pkgs).toHaveLength(1)
    expect(pkgs[0].cards[0].name).toBe('Borg Queen')
  })
})
