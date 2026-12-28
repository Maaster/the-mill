// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderAppShell } from '../src/app-shell.ts'
import type { BattlefieldCard, SeatSnapshot, TurnState } from '../src/models.ts'
import { createActivationDialog, createPromptDialog } from '../src/ui/prompt-dialog.ts'
import { chooseTargetGroupAsync, type TargetGroupChoice } from '../src/features/target-group-prompt.ts'
import { createKeywordActivationController } from '../src/features/keyword-activation-controller.ts'
import { createBattlefieldRenderer } from '../src/ui/battlefield-renderer.ts'
import { createTableStore } from '../src/state/table-store.ts'
import { createPriorityAndTurnControls } from '../src/features/priority-and-turn-controls.ts'
import { installBrowserInteractionGuards } from '../src/ui/browser-ux-guards.ts'

function installDialogPolyfill() {
  if (typeof HTMLDialogElement !== 'undefined') {
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
      this.setAttribute('open', '')
    }
    HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
      this.removeAttribute('open')
    }
  }
}

function makeBattlefieldCard(overrides: Partial<BattlefieldCard> = {}): BattlefieldCard {
  return {
    id: 'bf-card-1',
    name: 'Grizzly Bears',
    imageUrl: '/bears.webp',
    mana_cost: '{1}{G}',
    type_line: 'Creature — Bear',
    oracle_text: '',
    x: 50,
    y: 50,
    rotation: 0,
    isFlipped: false,
    isTransformed: false,
    power: '2',
    toughness: '2',
    ...overrides,
  } as unknown as BattlefieldCard
}

function makeSeat(id: number, isMine: boolean, overrides: Partial<SeatSnapshot> = {}): SeatSnapshot {
  return {
    id,
    playerName: `Player ${id}`,
    occupied: true,
    isMine,
    isEliminated: false,
    lifeTotal: 40,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    commanderDamage: {},
    handCount: 0,
    deckCount: 40,
    sideboardCards: [],
    handCards: [],
    graveyardCards: [],
    exileCards: [],
    phasedOutCards: [],
    battlefieldCards: [],
    commanderCard: null,
    partnerCommanderCard: null,
    companionCard: null,
    fetchableBasicLands: [],
    ...overrides,
  } as unknown as SeatSnapshot
}

function makeTurnState(overrides: Partial<TurnState> = {}): TurnState {
  return {
    gameStarted: true,
    turnNumber: 3,
    activeSeatId: 1,
    rulesEnabled: true,
    step: 'precombatMain',
    prioritySeatId: 1,
    stack: [],
    attackers: [],
    blockers: [],
    ...overrides,
  } as unknown as TurnState
}

