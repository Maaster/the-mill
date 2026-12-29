// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  BattlefieldCard,
  HandCard,
  RulesStackObject,
  SeatSnapshot,
  TurnState,
} from '../src/models.ts'
import { mountApp, players } from '../src/app-shell.ts'
import { createPromptDialog } from '../src/ui/prompt-dialog.ts'
import { findCardAcrossSeats, iterCardsAcrossSeats } from '../src/domain/card-lookup.ts'
import { buildStackItemViewModels } from '../src/ui/stack-panel.ts'
import { captureZoneSnapshot, detectZoneTransitions } from '../src/ui/zone-animations.ts'

const socketHandlers = new Map<string, (...args: unknown[]) => void>()
const emitSpy = vi.fn()
const timeoutSpy = vi.fn(() => ({ emit: emitSpy }))

vi.mock('../src/services/socket.ts', () => ({
  socket: {
    connected: true,
    on: vi.fn((event: string, handler: (...args: unknown[]) => void) => {
      socketHandlers.set(event, handler)
    }),
    off: vi.fn(),
    emit: vi.fn(),
    timeout: (...args: unknown[]) => (timeoutSpy as any)(...args),
  },
}))

import { socket } from '../src/services/socket.ts'
import { createCardContextMenuController, type CardContextMenuOptions } from '../src/features/card-context-menu.ts'
import { createLibrarySearchController } from '../src/features/library-search-controller.ts'
import { initializeTable } from '../src/features/table-controller.ts'

