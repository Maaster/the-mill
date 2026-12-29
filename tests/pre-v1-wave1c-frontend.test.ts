// @vitest-environment jsdom
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isValidManaCost } from '../shared/mana-cost.ts'
import { renderAppShell } from '../src/app-shell.ts'
import { escapeHtml } from '../src/features/homescreen.ts'
import { setupCardLookupAndPrinting } from '../src/features/card-lookup-printing.ts'
import { createPriorityAndTurnControls } from '../src/features/priority-and-turn-controls.ts'
import { parseSideboardText } from '../src/features/sideboard.ts'
import { collectSpellTargetChoices } from '../src/features/spell-cast-targets.ts'
import { initializeTable } from '../src/features/table-controller.ts'
import { initializeTableDndAndSelection } from '../src/features/table-dnd-and-selection.ts'
import { createTableLifecycleUi } from '../src/features/table-lifecycle-ui.ts'
import type {
  BattlefieldCard,
  HandCard,
  RulesStackObject,
  SeatSnapshot,
  ServerResponse,
  TableSummary,
  TurnState,
  ZoneCardSnapshot,
} from '../src/models.ts'
import { isStackObjectFaceDown, players } from '../src/domain/card-lookup.ts'
import { createTableSocketSync } from '../src/services/table-socket-sync.ts'
import { createTableStore, getSeatDisplayName } from '../src/state/table-store.ts'
import { createPaymentDialogs } from '../src/ui/auto-tap-dialog.ts'
import { createBattlefieldRenderer } from '../src/ui/battlefield-renderer.ts'
import { createCardPreview } from '../src/ui/card-preview.ts'
import { createHandTrayRenderer } from '../src/ui/hand-tray-renderer.ts'
import { createPromptDialog } from '../src/ui/prompt-dialog.ts'
import { createActivationDialog } from '../src/ui/prompt-dialog-builders.ts'
import { buildStackItemViewModels } from '../src/ui/stack-panel.ts'
import { createTableDrawersAndLog } from '../src/ui/table-drawers-and-log.ts'
import { createTwoPlayerFocusController, resolveDisplayedHandSeat } from '../src/ui/table-hud.ts'

function polyfillDialogs(): void {
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '')
    }
  }
  if (!HTMLDialogElement.prototype.close) {
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.removeAttribute('open')
      this.dispatchEvent(new Event('close'))
    }
  }
}

function makeFakeSocket() {
  type Listener = (...args: any[]) => void
  const listeners = new Map<string, Set<Listener>>()
  const emitted: Array<{ event: string; args: unknown[] }> = []
  const socket: any = {
    connected: true,
    emitted,
    on(event: string, fn: Listener) {
      let set = listeners.get(event)
      if (!set) {
        set = new Set()
        listeners.set(event, set)
      }
      set.add(fn)
      return socket
    },
    off(event: string, fn: Listener) {
      listeners.get(event)?.delete(fn)
      return socket
    },
    emit(event: string, ...args: unknown[]) {
      emitted.push({ event, args })
      const last = args[args.length - 1]
      if (typeof last === 'function') {
        ;(last as (res: ServerResponse) => void)({ ok: true })
      }
      return socket
    },
    timeout(_ms: number) {
      return {
        emit(event: string, ...args: unknown[]) {
          emitted.push({ event, args })
          const last = args[args.length - 1]
          if (typeof last === 'function') {
            ;(last as (err: Error | null, res: ServerResponse) => void)(null, { ok: true })
          }
        },
      }
    },
    triggerServer(event: string, ...args: unknown[]) {
      for (const fn of [...(listeners.get(event) ?? [])]) {
        fn(...args)
      }
    },
  }
  return socket
}

function makeHandCard(overrides: Partial<HandCard> = {}): HandCard {
  return {
    id: 'hand-1',
    name: 'Black Lotus',
    imageUrl: '/cards/lotus.jpg',
    scryfall_uri: '',
    type_line: 'Artifact',
    mana_cost: '{0}',
    cmc: 0,
    ...overrides,
  } as HandCard
}

function makeZoneCard(overrides: Partial<ZoneCardSnapshot> = {}): ZoneCardSnapshot {
  return {
    id: 'zone-1',
    name: 'Teferi\'s Isle',
    imageUrl: '/cards/isle.jpg',
    scryfall_uri: '',
    type_line: 'Legendary Land',
    mana_cost: '',
    cmc: 0,
    ...overrides,
  } as ZoneCardSnapshot
}

function makeBattlefieldCard(overrides: Partial<BattlefieldCard> = {}): BattlefieldCard {
  return {
    id: 'bf-1',
    name: 'Grizzly Bears',
    imageUrl: '/cards/bears.jpg',
    scryfall_uri: '',
    type_line: 'Creature — Bear',
    mana_cost: '{1}{G}',
    cmc: 2,
    power: '2',
    toughness: '2',
    x: 10,
    y: 10,
    rotation: 0,
    counters: {},
    showCounters: false,
    numberCounter: 0,
    showNumberCounter: false,
    powerModifier: 0,
    toughnessModifier: 0,
    showPowerToughness: false,
    isToken: false,
    ...overrides,
  } as BattlefieldCard
}

function makeSeat(id: number, overrides: Partial<SeatSnapshot> = {}): SeatSnapshot {
  return {
    id,
    occupied: true,
    isMine: false,
    playerName: `Player ${id}`,
    lifeTotal: 40,
    deckCount: 50,
    handCount: 1,
    graveyardCount: 0,
    exileCount: 0,
    commanderCount: 0,
    partnerCount: 0,
    handCards: [],
    graveyardCards: [],
    exileCards: [],
    battlefieldCards: [],
    attractionPile: [],
    contraptionPile: [],
    junkyardCards: [],
    scrapyardCards: [],
    commanderCard: null,
    partnerCommanderCard: null,
    companionCard: null,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    commanderDamage: {},
    libraryTopMode: null,
    libraryTopCard: null,
    inspectedTopCard: null,
    inspectedTopCards: [],
    inspectionMode: null,
    sideboardCards: [],
    ...overrides,
  } as SeatSnapshot
}

