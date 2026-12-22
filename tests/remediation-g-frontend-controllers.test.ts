// @vitest-environment jsdom
// Remediation G: focused unit tests for frontend controllers & renderers.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BattlefieldCard, HandCard, SeatSnapshot, ServerResponse, TurnState } from '../src/models.ts'
import type { PromptDialog } from '../src/ui/prompt-dialog.ts'

// Hoisted mock socket for effect-decision-dialog.ts (which imports `socket` directly).
const mockEffectSocket = vi.hoisted(() => {
  type Ack = (err: Error | null, res: ServerResponse) => void
  const handlers = new Map<string, (payload: unknown, ack?: Ack) => void>()
  const emitted: Array<{ event: string; payload: unknown }> = []
  return {
    connected: true,
    handlers,
    emitted,
    reset() {
      this.connected = true
      this.handlers.clear()
      this.emitted.length = 0
    },
    timeout() {
      return {
        emit: (event: string, payload: unknown, ack?: Ack) => {
          emitted.push({ event, payload })
          const fn = handlers.get(event)
          if (fn) fn(payload, ack)
          else ack?.(null, { ok: true })
        },
      }
    },
    emit(event: string, payload?: unknown) {
      emitted.push({ event, payload })
    },
  }
})

vi.mock('../src/services/socket.ts', () => ({
  socket: mockEffectSocket,
}))

import {
  emitWithTargetGroupLoop,
  seatLabelForId,
  tapManaSelections,
} from '../src/features/action-declaration-pipeline.ts'
import { createActivatedAbilityController } from '../src/features/activated-ability-controller.ts'
import { createKeywordActivationController } from '../src/features/keyword-activation-controller.ts'
import { createEffectDecisionDialog } from '../src/features/effect-decision-dialog.ts'
import { analyzeSpellCostFlags } from '../src/features/spell-cast-costs.ts'
import { resolveSpellFaceSelection } from '../src/features/spell-cast-dialog.ts'
import { createLandEntryDialog } from '../src/features/land-entry-dialog.ts'
import { createCombatDialogsController } from '../src/features/combat-dialogs.ts'
import { createTableSocketSync } from '../src/services/table-socket-sync.ts'
import {
  createBattlefieldRenderer,
  formatModifiedStat,
  getStartingLoyaltyCounter,
} from '../src/ui/battlefield-renderer.ts'
import { createHandTrayRenderer } from '../src/ui/hand-tray-renderer.ts'
import { createTwoPlayerFocusController } from '../src/ui/table-hud.ts'
import { createTableStore } from '../src/state/table-store.ts'

function createFakeSocket() {
  type Listener = (...args: any[]) => void
  const listeners = new Map<string, Set<Listener>>()
  const emitHandlers = new Map<string, (payload: any, ack?: (err: Error | null, res: ServerResponse) => void) => void>()
  const emitted: Array<{ event: string; payload: unknown }> = []
  const socket: any = {
    connected: true,
    emitted,
    emitHandlers,
    on(event: string, fn: Listener) {
      let set = listeners.get(event)
      if (!set) { set = new Set(); listeners.set(event, set) }
      set.add(fn)
      return socket
    },
    off(event: string, fn: Listener) {
      listeners.get(event)?.delete(fn)
      return socket
    },
    trigger(event: string, ...args: unknown[]) {
      for (const fn of [...(listeners.get(event) ?? [])]) fn(...args)
    },
    listenerCount(event: string) {
      return listeners.get(event)?.size ?? 0
    },
    emit(event: string, payload?: unknown) {
      emitted.push({ event, payload })
      return socket
    },
    timeout() {
      return {
        emit(event: string, payload: unknown, ack?: (err: Error | null, res: ServerResponse) => void) {
          emitted.push({ event, payload })
          const handler = emitHandlers.get(event)
          if (handler) handler(payload, ack)
          else ack?.(null, { ok: true })
        },
      }
    },
  }
  return socket
}

