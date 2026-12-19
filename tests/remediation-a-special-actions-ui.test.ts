// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderAppShell } from '../src/app-shell.ts'
import type {
  BattlefieldCard,
  HandCard,
  LandManaAbilityOption,
  SeatSnapshot,
  ServerResponse,
  TurnState,
} from '../src/models.ts'
import { createSpecialActionsController } from '../src/features/special-actions-controller.ts'
import { createCardContextMenuController, type CardContextMenuDeps } from '../src/features/card-context-menu.ts'
import { parseAnswer } from '../server/engine/decisions.mjs'

function makeBattlefieldCard(overrides: Partial<BattlefieldCard> = {}): BattlefieldCard {
  return {
    id: 'bf-card-1',
    name: 'Grizzly Bears',
    type_line: 'Creature — Bear',
    scryfall_uri: 'https://scryfall.com/card/bear',
    imageUrl: '/bear.webp',
    rotation: 0,
    x: 100,
    y: 100,
    ...overrides,
  }
}

function makeHandCard(overrides: Partial<HandCard> = {}): HandCard {
  return {
    id: 'hand-card-1',
    name: 'Circling Vultures',
    type_line: 'Creature — Bird',
    scryfall_uri: 'https://scryfall.com/card/vultures',
    imageUrl: '/vultures.webp',
    mana_cost: '{B}',
    ...overrides,
  }
}

function makeSeat(id: number, isMine: boolean, overrides: Partial<SeatSnapshot> = {}): SeatSnapshot {
  return {
    id,
    occupied: true,
    playerName: `Player ${id}`,
    isMine,
    isEliminated: false,
    lifeTotal: 40,
    deckCount: 40,
    handCount: 0,
    handCards: [],
    graveyardCount: 0,
    graveyardCards: [],
    exileCount: 0,
    exileCards: [],
    sideboard: [],
    battlefieldCards: [],
    fetchableBasicLands: [],
    pendingDiscover: null,
    pendingCascade: null,
    pendingMadness: null,
    pendingLandcycling: null,
    pendingRulesChoice: null,
    attractionPile: [],
    contraptionPile: [],
    commanderCard: null,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    commanderDamage: {},
    commanderCount: 0,
    partnerCount: 0,
    ...overrides,
  } as SeatSnapshot
}

function makeTurnState(overrides: Partial<TurnState> = {}): TurnState {
  return {
    turnNumber: 2,
    activeSeatId: 1,
    rulesEnabled: true,
    step: 'precombatMain',
    prioritySeatId: 1,
    stack: [],
    attackers: [],
    blockers: [],
    ...overrides,
  }
}

function createMockSocket(
  handler: (event: string, payload: unknown) => ServerResponse,
) {
  const emitted: Array<{ event: string; payload: unknown }> = []
  const emit = vi.fn((event: string, payload: unknown, ack?: (err: Error | null, res: ServerResponse) => void) => {
    emitted.push({ event, payload })
    const response = handler(event, payload)
    ack?.(null, response)
  })
  const socket = {
    connected: true,
    timeout: vi.fn(() => ({ emit })),
  } as unknown as Parameters<typeof createSpecialActionsController>[0]['socket']
  return { socket, emit, emitted }
}

