// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import {
  computeManaShortfall,
  getLandManaAbilityChoices,
  hasCardSubtype,
  isLandManaOptionAvailable,
  mergeUsableRestrictedMana,
  planAutoTap,
} from '../shared/auto-tap.ts'
import { getRingStatus } from '../shared/ring-status.ts'
import { createLandEntryDialog } from '../src/features/land-entry-dialog.ts'
import { tryAutoTapForManaCost } from '../src/features/action-declaration-pipeline.ts'
import { createEffectDecisionControls } from '../src/features/decision-renderers.ts'
import { populateSpellCastCostControls } from '../src/features/spell-cast-cost-controls.ts'
import { createBattlefieldRenderer } from '../src/ui/battlefield-renderer.ts'
import { createCardInspectDialog } from '../src/ui/card-inspect.ts'
import { createPaymentDialogs } from '../src/ui/auto-tap-dialog.ts'
import { createTableSocketSync } from '../src/services/table-socket-sync.ts'
import type { BattlefieldCard, SeatSnapshot, TurnState, ZoneCardSnapshot } from '../src/models.ts'

function makeSeat(overrides: Partial<SeatSnapshot> = {}): SeatSnapshot {
  return {
    id: 1,
    occupied: true,
    isMine: true,
    playerName: 'Alice',
    lifeTotal: 40,
    deckCount: 60,
    handCount: 0,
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
    commanderCard: null,
    partnerCommanderCard: null,
    companionCard: null,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    commanderDamage: {},
    ...overrides,
  } as SeatSnapshot
}