function makeTurnState(overrides: Partial<TurnState> = {}): TurnState {
  return {
    activeSeatId: 1,
    prioritySeatId: 1,
    turnNumber: 2,
    rulesEnabled: true,
    gameStarted: true,
    step: 'precombatMain',
    stack: [],
    attackers: [],
    blockers: [],
    ...overrides,
  } as TurnState
}

function makeTableSummary(overrides: Partial<TableSummary> = {}): TableSummary {
  return {
    id: 'default',
    name: 'Test Table',
    status: 'active',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T01:00:00Z',
    pausedAt: null,
    completedAt: null,
    rulesEnabled: true,
    planechaseEnabled: false,
    turnNumber: 2,
    gameStarted: true,
    gameOver: false,
    winnerSeatId: null,
    winnerName: null,
    seats: [],
    ...overrides,
  }
}

describe('Wave 1C: DOM, dialog, timer, and body-class leak cleanup', () => {
  beforeEach(() => {
    polyfillDialogs()
    document.body.innerHTML = ''
    document.body.className = ''
  })

  afterEach(() => {
    vi.restoreAllMocks()
    document.body.innerHTML = ''
    document.body.className = ''
  })

  it('removes mid-drag window listeners and preview element when cardPreview.destroy() runs mid-drag', () => {
    const removeSpy = vi.spyOn(window, 'removeEventListener')
    const preview = createCardPreview()
    const cardEl = document.createElement('div')
    document.body.append(cardEl)
    preview.attach(cardEl, '/cards/bolt.jpg', 'Lightning Bolt')

    expect(document.querySelector('.battlefield-card-preview')).not.toBeNull()

    // Start dragging and leave it active (no dragend/drop yet)
    window.dispatchEvent(new Event('dragstart'))
    preview.destroy()

    const removedTypes = removeSpy.mock.calls.map(([type]) => type)
    expect(removedTypes).toContain('dragend')
    expect(removedTypes).toContain('drop')
    expect(removedTypes).toContain('dragstart')
    expect(document.querySelector('.battlefield-card-preview')).toBeNull()
  })

  it('closes and removes dynamically appended prompt, activation, and Ward dialogs on destroy()', () => {
    const socket = makeFakeSocket()
    const promptDialog = createPromptDialog(document)
    const activationDialog = createActivationDialog(document)
    const paymentDialogs = createPaymentDialogs({ socket, showTableNotice: vi.fn() })

    void promptDialog.confirm('Confirm?', 'Are you sure?')
    activationDialog.open('Activate')
    void activationDialog.ask({ kind: 'one', question: 'Choose an option', options: ['Option A'] })
    const mine = makeSeat(1, { isMine: true })
    paymentDialogs.sync(
      makeTurnState({
        pendingWardPayment: {
          payerSeatId: 1,
          targetStackObjectId: 'stack-1',
          amount: 2,
        } as any,
      }),
      mine,
    )

    expect(document.querySelectorAll('body > dialog').length).toBe(3)

    promptDialog.destroy()
    activationDialog.destroy()
    paymentDialogs.destroy()

    expect(document.querySelectorAll('body > dialog').length).toBe(0)
  })

  it('clears debounce timer and aborts in-flight catalog fetch when setupCardLookupAndPrinting().destroy() runs', () => {
    vi.useFakeTimers()
    try {
      document.body.innerHTML = `<div id="app">${renderAppShell()}</div>`
      let capturedSignal: AbortSignal | undefined
      vi.spyOn(globalThis, 'fetch').mockImplementation((_input, init) => {
        capturedSignal = init?.signal ?? undefined
        return new Promise(() => {})
      })

      const controller = setupCardLookupAndPrinting({
        ownedSeat: () => makeSeat(1, { isMine: true }),
        cardPreview: { attach: vi.fn(), clearWithin: vi.fn(), setHost: vi.fn() },
      })

      // Trigger immediate in-flight fetch via openChangePrinting
      controller.openChangePrinting({ cardId: 'bf-1', cardName: 'Sol Ring' })
      expect(capturedSignal).toBeDefined()
      expect(capturedSignal?.aborted).toBe(false)

      // Also queue a debounced input search
      const input = document.querySelector<HTMLInputElement>('#card-lookup-input')!
      input.value = 'Black Lotus'
      input.dispatchEvent(new Event('input'))

      controller.destroy()
      expect(capturedSignal?.aborted).toBe(true)

      const fetchCallsAfterDestroy = vi.mocked(globalThis.fetch).mock.calls.length
      vi.advanceTimersByTime(500)
      expect(vi.mocked(globalThis.fetch).mock.calls.length).toBe(fetchCallsAfterDestroy)
    } finally {
      vi.useRealTimers()
    }
  })

  it('cleans up body subgame classes and dynamic body nodes across full initializeTable mount/destroy cycles', () => {
    for (const tableId of ['table-a', 'table-b']) {
      document.body.innerHTML = `<div id="app">${renderAppShell()}</div>`
      document.body.classList.add('is-subgame-active', 'is-subgame-nested')
      const handle = initializeTable(tableId)
      expect(document.querySelectorAll('body > dialog').length).toBeGreaterThanOrEqual(3)
      expect(document.querySelector('body > .battlefield-card-preview')).not.toBeNull()

      handle.destroy()

      expect(document.body.classList.contains('is-subgame-active')).toBe(false)
      expect(document.body.classList.contains('is-subgame-nested')).toBe(false)
      expect(document.querySelectorAll('body > dialog').length).toBe(0)
      expect(document.querySelector('body > .battlefield-card-preview')).toBeNull()
    }
  })
})

