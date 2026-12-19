import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { io as createClient } from 'socket.io-client'
import '../server/rules-engine.mjs'
import { createTableServer } from '../server.mjs'
import { getCardSpellDefinition } from '../server/card-rules.mjs'
import { openCatalogCopy } from '../server/card-scripts/generated/surfaces.mjs'
import { resolveCatalogCollectionEntry, toDeckCard, withLocalCatalogData } from '../server/decks/deck-cards.mjs'

// #334: a deck card gets its rules data from the playable card for its name,
// and keeps the art the player imported (an alternate-art or Art Series
// printing included).
describe('deck cards', () => {
  it('keep the imported art and take the rules data from the playable card', async () => {
    const catalog = await openCatalogCopy('data/cards.sqlite')
    // An Art Series printing as a deck import may send it.
    const imported = {
      name: 'Lightning Strike // Lightning Strike',
      type_line: 'Card // Card',
      imageUrl: 'https://cards.scryfall.io/grid/front/art-series-strike.webp',
      backImageUrl: 'https://cards.scryfall.io/grid/back/art-series-strike.webp',
      scryfall_uri: 'https://scryfall.com/card/amsh/11/lightning-strike-lightning-strike',
      tags: ['other'],
      keywords: [],
      cmc: 0,
      tokens: [],
    }
    const deckCard = toDeckCard(withLocalCatalogData(imported,
      catalog.findPlayableCardByName(imported.name)), 'deck-card-1')

    expect(deckCard).toMatchObject({
      id: 'deck-card-1',
      // What the player sees: the imported printing.
      imageUrl: imported.imageUrl,
      backImageUrl: imported.backImageUrl,
      scryfall_uri: imported.scryfall_uri,
      tags: imported.tags,
      // What the rules read: the playable card.
      name: 'Lightning Strike',
      type_line: 'Instant',
      mana_cost: '{1}{R}',
      cmc: 2,
      oracle_text: 'Lightning Strike deals 3 damage to any target.',
    })
    expect(getCardSpellDefinition(deckCard)).toMatchObject({ speed: 'instant', manaCost: { generic: 1, red: 1 } })

    // A card whose name is a face of a newer card (Rampant Growth).
    const growth = toDeckCard(withLocalCatalogData({ ...imported, name: 'Rampant Growth', type_line: 'Sorcery' },
      catalog.findPlayableCardByName('Rampant Growth')), 'deck-card-2')
    expect(growth).toMatchObject({ name: 'Rampant Growth', type_line: 'Sorcery', imageUrl: imported.imageUrl })
    expect(getCardSpellDefinition(growth)).toMatchObject({ speed: 'sorcery' })
  }, 60_000)

  it('resolves chosen alternate-art & Art Series printings with playable rules and falls back to the oldest printing (#337)', async () => {
    const catalog = await openCatalogCopy('data/cards.sqlite')
    try {
      // Name-only resolution falls back to the oldest playable printing.
      const defaultStrike = resolveCatalogCollectionEntry(catalog, { name: 'Lightning Strike' })
      expect(defaultStrike).toMatchObject({
        name: 'Lightning Strike',
        set: 'ths',
        collector_number: '127',
        type_line: 'Instant',
      })
      const defaultSolRing = resolveCatalogCollectionEntry(catalog, { name: 'Sol Ring' })
      expect(defaultSolRing).toMatchObject({
        name: 'Sol Ring',
        set: 'lea',
        collector_number: '269',
        type_line: 'Artifact',
      })

      // Alternate-art printing keeps its image/URI and gets the playable rules data.
      const m19Strike = resolveCatalogCollectionEntry(catalog, {
        name: 'Lightning Strike',
        set: 'm19',
        collectorNumber: '152',
      })
      const sldStrike = resolveCatalogCollectionEntry(catalog, {
        name: 'Lightning Strike',
        set: 'sld',
        collectorNumber: '724',
      })
      expect(m19Strike).toMatchObject({
        name: 'Lightning Strike',
        set: 'm19',
        collector_number: '152',
        type_line: 'Instant',
        oracle_text: 'Lightning Strike deals 3 damage to any target.',
      })
      expect(sldStrike).toMatchObject({
        name: 'Lightning Strike',
        set: 'sld',
        collector_number: '724',
        type_line: 'Instant',
      })
      expect(m19Strike?.image_uris?.grid).not.toBe(defaultStrike?.image_uris?.grid)
      expect(sldStrike?.image_uris?.grid).not.toBe(m19Strike?.image_uris?.grid)

      // Art Series printing keeps its front & back images and Scryfall URI, while taking playable rules.
      const artSeriesStrike = resolveCatalogCollectionEntry(catalog, {
        name: 'Lightning Strike',
        set: 'amsh',
        collectorNumber: '11',
      })
      expect(artSeriesStrike).toMatchObject({
        name: 'Lightning Strike',
        set: 'amsh',
        collector_number: '11',
        type_line: 'Instant',
        mana_cost: '{1}{R}',
        cmc: 2,
        oracle_text: 'Lightning Strike deals 3 damage to any target.',
      })
      expect(artSeriesStrike?.scryfall_uri).toContain('/amsh/11/')
      expect(artSeriesStrike?.image_uris?.grid).toBeTruthy()
      expect(artSeriesStrike?.backImageUrl).toBeTruthy()
      expect(getCardSpellDefinition(toDeckCard(withLocalCatalogData({
        ...artSeriesStrike,
        imageUrl: artSeriesStrike?.image_uris?.grid,
      }, catalog.findPlayableCardByName('Lightning Strike')), 'art-1'))).toMatchObject({
        speed: 'instant',
        manaCost: { generic: 1, red: 1 },
      })

      // Unknown set or collector number belonging to a different card falls back to the oldest playable printing.
      const unknownPrinting = resolveCatalogCollectionEntry(catalog, {
        name: 'Lightning Strike',
        set: 'zzz',
        collectorNumber: '999',
      })
      expect(unknownPrinting?.id).toBe(defaultStrike?.id)
      const mismatchedCollector = resolveCatalogCollectionEntry(catalog, {
        name: 'Lightning Strike',
        set: 'm19',
        collectorNumber: '1',
      })
      expect(mismatchedCollector?.id).toBe(defaultStrike?.id)
    } finally {
      catalog.close()
    }
  }, 60_000)

  const servers: Array<Awaited<ReturnType<typeof createTableServer>>> = []
  const clients: Array<ReturnType<typeof createClient>> = []
  const tempDirs: string[] = []
  afterEach(async () => {
    while (clients.length > 0) clients.pop()!.disconnect()
    while (servers.length > 0) await servers.pop()!.close()
    while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true })
  })

  it('serves distinct printings on /api/cards/collection and preserves chosen art on import-deck (#337)', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'the-mill-deck-cards-'))
    tempDirs.push(tempDir)
    const catalog = await openCatalogCopy('data/cards.sqlite')
    const server = await createTableServer({
      port: 0,
      host: '127.0.0.1',
      testMode: true,
      statePath: join(tempDir, 'table-state.json'),
      savedDecksPath: join(tempDir, 'saved-decks.json'),
      playerProfilesPath: join(tempDir, 'player-profiles.json'),
      cardCatalog: {
        getStatus: () => ({ ready: true, cardCount: 100000, importedAt: '2026-01-01T00:00:00.000Z' }),
        isImporting: () => false,
        findCardById: (id: string) => catalog.findCardById(id),
        findCardByName: (name: string) => catalog.findCardByName(name),
        findPlayableCardByName: (name: string) => catalog.findPlayableCardByName(name),
        findCardByPrinting: (name: string, set: string, cn?: string) => catalog.findCardByPrinting(name, set, cn),
        findSupplementalCards: () => [],
        getCreatureTypes: () => [],
      },
    })
    servers.push(server)
    try {
      const port = await server.listen(0, '127.0.0.1')
      const res = await fetch(`http://127.0.0.1:${port}/api/cards/collection`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifiers: [
            { name: 'Lightning Strike', set: 'm19', collectorNumber: '152' },
            { name: 'Lightning Strike', set: 'sld', collectorNumber: '724' },
            { name: 'Lightning Strike', set: 'zzz', collectorNumber: '999' },
            { name: 'Lightning Strike' },
          ],
        }),
      })
      expect(res.status).toBe(200)
      const body = await res.json() as {
        ready: boolean
        data: Array<{ set: string; collector_number: string; scryfall_uri: string; image_uris?: { grid?: string }; type_line: string; name: string }>
        not_found: unknown[]
        results: Array<{ set: string; collector_number: string; scryfall_uri: string; image_uris?: { grid?: string }; type_line: string; name: string } | null>
      }
      expect(body.ready).toBe(true)
      expect(body.not_found).toEqual([])
      expect(body.results).toHaveLength(4)
      expect(body.results[0]).toMatchObject({ name: 'Lightning Strike', set: 'm19', collector_number: '152', type_line: 'Instant' })
      expect(body.results[1]).toMatchObject({ name: 'Lightning Strike', set: 'sld', collector_number: '724', type_line: 'Instant' })
      expect(body.results[2]).toMatchObject({ name: 'Lightning Strike', set: 'ths', collector_number: '127', type_line: 'Instant' })
      expect(body.results[3]).toMatchObject({ name: 'Lightning Strike', set: 'ths', collector_number: '127', type_line: 'Instant' })

      const client = createClient(`http://127.0.0.1:${port}`, { transports: ['websocket'] })
      clients.push(client)
      await new Promise((resolve) => client.emit('claim-seat', 1, resolve))

      const sldCard = body.results[1]!
      const importRes = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
        client.emit('import-deck', {
          deckName: 'Alt Art Test',
          commanderCards: [],
          sideboard: [],
          mainDeck: [{
            name: sldCard.name,
            type_line: sldCard.type_line,
            imageUrl: sldCard.image_uris!.grid!,
            scryfall_uri: sldCard.scryfall_uri,
            cmc: 2,
            mana_cost: '{1}{R}',
            keywords: [],
            keywordValues: {},
            tags: ['Instant'],
            tokens: [],
          }],
        }, resolve)
      })
      expect(importRes).toMatchObject({ ok: true })
      expect(server.seats[0].mainDeck[0]).toMatchObject({
        name: 'Lightning Strike',
        type_line: 'Instant',
        imageUrl: sldCard.image_uris!.grid!,
        scryfall_uri: sldCard.scryfall_uri,
        oracle_text: 'Lightning Strike deals 3 damage to any target.',
      })
    } finally {
      catalog.close()
    }
  }, 60_000)
})