describe('CR 116.2 Special Actions Browser UI', () => {
  beforeEach(() => {
    document.body.innerHTML = `<div id="app">${renderAppShell()}</div>`
  })

  afterEach(() => {
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  })

  it('renders HUD buttons for Leonin Arbiter, Quenchable Fire, and Guardian Angel and auto-taps on manaShortfall', async () => {
    const island1 = makeBattlefieldCard({
      id: 'island-1',
      name: 'Island',
      type_line: 'Basic Land — Island',
      landManaAbilityOptions: [{ colors: ['blue'], amount: 1 }],
    })
    const island2 = makeBattlefieldCard({
      id: 'island-2',
      name: 'Island',
      type_line: 'Basic Land — Island',
      landManaAbilityOptions: [{ colors: ['blue'], amount: 1 }],
    })
    const seat1 = makeSeat(1, true, { battlefieldCards: [island1, island2] })
    const seat2 = makeSeat(2, false, {
      battlefieldCards: [makeBattlefieldCard({ id: 'arbiter-1', name: 'Leonin Arbiter' })],
    })
    const seats = [seat1, seat2]
    const turnState = makeTurnState({
      searchLockExemptions: [
        { cardId: 'arbiter-1', cardName: 'Leonin Arbiter', controllerSeatId: 2, manaCost: { generic: 2 } },
      ],
      pendingPayBeforeStepEffects: [
        {
          id: 'qf-1',
          controllerSeatId: 2,
          payerSeatId: 1,
          manaCost: { blue: 1 },
          paid: false,
          label: 'Pay {U}: Prevent Quenchable Fire',
        },
        {
          id: 'qf-other',
          controllerSeatId: 1,
          payerSeatId: 2,
          manaCost: { blue: 1 },
          paid: false,
          label: 'Other seat Quenchable Fire',
        },
      ],
      guardianAngelActions: [
        { id: 'ga-1', seatId: 1, targetCardId: 'bf-card-1', targetName: 'Grizzly Bears', manaCost: { generic: 1 } },
        { id: 'ga-other', seatId: 2, targetName: 'Other Target', manaCost: { generic: 1 } },
      ],
    })

    let leoninAttempts = 0
    const { socket, emitted } = createMockSocket((event, payload) => {
      if (event === 'tap-land-for-mana') {
        const { cardId } = payload as { cardId: string }
        const land = seat1.battlefieldCards.find((c) => c.id === cardId)
        if (land) land.rotation = 90
        seat1.manaCounters.blue += 1
        return { ok: true, manaProduced: true }
      }
      if (event === 'take-special-action') {
        const body = payload as { kind: string }
        if (body.kind === 'leonin-arbiter') {
          leoninAttempts += 1
          if (leoninAttempts === 1) {
            return {
              ok: false,
              error: 'Not enough mana.',
              neededManaCost: { generic: 2 },
              manaShortfall: { generic: 2 },
            }
          }
          return { ok: true, kind: 'leonin-arbiter', cardName: 'Leonin Arbiter' }
        }
        if (body.kind === 'quenchable-fire') {
          return { ok: true, kind: 'quenchable-fire' }
        }
        if (body.kind === 'guardian-angel') {
          return { ok: true, kind: 'guardian-angel' }
        }
      }
      return { ok: false, error: 'unexpected' }
    })

    const showTableNotice = vi.fn()
    const controller = createSpecialActionsController({
      doc: document,
      socket,
      autoTapDialog: { open: vi.fn(async () => null) } as unknown as Parameters<typeof createSpecialActionsController>[0]['autoTapDialog'],
      getSeats: () => seats,
      getTurnState: () => turnState,
      ownedSeat: () => seat1,
      getSeatDisplayName: (seat) => seat.playerName ?? `Seat ${seat.id}`,
      showTableNotice,
      getLandManaAbilityChoices: (card): LandManaAbilityOption[] => card?.landManaAbilityOptions ?? [],
      isLandManaOptionAvailable: () => true,
    })

    controller.sync(turnState, seats, seat1)

    const bar = document.querySelector<HTMLElement>('#special-actions-bar')!
    expect(bar.hidden).toBe(false)

    const arbiterBtn = bar.querySelector<HTMLButtonElement>('[data-testid="special-action-leonin-arbiter"]')!
    const qfBtns = bar.querySelectorAll<HTMLButtonElement>('[data-testid="special-action-quenchable-fire"]')
    const gaBtns = bar.querySelectorAll<HTMLButtonElement>('[data-testid="special-action-guardian-angel"]')

    expect(arbiterBtn.textContent).toBe('Pay {2}: Ignore Leonin Arbiter search lock')
    expect(qfBtns).toHaveLength(1)
    expect(qfBtns[0].textContent).toBe('Pay {U}: Prevent Quenchable Fire')
    expect(gaBtns).toHaveLength(1)
    expect(gaBtns[0].textContent).toBe('Pay {1}: Prevent +1 damage (Grizzly Bears)')

    // Clicking Leonin Arbiter triggers auto-tap of both Islands and retries take-special-action.
    arbiterBtn.click()
    await vi.waitFor(() => {
      expect(leoninAttempts).toBe(2)
    })
    expect(emitted.filter((entry) => entry.event === 'tap-land-for-mana')).toHaveLength(2)
    expect(emitted.filter((entry) => entry.event === 'take-special-action')).toEqual([
      { event: 'take-special-action', payload: { kind: 'leonin-arbiter', cardId: 'arbiter-1' } },
      { event: 'take-special-action', payload: { kind: 'leonin-arbiter', cardId: 'arbiter-1' } },
    ])
    expect(showTableNotice).toHaveBeenCalledWith(
      "Paid {2} to ignore Leonin Arbiter's search lock.",
      'success',
    )

    // Click Quenchable Fire and Guardian Angel buttons.
    qfBtns[0].click()
    gaBtns[0].click()
    expect(emitted).toContainEqual({
      event: 'take-special-action',
      payload: { kind: 'quenchable-fire', entryId: 'qf-1' },
    })
    expect(emitted).toContainEqual({
      event: 'take-special-action',
      payload: { kind: 'guardian-angel', actionId: 'ga-1' },
    })
  })

  it('auto-opens Camouflage pile-division dialog and emits { kind: "camouflage", piles } on submit', () => {
    const blocker1 = makeBattlefieldCard({ id: 'blocker-1', name: 'Runeclaw Bear', rotation: 0 })
    const blocker2 = makeBattlefieldCard({ id: 'blocker-2', name: 'Hill Giant', rotation: 0 })
    const tappedCreature = makeBattlefieldCard({ id: 'tapped-1', name: 'Tapped Elf', rotation: 90 })
    const artifact = makeBattlefieldCard({ id: 'sol-ring', name: 'Sol Ring', type_line: 'Artifact', rotation: 0 })
    const seat1 = makeSeat(1, true, { battlefieldCards: [blocker1, blocker2, tappedCreature, artifact] })
    const seat2 = makeSeat(2, false, {
      battlefieldCards: [
        makeBattlefieldCard({ id: 'atk-1', name: 'Goblin Guide' }),
        makeBattlefieldCard({ id: 'atk-2', name: 'Savannah Lions' }),
      ],
    })
    const seats = [seat1, seat2]
    const turnState = makeTurnState({
      activeSeatId: 2,
      step: 'declareBlockers',
      camouflageActiveThisTurn: true,
      camouflagePendingDefenderSeatIds: [1],
      attackers: [
        { cardId: 'atk-1', seatId: 2, defenderSeatId: 1 } as any,
        { cardId: 'atk-2', seatId: 2, defenderSeatId: 1 } as any,
      ],
    })

    const { socket, emitted } = createMockSocket((event) => {
      if (event === 'take-special-action') {
        return {
          ok: true,
          kind: 'camouflage',
          assigned: [
            { cardId: 'blocker-1', attackerId: 'atk-1', seatId: 1 },
            { cardId: 'blocker-2', attackerId: 'atk-2', seatId: 1 },
          ],
        }
      }
      return { ok: false, error: 'unexpected' }
    })

    const controller = createSpecialActionsController({
      doc: document,
      socket,
      autoTapDialog: { open: vi.fn(async () => null) } as unknown as Parameters<typeof createSpecialActionsController>[0]['autoTapDialog'],
      getSeats: () => seats,
      getTurnState: () => turnState,
      ownedSeat: () => seat1,
      getSeatDisplayName: (seat) => seat.playerName ?? `Seat ${seat.id}`,
      showTableNotice: vi.fn(),
      getLandManaAbilityChoices: () => [],
      isLandManaOptionAvailable: () => true,
    })

    controller.sync(turnState, seats, seat1)

    const dialog = document.querySelector<HTMLDialogElement>('#camouflage-piles-dialog')!
    expect(dialog.open || dialog.hasAttribute('open')).toBe(true)

    const selects = Array.from(dialog.querySelectorAll<HTMLSelectElement>('select[data-camouflage-blocker-id]'))
    expect(selects.map((s) => s.dataset.camouflageBlockerId)).toEqual(['blocker-1', 'blocker-2'])
    expect(Array.from(selects[0].options).map((o) => o.textContent)).toEqual([
      "Don't block",
      'Pile 1',
      'Pile 2',
    ])

    selects[0].value = '0'
    selects[1].value = '1'

    const form = dialog.querySelector<HTMLFormElement>('#camouflage-piles-form')!
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))

    expect(emitted).toContainEqual({
      event: 'take-special-action',
      payload: { kind: 'camouflage', piles: [['blocker-1'], ['blocker-2']] },
    })
    expect(dialog.open).toBe(false)
  })

  it('shows context menu actions for Leonin Arbiter and Circling Vultures and invokes callbacks', () => {
    const vultures = makeHandCard({
      id: 'vultures-1',
      name: 'Circling Vultures',
      circlingVulturesDiscardSpecialAction: true,
    })
    const arbiter = makeBattlefieldCard({ id: 'arbiter-1', name: 'Leonin Arbiter' })
    const seat1 = makeSeat(1, true, { handCards: [vultures] })
    const seat2 = makeSeat(2, false, { battlefieldCards: [arbiter] })
    const seats = [seat1, seat2]
    let turnState = makeTurnState({
      prioritySeatId: 1,
      searchLockExemptions: [
        { cardId: 'arbiter-1', cardName: 'Leonin Arbiter', controllerSeatId: 2, manaCost: { generic: 2 } },
      ],
    })

    const paySearchLockExemption = vi.fn()
    const discardCirclingVultures = vi.fn()
    const socket = {
      connected: true,
      timeout: vi.fn(() => ({ emit: vi.fn() })),
    } as unknown as CardContextMenuDeps['socket']

    const menuController = createCardContextMenuController({
      socket,
      activationDialog: { open: vi.fn(), close: vi.fn(), ask: vi.fn() } as unknown as CardContextMenuDeps['activationDialog'],
      promptDialog: { promptNumber: vi.fn(), promptText: vi.fn(), chooseOne: vi.fn(), chooseMany: vi.fn() } as unknown as CardContextMenuDeps['promptDialog'],
      libraryActions: { drawBottom: vi.fn(), startDiscover: vi.fn(), startCascade: vi.fn() } as unknown as CardContextMenuDeps['libraryActions'],
      getSeats: () => seats,
      getTurnState: () => turnState,
      ownedSeat: () => seat1,
      getSelectedBattlefieldCardIds: () => new Set<string>(),
      getSeatDisplayName: (seat) => seat.playerName ?? `Seat ${seat.id}`,
      showTableNotice: vi.fn(),
      getCardActionIds: (cardId) => (cardId ? [cardId] : []),
      getActionBattlefieldCards: () => [],
      emitCardAction: vi.fn(),
      openRulesCastDialog: vi.fn(),
      playLand: vi.fn(),
      requestLandManaChoice: vi.fn(),
      getLandManaAbilityChoices: () => [],
      getLandManaAbilityLabel: () => 'Tap',
      openRegenerateCostDialog: vi.fn(),
      openEquipCostDialog: vi.fn(),
      activateKeywordAbility: vi.fn(),
      openKeywordAbilityTargetDialog: vi.fn(),
      openSpecializeAbilityDialog: vi.fn(),
      openCrewAbilityDialog: vi.fn(),
      openCraftAbilityDialog: vi.fn(),
      runLandActivation: vi.fn(async () => {}),
      getLandActivatedAbilityLabel: () => 'Activate',
      getKeywordAbilityManaCost: () => undefined,
      openCombatChoice: vi.fn(),
      openLibrarySearch: vi.fn(),
      moveCardToLibrary: vi.fn(async () => {}),
      sortOwnedHandByManaValue: vi.fn(async () => {}),
      paySearchLockExemption,
      discardCirclingVultures,
    })

    const trigger = document.createElement('button')
    document.body.append(trigger)

    // 1) Battlefield context menu on opponent's Leonin Arbiter
    menuController.openCardContextMenu(new MouseEvent('contextmenu'), trigger, 'arbiter-1', { showBattlefield: true })
    const arbiterItem = document.querySelector<HTMLButtonElement>('[data-card-menu-action="pay-search-lock-exemption"]')
    expect(arbiterItem).not.toBeNull()
    expect(arbiterItem?.textContent).toBe('Pay {2}: Ignore Search Lock')
    arbiterItem?.click()
    expect(paySearchLockExemption).toHaveBeenCalledWith('arbiter-1', 'Leonin Arbiter')

    // 2) Hand context menu on Circling Vultures with priority
    menuController.openCardContextMenu(new MouseEvent('contextmenu'), trigger, 'vultures-1', { showBattlefield: false })
    const vulturesItem = document.querySelector<HTMLButtonElement>('[data-card-menu-action="discard-circling-vultures"]')
    expect(vulturesItem).not.toBeNull()
    expect(vulturesItem?.textContent).toBe('Discard (Special Action)')
    vulturesItem?.click()
    expect(discardCirclingVultures).toHaveBeenCalledWith('vultures-1')

    // 3) Circling Vultures hidden and Leonin Arbiter disabled when player does not hold priority
    turnState = makeTurnState({
      prioritySeatId: 2,
      searchLockExemptions: [
        { cardId: 'arbiter-1', cardName: 'Leonin Arbiter', controllerSeatId: 2, manaCost: { generic: 2 } },
      ],
    })
    menuController.openCardContextMenu(new MouseEvent('contextmenu'), trigger, 'vultures-1', { showBattlefield: false })
    expect(document.querySelector('[data-card-menu-action="discard-circling-vultures"]')).toBeNull()

    menuController.openCardContextMenu(new MouseEvent('contextmenu'), trigger, 'arbiter-1', { showBattlefield: true })
    const arbiterNoPriority = document.querySelector<HTMLButtonElement>('[data-card-menu-action="pay-search-lock-exemption"]')
    expect(arbiterNoPriority).not.toBeNull()
    expect(arbiterNoPriority?.disabled).toBe(true)

    // 4) Leonin Arbiter disabled when a pending choice is open even with priority
    turnState = makeTurnState({
      prioritySeatId: 1,
      searchLockExemptions: [
        { cardId: 'arbiter-1', cardName: 'Leonin Arbiter', controllerSeatId: 2, manaCost: { generic: 2 } },
      ],
    })
    seat1.pendingRulesChoice = { id: 'choice-open', chooserSeatId: 1, decision: { type: 'confirm', label: 'Wait' } } as unknown as SeatSnapshot['pendingRulesChoice']
    menuController.openCardContextMenu(new MouseEvent('contextmenu'), trigger, 'arbiter-1', { showBattlefield: true })
    const arbiterWithPending = document.querySelector<HTMLButtonElement>('[data-card-menu-action="pay-search-lock-exemption"]')
    expect(arbiterWithPending).not.toBeNull()
    expect(arbiterWithPending?.disabled).toBe(true)
  })
})