function makeTurnState(overrides: Partial<TurnState> = {}): TurnState {
  return {
    rulesEnabled: true,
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

function patchDialogMethods(dialog: HTMLDialogElement): { showModal: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> } {
  let isOpen = false
  Object.defineProperty(dialog, 'open', {
    configurable: true,
    get: () => isOpen,
    set: (v: boolean) => { isOpen = Boolean(v) },
  })
  const showModal = vi.fn(() => { isOpen = true })
  const close = vi.fn(() => {
    if (!isOpen) return
    isOpen = false
    dialog.dispatchEvent(new Event('close'))
  })
  dialog.showModal = showModal as unknown as () => void
  dialog.show = vi.fn(() => { isOpen = true }) as unknown as () => void
  dialog.close = close as unknown as () => void
  return { showModal, close }
}

describe('Remediation D — Frontend Gameplay, Auto-Tap & UI Fixes', () => {
  it('1. preserves sourceZone and baseChoices (faceIndex) across land-entry choice dialog submit & decline', async () => {
    document.body.innerHTML = `
      <dialog id="land-entry-choice-dialog">
        <h2 id="land-entry-choice-title"></h2>
        <label id="land-entry-choice-label" for="land-entry-choice-select"></label>
        <form id="land-entry-choice-form">
          <select id="land-entry-choice-select"></select>
          <output id="land-entry-choice-status"></output>
          <button type="button" id="land-entry-choice-close"></button>
          <button type="button" id="land-entry-choice-cancel"></button>
          <button type="button" id="land-entry-choice-decline"></button>
          <button type="submit" id="land-entry-choice-submit"></button>
        </form>
      </dialog>
    `
    const dialog = document.querySelector<HTMLDialogElement>('#land-entry-choice-dialog')!
    patchDialogMethods(dialog)

    const onPlayLand = vi.fn()
    const promptDialog = {
      confirm: vi.fn(async () => true),
      chooseOne: vi.fn(async () => 0),
      chooseMany: vi.fn(async () => []),
      promptText: vi.fn(async () => null),
      promptNumber: vi.fn(async () => null),
    }

    const landDialog = createLandEntryDialog({
      doc: document,
      promptDialog: promptDialog as any,
      isConnected: () => true,
      showTableNotice: vi.fn(),
      onCastSpellFace: vi.fn(),
      onPlayLand,
    })

    const mdfcRevealLand = {
      id: 'mdfc-1',
      name: 'Spell // Reveal Land',
      type_line: 'Instant // Land',
      imageUrl: '/front.jpg',
      landFaceIndex: 1,
      rulesSpell: { manaCost: { blue: 1 } },
      card_faces: [{ name: 'Spell' }, { name: 'Reveal Land' }],
      landEntryChoice: { kind: 'revealOrTapped', subtypes: ['Island'] },
    } as unknown as ZoneCardSnapshot

    const islandInHand = {
      id: 'island-1',
      name: 'Island',
      type_line: 'Basic Land — Island',
      imageUrl: '/island.jpg',
    } as unknown as ZoneCardSnapshot

    const seat = makeSeat({ handCards: [islandInHand], graveyardCards: [mdfcRevealLand] })

    const res = await landDialog.resolveLandEntryChoices({
      cardId: 'mdfc-1',
      card: mdfcRevealLand,
      choices: {},
      sourceZone: 'graveyard',
      seat,
      tableSeats: [seat],
      turnState: makeTurnState(),
    })

    // Returned null because dialog opened for reveal choice
    expect(res).toBeNull()
    expect(dialog.open).toBe(true)

    // Submit the reveal choice — should forward sourceZone='graveyard' and faceIndex=1
    const select = document.querySelector<HTMLSelectElement>('#land-entry-choice-select')!
    select.value = 'island-1'
    document.querySelector<HTMLFormElement>('#land-entry-choice-form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))

    expect(onPlayLand).toHaveBeenCalledWith(
      'mdfc-1',
      { faceIndex: 1, revealCardId: 'island-1' },
      'graveyard',
    )

    // Now test decline path from libraryTop
    onPlayLand.mockClear()
    await landDialog.resolveLandEntryChoices({
      cardId: 'mdfc-1',
      card: mdfcRevealLand,
      choices: {},
      sourceZone: 'libraryTop',
      seat,
      tableSeats: [seat],
      turnState: makeTurnState(),
    })
    document.querySelector<HTMLButtonElement>('#land-entry-choice-decline')!.click()
    expect(onPlayLand).toHaveBeenCalledWith(
      'mdfc-1',
      { faceIndex: 1, revealCardId: null },
      'libraryTop',
    )
  })

  it('2. shared auto-tap handles Changeling, requiresLandCount, requiresSubtypes, chargeCountersAtLeast, restrictedManaCounters & snow mana', () => {
    // Changeling support (face-up vs face-down)
    expect(hasCardSubtype({ type_line: 'Creature — Shapeshifter', keywords: ['Changeling'] }, 'Elf')).toBe(true)
    expect(hasCardSubtype({ type_line: 'Creature — Shapeshifter', keywords: ['Changeling'], isMorphedFaceDown: true }, 'Elf')).toBe(false)
    expect(hasCardSubtype({ type_line: 'Basic Land — Forest' }, 'Forest')).toBe(true)

    // getLandManaAbilityChoices fallback
    expect(getLandManaAbilityChoices({ basicLandManaColor: 'green' })).toEqual([{ colors: ['green'] }])

    const seat = makeSeat({
      battlefieldCards: [
        { id: 'l1', name: 'Storage Land', type_line: 'Land', chargeCounters: 1 } as BattlefieldCard,
        { id: 'c1', name: 'Changeling Outcast', type_line: 'Creature — Shapeshifter', keywords: ['Changeling'] } as BattlefieldCard,
      ],
    })
    expect(isLandManaOptionAvailable([seat], 'l1', { colors: ['green'], requiresLandCount: 2 })).toBe(false)
    expect(isLandManaOptionAvailable([seat], 'l1', { colors: ['green'], requiresLandCount: 1 })).toBe(true)
    expect(isLandManaOptionAvailable([seat], 'l1', { colors: ['green'], requiresSubtypes: ['Dragon'] })).toBe(true)
    expect(isLandManaOptionAvailable([seat], 'l1', { colors: ['green'], activationCondition: { type: 'chargeCountersAtLeast', minimum: 2 } })).toBe(false)
    expect(isLandManaOptionAvailable([seat], 'l1', { colors: ['green'], activationCondition: { type: 'chargeCountersAtLeast', minimum: 1 } })).toBe(true)

    // Restricted mana counters (e.g. Powerstone / Cavern of Souls) prevent over-tapping
    const usable = mergeUsableRestrictedMana({}, { artifact: { colorless: 2 } }, ['artifact'])
    expect(usable.colorless).toBe(2)

    const shortfallWithRestricted = computeManaShortfall(
      { red: 0, colorless: 0 },
      { generic: 2, red: 1 },
      { usableRestrictedMana: usable },
    )
    expect(shortfallWithRestricted).toEqual({ red: 1 })

    // Snow mana shortfall & auto-tap
    const snowShortfallCovered = computeManaShortfall(
      { green: 1 },
      { snow: 1, generic: 1 },
      { snowManaCounters: { green: 1 } },
    )
    expect(snowShortfallCovered).toEqual({ generic: 1 })

    const snowSources = [
      {
        cardId: 'sf1',
        name: 'Snow-Covered Forest',
        imageUrl: '',
        isBasicLand: true,
        isLand: true,
        isSnow: true,
        options: [{ manaOptionIndex: 0, colors: ['green' as const], label: '{G}' }],
        signature: 'S:green',
      },
    ]
    const snowPlan = planAutoTap({}, snowSources, { snow: 1 })
    expect(snowPlan.status).toBe('unambiguous')

    // tryAutoTapForManaCost uses seat.restrictedManaCounters so it only taps 1 Mountain instead of 3
    const emitted: unknown[] = []
    const mockSocket = {
      timeout: () => ({
        emit: (_event: string, payload: unknown, cb: (err: Error | null, res: { ok: boolean }) => void) => {
          emitted.push(payload)
          cb(null, { ok: true })
        },
      }),
    } as any
    const seatWithPowerstone = makeSeat({
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      restrictedManaCounters: { artifact: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } },
      battlefieldCards: [
        { id: 'm1', name: 'Mountain', type_line: 'Basic Land — Mountain', basicLandManaColor: 'red', rotation: 0 } as BattlefieldCard,
        { id: 'm2', name: 'Mountain', type_line: 'Basic Land — Mountain', basicLandManaColor: 'red', rotation: 0 } as BattlefieldCard,
        { id: 'm3', name: 'Mountain', type_line: 'Basic Land — Mountain', basicLandManaColor: 'red', rotation: 0 } as BattlefieldCard,
      ],
    })
    const tapped = tryAutoTapForManaCost({
      socket: mockSocket,
      currentSeat: seatWithPowerstone,
      response: {
        ok: false,
        neededManaCost: { generic: 2, red: 1 },
        applicableSpellRestrictions: ['artifact'],
      },
      actionName: 'Artifact Spell',
      autoTapDialog: { open: vi.fn() } as any,
      getLandManaAbilityChoices: (card) => getLandManaAbilityChoices(card),
      isLandManaOptionAvailable: () => true,
      onError: vi.fn(),
      onPausedForChoice: vi.fn(),
      onTapped: vi.fn(),
    })
    expect(tapped).toBe(true)
    expect(emitted).toHaveLength(1)
  })

  it('3. battlefield renderer uses flex/wrap rail for keyword counters and skips 0-count counters', () => {
    document.body.innerHTML = `<div class="player-panel" data-player-id="1"><div data-battlefield="1"></div></div>`
    const seat = makeSeat({
      battlefieldCards: [
        {
          id: 'perm-1',
          name: 'Relic',
          type_line: 'Artifact',
          imageUrl: '/relic.jpg',
          x: 20,
          y: 20,
          fadeCounters: 0,
          chargeCounters: 3,
          indestructibleCounters: 1,
        } as BattlefieldCard,
      ],
    })
    const renderer = createBattlefieldRenderer({
      socket: { connected: true } as any,
      store: {
        getSeats: () => [seat],
        getTurnState: () => makeTurnState(),
        ownedSeat: () => seat,
        getSelectedCardIds: () => new Set<string>(),
        setSelectedCard: vi.fn(),
        toggleCardSelection: vi.fn(),
        setDragAnchor: vi.fn(),
      } as any,
      cardPreview: { attach: vi.fn(), clearWithin: vi.fn(), getHoveredCard: () => null, refresh: vi.fn() } as any,
      setCardDragImage: vi.fn(),
      openCardContextMenu: vi.fn(),
      openDungeonRoomDialog: vi.fn(),
      adjustCardCounters: vi.fn(),
      adjustCardNumberCounter: vi.fn(),
      adjustCardPowerToughness: vi.fn(),
    })

    renderer.renderBattlefield(seat)

    const rail = document.querySelector<HTMLElement>('.card-keyword-counters-rail')
    expect(rail).not.toBeNull()
    const badges = [...rail!.querySelectorAll<HTMLElement>('.card-keyword-counter')]
    expect(badges.map((b) => b.textContent)).toEqual(['Charge 3', 'Indestructible 1'])
    // Zero fade counters must not be rendered
    expect(badges.some((b) => b.textContent?.includes('Fade'))).toBe(false)
    // No hardcoded inline `style.left`
    for (const badge of badges) {
      expect(badge.style.left).toBe('')
    }
  })

  it('4. spell-cast-cost-controls shows "Ravenous X " only for Ravenous spells and "X " otherwise', () => {
    const container = document.createElement('div')
    const seat = makeSeat()
    const ctx = {
      shell: { optionsContainer: container },
      getSeats: () => [seat],
      getTurnState: () => makeTurnState(),
      ownedSeat: () => seat,
      getActiveCastSourceZone: () => 'hand',
      setCostPartList: vi.fn(),
      getSeatDisplayName: (s: { playerName?: string | null; id: number }) => s.playerName ?? `Seat ${s.id}`,
    } as any

    const fireball = {
      id: 'fb-1',
      name: 'Fireball',
      type_line: 'Sorcery',
      keywords: [],
      rulesSpell: { variableManaCost: true },
    } as any
    const normalControls = populateSpellCastCostControls(ctx, fireball, 'hand', undefined, {} as any)
    expect(normalControls.xValueOption?.textContent).toBe('X ')

    const ravenousCreature = {
      id: 'rav-1',
      name: 'Zoanthrope',
      type_line: 'Creature — Tyranid',
      keywords: ['Flying', 'Ravenous'],
      rulesSpell: { variableManaCost: true },
    } as any
    const ravenousControls = populateSpellCastCostControls(ctx, ravenousCreature, 'hand', undefined, {} as any)
    expect(ravenousControls.xValueOption?.textContent).toBe('Ravenous X ')
  })

  it('5. shared/ring-status.ts clamps level to 4', () => {
    const seat = { id: 1, battlefieldCards: [{ id: 'c1', name: 'Frodo' }] }
    const status = getRingStatus(seat, {
      ringLevelsBySeatId: { 1: 7 },
      ringBearerCardIdsBySeatId: { 1: 'c1' },
    })
    expect(status?.level).toBe(4)
    expect(status?.text).toBe('Ring 4/4: Frodo')
  })

  it('6. decision-renderers enforces integer and [min, max] / minEach bounds', () => {
    const onChooseNum = vi.fn()
    const [numInput, numConfirm] = createEffectDecisionControls(
      { type: 'chooseNumber', chooserSeatId: 1, prompt: 'Pick', min: 1, max: 5 },
      onChooseNum,
      false,
    ) as [HTMLInputElement, HTMLButtonElement]

    expect(numInput.step).toBe('1')
    expect(numConfirm.disabled).toBe(false)

    numInput.value = '2.5'
    numInput.dispatchEvent(new Event('input'))
    expect(numConfirm.disabled).toBe(true)

    numInput.value = '9'
    numInput.dispatchEvent(new Event('input'))
    expect(numConfirm.disabled).toBe(true)

    numInput.value = '3'
    numInput.dispatchEvent(new Event('input'))
    expect(numConfirm.disabled).toBe(false)
    numConfirm.click()
    expect(onChooseNum).toHaveBeenCalledWith({ value: '3' })

    // Distribute bounds (minEach = 1, total = 3)
    const onDist = vi.fn()
    const distControls = createEffectDecisionControls(
      {
        type: 'distribute',
        chooserSeatId: 1,
        prompt: 'Distribute 3 damage',
        total: 3,
        minEach: 1,
        options: [
          { value: 'a', label: 'A' },
          { value: 'b', label: 'B' },
        ],
      },
      onDist,
      false,
    )
    const inputs = distControls.slice(0, 2).map((row) => row.querySelector('input')!)
    const distConfirm = distControls[2] as HTMLButtonElement

    // 0 + 3 violates minEach = 1
    inputs[0].value = '0'
    inputs[1].value = '3'
    inputs[0].dispatchEvent(new Event('input'))
    expect(distConfirm.disabled).toBe(true)

    // 1.5 + 1.5 violates integer
    inputs[0].value = '1.5'
    inputs[1].value = '1.5'
    inputs[0].dispatchEvent(new Event('input'))
    expect(distConfirm.disabled).toBe(true)

    // 1 + 2 is valid
    inputs[0].value = '1'
    inputs[1].value = '2'
    inputs[0].dispatchEvent(new Event('input'))
    expect(distConfirm.disabled).toBe(false)
    distConfirm.click()
    expect(onDist).toHaveBeenCalledWith({ distribution: { a: 1, b: 2 } })
  })

  it('7. wardPaymentDialog uses showModal() with aria-modal="true" and aria-labelledby', () => {
    document.body.innerHTML = ''
    const dialogs = createPaymentDialogs({
      socket: { connected: true, timeout: vi.fn() } as any,
      showTableNotice: vi.fn(),
    })
    const wardDialog = document.querySelector<HTMLDialogElement>('dialog.rules-cast-dialog')!
    const { showModal } = patchDialogMethods(wardDialog)

    expect(wardDialog.getAttribute('aria-modal')).toBe('true')
    expect(wardDialog.getAttribute('aria-labelledby')).toBe('ward-payment-title')

    const seat = makeSeat({ manaCounters: { white: 0, blue: 0, black: 0, red: 2, green: 0, colorless: 0 } })
    dialogs.sync(
      makeTurnState({
        pendingWardPayment: { payerSeatId: 1, amount: 2, targetStackObjectId: 'st-1' } as any,
        stack: [{ id: 'st-1', label: 'Lightning Bolt', controllerSeatId: 1, kind: 'spell' }] as any,
      }),
      seat,
    )
    expect(showModal).toHaveBeenCalledTimes(1)
    // Second sync while open does not throw / call showModal again
    dialogs.sync(
      makeTurnState({
        pendingWardPayment: { payerSeatId: 1, amount: 2, targetStackObjectId: 'st-1' } as any,
        stack: [{ id: 'st-1', label: 'Lightning Bolt', controllerSeatId: 1, kind: 'spell' }] as any,
      }),
      seat,
    )
    expect(showModal).toHaveBeenCalledTimes(1)
  })

  it('8. card-inspect supports transformed permanent Flip button and missing zones', () => {
    document.body.innerHTML = `
      <dialog id="card-inspect-dialog">
        <h2 id="card-inspect-title"></h2>
        <button id="card-inspect-close"></button>
        <button id="card-inspect-back"></button>
        <button id="card-inspect-flip"></button>
        <button id="card-inspect-ask-judge"></button>
        <img id="card-inspect-image" />
        <div id="card-inspect-details"></div>
      </dialog>
    `
    const dialog = document.querySelector<HTMLDialogElement>('#card-inspect-dialog')!
    patchDialogMethods(dialog)

    const seat = makeSeat({
      battlefieldCards: [
        {
          id: 'dfc-1',
          name: 'Delver of Secrets',
          type_line: 'Creature — Human Insect',
          imageUrl: 'https://example.test/front.jpg',
          backImageUrl: 'https://example.test/back.jpg',
          isTransformed: true,
        } as BattlefieldCard,
      ],
      phasedOutCards: [
        { id: 'po-1', name: 'Phased Permanent', type_line: 'Creature', imageUrl: '/po.jpg' } as BattlefieldCard,
      ],
      libraryTopCard: { id: 'lt-1', name: 'Top Card', type_line: 'Instant', imageUrl: '/lt.jpg' } as ZoneCardSnapshot,
      sideboardCards: [
        { id: 'sb-1', name: 'Wish Target', type_line: 'Sorcery', imageUrl: '/sb.jpg' } as ZoneCardSnapshot,
      ],
      attractionPile: [
        { id: 'at-1', name: 'Ferris Wheel', type_line: 'Artifact — Attraction', imageUrl: '/at.jpg' } as ZoneCardSnapshot,
      ],
    })

    const inspect = createCardInspectDialog({
      getSeats: () => [seat],
      getTurnState: () => makeTurnState(),
      getSeatDisplayName: (s) => s.playerName ?? `Seat ${s.id}`,
    })

    // Transformed DFC shows back face initially with visible Flip button to show front face
    expect(inspect.openByCardId('dfc-1')).toBe(true)
    const img = document.querySelector<HTMLImageElement>('#card-inspect-image')!
    const flipBtn = document.querySelector<HTMLButtonElement>('#card-inspect-flip')!
    expect(flipBtn.hidden).toBe(false)
    expect(flipBtn.textContent).toBe('Show front face')
    expect(img.src).toContain('back.jpg')

    flipBtn.click()
    expect(flipBtn.textContent).toBe('Show back face')
    expect(img.src).toContain('front.jpg')

    // Missing zones are all inspectable
    expect(inspect.openByCardId('po-1')).toBe(true)
    expect(document.querySelector('#card-inspect-title')!.textContent).toBe('Phased Permanent')
    expect(inspect.openByCardId('lt-1')).toBe(true)
    expect(document.querySelector('#card-inspect-title')!.textContent).toBe('Top Card')
    expect(inspect.openByCardId('sb-1')).toBe(true)
    expect(document.querySelector('#card-inspect-title')!.textContent).toBe('Wish Target')
    expect(inspect.openByCardId('at-1')).toBe(true)
    expect(document.querySelector('#card-inspect-title')!.textContent).toBe('Ferris Wheel')
  })

  it('9. table-socket-sync coalesces back-to-back table-state + turn-state atomically', async () => {
    const listeners = new Map<string, (...args: unknown[]) => void>()
    const mockSocket = {
      connected: true,
      on: (event: string, fn: (...args: unknown[]) => void) => listeners.set(event, fn),
      off: (event: string) => listeners.delete(event),
    } as any

    let currentSeats: SeatSnapshot[] = []
    let currentTurnState: TurnState = makeTurnState({ stack: [{ id: 's1', label: 'Bolt', controllerSeatId: 1, kind: 'spell' }] as any })
    const store = {
      getSeats: () => currentSeats,
      setSeats: (s: SeatSnapshot[]) => { currentSeats = s },
      getTurnState: () => currentTurnState,
      setTurnState: (t: TurnState) => { currentTurnState = t },
      ownedSeat: () => currentSeats.find((s) => s.isMine),
      setCopiedCard: vi.fn(),
      setSelectedCard: vi.fn(),
    } as any

    const seenStacksDuringTableRender: number[] = []
    const onRenderTable = vi.fn((seats: SeatSnapshot[]) => {
      store.setSeats(seats)
      seenStacksDuringTableRender.push(store.getTurnState().stack?.length ?? 0)
    })
    const onRenderPlanechaseAndSubgameHud = vi.fn()

    const sync = createTableSocketSync({
      socket: mockSocket,
      store,
      connectionDot: document.createElement('span'),
      connectionLabel: document.createElement('span'),
      frontendVersionLabel: document.createElement('span'),
      backendVersionLabel: document.createElement('span'),
      tableNotice: document.createElement('output'),
      deckActionStatus: document.createElement('output'),
      showTableNotice: vi.fn(),
      onRenderTable,
      onRenderTurnIndicator: vi.fn(),
      onRenderBattlefield: vi.fn(),
      onRenderHand: vi.fn(),
      onRenderSideboard: vi.fn(),
      onUpdateLibraryControls: vi.fn(),
      onRenderPlanechaseAndSubgameHud,
      onRenderGameLog: vi.fn(),
      onAppendGameLogEntry: vi.fn(),
      onClearGameLog: vi.fn(),
      onRenderZoneViewers: vi.fn(),
      onRemoveLibrarySearchCard: vi.fn(),
      zoneAnimator: { captureBeforeRender: vi.fn(), animateAfterRender: vi.fn(), reset: vi.fn() },
      judgeDrawer: { setStatus: vi.fn(), setPublicHistory: vi.fn(), addPublicEntry: vi.fn(), clearPublicHistory: vi.fn(), resetAll: vi.fn() },
    })

    // Fire table-state and turn-state back-to-back in the same tick
    listeners.get('table-state')!([makeSeat()])
    listeners.get('turn-state')!(makeTurnState({ stack: [] }))

    await Promise.resolve()

    // Rendered ONCE with the updated turnState (stack already empty — no torn state!)
    expect(onRenderTable).toHaveBeenCalledTimes(1)
    expect(seenStacksDuringTableRender).toEqual([0])

    // Turn-state-only update invokes onRenderPlanechaseAndSubgameHud once
    listeners.get('turn-state')!(makeTurnState({ turnNumber: 3, stack: [] }))
    await Promise.resolve()
    expect(onRenderPlanechaseAndSubgameHud).toHaveBeenCalledTimes(1)

    sync.destroy()
  })

  it('10. battlefield-renderer & card-inspect render Face-down badge and private peek identity for faceDownIdentityVisible cards', () => {
    document.body.innerHTML = `<div class="player-panel" data-player-id="1"><div data-battlefield="1"></div></div>`
    const peekCard: BattlefieldCard = {
      id: 'fd-peek-1',
      name: 'Face-down creature',
      type_line: 'Creature',
      scryfall_uri: '',
      imageUrl: '/card-back.webp',
      isFlipped: true,
      faceDownIdentityVisible: true,
      isCloakedFaceDown: true,
      power: '2',
      toughness: '2',
      derivedPower: 3,
      derivedToughness: 3,
      keywords: ['Ward'],
      peekName: 'Aurelia, the Warleader',
      peekImageUrl: '/aurelia.jpg',
      peekManaCost: '{2}{R}{R}{W}{W}',
      peekTypeLine: 'Legendary Creature — Angel',
      peekOracleText: 'Flying, vigilance, haste',
      x: 30,
      y: 40,
    }
    const seat = makeSeat({ battlefieldCards: [peekCard] })
    const turnState = makeTurnState({ rulesEnabled: true })
    const attachSpy = vi.fn()
    const renderer = createBattlefieldRenderer({
      socket: { connected: true } as any,
      store: {
        getSeats: () => [seat],
        getTurnState: () => turnState,
        ownedSeat: () => seat,
        getSelectedCardIds: () => new Set<string>(),
        setSelectedCard: vi.fn(),
        toggleSelectedCard: vi.fn(),
      } as any,
      cardPreview: { attach: attachSpy, clearWithin: vi.fn(), getHoveredCard: () => null, setHoveredCard: vi.fn() } as any,
      setCardDragImage: vi.fn(),
      openCardContextMenu: vi.fn(),
      openDungeonRoomDialog: vi.fn(),
      adjustCardCounters: vi.fn(),
      adjustCardNumberCounter: vi.fn(),
      adjustCardPowerToughness: vi.fn(),
    })

    renderer.renderBattlefield(seat)

    const cardBtn = document.querySelector<HTMLButtonElement>('.face-up-card')!
    expect(cardBtn.classList.contains('is-face-down-peek')).toBe(true)
    const badge = cardBtn.querySelector<HTMLElement>('.card-face-down-badge')
    expect(badge).not.toBeNull()
    expect(badge!.textContent).toBe('Face-down')
    const img = cardBtn.querySelector<HTMLImageElement>('img')!
    expect(img.getAttribute('src')).toBe('/aurelia.jpg')
    expect(img.alt).toContain('Aurelia, the Warleader')
    expect(cardBtn.querySelector('.card-pt-controls')?.textContent).toBe('3/3')

    // Verify card-inspect data returned by preview callback includes peek details & runtime 3/3 Creature
    const inspectFn = attachSpy.mock.calls[0]?.[3] as (() => any) | undefined
    expect(typeof inspectFn).toBe('function')
    const inspectData = inspectFn!()
    expect(inspectData.isFaceDownPeek).toBe(true)
    expect(inspectData.currentTypeLine).toBe('Creature')
    expect(inspectData.currentPt).toBe('3/3')
    expect(inspectData.peekName).toBe('Aurelia, the Warleader')
    expect(inspectData.peekTypeLine).toBe('Legendary Creature — Angel')
    expect(inspectData.peekOracleText).toBe('Flying, vigilance, haste')
    expect(inspectData.imageUrl).toBe('/aurelia.jpg')
  })
})