describe('openProblems batch 3 — unified gallery dialogs, Hide button, Crew UI, token stacking, Space shortcut & browser UX', () => {
  beforeEach(() => {
    installDialogPolyfill()
    document.body.innerHTML = renderAppShell()
  })

  afterEach(() => {
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  })

  it('renders Explosive Derailment Spree targetGroupChoice using visual card gallery tiles and supports Hide / Show Prompt', async () => {
    const bear = makeBattlefieldCard({ id: 'bear-1', name: 'Grizzly Bears', type_line: 'Creature — Bear' })
    const thopter = makeBattlefieldCard({ id: 'thop-1', name: 'Thopter', type_line: 'Token Artifact Creature — Thopter' })
    const seats = [
      makeSeat(1, true, { battlefieldCards: [bear] }),
      makeSeat(2, false, { battlefieldCards: [thopter] }),
    ]
    const turnState = makeTurnState()
    const promptDialog = createPromptDialog(document, {
      getSeats: () => seats,
      getTurnState: () => turnState,
      getSeatDisplayName: (seat) => seat.playerName ?? `Seat ${seat.id}`,
    })

    const choice: TargetGroupChoice = {
      index: 0,
      total: 1,
      min: 1,
      max: 1,
      modeIndex: 0,
      modeLabel: '4 damage to target creature.',
      candidates: [
        { value: { cardId: bear.id }, name: bear.name, seatId: 1 },
        { value: { cardId: thopter.id }, name: thopter.name, seatId: 2 },
      ],
    }

    const pending = chooseTargetGroupAsync(
      choice,
      'Explosive Derailment',
      (seatId) => `Player ${seatId}`,
      promptDialog,
    )

    const dlg = document.querySelector<HTMLDialogElement>('[data-testid="prompt-dialog"]')!
    expect(dlg.hasAttribute('open')).toBe(true)
    expect(dlg.classList.contains('is-blocker-gallery')).toBe(true)
    const galleryTiles = dlg.querySelectorAll<HTMLButtonElement>('.combat-attacker-gallery .target-gallery-card')
    expect(galleryTiles).toHaveLength(2)
    expect(galleryTiles[1].dataset.targetCardId).toBe(thopter.id)

    // Test Hide -> inspect battlefield -> Show Prompt restore flow!
    const hideBtn = dlg.querySelector<HTMLButtonElement>('[data-testid="dialog-hide-button"]')!
    expect(hideBtn).not.toBeNull()
    hideBtn.click()
    expect(dlg.hasAttribute('open')).toBe(false)
    expect(promptDialog.isOpen).toBe(true)

    const restoreBar = document.querySelector<HTMLElement>('[data-testid="restore-hidden-dialog"]')!
    expect(restoreBar.hidden).toBe(false)
    expect(restoreBar.textContent).toContain('Explosive Derailment')

    const restoreBtn = document.querySelector<HTMLButtonElement>('[data-testid="restore-hidden-dialog-button"]')!
    restoreBtn.click()
    expect(restoreBar.hidden).toBe(true)
    expect(dlg.hasAttribute('open')).toBe(true)

    galleryTiles[1].click()
    await expect(pending).resolves.toEqual({ cardId: thopter.id })
    promptDialog.destroy()
  })

  it('Equip target dialog only offers legal controlled creatures (excluding opponent, cantBeEquipped, and shroud) in the card gallery', () => {
    const equip = makeBattlefieldCard({
      id: 'equip-1',
      name: 'Improvised Arsenal',
      type_line: 'Artifact — Equipment',
      rulesKeywordAbilities: { equip: { keyword: 'Equip', sourceZone: 'battlefield', manaCost: { red: 1 } } } as any,
    })
    const myCreature = makeBattlefieldCard({ id: 'my-c1', name: 'Goldfury Strider', power: '3', toughness: '5' })
    const myShroud = makeBattlefieldCard({ id: 'my-shroud', name: 'Lightning Greaves Host', keywords: ['Shroud'] })
    const myUnequipable = makeBattlefieldCard({ id: 'my-unequip', name: 'Boneyard Scourge', cantBeEquipped: true })
    const oppCreature = makeBattlefieldCard({ id: 'opp-c1', name: 'Enemy Bear' })

    const seats = [
      makeSeat(1, true, { battlefieldCards: [equip, myCreature, myShroud, myUnequipable] }),
      makeSeat(2, false, { battlefieldCards: [oppCreature] }),
    ]
    const turnState = makeTurnState()
    const promptDialog = createPromptDialog(document, {
      getSeats: () => seats,
      getTurnState: () => turnState,
      getSeatDisplayName: (seat) => seat.playerName ?? `Seat ${seat.id}`,
    })

    const kwController = createKeywordActivationController({
      socket: { timeout: () => ({ emit: vi.fn() }) } as any,
      promptDialog,
      getSeats: () => seats,
      getTurnState: () => turnState,
      ownedSeat: () => seats[0],
      getSeatDisplayName: (seat) => seat.playerName ?? `Seat ${seat.id}`,
      showTableNotice: vi.fn(),
      resetCastContext: vi.fn(),
    })

    kwController.openKeywordAbilityTargetDialog(equip.id, 'equip', equip.name)
    const dlg = document.querySelector<HTMLDialogElement>('[data-testid="prompt-dialog"]')!
    const galleryTiles = [...dlg.querySelectorAll<HTMLButtonElement>('.combat-attacker-gallery .target-gallery-card')]
    expect(galleryTiles.map((t) => t.dataset.targetCardId)).toEqual([myCreature.id])
    promptDialog.destroy()
  })

  it('Crew dialog validates total power >= N without ever showing "Choose exactly 1." (CR 702.122a)', async () => {
    const vehicle = makeBattlefieldCard({ id: 'veh-1', name: 'Hedge Shredder', type_line: 'Artifact — Vehicle' })
    const small1 = makeBattlefieldCard({ id: 'c-1', name: 'Thopter A', power: '1', toughness: '1' })
    const small2 = makeBattlefieldCard({ id: 'c-2', name: 'Bear B', power: '2', toughness: '2' })
    const extra3 = makeBattlefieldCard({ id: 'c-3', name: 'Rogue C', power: '2', toughness: '3' })
    const seats = [makeSeat(1, true, { battlefieldCards: [vehicle, small1, small2, extra3] })]
    const turnState = makeTurnState()
    const promptDialog = createPromptDialog(document, {
      getSeats: () => seats,
      getTurnState: () => turnState,
      getSeatDisplayName: (seat) => seat.playerName ?? `Seat ${seat.id}`,
    })

    const emitted: any[] = []
    const kwController = createKeywordActivationController({
      socket: {
        timeout: () => ({
          emit: (event: string, payload: any, ack: any) => {
            emitted.push({ event, payload })
            ack(null, { ok: true, cardName: vehicle.name, ability: 'Crew' })
          },
        }),
      } as any,
      promptDialog,
      getSeats: () => seats,
      getTurnState: () => turnState,
      ownedSeat: () => seats[0],
      getSeatDisplayName: (seat) => seat.playerName ?? `Seat ${seat.id}`,
      showTableNotice: vi.fn(),
      resetCastContext: vi.fn(),
    })

    // Crew 4 with only ONE 2/2 creature on board -> should say power required, NEVER "Choose exactly 1."
    seats[0].battlefieldCards = [vehicle, small2]
    kwController.openCrewAbilityDialog(vehicle.id, 4, vehicle.name)
    const dlg = document.querySelector<HTMLDialogElement>('[data-testid="prompt-dialog"]')!
    const status = dlg.querySelector<HTMLElement>('[data-testid="prompt-status"]')!
    const confirmBtn = dlg.querySelector<HTMLButtonElement>('[data-testid="prompt-confirm"]')!
    expect(status.textContent).not.toContain('Choose exactly 1')
    expect(status.textContent).toContain('total power 4 or greater')
    expect(confirmBtn.disabled).toBe(true)
    promptDialog.close()

    // Now with 1/1 + 2/2 + 2/3 for Crew 3: selecting 1/1 + 2/2 + 2/3 (power 5 >= 3, over-crewing) succeeds!
    seats[0].battlefieldCards = [vehicle, small1, small2, extra3]
    kwController.openCrewAbilityDialog(vehicle.id, 3, vehicle.name)
    const status2 = dlg.querySelector<HTMLElement>('[data-testid="prompt-status"]')!
    const confirmBtn2 = dlg.querySelector<HTMLButtonElement>('[data-testid="prompt-confirm"]')!
    const tiles = [...dlg.querySelectorAll<HTMLButtonElement>('.combat-attacker-gallery .target-gallery-card')]
    expect(tiles).toHaveLength(3)
    tiles[0].click() // 1 power < 3
    expect(confirmBtn2.disabled).toBe(true)
    expect(status2.textContent).toContain('total power 1; at least 3 is required')
    tiles[1].click() // 1 + 2 = 3 power >= 3
    expect(confirmBtn2.disabled).toBe(false)
    tiles[2].click() // 1 + 2 + 2 = 5 power >= 3 (over-crewing legal under CR 702.122a)
    expect(confirmBtn2.disabled).toBe(false)
    dlg.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await Promise.resolve()
    expect(emitted).toHaveLength(1)
    expect(emitted[0].payload.crewCardIds).toEqual([small1.id, small2.id, extra3.id])
    promptDialog.destroy()
  })

  it('groups tapped identical tokens together into their own tapped stack separate from untapped tokens', () => {
    const store = createTableStore('default')
    const untapped1 = makeBattlefieldCard({ id: 'tr-1', name: 'Treasure', type_line: 'Token Artifact — Treasure', isToken: true, rotation: 0 })
    const untapped2 = makeBattlefieldCard({ id: 'tr-2', name: 'Treasure', type_line: 'Token Artifact — Treasure', isToken: true, rotation: 0 })
    const tapped1 = makeBattlefieldCard({ id: 'tr-3', name: 'Treasure', type_line: 'Token Artifact — Treasure', isToken: true, rotation: 90 })
    const tapped2 = makeBattlefieldCard({ id: 'tr-4', name: 'Treasure', type_line: 'Token Artifact — Treasure', isToken: true, rotation: 90 })
    const tapped3 = makeBattlefieldCard({ id: 'tr-5', name: 'Treasure', type_line: 'Token Artifact — Treasure', isToken: true, rotation: 90 })

    const seats = [
      makeSeat(1, true, { battlefieldCards: [untapped1, untapped2, tapped1, tapped2, tapped3] }),
      makeSeat(2, false),
      makeSeat(3, false),
      makeSeat(4, false),
    ]
    store.setSeats(seats)
    store.setTurnState(makeTurnState())

    const renderer = createBattlefieldRenderer({
      socket: { connected: true } as any,
      store,
      cardPreview: { attach: vi.fn(), clearWithin: vi.fn(), refresh: vi.fn(), setHoveredCard: vi.fn(), getHoveredCard: () => null } as any,
      openCardContextMenu: vi.fn(),
      openDungeonRoomDialog: vi.fn(),
      adjustCardCounters: vi.fn(),
      adjustCardNumberCounter: vi.fn(),
      adjustCardPowerToughness: vi.fn(),
      setCardDragImage: vi.fn(),
    })

    renderer.renderBattlefield(seats[0])
    const bf = document.querySelector('.player-panel[data-player-id="1"] .battlefield-zone')!
    const renderedCards = [...bf.querySelectorAll<HTMLButtonElement>('.face-up-card')]
    expect(renderedCards).toHaveLength(2)
    const badges = renderedCards.map((btn) => ({
      tapped: btn.classList.contains('is-tapped') || btn.dataset.rotation === '90',
      badge: btn.querySelector('.card-token-badge')?.textContent,
    }))
    expect(badges.map((b) => b.badge)).toEqual(['Token ×2', 'Token ×3'])
  })

  it('passes priority once on Space when holding priority and ignores Space in inputs, dialogs, or opponent priority', async () => {
    const store = createTableStore('default')
    const seats = [makeSeat(1, true), makeSeat(2, false), makeSeat(3, false), makeSeat(4, false)]
    store.setSeats(seats)
    store.setTurnState(makeTurnState({ prioritySeatId: 1, step: 'precombatMain' }))

    const emittedEvents: string[] = []
    const fakeSocket = {
      connected: true,
      timeout: () => ({
        emit: (ev: string, cb?: any) => {
          emittedEvents.push(ev)
          if (typeof cb === 'function') cb(null, { ok: true })
        },
      }),
    } as any
    const promptDialog = createPromptDialog(document)
    const controls = createPriorityAndTurnControls({
      socket: fakeSocket,
      store,
      promptDialog,
      stackPanelController: { render: vi.fn() },
      judgeDrawer: { isOpen: () => false, setOpen: vi.fn() },
      applyTwoPlayerFocusView: vi.fn(),
      showTableNotice: vi.fn(),
    })

    controls.renderTurnIndicator()

    // Pressing Space inside an input does NOT pass priority.
    const input = document.createElement('input')
    document.body.append(input)
    input.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }))
    expect(emittedEvents).toEqual([])

    // Pressing Space while a modal dialog is open does NOT pass priority.
    const confirmPromise = promptDialog.confirm('Test', 'Hold on?')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }))
    expect(emittedEvents).toEqual([])
    promptDialog.close()
    await confirmPromise

    // Pressing Space when opponent holds priority does NOT pass priority.
    store.setTurnState(makeTurnState({ prioritySeatId: 2, step: 'precombatMain' }))
    controls.renderTurnIndicator()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }))
    expect(emittedEvents).toEqual([])

    // Pressing Space when local player holds priority emits a single 'pass-priority'!
    store.setTurnState(makeTurnState({ prioritySeatId: 1, step: 'precombatMain' }))
    controls.renderTurnIndicator()
    const spaceEv = new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true })
    window.dispatchEvent(spaceEv)
    await Promise.resolve()
    expect(spaceEv.defaultPrevented).toBe(true)
    expect(emittedEvents).toEqual(['pass-priority'])

    controls.destroy()
    promptDialog.destroy()
  })

  it('never passes priority on Space while the Judge chat drawer is open, focused, or while a prompt dialog is temporarily hidden', async () => {
    const store = createTableStore('default')
    const seats = [makeSeat(1, true), makeSeat(2, false), makeSeat(3, false), makeSeat(4, false)]
    store.setSeats(seats)
    store.setTurnState(makeTurnState({ prioritySeatId: 1, step: 'precombatMain' }))

    const emittedEvents: string[] = []
    const fakeSocket = {
      connected: true,
      timeout: () => ({
        emit: (ev: string, cb?: any) => {
          emittedEvents.push(ev)
          if (typeof cb === 'function') cb(null, { ok: true })
        },
      }),
    } as any

    let judgeOpen = false
    const judgeDrawerEl = document.querySelector<HTMLElement>('#judge-drawer')!
    const judgeMessagesEl = document.querySelector<HTMLElement>('#judge-messages')!
    const promptDialog = createPromptDialog(document)
    const activationDialog = createActivationDialog(document)
    const controls = createPriorityAndTurnControls({
      socket: fakeSocket,
      store,
      promptDialog,
      stackPanelController: { render: vi.fn() },
      judgeDrawer: {
        isOpen: () => judgeOpen,
        setOpen: (next: boolean) => {
          judgeOpen = next
          judgeDrawerEl.hidden = !next
        },
      },
      applyTwoPlayerFocusView: vi.fn(),
      showTableNotice: vi.fn(),
    })

    controls.renderTurnIndicator()

    // 1. Judge chat open (even if #judge-input is disabled/blurred while streaming and keydown fires on window/body):
    judgeOpen = true
    judgeDrawerEl.hidden = false
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }))
    judgeMessagesEl.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }))
    expect(emittedEvents).toEqual([])

    // Closing Judge chat restores Space priority pass when no prompt is hidden:
    judgeOpen = false
    judgeDrawerEl.hidden = true

    // 2. Prompt dialog opened and temporarily hidden via Hide button -> Space MUST NOT pass priority!
    const firstChoice = promptDialog.chooseOne('Equip Improvised Arsenal', 'Choose target:', ['Goldfury Strider'])
    const hideBtn = document.querySelector<HTMLButtonElement>('[data-testid="prompt-dialog"] [data-testid="dialog-hide-button"]')!
    hideBtn.click()
    expect(document.querySelector('dialog[open]')).toBeNull()
    expect(promptDialog.isOpen).toBe(true)

    const hiddenSpaceEv = new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true })
    window.dispatchEvent(hiddenSpaceEv)
    expect(hiddenSpaceEv.defaultPrevented).toBe(false)
    expect(emittedEvents).toEqual([])

    // 3. Opening a second decision dialog supersedes and cancels the hidden first dialog cleanly (no orphaned state):
    activationDialog.open("Sensei's Divining Top's ability")
    await expect(firstChoice).resolves.toBeNull()
    expect(promptDialog.isOpen).toBe(false)
    const restoreBar = document.querySelector<HTMLElement>('[data-testid="restore-hidden-dialog"]')!
    expect(restoreBar.hidden).toBe(true)
    activationDialog.close()

    // 4. With all dialogs and Judge chat closed, Space passes priority once again:
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }))
    await Promise.resolve()
    expect(emittedEvents).toEqual(['pass-priority'])

    controls.destroy()
    activationDialog.destroy()
    promptDialog.destroy()
  })

  it('uses server-projected derivedCrewPower and cantCrew / abilitiesRemoved in Crew dialog', async () => {
    const vehicle = makeBattlefieldCard({ id: 'veh-derived', name: 'Hedge Shredder', type_line: 'Artifact — Vehicle' })
    // 1/3 creature boosted externally to crew as 3 (without printed crew text on itself):
    const boostedPilot = makeBattlefieldCard({
      id: 'c-boosted',
      name: 'Grizzly Bears',
      power: '1',
      toughness: '3',
      derivedPower: 1,
      derivedToughness: 3,
      derivedCrewPower: 3,
    })
    // Printed "can't crew Vehicles" creature whose abilities were removed by Dress Down:
    const dressDownCrewer = makeBattlefieldCard({
      id: 'c-dressdown',
      name: 'Lazy Golem',
      oracle_text: "This creature can't crew Vehicles.",
      power: '3',
      toughness: '3',
      derivedPower: 3,
      abilitiesRemoved: true,
    })
    // Creature externally forbidden from crewing:
    const forbiddenCrewer = makeBattlefieldCard({
      id: 'c-forbidden',
      name: 'Grounded Bear',
      power: '4',
      toughness: '4',
      derivedPower: 4,
      cantCrew: true,
    })

    const seats = [makeSeat(1, true, { battlefieldCards: [vehicle, boostedPilot, dressDownCrewer, forbiddenCrewer] })]
    const turnState = makeTurnState()
    const promptDialog = createPromptDialog(document, {
      getSeats: () => seats,
      getTurnState: () => turnState,
      getSeatDisplayName: (seat) => seat.playerName ?? `Seat ${seat.id}`,
    })

    const kwController = createKeywordActivationController({
      socket: { timeout: () => ({ emit: vi.fn() }) } as any,
      promptDialog,
      getSeats: () => seats,
      getTurnState: () => turnState,
      ownedSeat: () => seats[0],
      getSeatDisplayName: (seat) => seat.playerName ?? `Seat ${seat.id}`,
      showTableNotice: vi.fn(),
      resetCastContext: vi.fn(),
    })

    kwController.openCrewAbilityDialog(vehicle.id, 3, vehicle.name)
    const dlg = document.querySelector<HTMLDialogElement>('[data-testid="prompt-dialog"]')!
    const tiles = [...dlg.querySelectorAll<HTMLButtonElement>('.combat-attacker-gallery .target-gallery-card')]
    // boostedPilot and dressDownCrewer are offered; forbiddenCrewer is excluded!
    expect(tiles.map((t) => t.dataset.targetCardId)).toEqual([boostedPilot.id, dressDownCrewer.id])

    const confirmBtn = dlg.querySelector<HTMLButtonElement>('[data-testid="prompt-confirm"]')!
    tiles[0].click() // derivedCrewPower = 3 satisfies Crew 3!
    expect(confirmBtn.disabled).toBe(false)

    promptDialog.destroy()
  })

  it('suppresses native browser contextmenu on tabletop chrome while allowing inputs, Game Log, and Ask Judge drawer', () => {
    const cleanup = installBrowserInteractionGuards(document)
    try {
      const playmat = document.querySelector('[data-testid="playmat"]')!
      const playmatEv = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
      playmat.dispatchEvent(playmatEv)
      expect(playmatEv.defaultPrevented).toBe(true)

      const judgeInput = document.querySelector('#judge-input')!
      const inputEv = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
      judgeInput.dispatchEvent(inputEv)
      expect(inputEv.defaultPrevented).toBe(false)

      const judgeMessages = document.querySelector('#judge-messages')!
      const judgeEv = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
      judgeMessages.dispatchEvent(judgeEv)
      expect(judgeEv.defaultPrevented).toBe(false)

      const gameLog = document.querySelector('#game-log-entries')!
      const logEv = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
      gameLog.dispatchEvent(logEv)
      expect(logEv.defaultPrevented).toBe(false)
    } finally {
      cleanup()
    }
  })
})
