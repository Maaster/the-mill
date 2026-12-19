import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { gzipSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import {
  CARD_CATALOG_SCHEMA_VERSION,
  createCardCatalog,
  createReadOnlyCardCatalog,
} from '../server/card-catalog.mjs'
import { createTableServer } from '../server.mjs'

const tempDirs: string[] = []
const openCatalogs: Array<{ close?: () => void }> = []

function makeTempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'remediation-e-sqlite-'))
  tempDirs.push(dir)
  return dir
}

function makeScryfallCard(overrides: Record<string, unknown> = {}) {
  return {
    id: 'c0000000-0000-0000-0000-000000000001',
    name: 'Llanowar Elves',
    type_line: 'Creature — Elf Druid',
    scryfall_uri: 'https://scryfall.com/card/dom/168/llanowar-elves',
    image_uris: { normal: 'https://cards.scryfall.io/normal/front/c/0/c0000000-0000-0000-0000-000000000001.jpg?1700000001' },
    cmc: 1,
    mana_cost: '{G}',
    colors: ['G'],
    keywords: [],
    oracle_text: '{T}: Add {G}.',
    power: '1',
    toughness: '1',
    produced_mana: ['G'],
    set: 'dom',
    games: ['paper'],
    rarity: 'common',
    legalities: { commander: 'legal' },
    card_faces: [],
    all_parts: [],
    released_at: '2018-04-27',
    lang: 'en',
    ...overrides,
  }
}