describe('Wave 1C: Completed Game Review, Replay Scrubbing, and Read-Only Table Locks', () => {
  beforeEach(() => {
    polyfillDialogs()
    document.body.innerHTML = `<div id="app">${renderAppShell()}</div>`
  })

  afterEach(() => {
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it('lets both spectators and seat owners switch across all 4 revealed hands in Completed Game Review', () => {
    const socket = makeFakeSocket()
    const cardPreview = {
      attach: vi.fn(),
      clearWithin: vi.fn(),
      refresh: vi.fn(),
      setHost: vi.fn(),
      getHoveredCard: () => null,
      setHoveredCard: vi.fn(),
      destroy: vi.fn(),
    } as any

    for (const viewerOwnsSeat1 of [false, true]) {
      const store = createTableStore('review-table')
      store.setTableMeta(makeTableSummary({
        id: 'review-table',
        name: 'Finals',
        status: 'completed',
        completedAt: '2026-01-01T01:00:00Z',
        gameOver: true,
      }))

      const seats = [
        makeSeat(1, { isMine: viewerOwnsSeat1, handCards: [makeHandCard({ id: 'h1', name: 'Black Lotus' })], handCount: 1 }),
        makeSeat(2, { handCards: [makeHandCard({ id: 'h2', name: 'Ancestral Recall' })], handCount: 1 }),
        makeSeat(3, { handCards: [makeHandCard({ id: 'h3', name: 'Time Walk' })], handCount: 1 }),
        makeSeat(4, { handCards: [makeHandCard({ id: 'h4', name: 'Mox Sapphire' })], handCount: 1 }),
      ]
      store.setSeats(seats)
      store.setTurnState(makeTurnState({ gameOver: true, winnerSeatId: 1 }))

      const handTray = createHandTrayRenderer({
        socket,
        store,
        cardPreview,
        toggleHandTrayButton: document.querySelector('#toggle-hand-tray')!,
        playerHandTray: document.querySelector('#player-hand-tray')!,
        playerHandCount: document.querySelector('#player-hand-count')!,
        playerHandCards: document.querySelector('#player-hand-cards')!,
        setCardDragImage: vi.fn(),
        openCardContextMenu: vi.fn(),
        playLand: vi.fn(),
        openRulesCastDialog: vi.fn(),
      })

      const focus = createTwoPlayerFocusController({
        socket,
        store,
        opponentHandFan: document.querySelector('#opponent-hand-fan')!,
        playerSwitcher: document.querySelector('#player-switcher')!,
        toolsDrawer: document.querySelector('#tools-drawer')!,
        setToolsDrawerOpen: vi.fn(),
        claimOrLeaveSeat: vi.fn(),
        openAiSeatDialog: vi.fn(async () => {}),
        removeAiSeat: vi.fn(),
        adjustSeatLife: vi.fn(),
        onRenderHand: (seat) => handTray.renderHand(seat),
      })

      focus.applyTwoPlayerFocusView()
      handTray.renderHand(resolveDisplayedHandSeat(store, seats))

      // Initial completed review load shows Seat 1's Black Lotus in #player-hand-cards
      // and reveals Seat 2's Ancestral Recall face-up in the opponent hand fan.
      expect(document.querySelector('#player-hand-cards img[alt="Black Lotus"]')).not.toBeNull()
      expect(document.querySelector('#opponent-hand-fan img[alt="Ancestral Recall"]')).not.toBeNull()

      // Switch through Seats 2, 3, 4, and back to 1
      const expectedBySeat: Array<[number, string]> = [
        [2, 'Ancestral Recall'],
        [3, 'Time Walk'],
        [4, 'Mox Sapphire'],
        [1, 'Black Lotus'],
      ]
      for (const [seatId, expectedCardName] of expectedBySeat) {
        const switchBtn = document.querySelector<HTMLButtonElement>(`[data-testid="switch-seat-${seatId}"]`)
        expect(switchBtn).not.toBeNull()
        switchBtn!.click()
        expect(document.querySelector(`#player-hand-cards img[alt="${expectedCardName}"]`)).not.toBeNull()
      }
    }
  })

  it('slices game log on historical replay frames, shields screen from background table-sync, and aborts fetches on destroy()', async () => {
    const socket = makeFakeSocket()
    const store = createTableStore('replay-table')
    store.setTableMeta(makeTableSummary({
      id: 'replay-table',
      name: 'Replay Table',
      status: 'completed',
      completedAt: '2026-01-01T01:00:00Z',
      gameOver: true,
    }))

    const turn1Seats = [makeSeat(1, { lifeTotal: 40 })]
    const turn2Seats = [makeSeat(1, { lifeTotal: 25 })]
    const updatedFinalSeats = [makeSeat(1, { lifeTotal: 12 })]
    const turn1State = makeTurnState({ turnNumber: 1 })
    const turn2State = makeTurnState({ turnNumber: 2, gameOver: true })
    const updatedFinalState = makeTurnState({ turnNumber: 3, gameOver: true })

    store.setSeats(turn2Seats)
    store.setTurnState(turn2State)

    const drawersAndLog = createTableDrawersAndLog({
      socket,
      store,
      cardPreview: { attach: vi.fn(), clearWithin: vi.fn(), refresh: vi.fn(), setHost: vi.fn() } as any,
      promptDialog: createPromptDialog(document),
      tableNotice: document.querySelector('#table-notice')!,
      resetBoardButton: document.querySelector('#reset-board')!,
      onStackItemContextMenu: vi.fn(),
    })

    drawersAndLog.renderGameLog([
      { id: 'log-1', message: 'Turn 1 started', kind: 'card', timestamp: 1000, turnNumber: 1 },
      { id: 'log-2', message: 'Turn 1 land drop', kind: 'card', timestamp: 1001, turnNumber: 1 },
      { id: 'log-3', message: 'Turn 2 lethal', kind: 'life', timestamp: 2000, turnNumber: 2 },
    ])
    expect(document.querySelectorAll('#game-log-entries li').length).toBe(3)

    const renderedSnapshots: Array<{ life: number; turn: number }> = []
    const renderSnapshot = (seats: SeatSnapshot[], turnState: TurnState, logLen?: number | null) => {
      store.setSeats(seats)
      store.setTurnState(turnState)
      if (logLen !== undefined) drawersAndLog.setReplayGameLogLimit(logLen)
      renderedSnapshots.push({ life: seats[0].lifeTotal, turn: turnState.turnNumber })
    }

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.endsWith('/replay')) {
        return new Response(JSON.stringify({
          ok: true,
          replay: {
            frames: [
              { index: 0, turnNumber: 1, activeSeatId: 1, step: 'precombatMain', label: 'Turn 1', timestamp: 1000, gameLogLength: 2 },
              { index: 1, turnNumber: 2, activeSeatId: 1, step: 'end', label: 'Final', timestamp: 2000, gameLogLength: 3 },
            ],
          },
        }), { status: 200 })
      }
      return new Response(JSON.stringify({
        ok: true,
        frame: {
          index: 0,
          frameCount: 2,
          turnNumber: 1,
          activeSeatId: 1,
          step: 'precombatMain',
          label: 'Turn 1',
          timestamp: 1000,
          gameLogLength: 2,
          seats: turn1Seats,
          turnState: turn1State,
        },
      }), { status: 200 })
    })

    const lifecycleUi = createTableLifecycleUi({
      socket,
      store,
      tableId: 'replay-table',
      promptDialog: { confirm: vi.fn(async () => true) },
      showTableNotice: vi.fn(),
      onShowReplayFrame: renderSnapshot,
    })
    lifecycleUi.setLiveSnapshot(turn2Seats, turn2State)

    const socketSync = createTableSocketSync({
      socket,
      store,
      connectionDot: document.querySelector('#connection-dot')!,
      connectionLabel: document.querySelector('#connection-label')!,
      frontendVersionLabel: document.querySelector('#frontend-version-label')!,
      backendVersionLabel: document.querySelector('#backend-version-label')!,
      tableNotice: document.querySelector('#table-notice')!,
      deckActionStatus: document.querySelector('#deck-action-status')!,
      showTableNotice: vi.fn(),
      onRenderTable: (seats) => {
        renderedSnapshots.push({ life: seats[0].lifeTotal, turn: store.getTurnState().turnNumber })
      },
      onRenderTurnIndicator: vi.fn(),
      onRenderBattlefield: vi.fn(),
      onRenderHand: vi.fn(),
      onRenderSideboard: vi.fn(),
      onUpdateLibraryControls: vi.fn(),
      onRenderGameLog: (entries) => drawersAndLog.renderGameLog(entries),
      onAppendGameLogEntry: (entry) => drawersAndLog.appendGameLogEntry(entry),
      onClearGameLog: () => drawersAndLog.clearGameLog(),
      onRenderZoneViewers: vi.fn(),
      onRemoveLibrarySearchCard: vi.fn(),
      onTableMetaUpdated: (meta) => lifecycleUi.applyTableMeta(meta),
      isViewingHistoricalReplayFrame: () => lifecycleUi.isViewingHistoricalReplayFrame(),
      onUpdateLiveSnapshot: (seats, ts) => lifecycleUi.setLiveSnapshot(seats, ts),
      onApplyReadOnlyLocks: () => lifecycleUi.applyReadOnlyButtonLocks(),
      zoneAnimator: { captureBeforeRender: vi.fn(), animateAfterRender: vi.fn(), reset: vi.fn() },
      judgeDrawer: { setStatus: vi.fn(), setPublicHistory: vi.fn(), addPublicEntry: vi.fn(), clearPublicHistory: vi.fn(), resetAll: vi.fn() },
    })

    lifecycleUi.applyTableMeta(store.getTableMeta()!)
    await vi.waitFor(() => {
      expect(document.querySelector('#replay-frame-label')?.textContent).toBe('Final (2/2)')
    })

    // Scrub back to frame 1/2 (Turn 1)
    document.querySelector<HTMLButtonElement>('#replay-prev-btn')!.click()
    await vi.waitFor(() => {
      expect(document.querySelector('#replay-frame-label')?.textContent).toBe('Turn 1 (1/2)')
    })
    expect(lifecycleUi.isViewingHistoricalReplayFrame()).toBe(true)
    expect(store.getSeats()[0].lifeTotal).toBe(40)
    expect(document.querySelectorAll('#game-log-entries li').length).toBe(2)

    // Background table-sync and game-log-entry arrive while viewing historical frame 1/2:
    // screen stays on Turn 1 (life 40, 2 log entries), while liveSnapshot & fullGameLog update in background!
    const snapshotCountBeforeSync = renderedSnapshots.length
    socket.triggerServer('table-sync', {
      tableId: 'replay-table',
      seats: updatedFinalSeats,
      turnState: updatedFinalState,
    })
    socket.triggerServer('game-log-entry', {
      id: 'log-4',
      message: 'Post-game note',
      kind: 'card',
      timestamp: 3000,
      turnNumber: 3,
    })
    expect(renderedSnapshots.length).toBe(snapshotCountBeforeSync)
    expect(store.getSeats()[0].lifeTotal).toBe(40)
    expect(document.querySelectorAll('#game-log-entries li').length).toBe(2)

    // Scrub forward to Final (2/2): restores updated liveSnapshot (life 12, turn 3) and full 4-entry log!
    document.querySelector<HTMLButtonElement>('#replay-next-btn')!.click()
    expect(lifecycleUi.isViewingHistoricalReplayFrame()).toBe(false)
    expect(store.getSeats()[0].lifeTotal).toBe(12)
    expect(store.getTurnState().turnNumber).toBe(3)
    expect(document.querySelectorAll('#game-log-entries li').length).toBe(4)

    // Verify destroy() aborts an in-flight frame fetch
    let pendingSignal: AbortSignal | undefined
    vi.mocked(globalThis.fetch).mockImplementationOnce((_input, init) => {
      pendingSignal = init?.signal ?? undefined
      return new Promise(() => {})
    })
    // Clear cache by creating a fresh lifecycle UI on another table and triggering fetch
    const lifecycleUi2 = createTableLifecycleUi({
      socket,
      store,
      tableId: 'replay-table-2',
      promptDialog: { confirm: vi.fn(async () => true) },
      showTableNotice: vi.fn(),
    })
    lifecycleUi2.applyTableMeta({ ...store.getTableMeta()!, id: 'replay-table-2' })
    expect(pendingSignal?.aborted).toBe(false)
    lifecycleUi2.destroy()
    expect(pendingSignal?.aborted).toBe(true)

    lifecycleUi.destroy()
    socketSync.destroy()
    drawersAndLog.destroy()
  })

  it('locks all gameplay controls, DnD, and hand click-to-cast when paused/completed and preserves locks across turn-state flushes', async () => {
    const socket = makeFakeSocket()
    const store = createTableStore('paused-table')
    store.setTableMeta(makeTableSummary({
      id: 'paused-table',
      name: 'Paused Table',
      status: 'paused',
      pausedAt: '2026-01-01T01:00:00Z',
    }))

    const seat1 = makeSeat(1, {
      isMine: true,
      handCards: [
        makeHandCard({ id: 'forest-1', name: 'Forest', type_line: 'Basic Land — Forest', mana_cost: '' }),
        makeHandCard({ id: 'bolt-1', name: 'Lightning Bolt', type_line: 'Instant', mana_cost: '{R}', rulesSpell: { speed: 'instant' } }),
      ],
      battlefieldCards: [makeBattlefieldCard({ id: 'bear-1', name: 'Grizzly Bears' })],
    })
    const seat2 = makeSeat(2)
    store.setSeats([seat1, seat2])
    store.setTurnState(makeTurnState({
      planechase: { enabled: true, currentPlane: { id: 'p1', name: 'Naya', type_line: 'Plane — Alara', oracle_text: '', imageUrl: '' }, dieRollCost: 0, planarDeckCount: 10 },
    } as Partial<TurnState>))

    const cardPreview = {
      attach: vi.fn(),
      clearWithin: vi.fn(),
      refresh: vi.fn(),
      setHost: vi.fn(),
      getHoveredCard: () => null,
      setHoveredCard: vi.fn(),
    } as any

    const playLand = vi.fn()
    const openRulesCastDialog = vi.fn()
    const handTray = createHandTrayRenderer({
      socket,
      store,
      cardPreview,
      toggleHandTrayButton: document.querySelector('#toggle-hand-tray')!,
      playerHandTray: document.querySelector('#player-hand-tray')!,
      playerHandCount: document.querySelector('#player-hand-count')!,
      playerHandCards: document.querySelector('#player-hand-cards')!,
      setCardDragImage: vi.fn(),
      openCardContextMenu: vi.fn(),
      playLand,
      openRulesCastDialog,
    })

    const focus = createTwoPlayerFocusController({
      socket,
      store,
      opponentHandFan: document.querySelector('#opponent-hand-fan')!,
      playerSwitcher: document.querySelector('#player-switcher')!,
      toolsDrawer: document.querySelector('#tools-drawer')!,
      setToolsDrawerOpen: vi.fn(),
      claimOrLeaveSeat: vi.fn(),
      openAiSeatDialog: vi.fn(async () => {}),
      removeAiSeat: vi.fn(),
      adjustSeatLife: vi.fn(),
    })

    const priorityControls = createPriorityAndTurnControls({
      socket,
      store,
      promptDialog: createPromptDialog(document),
      stackPanelController: { render: vi.fn() },
      judgeDrawer: { isOpen: () => false, setOpen: vi.fn() },
      applyTwoPlayerFocusView: () => focus.applyTwoPlayerFocusView(),
      showTableNotice: vi.fn(),
    })

    const lifecycleUi = createTableLifecycleUi({
      socket,
      store,
      tableId: 'paused-table',
      promptDialog: { confirm: vi.fn(async () => true) },
      showTableNotice: vi.fn(),
    })

    const bfRenderer = createBattlefieldRenderer({
      socket,
      store,
      cardPreview,
      setCardDragImage: vi.fn(),
      openCardContextMenu: vi.fn(),
      openDungeonRoomDialog: vi.fn(),
      adjustCardCounters: vi.fn(),
      adjustCardNumberCounter: vi.fn(),
      adjustCardPowerToughness: vi.fn(),
    })

    const moveBattlefieldCard = vi.fn(async () => {})
    initializeTableDndAndSelection({
      socket,
      store,
      cardPreview,
      playerHandTray: document.querySelector('#player-hand-tray')!,
      playerHandCards: document.querySelector('#player-hand-cards')!,
      showTableNotice: vi.fn(),
      emitCardMutation: vi.fn(async () => ({ ok: true })),
      moveBattlefieldCard,
      moveTopCardToBattlefield: vi.fn(async () => {}),
      moveSideboardCard: vi.fn(async () => {}),
      moveCardToLibrary: vi.fn(async () => {}),
      setCommandZoneCard: vi.fn(async () => {}),
      moveCardToGraveyard: vi.fn(async () => {}),
      drawTopCard: vi.fn(),
      drawSupplementalCard: vi.fn(),
      deleteSelectedBattlefieldCard: vi.fn(),
      removeLibrarySearchCard: vi.fn(),
      getLandManaAbilityChoices: () => [],
      requestLandManaChoice: vi.fn(),
      openCardContextMenu: vi.fn(),
      openLibraryContextMenu: vi.fn(),
    })

    // Inject a quick-action button in #phase-bar-quick-actions to verify read-only disabling
    const quickBtn = document.createElement('button')
    document.querySelector('#phase-bar-quick-actions')!.append(quickBtn)

    priorityControls.renderTurnIndicator()
    focus.applyTwoPlayerFocusView()
    handTray.renderHand(seat1)
    bfRenderer.renderBattlefield(seat1)
    lifecycleUi.applyTableMeta(store.getTableMeta()!)

    for (const sel of [
      '#advance-combat-step',
      '#undo-last-action',
      '#pass-turn',
      '#toggle-auto-pass',
      '#order-combat-blockers',
      '#planechase-roll-die-btn',
    ]) {
      expect(document.querySelector<HTMLButtonElement>(sel)?.disabled, sel).toBe(true)
    }
    document.querySelectorAll<HTMLButtonElement>('#phase-track [data-phase-id]').forEach((pill) => {
      expect(pill.disabled).toBe(true)
    })
    document.querySelectorAll<HTMLButtonElement>('.switcher-life-step').forEach((btn) => {
      expect(btn.disabled).toBe(true)
    })
    expect(quickBtn.disabled).toBe(true)

    // Hand cards are not draggable and do not cast/play on click
    const handImgs = document.querySelectorAll<HTMLImageElement>('#player-hand-cards img')
    expect(handImgs.length).toBe(2)
    for (const img of handImgs) {
      expect(img.draggable).toBe(false)
      expect(img.classList.contains('is-rules-castable')).toBe(false)
      img.click()
    }
    expect(playLand).not.toHaveBeenCalled()
    expect(openRulesCastDialog).not.toHaveBeenCalled()

    // Battlefield card is not draggable and dropping onto battlefield is ignored while read-only
    const bfCard = document.querySelector<HTMLElement>('.face-up-card[data-battlefield-card-id="bear-1"]')!
    expect(bfCard.draggable).toBe(false)
    const dropSurface = document.querySelector<HTMLElement>('[data-battlefield="1"]')!
    const dropEvent = new Event('drop', { bubbles: true, cancelable: true }) as DragEvent
    Object.defineProperty(dropEvent, 'dataTransfer', {
      value: { getData: () => JSON.stringify({ source: 'battlefield', id: 'bear-1' }) },
    })
    dropSurface.dispatchEvent(dropEvent)
    expect(moveBattlefieldCard).not.toHaveBeenCalled()

    // Verify turn-state-only microtask flush via createTableSocketSync re-applies read-only button locks
    const socketSync = createTableSocketSync({
      socket,
      store,
      connectionDot: document.querySelector('#connection-dot')!,
      connectionLabel: document.querySelector('#connection-label')!,
      frontendVersionLabel: document.querySelector('#frontend-version-label')!,
      backendVersionLabel: document.querySelector('#backend-version-label')!,
      tableNotice: document.querySelector('#table-notice')!,
      deckActionStatus: document.querySelector('#deck-action-status')!,
      showTableNotice: vi.fn(),
      onRenderTable: vi.fn(),
      onRenderTurnIndicator: () => {
        // Simulate turn indicator re-enabling a button if not re-locked
        document.querySelector<HTMLButtonElement>('#pass-turn')!.disabled = false
        priorityControls.renderTurnIndicator()
      },
      onRenderBattlefield: vi.fn(),
      onRenderHand: vi.fn(),
      onRenderSideboard: vi.fn(),
      onUpdateLibraryControls: vi.fn(),
      onRenderGameLog: vi.fn(),
      onAppendGameLogEntry: vi.fn(),
      onClearGameLog: vi.fn(),
      onRenderZoneViewers: vi.fn(),
      onRemoveLibrarySearchCard: vi.fn(),
      onApplyReadOnlyLocks: () => lifecycleUi.applyReadOnlyButtonLocks(),
      zoneAnimator: { captureBeforeRender: vi.fn(), animateAfterRender: vi.fn(), reset: vi.fn() },
      judgeDrawer: { setStatus: vi.fn(), setPublicHistory: vi.fn(), addPublicEntry: vi.fn(), clearPublicHistory: vi.fn(), resetAll: vi.fn() },
    })

    socket.triggerServer('turn-state', makeTurnState({ step: 'postcombatMain' }))
    await Promise.resolve()
    expect(document.querySelector<HTMLButtonElement>('#pass-turn')!.disabled).toBe(true)
    socketSync.destroy()

    lifecycleUi.destroy()
  })
})