function makeSeat(id: number, overrides: Partial<SeatSnapshot> = {}): SeatSnapshot {
  return {
    id,
    occupied: true,
    isMine: id === 1,
    isAi: false,
    playerName: `Player ${id}`,
    lifeTotal: 40,
    poisonCounters: 0,
    energyCounters: 0,
    radCounters: 0,
    experienceCounters: 0,
    ticketCounters: 0,
    commanderTax: 0,
    partnerTax: 0,
    commanderDamage: {},
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    deckCount: 40,
    handCount: 0,
    graveyardCount: 0,
    exileCount: 0,
    handCards: [],
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
    sideboardCards: [],
    commandZone: [],
    ...overrides,
  } as SeatSnapshot
}

function makeTurnState(overrides: Partial<TurnState> = {}): TurnState {
  return {
    rulesEnabled: true,
    gameStarted: true,
    turnNumber: 2,
    activeSeatId: 1,
    prioritySeatId: 1,
    step: 'precombatMain',
    stack: [],
    attackers: [],
    blockers: [],
    ...overrides,
  } as TurnState
}

function makePromptDialog(overrides: Partial<PromptDialog> = {}): PromptDialog {
  return {
    alert: vi.fn(async () => {}),
    confirm: vi.fn(async () => true),
    chooseOne: vi.fn(async () => 0),
    chooseMany: vi.fn(async () => [0]),
    chooseNumber: vi.fn(async () => 1),
    promptText: vi.fn(async () => 'test'),
    ...overrides,
  } as unknown as PromptDialog
}

