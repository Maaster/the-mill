// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchScryfallCollection, filterLibraryCards, getCardBackImageUrl, getCardImageUrl, getCardTags, getDeckEntryKey, getDeckMechanicRequirements, getDeckUrlImporter, parseDecklist } from '../src/services/deck-data.ts'
import { fetchArchidektDeck, formatArchidektDecklist, getArchidektDeckId } from '../server/decks/archidekt-deck.mjs'
import { fetchMoxfieldDeck, formatMoxfieldDecklist, getMoxfieldDeckId } from '../server/decks/moxfield-deck.mjs'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('deck URL import routing', () => {
  it('selects the importer from the public HTTPS hostname', () => {
    expect(getDeckUrlImporter('https://www.moxfield.com/decks/abc')).toEqual({
      providerName: 'Moxfield',
      eventName: 'fetch-moxfield-deck',
    })
    expect(getDeckUrlImporter('https://archidekt.com/decks/123')).toEqual({
      providerName: 'Archidekt',
      eventName: 'fetch-archidekt-deck',
    })
  })

  it('rejects insecure and unrelated URLs', () => {
    expect(() => getDeckUrlImporter('http://moxfield.com/decks/abc')).toThrow('public HTTPS')
    expect(() => getDeckUrlImporter('https://moxfield.com.example/decks/abc')).toThrow('Moxfield or Archidekt')
  })
})

describe('parseDecklist', () => {
  it('separates sections and combines duplicate names case-insensitively', () => {
    const result = parseDecklist(`// Commander list
Deck:
2 Llanowar Elves
1x Forest
1 llanowar elves

Sideboard
2 Negate`)

    expect(result).toEqual({
      commanders: [],
      main: [
        { name: 'Llanowar Elves', quantity: 3 },
        { name: 'Forest', quantity: 1 },
      ],
      sideboard: [{ name: 'Negate', quantity: 2 }],
    })
  })

  it('reports malformed lines with their source line number', () => {
    expect(() => parseDecklist('Deck\n1 Llanowar Elves\nnot a card line'))
      .toThrow('Line 3: use a quantity followed by a card name.')
  })

  it('rejects empty main decks and quantities over the copy limit', () => {
    expect(() => parseDecklist('Sideboard\n1 Negate')).toThrow('Add at least one card under Deck.')
    expect(() => parseDecklist('251 Llanowar Elves')).toThrow('enter a valid card quantity and name')
    expect(() => parseDecklist('250 Llanowar Elves\n1 llanowar elves')).toThrow('exceeds the 250-copy limit')
  })

  it('rejects more than two cards in the commander section', () => {
    expect(() => parseDecklist('Commander\n3 Ranar\nDeck\n1 Island'))
      .toThrow('A deck cannot have more than two commanders.')
  })

  it('parses set codes and collector numbers, keeps distinct printings separate, and preserves parenthesized card names', () => {
    const result = parseDecklist(`Commander
1 Ranar the Ever-Watchful (KHC) 2 *F*

Deck
1 Lightning Strike (M19) 152
1 Lightning Strike (SLD) 724 *E*
2 Forest (LEA) 294
1 Forest (lea) 294
2 Forest (THB) 254 [Land] ^Have,#37d67a^
1 Sol Ring (PLST) C19-221
1 Island (9ED) 213★
1 Opt (DOM)
1 Hazmat Suit (Used)
1 Hazmat Suit (Used) (UST) 154

Sideboard
1 Negate (STA) 18`)

    expect(result).toEqual({
      commanders: [{ name: 'Ranar the Ever-Watchful', quantity: 1, set: 'khc', collectorNumber: '2' }],
      main: [
        { name: 'Lightning Strike', quantity: 1, set: 'm19', collectorNumber: '152' },
        { name: 'Lightning Strike', quantity: 1, set: 'sld', collectorNumber: '724' },
        { name: 'Forest', quantity: 3, set: 'lea', collectorNumber: '294' },
        { name: 'Forest', quantity: 2, set: 'thb', collectorNumber: '254' },
        { name: 'Sol Ring', quantity: 1, set: 'plst', collectorNumber: 'C19-221' },
        { name: 'Island', quantity: 1, set: '9ed', collectorNumber: '213★' },
        { name: 'Opt', quantity: 1, set: 'dom' },
        { name: 'Hazmat Suit (Used)', quantity: 1 },
        { name: 'Hazmat Suit (Used)', quantity: 1, set: 'ust', collectorNumber: '154' },
      ],
      sideboard: [{ name: 'Negate', quantity: 1, set: 'sta', collectorNumber: '18' }],
    })

    expect(() => parseDecklist('200 Forest (LEA) 294\n51 Forest (THB) 254'))
      .toThrow('exceeds the 250-copy limit')
  })
})