function installDialogPolyfill(): void {
  if (!HTMLDialogElement.prototype.show) {
    HTMLDialogElement.prototype.show = function show(this: HTMLDialogElement) {
      this.setAttribute('open', '')
      Object.defineProperty(this, 'open', { configurable: true, get: () => this.hasAttribute('open') })
    }
  }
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

function makeHandCard(overrides: Partial<HandCard> & { id: string; name: string }): HandCard {
  return {
    type_line: 'Creature — Human',
    imageUrl: `/cards/${overrides.id}.webp`,
    scryfall_uri: `https://scryfall.com/card/${overrides.id}`,
    ...overrides,
  }
}

function makeBattlefieldCard(
  overrides: Partial<BattlefieldCard> & { id: string; name: string },
): BattlefieldCard {
  return {
    type_line: 'Artifact',
    imageUrl: `/cards/${overrides.id}.webp`,
    scryfall_uri: `https://scryfall.com/card/${overrides.id}`,
    x: 50,
    y: 50,
    ...overrides,
  }
}

function makeSeat(id: number, isMine: boolean, overrides: Partial<SeatSnapshot> = {}): SeatSnapshot {
  return {
    id,
    occupied: true,
    playerName: isMine ? 'Alice' : `Player ${id}`,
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
    battlefieldCards: [],
    ...overrides,
  }
}

function makeTurnState(overrides: Partial<TurnState> = {}): TurnState {
  return {
    turnNumber: 3,
    activeSeatId: 1,
    prioritySeatId: 1,
    step: 'precombatMain',
    rulesEnabled: true,
    gameStarted: true,
    gameOver: false,
    stack: [],
    ...overrides,
  } as TurnState
}

function createContextMenuHarness(seats: SeatSnapshot[], turnState: TurnState) {
  const openKeywordAbilityTargetDialog = vi.fn()
  const controller = createCardContextMenuController({
    socket: socket as never,
    activationDialog: { ask: vi.fn() } as never,
    promptDialog: createPromptDialog(document),
    libraryActions: {} as never,
    getSeats: () => seats,
    getTurnState: () => turnState,
    ownedSeat: () => seats.find((seat) => seat.isMine),
    getSelectedBattlefieldCardIds: () => new Set<string>(),
    getSeatDisplayName: (seat) => seat.playerName ?? `Seat ${seat.id}`,
    showTableNotice: vi.fn(),
    getCardActionIds: (id) => (id ? [id] : []),
    getActionBattlefieldCards: () => [],
    emitCardAction: vi.fn(async () => ({ ok: true })),
    openRulesCastDialog: vi.fn(),
    playLand: vi.fn(),
    requestLandManaChoice: vi.fn(),
    getLandManaAbilityChoices: () => [],
    getLandManaAbilityLabel: () => '',
    openRegenerateCostDialog: vi.fn(),
    openEquipCostDialog: vi.fn(),
    activateKeywordAbility: vi.fn(),
    openKeywordAbilityTargetDialog,
    openSpecializeAbilityDialog: vi.fn(),
    openCrewAbilityDialog: vi.fn(),
    openCraftAbilityDialog: vi.fn(),
    runLandActivation: vi.fn(),
    getLandActivatedAbilityLabel: (ability) => ability.label ?? 'Activate ability',
    getKeywordAbilityManaCost: () => ({ generic: 0 }),
    openCombatChoice: vi.fn(),
    openLibrarySearch: vi.fn(),
    moveCardToLibrary: vi.fn(),
    sortOwnedHandByManaValue: vi.fn(),
  })
  return { controller, openKeywordAbilityTargetDialog }
}

describe('Phase A frontend UI fixes (#390 section 3)', () => {
  beforeEach(() => {
    installDialogPolyfill()
    socketHandlers.clear()
    emitSpy.mockReset()
    timeoutSpy.mockClear()
    document.body.innerHTML = '<div id="app"></div>'
    mountApp()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  describe('1. Top-of-library play button gating (table-controller.ts)', () => {
    async function emitTableState(seat1: SeatSnapshot): Promise<HTMLButtonElement> {
      vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 })))
      initializeTable()
      const onTableState = socketHandlers.get('table-state')
      const onTurnState = socketHandlers.get('turn-state')
      expect(onTableState).toBeTypeOf('function')
      expect(onTurnState).toBeTypeOf('function')
      const seats = [
        seat1,
        makeSeat(2, false),
        makeSeat(3, false),
        makeSeat(4, false),
      ]
      onTurnState!(makeTurnState())
      onTableState!(seats)
      await Promise.resolve()
      return document.querySelector<HTMLButtonElement>('.player-panel[data-player-id="1"] [data-library-top-card]')!
    }

    it('keeps Top button disabled for a visible historic card when server has not granted canPlayTopCard', async () => {
      const topCard = makeHandCard({
        id: 'top-sol-ring',
        name: 'Sol Ring',
        type_line: 'Artifact',
      })
      const button = await emitTableState(makeSeat(1, true, {
        libraryTopCard: topCard,
        canPlayTopCard: false,
      }))
      expect(button.hidden).toBe(false)
      expect(button.textContent).toBe('Top: Sol Ring')
      expect(button.disabled).toBe(true)
    })

    it('keeps Top button disabled for Summoning Materia + creature top card when server has not granted canPlayTopCard', async () => {
      const creature = makeBattlefieldCard({
        id: 'bf-elf',
        name: 'Llanowar Elves',
        type_line: 'Creature — Elf Druid',
      })
      const materia = makeBattlefieldCard({
        id: 'bf-materia',
        name: 'Summoning Materia',
        type_line: 'Artifact — Equipment',
        attachedToCardId: creature.id,
      })
      const topCreature = makeHandCard({
        id: 'top-bear',
        name: 'Grizzly Bears',
        type_line: 'Creature — Bear',
      })
      const button = await emitTableState(makeSeat(1, true, {
        battlefieldCards: [creature, materia],
        libraryTopCard: topCreature,
      }))
      expect(button.hidden).toBe(false)
      expect(button.disabled).toBe(true)
    })

    it('enables Top button when server sets canPlayTopCard: true', async () => {
      const topCard = makeHandCard({
        id: 'top-bolt',
        name: 'Lightning Bolt',
        type_line: 'Instant',
      })
      const button = await emitTableState(makeSeat(1, true, {
        libraryTopCard: topCard,
        canPlayTopCard: true,
      }))
      expect(button.hidden).toBe(false)
      expect(button.disabled).toBe(false)
    })

    it('enables Top button when server grants plot from top of library', async () => {
      const topCard = makeHandCard({
        id: 'top-plot',
        name: 'Aven Interrupter',
        type_line: 'Creature — Bird Rogue',
        rulesKeywordAbilities: {
          plot: { keyword: 'plot', sourceZone: 'library' as any, manaCost: { generic: 2, white: 1 } },
        },
      })
      const button = await emitTableState(makeSeat(1, true, {
        libraryTopCard: topCard,
        canPlayTopCard: false,
      }))
      expect(button.hidden).toBe(false)
      expect(button.disabled).toBe(false)
    })
  })

  describe('2. Non-{T} activated abilities on tapped permanents (card-context-menu.ts)', () => {
    function openMenuForCard(card: BattlefieldCard): HTMLButtonElement {
      const seats = [makeSeat(1, true, { battlefieldCards: [card] }), makeSeat(2, false)]
      const { controller } = createContextMenuHarness(seats, makeTurnState())
      const trigger = document.createElement('button')
      document.body.append(trigger)
      controller.openCardContextMenu(new MouseEvent('contextmenu'), trigger, card.id, { showBattlefield: true })
      return document.querySelector<HTMLButtonElement>('[data-card-menu-action="activate-land"]')!
    }

    it('disables #activate-land on a tapped permanent when all abilities require {T}', () => {
      const tappedTapOnly = makeBattlefieldCard({
        id: 'bf-tap-only',
        name: 'Prodigal Sorcerer',
        rotation: 90,
        landActivatedAbilities: [
          { kind: 'damageTarget', manaCost: { generic: 0 }, tapCost: true, label: '{T}: Deal 1 damage' } as any,
        ],
      })
      const item = openMenuForCard(tappedTapOnly)
      expect(item.hidden).toBe(false)
      expect(item.disabled).toBe(true)
    })

    it('disables #activate-land on a tapped permanent when legacy ability omits tapCost', () => {
      const tappedLegacy = makeBattlefieldCard({
        id: 'bf-legacy-tap',
        name: 'Legacy Utility Land',
        rotation: 90,
        landActivatedAbilities: [
          { kind: 'drawCard', manaCost: { generic: 2 }, label: '{2}, {T}: Draw a card' } as any,
        ],
      })
      const item = openMenuForCard(tappedLegacy)
      expect(item.hidden).toBe(false)
      expect(item.disabled).toBe(true)
    })

    it('enables #activate-land on a tapped permanent with a {Q} untap ability', () => {
      const tappedUntapper = makeBattlefieldCard({
        id: 'bf-untapper',
        name: 'Pili-Pala',
        rotation: 90,
        landActivatedAbilities: [
          { kind: 'ruleSequence', manaCost: { generic: 2 }, tapCost: false, untapSource: true, label: '{2}, {Q}: Add one mana' },
        ],
      })
      const item = openMenuForCard(tappedUntapper)
      expect(item.hidden).toBe(false)
      expect(item.disabled).toBe(false)
    })

    it('enables #activate-land on a tapped permanent with a {0}: non-tap ability', () => {
      const tappedZeroCost = makeBattlefieldCard({
        id: 'bf-zero-ability',
        name: 'Nantuko Husk',
        rotation: 90,
        landActivatedAbilities: [
          { kind: 'ruleSequence', manaCost: { generic: 0 }, tapCost: false, label: '{0}: Pump' },
        ],
      })
      const item = openMenuForCard(tappedZeroCost)
      expect(item.hidden).toBe(false)
      expect(item.disabled).toBe(false)
    })

    it('enables #activate-land on a tapped permanent with a loyalty ability', () => {
      const tappedPlaneswalker = makeBattlefieldCard({
        id: 'bf-pw',
        name: 'Jace Beleren',
        type_line: 'Legendary Planeswalker — Jace',
        rotation: 90,
        landActivatedAbilities: [
          { kind: 'ruleSequence', manaCost: { generic: 0 }, loyaltyCost: 2, label: '+2: Each player draws' } as never,
        ],
      })
      const item = openMenuForCard(tappedPlaneswalker)
      expect(item.hidden).toBe(false)
      expect(item.disabled).toBe(false)
    })

    it('lists each ability directly on a tapped permanent and enables non-{T} abilities while disabling {T} abilities', () => {
      const tappedMixed = makeBattlefieldCard({
        id: 'bf-mixed',
        name: 'Morphling',
        rotation: 90,
        landActivatedAbilities: [
          { kind: 'drawCard', manaCost: { generic: 0 }, tapCost: true, label: '{T}: Draw' } as any,
          { kind: 'ruleSequence', manaCost: { blue: 1, generic: 0 }, tapCost: false, label: '{U}: Untap Morphling' },
        ],
      })
      openMenuForCard(tappedMixed)
      const items = [...document.querySelectorAll<HTMLButtonElement>('[data-card-menu-action="activate-land"]')]
      expect(items).toHaveLength(2)
      expect(items[0].textContent).toBe('{T}: Draw')
      expect(items[0].disabled).toBe(true)
      expect(items[1].textContent).toBe('{U}: Untap Morphling')
      expect(items[1].disabled).toBe(false)
    })
  })

  describe('3. partnerCommanderCard across frontend zone walkers', () => {
    it('findCardAcrossSeats and iterCardsAcrossSeats cover partnerCommanderCard and all other zones', () => {
      const bf = makeBattlefieldCard({ id: 'c-bf', name: 'BF Card' })
      const hand = makeHandCard({ id: 'c-hand', name: 'Hand Card' })
      const gy = makeHandCard({ id: 'c-gy', name: 'GY Card' })
      const exile = makeHandCard({ id: 'c-exile', name: 'Exile Card' })
      const phased = makeBattlefieldCard({ id: 'c-phased', name: 'Phased Card' })
      const cmd = makeHandCard({ id: 'c-cmd', name: 'Main Commander' })
      const partner = makeHandCard({ id: 'c-partner', name: 'Partner Commander' })
      const companion = makeHandCard({ id: 'c-comp', name: 'Companion' })
      const top = makeHandCard({ id: 'c-top', name: 'Top Card' })
      const sb = makeHandCard({ id: 'c-sb', name: 'Sideboard Card' })

      const seats = [
        makeSeat(1, true, {
          battlefieldCards: [bf],
          handCards: [hand],
          graveyardCards: [gy],
          exileCards: [exile],
          phasedOutCards: [phased],
          commanderCard: cmd,
          partnerCommanderCard: partner,
          companionCard: companion,
          libraryTopCard: top,
          sideboardCards: [sb],
        }),
      ]

      expect(findCardAcrossSeats(seats, 'c-partner')).toMatchObject({ card: partner, zone: 'partnerCommander' })
      expect(findCardAcrossSeats(seats, 'c-cmd')).toMatchObject({ card: cmd, zone: 'commander' })
      expect(findCardAcrossSeats(seats, 'c-phased')).toMatchObject({ card: phased, zone: 'phasedOut' })
      expect(findCardAcrossSeats(seats, 'c-top')).toMatchObject({ card: top, zone: 'library' })
      expect(findCardAcrossSeats(seats, 'c-sb')).toMatchObject({ card: sb, zone: 'sideboard' })
      expect(findCardAcrossSeats(seats, 'missing')).toBeNull()

      const zones = [...iterCardsAcrossSeats(seats)].map((entry) => entry.zone)
      expect(zones).toEqual([
        'battlefield',
        'hand',
        'graveyard',
        'exile',
        'phasedOut',
        'commander',
        'partnerCommander',
        'companion',
        'library',
        'sideboard',
      ])
    })

    it('card-context-menu recognizes partnerCommanderCard for commander ninjutsu', () => {
      const attacker = makeBattlefieldCard({ id: 'bf-ornithopter', name: 'Ornithopter', type_line: 'Artifact Creature — Thopter' })
      const partner = makeHandCard({
        id: 'partner-yuriko',
        name: 'Yuriko, the Tiger’s Shadow',
        rulesKeywordAbilities: {
          commanderNinjutsu: { keyword: 'commanderNinjutsu', sourceZone: 'commander', manaCost: { blue: 1, black: 1 } },
        },
      })
      const seats = [
        makeSeat(1, true, { battlefieldCards: [attacker], partnerCommanderCard: partner }),
        makeSeat(2, false),
      ]
      const turnState = makeTurnState({
        step: 'declareBlockers',
        attackersFinalized: true,
        blockersFinalized: true,
        attackers: [{ cardId: attacker.id, defendingSeatId: 2 } as never],
        blockers: [],
      })
      const { controller, openKeywordAbilityTargetDialog } = createContextMenuHarness(seats, turnState)
      const trigger = document.createElement('button')
      document.body.append(trigger)

      controller.openCardContextMenu(new MouseEvent('contextmenu'), trigger, partner.id)
      const ninjutsuItem = document.querySelector<HTMLButtonElement>('[data-card-menu-action="ninjutsu"]')!
      expect(ninjutsuItem.hidden).toBe(false)
      expect(ninjutsuItem.disabled).toBe(false)

      ninjutsuItem.click()
      expect(openKeywordAbilityTargetDialog).toHaveBeenCalledWith(
        partner.id,
        'commanderNinjutsu',
        partner.name,
      )
    })

    it('stack-panel resolves target card name when targeting partnerCommanderCard', () => {
      const partner = makeHandCard({ id: 'partner-thrasios', name: 'Thrasios, Triton Hero' })
      const seats = [makeSeat(1, true, { partnerCommanderCard: partner }), makeSeat(2, false)]
      const stack: RulesStackObject[] = [
        {
          id: 'stack-1',
          kind: 'spell',
          controllerSeatId: 2,
          sourceCardId: 'spell-1',
          label: 'Counterspell',
          targets: [{ cardId: partner.id }],
        } as RulesStackObject,
      ]
      const viewModels = buildStackItemViewModels(stack, seats, players)
      expect(viewModels).toHaveLength(1)
      expect(viewModels[0].targets).toEqual([
        { label: 'Thrasios, Triton Hero', cardId: partner.id },
      ])
    })

    it('zone-animations captures partnerCommanderCard in command zone and detects command -> stack transitions', () => {
      const partner = makeHandCard({ id: 'partner-tymna', name: 'Tymna the Weaver' })
      const seatsBefore = [makeSeat(1, true, { partnerCommanderCard: partner })]
      const seatsAfter = [makeSeat(1, true, { partnerCommanderCard: null })]
      const stackAfter: RulesStackObject[] = [
        {
          id: 'stack-tymna',
          kind: 'spell',
          controllerSeatId: 1,
          sourceCardId: partner.id,
          label: partner.name,
          cardSnapshot: partner,
        } as RulesStackObject,
      ]

      const prevSnap = captureZoneSnapshot(seatsBefore, [])
      expect(prevSnap.get(partner.id)).toMatchObject({
        cardId: partner.id,
        zone: 'command',
        seatId: 1,
      })

      const nextSnap = captureZoneSnapshot(seatsAfter, stackAfter)
      const transitions = detectZoneTransitions(prevSnap, nextSnap, seatsBefore, seatsAfter)
      expect(transitions).toEqual([
        expect.objectContaining({
          cardId: partner.id,
          fromZone: 'command',
          toZone: 'stack',
          fromSeatId: 1,
          toSeatId: 1,
        }),
      ])
    })
  })

  describe('4. Options-object signature for openCardContextMenu', () => {
    it('library-search-controller calls openCardContextMenu without scrambled positional booleans', () => {
      const openCardContextMenu = vi.fn<
        (event: MouseEvent, trigger: HTMLElement, cardId: string | undefined, options?: CardContextMenuOptions) => void
      >()
      const seat1 = makeSeat(1, true)
      const searchController = createLibrarySearchController({
        socket: {
          connected: true,
          timeout: () => ({
            emit: (_event: string, _payload: unknown, callback: (err: Error | null, res: unknown) => void) => {
              callback(null, {
                ok: true,
                cards: [{ id: 'lib-card-1', name: 'Forest', type_line: 'Basic Land — Forest', imageUrl: '/forest.webp' }],
              })
            },
          }),
        } as never,
        cardPreview: { attach: vi.fn(), clearWithin: vi.fn(), hide: vi.fn(), refresh: vi.fn() } as never,
        getSeats: () => [seat1],
        ownedSeat: () => seat1,
        getSeatDisplayName: () => 'Alice',
        showTableNotice: vi.fn(),
        setZoneView: vi.fn(),
        emitSetDungeonRoom: vi.fn(async () => ({ ok: true })),
        setCardDragImage: vi.fn(),
        closeLibraryContextMenu: vi.fn(),
        openCardContextMenu,
      })

      searchController.openLibrarySearch(1, 'library')
      const row = document.querySelector<HTMLElement>('#library-search-results .library-search-card')!
      expect(row).toBeTruthy()
      row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))

      expect(openCardContextMenu).toHaveBeenCalledTimes(1)
      const [, triggerArg, cardIdArg, optionsArg] = openCardContextMenu.mock.calls[0]
      expect(triggerArg).toBe(row)
      expect(cardIdArg).toBe('lib-card-1')
      expect(optionsArg).toBeUndefined()
    })

    it('card-context-menu honors named options accurately', () => {
      const bfCard = makeBattlefieldCard({
        id: 'bf-dfc',
        name: 'Delver of Secrets',
        backImageUrl: '/insectile.webp',
        isTransformed: true,
      })
      const seats = [makeSeat(1, true, { battlefieldCards: [bfCard] })]
      const { controller } = createContextMenuHarness(seats, makeTurnState({ rulesEnabled: false }))
      const trigger = document.createElement('button')
      document.body.append(trigger)

      controller.openCardContextMenu(new MouseEvent('contextmenu'), trigger, bfCard.id, {
        isTransformed: true,
        showTransform: true,
        showSort: true,
        showBattlefield: true,
        tokenId: 'tok-1',
      })

      expect(document.querySelector<HTMLButtonElement>('[data-card-menu-action="transform"]')!.hidden).toBe(false)
      expect(document.querySelector<HTMLButtonElement>('[data-card-menu-action="transform"]')!.textContent).toBe('Transform back')
      expect(document.querySelector<HTMLButtonElement>('[data-card-menu-action="sort-hand"]')!.hidden).toBe(false)
      expect(document.querySelector<HTMLButtonElement>('[data-card-menu-action="create-token"]')!.hidden).toBe(false)

      // Calling with defaults omits optional sections cleanly from the dynamic menu.
      controller.openCardContextMenu(new MouseEvent('contextmenu'), trigger, bfCard.id)
      expect(document.querySelector<HTMLButtonElement>('[data-card-menu-action="transform"]')).toBeNull()
      expect(document.querySelector<HTMLButtonElement>('[data-card-menu-action="sort-hand"]')).toBeNull()
      expect(document.querySelector<HTMLButtonElement>('[data-card-menu-action="create-token"]')).toBeNull()
    })
  })
})