describe('Wave 1C: DivideAmount, Judge focus lookup, shared helpers, and cleanups', () => {
  it('handles DivideAmount { x: true, plus: N } and { oneOf: number[] } in collectSpellTargetChoices', async () => {
    const seats = [
      makeSeat(1, {
        isMine: true,
        battlefieldCards: [
          makeBattlefieldCard({ id: 'c1', name: 'Bear A' }),
          makeBattlefieldCard({ id: 'c2', name: 'Bear B' }),
          makeBattlefieldCard({ id: 'c3', name: 'Bear C' }),
        ],
      }),
    ]
    const xInput = document.createElement('input')
    xInput.value = '0'
    const xOption = document.createElement('div')
    xOption.hidden = false

    // 1) { x: true, plus: 1 } across 3 targets -> minX = max(0, 3 - 1) = 2; pickedX = 4 -> divides 5, xInput becomes "4"
    const promptNumber = vi.fn(async () => 4)
    const divide = vi.fn(async () => [2, 2, 1])
    const xPlusCard = makeHandCard({
      id: 'spell-x-plus',
      name: 'Rolling Thunder Variant',
      rulesSpell: {
        speed: 'sorcery',
        targetKind: 'creature',
        targetCount: { min: 1, max: 3 },
        targetDivideAmount: { x: true, plus: 1 },
      },
    })

    const resXPlus = await collectSpellTargetChoices(
      {
        shell: {} as any,
        controls: { xValue: xInput, xValueOption: xOption } as any,
        promptDialog: {
          chooseMany: vi.fn(async () => [0, 1, 2]),
          promptNumber,
          chooseOne: vi.fn(),
          divide,
        } as any,
        getSeats: () => seats,
        getTurnState: () => makeTurnState(),
        ownedSeat: () => seats[0],
        getSeatDisplayName,
        showTableNotice: vi.fn(),
      },
      xPlusCard,
      'creature',
    )

    expect(promptNumber).toHaveBeenCalledWith(
      'Rolling Thunder Variant',
      expect.stringContaining('at least 2'),
      expect.objectContaining({ min: 2, initial: 2 }),
    )
    expect(divide).toHaveBeenCalledWith(
      'Rolling Thunder Variant',
      expect.stringContaining('Divide 5'),
      expect.any(Array),
      5,
      expect.objectContaining({ eyebrow: 'DECISION', optionCardIds: ['c1', 'c2', 'c3'] }),
    )
    expect(xInput.value).toBe('4')
    expect(resXPlus?.choices[0]?.targets).toEqual({
      targetCardIds: ['c1', 'c2', 'c3'],
      divisions: [2, 2, 1],
    })

    // 2) { oneOf: [2, 5] } with 3 targets -> only 5 >= 3, so skips chooseOne and divides 5 directly
    const chooseOneSingle = vi.fn()
    const divideSingle = vi.fn(async () => [2, 2, 1])
    const oneOfCard = makeHandCard({
      id: 'spell-one-of',
      name: 'Modal Barrage',
      rulesSpell: {
        speed: 'sorcery',
        targetKind: 'creature',
        targetCount: { min: 1, max: 3 },
        targetDivideAmount: { oneOf: [2, 5] },
      },
    })

    const resOneOfSingle = await collectSpellTargetChoices(
      {
        shell: {} as any,
        controls: {} as any,
        promptDialog: {
          chooseMany: vi.fn(async () => [0, 1, 2]),
          promptNumber: vi.fn(),
          chooseOne: chooseOneSingle,
          divide: divideSingle,
        } as any,
        getSeats: () => seats,
        getTurnState: () => makeTurnState(),
        ownedSeat: () => seats[0],
        getSeatDisplayName,
        showTableNotice: vi.fn(),
      },
      oneOfCard,
      'creature',
    )
    expect(chooseOneSingle).not.toHaveBeenCalled()
    expect(divideSingle).toHaveBeenCalledWith(
      'Modal Barrage',
      expect.stringContaining('Divide 5'),
      expect.any(Array),
      5,
      expect.objectContaining({ eyebrow: 'DECISION', optionCardIds: ['c1', 'c2', 'c3'] }),
    )
    expect(resOneOfSingle?.choices[0]?.targets.divisions).toEqual([2, 2, 1])

    // 3) { oneOf: [2, 5] } with 2 targets -> both [2, 5] valid, prompts chooseOne and uses selected index 1 -> 5
    const chooseOneMulti = vi.fn(async () => 1)
    const divideMulti = vi.fn(async () => [3, 2])
    const resOneOfMulti = await collectSpellTargetChoices(
      {
        shell: {} as any,
        controls: {} as any,
        promptDialog: {
          chooseMany: vi.fn(async () => [0, 1]),
          promptNumber: vi.fn(),
          chooseOne: chooseOneMulti,
          divide: divideMulti,
        } as any,
        getSeats: () => seats,
        getTurnState: () => makeTurnState(),
        ownedSeat: () => seats[0],
        getSeatDisplayName,
        showTableNotice: vi.fn(),
      },
      oneOfCard,
      'creature',
    )
    expect(chooseOneMulti).toHaveBeenCalledWith(
      'Modal Barrage',
      expect.stringContaining('Choose the total amount'),
      ['2', '5'],
      expect.objectContaining({ eyebrow: 'DECISION' }),
    )
    expect(divideMulti).toHaveBeenCalledWith(
      'Modal Barrage',
      expect.stringContaining('Divide 5'),
      expect.any(Array),
      5,
      expect.objectContaining({ eyebrow: 'DECISION', optionCardIds: ['c1', 'c2'] }),
    )
    expect(resOneOfMulti?.choices[0]?.targets.divisions).toEqual([3, 2])
  })

  it('resolves Judge card focus across phasedOut, libraryTopCard, attraction/contraption piles, junkyard/scrapyard, and face-down stack objects', () => {
    const store = createTableStore('judge-focus-table')
    store.setSeats([
      makeSeat(1, {
        isMine: true,
        phasedOutCards: [makeBattlefieldCard({ id: 'phased-1', name: 'Teferi\'s Imp' })],
        libraryTopCard: makeZoneCard({ id: 'libtop-1', name: 'Sensei\'s Divining Top' }),
        attractionPile: [makeZoneCard({ id: 'attr-1', name: 'Ferris Wheel' })],
        junkyardCards: [makeZoneCard({ id: 'junk-1', name: 'Bumper Cars' })],
        contraptionPile: [makeZoneCard({ id: 'cont-1', name: 'Widget Contraption' })],
        scrapyardCards: [makeZoneCard({ id: 'scrap-1', name: ' Sprocket Contraption' })],
      }),
    ])
    const faceDownStackItem: RulesStackObject = {
      id: 'stack-fd-1',
      kind: 'spell',
      controllerSeatId: 2,
      label: 'Face-down creature spell',
      sourceCardId: 'morph-1',
      cardSnapshot: makeZoneCard({ id: 'morph-1', name: '', faceDown: true }),
      targets: [],
      instructions: [],
    }
    store.setTurnState(makeTurnState({ stack: [faceDownStackItem] }))

    expect(store.resolveJudgeFocusForCardId('phased-1')).toEqual({ cardId: 'phased-1', name: 'Teferi\'s Imp', isHiddenZone: false })
    expect(store.resolveJudgeFocusForCardId('libtop-1')).toEqual({ cardId: 'libtop-1', name: 'Sensei\'s Divining Top', isHiddenZone: true })
    expect(store.resolveJudgeFocusForCardId('attr-1')).toEqual({ cardId: 'attr-1', name: 'Ferris Wheel', isHiddenZone: true })
    expect(store.resolveJudgeFocusForCardId('junk-1')).toEqual({ cardId: 'junk-1', name: 'Bumper Cars', isHiddenZone: false })
    expect(store.resolveJudgeFocusForCardId('cont-1')).toEqual({ cardId: 'cont-1', name: 'Widget Contraption', isHiddenZone: true })
    expect(store.resolveJudgeFocusForCardId('scrap-1')).toEqual({ cardId: 'scrap-1', name: ' Sprocket Contraption', isHiddenZone: false })

    expect(isStackObjectFaceDown(faceDownStackItem)).toBe(true)
    expect(store.resolveJudgeFocusForCardId('morph-1')).toEqual({
      stackObjectId: 'stack-fd-1',
      name: 'Face-down creature spell',
      isHiddenZone: true,
    })

    // Verify stack-panel view model uses the shared face-down detection
    const stackVms = buildStackItemViewModels([faceDownStackItem], [makeSeat(2)], players)
    expect(stackVms).toHaveLength(1)
    expect(stackVms[0].isFaceDown).toBe(true)
    expect(stackVms[0].imageUrl).toBe('/card-back.webp')
  })

  it('validates #combat-order-dialog actions class, escapeHtml single quotes, parseSideboardText, and isValidManaCost', () => {
    document.body.innerHTML = `<div id="app">${renderAppShell()}</div>`
    const combatDialog = document.querySelector('#combat-order-dialog')!
    expect(combatDialog.querySelector('.deck-dialog-actions')).not.toBeNull()
    expect(combatDialog.querySelector('.deck-action-buttons')).toBeNull()

    expect(escapeHtml(`Urza's <Saga> & "Friends"`)).toBe('Urza&#39;s &lt;Saga&gt; &amp; &quot;Friends&quot;')

    const parsed = parseSideboardText([
      'Sideboard:',
      '2x Wear // Tear (DGM) 135 *F* ^Removal^',
      '1 Tormod\'s Crypt [M21]',
    ].join('\n'))
    expect(parsed).toEqual([
      { quantity: 2, name: 'Wear // Tear' },
      { quantity: 1, name: 'Tormod\'s Crypt' },
    ])

    expect(isValidManaCost({ generic: 2, blue: 1, hybrid: [['white', 'blue']] })).toBe(true)
    expect(isValidManaCost({})).toBe(false)
    expect(isValidManaCost({ generic: -1 })).toBe(false)
    expect(isValidManaCost(null)).toBe(false)
  })
})