describe('Moxfield deck import', () => {
  it('requires the approved User-Agent and spaces queued requests by three seconds', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}'))
    expect(() => fetchMoxfieldDeck('unmocked', { userAgent: 'approved-agent' }))
      .toThrow('Moxfield API requests are disabled in tests')
    expect(() => fetchMoxfieldDeck('missing-agent', { userAgent: '', fetchImpl: fetchMock }))
      .toThrow('Moxfield API User-Agent is not configured.')
    expect(fetchMock).not.toHaveBeenCalled()

    vi.useFakeTimers()
    const startedAt: number[] = []
    const timedFetchMock = vi.fn(async (_url: string, options: RequestInit) => {
      startedAt.push(Date.now())
      expect(new Headers(options.headers).get('User-Agent')).toBe('approved-agent')
      return new Response('{}')
    })
    const firstRequest = fetchMoxfieldDeck('first', { userAgent: 'approved-agent', fetchImpl: timedFetchMock })
    const secondRequest = fetchMoxfieldDeck('second', { userAgent: 'approved-agent', fetchImpl: timedFetchMock })

    await vi.advanceTimersByTimeAsync(0)
    expect(timedFetchMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(2999)
    expect(timedFetchMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    await Promise.all([firstRequest, secondRequest])

    expect(startedAt[1] - startedAt[0]).toBeGreaterThanOrEqual(3000)
  })

  it('accepts public Moxfield deck links and extracts the deck ID', () => {
    expect(getMoxfieldDeckId('https://moxfield.com/decks/s-OzxhRu-EuVlj0EK0_rWw'))
      .toBe('s-OzxhRu-EuVlj0EK0_rWw')
    expect(getMoxfieldDeckId('https://www.moxfield.com/decks/example_123/'))
      .toBe('example_123')
  })

  it('rejects non-Moxfield hosts and paths that are not deck pages', () => {
    expect(() => getMoxfieldDeckId('https://example.com/decks/abc')).toThrow('Use a public HTTPS deck link')
    expect(() => getMoxfieldDeckId('http://moxfield.com/decks/abc')).toThrow('Use a public HTTPS deck link')
    expect(() => getMoxfieldDeckId('https://moxfield.com/users/example')).toThrow('Moxfield deck page URL')
  })

  it('formats mainboard and sideboard quantities for the standard importer only', () => {
    const text = formatMoxfieldDecklist({
      commanders: { Ranar: { quantity: 1, card: { name: 'Ranar the Ever-Watchful' } } },
      mainboard: {
        'Fallback Name': { quantity: 2, card: { name: 'Canonical Name' } },
        Forest: { quantity: 1, card: { name: 'Forest' } },
      },
      sideboard: { Negate: { quantity: 3, card: { name: 'Negate' } } },
      maybeboard: { Ignored: { quantity: 1, card: { name: 'Ignored' } } },
    })

    expect(parseDecklist(text)).toEqual({
      commanders: [{ name: 'Ranar the Ever-Watchful', quantity: 1 }],
      main: [
        { name: 'Canonical Name', quantity: 2 },
        { name: 'Forest', quantity: 1 },
      ],
      sideboard: [{ name: 'Negate', quantity: 3 }],
    })
  })

  it('preserves chosen set codes and collector numbers from Moxfield entries (#337)', () => {
    const text = formatMoxfieldDecklist({
      boards: {
        commanders: {
          count: 1,
          cards: {
            ranar: { quantity: 1, card: { name: 'Ranar the Ever-Watchful', set: 'khc', cn: '2' } },
          },
        },
        mainboard: {
          count: 3,
          cards: {
            strikeM19: { quantity: 1, card: { name: 'Lightning Strike', set: 'm19', cn: '152' } },
            strikeSld: { quantity: 1, card: { name: 'Lightning Strike', set: 'sld', cn: '724' } },
            setOnly: { quantity: 1, card: { name: 'Opt', set: 'dom' } },
          },
        },
        sideboard: {
          count: 2,
          cards: {
            negate: { quantity: 2, card: { name: 'Negate', set: 'sta', cn: '18' } },
          },
        },
      },
    })

    expect(text).toContain('1 Lightning Strike (M19) 152')
    expect(text).toContain('1 Lightning Strike (SLD) 724')
    expect(parseDecklist(text)).toEqual({
      commanders: [{ name: 'Ranar the Ever-Watchful', quantity: 1, set: 'khc', collectorNumber: '2' }],
      main: [
        { name: 'Lightning Strike', quantity: 1, set: 'm19', collectorNumber: '152' },
        { name: 'Lightning Strike', quantity: 1, set: 'sld', collectorNumber: '724' },
        { name: 'Opt', quantity: 1, set: 'dom' },
      ],
      sideboard: [{ name: 'Negate', quantity: 2, set: 'sta', collectorNumber: '18' }],
    })
  })

  it('rejects decks with more than two commanders', () => {
    expect(() => formatMoxfieldDecklist({
      commanders: {
        One: { quantity: 1 },
        Two: { quantity: 1 },
        Three: { quantity: 1 },
      },
      mainboard: { Forest: { quantity: 1 } },
    })).toThrow('more than two commanders')
  })
})

