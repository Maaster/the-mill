// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Socket } from 'socket.io-client'
import { renderAppShell } from '../src/app-shell.ts'
import type {
  BattlefieldCard,
  HandCard,
  LandManaAbilityOption,
  SeatSnapshot,
  ServerResponse,
  TurnState,
} from '../src/models.ts'
import { createLandController } from '../src/features/land-controller.ts'
import { createHandAndZonesRenderer } from '../src/ui/hand-and-zones-renderer.ts'
import { createCardContextMenuController, type CardContextMenuDeps } from '../src/features/card-context-menu.ts'
import { createSpellCastController } from '../src/features/spell-cast-controller.ts'
import { createEffectDecisionDialog } from '../src/features/effect-decision-dialog.ts'
import type { PromptDialog } from '../src/ui/prompt-dialog.ts'
import type { createAutoTapDialogController } from '../src/ui/auto-tap-dialog.ts'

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

function makeBattlefieldCard(overrides: Partial<BattlefieldCard> = {}): BattlefieldCard {
  return {
    id: 'bf-1',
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
    id: 'card-1',
    name: 'Opt',
    imageUrl: '/opt.webp',
    mana_cost: '{U}',
    type_line: 'Instant',
    oracle_text: 'Scry 1. Draw a card.',
    rulesSpell: { speed: 'instant' },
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
    rulesEnabled: true,
    started: true,
    turnNumber: 1,
    activeSeatId: 1,
    prioritySeatId: 1,
    step: 'precombatMain',
    stack: [],
    ...overrides,
  } as unknown as TurnState
}

function makeMockSocket(
  emitImpl?: (event: string, payload: unknown, ack?: (err: Error | null, res: ServerResponse) => void) => void,
  connected = true,
): Socket {
  const socket = {
    connected,
    timeout: () => ({
      emit: (event: string, payload: unknown, ack?: (err: Error | null, res: ServerResponse) => void) => {
        if (emitImpl) emitImpl(event, payload, ack)
        else ack?.(null, { ok: true })
      },
    }),
  }
  return socket as unknown as Socket
}

function makePromptDialog(overrides: Partial<PromptDialog> = {}): PromptDialog {
  return {
    confirm: vi.fn().mockResolvedValue(false),
    chooseOne: vi.fn().mockResolvedValue(null),
    chooseMany: vi.fn().mockResolvedValue(null),
    promptText: vi.fn().mockResolvedValue(null),
    promptNumber: vi.fn().mockResolvedValue(null),
    ...overrides,
  } as unknown as PromptDialog
}

