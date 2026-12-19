import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { io as createClient, type Socket } from 'socket.io-client'
import { createTableServer } from '../server.mjs'
import {
  deleteSavedDeck,
  getSavedDeckSummary,
  loadSavedDecks,
  saveSavedDeck,
  setSavedDeckPlayerAssignment,
} from '../server/decks/saved-decks.mjs'

const temporaryDirectories: string[] = []
const servers: Array<{ close: () => Promise<void> }> = []
const clients: Socket[] = []

afterEach(async () => {
  for (const client of clients.splice(0)) client.disconnect()
  for (const server of servers.splice(0)) await server.close()
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

describe('saved decks store', () => {
  it('persists decks across loads and updates an existing deck by id', () => {
    const directory = mkdtempSync(join(tmpdir(), 'the-mill-saved-decks-'))
    temporaryDirectories.push(directory)
    const filePath = join(directory, 'saved-decks.json')
    const savedDecks = []
    const deck = {
      id: 'deck-1',
      name: 'Jace Control',
      mainDeck: [{ name: 'Island' }],
      commanderCards: [{ name: 'Jace', imageUrl: 'https://cards.scryfall.io/jace.jpg' }],
      sideboard: [{ name: 'Negate', quantity: 2 }],
      attraction: false,
      contraption: false,
      updatedAt: '2026-09-30T12:00:00.000Z',
    }

    saveSavedDeck(filePath, savedDecks, deck)
    expect(loadSavedDecks(filePath)).toEqual([deck])
    expect(getSavedDeckSummary(deck)).toMatchObject({
      id: 'deck-1',
      name: 'Jace Control',
      cardCount: 2,
      sideboardCount: 2,
      commanderName: 'Jace',
      commanderImageUrl: 'https://cards.scryfall.io/jace.jpg',
    })

    const updatedDeck = { ...deck, name: 'Jace Updated' }
    saveSavedDeck(filePath, savedDecks, updatedDeck)
    expect(savedDecks).toHaveLength(1)
    expect(loadSavedDecks(filePath)[0].name).toBe('Jace Updated')
  })

  it('persists player assignments and keeps them when a deck is updated', () => {
    const directory = mkdtempSync(join(tmpdir(), 'the-mill-saved-decks-'))
    temporaryDirectories.push(directory)
    const filePath = join(directory, 'saved-decks.json')
    const savedDecks = []
    const deck = {
      id: 'deck-1',
      name: 'Jace Control',
      mainDeck: [],
      commanderCards: [],
      sideboard: [],
      attraction: false,
      contraption: false,
      updatedAt: '2026-09-30T12:00:00.000Z',
    }

    saveSavedDeck(filePath, savedDecks, deck)
    setSavedDeckPlayerAssignment(filePath, savedDecks, deck.id, 'Ari', true)
    saveSavedDeck(filePath, savedDecks, { ...deck, name: 'Jace Updated' })

    expect(loadSavedDecks(filePath)[0]).toMatchObject({
      name: 'Jace Updated',
      assignedPlayerNames: ['Ari'],
    })
    expect(getSavedDeckSummary(savedDecks[0]).assignedPlayerNames).toEqual(['Ari'])
    setSavedDeckPlayerAssignment(filePath, savedDecks, deck.id, 'Ari', false)
    expect(loadSavedDecks(filePath)[0].assignedPlayerNames).toEqual([])
  })

  it('deletes a saved deck by id, persists removal, and preserves duplicates with the same name', () => {
    const directory = mkdtempSync(join(tmpdir(), 'the-mill-saved-decks-'))
    temporaryDirectories.push(directory)
    const filePath = join(directory, 'saved-decks.json')
    const savedDecks: Array<Record<string, unknown>> = []
    const deckA = {
      id: 'deck-a',
      name: 'Jace Control',
      mainDeck: [{ name: 'Island' }],
      commanderCards: [],
      sideboard: [],
      attraction: false,
      contraption: false,
      updatedAt: '2026-09-30T12:00:00.000Z',
    }
    const deckB = {
      ...deckA,
      id: 'deck-b',
      updatedAt: '2026-09-30T13:00:00.000Z',
    }

    saveSavedDeck(filePath, savedDecks, deckA)
    saveSavedDeck(filePath, savedDecks, deckB)

    expect(deleteSavedDeck(filePath, savedDecks, 'missing-id')).toBeNull()
    expect(savedDecks).toHaveLength(2)

    const removed = deleteSavedDeck(filePath, savedDecks, 'deck-a')
    expect(removed).toEqual(deckA)
    expect(savedDecks.map((deck) => deck.id)).toEqual(['deck-b'])
    expect(loadSavedDecks(filePath).map((deck: { id: string }) => deck.id)).toEqual(['deck-b'])
  })

  it('allows anyone to delete saved decks via DELETE /api/saved-decks/:id and advertises DELETE in CORS (#370)', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'the-mill-saved-decks-api-'))
    temporaryDirectories.push(directory)
    const savedDecksPath = join(directory, 'saved-decks.json')

    const server = await createTableServer({
      port: 0,
      host: '127.0.0.1',
      testMode: true,
      tableStatePath: join(directory, 'table-state.json'),
      savedDecksPath,
      playersPath: join(directory, 'players.json'),
      cardCatalog: {
        getStatus: () => ({ ready: true, cardCount: 0, importedAt: '2026-01-01T00:00:00.000Z' }),
        isImporting: () => false,
        findCardById: () => null,
        findCardByName: () => null,
        findPlayableCardByName: () => null,
        findCardByPrinting: () => null,
        findCardsByType: () => [],
        findSupplementalCards: () => [],
        getCreatureTypes: () => [],
      },
    })
    servers.push(server)
    const port = await server.listen(0, '127.0.0.1')
    const baseUrl = `http://127.0.0.1:${port}`

    // Import the same deck twice from a seated player
    const client = createClient(baseUrl, { transports: ['websocket'] })
    clients.push(client)
    await new Promise((resolve) => client.emit('claim-seat', 1, resolve))

    const importOnce = () => new Promise<{ ok: boolean; savedDeckId?: string }>((resolve) => {
      client.emit('import-deck', {
        deckName: 'Duplicate Deck',
        commanderCards: [],
        sideboard: [],
        mainDeck: [{
          name: 'Island',
          type_line: 'Basic Land — Island',
          imageUrl: 'https://cards.scryfall.io/island.jpg',
          scryfall_uri: 'https://scryfall.com/card/island',
          cmc: 0,
          keywords: [],
          keywordValues: {},
          tags: ['Land'],
          tokens: [],
        }],
      }, resolve)
    })

    const first = await importOnce()
    const second = await importOnce()
    expect(first.ok).toBe(true)
    expect(second.ok).toBe(true)
    expect(first.savedDeckId).toBeTruthy()
    expect(second.savedDeckId).toBeTruthy()
    expect(first.savedDeckId).not.toBe(second.savedDeckId)

    // CORS preflight advertises DELETE
    const optionsRes = await fetch(`${baseUrl}/api/saved-decks/${encodeURIComponent(first.savedDeckId!)}`, {
      method: 'OPTIONS',
    })
    expect(optionsRes.status).toBe(204)
    expect(optionsRes.headers.get('access-control-allow-methods')).toContain('DELETE')

    // Delete first duplicate with plain unauthenticated HTTP request (no seat required)
    const deleteRes = await fetch(`${baseUrl}/api/saved-decks/${encodeURIComponent(first.savedDeckId!)}`, {
      method: 'DELETE',
      headers: { Accept: 'application/json' },
    })
    expect(deleteRes.status).toBe(200)
    const deleteBody = await deleteRes.json() as { deletedId: string; deck: { id: string; name: string } }
    expect(deleteBody.deletedId).toBe(first.savedDeckId)
    expect(deleteBody.deck).toMatchObject({ id: first.savedDeckId, name: 'Duplicate Deck' })

    // Second duplicate remains in API and on disk
    const listRes = await fetch(`${baseUrl}/api/saved-decks`, { headers: { Accept: 'application/json' } })
    const listBody = await listRes.json() as { decks: Array<{ id: string }> }
    expect(listBody.decks.map((d) => d.id)).toEqual([second.savedDeckId])
    expect(loadSavedDecks(savedDecksPath).map((d: { id: string }) => d.id)).toEqual([second.savedDeckId])

    // Deleting or fetching the deleted id again returns 404
    const repeatDeleteRes = await fetch(`${baseUrl}/api/saved-decks/${encodeURIComponent(first.savedDeckId!)}`, {
      method: 'DELETE',
      headers: { Accept: 'application/json' },
    })
    expect(repeatDeleteRes.status).toBe(404)
    const getDeletedRes = await fetch(`${baseUrl}/api/saved-decks/${encodeURIComponent(first.savedDeckId!)}`, {
      headers: { Accept: 'application/json' },
    })
    expect(getDeletedRes.status).toBe(404)
  })
})