describe('Archidekt deck import', () => {
  it('accepts public deck links and extracts the deck ID', () => {
    expect(getArchidektDeckId('https://archidekt.com/decks/26946121/scry_babies_budget')).toBe('26946121')
    expect(getArchidektDeckId('https://www.archidekt.com/decks/42/')).toBe('42')
  })

  it('rejects non-Archidekt hosts and non-deck paths', () => {
    expect(() => getArchidektDeckId('https://example.com/decks/123')).toThrow('Use a public HTTPS deck link')
    expect(() => getArchidektDeckId('http://archidekt.com/decks/123')).toThrow('Use a public HTTPS deck link')
    expect(() => getArchidektDeckId('https://archidekt.com/users/example')).toThrow('Archidekt deck page URL')
  })

  it('requires an injected fetch in tests and requests the public deck API', async () => {
    expect(() => fetchArchidektDeck('26946121')).toThrow('Archidekt API requests are disabled in tests')
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}'))

    await fetchArchidektDeck('26946121', { fetchImpl: fetchMock })

    expect(fetchMock).toHaveBeenCalledOnce()
    expect(fetchMock.mock.calls[0][0]).toBe('https://archidekt.com/api/decks/26946121/')
    expect(new Headers(fetchMock.mock.calls[0][1].headers).get('Accept')).toBe('application/json')
  })

  it('formats card quantities and categories for the standard importer', () => {
    const text = formatArchidektDecklist({
      cards: [
        { quantity: 1, categories: ['Commander'], card: { oracleCard: { name: 'Ranar the Ever-Watchful' } } },
        { quantity: 2, categories: ['Mainboard'], card: { oracleCard: { name: 'Canonical Name' } } },
        { quantity: 1, categories: ['Deck'], card: { name: 'Forest' } },
        { quantity: 1, categories: ['Sideboard'], card: { oracleCard: { name: 'Negate' } } },
        { quantity: 1, categories: ['Maybeboard'], card: { oracleCard: { name: 'Ignored Card' } } },
      ],
    })

    expect(parseDecklist(text)).toEqual({
      commanders: [{ name: 'Ranar the Ever-Watchful', quantity: 1 }],
      main: [
        { name: 'Canonical Name', quantity: 2 },
        { name: 'Forest', quantity: 1 },
      ],
      sideboard: [{ name: 'Negate', quantity: 1 }],
    })
  })

  it('preserves chosen editions and collector numbers from Archidekt entries (#337)', () => {
    const text = formatArchidektDecklist({
      cards: [
        {
          quantity: 1,
          categories: ['Commander'],
          card: {
            collectorNumber: '2',
            edition: { editioncode: 'khc' },
            oracleCard: { name: 'Ranar the Ever-Watchful' },
          },
        },
        {
          quantity: 1,
          categories: ['Mainboard'],
          card: {
            collectorNumber: '152',
            edition: { editioncode: 'm19' },
            oracleCard: { name: 'Lightning Strike' },
          },
        },
        {
          quantity: 2,
          categories: ['Deck'],
          card: {
            collectorNumber: '254',
            edition: { editioncode: 'thb' },
            oracleCard: { name: 'Forest' },
          },
        },
        {
          quantity: 1,
          categories: ['Sideboard'],
          card: {
            collectorNumber: '18',
            edition: { editioncode: 'sta' },
            oracleCard: { name: 'Negate' },
          },
        },
      ],
    })

    expect(text).toContain('1 Lightning Strike (M19) 152')
    expect(parseDecklist(text)).toEqual({
      commanders: [{ name: 'Ranar the Ever-Watchful', quantity: 1, set: 'khc', collectorNumber: '2' }],
      main: [
        { name: 'Lightning Strike', quantity: 1, set: 'm19', collectorNumber: '152' },
        { name: 'Forest', quantity: 2, set: 'thb', collectorNumber: '254' },
      ],
      sideboard: [{ name: 'Negate', quantity: 1, set: 'sta', collectorNumber: '18' }],
    })
  })
})