function createFetchMock(cards: Record<string, unknown>[], { failDownload = false } = {}) {
  const gzipped = gzipSync(cards.map((card) => JSON.stringify(card)).join('\n'))
  return async (input: string | URL | Request) => {
    const url = String(input)
    if (url.includes('/bulk-data')) {
      return new Response(JSON.stringify({
        data: [{ type: 'default_cards', jsonl_download_uri: 'https://data.scryfall.io/default-cards.jsonl.gz' }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    if (failDownload) {
      return new Response('upstream error', { status: 503 })
    }
    return new Response(gzipped, { status: 200 })
  }
}

afterEach(() => {
  while (openCatalogs.length > 0) {
    openCatalogs.pop()!.close?.()
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('Remediation E — node:sqlite card catalog migration', () => {
  it('initializes a missing database file with schema_version, reopens read-only without WAL/SHM files, and supports :memory:', async () => {
    const dir = makeTempDir()
    const dbPath = join(dir, 'nested', 'cards.sqlite')

    const catalog = await createCardCatalog(dbPath)
    openCatalogs.push(catalog)
    expect(existsSync(dbPath)).toBe(true)
    expect(catalog.getStatus()).toEqual({ ready: false, cardCount: 0, importedAt: null })
    expect(catalog.getImageCount()).toBe(0)
    expect(readdirSync(join(dir, 'nested')).sort()).toEqual(['cards.sqlite'])

    const inspectDb = new DatabaseSync(dbPath, { readOnly: true })
    try {
      const row = inspectDb.prepare("SELECT value FROM metadata WHERE key = 'schema_version'").get() as { value: string } | undefined
      expect(row?.value).toBe(CARD_CATALOG_SCHEMA_VERSION)
    } finally {
      inspectDb.close()
    }

    // In-memory catalog works for tests without creating files on disk.
    const memoryCatalog = await createCardCatalog(':memory:', {
      fetchImpl: createFetchMock([makeScryfallCard()]),
    })
    openCatalogs.push(memoryCatalog)
    expect(await memoryCatalog.importAll()).toBe(1)
    expect(memoryCatalog.findCardByName('Llanowar Elves')?.id).toBe('c0000000-0000-0000-0000-000000000001')
    memoryCatalog.close()
    // close() is idempotent.
    expect(() => memoryCatalog.close()).not.toThrow()
  })

  it('skips migration when schema_version matches and runs writable migration pass only for older DB versions', async () => {
    const dir = makeTempDir()
    const dbPath = join(dir, 'cards.sqlite')
    const card = makeScryfallCard({
      id: 'c0000000-0000-0000-0000-000000000010',
      name: 'Migrated Creature',
      keywords: ['Ward'],
      oracle_text: 'Ward {2}',
    })
    const catalog = await createCardCatalog(dbPath, { fetchImpl: createFetchMock([card]) })
    await catalog.importAll()
    catalog.close()

    // Reopening an up-to-date catalog must not rewrite the file (mtime unchanged) and must not leave -wal/-shm.
    const beforeMtime = statSync(dbPath).mtimeMs
    const reopened = await createCardCatalog(dbPath)
    expect(reopened.getStatus().cardCount).toBe(1)
    expect(statSync(dbPath).mtimeMs).toBe(beforeMtime)
    expect(readdirSync(dir)).toEqual(['cards.sqlite'])
    reopened.close()

    // Simulate an older DB (missing schema_version + legacy jpg image_url + empty keyword_values).
    const legacyDb = new DatabaseSync(dbPath)
    legacyDb.exec("DELETE FROM metadata WHERE key = 'schema_version'")
    legacyDb.prepare("UPDATE cards SET image_url = ?, keyword_values = '{}' WHERE id = ?").run(
      'https://cards.scryfall.io/normal/front/c/0/c0000000-0000-0000-0000-000000000010.jpg',
      card.id,
    )
    legacyDb.close()

    const migrated = await createCardCatalog(dbPath)
    openCatalogs.push(migrated)
    const found = migrated.findCardById(card.id)
    expect(found?.image_uris?.grid).toBe('https://cards.scryfall.io/grid/front/c/0/c0000000-0000-0000-0000-000000000010.webp')
    expect(found?.keywordValues).toEqual({ Ward: 2 })
    expect(readdirSync(dir)).toEqual(['cards.sqlite'])

    const verifyDb = new DatabaseSync(dbPath, { readOnly: true })
    try {
      const row = verifyDb.prepare("SELECT value FROM metadata WHERE key = 'schema_version'").get() as { value: string } | undefined
      expect(row?.value).toBe(CARD_CATALOG_SCHEMA_VERSION)
    } finally {
      verifyDb.close()
    }
  })

  it('performs transactional .tmp atomic swap on importAll, supports queries, and cleans up on error', async () => {
    const dir = makeTempDir()
    const dbPath = join(dir, 'cards.sqlite')
    const initialCards = [
      makeScryfallCard({
        id: 'c0000000-0000-0000-0000-000000000001',
        name: 'Llanowar Elves',
        set: 'dom',
        scryfall_uri: 'https://scryfall.com/card/dom/168/llanowar-elves',
      }),
      makeScryfallCard({
        id: 'c0000000-0000-0000-0000-000000000002',
        name: 'Lightning Bolt',
        type_line: 'Instant',
        mana_cost: '{R}',
        colors: ['R'],
        oracle_text: 'Lightning Bolt deals 3 damage to any target.',
        power: undefined,
        toughness: undefined,
        produced_mana: [],
        set: 'lea',
        scryfall_uri: 'https://scryfall.com/card/lea/161/lightning-bolt',
        image_uris: { normal: 'https://cards.scryfall.io/normal/front/c/0/c0000000-0000-0000-0000-000000000002.jpg?1700000002' },
        released_at: '1993-08-05',
      }),
    ]

    let currentFetch = createFetchMock(initialCards)
    const catalog = await createCardCatalog(dbPath, { fetchImpl: (input) => currentFetch(input) })
    openCatalogs.push(catalog)

    expect(await catalog.importAll()).toBe(2)
    expect(readdirSync(dir)).toEqual(['cards.sqlite'])
    expect(catalog.getStatus().cardCount).toBe(2)
    expect(catalog.getImageCount()).toBe(2)
    expect(catalog.findCardById(initialCards[1].id)?.name).toBe('Lightning Bolt')
    expect(catalog.findCardsByIds([initialCards[0].id, initialCards[1].id]).map((c: any) => c?.name)).toEqual([
      'Llanowar Elves',
      'Lightning Bolt',
    ])
    expect(catalog.findCardsByExactName('Llanowar Elves')).toHaveLength(1)
    expect(catalog.findPlayableCardByName('Lightning Bolt')?.set).toBe('lea')
    expect(catalog.findCardByPrinting('Lightning Bolt', 'LEA', '161')?.id).toBe(initialCards[1].id)
    expect(catalog.findCardsByNameFragment('bolt').map((c: any) => c.name)).toEqual(['Lightning Bolt'])
    expect(catalog.getCreatureTypes()).toEqual(['Druid', 'Elf'])
    expect(catalog.listCardImages({ setCodes: ['dom'] })).toHaveLength(1)

    // Verify failed replaceExisting import leaves existing catalog intact with no leftover .tmp files.
    currentFetch = createFetchMock(initialCards, { failDownload: true })
    await expect(catalog.importAll(() => {}, { replaceExisting: true })).rejects.toThrow('card data file')
    expect(readdirSync(dir)).toEqual(['cards.sqlite'])
    expect(catalog.getStatus().cardCount).toBe(2)

    // Replace with updated set via atomic .tmp -> renameSync swap on Windows.
    const nextCards = [
      ...initialCards,
      makeScryfallCard({
        id: 'c0000000-0000-0000-0000-000000000003',
        name: 'Birds of Paradise',
        type_line: 'Creature — Bird',
        set: 'm12',
        scryfall_uri: 'https://scryfall.com/card/m12/165/birds-of-paradise',
        image_uris: { normal: 'https://cards.scryfall.io/normal/front/c/0/c0000000-0000-0000-0000-000000000003.jpg?1700000003' },
      }),
    ]
    currentFetch = createFetchMock(nextCards)
    const onCompleteCalls: unknown[] = []
    expect(await catalog.importAll(() => {}, {
      replaceExisting: true,
      onComplete: (summary: unknown) => onCompleteCalls.push(summary),
    })).toBe(3)
    expect(readdirSync(dir)).toEqual(['cards.sqlite'])
    expect(catalog.getStatus().cardCount).toBe(3)
    expect(catalog.getCreatureTypes()).toEqual(['Bird', 'Druid', 'Elf'])
    expect(onCompleteCalls).toEqual([{
      importedCount: 3,
      addedCardIds: ['c0000000-0000-0000-0000-000000000003'],
      updatedImageCardIds: [],
    }])

    // Read-only catalog matches the swapped DB.
    const roCatalog = await createReadOnlyCardCatalog(dbPath)
    openCatalogs.push(roCatalog)
    expect(roCatalog.getStatus().cardCount).toBe(3)
    expect(roCatalog.findCardByName('Birds of Paradise')?.id).toBe('c0000000-0000-0000-0000-000000000003')
  })

  it('closes the owned cardCatalog when tableServer.close() is called and removes sql.js from package.json', async () => {
    const dir = makeTempDir()
    const dbPath = join(dir, 'cards.sqlite')
    const tableServer = await createTableServer({
      testMode: true,
      cardDatabasePath: dbPath,
    })
    expect(typeof tableServer.cardCatalog.close).toBe('function')
    await tableServer.close()
    // On Windows, rmSync on the database file succeeds only if the SQLite handle was closed.
    rmSync(dbPath)
    expect(existsSync(dbPath)).toBe(false)

    const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8'))
    expect(pkg.dependencies?.['sql.js']).toBeUndefined()
    expect(readFileSync(join(process.cwd(), 'server', 'card-catalog.mjs'), 'utf8')).not.toContain('sql.js')
    expect(readFileSync(join(process.cwd(), 'server', 'sqlite-compat.mjs'), 'utf8')).not.toContain('sql.js')
  })
})
