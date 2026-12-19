// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BattlefieldCard, SeatSnapshot, TurnState } from '../src/models.ts'
import { mountApp } from '../src/app-shell.ts'
import { createPromptDialog } from '../src/ui/prompt-dialog.ts'

const emitSpy = vi.fn()
const timeoutSpy = vi.fn((..._args: unknown[]) => ({ emit: emitSpy }))

vi.mock('../src/services/socket.ts', () => ({
  socket: {
    connected: true,
    on: vi.fn(),
    emit: vi.fn(),
    timeout: (...args: unknown[]) => timeoutSpy(...args),
  },
}))

import { socket } from '../src/services/socket.ts'
import { initializeDeckImport } from '../src/features/deck-importer.ts'
import { createCardContextMenuController } from '../src/features/card-context-menu.ts'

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

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
  await new Promise((resolve) => setTimeout(resolve, 0))
}

function makeSeat(id: number, isMine: boolean, battlefieldCards: BattlefieldCard[] = []): SeatSnapshot {
  return {
    id,
    occupied: true,
    playerName: isMine ? 'Alice' : 'Bob',
    isMine,
    isEliminated: false,
    deckCount: 60,
    lifeTotal: 40,
    handCount: 0,
    handCards: [],
    graveyardCount: 0,
    graveyardCards: [],
    exileCount: 0,
    exileCards: [],
    sideboard: [],
    fetchableBasicLands: [],
    pendingDiscover: null,
    pendingCascade: null,
    pendingMadness: null,
    pendingInspection: null,
    pendingLandcycling: null,
    pendingRulesChoice: null,
    attractionPile: [],
    contraptionPile: [],
    commanderCard: null,
    partnerCommanderCard: null,
    companionCard: null,
    commanderCount: 0,
    partnerCount: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    commanderDamage: {},
    battlefieldCards,
  }
}