describe('server/engine/decisions.mjs mustCast castOffer validation', () => {
  it('allows declining mustCast castOffer for modal spells with mode-level targets', () => {
    const decision = {
      type: 'castOffer',
      mustCast: true,
      options: [
        {
          id: 'modal-1',
          name: 'Charm',
          free: true,
          spellCard: {
            rulesSpell: {
              modes: [{ label: 'Destroy target artifact', targetKind: 'artifact' }],
            },
          },
        },
      ],
    }
    expect(parseAnswer(decision, { value: 'decline' })).toEqual({
      answer: { type: 'castOffer', cardId: null },
    })
  })

  it('allows declining mustCast castOffer for spells with targetGroups, additionalCosts, or uncastable subfaces', () => {
    const withTargetGroups = {
      type: 'castOffer',
      mustCast: true,
      options: [{ id: 's1', name: 'Twin Bolt', free: true, spellCard: { rulesSpell: { targetGroups: [{ min: 1, max: 1 }] } } }],
    }
    const withAdditionalCost = {
      type: 'castOffer',
      mustCast: true,
      options: [{ id: 's2', name: 'Village Rites', free: true, spellCard: { rulesSpell: { additionalCosts: [{ kind: 'sacrifice' }] } } }],
    }
    const withModalBackFace = {
      type: 'castOffer',
      mustCast: true,
      options: [{ id: 's3', name: 'MDFC', free: true, spellCard: { rulesSpell: { modalBackFace: { targetKind: 'creature' } } } }],
    }
    expect(parseAnswer(withTargetGroups, { value: 'decline' })).toEqual({ answer: { type: 'castOffer', cardId: null } })
    expect(parseAnswer(withAdditionalCost, { value: 'decline' })).toEqual({ answer: { type: 'castOffer', cardId: null } })
    expect(parseAnswer(withModalBackFace, { value: 'decline' })).toEqual({ answer: { type: 'castOffer', cardId: null } })
  })

  it('still rejects declining mustCast castOffer for a free targetless spell with no additional costs', () => {
    const decision = {
      type: 'castOffer',
      mustCast: true,
      options: [
        {
          id: 'divination-1',
          name: 'Divination',
          free: true,
          spellCard: { rulesSpell: {} },
        },
      ],
    }
    expect(parseAnswer(decision, { value: 'decline' })).toEqual({
      error: 'You must cast this spell.',
    })
  })
})
