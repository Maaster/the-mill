// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SavedDeck, SavedDeckSummary } from '../src/models.ts'
import { mountApp } from '../src/app-shell.ts'
import { createPromptDialog } from '../src/ui/prompt-dialog.ts'

vi.mock('../src/services/socket.ts', () => ({
  socket: {
    connected: true,
    on: vi.fn(),
    emit: vi.fn(),
    timeout: vi.fn(() => ({ emit: vi.fn() })),
  },
}))

import { initializeDeckImport } from '../src/features/deck-importer.ts'

function installDialogPolyfill(): void {
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '')
      Object.defineProperty(this, 'open', { configurable: true, get: () => this.hasAttribute('open') })
    }
  }
  if (!HTMLDialogElement.prototype.close) {
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.removeAttribute('open')
      this.dispatchEvent(new Event('close'))
    }
  }
}

function makeDeck(id: string, name: string, assignedPlayerNames: string[] = []): SavedDeck {
  return {
    id,
    name,
    mainDeck: [{
      name: 'Island',
      type_line: 'Basic Land — Island',
      scryfall_uri: 'https://scryfall.com/card/island',
      imageUrl: 'https://cards.scryfall.io/island.jpg',
    }],
    commanderCards: [{
      name: 'Talrand, Sky Summoner',
      type_line: 'Legendary Creature — Merfolk Wizard',
      scryfall_uri: 'https://scryfall.com/card/talrand',
      imageUrl: 'https://cards.scryfall.io/talrand.jpg',
    }],
    sideboard: [],
    attraction: false,
    contraption: false,
    updatedAt: '2026-12-16T12:00:00.000Z',
    assignedPlayerNames,
  }
}

function toSummary(deck: SavedDeck): SavedDeckSummary {
  return {
    id: deck.id,
    name: deck.name,
    cardCount: deck.mainDeck.length + deck.commanderCards.length,
    sideboardCount: 0,
    commanderName: deck.commanderCards[0]?.name ?? null,
    commanderImageUrl: deck.commanderCards[0]?.imageUrl ?? null,
    updatedAt: deck.updatedAt,
    assignedPlayerNames: deck.assignedPlayerNames ?? [],
  }
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
  await new Promise((resolve) => setTimeout(resolve, 0))
}