describe('Wave 1C: Frontend module graph & file size hygiene', () => {
  it('enforces zero circular imports in src/**, zero src/ui -> src/features imports, and <750 lines per src file', () => {
    const repoRoot = path.resolve(__dirname, '..')
    const srcRoot = path.join(repoRoot, 'src')

    function walk(dir: string): string[] {
      const out: string[] = []
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) out.push(...walk(full))
        else out.push(full)
      }
      return out
    }

    const files = walk(srcRoot)
    const over750: string[] = []
    const forbiddenNames: string[] = []
    const uiToFeatures: string[] = []
    const graph = new Map<string, string[]>()

    for (const file of files) {
      const rel = path.relative(repoRoot, file).replace(/\\/g, '/')
      const base = path.basename(rel)
      if (/-\d+\.|(-extended\.)/.test(base)) forbiddenNames.push(rel)
      if (rel.endsWith('.ts') || rel.endsWith('.css')) {
        const lineCount = fs.readFileSync(file, 'utf8').split(/\r?\n/).length
        if (lineCount >= 750) over750.push(`${rel} (${lineCount})`)
      }
      if (rel.endsWith('.ts')) {
        const text = fs.readFileSync(file, 'utf8')
        const deps: string[] = []
        for (const match of text.matchAll(/(?:import|export)\s+(?:type\s+)?(?:[^'"]*?\s+from\s+)?['"](\.[^'"]+)['"]/g)) {
          let resolved = path.posix.normalize(path.posix.join(path.posix.dirname(rel), match[1]))
          if (!resolved.endsWith('.ts') && fs.existsSync(path.join(repoRoot, `${resolved}.ts`))) {
            resolved += '.ts'
          }
          if (resolved.startsWith('src/')) {
            deps.push(resolved)
            if (rel.startsWith('src/ui/') && resolved.startsWith('src/features/')) {
              uiToFeatures.push(`${rel} -> ${resolved}`)
            }
          }
        }
        graph.set(rel, deps)
      }
    }

    let idx = 0
    const stack: string[] = []
    const onStack = new Set<string>()
    const indices = new Map<string, number>()
    const lowlink = new Map<string, number>()
    const cycles: string[][] = []

    function strongconnect(v: string): void {
      indices.set(v, idx)
      lowlink.set(v, idx)
      idx += 1
      stack.push(v)
      onStack.add(v)
      for (const w of graph.get(v) ?? []) {
        if (!graph.has(w)) continue
        if (!indices.has(w)) {
          strongconnect(w)
          lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!))
        } else if (onStack.has(w)) {
          lowlink.set(v, Math.min(lowlink.get(v)!, indices.get(w)!))
        }
      }
      if (lowlink.get(v) === indices.get(v)) {
        const scc: string[] = []
        let w: string
        do {
          w = stack.pop()!
          onStack.delete(w)
          scc.push(w)
        } while (w !== v)
        if (scc.length > 1 || (graph.get(v) ?? []).includes(v)) cycles.push(scc)
      }
    }

    for (const node of graph.keys()) {
      if (!indices.has(node)) strongconnect(node)
    }

    expect(over750).toEqual([])
    expect(forbiddenNames).toEqual([])
    expect(uiToFeatures).toEqual([])
    expect(cycles).toEqual([])
  })
})
