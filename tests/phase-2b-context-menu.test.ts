// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderAppShell } from '../src/app-shell.ts'
import type { BattlefieldCard, HandCard, SeatSnapshot, TurnState } from '../src/models.ts'
import { createCardContextMenuController, type CardContextMenuDeps } from '../src/features/card-context-menu.ts'

function makeBattlefieldCard(overrides: Partial<BattlefieldCard> = {}): BattlefieldCard {
  return {
    id: 'bf-card-1',
    name: 'Llanowar Elves',
    imageUrl: '/elves.webp',
    mana_cost: '{G}',
    type_line: 'Creature — Elf Druid',
    oracle_text: '{T}: Add {G}.',
    x: 100,
    y: 100,
    zIndex: 1,
    rotation: 0,
    isFlipped: false,
    isTransformed: false,
    power: '1',
    toughness: '1',
    ...overrides,
  } as unknown as BattlefieldCard
}

function makeHandCard(overrides: Partial<HandCard> = {}): HandCard {
  return {
    id: 'hand-card-1',
    name: 'Shark Typhoon',
    imageUrl: '/typhoon.webp',
    mana_cost: '{5}{U}',
    type_line: 'Enchantment',
    oracle_text: 'Cycling {X}{1}{U}',
    ...overrides,
  } as unknown as HandCard
}