beforeEach(() => {
  mockEffectSocket.reset()
  document.body.innerHTML = ''
  if (typeof HTMLDialogElement !== 'undefined') {
    if (!HTMLDialogElement.prototype.showModal) {
      HTMLDialogElement.prototype.showModal = function showModal() {
        this.open = true
      }
    }
    if (!HTMLDialogElement.prototype.close) {
      HTMLDialogElement.prototype.close = function close() {
        this.open = false
        this.dispatchEvent(new Event('close'))
      }
    }
  }
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('action-declaration-pipeline', () => {
  it('formats seat labels with fallback when seat is missing', () => {
    const seats = [makeSeat(1, { playerName: 'Alice' })]
    expect(seatLabelForId(seats, 1, (s) => s.playerName ?? `Seat ${s.id}`)).toBe('Alice')
    expect(seatLabelForId(seats, 4, (s) => s.playerName ?? `Seat ${s.id}`)).toBe('Seat 4')
  })

  it('handles targetGroupChoice retry loop and onNeededManaCost single auto-tap retry', async () => {
    const socket = createFakeSocket()
    const seats = [makeSeat(1), makeSeat(2)]
    const promptDialog = makePromptDialog({
      chooseOne: vi.fn(async () => 0),
    })

    let callCount = 0
    socket.emitHandlers.set('cast-rule-spell', (_payload: any, ack: any) => {
      callCount += 1
      if (callCount === 1) {
        ack(null, {
          ok: false,
          targetGroupChoice: {
            index: 0,
            total: 1,
            min: 1,
            max: 1,
            candidates: [{ value: { seatId: 2 }, name: 'Player 2', seatId: 2 }],
          },
        })
      } else if (callCount === 2) {
        ack(null, { ok: false, neededManaCost: { red: 1 } })
      } else {
        ack(null, { ok: true })
      }
    })

    const onResult = vi.fn()
    const onNeededManaCost = vi.fn((state: string[], _res: ServerResponse, retry: (next: string[]) => void) => {
      retry([...state, 'tapped'])
      return true
    })

    emitWithTargetGroupLoop<string[]>({
      socket,
      event: 'cast-rule-spell',
      initialState: [],
      buildPayload: (state) => ({ steps: state }),
      applyTargetGroup: (state, _choice, value) => [...state, JSON.stringify(value)],
      sourceName: 'Lightning Bolt',
      getSeats: () => seats,
      getSeatDisplayName: (s) => s.playerName ?? `Seat ${s.id}`,
      promptDialog,
      onNeededManaCost,
      onResult,
    })

    await vi.waitFor(() => expect(onResult).toHaveBeenCalledTimes(1))
    expect(callCount).toBe(3)
    expect(onNeededManaCost).toHaveBeenCalledTimes(1)
    expect(onResult).toHaveBeenCalledWith(null, { ok: true })
  })

  it('tapManaSelections stops early when server pauses for replacement choice', async () => {
    const socket = createFakeSocket()
    let calls = 0
    socket.emitHandlers.set('tap-land-for-mana', (_payload: any, ack: any) => {
      calls += 1
      if (calls === 1) ack(null, { ok: true, pendingReplacementOrder: true })
      else ack(null, { ok: true })
    })

    const res = await tapManaSelections(socket, [
      { cardId: 'land-1', manaOptionIndex: 0 },
      { cardId: 'land-2', manaOptionIndex: 0 },
    ] as any)

    expect(res).toEqual({ ok: true, pausedForChoice: true })
    expect(calls).toBe(1)
  })
})

describe('activated-ability-controller', () => {
  it('closes activationDialog, emits activate-land-ability, and surfaces errors', async () => {
    const socket = createFakeSocket()
    const showTableNotice = vi.fn()
    const activationDialog = { close: vi.fn() } as any
    const seats = [
      makeSeat(1, {
        battlefieldCards: [{ id: 'sol-1', name: 'Sol Ring', type_line: 'Artifact' } as BattlefieldCard],
      }),
    ]

    socket.emitHandlers.set('activate-land-ability', (payload: any, ack: any) => {
      expect(payload).toMatchObject({ cardId: 'sol-1', abilityIndex: 0, targetCardId: 'bear-1' })
      ack(null, { ok: false, error: 'Not enough mana.' })
    })

    const controller = createActivatedAbilityController({
      socket,
      activationDialog,
      promptDialog: makePromptDialog(),
      getSeats: () => seats,
      getTurnState: () => makeTurnState(),
      ownedSeat: () => seats[0],
      getSeatDisplayName: (s) => s.playerName ?? `Seat ${s.id}`,
      showTableNotice,
    })

    await controller.activateLandAbilityRequest('sol-1', 0, 'bear-1')
    expect(activationDialog.close).toHaveBeenCalledTimes(1)
    expect(showTableNotice).toHaveBeenCalledWith('Not enough mana.')
  })
})

describe('keyword-activation-controller', () => {
  it('emits activate-keyword-ability payload and resets cast context on success', () => {
    const socket = createFakeSocket()
    const showTableNotice = vi.fn()
    const resetCastContext = vi.fn()
    const seats = [
      makeSeat(1, {
        battlefieldCards: [{ id: 'veh-1', name: 'Smuggler\'s Copter', type_line: 'Artifact — Vehicle' } as BattlefieldCard],
      }),
    ]

    socket.emitHandlers.set('activate-keyword-ability', (payload: any, ack: any) => {
      expect(payload).toMatchObject({
        cardId: 'veh-1',
        abilityName: 'crew',
        askTargetGroups: true,
        crewCardIds: ['pilot-1'],
      })
      ack(null, { ok: true })
    })

    const controller = createKeywordActivationController({
      socket,
      promptDialog: makePromptDialog(),
      getSeats: () => seats,
      getTurnState: () => makeTurnState(),
      ownedSeat: () => seats[0],
      getSeatDisplayName: (s) => s.playerName ?? `Seat ${s.id}`,
      showTableNotice,
      resetCastContext,
    })

    controller.activateKeywordAbility('veh-1', 'crew', undefined, ['pilot-1'])
    expect(socket.emitted).toHaveLength(1)
    expect(showTableNotice).toHaveBeenCalledWith("Card's crew ability added to the stack.", 'success')
  })
})

describe('effect-decision-dialog', () => {
  function mountEffectDecisionDom() {
    document.body.innerHTML = `
      <dialog id="discover-dialog">
        <h2 id="discover-title"></h2>
        <button id="discover-close" type="button"></button>
        <form id="discover-form">
          <input id="discover-mana-value" type="number" value="3" />
          <button type="submit">Start</button>
        </form>
        <output id="discover-status"></output>
        <section id="discover-result" hidden>
          <img id="discover-card-image" />
          <span id="discover-card-name"></span>
          <span id="discover-card-type"></span>
          <div id="discover-choices">
            <button type="button" data-discover-choice="cast">Cast</button>
            <button type="button" data-discover-choice="hand">Hand</button>
          </div>
          <p id="discover-cast-note"></p>
        </section>
      </dialog>
      <dialog id="keyword-choice-dialog">
        <h2 id="keyword-choice-title"></h2>
        <output id="keyword-choice-prompt"></output>
        <div id="keyword-choice-options"></div>
        <output id="keyword-choice-status"></output>
      </dialog>
    `
  }

  it('opens keyword-choice-dialog for effect-decision and emits resolve-keyword-choice on click', () => {
    mountEffectDecisionDom()
    const onOpenKeywordChoice = vi.fn()
    const onStateChange = vi.fn()
    const seat = makeSeat(1, {
      pendingRulesChoice: {
        kind: 'effect-decision',
        chooserSeatId: 1,
        sourceCardName: 'Fact or Fiction',
        decision: {
          type: 'chooseOption',
          chooserSeatId: 1,
          prompt: 'Choose a pile.',
          options: [
            { value: 'pile-1', label: 'Pile 1' },
            { value: 'pile-2', label: 'Pile 2' },
          ],
        },
      } as any,
    })

    const dialog = createEffectDecisionDialog({
      ownedSeat: () => seat,
      castFromZone: vi.fn(),
      onStateChange,
      onOpenKeywordChoice,
      setDeckStatus: vi.fn(),
    })

    dialog.syncFromSeat(seat)
    dialog.renderDialogs()
    const modal = document.querySelector<HTMLDialogElement>('#keyword-choice-dialog')!
    expect(modal.open).toBe(true)
    expect(onOpenKeywordChoice).toHaveBeenCalledTimes(1)
    expect(document.querySelector('#keyword-choice-title')?.textContent).toBe('Fact or Fiction')

    const buttons = document.querySelectorAll<HTMLButtonElement>('#keyword-choice-options button')
    expect(buttons).toHaveLength(2)
    buttons[1].click()

    expect(mockEffectSocket.emitted).toEqual([
      { event: 'resolve-keyword-choice', payload: { value: 'pile-2' } },
    ])
    expect(modal.open).toBe(false)
  })
})

describe('spell-cast-costs & spell-cast-dialog', () => {
  it('analyzeSpellCostFlags detects optional costs, static free casts, granted convoke, and graveyard cost zones', () => {
    const seat = makeSeat(1, {
      canDarksteelMonolithFreeCast: true,
      canFistOfSunsAlternativeCost: true,
    } as any)
    const turnState = makeTurnState({
      nextSpellConvokePermissions: [{ controllerSeatId: 1, grantedAtTurnNumber: 2 }],
    } as any)

    const colorlessSpell = {
      id: 'c-1',
      name: 'All Is Dust',
      colors: [],
      rulesSpell: { kickerCost: { generic: 2 } },
    } as unknown as HandCard

    const flags = analyzeSpellCostFlags(colorlessSpell, 'hand', seat, turnState)
    expect(flags.hasDarksteelMonolithFreeCast).toBe(true)
    expect(flags.hasFistOfSunsAlternativeCost).toBe(true)
    expect(flags.hasGrantedConvoke).toBe(true)
    expect(flags.hasOptionalCosts).toBe(true)
    expect(flags.hasGraveyardCostChoice).toBe(false)

    const escapeFlags = analyzeSpellCostFlags(colorlessSpell, 'escape', seat, turnState)
    expect(escapeFlags.hasGraveyardCostChoice).toBe(true)
  })

  it('resolveSpellFaceSelection auto-selects aftermath half and prompts for split cards', async () => {
    const showTableNotice = vi.fn()
    const promptDialog = makePromptDialog({ chooseOne: vi.fn(async () => 1) })

    const aftermathCard = {
      id: 'am-1',
      name: 'Commit // Memory',
      rulesSpell: {
        splitFaces: [
          { name: 'Commit', instructions: [] },
          { name: 'Memory', aftermathCost: { generic: 4, blue: 2 }, instructions: [] },
        ],
      },
    } as unknown as HandCard

    const aftermathRes = await resolveSpellFaceSelection(aftermathCard, 'aftermath', promptDialog, showTableNotice)
    expect(aftermathRes?.splitFaceIndex).toBe(1)
    expect(promptDialog.chooseOne).not.toHaveBeenCalled()

    const splitCard = {
      id: 'sp-1',
      name: 'Fire // Ice',
      card_faces: [
        { name: 'Fire', mana_cost: '{1}{R}' },
        { name: 'Ice', mana_cost: '{1}{U}' },
      ],
      rulesSpell: {
        splitFaces: [
          { name: 'Fire', instructions: [] },
          { name: 'Ice', instructions: [] },
        ],
      },
    } as unknown as HandCard

    const splitRes = await resolveSpellFaceSelection(splitCard, 'hand', promptDialog, showTableNotice)
    expect(splitRes?.splitFaceIndex).toBe(1)
    expect(promptDialog.chooseOne).toHaveBeenCalledTimes(1)

    const cancelDialog = makePromptDialog({ chooseOne: vi.fn(async () => null) })
    const cancelled = await resolveSpellFaceSelection(splitCard, 'hand', cancelDialog, showTableNotice)
    expect(cancelled).toBeNull()
  })
})

describe('land-entry-dialog', () => {
  function mountLandEntryDom() {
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
  }

  it('opens modal with candidates, submits reveal choice, and supports decline', () => {
    mountLandEntryDom()
    const onPlayLand = vi.fn()
    const dialog = createLandEntryDialog({
      doc: document,
      promptDialog: makePromptDialog(),
      isConnected: () => true,
      showTableNotice: vi.fn(),
      onCastSpellFace: vi.fn(),
      onPlayLand,
    })

    dialog.openLandEntryChoiceDialog({
      cardId: 'choked-estuary',
      kind: 'reveal',
      sourceZone: 'hand',
      title: 'Reveal a land',
      label: 'Choose an Island or Swamp to reveal:',
      submitLabel: 'Reveal',
      declineLabel: 'Enter tapped',
      candidates: [
        { id: 'isl-1', name: 'Island', type_line: 'Basic Land — Island' },
        { id: 'swp-1', name: 'Swamp', type_line: 'Basic Land — Swamp' },
      ],
    })

    const select = document.querySelector<HTMLSelectElement>('#land-entry-choice-select')!
    expect(select.options).toHaveLength(2)
    select.value = 'swp-1'
    document.querySelector<HTMLFormElement>('#land-entry-choice-form')!.dispatchEvent(new Event('submit', { cancelable: true }))
    expect(onPlayLand).toHaveBeenCalledWith('choked-estuary', { revealCardId: 'swp-1' }, 'hand')

    // Reopen and decline
    dialog.openLandEntryChoiceDialog({
      cardId: 'choked-estuary',
      kind: 'reveal',
      sourceZone: 'hand',
      title: 'Reveal a land',
      label: 'Choose an Island or Swamp to reveal:',
      submitLabel: 'Reveal',
      declineLabel: 'Enter tapped',
      candidates: [{ id: 'isl-1', name: 'Island', type_line: 'Basic Land — Island' }],
    })
    document.querySelector<HTMLButtonElement>('#land-entry-choice-decline')!.click()
    expect(onPlayLand).toHaveBeenLastCalledWith('choked-estuary', { revealCardId: null }, 'hand')
  })
})

describe('combat-dialogs', () => {
  function mountCombatDom() {
    document.body.innerHTML = `
      <button id="order-combat-blockers" type="button"></button>
      <dialog id="combat-order-dialog">
        <select id="combat-order-attacker"></select>
        <ol id="combat-order-list"></ol>
        <output id="combat-order-status"></output>
        <button id="combat-order-close" type="button"></button>
        <button id="combat-order-cancel" type="button"></button>
        <button id="combat-order-save" type="button"></button>
      </dialog>
      <dialog id="combat-choice-dialog">
        <h2 id="combat-choice-title"></h2>
        <form id="combat-choice-form">
          <label id="combat-choice-label" for="combat-choice-select"></label>
          <select id="combat-choice-select"></select>
          <label id="combat-band-label" for="combat-band-select" hidden></label>
          <select id="combat-band-select" hidden></select>
          <label id="combat-enlist-label" for="combat-enlist-select" hidden></label>
          <select id="combat-enlist-select" hidden></select>
          <label id="combat-sacrifice-label" for="combat-sacrifice-select" hidden></label>
          <select id="combat-sacrifice-select" hidden></select>
          <label id="combat-exert-option" hidden><input id="combat-exert" type="checkbox" /></label>
          <output id="combat-choice-status"></output>
          <button id="combat-choice-close" type="button"></button>
          <button id="combat-choice-cancel" type="button"></button>
        </form>
      </dialog>
    `
  }

  it('reorders multi-blockers and submits declare-attacker choices', () => {
    mountCombatDom()
    const socket = createFakeSocket()
    const showTableNotice = vi.fn()
    const seats = [
      makeSeat(1, {
        battlefieldCards: [{ id: 'atk-1', name: 'Craw Wurm', type_line: 'Creature — Wurm' } as BattlefieldCard],
      }),
      makeSeat(2, {
        isMine: false,
        battlefieldCards: [
          { id: 'blk-1', name: 'Bear A', type_line: 'Creature — Bear' } as BattlefieldCard,
          { id: 'blk-2', name: 'Bear B', type_line: 'Creature — Bear' } as BattlefieldCard,
        ],
      }),
    ]
    const turnState = makeTurnState({
      step: 'declareBlockers',
      attackers: [{ cardId: 'atk-1', controllerSeatId: 1, defenderSeatId: 2, blockerOrder: ['blk-1', 'blk-2'] }],
      blockers: [
        { cardId: 'blk-1', controllerSeatId: 2, attackerId: 'atk-1' },
        { cardId: 'blk-2', controllerSeatId: 2, attackerId: 'atk-1' },
      ],
    } as any)

    const controller = createCombatDialogsController({
      doc: document,
      socket,
      getSeats: () => seats,
      getTurnState: () => turnState,
      ownedSeat: () => seats[0],
      getSeatDisplayName: (s) => s.playerName ?? `Seat ${s.id}`,
      showTableNotice,
    })

    controller.openCombatOrderDialog()
    const itemsBefore = [...document.querySelectorAll('#combat-order-list li span')].map((el) => el.textContent)
    expect(itemsBefore).toEqual(['Bear A', 'Bear B'])

    // Move Bear A down to index 1
    const moveDownBtn = document.querySelector<HTMLButtonElement>('#combat-order-list li:first-child button[data-order-move="1"]')!
    moveDownBtn.click()
    const itemsAfter = [...document.querySelectorAll('#combat-order-list li span')].map((el) => el.textContent)
    expect(itemsAfter).toEqual(['Bear B', 'Bear A'])

    // Declare attacker submission
    controller.openCombatChoice('attacker', 'atk-1')
    const form = document.querySelector<HTMLFormElement>('#combat-choice-form')!
    form.dispatchEvent(new Event('submit', { cancelable: true }))
    expect(socket.emitted.some((e) => e.event === 'declare-attacker' && (e.payload as any).cardId === 'atk-1' && (e.payload as any).defenderSeatId === 2)).toBe(true)
    expect(showTableNotice).toHaveBeenCalledWith('Attacker declared.', 'success')
  })
})

describe('table-socket-sync', () => {
  it('updates connection status, deduplicates emitCardAction, validates adjustSeatLife, and cleans up on destroy', () => {
    const socket = createFakeSocket()
    const store = createTableStore()
    store.setSeats([makeSeat(1), makeSeat(2, { isMine: false })])
    const connectionDot = document.createElement('span')
    const connectionLabel = document.createElement('span')
    const frontendVersionLabel = document.createElement('span')
    const backendVersionLabel = document.createElement('span')
    const tableNotice = document.createElement('output')
    const deckActionStatus = document.createElement('output')
    const showTableNotice = vi.fn()
    const zoneAnimator = { captureBeforeRender: vi.fn(), animateAfterRender: vi.fn(), reset: vi.fn() }
    const judgeDrawer = {
      setStatus: vi.fn(),
      setPublicHistory: vi.fn(),
      addPublicEntry: vi.fn(),
      clearPublicHistory: vi.fn(),
      resetAll: vi.fn(),
    }

    const sync = createTableSocketSync({
      socket,
      store,
      connectionDot,
      connectionLabel,
      frontendVersionLabel,
      backendVersionLabel,
      tableNotice,
      deckActionStatus,
      showTableNotice,
      onRenderTable: vi.fn(),
      onRenderTurnIndicator: vi.fn(),
      onRenderBattlefield: vi.fn(),
      onRenderHand: vi.fn(),
      onRenderSideboard: vi.fn(),
      onUpdateLibraryControls: vi.fn(),
      onRenderGameLog: vi.fn(),
      onAppendGameLogEntry: vi.fn(),
      onClearGameLog: vi.fn(),
      onRenderZoneViewers: vi.fn(),
      onRemoveLibrarySearchCard: vi.fn(),
      zoneAnimator,
      judgeDrawer,
    })

    // Deduplicated card action emits once per unique id and reports success notice once.
    const calledIds: string[] = []
    sync.emitCardAction(['c1', 'c1', 'c2'], 'err', (id, ack) => {
      calledIds.push(id)
      ack(null, { ok: true })
    }, 'All updated.')
    expect(calledIds).toEqual(['c1', 'c2'])
    expect(showTableNotice).toHaveBeenCalledWith('All updated.', 'success')

    // adjustSeatLife ignores non-owned seat and invalid deltas, emits for valid owned seat.
    sync.adjustSeatLife(2, 1)
    sync.adjustSeatLife(1, 5)
    expect(socket.emitted.filter((e) => e.event === 'adjust-life')).toHaveLength(0)
    sync.adjustSeatLife(1, -1)
    expect(socket.emitted.filter((e) => e.event === 'adjust-life')).toEqual([{ event: 'adjust-life', payload: -1 }])

    // board-reset resets animator, judgeDrawer, and notifies user.
    socket.trigger('board-reset')
    expect(zoneAnimator.reset).toHaveBeenCalledTimes(1)
    expect(judgeDrawer.resetAll).toHaveBeenCalledTimes(1)
    expect(showTableNotice).toHaveBeenCalledWith('The whole table was reset.', 'success')

    // destroy removes listeners
    expect(socket.listenerCount('board-reset')).toBe(1)
    sync.destroy()
    expect(socket.listenerCount('board-reset')).toBe(0)
  })
})

describe('battlefield-renderer', () => {
  it('formats modified stats and starting loyalty accurately', () => {
    expect(formatModifiedStat('2', 3)).toBe('5')
    expect(formatModifiedStat('2', 0)).toBe('2')
    expect(formatModifiedStat('*', 2)).toBe('*+2')
    expect(formatModifiedStat('*', -1)).toBe('*-1')

    expect(getStartingLoyaltyCounter({ type_line: 'Legendary Planeswalker — Jace', loyalty: '4' })).toBe(4)
    expect(getStartingLoyaltyCounter({ type_line: 'Creature — Bear', loyalty: '4' })).toBeUndefined()
    expect(getStartingLoyaltyCounter({ type_line: 'Planeswalker', loyalty: 'X' })).toBeUndefined()
  })

  it('renders battlefield cards, hides face-down identity, and highlights linked cards on hover', () => {
    document.body.innerHTML = `<section class="player-panel" data-player-id="1"><div data-battlefield></div></section>`
    const socket = createFakeSocket()
    const store = createTableStore()
    const seat = makeSeat(1, {
      battlefieldCards: [
        { id: 'bear-1', name: 'Grizzly Bears', type_line: 'Creature — Bear', imageUrl: '/bear.jpg', x: 20, y: 40 } as BattlefieldCard,
        { id: 'aura-1', name: 'Rancor', type_line: 'Enchantment — Aura', imageUrl: '/rancor.jpg', attachedToCardId: 'bear-1', x: 25, y: 40 } as BattlefieldCard,
        { id: 'morph-1', name: 'Willbender', type_line: 'Creature — Human Wizard', imageUrl: '/will.jpg', isFlipped: true, x: 50, y: 40 } as BattlefieldCard,
      ],
    })
    store.setSeats([seat])
    store.setTurnState(makeTurnState())

    const attachedPreviews: Array<{ url: string; name: string }> = []
    const cardPreview = {
      getHoveredCard: () => null,
      clearWithin: vi.fn(),
      attach: vi.fn((_el: HTMLElement, url: string, name: string) => {
        attachedPreviews.push({ url, name })
      }),
      setHoveredCard: vi.fn(),
      refresh: vi.fn(),
    } as any

    const renderer = createBattlefieldRenderer({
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

    renderer.renderBattlefield(seat)

    const buttons = document.querySelectorAll<HTMLButtonElement>('.face-up-card')
    expect(buttons).toHaveLength(3)
    expect(attachedPreviews[2]).toEqual({ url: '/card-back.webp', name: 'Generic card back' })

    // Hovering Rancor highlights attached Grizzly Bears with is-linked-hover
    const auraBtn = document.querySelector<HTMLButtonElement>('[data-battlefield-card-id="aura-1"]')!
    const bearBtn = document.querySelector<HTMLButtonElement>('[data-battlefield-card-id="bear-1"]')!
    auraBtn.dispatchEvent(new Event('pointerenter'))
    expect(bearBtn.classList.contains('is-linked-hover')).toBe(true)
    auraBtn.dispatchEvent(new Event('pointerleave'))
    expect(bearBtn.classList.contains('is-linked-hover')).toBe(false)
  })
})

describe('hand-and-zones-renderer', () => {
  it('renders hand cards with play/cast affordances and applies two-player focus view roles', () => {
    document.body.innerHTML = `
      <div id="opponent-hand-fan"></div>
      <div id="player-switcher"></div>
      <button id="toggle-hand-tray" type="button"></button>
      <div id="player-hand-tray"></div>
      <span id="player-hand-count"></span>
      <div id="player-hand-cards"></div>
      <button id="reset-board" type="button"></button>
      <aside id="tools-drawer"></aside>
      <section class="player-panel" data-player-id="1"></section>
      <section class="player-panel" data-player-id="2"></section>
      <section class="player-panel" data-player-id="3"></section>
    `
    const socket = createFakeSocket()
    const store = createTableStore()
    const seat1 = makeSeat(1, {
      isMine: true,
      handCards: [
        { id: 'land-1', name: 'Forest', type_line: 'Basic Land — Forest', imageUrl: '/forest.jpg', landRulesSupported: true } as unknown as HandCard,
        { id: 'spell-1', name: 'Lightning Bolt', type_line: 'Instant', imageUrl: '/bolt.jpg', rulesSpell: { speed: 'instant', instructions: [] } } as unknown as HandCard,
      ],
    })
    const seat2 = makeSeat(2, { isMine: false, handCount: 3 })
    const seat3 = makeSeat(3, { isMine: false, handCount: 2 })
    store.setSeats([seat1, seat2, seat3])
    store.setTurnState(makeTurnState())

    const playLand = vi.fn()
    const openRulesCastDialog = vi.fn()
    const cardPreview = {
      clearWithin: vi.fn(),
      attach: vi.fn(),
      getHoveredCard: () => null,
      setHoveredCard: vi.fn(),
      refresh: vi.fn(),
    } as any

    const handTrayRenderer = createHandTrayRenderer({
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
    const focusController = createTwoPlayerFocusController({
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
      onRenderHand: (seat) => handTrayRenderer.renderHand(seat),
    })

    handTrayRenderer.renderHand(seat1)
    expect(document.querySelector('#player-hand-count')?.textContent).toBe('2 cards')
    const imgs = document.querySelectorAll<HTMLImageElement>('#player-hand-cards img')
    expect(imgs).toHaveLength(2)
    expect(imgs[0].classList.contains('is-rules-castable')).toBe(true)
    expect(imgs[1].classList.contains('is-rules-castable')).toBe(true)

    imgs[0].click()
    expect(playLand).toHaveBeenCalledWith('land-1')
    imgs[1].click()
    expect(openRulesCastDialog).toHaveBeenCalledWith(seat1.handCards[1])

    focusController.applyTwoPlayerFocusView()
    expect(document.querySelector<HTMLElement>('.player-panel[data-player-id="1"]')?.dataset.viewRole).toBe('self')
    expect(document.querySelector<HTMLElement>('.player-panel[data-player-id="2"]')?.dataset.viewRole).toBe('opponent')
    expect(document.querySelector<HTMLElement>('.player-panel[data-player-id="3"]')?.dataset.viewRole).toBe('hidden')
  })
})
