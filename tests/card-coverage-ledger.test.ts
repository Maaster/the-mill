import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import {
  buildCardCoverageRows,
  formatCardCoverageCsv,
  parseCardCoverageCsv,
  reconcileCardCoverageRows,
} from '../scripts/seed-card-coverage-ledger.mjs'
import {
  assessBasicLand,
  assessCompiledOracleCard,
  assessKeywordOnlyCreature,
  assessKeywordOnlyPermanent,
  assessSimpleLand,
  assessSupportedCard,
  assessVanillaCreature,
  auditCardCoverageRows,
} from '../scripts/audit-card-coverage.mjs'

describe('card coverage ledger seeding', () => {
  let database: DatabaseSync | undefined

  afterEach(() => {
    database?.close()
    database = undefined
  })

  it('reconciles the ledger to Commander-legal names while preserving existing assessments', () => {
    const existingRows = [{
      card_name: 'Legal Card',
      printings: '3',
      oracle_profiles: '2',
      coverage_status: 'full',
      exclusion_reason: '',
      test_evidence: 'tests',
    }, {
      card_name: 'No Longer Eligible',
      printings: '1',
      oracle_profiles: '1',
      coverage_status: 'partial',
      exclusion_reason: '',
      test_evidence: 'old tests',
    }]
    const commanderLegalRows = [{
      card_name: 'Legal Card',
      printings: 2,
      oracle_profiles: 1,
      coverage_status: 'unassessed',
      exclusion_reason: '',
      test_evidence: '',
    }, {
      card_name: 'New Legal Card',
      printings: 1,
      oracle_profiles: 1,
      coverage_status: 'unassessed',
      exclusion_reason: '',
      test_evidence: '',
    }]

    expect(reconcileCardCoverageRows(existingRows, commanderLegalRows)).toEqual([
      {
        ...commanderLegalRows[0],
        coverage_status: 'full',
        test_evidence: 'tests',
      },
      commanderLegalRows[1],
    ])
  })

  it('groups printings by display name and preserves distinct face Oracle profiles', async () => {
    database = new DatabaseSync(':memory:')
    database.exec(`
      CREATE TABLE cards (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        type_line TEXT,
        keywords TEXT NOT NULL,
        oracle_text TEXT,
        card_faces TEXT NOT NULL,
        legalities TEXT NOT NULL DEFAULT '{"commander":"legal"}'
      );
    `)
    const insert = database.prepare(
      'INSERT INTO cards (id, name, type_line, keywords, oracle_text, card_faces) VALUES (?, ?, ?, ?, ?, ?)',
    )
    const insertWithLegality = database.prepare(
      'INSERT INTO cards (id, name, type_line, keywords, oracle_text, card_faces, legalities) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    insert.run('printing-1', 'Split, Name', 'Instant', '[]', null, JSON.stringify([
      { name: 'Front', oracle_text: 'Draw a card.' },
      { name: 'Back', oracle_text: 'Gain 2 life.' },
    ]))
    insert.run('printing-2', 'Split, Name', 'Instant', '[]', null, JSON.stringify([
      { name: 'Front', oracle_text: 'Draw a card.' },
      { name: 'Back', oracle_text: 'Gain 2 life.' },
    ]))
    insert.run('printing-3', 'Split, Name', 'Instant', '[]', null, JSON.stringify([
      { name: 'Front', oracle_text: 'Draw two cards.' },
      { name: 'Back', oracle_text: 'Gain 2 life.' },
    ]))
    insert.run('printing-4', 'Face-only Name', 'Creature', '[]', '', JSON.stringify([
      { name: 'Face-only Name', oracle_text: 'Flying' },
    ]))
    insert.run('printing-5', 'No Oracle Text', null, '[]', null, '[]')
    insert.run('printing-6', 'Vanilla Bear', 'Creature — Bear', '[]', null, '[]')
    insertWithLegality.run('printing-7', 'Banned Card', 'Sorcery', '[]', 'Draw a card.', '[]', '{"commander":"banned"}')
    insertWithLegality.run('printing-8', 'Split, Name', 'Instant', '[]', null, JSON.stringify([
      { name: 'Front', oracle_text: 'Draw three cards.' },
      { name: 'Back', oracle_text: 'Gain 2 life.' },
    ]), '{"commander":"banned"}')
    insertWithLegality.run('printing-9', 'Unknown Legality', 'Sorcery', '[]', 'Draw a card.', '[]', '{}')

    expect(() => buildCardCoverageRows(database))
      .toThrow('Card "Unknown Legality" has no Commander legality data')
    database.exec(
      "UPDATE cards SET legalities = '{\"commander\":\"not_legal\"}' WHERE id = 'printing-9'",
    )
    const rows = buildCardCoverageRows(database)
    expect(rows).toEqual([
      {
        card_name: 'Face-only Name',
        printings: 1,
        oracle_profiles: 1,
        coverage_status: 'unassessed',
        exclusion_reason: '',
        test_evidence: '',
      },
      {
        card_name: 'Split, Name',
        printings: 3,
        oracle_profiles: 2,
        coverage_status: 'unassessed',
        exclusion_reason: '',
        test_evidence: '',
      },
      {
        card_name: 'Vanilla Bear',
        printings: 1,
        oracle_profiles: 1,
        coverage_status: 'unassessed',
        exclusion_reason: '',
        test_evidence: '',
      },
    ])
    const csv = formatCardCoverageCsv(rows)
    expect(csv).toContain('"Split, Name",3,2,unassessed,,')
    expect(parseCardCoverageCsv(csv)).toEqual(rows.map((row) =>
      Object.fromEntries(Object.entries(row).map(([key, value]) => [key, String(value)]))))
    expect(parseCardCoverageCsv(`\uFEFF${csv}`)).toEqual(rows.map((row) =>
      Object.fromEntries(Object.entries(row).map(([key, value]) => [key, String(value)]))))
  })

  it('does not auto-promote untested compiled-oracle spells or ETB triggers to full', () => {
    const simpleSpell = {
      name: 'Simple Draw',
      type_line: 'Sorcery',
      scryfall_uri: 'https://scryfall.com/card/test/1/simple-draw',
      mana_cost: '{1}{U}',
      keywords: [],
      keywordValues: {},
      keywordCosts: {},
      oracle_text: 'Draw a card.',
      card_faces: [],
    }
    const wall = {
      name: 'Wall of Blossoms',
      type_line: 'Creature — Plant Wall',
      scryfall_uri: 'https://scryfall.com/card/uma/182/wall-of-blossoms',
      mana_cost: '{1}{G}',
      keywords: ['Defender'],
      keywordValues: {},
      keywordCosts: {},
      oracle_text: 'Defender\nWhen this creature enters, draw a card.',
      card_faces: [],
      power: '0',
      toughness: '4',
    }
    const ledgerRows = [
      {
        card_name: 'Simple Draw',
        printings: 1,
        oracle_profiles: 1,
        coverage_status: 'unassessed',
        exclusion_reason: '',
        test_evidence: '',
      },
      {
        card_name: 'Wall of Blossoms',
        printings: 1,
        oracle_profiles: 1,
        coverage_status: 'unassessed',
        exclusion_reason: '',
        test_evidence: '',
      },
    ]

    expect(assessCompiledOracleCard(simpleSpell)).toEqual({
      category: 'compiled-oracle-card',
      instructionTypes: ['drawCards'],
    })
    expect(assessSupportedCard(simpleSpell)).toBeNull()
    expect(assessSupportedCard(wall)).toBeNull()
    expect(auditCardCoverageRows(ledgerRows, [simpleSpell, wall])).toMatchObject({
      catalogNamesChecked: 2,
      newlyFull: 0,
      full: 0,
      unassessed: 2,
    })
    expect(ledgerRows[0].coverage_status).toBe('unassessed')
    expect(ledgerRows[1].coverage_status).toBe('unassessed')
  })

  it('preserves explicitly unsupported coverage rows in audit summaries', () => {
    const ledgerRow = {
      card_name: 'Deferred Card',
      printings: 1,
      oracle_profiles: 1,
      coverage_status: 'unsupported',
      exclusion_reason: 'Deferred by user request',
      test_evidence: '',
    }
    const card = {
      name: 'Deferred Card',
      type_line: 'Artifact',
      scryfall_uri: 'https://scryfall.com/card/test/3/deferred-card',
      mana_cost: '{1}',
      keywords: [],
      keywordValues: {},
      keywordCosts: {},
      oracle_text: '',
      card_faces: [],
    }

    expect(auditCardCoverageRows([ledgerRow], [card])).toMatchObject({
      newlyFull: 0,
      partial: 0,
      unsupported: 1,
      unassessed: 0,
    })
    expect(ledgerRow.coverage_status).toBe('unsupported')
  })

  it('recognizes only the basic lands handled by the shared mana rules', () => {
    const forest = {
      name: 'Snow-Covered Forest',
      type_line: 'Basic Snow Land — Forest',
      mana_cost: '',
      keywords: [],
      oracle_text: '({T}: Add {G}.)',
      card_faces: [],
    }

    expect(assessBasicLand(forest)).toEqual({ category: 'basic-land', instructionTypes: [] })
    expect(assessBasicLand({
      name: 'Wastes',
      type_line: 'Basic Land — Wastes',
      mana_cost: '',
      keywords: [],
      produced_mana: ['C'],
      oracle_text: '({T}: Add {C}.)',
      card_faces: [],
    })).toEqual({ category: 'basic-land', instructionTypes: [] })
    expect(assessSupportedCard({ ...forest, type_line: 'Basic Land — Cloud', oracle_text: '{T}: Add {C}.' }))
      .toBeNull()
    expect(assessSupportedCard({ ...forest, type_line: 'Basic Land', oracle_text: '{T}: Add {C}.' }))
      .toBeNull()
  })

  it('recognizes complete simple land mana and entry rules', () => {
    const land = {
      name: 'Test Dual Land',
      type_line: 'Land',
      mana_cost: '',
      keywords: [],
      produced_mana: ['G', 'W'],
      oracle_text: 'This land enters tapped unless you control two or more basic lands.\n{T}: Add {G} or {W}.',
      card_faces: [],
    }

    expect(assessSimpleLand(land)).toEqual({ category: 'simple-land', instructionTypes: [] })
    const primalBeyond = {
      ...land,
      name: 'Primal Beyond',
      produced_mana: ['B', 'C', 'G', 'R', 'U', 'W'],
      oracle_text: 'As this land enters, you may reveal an Elemental card from your hand. If you don\'t, this land enters tapped.\n{T}: Add {C}.\n{T}: Add one mana of any color. Spend this mana only to cast an Elemental spell or activate an ability of an Elemental.',
    }
    expect(assessSupportedCard(primalBeyond))
      .toEqual({ category: 'simple-land', instructionTypes: [] })
    const multiversalPassage = {
      ...land,
      name: 'Multiversal Passage',
      produced_mana: [],
      oracle_text: 'As this land enters, choose a basic land type. Then you may pay 2 life. If you don\'t, it enters tapped.\nThis land is the chosen type.',
    }
    expect(assessSupportedCard(multiversalPassage))
      .toEqual({ category: 'simple-land', instructionTypes: [] })
    const rusticClachan = {
      ...land,
      name: 'Rustic Clachan',
      scryfall_uri: 'manual:Rustic Clachan',
      keywords: ['Reinforce'],
      keywordValues: { Reinforce: 1 },
      produced_mana: ['W'],
      oracle_text: 'As this land enters, you may reveal a Kithkin card from your hand. If you don\'t, this land enters tapped.\n{T}: Add {W}.\nReinforce 1—{1}{W} ({1}{W}, Discard this card: Put a +1/+1 counter on target creature.)',
    }
    expect(assessSupportedCard(rusticClachan))
      .toEqual({ category: 'simple-land', instructionTypes: [] })
    expect(assessSimpleLand({
      ...land,
      name: 'Crossroads Village',
      type_line: 'Land — Town',
      produced_mana: ['W', 'U', 'B', 'R', 'G'],
      oracle_text: 'This land enters tapped. As it enters, choose a color.\n{T}: Add one mana of the chosen color.',
    })).toEqual({ category: 'simple-land', instructionTypes: [] })
    expect(assessSimpleLand({
      ...land,
      name: 'Black Dragon Gate',
      type_line: 'Land — Gate',
      produced_mana: ['B', 'G', 'R', 'U', 'W'],
      oracle_text: 'This land enters tapped.\nAs this land enters, choose a color other than black.\n{T}: Add {B} or one mana of the chosen color.',
    })).toEqual({ category: 'simple-land', instructionTypes: [] })
    expect(assessSimpleLand({
      ...land,
      name: 'Thriving Bluff',
      produced_mana: ['B', 'G', 'R', 'U', 'W'],
      oracle_text: 'This land enters tapped. As it enters, choose a color other than red.\n{T}: Add {R} or one mana of the chosen color.',
    })).toEqual({ category: 'simple-land', instructionTypes: [] })
    expect(assessSimpleLand({
      ...land,
      name: 'Sunken Citadel',
      type_line: 'Land — Cave',
      produced_mana: ['W', 'U', 'B', 'R', 'G'],
      oracle_text: 'This land enters tapped. As it enters, choose a color.\n{T}: Add one mana of the chosen color.\n{T}: Add two mana of the chosen color. Spend this mana only to activate abilities of land sources.',
    })).toEqual({ category: 'simple-land', instructionTypes: [] })
    expect(assessSimpleLand({
      ...land,
      name: "Valgavoth's Lair",
      type_line: 'Enchantment Land',
      keywords: ['Hexproof'],
      produced_mana: ['W', 'U', 'B', 'R', 'G'],
      oracle_text: 'Hexproof\nThis land enters tapped. As it enters, choose a color.\n{T}: Add one mana of the chosen color.',
    })).toEqual({ category: 'simple-land', instructionTypes: [] })
    expect(assessSimpleLand({
      name: 'Test Fetch Land',
      type_line: 'Land',
      mana_cost: '',
      keywords: [],
      produced_mana: [],
      oracle_text: '{T}, Sacrifice this land: Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.',
      card_faces: [],
    })).toEqual({ category: 'simple-land', instructionTypes: ['searchLibrary'] })
    expect(assessSimpleLand({
      ...land,
      oracle_text: `${land.oracle_text}\nWhen this land enters, you draw a card.`,
    })).toBeNull()
    expect(assessSimpleLand({ ...land, produced_mana: ['G'] })).toBeNull()
    expect(assessSimpleLand({
      ...land,
      oracle_text: 'When this land enters, you gain 1 life.\n{T}: Add {G} or {W}.',
    })).toEqual({ category: 'simple-land', instructionTypes: ['gainLife'] })
    expect(assessSimpleLand({
      ...land,
      name: 'Arid Archway',
      type_line: 'Land — Desert',
      produced_mana: ['C'],
      keywords: ['Surveil'],
      oracle_text: 'This land enters tapped.\nWhen this land enters, return a land you control to its owner\'s hand. If another Desert was returned this way, surveil 1. (Look at the top card of your library. You may put it into your graveyard.)\n{T}: Add {C}{C}.',
    })).toEqual({
      category: 'simple-land',
      instructionTypes: ['inspectLibrary', 'move'],
    })
    expect(assessSimpleLand({
      ...land,
      name: 'Rumble Arena',
      produced_mana: ['B', 'C', 'G', 'R', 'U', 'W'],
      keywords: ['Vigilance', 'Scry'],
      oracle_text: 'Vigilance\nWhen this land enters, scry 1. (Look at the top card of your library. You may put it on the bottom.)\n{T}: Add {C}.\n{1}, {T}: Add one mana of any color.',
    })).toEqual({ category: 'simple-land', instructionTypes: ['inspectLibrary'] })
    const plantToken = {
      name: 'Plant',
      type_line: 'Token Creature — Plant',
      scryfall_uri: 'manual:Plant',
      power: '0',
      toughness: '1',
      colors: ['G'],
    }
    expect(assessSimpleLand({
      ...land,
      name: 'Khalni Garden',
      type_line: 'Land',
      produced_mana: ['G'],
      oracle_text: 'This land enters tapped.\nWhen this land enters, create a 0/1 green Plant creature token.\n{T}: Add {G}.',
      tokens: [plantToken],
    })).toEqual({ category: 'simple-land', instructionTypes: ['createTokens'] })
    expect(assessSimpleLand({
      ...land,
      name: 'Target Opponent Damage Land',
      produced_mana: ['R', 'W'],
      oracle_text: 'This land enters tapped.\nWhen this land enters, it deals 1 damage to target opponent.\n{T}: Add {R} or {W}.',
    })).toEqual({ category: 'simple-land', instructionTypes: ['dealDamage'] })
    expect(assessSimpleLand({
      ...land,
      name: 'Target Player or Planeswalker Damage Land',
      produced_mana: ['C'],
      oracle_text: 'When this land enters, it deals 1 damage to target player or planeswalker.\n{T}: Add {C}.',
    })).toEqual({ category: 'simple-land', instructionTypes: ['dealDamage'] })
    expect(assessSimpleLand({
      ...land,
      oracle_text: 'When this land enters, it deals 1 damage to target opponent or planeswalker.\n{T}: Add {G} or {W}.',
    })).toBeNull()
    expect(assessSimpleLand({
      name: 'Thran Portal',
      type_line: 'Land — Gate',
      mana_cost: '',
      keywords: [],
      produced_mana: [],
      oracle_text: 'This land enters tapped unless you control two or fewer other lands.\nAs this land enters, choose a basic land type.\nThis land is the chosen type in addition to its other types.\nMana abilities of this land cost an additional 1 life to activate.',
      card_faces: [],
    })).toEqual({ category: 'simple-land', instructionTypes: [] })
    expect(assessSimpleLand({
      ...land,
      oracle_text: 'When this land enters, scry 1.\n{T}: Add {G} or {W}.',
    })).toEqual({ category: 'simple-land', instructionTypes: ['inspectLibrary'] })
    expect(assessSimpleLand({
      ...land,
      keywords: ['Scry'],
      oracle_text: 'When this land enters, scry 1.\n{T}: Add {G} or {W}.',
    })).toEqual({ category: 'simple-land', instructionTypes: ['inspectLibrary'] })
    expect(assessSimpleLand({
      ...land,
      keywords: ['Surveil'],
      oracle_text: 'When this land enters, surveil 1.\n{T}: Add {G} or {W}.',
    })).toEqual({ category: 'simple-land', instructionTypes: ['inspectLibrary'] })
    expect(assessSimpleLand({
      ...land,
      keywords: ['Scry'],
      oracle_text: 'When this land enters, you gain 1 life.\n{T}: Add {G} or {W}.',
    })).toBeNull()
    expect(assessSimpleLand({
      ...land,
      keywords: ['Cycling'],
      keywordValues: { Cycling: 2 },
      oracle_text: 'This land enters tapped.\n{T}: Add {G} or {W}.\nCycling {2} ({2}, Discard this card: Draw a card.)',
    })).toEqual({ category: 'simple-land', instructionTypes: [] })
    expect(assessSimpleLand({
      ...land,
      type_line: 'Artifact Land',
      keywords: ['Indestructible'],
      oracle_text: 'Indestructible\n{T}: Add {C}.',
      produced_mana: ['C'],
    })).toEqual({ category: 'simple-land', instructionTypes: [] })
    expect(assessSimpleLand({
      ...land,
      keywords: ['Cycling'],
      oracle_text: 'When this land enters, you gain 1 life.\n{T}: Add {G} or {W}.',
    })).toBeNull()
    expect(assessSimpleLand({
      ...land,
      name: 'Test Ring Without A Definition',
      produced_mana: ['R'],
      oracle_text: '{T}: Add {R}. This land deals 1 damage to you.\nThreshold — {R}, {T}, Sacrifice this land: It deals 2 damage to any target. Activate only if there are seven or more cards in your graveyard.',
    })).toBeNull()
  })

  it('audits every supported land face before marking a double-faced land complete', () => {
    const pathway = {
      name: 'Test Pathway // Test Channel',
      type_line: 'Land // Land',
      mana_cost: '',
      keywords: [],
      produced_mana: ['B', 'R'],
      oracle_text: '',
      card_faces: [
        {
          name: 'Test Pathway',
          type_line: 'Land',
          mana_cost: '',
          keywords: [],
          produced_mana: [],
          oracle_text: '{T}: Add {B}.',
        },
        {
          name: 'Test Channel',
          type_line: 'Land',
          mana_cost: '',
          keywords: [],
          produced_mana: [],
          oracle_text: '{T}: Add {R}.',
        },
      ],
    }

    expect(assessSimpleLand(pathway)).toEqual({
      category: 'simple-land',
      instructionTypes: [],
    })
    expect(assessSimpleLand({
      ...pathway,
      card_faces: [
        pathway.card_faces[0],
        { ...pathway.card_faces[1], oracle_text: 'When this land enters, draw a card.' },
      ],
    })).toBeNull()
  })

  it('ignores the imported theme-color pseudo-row when auditing Drowned', () => {
    const ledgerRow = {
      card_name: 'Drowned',
      printings: 2,
      oracle_profiles: 2,
      coverage_status: 'unassessed',
      exclusion_reason: '',
      test_evidence: '',
    }
    const drowned = {
      name: 'Drowned',
      type_line: 'Creature — Zombie',
      scryfall_uri: 'https://scryfall.com/card/ice/120/drowned',
      mana_cost: '{1}{U}',
      keywords: ['Regenerate'],
      keywordValues: {},
      keywordCosts: { Regenerate: { black: 1 } },
      oracle_text: '{B}: Regenerate this creature.',
      card_faces: [],
      power: '1',
      toughness: '1',
    }
    const themeRow = {
      name: 'Drowned',
      type_line: 'Card',
      scryfall_uri: 'catalog:theme-color-drowned',
      mana_cost: '',
      keywords: [],
      keywordValues: {},
      keywordCosts: {},
      oracle_text: '(Theme color: {U}.)',
      card_faces: [],
    }

    expect(auditCardCoverageRows([ledgerRow], [drowned, themeRow])).toMatchObject({
      newlyFull: 1,
      full: 1,
      unassessed: 0,
    })
  })

  it('marks vanilla creatures full when their generic spell path is complete', () => {
    const vanillaCreature = {
      name: 'Vanilla Bear',
      type_line: 'Creature — Bear',
      scryfall_uri: 'https://scryfall.com/card/test/6/vanilla-bear',
      mana_cost: '{1}{G}',
      keywords: [],
      keywordValues: {},
      keywordCosts: {},
      oracle_text: '',
      card_faces: [],
      power: '2',
      toughness: '2',
    }
    const ledgerRow = {
      card_name: 'Vanilla Bear',
      printings: 2,
      oracle_profiles: 1,
      coverage_status: 'unassessed',
      exclusion_reason: '',
      test_evidence: '',
    }

    expect(assessVanillaCreature(vanillaCreature)).toEqual({
      category: 'vanilla-creature',
      instructionTypes: [],
    })
    expect(auditCardCoverageRows([ledgerRow], [
      vanillaCreature,
      { ...vanillaCreature, scryfall_uri: 'https://scryfall.com/card/test/7/vanilla-bear' },
    ])).toMatchObject({
      newlyFull: 1,
      full: 1,
      partial: 0,
      unassessed: 0,
    })
    expect(ledgerRow).toMatchObject({
      coverage_status: 'full',
      test_evidence: 'tests/rules-engine-01.test.ts',
    })
    expect(assessVanillaCreature({ ...vanillaCreature, oracle_text: 'Flying' })).toBeNull()
    expect(assessVanillaCreature({ ...vanillaCreature, power: '*' })).toBeNull()
    expect(assessVanillaCreature({ ...vanillaCreature, mana_cost: '{B/G}' })).toMatchObject({
      category: 'vanilla-creature',
    })
  })

  it('promotes audited keyword-only creatures when their generic spell path is supported', () => {
    const supportedKeywords = {
      name: 'Keyword Creature',
      type_line: 'Creature — Bird',
      scryfall_uri: 'https://scryfall.com/card/test/3/keyword-creature',
      mana_cost: '{1}{W}',
      keywords: ['Flying', 'Vigilance'],
      keywordValues: {},
      keywordCosts: {},
      oracle_text: 'Flying, vigilance',
      card_faces: [],
      power: '2',
      toughness: '2',
    }
    const ledgerRow = {
      card_name: 'Keyword Creature',
      printings: 2,
      oracle_profiles: 1,
      coverage_status: 'partial',
      exclusion_reason: '',
      test_evidence: 'tests/combat-rules.test.ts; tests/rules-engine-01.test.ts',
    }

    expect(assessKeywordOnlyCreature(supportedKeywords)).toEqual({
      category: 'keyword-only-creature',
      keywords: ['flying', 'vigilance'],
      instructionTypes: [],
    })
    expect(assessKeywordOnlyPermanent(supportedKeywords)).toBeNull()
    const hybridCostCreature = { ...supportedKeywords, mana_cost: '{B/G}' }
    expect(assessKeywordOnlyCreature(hybridCostCreature)).toMatchObject({
      category: 'keyword-only-creature',
      keywords: ['flying', 'vigilance'],
    })
    expect(assessKeywordOnlyPermanent(hybridCostCreature)).toBeNull()
    expect(auditCardCoverageRows([ledgerRow], [
      supportedKeywords,
      {
        ...supportedKeywords,
        scryfall_uri: 'https://scryfall.com/card/test/4/keyword-creature-token',
        type_line: 'Token Creature — Bird',
      },
    ])).toMatchObject({
      newlyFull: 1,
      promotedPartial: 1,
      newlyPartial: 0,
      full: 1,
      partial: 0,
      unassessed: 0,
    })
    expect(ledgerRow).toMatchObject({
      coverage_status: 'full',
      test_evidence: 'tests/combat-rules.test.ts; tests/rules-engine-01.test.ts',
    })
  })

  it('keeps keyword cards unassessed when their text or play path is not verified', () => {
    const keywordCreature = {
      name: 'Unverified Keyword Creature',
      type_line: 'Creature — Bird',
      scryfall_uri: 'https://scryfall.com/card/test/5/unverified-keyword-creature',
      mana_cost: '{1}{W}',
      keywords: ['Flying'],
      keywordValues: {},
      keywordCosts: {},
      oracle_text: 'Flying\nWhen this creature enters, draw a card.',
      card_faces: [],
    }

    expect(assessKeywordOnlyPermanent(keywordCreature)).toBeNull()
    expect(assessKeywordOnlyPermanent({
      ...keywordCreature,
      oracle_text: 'Flying',
      keywords: ['Unsupported Keyword'],
    })).toBeNull()
    expect(assessKeywordOnlyPermanent({
      ...keywordCreature,
      oracle_text: 'Flying',
      type_line: 'Instant',
    })).toBeNull()
    expect(assessKeywordOnlyPermanent({
      ...keywordCreature,
      keywords: ['Landfall'],
      oracle_text: 'Landfall — Whenever a land enters, draw a card.',
    })).toBeNull()
    expect(assessKeywordOnlyPermanent({
      ...keywordCreature,
      keywords: ['Prowess'],
      oracle_text: 'Prowess (Whenever you cast a noncreature spell, this creature gets +1/+1 until end of turn.)',
    })).toMatchObject({
      category: 'keyword-only-permanent',
      keywords: ['prowess'],
    })
  })

  it('audits generic Prowess, Fabricate, Modular, Backup, and Riot creatures', () => {
    const cases = [
      {
        keyword: 'Prowess',
        text: 'Prowess (Whenever you cast a noncreature spell, this creature gets +1/+1 until end of turn.)',
      },
      { keyword: 'Fabricate', value: 2, text: 'Fabricate 2' },
      { keyword: 'Modular', value: 1, text: 'Modular 1' },
      { keyword: 'Backup', value: 1, text: 'Backup 1' },
      { keyword: 'Riot', text: 'Riot' },
      { keyword: 'Enlist', text: 'Enlist' },
      { keyword: 'Improvise', text: 'Improvise' },
      { keyword: 'Morph', text: 'Morph {3}', cost: { Morph: { generic: 3 } } },
      {
        keyword: 'Afterlife',
        value: 1,
        text: 'Afterlife 1',
        tokens: [{
          name: 'Spirit',
          type_line: 'Token Creature — Spirit',
          scryfall_uri: 'token:spirit',
          power: '1',
          toughness: '1',
        }],
      },
      { keyword: 'Devour', value: 2, text: 'Devour 2' },
      { keyword: 'Amplify', value: 1, text: 'Amplify 1' },
      { keyword: 'Increment', text: 'Increment' },
      { keyword: 'Sunburst', text: 'Sunburst' },
      { keyword: 'Assist', text: 'Assist' },
      { keyword: 'Partner', text: 'Partner' },
      {
        keyword: 'Mountaincycling',
        text: 'Mountaincycling {2}',
        cost: { Mountaincycling: { generic: 2 } },
      },
      { keyword: 'Graft', value: 1, text: 'Graft 1' },
      {
        keyword: 'Regenerate',
        text: '{R}: Regenerate this creature.\n{G}: Regenerate this creature.',
        cost: {
          Regenerate: [
            { red: 1 },
            { green: 1 },
          ],
        },
      },
      {
        keyword: 'Regenerate',
        text: '{S}: Regenerate this creature. ({S} can be paid with one mana from a snow source.)',
        cost: { Regenerate: { snow: 1 } },
      },
    ]

    for (const [index, { keyword, value, text, cost, tokens }] of cases.entries()) {
      const card = {
        name: `${keyword} Creature`,
        type_line: 'Creature — Bird',
        scryfall_uri: `https://scryfall.com/card/test/${index + 1}/${keyword.toLocaleLowerCase('en')}`,
        mana_cost: '{1}{G}',
        keywords: [keyword],
        keywordValues: value === undefined ? {} : { [keyword]: value },
        keywordCosts: cost ?? {},
        oracle_text: text,
        card_faces: [],
        power: '2',
        toughness: '2',
        tokens,
      }
      expect(assessKeywordOnlyCreature(card)).toMatchObject({
        category: 'keyword-only-creature',
        keywords: [keyword.toLocaleLowerCase('en')],
      })
      if (keyword === 'Afterlife') {
        expect(assessKeywordOnlyCreature({ ...card, tokens: undefined })).toBeNull()
      }
    }

    expect(assessKeywordOnlyCreature({
      name: 'Ambush Viper',
      type_line: 'Creature — Snake',
      scryfall_uri: 'https://scryfall.com/card/isd/165/ambush-viper',
      mana_cost: '{1}{G}',
      keywords: ['Flash', 'Deathtouch'],
      keywordValues: {},
      keywordCosts: {},
      oracle_text: 'Flash\nDeathtouch',
      card_faces: [],
      power: '2',
      toughness: '1',
    })).toMatchObject({
      category: 'keyword-only-creature',
      keywords: ['deathtouch', 'flash'],
    })
    expect(assessKeywordOnlyCreature({
      name: 'Abbey Gargoyles',
      type_line: 'Creature — Gargoyle',
      scryfall_uri: 'https://scryfall.com/card/hml/1/abbey-gargoyles',
      mana_cost: '{2}{W}{W}',
      keywords: ['Flying', 'Protection', 'Protection from red'],
      keywordValues: {},
      keywordCosts: {},
      oracle_text: 'Flying, protection from red',
      card_faces: [],
      power: '3',
      toughness: '4',
    })).toMatchObject({ category: 'keyword-only-creature' })
    expect(assessKeywordOnlyCreature({
      name: 'Repeated Cascade Creature',
      type_line: 'Creature — Beast',
      scryfall_uri: 'https://scryfall.com/card/test/20/repeated-cascade',
      mana_cost: '{3}{G}{U}',
      keywords: ['Cascade'],
      keywordValues: {},
      keywordCosts: {},
      oracle_text: 'Cascade, cascade',
      card_faces: [],
      power: '3',
      toughness: '3',
    })).toMatchObject({ category: 'keyword-only-creature', keywords: ['cascade'] })
    expect(assessKeywordOnlyCreature({
      name: 'Repeated Soulshift Creature',
      type_line: 'Creature — Spirit',
      scryfall_uri: 'https://scryfall.com/card/test/21/repeated-soulshift',
      mana_cost: '{3}{B}',
      keywords: ['Soulshift'],
      keywordValues: { Soulshift: 3 },
      keywordCosts: {},
      oracle_text: 'Soulshift 3, soulshift 3',
      card_faces: [],
      power: '3',
      toughness: '3',
    })).toMatchObject({ category: 'keyword-only-creature', keywords: ['soulshift'] })
  })

  it('recognizes keyword reminder text only when the keyword data supports the ability', () => {
    const wardCreature = {
      name: 'Ward Creature',
      type_line: 'Creature — Bird',
      scryfall_uri: 'https://scryfall.com/card/test/6/ward-creature',
      mana_cost: '{1}{W}',
      keywords: ['Flying', 'Ward'],
      keywordValues: { Ward: 2 },
      keywordCosts: {},
      oracle_text: 'Flying (This creature can\'t be blocked except by creatures with flying or reach.), Ward {2} (Whenever this creature becomes the target of a spell or ability an opponent controls, counter it unless that player pays {2}.)',
      card_faces: [],
      power: '2',
      toughness: '2',
    }
    expect(assessKeywordOnlyCreature(wardCreature)).toMatchObject({
      category: 'keyword-only-creature',
      keywords: ['flying', 'ward'],
    })
    expect(assessKeywordOnlyCreature({
      ...wardCreature,
      keywordValues: {},
    })).toBeNull()

    const castingKeywordsCreature = {
      ...wardCreature,
      name: 'Casting Keywords Creature',
      scryfall_uri: 'https://scryfall.com/card/test/8/casting-keywords-creature',
      keywords: ['Cascade', 'Convoke', 'Delve', 'Firebending', 'Mobilize', 'Soulbond'],
      keywordValues: { Firebending: 1, Mobilize: 1 },
      oracle_text: 'Cascade (When you cast this spell, exile cards until you exile a nonland card that costs less. You may cast it without paying its mana cost.), Convoke (Your creatures can help cast this spell.), Delve (Each card you exile from your graveyard pays for {1}.), Firebending 1 (Whenever this creature attacks, add {R}.), Mobilize 1 (Whenever this creature attacks, create a tapped and attacking 1/1 red Warrior creature token.), Soulbond (When this creature enters, you may pair it with another unpaired creature.)',
    }
    expect(assessKeywordOnlyCreature(castingKeywordsCreature)).toMatchObject({
      category: 'keyword-only-creature',
      keywords: ['cascade', 'convoke', 'delve', 'firebending', 'mobilize', 'soulbond'],
    })

    const ravenousCreature = {
      ...wardCreature,
      name: 'Ravenous Creature',
      scryfall_uri: 'https://scryfall.com/card/test/7/ravenous-creature',
      mana_cost: '{X}{G}',
      keywords: ['Ravenous'],
      keywordValues: {},
      oracle_text: 'Ravenous (This creature enters the battlefield with X +1/+1 counters on it.)',
    }
    expect(assessKeywordOnlyCreature(ravenousCreature)).toMatchObject({
      category: 'keyword-only-creature',
      keywords: ['ravenous'],
    })
  })
})
