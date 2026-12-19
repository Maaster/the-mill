import { afterEach, describe, expect, it } from 'vitest'
import { gzipSync } from 'node:zlib'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createCardCatalog, createReadOnlyCardCatalog, extractCollectorNumber } from '../server/card-catalog.mjs'
import { SCRYFALL_USER_AGENT } from '../server/version.mjs'

const temporaryDirectories: string[] = []
const openCatalogs: Array<{ close?: () => void }> = []

afterEach(() => {
  for (const catalog of openCatalogs.splice(0)) catalog.close?.()
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

function makeCard(overrides: Record<string, unknown> = {}) {
  return {
    id: 'card-id',
    name: 'Mirror Garden',
    type_line: 'Enchantment',
    scryfall_uri: 'https://scryfall.com/card/abc/1/mirror-garden',
    image_uris: { normal: 'https://cards.scryfall.io/normal/front/card.jpg' },
    cmc: 3,
    mana_cost: '{2}{G}',
    colors: ['G'],
    keywords: ['Convoke'],
    loyalty: '4',
    oracle_text: 'Create a token.',
    power: '2',
    toughness: '3',
    produced_mana: ['G'],
    set: 'abc',
    games: ['paper', 'mtgo'],
    rarity: 'rare',
    legalities: { commander: 'legal' },
    lang: 'en',
    released_at: '2025-01-01',
    image_updated_at: '2025-01-02T03:04:05Z',
    all_parts: [{
      id: 'token-id',
      component: 'token',
      name: 'Garden Sapling',
      type_line: 'Token Creature — Plant',
      uri: 'https://api.scryfall.com/cards/token-id',
    }, {
      id: 'emblem-id',
      component: 'combo_piece',
      name: 'Mirror Garden Emblem',
      type_line: 'Emblem',
      uri: 'https://api.scryfall.com/cards/emblem-id',
    }],
    card_faces: [
      {
        name: 'Garden',
        type_line: 'Enchantment',
        mana_cost: '{2}{G}',
        oracle_text: 'Create a token.',
        colors: ['G'],
        image_uris: { normal: 'https://cards.scryfall.io/normal/front/garden.jpg' },
      },
      {
        name: 'Sapling',
        type_line: 'Creature — Plant',
        mana_cost: '{1}{G}',
        oracle_text: 'Vigilance',
        power: '2',
        toughness: '3',
        image_uris: { normal: 'https://cards.scryfall.io/normal/back/sapling.jpg' },
      },
    ],
    ...overrides,
  }
}

describe('Scryfall card catalog', () => {
  it('imports English paper cards and persists related tokens and emblems', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'the-mill-card-catalog-'))
    temporaryDirectories.push(directory)
    const databasePath = join(directory, 'cards.sqlite')
    const cards = [
      makeCard(),
      makeCard({
        id: 'forecast-keyword-card',
        name: 'Forecast Test',
        scryfall_uri: 'https://scryfall.com/card/abc/10/forecast-test',
        keywords: ['Forecast'],
        oracle_text: 'Forecast — {1}{W}{U}, Reveal this card from your hand: Draw a card.',
        all_parts: [],
        card_faces: [],
      }),
      makeCard({
        id: 'numeric-keyword-card',
        name: 'Numeric Keyword Creature',
        type_line: 'Creature — Test',
        scryfall_uri: 'https://scryfall.com/card/abc/7/numeric-keyword-creature',
        image_uris: {
          grid: 'https://cards.scryfall.io/grid/front/numeric.webp',
          normal: 'https://cards.scryfall.io/normal/front/numeric.jpg',
        },
        keywords: ['Absorb', 'Graft', 'Backup', 'Toxic', 'Afflict', 'Bushido', 'Rampage', 'Bloodthirst', 'Renown', 'Frenzy', 'Poisonous', 'Afterlife', 'Adapt', 'Monstrosity', 'Outlast', 'Reinforce', 'Ward', 'Cycling', 'Mobilize', 'Firebending'],
        oracle_text: 'Absorb 2\nGraft 3\nBackup 2\nToxic 2\nAfflict 3\nBushido 1\nRampage 4\nBloodthirst 5\nRenown 2\nFrenzy 3\nPoisonous 1\nAfterlife 1\nAdapt 2\nMonstrosity 4\nOutlast {W}\nReinforce 3\nWard {2}\nCycling {2}\nMobilize 2\nFirebending 3',
        all_parts: [],
        card_faces: [{
          name: 'Numeric Keyword Creature',
          type_line: 'Creature — Test',
          keywords: ['Absorb', 'Graft', 'Backup', 'Toxic', 'Afflict', 'Bushido', 'Rampage', 'Bloodthirst', 'Renown', 'Frenzy', 'Poisonous', 'Afterlife', 'Adapt', 'Monstrosity', 'Outlast', 'Reinforce', 'Ward', 'Cycling', 'Mobilize', 'Firebending'],
          oracle_text: 'Absorb 2\nGraft 3\nBackup 2\nToxic 2\nAfflict 3\nBushido 1\nRampage 4\nBloodthirst 5\nRenown 2\nFrenzy 3\nPoisonous 1\nAfterlife 1\nAdapt 2\nMonstrosity 4\nOutlast {W}\nReinforce 3\nWard {2}\nCycling {2}\nMobilize 2\nFirebending 3',
        }],
      }),
      makeCard({
        id: 'colored-cycling-card',
        name: 'Colored Cycling Card',
        scryfall_uri: 'https://scryfall.com/card/abc/8/colored-cycling-card',
        keywords: ['Cycling'],
        oracle_text: 'Cycling {2}{U}',
        all_parts: [],
        card_faces: [{
          name: 'Colored Cycling Card',
          type_line: 'Sorcery',
          keywords: ['Cycling'],
          oracle_text: 'Cycling {2}{U}',
        }],
      }),
      makeCard({
        id: 'hybrid-mutate-card',
        name: 'Hybrid Mutate Card',
        type_line: 'Creature — Test',
        scryfall_uri: 'https://scryfall.com/card/abc/10/hybrid-mutate-card',
        keywords: ['Mutate'],
        oracle_text: 'Mutate {2}{B/G}{B/G}',
        all_parts: [],
        card_faces: [{
          name: 'Hybrid Mutate Card',
          type_line: 'Creature — Test',
          keywords: ['Mutate'],
          oracle_text: 'Mutate {2}{B/G}{B/G}',
        }],
      }),
      makeCard({
        id: 'new-keywords-card',
        name: 'New Keywords Creature',
        type_line: 'Creature — Test',
        scryfall_uri: 'https://scryfall.com/card/abc/9/new-keywords-creature',
        keywords: ['Protection', 'Annihilator', 'Echo', 'Unearth', 'Cumulative upkeep', 'Embalm', 'Eternalize', 'Offspring', 'Prototype', 'Encore', 'Replicate', 'Multikicker', 'Mayhem', 'Freerunning', 'Prowl', 'Miracle', 'Offering', 'Sneak', 'Saddle', 'Level Up', 'Megamorph', 'Bestow', 'Harmonize', 'Squad', 'Sunburst', 'Recover', 'Disturb', 'More Than Meets the Eye'],
        oracle_text: 'Protection from black\nAnnihilator 2\nEcho {1}{G}\nUnearth {2}{B}\nCumulative upkeep {1}\nEmbalm {2}{W}\nEternalize {2}{U}{U}\nOffspring {1}{W}\nPrototype {1}{B}{B} — 3/3\nEncore {3}{B}\nReplicate {1}{R}\nMultikicker {1}{U}\nMayhem {1}{B}\nFreerunning {2}{U}\nProwl {1}{G}\nMiracle {1}{W}\nSneak {2}{R}\nSaddle 3\nLevel up {2}\nMegamorph {3}\nBestow {4}{G}\nHarmonize {2}{G}\nSquad {1}\nRecover {1}{B}\nDisturb {2}{B}\nMore Than Meets the Eye {3}{W}\nSunburst\n{1}: Regenerate this creature.',
        all_parts: [],
        card_faces: undefined,
      }),
      makeCard({
        id: 'cumulative-life-keyword-card',
        name: 'Cumulative Life Upkeep',
        type_line: 'Enchantment',
        keywords: ['Cumulative upkeep'],
        oracle_text: 'Cumulative upkeep—Pay 2 life. (At the beginning of your upkeep, put an age counter on this permanent, then sacrifice it unless you pay its upkeep cost for each age counter on it.)',
        all_parts: [],
        card_faces: undefined,
      }),
      makeCard({
        id: 'augment-specialize-card',
        name: 'Augment Specialize Card',
        type_line: 'Creature — Host',
        scryfall_uri: 'https://scryfall.com/card/abc/13/augment-specialize-card',
        keywords: ['Augment', 'Specialize', 'Intensity'],
        oracle_text: 'Augment {2}{W}\nSpecialize {2}{U}\nStarting intensity 3',
        all_parts: [],
        card_faces: undefined,
      }),
      makeCard({
        id: 'multi-exhaust-card',
        name: 'Multi Exhaust Creature',
        type_line: 'Creature — Test',
        scryfall_uri: 'https://scryfall.com/card/abc/10/multi-exhaust-creature',
        keywords: ['Disguise', 'Dredge', 'Exhaust'],
        oracle_text: 'Disguise {2}{B}\nDredge 3\nExhaust — {2}: Put a +1/+1 counter on this creature.\nExhaust — {1}{G}: Put two +1/+1 counters on this creature.',
        all_parts: [],
        card_faces: undefined,
      }),
      makeCard({
        id: 'jungle-troll',
        name: 'Jungle Troll',
        type_line: 'Creature — Troll',
        scryfall_uri: 'https://scryfall.com/card/mh1/1/jungle-troll',
        keywords: ['Regenerate'],
        oracle_text: '{R}: Regenerate this creature.\n{G}: Regenerate this creature.',
        all_parts: [],
        card_faces: undefined,
      }),
      makeCard({
        id: 'rimebound-dead',
        name: 'Rimebound Dead',
        type_line: 'Creature — Skeleton',
        scryfall_uri: 'https://scryfall.com/card/csp/1/rimebound-dead',
        keywords: ['Regenerate'],
        oracle_text: '{S}: Regenerate this creature.',
        all_parts: [],
        card_faces: undefined,
      }),
      makeCard({
        id: 'awaken-casualty-card',
        name: 'Awaken Casualty Spell',
        type_line: 'Sorcery',
        scryfall_uri: 'https://scryfall.com/card/abc/11/awaken-casualty-spell',
        keywords: ['Awaken', 'Casualty', 'Conspire'],
        oracle_text: 'Awaken 4—{2}{U}\nCasualty 2\nConspire',
        all_parts: [],
        card_faces: undefined,
      }),
      makeCard({
        id: 'impending-card',
        name: 'Impending Test Creature',
        type_line: 'Creature — Elemental',
        scryfall_uri: 'https://scryfall.com/card/abc/12/impending-test-creature',
        keywords: ['Impending', 'Hideaway', 'Web-slinging', 'Craft', 'Mutate', 'Ripple', 'Splice onto Arcane', 'Haunt', 'Max speed'],
        oracle_text: 'Impending 4—{3}{U}\nHideaway 3\nWeb-slinging {1}{U}\nCraft with an artifact {3}{U}\nMutate {2}{G}\nRipple 4\nSplice onto Arcane {1}{U}\nHaunt\nMax speed 3',
        all_parts: [],
        card_faces: undefined,
      }),
      makeCard({
        id: 'token-id',
        name: 'Garden Sapling',
        type_line: 'Token Creature — Plant',
        scryfall_uri: 'https://scryfall.com/card/tabc/1/garden-sapling',
        all_parts: [],
        card_faces: undefined,
        image_uris: { normal: 'https://cards.scryfall.io/normal/token.jpg' },
        oracle_text: 'Vigilance',
        power: '1',
        toughness: '1',
      }),
      makeCard({
        id: 'emblem-id',
        name: 'Mirror Garden Emblem',
        type_line: 'Emblem',
        scryfall_uri: 'https://scryfall.com/card/abc/2/mirror-garden-emblem',
        all_parts: [],
        card_faces: undefined,
        image_uris: { normal: 'https://cards.scryfall.io/normal/emblem.jpg' },
        oracle_text: 'Whenever a creature enters the battlefield under your control, draw a card.',
      }),
      makeCard({
        id: 'emblem-reprint-id',
        name: 'Mirror Garden Emblem',
        type_line: 'Emblem',
        scryfall_uri: 'https://scryfall.com/card/def/2/mirror-garden-emblem',
        image_uris: { normal: 'https://cards.scryfall.io/normal/emblem-reprint.jpg' },
        all_parts: [],
        card_faces: undefined,
        set: 'def',
        released_at: '2026-01-01',
      }),
      makeCard({
        id: 'dungeon-master-id',
        name: 'Dungeon Master',
        type_line: 'Legendary Planeswalker — Dungeon Master',
        scryfall_uri: 'https://scryfall.com/card/def/3/dungeon-master',
        image_uris: { normal: 'https://cards.scryfall.io/normal/dungeon-master.jpg' },
        all_parts: [],
        card_faces: undefined,
      }),
      makeCard({
        id: 'scheme-id',
        name: 'A Scheme',
        type_line: 'Scheme',
        scryfall_uri: 'https://scryfall.com/card/def/4/a-scheme',
        image_uris: { normal: 'https://cards.scryfall.io/normal/scheme.jpg' },
        all_parts: [],
        card_faces: undefined,
      }),
      makeCard({
        id: 'battle-card-id',
        name: 'Siege Test',
        type_line: 'Battle — Siege',
        scryfall_uri: 'https://scryfall.com/card/def/7/siege-test',
        all_parts: [],
        card_faces: [{
          name: 'Siege Test',
          type_line: 'Battle — Siege',
          defense: '5',
          oracle_text: 'When this Siege is defeated, exile it, then you may cast it transformed.',
        }, {
          name: 'Siege Test Back Face',
          type_line: 'Creature — Knight',
          power: '4',
          toughness: '4',
        }],
      }),
      makeCard({
        id: 'attraction-id',
        name: 'An Attraction',
        type_line: 'Artifact — Attraction',
        scryfall_uri: 'https://scryfall.com/card/def/5/an-attraction',
        image_uris: { normal: 'https://cards.scryfall.io/normal/attraction.jpg' },
        all_parts: [],
        card_faces: undefined,
      }),
      makeCard({
        id: 'contraption-id',
        name: 'A Contraption',
        type_line: 'Artifact — Contraption',
        scryfall_uri: 'https://scryfall.com/card/def/6/a-contraption',
        image_uris: { normal: 'https://cards.scryfall.io/normal/contraption.jpg' },
        all_parts: [],
        card_faces: undefined,
      }),
      makeCard({
        id: '40255bfa-0004-45f1-a31b-17d385f09a95',
        name: 'Poison Counter',
        type_line: 'Card',
        scryfall_uri: 'https://scryfall.com/card/tone/14/poison-counter',
        image_uris: { normal: 'https://cards.scryfall.io/normal/poison-counter.jpg' },
        all_parts: [],
        card_faces: undefined,
        set: 'tone',
        rarity: 'common',
      }),
      makeCard({
        id: 'edf99449-b176-460b-afb3-14a35e3ae35a',
        name: 'Experience',
        type_line: 'Card',
        scryfall_uri: 'https://scryfall.com/card/ttdc/34/experience',
        image_uris: { normal: 'https://cards.scryfall.io/normal/experience.jpg' },
        all_parts: [],
        card_faces: undefined,
        set: 'ttdc',
        rarity: 'common',
      }),
      makeCard({
        id: '6a2c1fa5-deed-48ba-afe4-6c8ea8d9135e',
        name: 'Energy Reserve',
        type_line: 'Card',
        scryfall_uri: 'https://scryfall.com/card/tdrc/17/energy-reserve',
        image_uris: { normal: 'https://cards.scryfall.io/normal/energy-reserve.jpg' },
        all_parts: [],
        card_faces: undefined,
        set: 'tdrc',
        rarity: 'common',
      }),
      makeCard({ id: 'foreign-id', lang: 'ja' }),
      makeCard({ id: 'digital-id', games: ['mtgo'] }),
    ]
    let bulkFile = gzipSync(cards.map((card) => JSON.stringify(card)).join('\n'))
    const upstreamHeaders: string[] = []
    const fetchMock = async (input: string | URL | Request, options?: RequestInit) => {
      upstreamHeaders.push(new Headers(options?.headers).get('User-Agent') ?? '')
      return String(input).includes('/bulk-data')
        ? new Response(JSON.stringify({ data: [{ type: 'default_cards', jsonl_download_uri: 'https://data.scryfall.io/cards.jsonl.gz' }] }))
        : new Response(bulkFile)
    }
    const catalog = await createCardCatalog(databasePath, { fetchImpl: fetchMock })
    const progress: number[] = []

    expect(catalog.getCreatureTypes()).toEqual([])
    await expect(catalog.importAll((count) => progress.push(count))).resolves.toBe(24)
    expect(catalog.getCreatureTypes()).toContain('Plant')
    expect(catalog.getCreatureTypes()).toContain('Test')

    const storedCard = catalog.findCardByName('Sapling')
    expect(storedCard).toMatchObject({
      id: 'card-id',
      cmc: 3,
      mana_cost: '{2}{G}',
      colors: ['G'],
      keywords: ['Convoke'],
      loyalty: '4',
      oracle_text: 'Create a token.',
      power: '2',
      toughness: '3',
      produced_mana: ['G'],
      set: 'abc',
      games: ['paper', 'mtgo'],
      rarity: 'rare',
      image_updated_at: '2025-01-02T03:04:05Z',
      tokens: [{
        id: 'token-id',
        name: 'Garden Sapling',
        type_line: 'Token Creature — Plant',
        imageUrl: 'https://cards.scryfall.io/grid/token.webp',
        power: '1',
        toughness: '1',
      }, {
        id: 'emblem-id',
        name: 'Mirror Garden Emblem',
        type_line: 'Emblem',
        imageUrl: 'https://cards.scryfall.io/grid/emblem.webp',
        oracle_text: 'Whenever a creature enters the battlefield under your control, draw a card.',
      }],
    })
    expect(catalog.findCardByName('Siege Test')).toMatchObject({
      defense: '5',
      card_faces: [
        { name: 'Siege Test', defense: '5' },
        { name: 'Siege Test Back Face', type_line: 'Creature — Knight' },
      ],
    })
    const importedDatabase = new DatabaseSync(databasePath, { readOnly: true })
    expect((importedDatabase.prepare("SELECT legalities FROM cards WHERE id = 'card-id'").get() as { legalities: string }).legalities)
      .toBe('{"commander":"legal"}')
    expect((importedDatabase.prepare("SELECT defense FROM cards WHERE id = 'battle-card-id'").get() as { defense: string }).defense)
      .toBe('5')
    importedDatabase.close()
    expect(upstreamHeaders).toEqual([
      SCRYFALL_USER_AGENT,
      SCRYFALL_USER_AGENT,
    ])
    expect(storedCard?.card_faces?.[1]).toMatchObject({
      name: 'Sapling',
      type_line: 'Creature — Plant',
      mana_cost: '{1}{G}',
      oracle_text: 'Vigilance',
      power: '2',
      toughness: '3',
      image_uris: {
        grid: 'https://cards.scryfall.io/grid/back/sapling.webp',
      },
    })
    expect(catalog.findCardByName('Numeric Keyword Creature')?.image_uris?.grid)
      .toBe('https://cards.scryfall.io/grid/front/numeric.webp')
    expect(catalog.findCardByName('Numeric Keyword Creature')?.keywordValues).toEqual({
      Absorb: 2,
      Graft: 3,
      Backup: 2,
      Toxic: 2,
      Afflict: 3,
      Bushido: 1,
      Rampage: 4,
      Bloodthirst: 5,
      Renown: 2,
      Frenzy: 3,
      Poisonous: 1,
      Afterlife: 1,
      Adapt: 2,
      Monstrosity: 4,
      Reinforce: 3,
      Ward: 2,
      Cycling: 2,
      Mobilize: 2,
      Firebending: 3,
    })
    expect(catalog.findCardByName('Colored Cycling Card')?.keywordValues).toEqual({})
    // A cost going on with a hybrid symbol isn't cut short to {2} (open defect 2, DF7): no catalog cost.
    expect(catalog.findCardByName('Hybrid Mutate Card')?.keywordCosts?.Mutate).toBeUndefined()
    expect(catalog.findCardByName('Colored Cycling Card')?.keywordCosts?.Cycling).toEqual({
      generic: 2,
      white: 0,
      blue: 1,
      black: 0,
      red: 0,
      green: 0,
      colorless: 0,
    })
    expect(catalog.findCardByName('Forecast Test')?.keywordCosts?.Forecast).toEqual({
      generic: 1,
      white: 1,
      blue: 1,
      black: 0,
      red: 0,
      green: 0,
      colorless: 0,
    })
    expect(catalog.findCardByName('Jungle Troll')?.keywordCosts?.Regenerate).toEqual([
      { generic: 0, white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 },
      { generic: 0, white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 0 },
    ])
    expect(catalog.findCardByName('Rimebound Dead')?.keywordCosts?.Regenerate).toEqual({
      generic: 0,
      white: 0,
      blue: 0,
      black: 0,
      red: 0,
      green: 0,
      colorless: 0,
      snow: 1,
    })
    expect(catalog.findCardByName('Cumulative Life Upkeep')?.keywordCosts?.['Cumulative upkeep'])
      .toEqual({ life: 2 })
    expect(catalog.findCardByName('Multi Exhaust Creature')).toMatchObject({
      keywords: ['Disguise', 'Dredge', 'Exhaust'],
      keywordValues: { Dredge: 3 },
      keywordCosts: {
        Disguise: { generic: 2, white: 0, blue: 0, black: 1, red: 0, green: 0, colorless: 0 },
        Exhaust: [
          { generic: 2, white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
          { generic: 1, white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 0 },
        ],
      },
    })
    expect(catalog.findCardByName('Awaken Casualty Spell')).toMatchObject({
      keywordValues: { Awaken: 4, Casualty: 2 },
      keywordCosts: {
        Awaken: { generic: 2, white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 },
      },
    })
    expect(catalog.findCardByName('Impending Test Creature')).toMatchObject({
      keywordValues: { Impending: 4, Hideaway: 3, Ripple: 4, 'Max speed': 3 },
      keywordCosts: {
        Impending: { generic: 3, white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 },
        'Web-slinging': { generic: 1, white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 },
        Craft: { generic: 3, white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 },
        Mutate: { generic: 2, white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 0 },
        'Splice onto Arcane': { generic: 1, white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 },
      },
    })
    expect(catalog.findCardByName('Augment Specialize Card')).toMatchObject({
      keywordCosts: {
        Augment: { generic: 2, white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
        Specialize: { generic: 2, white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 },
      },
      startingIntensity: 3,
    })
    expect(catalog.findCardByName('New Keywords Creature')).toMatchObject({
      keywords: ['Protection', 'Annihilator', 'Echo', 'Unearth', 'Cumulative upkeep', 'Embalm', 'Eternalize', 'Offspring', 'Prototype', 'Encore', 'Replicate', 'Multikicker', 'Mayhem', 'Freerunning', 'Prowl', 'Miracle', 'Offering', 'Sneak', 'Saddle', 'Level Up', 'Megamorph', 'Bestow', 'Harmonize', 'Squad', 'Sunburst', 'Recover', 'Disturb', 'More Than Meets the Eye', 'Protection from black', 'Regenerate'],
      keywordValues: { Annihilator: 2, Saddle: 3 },
      keywordCosts: {
        Echo: { generic: 1, white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 0 },
        Unearth: { generic: 2, white: 0, blue: 0, black: 1, red: 0, green: 0, colorless: 0 },
        Regenerate: { generic: 1, white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
        'Cumulative upkeep': { generic: 1, white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
        Embalm: { generic: 2, white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
        Eternalize: { generic: 2, white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 0 },
        Offspring: { generic: 1, white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
        Prototype: { generic: 1, white: 0, blue: 0, black: 2, red: 0, green: 0, colorless: 0 },
        Encore: { generic: 3, white: 0, blue: 0, black: 1, red: 0, green: 0, colorless: 0 },
        Replicate: { generic: 1, white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 },
        Multikicker: { generic: 1, white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 },
        Mayhem: { generic: 1, white: 0, blue: 0, black: 1, red: 0, green: 0, colorless: 0 },
        Freerunning: { generic: 2, white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 },
        Prowl: { generic: 1, white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 0 },
        Miracle: { generic: 1, white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
        Sneak: { generic: 2, white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 },
        'Level up': { generic: 2, white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
        Megamorph: { generic: 3, white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
        Bestow: { generic: 4, white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 0 },
        Harmonize: { generic: 2, white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 0 },
        Squad: { generic: 1, white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
        Recover: { generic: 1, white: 0, blue: 0, black: 1, red: 0, green: 0, colorless: 0 },
        Disturb: { generic: 2, white: 0, blue: 0, black: 1, red: 0, green: 0, colorless: 0 },
        'More Than Meets the Eye': { generic: 3, white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      },
    })
    expect(catalog.findSupplementalCards()).toEqual([
      {
        id: 'scheme-id',
        name: 'A Scheme',
        type_line: 'Scheme',
        scryfall_uri: 'https://scryfall.com/card/def/4/a-scheme',
        imageUrl: 'https://cards.scryfall.io/grid/scheme.webp',
      },
      { id: '6a2c1fa5-deed-48ba-afe4-6c8ea8d9135e', name: 'Energy Reserve', type_line: 'Card', scryfall_uri: 'https://scryfall.com/card/tdrc/17/energy-reserve', imageUrl: 'https://cards.scryfall.io/grid/energy-reserve.webp', filterType: 'counter' },
      { id: 'edf99449-b176-460b-afb3-14a35e3ae35a', name: 'Experience', type_line: 'Card', scryfall_uri: 'https://scryfall.com/card/ttdc/34/experience', imageUrl: 'https://cards.scryfall.io/grid/experience.webp', filterType: 'counter' },
      { id: '40255bfa-0004-45f1-a31b-17d385f09a95', name: 'Poison Counter', type_line: 'Card', scryfall_uri: 'https://scryfall.com/card/tone/14/poison-counter', imageUrl: 'https://cards.scryfall.io/grid/poison-counter.webp', filterType: 'counter' },
    ])
    expect(catalog.findCardById('40255bfa-0004-45f1-a31b-17d385f09a95')).toMatchObject({
      name: 'Poison Counter',
      type_line: 'Card',
      image_uris: { grid: 'https://cards.scryfall.io/grid/poison-counter.webp' },
    })
    expect(catalog.findCardsByNameFragment('MIRROR').map(({ name, id }) => ({ name, id }))).toEqual([
      { name: 'Mirror Garden', id: 'card-id' },
      { name: 'Mirror Garden Emblem', id: 'emblem-reprint-id' },
      { name: 'Mirror Garden Emblem', id: 'emblem-id' },
    ])
    expect(catalog.findCardsByExactName('Mirror Garden').map(({ name, id }) => ({ name, id }))).toEqual([
      { name: 'Mirror Garden', id: 'card-id' },
    ])
    expect(catalog.findCardsByExactName('Mirror Garden Emblem').map(({ name, id }) => ({ name, id }))).toEqual([
      { name: 'Mirror Garden Emblem', id: 'emblem-reprint-id' },
      { name: 'Mirror Garden Emblem', id: 'emblem-id' },
    ])
    expect(catalog.findCardsByExactName('')).toEqual([])
    expect(catalog.findCardsByNameFragment('sapling').map(({ name }) => name)).toEqual(['Garden Sapling', 'Mirror Garden'])
    expect(catalog.findCardsByNameFragment('')).toEqual([])
    expect(catalog.findCardsByType('Attraction').map(({ name, type_line }) => ({ name, type_line }))).toEqual([
      { name: 'An Attraction', type_line: 'Artifact — Attraction' },
    ])
    expect(catalog.findCardsByType('Contraption').map(({ name, type_line }) => ({ name, type_line }))).toEqual([
      { name: 'A Contraption', type_line: 'Artifact — Contraption' },
    ])
    expect(catalog.getStatus()).toMatchObject({ ready: true, cardCount: 24 })
    expect(progress).toEqual([])
    await expect(catalog.importAll()).rejects.toThrow('already been imported')

    const reopenedCatalog = await createCardCatalog(databasePath)
    expect(reopenedCatalog.getStatus()).toMatchObject({ ready: true, cardCount: 24 })
    expect(reopenedCatalog.findCardByName('Mirror Garden')?.rarity).toBe('rare')
    catalog.close()
    reopenedCatalog.close()

    const legacyDatabase = new DatabaseSync(databasePath)
    const storedFaces = legacyDatabase.prepare("SELECT card_faces FROM cards WHERE id = 'card-id'").get() as { card_faces: string }
    const legacyFaces = JSON.parse(storedFaces.card_faces)
    for (const face of legacyFaces) {
      if (face.image_uris) delete face.image_uris.grid
    }
    legacyDatabase.prepare(
      'UPDATE cards SET image_url = ?, back_image_url = ?, card_faces = ? WHERE id = ?',
    ).run(
      'https://cards.scryfall.io/normal/front/card.jpg',
      'https://cards.scryfall.io/normal/back/sapling.jpg',
      JSON.stringify(legacyFaces),
      'card-id',
    )
    legacyDatabase.exec('ALTER TABLE cards DROP COLUMN keyword_values')
    legacyDatabase.exec('ALTER TABLE cards DROP COLUMN mana_cost')
    legacyDatabase.exec('ALTER TABLE cards DROP COLUMN image_updated_at')
    legacyDatabase.exec('ALTER TABLE cards DROP COLUMN legalities')
    legacyDatabase.exec('ALTER TABLE cards DROP COLUMN defense')
    legacyDatabase.close()

    const migratedCatalog = await createCardCatalog(databasePath, { fetchImpl: fetchMock })
    openCatalogs.push(migratedCatalog)
    expect(migratedCatalog.findCardByName('Mirror Garden')?.mana_cost).toBeUndefined()
    expect(migratedCatalog.findCardByName('Siege Test')?.defense).toBe('5')
    expect(migratedCatalog.findCardByName('Numeric Keyword Creature')?.keywordValues).toEqual({
      Absorb: 2,
      Graft: 3,
      Backup: 2,
      Toxic: 2,
      Afflict: 3,
      Bushido: 1,
      Rampage: 4,
      Bloodthirst: 5,
      Renown: 2,
      Frenzy: 3,
      Poisonous: 1,
      Afterlife: 1,
      Adapt: 2,
      Monstrosity: 4,
      Reinforce: 3,
      Ward: 2,
      Cycling: 2,
      Mobilize: 2,
      Firebending: 3,
    })
    expect(migratedCatalog.findCardByName('Mirror Garden')?.image_uris?.grid)
      .toBe('https://cards.scryfall.io/grid/front/card.webp')
    expect(migratedCatalog.findCardByName('Mirror Garden')?.card_faces?.[1]?.image_uris?.grid)
      .toBe('https://cards.scryfall.io/grid/back/sapling.webp')

    cards[0].mana_cost = '{3}{G}'
    cards[0].card_faces[0].mana_cost = '{3}{G}'
    bulkFile = gzipSync(cards.map((card) => JSON.stringify(card)).join('\n'))
    await expect(migratedCatalog.importAll(() => {}, { replaceExisting: true })).resolves.toBe(24)
    expect(migratedCatalog.findCardByName('Mirror Garden')?.mana_cost).toBe('{3}{G}')
    expect(migratedCatalog.findCardByName('Mirror Garden')?.card_faces?.[0]?.mana_cost).toBe('{3}{G}')
    expect(migratedCatalog.findCardByName('Siege Test')).toMatchObject({
      defense: '5',
      card_faces: [
        { name: 'Siege Test', defense: '5' },
        { name: 'Siege Test Back Face', type_line: 'Creature — Knight' },
      ],
    })
  }, 15000)
})


describe('playable card lookup by name (#334)', () => {
  async function catalogWith(cards: Record<string, unknown>[]) {
    const directory = mkdtempSync(join(tmpdir(), 'the-mill-card-catalog-'))
    temporaryDirectories.push(directory)
    const databasePath = join(directory, 'cards.sqlite')
    const bulkFile = gzipSync(cards.map((card) => JSON.stringify(card)).join('\n'))
    const fetchMock = async (input: string | URL | Request) => String(input).includes('/bulk-data')
      ? new Response(JSON.stringify({ data: [{ type: 'default_cards', jsonl_download_uri: 'https://data.scryfall.io/cards.jsonl.gz' }] }))
      : new Response(bulkFile)
    const catalog = await createCardCatalog(databasePath, { fetchImpl: fetchMock })
    openCatalogs.push(catalog)
    await catalog.importAll()
    return { catalog, databasePath }
  }
  const face = (name: string, typeLine: string, oracleText = '') =>
    ({ name, type_line: typeLine, oracle_text: oracleText, mana_cost: '', image_uris: { normal: `https://cards.scryfall.io/normal/front/${name}.jpg` } })
  const card = (id: string, name: string, typeLine: string, extra: Record<string, unknown> = {}) => makeCard({
    id, name, type_line: typeLine, scryfall_uri: `https://scryfall.com/card/abc/1/${id}`, oracle_text: `${name} text.`,
    all_parts: [], card_faces: [], released_at: '2020-01-01', legalities: { commander: 'legal' }, ...extra,
  })

  it('returns the playable card, not an Art Series card or another card with a face of that name, preferring the oldest printing', async () => {
    const { catalog, databasePath } = await catalogWith([
      card('strike-old', 'Lightning Strike', 'Instant', {
        set: 'ths',
        scryfall_uri: 'https://scryfall.com/card/ths/127/lightning-strike',
        released_at: '2013-09-27',
        oracle_text: 'Lightning Strike deals 3 damage to any target.',
      }),
      card('strike-new', 'Lightning Strike', 'Instant', {
        set: 'm19',
        scryfall_uri: 'https://scryfall.com/card/m19/152/lightning-strike',
        released_at: '2018-07-13',
        oracle_text: 'Lightning Strike deals 3 damage to any target.',
      }),
      card('strike-art', 'Lightning Strike // Lightning Strike', 'Card // Card', {
        set: 'amsh',
        scryfall_uri: 'https://scryfall.com/card/amsh/11/lightning-strike-lightning-strike',
        released_at: '2024-01-01',
        oracle_text: undefined,
        legalities: { commander: 'not_legal', vintage: 'not_legal' },
        card_faces: [face('Lightning Strike', 'Card'), face('Lightning Strike', 'Card')],
      }),
      card('growth', 'Rampant Growth', 'Sorcery', { released_at: '2010-01-01' }),
      card('first-year', 'Studious First-Year // Rampant Growth', 'Creature — Bear Wizard // Sorcery', {
        released_at: '2024-01-01', oracle_text: undefined,
        card_faces: [face('Studious First-Year', 'Creature — Bear Wizard'), face('Rampant Growth', 'Sorcery')] }),
      card('fire-ice', 'Fire // Ice', 'Instant // Instant', { oracle_text: undefined,
        card_faces: [face('Fire', 'Instant'), face('Ice', 'Instant')] }),
      card('old-banned', 'Sol Ring', 'Artifact', { released_at: '1993-08-05', legalities: { commander: 'banned', vintage: 'restricted' } }),
      card('old-legal', 'Sol Ring', 'Artifact', { set: 'lea', scryfall_uri: 'https://scryfall.com/card/lea/269/sol-ring', released_at: '1994-01-01' }),
      card('new-legal', 'Sol Ring', 'Artifact', { set: 'cmm', scryfall_uri: 'https://scryfall.com/card/cmm/703/sol-ring', released_at: '2023-08-04' }),
      card('star-island', 'Island', 'Basic Land — Island', {
        set: '9ed',
        scryfall_uri: 'https://scryfall.com/card/9ed/213%E2%98%85/island?utm_source=api',
        released_at: '2005-07-29',
      }),
      card('m19-other', 'Aegis of the Heavens', 'Instant', {
        set: 'm19',
        scryfall_uri: 'https://scryfall.com/card/m19/1/aegis-of-the-heavens',
        released_at: '2018-07-13',
      }),
      card('zilortha', 'Zilortha, Strength Incarnate', 'Legendary Creature — Dinosaur', {
        set: 'iko',
        scryfall_uri: 'https://scryfall.com/card/iko/275/zilortha-strength-incarnate',
        released_at: '2020-04-24',
      }),
      card('padded-cn', 'Opt', 'Instant', {
        set: 'dom',
        scryfall_uri: 'https://scryfall.com/card/dom/60/opt',
        released_at: '2018-04-27',
      }),
    ])

    const readOnlyCatalog = await createReadOnlyCardCatalog(databasePath)
    try {
      expect(extractCollectorNumber('https://scryfall.com/card/9ed/213%E2%98%85/island?utm_source=api')).toBe('213★')

      // The old lookup returns the newest card with the name on any face.
      expect(catalog.findCardByName('Lightning Strike')?.name).toBe('Lightning Strike // Lightning Strike')
      expect(catalog.findCardByName('Rampant Growth')?.name).toBe('Studious First-Year // Rampant Growth')

      for (const view of [catalog, readOnlyCatalog]) {
        expect(view.findPlayableCardByName('Lightning Strike')).toMatchObject({ id: 'strike-old', set: 'ths', collector_number: '127', type_line: 'Instant' })
        expect(view.findPlayableCardByName('lightning strike')?.id).toBe('strike-old')
        expect(view.findPlayableCardByName('Rampant Growth')).toMatchObject({ id: 'growth', type_line: 'Sorcery' })
        // The Art Series name resolves to the playable card of its face.
        expect(view.findPlayableCardByName('Lightning Strike // Lightning Strike')?.id).toBe('strike-old')
        // A face name with no card of its own resolves to the card with that face.
        expect(view.findPlayableCardByName('Fire')?.id).toBe('fire-ice')
        expect(view.findPlayableCardByName('Studious First-Year // Rampant Growth')?.id).toBe('first-year')
        // Commander-legal first, then the oldest printing.
        expect(view.findPlayableCardByName('Sol Ring')?.id).toBe('old-legal')
        expect(view.findPlayableCardByName('No Such Card')).toBeUndefined()

        // Specific printing lookup by set + collector number (#337).
        expect(view.findCardByPrinting('Lightning Strike', 'M19', '152')).toMatchObject({ id: 'strike-new', set: 'm19', collector_number: '152' })
        expect(view.findCardByPrinting('Lightning Strike', 'amsh', '11')).toMatchObject({ id: 'strike-art', set: 'amsh', collector_number: '11' })
        expect(view.findCardByPrinting('Island', '9ED', '213★')?.id).toBe('star-island')
        expect(view.findCardByPrinting('Opt', 'DOM', '060')?.id).toBe('padded-cn')
        // Set-only lookup returns the printing from that set.
        expect(view.findCardByPrinting('Lightning Strike', 'm19')?.id).toBe('strike-new')
        // Unknown set or collector number belonging to a different card does not return the wrong card.
        expect(view.findCardByPrinting('Lightning Strike', 'zzz', '999')).toBeUndefined()
        expect(view.findCardByPrinting('Lightning Strike', 'm19', '1')).toBeUndefined()
        // Flavor-name lookup (unknown Oracle name) resolves by exact (set, collectorNumber).
        expect(view.findCardByPrinting('Godzilla, King of the Monsters', 'iko', '275')?.id).toBe('zilortha')
      }
    } finally {
      readOnlyCatalog.close()
    }
  })
})