beforeEach(() => {
  polyfillDialogs()
  document.body.innerHTML = renderAppShell()
})

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('Item 1: Land Mana Permanent Picker DOM structure & option selection', () => {
  it('renders #land-mana-creature-label and #land-mana-creature-select as siblings and preserves select after updating label', () => {
    const label = document.querySelector<HTMLLabelElement>('#land-mana-creature-label')!
    const select = document.querySelector<HTMLSelectElement>('#land-mana-creature-select')!
    expect(label).toBeTruthy()
    expect(select).toBeTruthy()
    expect(label.contains(select)).toBe(false)
    expect(label.parentElement).toBe(select.parentElement)
    expect(label.getAttribute('for')).toBe('land-mana-creature-select')

    const options: LandManaAbilityOption[] = [
      { colors: ['green'], tapCreatureForMana: true },
      { colors: ['colorless'] },
    ]
    const land = makeBattlefieldCard({
      id: 'land-1',
      name: 'Holdout Settlement',
      type_line: 'Land',
      landManaAbilityOptions: options,
    })
    const creature = makeBattlefieldCard({
      id: 'elf-1',
      name: 'Llanowar Elves',
      type_line: 'Creature — Elf Druid',
      rotation: 0,
    })
    const seat = makeSeat(1, true, { battlefieldCards: [land, creature] })

    const controller = createLandController({
      doc: document,
      socket: makeMockSocket(),
      promptDialog: makePromptDialog(),
      getSeats: () => [seat],
      getTurnState: () => makeTurnState(),
      ownedSeat: () => seat,
      showTableNotice: vi.fn(),
      onCastSpellFace: vi.fn(),
    })

    controller.requestLandManaChoice(land.id, options)

    expect(document.contains(select)).toBe(true)
    expect(label.textContent).toBe('Choose an untapped creature to tap')
    expect(label.hidden).toBe(false)
    expect(select.hidden).toBe(false)
    expect(select.required).toBe(true)
    expect(Array.from(select.options).map((o) => o.value)).toEqual(['', 'elf-1'])

    const dialog = document.querySelector<HTMLDialogElement>('#land-mana-choice-dialog')!
    dialog.close()
    expect(label.hidden).toBe(true)
    expect(select.hidden).toBe(true)
    expect(select.required).toBe(false)
  })

  it('selects the first non-disabled mana option when option 0 is disabled', () => {
    const options: LandManaAbilityOption[] = [
      { colors: ['green'], exileGraveyardCardCount: 1 },
      { colors: ['colorless'] },
    ]
    const land = makeBattlefieldCard({
      id: 'land-2',
      name: 'Crypt of Agadeem',
      type_line: 'Land',
      landManaAbilityOptions: options,
    })
    // Empty graveyard -> option 0 is disabled, option 1 is enabled.
    const seat = makeSeat(1, true, { battlefieldCards: [land], graveyardCards: [] })

    const controller = createLandController({
      doc: document,
      socket: makeMockSocket(),
      promptDialog: makePromptDialog(),
      getSeats: () => [seat],
      getTurnState: () => makeTurnState(),
      ownedSeat: () => seat,
      showTableNotice: vi.fn(),
      onCastSpellFace: vi.fn(),
    })

    controller.requestLandManaChoice(land.id, options)

    const manaSelect = document.querySelector<HTMLSelectElement>('#land-mana-choice-select')!
    const creatureSelect = document.querySelector<HTMLSelectElement>('#land-mana-creature-select')!
    expect(manaSelect.options[0].disabled).toBe(true)
    expect(manaSelect.options[1].disabled).toBe(false)
    expect(manaSelect.value).toBe('1')
    expect(creatureSelect.hidden).toBe(true)
  })
})