describe('Scryfall card data', () => {
  it('derives card type tags and distinguishes basic lands', () => {
    expect(getCardTags({ type_line: 'Basic Snow Land — Forest' }))
      .toEqual(['Land', 'Basic Land', 'Forest'])
    expect(getCardTags({ type_line: 'Land — Urza’s Tower' })).toEqual(['Land', 'Urza’s', 'Tower'])
    expect(getCardTags({ type_line: 'Legendary Artifact Creature — Golem' })).toEqual(['Creature', 'Artifact', 'Golem'])
    expect(getCardTags({ type_line: 'Planeswalker — Jace' })).toEqual(['Planeswalker', 'Jace'])
    expect(getCardTags({ type_line: 'Enchantment — Aura' })).toEqual(['Enchantment', 'Aura'])
    expect(getCardTags({ type_line: 'Instant // Sorcery' })).toEqual(['Instant', 'Sorcery'])
    expect(getCardTags({ type_line: 'Battle — Siege // Creature — Human' }))
      .toEqual(['Creature', 'Battle', 'Siege', 'Human'])
  })

  it('filters library cards by name or stored and derived type tags', () => {
    const cards = [
      { name: 'Island', type_line: 'Basic Land — Island', imageUrl: '', tags: ['Land', 'Basic Land'] },
      { name: 'Llanowar Elves', type_line: 'Creature — Elf Druid', imageUrl: '', tags: ['Creature'] },
      { name: 'Negate', type_line: 'Instant', imageUrl: '' },
    ]

    expect(filterLibraryCards(cards, 'creature').map((card) => card.name)).toEqual(['Llanowar Elves'])
    expect(filterLibraryCards(cards, 'elf').map((card) => card.name)).toEqual(['Llanowar Elves'])
    expect(filterLibraryCards(cards, 'druid').map((card) => card.name)).toEqual(['Llanowar Elves'])
    expect(filterLibraryCards(cards, 'island').map((card) => card.name)).toEqual(['Island'])
    expect(filterLibraryCards(cards, 'instant').map((card) => card.name)).toEqual(['Negate'])
    expect(filterLibraryCards(cards, '   ')).toEqual(cards)
  })

  it('prefers WebP images and falls back to legacy image fields and the first card face', () => {
    expect(getCardImageUrl({
      name: 'Fire // Ice',
      type_line: 'Instant',
      scryfall_uri: 'https://scryfall.com/card/example',
      image_uris: {
        grid: 'https://cards.scryfall.io/grid/front/card.webp',
        normal: 'https://cards.scryfall.io/normal/front/card.jpg',
      },
      card_faces: [{ image_uris: { normal: 'https://cards.scryfall.io/normal/front/face.jpg' } }],
    })).toBe('https://cards.scryfall.io/grid/front/card.webp')

    expect(getCardImageUrl({
      name: 'Fire // Ice',
      type_line: 'Instant',
      scryfall_uri: 'https://scryfall.com/card/example',
      card_faces: [{ image_uris: { normal: 'https://cards.scryfall.io/normal/front/face.jpg' } }],
    })).toBe('https://cards.scryfall.io/normal/front/face.jpg')

    expect(getCardImageUrl({
      name: 'Fire // Ice',
      type_line: 'Instant',
      scryfall_uri: 'https://scryfall.com/card/example',
      image_uris: { jpeg: 'https://cards.scryfall.io/normal/front/card.jpg' },
    })).toBe('https://cards.scryfall.io/normal/front/card.jpg')
  })

  it('uses the second face image as a flip side when available', () => {
    expect(getCardBackImageUrl({
      name: 'Day // Night',
      type_line: 'Creature',
      scryfall_uri: 'https://scryfall.com/card/example',
      card_faces: [
        { name: 'Day', image_uris: { normal: 'https://cards.scryfall.io/front.jpg' } },
        { name: 'Night', image_uris: {
          grid: 'https://cards.scryfall.io/back.webp',
          normal: 'https://cards.scryfall.io/back.jpg',
        } },
      ],
    })).toBe('https://cards.scryfall.io/back.webp')

    expect(getCardBackImageUrl({
      name: 'Forest',
      type_line: 'Basic Land',
      scryfall_uri: 'https://scryfall.com/card/example',
    })).toBeUndefined()

    expect(getCardBackImageUrl({
      name: 'Lightning Strike',
      type_line: 'Instant',
      scryfall_uri: 'https://scryfall.com/card/amsh/11/lightning-strike',
      backImageUrl: 'https://cards.scryfall.io/grid/back/amsh.webp',
    })).toBe('https://cards.scryfall.io/grid/back/amsh.webp')
  })

  it('indexes collection results by card and face names', async () => {
    const card = {
      name: 'Fire // Ice',
      type_line: 'Instant',
      scryfall_uri: 'https://scryfall.com/card/example',
      card_faces: [{ name: 'Fire' }, { name: 'Ice' }],
    }
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ ready: false })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [card], not_found: [] })))
    vi.stubGlobal('fetch', fetchMock)

    const result = await fetchScryfallCollection(['Fire // Ice'])

    expect(result.get('fire // ice')).toEqual(card)
    expect(result.get('fire')).toEqual(card)
    expect(result.get('ice')).toEqual(card)
    expect(String(fetchMock.mock.calls[1][0])).toContain('/api/scryfall/cards/collection')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('uses the local catalog for collection and named-card lookups', async () => {
    const card = {
      id: 'cached-id',
      name: 'Cached Card',
      type_line: 'Creature',
      scryfall_uri: 'https://scryfall.com/card/abc/1/cached-card',
      tokens: [],
    }
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ ready: true, data: [card], not_found: [] })))
    vi.stubGlobal('fetch', fetchMock)

    const collection = await fetchScryfallCollection(['Cached Card'])

    expect(collection.get('cached card')).toEqual(card)
    expect(String(fetchMock.mock.calls[0][0])).toContain('/api/cards/collection')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('resolves distinct printings from the local catalog and falls back to exact name on Scryfall when a printing is missing (#337)', async () => {
    const forestLea = {
      id: 'forest-lea',
      name: 'Forest',
      set: 'lea',
      collector_number: '294',
      type_line: 'Basic Land — Forest',
      scryfall_uri: 'https://scryfall.com/card/lea/294/forest',
      image_uris: { grid: 'https://cards.scryfall.io/grid/lea-forest.webp' },
      tokens: [],
    }
    const forestThb = {
      id: 'forest-thb',
      name: 'Forest',
      set: 'thb',
      collector_number: '254',
      type_line: 'Basic Land — Forest',
      scryfall_uri: 'https://scryfall.com/card/thb/254/forest',
      image_uris: { grid: 'https://cards.scryfall.io/grid/thb-forest.webp' },
      tokens: [],
    }
    const localFetchMock = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({
      ready: true,
      data: [forestLea, forestThb],
      not_found: [],
      results: [forestLea, forestThb],
    })))
    vi.stubGlobal('fetch', localFetchMock)

    const entries = [
      { name: 'Forest', set: 'lea', collectorNumber: '294' },
      { name: 'Forest', set: 'thb', collectorNumber: '254' },
    ]
    const localResult = await fetchScryfallCollection(entries)
    expect(localResult.get(getDeckEntryKey(entries[0]))).toEqual(forestLea)
    expect(localResult.get(getDeckEntryKey(entries[1]))).toEqual(forestThb)

    // When local catalog is unavailable, sends { set, collector_number } to Scryfall proxy and falls back to exact name.
    const strikeDefault = {
      id: 'strike-ths',
      name: 'Lightning Strike',
      set: 'ths',
      collector_number: '127',
      type_line: 'Instant',
      scryfall_uri: 'https://scryfall.com/card/ths/127/lightning-strike',
      tokens: [],
    }
    const fallbackFetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ ready: false })))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        data: [forestThb],
        not_found: [{ set: 'zzz', collector_number: '999' }],
      })))
      .mockResolvedValueOnce(new Response(JSON.stringify(strikeDefault)))
    vi.stubGlobal('fetch', fallbackFetchMock)

    const fallbackEntries = [
      { name: 'Forest', set: 'thb', collectorNumber: '254' },
      { name: 'Lightning Strike', set: 'zzz', collectorNumber: '999' },
    ]
    const fallbackResult = await fetchScryfallCollection(fallbackEntries)
    expect(JSON.parse(String(fallbackFetchMock.mock.calls[1][1]?.body))).toEqual({
      identifiers: [
        { set: 'thb', collector_number: '254' },
        { set: 'zzz', collector_number: '999' },
      ],
    })
    expect(fallbackResult.get(getDeckEntryKey(fallbackEntries[0]))).toEqual(forestThb)
    expect(fallbackResult.get(getDeckEntryKey(fallbackEntries[1]))).toEqual(strikeDefault)
  })

  it('fetches and attaches full metadata for related tokens and emblems', async () => {
    const card = {
      id: 'card-id',
      name: 'Sapling Nursery',
      type_line: 'Enchantment',
      scryfall_uri: 'https://scryfall.com/card/ecl/192/sapling-nursery',
      all_parts: [{
        id: 'treefolk-token-id',
        component: 'token',
        name: 'Treefolk',
        type_line: 'Token Creature — Treefolk',
        uri: 'https://api.scryfall.com/cards/treefolk-token-id',
      }, {
        id: 'ajani-emblem-id',
        component: 'combo_piece',
        name: 'Ajani Resolute Emblem',
        type_line: 'Emblem',
        uri: 'https://api.scryfall.com/cards/ajani-emblem-id',
      }],
    }
    const token = {
      id: 'treefolk-token-id',
      name: 'Treefolk',
      type_line: 'Token Creature — Treefolk',
      scryfall_uri: 'https://scryfall.com/card/tecl/3/treefolk',
      image_uris: { normal: 'https://cards.scryfall.io/normal/treefolk.jpg' },
      power: '3',
      toughness: '4',
      colors: ['G'],
      oracle_text: 'Reach',
    }
    const emblem = {
      id: 'ajani-emblem-id',
      name: 'Ajani Resolute Emblem',
      type_line: 'Emblem',
      scryfall_uri: 'https://scryfall.com/card/tfra/16/ajani-resolute-emblem',
      image_uris: { normal: 'https://cards.scryfall.io/normal/ajani-emblem.jpg' },
      colors: [],
      oracle_text: 'Whenever a creature enters the battlefield under your control, you may draw a card.',
    }
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ ready: false })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [card], not_found: [] })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [token, emblem], not_found: [] })))
    vi.stubGlobal('fetch', fetchMock)

    const result = await fetchScryfallCollection(['Sapling Nursery'])

    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(JSON.parse(String(fetchMock.mock.calls[2][1]?.body))).toEqual({ identifiers: [{ id: 'treefolk-token-id' }, { id: 'ajani-emblem-id' }] })
    expect(result.get('sapling nursery')?.tokens).toEqual([{
      id: 'treefolk-token-id',
      name: 'Treefolk',
      type_line: 'Token Creature — Treefolk',
      scryfall_uri: 'https://scryfall.com/card/tecl/3/treefolk',
      imageUrl: 'https://cards.scryfall.io/normal/treefolk.jpg',
      power: '3',
      toughness: '4',
      colors: ['G'],
      oracle_text: 'Reach',
    }, {
      id: 'ajani-emblem-id',
      name: 'Ajani Resolute Emblem',
      type_line: 'Emblem',
      scryfall_uri: 'https://scryfall.com/card/tfra/16/ajani-resolute-emblem',
      imageUrl: 'https://cards.scryfall.io/normal/ajani-emblem.jpg',
      colors: [],
      oracle_text: 'Whenever a creature enters the battlefield under your control, you may draw a card.',
    }])
  })

  it('reports missing collection entries', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ ready: false })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [], not_found: [{ name: 'Unknown Card' }] })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ details: 'Card not found.' }), { status: 404 })))

    await expect(fetchScryfallCollection(['Unknown Card']))
      .rejects.toThrow('Cards not found on Scryfall: Unknown Card.')
  })
})