function makeSeat(id: number, isMine: boolean, overrides: Partial<SeatSnapshot> = {}): SeatSnapshot {
  return {
    id,
    seat: `Seat ${id}`,
    color: 'blue',
    playerName: `Player ${id}`,
    occupied: true,
    isMine,
    life: 40,
    poison: 0,
    energy: 0,
    experience: 0,
    rad: 0,
    ticket: 0,
    commanderCount: 0,
    partnerCount: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    commanderDamage: {},
    handCount: 0,
    deckCount: 40,
    sideboardCount: 0,
    sideboardCards: [],
    specialDeckCount: 0,
    specialDeckKind: null,
    attractionDeckCount: 0,
    contraptionDeckCount: 0,
    openAttractions: [],
    contraptions: [],
    hasDeck: true,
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
    started: true,
    turnNumber: 1,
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

function createHarness(
  seats: SeatSnapshot[],
  turnState: TurnState,
  overrides: Partial<CardContextMenuDeps> = {},
) {
  const socket = {
    connected: true,
    timeout: vi.fn(() => ({ emit: vi.fn() })),
  } as unknown as CardContextMenuDeps['socket']

  const openCardInspect = vi.fn()
  const openAskJudge = vi.fn()
  const openChangePrinting = vi.fn()
  const openCombatChoice = vi.fn()
  const requestLandManaChoice = vi.fn()

  const deps: CardContextMenuDeps = {
    socket,
    activationDialog: { open: vi.fn(), close: vi.fn(), ask: vi.fn() } as unknown as CardContextMenuDeps['activationDialog'],
    promptDialog: {
      promptNumber: vi.fn(),
      promptText: vi.fn(),
      chooseOne: vi.fn(),
      chooseMany: vi.fn(),
    } as unknown as CardContextMenuDeps['promptDialog'],
    libraryActions: {
      drawBottom: vi.fn(),
      startDiscover: vi.fn(),
      startCascade: vi.fn(),
    } as unknown as CardContextMenuDeps['libraryActions'],
    getSeats: () => seats,
    getTurnState: () => turnState,
    ownedSeat: () => seats.find((seat) => seat.isMine),
    getSelectedBattlefieldCardIds: () => new Set<string>(),
    getSeatDisplayName: (seat) => seat.playerName ?? `Seat ${seat.id}`,
    showTableNotice: vi.fn(),
    getCardActionIds: (cardId) => (cardId ? [cardId] : []),
    getActionBattlefieldCards: (cardId) => seats.flatMap((seat) => seat.battlefieldCards).filter((card) => card.id === cardId),
    emitCardAction: vi.fn(),
    openRulesCastDialog: vi.fn(),
    playLand: vi.fn(),
    requestLandManaChoice,
    getLandManaAbilityChoices: (card) => (card as any)?.landManaOptions ?? [],
    getLandManaAbilityLabel: (option) => (option as any).label ?? 'Tap for mana',
    openRegenerateCostDialog: vi.fn(),
    openEquipCostDialog: vi.fn(),
    activateKeywordAbility: vi.fn(),
    openKeywordAbilityTargetDialog: vi.fn(),
    openSpecializeAbilityDialog: vi.fn(),
    openCrewAbilityDialog: vi.fn(),
    openCraftAbilityDialog: vi.fn(),
    runLandActivation: vi.fn(async () => {}),
    getLandActivatedAbilityLabel: (ability) => ability.label ?? 'Activate ability',
    getKeywordAbilityManaCost: () => undefined,
    openCombatChoice,
    openLibrarySearch: vi.fn(),
    moveCardToLibrary: vi.fn(async () => {}),
    sortOwnedHandByManaValue: vi.fn(async () => {}),
    openCardInspect,
    openAskJudge,
    openChangePrinting,
    ...overrides,
  }

  return {
    controller: createCardContextMenuController(deps),
    openCardInspect,
    openAskJudge,
    openChangePrinting,
    openCombatChoice,
    requestLandManaChoice,
  }
}

describe('Phase 2B-3: Data-driven #card-context-menu & keyboard navigation', () => {
  beforeEach(() => {
    document.body.innerHTML = renderAppShell()
  })

  afterEach(() => {
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  })

  it('starts with an empty #card-context-menu container (0 static buttons) in renderAppShell()', () => {
    const menu = document.querySelector<HTMLDivElement>('#card-context-menu')
    expect(menu).not.toBeNull()
    expect(menu?.hidden).toBe(true)
    expect(menu?.getAttribute('role')).toBe('menu')
    expect(menu?.querySelectorAll('button')).toHaveLength(0)
    expect(menu?.querySelectorAll('[data-card-menu-action], [data-card-action]')).toHaveLength(0)
  })

  it('dynamically renders only relevant menuitem buttons for a battlefield card', () => {
    const forest = makeBattlefieldCard({
      id: 'bf-forest',
      name: 'Forest',
      type_line: 'Basic Land — Forest',
      landManaOptions: [{ color: 'green', label: 'Tap for {G}' } as never],
    })
    const seats = [makeSeat(1, true, { battlefieldCards: [forest] }), makeSeat(2, false)]
    const { controller, requestLandManaChoice } = createHarness(seats, makeTurnState({ rulesEnabled: true }))
    const trigger = document.createElement('button')
    document.body.append(trigger)

    controller.openCardContextMenu(new MouseEvent('contextmenu'), trigger, forest.id, { showBattlefield: true })

    const menu = document.querySelector<HTMLDivElement>('#card-context-menu')!
    expect(menu.hidden).toBe(false)

    const actions = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
      .map((btn) => btn.dataset.cardMenuAction)

    expect(actions).toEqual([
      'tap-land',
      'toggle-power-toughness',
      'inspect-card',
      'ask-judge',
      'change-printing',
    ])
    // Irrelevant hand/graveyard/exile items are not rendered in the DOM at all.
    expect(menu.querySelector('[data-card-menu-action="cycle"]')).toBeNull()
    expect(menu.querySelector('[data-card-menu-action="flashback"]')).toBeNull()
    expect(menu.querySelector('[data-card-menu-action="cast-warp"]')).toBeNull()

    menu.querySelector<HTMLButtonElement>('[data-card-menu-action="tap-land"]')!.click()
    expect(requestLandManaChoice).toHaveBeenCalledTimes(1)
    expect(menu.hidden).toBe(true)
  })

  it('dynamically renders only relevant menuitem buttons for a hand card', () => {
    const handCard = makeHandCard({
      id: 'hand-cycler',
      name: 'Astral Slide',
      keywords: ['Cycling'],
      keywordValues: { Cycling: 2 },
    })
    const seats = [
      makeSeat(1, true, { handCards: [handCard, makeHandCard({ id: 'hand-2', name: 'Plains' })] }),
      makeSeat(2, false),
    ]
    const { controller } = createHarness(seats, makeTurnState({ rulesEnabled: true }))
    const trigger = document.createElement('button')
    document.body.append(trigger)

    controller.openCardContextMenu(new MouseEvent('contextmenu'), trigger, handCard.id, { showSort: true })

    const menu = document.querySelector<HTMLDivElement>('#card-context-menu')!
    const actions = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
      .map((btn) => btn.dataset.cardMenuAction)

    expect(actions).toEqual([
      'cycle',
      'inspect-card',
      'ask-judge',
      'sort-hand',
    ])
    expect(menu.querySelector('[data-card-menu-action="tap-land"]')).toBeNull()
    expect(menu.querySelector('[data-card-menu-action="declare-attacker"]')).toBeNull()
    expect(menu.querySelector('[data-card-menu-action="change-printing"]')).toBeNull()
  })

  it('supports ArrowDown, ArrowUp, Home, End, Escape, and Tab keyboard navigation while skipping disabled items', () => {
    // Tapped land: tap-land is rendered but disabled; toggle-power-toughness, inspect-card, ask-judge, change-printing are enabled.
    const tappedForest = makeBattlefieldCard({
      id: 'bf-tapped-forest',
      name: 'Forest',
      type_line: 'Basic Land — Forest',
      rotation: 90,
      landManaOptions: [{ color: 'green', label: 'Tap for {G}' } as never],
    })
    const seats = [makeSeat(1, true, { battlefieldCards: [tappedForest] })]
    const { controller } = createHarness(seats, makeTurnState({ rulesEnabled: true }))
    const trigger = document.createElement('button')
    document.body.append(trigger)

    controller.openCardContextMenu(new MouseEvent('contextmenu'), trigger, tappedForest.id, { showBattlefield: true })

    const menu = document.querySelector<HTMLDivElement>('#card-context-menu')!
    const tapLand = menu.querySelector<HTMLButtonElement>('[data-card-menu-action="tap-land"]')!
    const togglePt = menu.querySelector<HTMLButtonElement>('[data-card-menu-action="toggle-power-toughness"]')!
    const inspect = menu.querySelector<HTMLButtonElement>('[data-card-menu-action="inspect-card"]')!
    const askJudge = menu.querySelector<HTMLButtonElement>('[data-card-menu-action="ask-judge"]')!
    const changePrinting = menu.querySelector<HTMLButtonElement>('[data-card-menu-action="change-printing"]')!

    expect(tapLand.disabled).toBe(true)
    // Opening focuses the first *enabled* item, skipping disabled tap-land.
    expect(document.activeElement).toBe(togglePt)

    // ArrowDown steps through enabled items and wraps around to first enabled item.
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    expect(document.activeElement).toBe(inspect)

    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }))
    expect(document.activeElement).toBe(changePrinting)

    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    expect(document.activeElement).toBe(togglePt)

    // ArrowUp wraps around to last enabled item and skips disabled tap-land.
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }))
    expect(document.activeElement).toBe(changePrinting)

    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }))
    expect(document.activeElement).toBe(askJudge)

    // Home jumps back to first enabled item.
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }))
    expect(document.activeElement).toBe(togglePt)

    // Escape closes menu and restores focus to trigger.
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(menu.hidden).toBe(true)
    expect(document.activeElement).toBe(trigger)

    // Re-open and verify Tab closes menu and restores focus to trigger.
    controller.openCardContextMenu(new MouseEvent('contextmenu'), trigger, tappedForest.id, { showBattlefield: true })
    expect(menu.hidden).toBe(false)
    expect(document.activeElement).toBe(
      menu.querySelector<HTMLButtonElement>('[data-card-menu-action="toggle-power-toughness"]'),
    )
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
    expect(menu.hidden).toBe(true)
    expect(document.activeElement).toBe(trigger)
  })
})