describe('Item 2: Partner Commanders & Companion rendering and casting in rules mode', () => {
  it('renders Commander, Partner Commander, and Companion separately, supports click-to-cast for both commanders, and fixes tooltip', () => {
    const commander = makeHandCard({
      id: 'cmd-1',
      name: 'Thrasios, Triton Hero',
      type_line: 'Legendary Creature — Merfolk Wizard',
      rulesSpell: { speed: 'sorcery' },
    })
    const partner = makeHandCard({
      id: 'cmd-2',
      name: 'Tymna the Weaver',
      type_line: 'Legendary Creature — Human Cleric',
      rulesSpell: { speed: 'sorcery' },
    })
    const companion = makeHandCard({
      id: 'comp-1',
      name: 'Lurrus of the Dream-Den',
      type_line: 'Legendary Creature — Cat Nightmare',
      rulesSpell: { speed: 'sorcery' },
    })
    const seat = makeSeat(1, true, {
      commanderCard: commander,
      partnerCommanderCard: partner,
      companionCard: companion,
    })

    const openRulesCastDialog = vi.fn()
    const renderer = createHandAndZonesRenderer({
      store: {
        getSeats: () => [seat],
        getTurnState: () => makeTurnState({ rulesEnabled: true }),
        isHandTrayCollapsed: () => false,
        setHandTrayCollapsed: vi.fn(),
      } as never,
      socket: makeMockSocket() as never,
      cardPreview: { attach: vi.fn(), clearWithin: vi.fn(), refresh: vi.fn() } as never,
      promptDialog: makePromptDialog(),
      opponentHandFan: document.createElement('div'),
      playerSwitcher: document.createElement('div'),
      toggleHandTrayButton: document.createElement('button'),
      playerHandTray: document.createElement('div'),
      playerHandCount: document.createElement('span'),
      playerHandCards: document.createElement('div'),
      resetBoardButton: document.createElement('button'),
      toolsDrawer: document.createElement('div'),
      setToolsDrawerOpen: vi.fn(),
      setCardDragImage: vi.fn(),
      openCardContextMenu: vi.fn(),
      openRulesCastDialog,
      playLand: vi.fn(),
      activateKeywordAbility: vi.fn(),
      drawSupplementalCard: vi.fn(),
      claimOrLeaveSeat: vi.fn(),
      openAiSeatDialog: vi.fn().mockResolvedValue(undefined),
      removeAiSeat: vi.fn(),
      adjustSeatLife: vi.fn(),
      showTableNotice: vi.fn(),
    })

    renderer.renderCommandZones(seat)

    const cmdButton = document.querySelector<HTMLButtonElement>('[data-command-slot="commander-1"] button.command-zone-card')!
    const partnerButton = document.querySelector<HTMLButtonElement>('[data-command-slot="companion-1"] button.command-zone-card')!
    const companionExtraSlot = document.querySelector<HTMLElement>('[data-command-slot="companion-extra-1"]')!
    const companionButton = companionExtraSlot.querySelector<HTMLButtonElement>('button.command-zone-card')!

    expect(cmdButton.dataset.commandCardId).toBe('cmd-1')
    expect(partnerButton.dataset.commandCardId).toBe('cmd-2')
    expect(companionButton.dataset.commandCardId).toBe('comp-1')
    expect(companionExtraSlot.closest<HTMLElement>('.command-zone')!.hidden).toBe(false)

    // Tooltips in rules mode must not mention dragging out
    expect(cmdButton.draggable).toBe(false)
    expect(partnerButton.draggable).toBe(false)
    expect(cmdButton.title).not.toContain('drag')
    expect(partnerButton.title).not.toContain('drag')

    // Click-to-cast works for both Commander and Partner Commander
    cmdButton.click()
    expect(openRulesCastDialog).toHaveBeenCalledWith(commander, 'commander')

    partnerButton.click()
    expect(openRulesCastDialog).toHaveBeenCalledWith(partner, 'commander')

    // Clicking Companion does NOT invoke commander cast
    openRulesCastDialog.mockClear()
    companionButton.click()
    expect(openRulesCastDialog).not.toHaveBeenCalled()
  })

  it('shows Cast Commander in context menu for Commander and Partner Commander (and Cast Companion for Companion)', () => {
    const commander = makeHandCard({ id: 'cmd-1', name: 'Thrasios', rulesSpell: { speed: 'sorcery' } })
    const partner = makeHandCard({ id: 'cmd-2', name: 'Tymna', rulesSpell: { speed: 'sorcery' } })
    const companion = makeHandCard({ id: 'comp-1', name: 'Lurrus', rulesSpell: { speed: 'sorcery' } })
    const seat = makeSeat(1, true, {
      commanderCard: commander,
      partnerCommanderCard: partner,
      companionCard: companion,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 },
    })

    const openRulesCastDialog = vi.fn()
    let turnState = makeTurnState({ rulesEnabled: true, prioritySeatId: 1 })
    const deps: CardContextMenuDeps = {
      socket: makeMockSocket(),
      activationDialog: {} as never,
      promptDialog: makePromptDialog(),
      libraryActions: {} as never,
      getSeats: () => [seat],
      getTurnState: () => turnState,
      ownedSeat: () => seat,
      getSelectedBattlefieldCardIds: () => new Set(),
      getSeatDisplayName: (s) => s.playerName ?? '',
      showTableNotice: vi.fn(),
      getCardActionIds: () => [],
      getActionBattlefieldCards: () => [],
      emitCardAction: vi.fn(),
      openRulesCastDialog,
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
      getKeywordAbilityManaCost: () => undefined,
      openCombatChoice: vi.fn(),
      openLibrarySearch: vi.fn(),
      moveCardToLibrary: vi.fn().mockResolvedValue(undefined),
      sortOwnedHandByManaValue: vi.fn().mockResolvedValue(undefined),
    }

    const menuController = createCardContextMenuController(deps)
    const trigger = document.createElement('button')
    const event = new MouseEvent('contextmenu', { clientX: 10, clientY: 10 })

    // Partner Commander context menu
    menuController.openCardContextMenu(event, trigger, 'cmd-2')
    const partnerCastBtn = document.querySelector<HTMLButtonElement>('#card-context-menu [data-card-menu-action="cast-commander"]')!
    expect(partnerCastBtn).toBeTruthy()
    expect(partnerCastBtn.textContent).toBe('Cast Commander')
    expect(partnerCastBtn.disabled).toBe(false)
    partnerCastBtn.click()
    expect(openRulesCastDialog).toHaveBeenCalledWith(partner, 'commander')

    // Commander context menu when priority is held by opponent -> disabled
    turnState = makeTurnState({ rulesEnabled: true, prioritySeatId: 2 })
    menuController.openCardContextMenu(event, trigger, 'cmd-1')
    const cmdCastBtn = document.querySelector<HTMLButtonElement>('#card-context-menu [data-card-menu-action="cast-commander"]')!
    expect(cmdCastBtn).toBeTruthy()
    expect(cmdCastBtn.disabled).toBe(true)

    // Companion context menu -> Cast Companion, NOT Cast Commander
    turnState = makeTurnState({ rulesEnabled: true, prioritySeatId: 1 })
    menuController.openCardContextMenu(event, trigger, 'comp-1')
    expect(document.querySelector('#card-context-menu [data-card-menu-action="cast-commander"]')).toBeNull()
    expect(document.querySelector('#card-context-menu [data-card-menu-action="cast-companion"]')).toBeTruthy()
  })
})