describe('deck mechanic requirements', () => {
  it('detects Attraction and Contraption references in card and face rules text', () => {
    expect(getDeckMechanicRequirements([
      { name: 'Showcase', type_line: 'Creature', scryfall_uri: 'https://scryfall.com/card/example', oracle_text: 'Open an Attraction.' },
      { name: 'Contraption Maker', type_line: 'Creature', scryfall_uri: 'https://scryfall.com/card/example', card_faces: [{ oracle_text: 'Assemble a Contraption.' }] },
    ])).toEqual({ attraction: true, contraption: true })
  })

  it('detects Attraction and Contraption artifact subtypes even without rules text', () => {
    expect(getDeckMechanicRequirements([
      { name: 'Attraction', type_line: 'Artifact — Attraction', scryfall_uri: 'https://scryfall.com/card/example' },
      { name: 'Contraption', type_line: 'Artifact — Contraption', scryfall_uri: 'https://scryfall.com/card/example' },
    ])).toEqual({ attraction: true, contraption: true })
  })

  it('does not request unrelated supplemental piles', () => {
    expect(getDeckMechanicRequirements([
      { name: 'Bear', type_line: 'Creature', scryfall_uri: 'https://scryfall.com/card/example', oracle_text: 'When this enters, create a Treasure.' },
    ])).toEqual({ attraction: false, contraption: false })
  })
})