describe('Change printing context menu and Card Lookup UI (#378)', () => {
  const sldSolRingUrl = 'https://cards.scryfall.io/grid/front/a/5/a582a225-07f9-4770-885b-bfa99290c049.webp'
  const cmmSolRingUrl = 'https://cards.scryfall.io/grid/front/4/6/46ca0b66-a000-4483-b916-f5b89e710244.webp'
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    installDialogPolyfill()
    document.body.innerHTML = '<div id="app"></div>'
    mountApp()
    emitSpy.mockReset()
    timeoutSpy.mockClear()

    fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url.startsWith('/api/cards/search')) {
        return new Response(JSON.stringify({
          ready: true,
          cards: [
            {
              id: 'a582a225-07f9-4770-885b-bfa99290c049',
              name: 'Sol Ring',
              type_line: 'Artifact',
              set: 'sld',
              collector_number: '2587',
              scryfall_uri: 'https://scryfall.com/card/sld/2587/sol-ring',
              imageUrl: sldSolRingUrl,
            },
            {
              id: '46ca0b66-a000-4483-b916-f5b89e710244',
              name: 'Sol Ring',
              type_line: 'Artifact',
              set: 'cmm',
              collector_number: '410',
              scryfall_uri: 'https://scryfall.com/card/cmm/410/sol-ring',
              imageUrl: cmmSolRingUrl,
            },
          ],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      return new Response(JSON.stringify({ error: `Unhandled ${url}` }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      })
    })
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('wires right-click Change printing through Card Lookup and restores default import mode on close', async () => {
    const bfCard: BattlefieldCard = {
      id: 'bf-sol-1',
      name: 'Sol Ring',
      type_line: 'Artifact',
      imageUrl: sldSolRingUrl,
      scryfall_uri: 'https://scryfall.com/card/sld/2587/sol-ring',
      x: 50,
      y: 50,
    }
    const faceDownCard: BattlefieldCard = {
      id: 'bf-morph-1',
      name: 'Face-down card',
      type_line: 'Creature',
      imageUrl: '/card-back.webp',
      scryfall_uri: '',
      isFlipped: true,
      x: 20,
      y: 20,
    }
    const opponentCard: BattlefieldCard = {
      id: 'bf-opp-sol-1',
      name: 'Sol Ring',
      type_line: 'Artifact',
      imageUrl: sldSolRingUrl,
      scryfall_uri: 'https://scryfall.com/card/sld/2587/sol-ring',
      x: 50,
      y: 50,
    }
    const seat1 = makeSeat(1, true, [bfCard, faceDownCard])
    const seat2 = makeSeat(2, false, [opponentCard])
    const seats = [seat1, seat2]
    const turnState: TurnState = {
      turnNumber: 2,
      activeSeatId: 1,
      prioritySeatId: 1,
      rulesEnabled: true,
      step: 'precombatMain',
      stack: [],
    }
    const showTableNotice = vi.fn()
    const cardPreview = { attach: vi.fn(), clearWithin: vi.fn(), setHost: vi.fn() }
    const promptDialog = createPromptDialog(document)
    const deckImporter = initializeDeckImport(() => seat1, cardPreview, promptDialog, showTableNotice)

    const contextMenu = createCardContextMenuController({
      socket: socket as never,
      activationDialog: { open: vi.fn(), close: vi.fn(), ask: vi.fn() } as never,
      promptDialog,
      libraryActions: { drawBottom: vi.fn(), startDiscover: vi.fn(), startCascade: vi.fn() } as never,
      getSeats: () => seats,
      getTurnState: () => turnState,
      ownedSeat: () => seat1,
      getSelectedBattlefieldCardIds: () => new Set<string>(),
      getSeatDisplayName: (seat) => seat.playerName ?? `Player ${seat.id}`,
      showTableNotice,
      getCardActionIds: (id) => (id ? [id] : []),
      getActionBattlefieldCards: (id) => seats.flatMap((s) => s.battlefieldCards).filter((c) => c.id === id),
      emitCardAction: vi.fn(),
      openRulesCastDialog: vi.fn(),
      playLand: vi.fn(),
      requestLandManaChoice: vi.fn(),
      getLandManaAbilityChoices: () => [],
      getLandManaAbilityLabel: () => '',
      openRegenerateCostDialog: vi.fn(),
      openEquipCostDialog: vi.fn(),
      activateKeywordAbility: vi.fn(),
      openKeywordAbilityTargetDialog: vi.fn(),
      openSpecializeAbilityDialog: vi.fn(),
      openCrewAbilityDialog: vi.fn(),
      openCraftAbilityDialog: vi.fn(),
      runLandActivation: vi.fn(),
      getLandActivatedAbilityLabel: () => '',
      getKeywordAbilityManaCost: vi.fn(),
      openCombatChoice: vi.fn(),
      openLibrarySearch: vi.fn(),
      moveCardToLibrary: vi.fn(),
      sortOwnedHandByManaValue: vi.fn(),
      openChangePrinting: (cardId) => {
        const card = seats.flatMap((s) => s.battlefieldCards).find((item) => item.id === cardId)
        if (!card || card.isFlipped) return
        deckImporter.openChangePrinting({
          cardId: card.id,
          cardName: card.name,
          currentScryfallUri: card.scryfall_uri,
          currentImageUrl: card.imageUrl,
        })
      },
    })

    const trigger = document.createElement('button')
    document.body.append(trigger)
    const getMenuItem = () => document.querySelector<HTMLButtonElement>('[data-testid="menu-change-printing"]')

    // Omitted for face-down battlefield card
    contextMenu.openCardContextMenu(new MouseEvent('contextmenu'), trigger, faceDownCard.id, { showBattlefield: true })
    expect(getMenuItem()).toBeNull()

    // Omitted for opponent's battlefield card
    contextMenu.openCardContextMenu(new MouseEvent('contextmenu'), trigger, opponentCard.id, { showBattlefield: true })
    expect(getMenuItem()).toBeNull()

    // Omitted when showBattlefield is false
    contextMenu.openCardContextMenu(new MouseEvent('contextmenu'), trigger, bfCard.id, { showBattlefield: false })
    expect(getMenuItem()).toBeNull()

    // Rendered & enabled for face-up battlefield card even with rulesEnabled: true
    contextMenu.openCardContextMenu(new MouseEvent('contextmenu'), trigger, bfCard.id, { showBattlefield: true })
    const menuItem = getMenuItem()!
    expect(menuItem).not.toBeNull()
    expect(menuItem.hidden).toBe(false)
    expect(menuItem.disabled).toBe(false)

    // Click Change printing… -> opens Card Lookup dialog pre-filled and queries exact=1
    menuItem.click()
    await flushMicrotasks()

    const dialog = document.querySelector<HTMLDialogElement>('#card-lookup-dialog')!
    const eyebrow = document.querySelector<HTMLElement>('#card-lookup-eyebrow')!
    const title = document.querySelector<HTMLHeadingElement>('#card-lookup-title')!
    const input = document.querySelector<HTMLInputElement>('#card-lookup-input')!
    const actionButton = document.querySelector<HTMLButtonElement>('#import-selected-card')!

    expect(dialog.open).toBe(true)
    expect(eyebrow.textContent).toBe('CHANGE PRINTING')
    expect(title.textContent).toBe('Change printing — Sol Ring')
    expect(input.value).toBe('Sol Ring')
    expect(actionButton.textContent).toBe('Use selected printing')
    expect(actionButton.disabled).toBe(true)
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/cards/search?query=Sol%20Ring&exact=1',
      expect.objectContaining({ headers: { Accept: 'application/json' } }),
    )

    const results = Array.from(document.querySelectorAll<HTMLButtonElement>('.card-lookup-result'))
    expect(results).toHaveLength(2)
    expect(results[0].dataset.currentPrinting).toBe('true')
    expect(results[0].textContent).toContain('SLD #2587 · current')
    expect(results[1].textContent).toContain('CMM #410')

    // Select the CMM printing and apply it
    emitSpy.mockImplementation((event: string, _payload: unknown, ack: (err: Error | null, res: { ok: boolean }) => void) => {
      if (event === 'change-card-printing') ack(null, { ok: true })
    })
    results[1].click()
    expect(actionButton.disabled).toBe(false)
    actionButton.click()
    await flushMicrotasks()

    expect(emitSpy).toHaveBeenCalledWith(
      'change-card-printing',
      {
        cardId: 'bf-sol-1',
        printingCardId: '46ca0b66-a000-4483-b916-f5b89e710244',
        imageUrl: cmmSolRingUrl,
        backImageUrl: undefined,
        scryfall_uri: 'https://scryfall.com/card/cmm/410/sol-ring',
      },
      expect.any(Function),
    )
    expect(dialog.open).toBe(false)
    expect(showTableNotice).toHaveBeenCalledWith('Updated printing for Sol Ring.', 'success')

    // Reopening Card Lookup from the side menu restores normal import mode cleanly
    document.querySelector<HTMLButtonElement>('#open-card-lookup')!.click()
    expect(dialog.open).toBe(true)
    expect(eyebrow.textContent).toBe('LOCAL CARD DATABASE')
    expect(title.textContent).toBe('Card lookup')
    expect(actionButton.textContent).toBe('Import selected card')
    expect(input.value).toBe('')
  })
})