describe('Item 3: onCancel propagation and mustCast fallback in cast & effect-decision modals', () => {
  async function flushMicrotasks(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0))
  }

  it('invokes onCancel on face-selection cancel, zero legal targets, paired target cancel, and Escape for discover/effect', async () => {
    const seat = makeSeat(1, true)
    const promptDialog = makePromptDialog({
      chooseOne: vi.fn().mockResolvedValue(null),
      chooseMany: vi.fn().mockResolvedValue(null),
    })

    const controller = createSpellCastController({
      doc: document,
      socket: makeMockSocket(),
      promptDialog,
      autoTapDialog: { open: vi.fn().mockResolvedValue(null) } as unknown as ReturnType<typeof createAutoTapDialogController>,
      getSeats: () => [seat],
      getTurnState: () => makeTurnState(),
      ownedSeat: () => seat,
      getSeatDisplayName: (s) => s.playerName ?? '',
      showTableNotice: vi.fn(),
      getLandManaAbilityChoices: () => [],
      isLandManaOptionAvailable: () => true,
    })

    // 1. Cancelled Split card face selection
    const splitCard = makeHandCard({
      id: 'split-1',
      name: 'Fire // Ice',
      rulesSpell: {
        speed: 'instant',
        splitFaces: [
          { name: 'Fire', speed: 'instant', targetKind: 'creatureOrPlayer' },
          { name: 'Ice', speed: 'instant', targetKind: 'permanent' },
        ],
      },
    })
    const onCancelFace = vi.fn()
    controller.openRulesCastDialog(splitCard, 'effect', vi.fn(), onCancelFace)
    await flushMicrotasks()
    expect(onCancelFace).toHaveBeenCalledTimes(1)

    // 2. Zero legal targets (creature-only spell on empty battlefield)
    const doomBlade = makeHandCard({
      id: 'doom-1',
      name: 'Doom Blade',
      rulesSpell: { speed: 'instant', targetKind: 'creature' },
    })
    const onCancelNoTargets = vi.fn()
    controller.openRulesCastDialog(doomBlade, 'discover', vi.fn(), onCancelNoTargets)
    await flushMicrotasks()
    expect(onCancelNoTargets).toHaveBeenCalledTimes(1)

    // 3. Cancelled paired/counted target selection
    const creature = makeBattlefieldCard({ id: 'c1', name: 'Grizzly Bears' })
    seat.battlefieldCards = [creature]
    const countedSpell = makeHandCard({
      id: 'counted-1',
      name: 'Twin Bolt',
      rulesSpell: { speed: 'instant', targetKind: 'creature', targetCount: { min: 1, max: 2 } },
    })
    const onCancelTargetCount = vi.fn()
    controller.openRulesCastDialog(countedSpell, 'effect', vi.fn(), onCancelTargetCount)
    await flushMicrotasks()
    expect(onCancelTargetCount).toHaveBeenCalledTimes(1)

    // 4. Escape (cancel event) on #rules-cast-dialog for discover & effect source zones
    const onCancelEscapeDiscover = vi.fn()
    controller.openRulesCastDialog(doomBlade, 'discover', vi.fn(), onCancelEscapeDiscover)
    await flushMicrotasks()
    const rulesDialog = document.querySelector<HTMLDialogElement>('#rules-cast-dialog')!
    expect(rulesDialog.open).toBe(true)
    rulesDialog.dispatchEvent(new Event('cancel', { cancelable: true }))
    expect(onCancelEscapeDiscover).toHaveBeenCalledTimes(1)

    const onCancelEscapeEffect = vi.fn()
    controller.openRulesCastDialog(doomBlade, 'effect', vi.fn(), onCancelEscapeEffect)
    await flushMicrotasks()
    rulesDialog.dispatchEvent(new Event('cancel', { cancelable: true }))
    expect(onCancelEscapeEffect).toHaveBeenCalledTimes(1)
  })

  it('invokes onCancel on direct castRuleSpell failures (server error, targetGroup cancel, autoTap cancel)', async () => {
    const land1 = makeBattlefieldCard({
      id: 'land-a',
      name: 'Mountain',
      type_line: 'Basic Land — Mountain',
      landManaAbilityOptions: [{ colors: ['red'] }],
    })
    const land2 = makeBattlefieldCard({
      id: 'land-b',
      name: 'Island',
      type_line: 'Basic Land — Island',
      landManaAbilityOptions: [{ colors: ['blue'] }],
    })
    const seat = makeSeat(1, true, { battlefieldCards: [land1, land2] })
    const simpleSpell = makeHandCard({ id: 'opt-1', name: 'Opt', rulesSpell: { speed: 'instant' } })

    // 5a. Server error response on direct cast
    const serverErrorController = createSpellCastController({
      doc: document,
      socket: makeMockSocket((_event, _payload, ack) => {
        ack?.(null, { ok: false, error: 'Cannot cast right now.' })
      }),
      promptDialog: makePromptDialog(),
      autoTapDialog: { open: vi.fn().mockResolvedValue(null) } as unknown as ReturnType<typeof createAutoTapDialogController>,
      getSeats: () => [seat],
      getTurnState: () => makeTurnState(),
      ownedSeat: () => seat,
      getSeatDisplayName: (s) => s.playerName ?? '',
      showTableNotice: vi.fn(),
      getLandManaAbilityChoices: () => [],
      isLandManaOptionAvailable: () => true,
    })
    const onCancelServerError = vi.fn()
    serverErrorController.openRulesCastDialog(simpleSpell, 'effect', vi.fn(), onCancelServerError)
    await flushMicrotasks()
    expect(onCancelServerError).toHaveBeenCalledTimes(1)

    // 5b. Cancelled chooseTargetGroupAsync on direct cast
    const targetGroupController = createSpellCastController({
      doc: document,
      socket: makeMockSocket((_event, _payload, ack) => {
        ack?.(null, {
          ok: false,
          targetGroupChoice: {
            index: 0,
            total: 1,
            min: 1,
            max: 1,
            candidates: [{ value: { cardId: 'c1' }, name: 'Bear', seatId: 1 }],
          },
        } as ServerResponse)
      }),
      promptDialog: makePromptDialog({ chooseOne: vi.fn().mockResolvedValue(null) }),
      autoTapDialog: { open: vi.fn().mockResolvedValue(null) } as unknown as ReturnType<typeof createAutoTapDialogController>,
      getSeats: () => [seat],
      getTurnState: () => makeTurnState(),
      ownedSeat: () => seat,
      getSeatDisplayName: (s) => s.playerName ?? '',
      showTableNotice: vi.fn(),
      getLandManaAbilityChoices: () => [],
      isLandManaOptionAvailable: () => true,
    })
    const onCancelTargetGroup = vi.fn()
    targetGroupController.openRulesCastDialog(simpleSpell, 'discover', vi.fn(), onCancelTargetGroup)
    await flushMicrotasks()
    expect(onCancelTargetGroup).toHaveBeenCalledTimes(1)

    // 5c. Cancelled autoTapDialog.open (ambiguous mana payment) on direct cast
    const autoTapOpen = vi.fn().mockResolvedValue(null)
    const autoTapController = createSpellCastController({
      doc: document,
      socket: makeMockSocket((_event, _payload, ack) => {
        ack?.(null, {
          ok: false,
          neededManaCost: { generic: 1 },
        } as ServerResponse)
      }),
      promptDialog: makePromptDialog(),
      autoTapDialog: { open: autoTapOpen } as unknown as ReturnType<typeof createAutoTapDialogController>,
      getSeats: () => [seat],
      getTurnState: () => makeTurnState(),
      ownedSeat: () => seat,
      getSeatDisplayName: (s) => s.playerName ?? '',
      showTableNotice: vi.fn(),
      getLandManaAbilityChoices: (card) => card.landManaAbilityOptions ?? [],
      isLandManaOptionAvailable: () => true,
    })
    const onCancelAutoTap = vi.fn()
    autoTapController.openRulesCastDialog(simpleSpell, 'effect', vi.fn(), onCancelAutoTap)
    await flushMicrotasks()
    expect(autoTapOpen).toHaveBeenCalledTimes(1)
    expect(onCancelAutoTap).toHaveBeenCalledTimes(1)
  })

  it('shows "It can’t be cast" for mustCast modal spells with targets on modes[] or additionalCosts, and unlocks modal on onCancel', () => {
    const modalSpell = makeHandCard({
      id: 'modal-1',
      name: 'Abrade',
      rulesSpell: {
        speed: 'instant',
        modeCount: { min: 1, max: 1 },
        modes: [
          { label: 'Deal 3 damage to target creature', targetKind: 'creature' },
          { label: 'Destroy target artifact', targetKind: 'permanent' },
        ],
      },
    })
    const addCostSpell = makeHandCard({
      id: 'addcost-1',
      name: 'Village Rites',
      rulesSpell: {
        speed: 'instant',
        additionalCosts: [{ kind: 'sacrifice', label: 'Sacrifice a creature', count: 1 }] as never,
      },
    })
    const simpleFreeSpell = makeHandCard({
      id: 'simple-1',
      name: 'Divination',
      rulesSpell: { speed: 'sorcery' },
    })

    let capturedOnCancel: (() => void) | undefined
    const onStateChange = vi.fn()
    const dialogController = createEffectDecisionDialog({
      ownedSeat: () => seat,
      castFromZone: (_card, _zone, _onComplete, onCancel) => {
        capturedOnCancel = onCancel
      },
      onStateChange,
      onOpenKeywordChoice: vi.fn(),
      setDeckStatus: vi.fn(),
    })

    // 1. mustCast modal spell with targets on modes[] -> shows "It can’t be cast"
    let seat = makeSeat(1, true, {
      pendingRulesChoice: {
        kind: 'effect-decision',
        stackObjectId: 'so-1',
        sourceName: 'Sunbird’s Invocation',
        prompt: 'Cast the spell if able.',
        decision: {
          type: 'castOffer',
          mustCast: true,
          options: [{ id: 'modal-1', name: 'Abrade', free: true, spellCard: modalSpell }],
        },
      } as never,
    })
    dialogController.syncFromSeat(seat)
    dialogController.renderDialogs()
    let optionButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('#keyword-choice-options button'))
    expect(optionButtons.some((b) => b.textContent === 'It can’t be cast')).toBe(true)

    // Clicking cast disables buttons; firing onCancel unlocks them
    optionButtons[0].click()
    optionButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('#keyword-choice-options button'))
    expect(optionButtons.every((b) => b.disabled)).toBe(true)
    capturedOnCancel?.()
    optionButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('#keyword-choice-options button'))
    expect(optionButtons.every((b) => !b.disabled)).toBe(true)

    // 2. mustCast spell with additionalCosts -> shows "It can’t be cast"
    seat = makeSeat(1, true, {
      pendingRulesChoice: {
        kind: 'effect-decision',
        stackObjectId: 'so-2',
        sourceName: 'Wild Evocation',
        prompt: 'Cast the spell if able.',
        decision: {
          type: 'castOffer',
          mustCast: true,
          options: [{ id: 'addcost-1', name: 'Village Rites', free: true, spellCard: addCostSpell }],
        },
      } as never,
    })
    dialogController.syncFromSeat(seat)
    dialogController.renderDialogs()
    optionButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('#keyword-choice-options button'))
    expect(optionButtons.some((b) => b.textContent === 'It can’t be cast')).toBe(true)

    // 3. mustCast simple free untargeted spell -> does NOT show "It can’t be cast"
    seat = makeSeat(1, true, {
      pendingRulesChoice: {
        kind: 'effect-decision',
        stackObjectId: 'so-3',
        sourceName: 'Wild Evocation',
        prompt: 'Cast the spell if able.',
        decision: {
          type: 'castOffer',
          mustCast: true,
          options: [{ id: 'simple-1', name: 'Divination', free: true, spellCard: simpleFreeSpell }],
        },
      } as never,
    })
    dialogController.syncFromSeat(seat)
    dialogController.renderDialogs()
    optionButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('#keyword-choice-options button'))
    expect(optionButtons.some((b) => b.textContent === 'It can’t be cast')).toBe(false)
  })
})