describe('Saved decks deletion UI (#370)', () => {
  let decks: SavedDeck[]
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    installDialogPolyfill()
    document.body.innerHTML = '<div id="app"></div>'
    mountApp()
    decks = [
      makeDeck('deck-1', 'Talrand Tempo', ['Ari']),
      makeDeck('deck-2', 'Talrand Tempo', []),
    ]

    fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      const method = init?.method ?? 'GET'

      if (url === '/api/saved-decks' && method === 'GET') {
        return new Response(JSON.stringify({ decks: decks.map(toSummary) }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }

      const detailMatch = url.match(/^\/api\/saved-decks\/([^/]+)$/)
      if (detailMatch && method === 'GET') {
        const id = decodeURIComponent(detailMatch[1])
        const found = decks.find((d) => d.id === id)
        return new Response(JSON.stringify(found ?? { error: 'Saved deck not found.' }), {
          status: found ? 200 : 404,
          headers: { 'Content-Type': 'application/json' },
        })
      }

      if (detailMatch && method === 'DELETE') {
        const id = decodeURIComponent(detailMatch[1])
        const idx = decks.findIndex((d) => d.id === id)
        if (idx === -1) {
          return new Response(JSON.stringify({ error: 'Saved deck not found.' }), {
            status: 404,
            headers: { 'Content-Type': 'application/json' },
          })
        }
        const [removed] = decks.splice(idx, 1)
        return new Response(JSON.stringify({ deletedId: removed.id, deck: toSummary(removed) }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }

      return new Response(JSON.stringify({ error: 'Not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      })
    })
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('allows an unseated user to cancel or confirm deleting a duplicate saved deck', async () => {
    const promptDialog = createPromptDialog(document)
    const cardPreview = { attach: vi.fn(), clearWithin: vi.fn(), setHost: vi.fn() }
    const deckImporter = initializeDeckImport(() => undefined, cardPreview, promptDialog)
    deckImporter.updateAvailability(false)

    document.querySelector<HTMLButtonElement>('#open-saved-decks')!.click()
    await flushMicrotasks()

    const deleteButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-testid="saved-deck-delete"]')]
    expect(deleteButtons).toHaveLength(2)
    expect(deleteButtons.every((btn) => !btn.disabled)).toBe(true)

    // Cancel first — no DELETE call should be sent
    deleteButtons[0].click()
    await flushMicrotasks()
    expect(promptDialog.isOpen).toBe(true)
    expect(document.querySelector('[data-testid="prompt-question"]')!.textContent).toContain('Talrand Tempo')
    const confirmBtn = document.querySelector<HTMLButtonElement>('[data-testid="prompt-confirm"]')!
    expect(confirmBtn.classList.contains('rules-confirm-danger')).toBe(true)
    document.querySelector<HTMLButtonElement>('[data-testid="prompt-decline"]')!.click()
    await flushMicrotasks()

    expect(fetchMock.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'DELETE')).toBe(false)
    expect(document.querySelectorAll('[data-testid="saved-deck-delete"]')).toHaveLength(2)

    // Confirm deletion of only the first duplicate (deck-1)
    deleteButtons[0].click()
    await flushMicrotasks()
    document.querySelector<HTMLButtonElement>('[data-testid="prompt-confirm"]')!.click()
    await flushMicrotasks()

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/saved-decks/deck-1',
      expect.objectContaining({ method: 'DELETE' }),
    )
    const remainingButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-testid="saved-deck-delete"]')]
    expect(remainingButtons).toHaveLength(1)
    expect(remainingButtons[0].dataset.deckId).toBe('deck-2')
    expect(document.querySelector('#saved-decks-status')!.textContent).toContain('Deleted "Talrand Tempo".')
  })

  it('falls back to the All tab when deleting the last deck assigned to the active player tab', async () => {
    const promptDialog = createPromptDialog(document)
    const cardPreview = { attach: vi.fn(), clearWithin: vi.fn(), setHost: vi.fn() }
    initializeDeckImport(() => undefined, cardPreview, promptDialog)

    document.querySelector<HTMLButtonElement>('#open-saved-decks')!.click()
    await flushMicrotasks()

    const ariTab = [...document.querySelectorAll<HTMLButtonElement>('.saved-deck-player-tab')]
      .find((tab) => tab.textContent === 'Ari')!
    ariTab.click()

    const visibleDeleteButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-testid="saved-deck-delete"]')]
    expect(visibleDeleteButtons).toHaveLength(1)
    expect(visibleDeleteButtons[0].dataset.deckId).toBe('deck-1')

    visibleDeleteButtons[0].click()
    await flushMicrotasks()
    document.querySelector<HTMLButtonElement>('[data-testid="prompt-confirm"]')!.click()
    await flushMicrotasks()

    const allTab = document.querySelector<HTMLButtonElement>('.saved-deck-player-tab')!
    expect(allTab.textContent).toBe('All')
    expect(allTab.getAttribute('aria-selected')).toBe('true')
    expect(document.querySelectorAll('[data-testid="saved-deck-delete"]')).toHaveLength(1)
  })

  it('deletes the opened deck from the Full decklist detail dialog after confirmation', async () => {
    const promptDialog = createPromptDialog(document)
    const cardPreview = { attach: vi.fn(), clearWithin: vi.fn(), setHost: vi.fn() }
    initializeDeckImport(() => undefined, cardPreview, promptDialog)

    document.querySelector<HTMLButtonElement>('#open-saved-decks')!.click()
    await flushMicrotasks()

    const detailButton = [...document.querySelectorAll<HTMLButtonElement>('.saved-deck-actions button')]
      .find((btn) => btn.textContent === 'Full decklist')!
    detailButton.click()
    await flushMicrotasks()

    const detailDialog = document.querySelector<HTMLDialogElement>('#saved-deck-detail-dialog')!
    const savedDecksDialog = document.querySelector<HTMLDialogElement>('#saved-decks-dialog')!
    expect(detailDialog.hasAttribute('open')).toBe(true)

    document.querySelector<HTMLButtonElement>('[data-testid="saved-deck-detail-delete"]')!.click()
    await flushMicrotasks()
    expect(promptDialog.isOpen).toBe(true)

    document.querySelector<HTMLButtonElement>('[data-testid="prompt-confirm"]')!.click()
    await flushMicrotasks()

    expect(detailDialog.hasAttribute('open')).toBe(false)
    expect(savedDecksDialog.hasAttribute('open')).toBe(true)
    expect(document.querySelectorAll('[data-testid="saved-deck-delete"]')).toHaveLength(1)
    expect(document.querySelector('#saved-decks-status')!.textContent).toContain('Deleted "Talrand Tempo".')
  })
})
