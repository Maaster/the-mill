// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { filterMatchingPrintings, type LocalCatalogCard } from '../src/features/card-lookup-printing.ts'
import { createLandEntryDialog } from '../src/features/land-entry-dialog.ts'
import { lockInOpeningHand } from '../server/engine/pregame.mjs'
import { mulligan } from '../server/table/library-actions.mjs'

function makeToken(overrides: Partial<LocalCatalogCard>): LocalCatalogCard {
  return {
    id: 'tok-1',
    name: 'Beast',
    type_line: 'Token Creature — Beast',
    keywords: [],
    scryfall_uri: 'https://scryfall.com/card/ttrc/11/beast',
    imageUrl: '/api/card-images/beast.webp',
    power: '3',
    toughness: '3',
    colors: ['G'],
    oracle_text: '',
    ...overrides,
  } as LocalCatalogCard
}

describe('openProblems.md UX fixes', () => {
  it('filters change-printing candidates to matching stats, colors, keywords, and oracle text for tokens', () => {
    const vanilla33Green = makeToken({ id: '1', power: '3', toughness: '3', colors: ['G'], keywords: [], oracle_text: '' })
    const altArt33Green = makeToken({ id: '2', power: '3', toughness: '3', colors: ['G'], keywords: [], oracle_text: '', scryfall_uri: 'https://scryfall.com/card/tiko/11/beast' })
    const deathtouch33 = makeToken({ id: '3', power: '3', toughness: '3', colors: ['G'], keywords: ['Deathtouch'], oracle_text: 'Deathtouch' })
    const beast44 = makeToken({ id: '4', power: '4', toughness: '4', colors: ['G'], keywords: [], oracle_text: '' })
    const beast53Red = makeToken({ id: '5', power: '5', toughness: '3', colors: ['R'], keywords: [], oracle_text: '' })

    const results = filterMatchingPrintings(
      [vanilla33Green, altArt33Green, deathtouch33, beast44, beast53Red],
      {
        cardId: 'card-1',
        cardName: 'Beast',
        type_line: 'Token Creature — Beast',
        power: '3',
        toughness: '3',
        colors: ['G'],
        keywords: [],
        oracle_text: '',
      },
    )
    expect(results.map((c) => c.id)).toEqual(['1', '2'])
  })

  it('cancels playing a shock land when the prompt dialog is dismissed instead of entering tapped', async () => {
    document.body.innerHTML = `
      <dialog id="land-entry-choice-dialog">
        <h2 id="land-entry-choice-title"></h2>
        <label id="land-entry-choice-label" for="land-entry-choice-select"></label>
        <form id="land-entry-choice-form">
          <select id="land-entry-choice-select"></select>
          <output id="land-entry-choice-status"></output>
          <button id="land-entry-choice-close" type="button"></button>
          <button id="land-entry-choice-cancel" type="button"></button>
          <button id="land-entry-choice-decline" type="button"></button>
          <button id="land-entry-choice-submit" type="submit"></button>
        </form>
      </dialog>
    `
    const chooseOne = vi.fn().mockResolvedValue(null)
    const dialog = createLandEntryDialog({
      doc: document,
      promptDialog: {
        confirm: vi.fn(),
        chooseOne,
        chooseMany: vi.fn(),
        divide: vi.fn(),
        promptNumber: vi.fn(),
        promptText: vi.fn(),
        close: vi.fn(),
        destroy: vi.fn(),
        isOpen: false,
      },
      isConnected: () => true,
      showTableNotice: vi.fn(),
      onCastSpellFace: vi.fn(),
      onPlayLand: vi.fn(),
    })

    const result = await dialog.resolveLandEntryChoices({
      cardId: 'shock-1',
      card: {
        id: 'shock-1',
        name: 'Breeding Pool',
        type_line: 'Land — Forest Island',
        landEntryChoice: { kind: 'payLifeOrTapped', payLife: 2 },
      } as any,
      choices: {},
      sourceZone: 'hand',
      seat: { id: 1, lifeTotal: 40, battlefieldCards: [], handCards: [] } as any,
      tableSeats: [],
      turnState: { rulesEnabled: true, gameStarted: true, turnNumber: 1, activeSeatId: 1 } as any,
    })
    expect(chooseOne).toHaveBeenCalledTimes(1)
    expect(result).toBeNull()

    // Choosing "Enter tapped" (index 1) returns payLifeForUntapped: false.
    chooseOne.mockResolvedValueOnce(1)
    const tapped = await dialog.resolveLandEntryChoices({
      cardId: 'shock-1',
      card: {
        id: 'shock-1',
        name: 'Breeding Pool',
        type_line: 'Land — Forest Island',
        landEntryChoice: { kind: 'payLifeOrTapped', payLife: 2 },
      } as any,
      choices: {},
      sourceZone: 'hand',
      seat: { id: 1, lifeTotal: 40, battlefieldCards: [], handCards: [] } as any,
      tableSeats: [],
      turnState: { rulesEnabled: true, gameStarted: true, turnNumber: 1, activeSeatId: 1 } as any,
    })
    expect(tapped).toEqual({ payLifeForUntapped: false })

    // Choosing "Pay 2 life (enter untapped)" (index 0) returns payLifeForUntapped: true.
    chooseOne.mockResolvedValueOnce(0)
    const untapped = await dialog.resolveLandEntryChoices({
      cardId: 'shock-1',
      card: {
        id: 'shock-1',
        name: 'Breeding Pool',
        type_line: 'Land — Forest Island',
        landEntryChoice: { kind: 'payLifeOrTapped', payLife: 2 },
      } as any,
      choices: {},
      sourceZone: 'hand',
      seat: { id: 1, lifeTotal: 40, battlefieldCards: [], handCards: [] } as any,
      tableSeats: [],
      turnState: { rulesEnabled: true, gameStarted: true, turnNumber: 1, activeSeatId: 1 } as any,
    })
    expect(untapped).toEqual({ payLifeForUntapped: true })
  })

  it('blocks mulligan and lockInOpeningHand on a rules-enabled table before Start Game', () => {
    const seat = {
      id: 1,
      resumeToken: 't1',
      isEliminated: false,
      mainDeck: Array.from({ length: 10 }, (_, i) => ({ id: `c${i}` })),
      handCards: [],
      battlefieldCards: [],
      openingHandLockedIn: false,
    }
    const unstarted = { rulesEnabled: true, gameStarted: false, mulliganWindowOpen: true }
    expect(mulligan(seat, unstarted)).toEqual({ ok: false, error: 'Start the game before taking a mulligan.' })
    expect(lockInOpeningHand([seat], unstarted, 1)).toEqual({ ok: false, error: 'Start the game before locking in your opening hand.' })
  })
})
