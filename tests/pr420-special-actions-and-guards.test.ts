// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderAppShell } from '../src/app-shell.ts'
import { createSpecialActionsController } from '../src/features/special-actions-controller.ts'
import { createAutoTapDialogController } from '../src/ui/auto-tap-dialog.ts'
import { createHandAndZonesRenderer } from '../src/ui/hand-and-zones-renderer.ts'
import type {
  HandCard,
  SeatSnapshot,
  TurnState,
} from '../src/models.ts'
import { assignCamouflagePiles, declareBlocker } from '../server/combat-rules/declare-blockers.mjs'
import { advanceCombatStep } from '../server/combat-rules/phase-transitions.mjs'
import {
  activateCamouflageThisTurn,
  getCamouflagePendingDefenderSeatIds,
  isCamouflageActiveThisTurn,
} from '../server/engine/domains/zone-statics-and-locks.mjs'
import { sanitizeRulesRuntimeState } from '../server/engine/rules-runtime.mjs'
import { hydrateSavedTurnState } from '../server/table/turn-state-persistence.mjs'
import {
  activateGuardianAngelAction,
  activateKeywordAbility,
  activateLandAbility,
  discardCirclingVultures,
  payQuenchableFireUpkeep,
  paySearchLockExemption,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { findKeywordAbilityCard } from '../server/rules-casting/client-cast.mjs'
import { registerManualSandboxHandlers } from '../server/app/sockets/manual-sandbox-handlers.mjs'
import { createContinuation, runContinuation } from '../server/engine/interpreter.mjs'
import { loadCommanderCardMap } from './support/game-fixtures.ts'

const cardMap = await loadCommanderCardMap([
  'Grizzly Bears',
  'Hill Giant',
  'Serra Angel',
  'Leonin Arbiter',
  'Circling Vultures',
  'Staff of Domination',
  'Sword of Feast and Famine',
  "Yuriko, the Tiger's Shadow",
])

function cardByName(name: string, id: string, ownerSeatId = 1): any {
  const entry = cardMap.get(name) ?? cardMap.get(name.toLowerCase())
  if (!entry) throw new Error(`Card not found in catalog: ${name}`)
  return {
    ...structuredClone(entry),
    id,
    ownerSeatId,
    x: 0.5,
    y: 0.5,
    rotation: 0,
    isFlipped: false,
    enteredTurnNumber: 1,
  }
}

function makeServerSeat(id: number, overrides: Record<string, any> = {}): any {
  return {
    id,
    playerName: `Player ${id}`,
    resumeToken: `tok-${id}`,
    isEliminated: false,
    lifeTotal: 40,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    restrictedManaCounters: {},
    snowManaCounters: {},
    handCards: [],
    handCount: 0,
    battlefieldCards: [],
    battlefieldCount: 0,
    graveyardCards: [],
    graveyardCount: 0,
    exileCards: [],
    exileCount: 0,
    mainDeck: [],
    deckCount: 0,
    commanderCard: null,
    partnerCommanderCard: null,
    companionCard: null,
    commanderCount: 0,
    partnerCount: 0,
    ...overrides,
  }
}

function makeServerTurnState(overrides: Record<string, any> = {}): any {
  return {
    turnNumber: 2,
    activeSeatId: 1,
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    rulesEnabled: true,
    gameStarted: true,
    mulliganWindowOpen: false,
    step: 'precombatMain',
    stack: [],
    attackers: [],
    blockers: [],
    continuousEffects: [],
    replacementEffects: [],
    nextEffectTimestamp: 1,
    gameOver: false,
    winnerSeatId: null,
    ...overrides,
  }
}

function makeUiSeat(id: number, isMine: boolean, overrides: Partial<SeatSnapshot> = {}): SeatSnapshot {
  return {
    id,
    playerName: `Player ${id}`,
    isMine,
    occupied: true,
    isEliminated: false,
    isAi: false,
    lifeTotal: 40,
    poisonCounters: 0,
    energyCounters: 0,
    radCounters: 0,
    experienceCounters: 0,
    ticketCounters: 0,
    commanderTax: 0,
    commanderCount: 0,
    partnerCount: 0,
    commanderDamage: {},
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    handCount: 0,
    handCards: [],
    deckCount: 0,
    battlefieldCards: [],
    graveyardCount: 0,
    graveyardCards: [],
    exileCount: 0,
    exileCards: [],
    commanderCard: null,
    partnerCommanderCard: null,
    companionCard: null,
    hasDeck: true,
    deckName: 'Test Deck',
    mulliganCount: 0,
    mulliganReady: true,
    ...overrides,
  } as unknown as SeatSnapshot
}

function makeUiTurnState(overrides: Partial<TurnState> = {}): TurnState {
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

function makeHandCard(overrides: Partial<HandCard> & { id: string; name: string }): HandCard {
  return {
    scryfall_uri: `https://scryfall.com/card/${overrides.id}`,
    imageUrl: `https://cards.scryfall.io/normal/${overrides.id}.jpg`,
    mana_cost: '{1}',
    cmc: 1,
    type_line: 'Creature — Bear',
    ...overrides,
  }
}

describe('PR #420 Item 2.4: Camouflage multi-defender, post-pile guard, and persistence', () => {
  it('supports 3-player multi-defender piles, rejects duplicate submission and post-pile declareBlocker before finalization, and persists/clears cleanly', () => {
    const seats = [makeServerSeat(1), makeServerSeat(2), makeServerSeat(3)]
    const atk1 = cardByName('Grizzly Bears', 'atk-1', 1)
    const atk2 = cardByName('Hill Giant', 'atk-2', 1)
    const atk3 = cardByName('Grizzly Bears', 'atk-3', 1)
    const blk2 = cardByName('Serra Angel', 'blk-2', 2)
    const blk3 = cardByName('Serra Angel', 'blk-3', 3)
    seats[0].battlefieldCards.push(atk1, atk2, atk3)
    seats[1].battlefieldCards.push(blk2)
    seats[2].battlefieldCards.push(blk3)

    const turnState = makeServerTurnState({
      step: 'declareBlockers',
      attackersFinalized: true,
      blockersFinalized: false,
      attackers: [
        { cardId: atk1.id, defenderSeatId: 2 },
        { cardId: atk2.id, defenderSeatId: 2 },
        { cardId: atk3.id, defenderSeatId: 3 },
      ],
    })
    activateCamouflageThisTurn(turnState)

    expect(turnState.camouflageActiveThisTurn).toBe(true)
    expect(turnState.camouflageSubmittedDefenderSeatIds).toEqual([])
    expect(isCamouflageActiveThisTurn(turnState)).toBe(true)
    expect(getCamouflagePendingDefenderSeatIds(turnState)).toEqual([2, 3])

    // Seat 2 submits piles.
    const seat2Res: any = assignCamouflagePiles(seats, turnState, 2, [[blk2.id], []])
    expect(seat2Res.ok, seat2Res.error).toBe(true)
    expect(turnState.camouflageSubmittedDefenderSeatIds).toEqual([2])
    expect(getCamouflagePendingDefenderSeatIds(turnState)).toEqual([3])
    expect(isCamouflageActiveThisTurn(turnState)).toBe(true)

    // Seat 2 cannot submit piles a second time.
    const dupRes: any = assignCamouflagePiles(seats, turnState, 2, [[blk2.id], []])
    expect(dupRes.ok).toBe(false)
    expect(dupRes.error).toMatch(/already assigned/i)

    // Seat 2 cannot manually declare a normal blocker right after submitting piles.
    const postPileBlock: any = declareBlocker(seats, turnState, 2, blk2.id, atk1.id)
    expect(postPileBlock.ok).toBe(false)
    expect(postPileBlock.error).toMatch(/camouflage/i)

    // Persistence round-trip preserves Camouflage active state and submitted defenders.
    const sanitized = sanitizeRulesRuntimeState(JSON.parse(JSON.stringify(turnState)))
    expect(sanitized.camouflageActiveThisTurn).toBe(true)
    expect(sanitized.camouflageSubmittedDefenderSeatIds).toEqual([2])
    const hydrated = hydrateSavedTurnState(JSON.parse(JSON.stringify(turnState)), seats)
    expect(hydrated.camouflageActiveThisTurn).toBe(true)
    expect(hydrated.camouflageSubmittedDefenderSeatIds).toEqual([2])
    expect(getCamouflagePendingDefenderSeatIds(hydrated)).toEqual([3])

    // Seat 3 can still submit its own piles on the hydrated state!
    const seat3Res: any = assignCamouflagePiles(seats, hydrated, 3, [[blk3.id]])
    expect(seat3Res.ok, seat3Res.error).toBe(true)
    expect(hydrated.camouflageSubmittedDefenderSeatIds).toEqual([2, 3])
    expect(getCamouflagePendingDefenderSeatIds(hydrated)).toEqual([])

    // Once blockersFinalized is true, Camouflage is no longer active and rejects late pile assignment.
    hydrated.blockersFinalized = true
    expect(isCamouflageActiveThisTurn(hydrated)).toBe(false)
    const lateRes: any = assignCamouflagePiles(seats, hydrated, 3, [[blk3.id]])
    expect(lateRes.ok).toBe(false)
    expect(lateRes.error).toMatch(/finalized/i)

    // Advancing out of combat clears Camouflage state on turnState.
    hydrated.step = 'endOfCombat'
    const afterCombat = advanceCombatStep(seats, hydrated)
    expect(afterCombat.turnState.camouflageActiveThisTurn).toBeUndefined()
    expect(afterCombat.turnState.camouflageSubmittedDefenderSeatIds).toBeUndefined()
  })
})

describe('PR #420 Item 2.4: CR 116.2 / 116.3 special action priority, pending interactions, passedPriority clearing, and mana payment', () => {
  it('enforces priority and pending interaction guards and clears passedPrioritySeatIds on all 4 priority special actions', () => {
    const seats = [makeServerSeat(1), makeServerSeat(2)]
    const arbiter = cardByName('Leonin Arbiter', 'arbiter-1', 2)
    seats[1].battlefieldCards.push(arbiter)

    // 1. Leonin Arbiter (paySearchLockExemption)
    const tsArbiter = makeServerTurnState({ prioritySeatId: 2, passedPrioritySeatIds: [1] })
    seats[0].manaCounters.colorless = 2
    expect(paySearchLockExemption(seats, tsArbiter, 1, 'arbiter-1').ok).toBe(false)

    tsArbiter.prioritySeatId = 1
    tsArbiter.pendingWardPayment = { targetStackObjectId: 'stack-1', payerSeatId: 1, amount: 2 }
    expect(paySearchLockExemption(seats, tsArbiter, 1, 'arbiter-1').ok).toBe(false)
    delete tsArbiter.pendingWardPayment

    const arbiterOk: any = paySearchLockExemption(seats, tsArbiter, 1, 'arbiter-1')
    expect(arbiterOk.ok, arbiterOk.error).toBe(true)
    expect(tsArbiter.passedPrioritySeatIds).toEqual([])

    // 2. Quenchable Fire (payQuenchableFireUpkeep) — priority, pending interaction, passedPriority clearing, and getManaPayment
    const tsQf = makeServerTurnState({
      prioritySeatId: 1,
      passedPrioritySeatIds: [1],
      pendingPayBeforeStepEffects: [
        { id: 'qf-1', controllerSeatId: 1, payerSeatId: 2, manaCost: { blue: 1 }, paid: false },
      ],
    })
    seats[1].manaCounters.blue = 1
    expect(payQuenchableFireUpkeep(seats, tsQf, 2, 'qf-1').ok).toBe(false)

    tsQf.prioritySeatId = 2
    tsQf.pendingWardPayment = { targetStackObjectId: 'stack-1', payerSeatId: 2, amount: 1 }
    expect(payQuenchableFireUpkeep(seats, tsQf, 2, 'qf-1').ok).toBe(false)
    delete tsQf.pendingWardPayment

    // Verify getManaPayment/spendManaPayment path (including snow blue mana)
    seats[1].manaCounters.blue = 1
    seats[1].snowManaCounters = { blue: 1 }
    const qfOk: any = payQuenchableFireUpkeep(seats, tsQf, 2, 'qf-1')
    expect(qfOk.ok, qfOk.error).toBe(true)
    expect(seats[1].manaCounters.blue).toBe(0)
    expect(seats[1].snowManaCounters.blue).toBe(0)
    expect(tsQf.passedPrioritySeatIds).toEqual([])

    // 3. Guardian Angel (activateGuardianAngelAction) — pending interaction guard & passedPriority clearing
    const tsGa = makeServerTurnState({
      prioritySeatId: 1,
      passedPrioritySeatIds: [2],
      p63dGuardianAngelActions: [{ id: 'ga-1', seatId: 1, targetSeatId: 1, turnNumber: 2 }],
    })
    seats[0].manaCounters.colorless = 1
    tsGa.pendingWardPayment = { targetStackObjectId: 'stack-1', payerSeatId: 1, amount: 1 }
    expect(activateGuardianAngelAction(seats, tsGa, 1, 'ga-1').ok).toBe(false)
    delete tsGa.pendingWardPayment

    const gaOk: any = activateGuardianAngelAction(seats, tsGa, 1, 'ga-1')
    expect(gaOk.ok, gaOk.error).toBe(true)
    expect(tsGa.passedPrioritySeatIds).toEqual([])

    // 4. Circling Vultures (discardCirclingVultures) — pending interaction guard & passedPriority clearing
    const vultures = cardByName('Circling Vultures', 'cv-1', 1)
    seats[0].handCards.push(vultures)
    seats[0].handCount = 1
    const tsCv = makeServerTurnState({ prioritySeatId: 1, passedPrioritySeatIds: [2] })
    tsCv.pendingWardPayment = { targetStackObjectId: 'stack-1', payerSeatId: 1, amount: 1 }
    expect(discardCirclingVultures(seats, tsCv, 1, 'cv-1').ok).toBe(false)
    delete tsCv.pendingWardPayment

    const cvOk: any = discardCirclingVultures(seats, tsCv, 1, 'cv-1')
    expect(cvOk.ok, cvOk.error).toBe(true)
    expect(tsCv.passedPrioritySeatIds).toEqual([])
  })

  it('disables Leonin Arbiter and Quenchable Fire HUD buttons without priority or during pending interactions, and hides Camouflage after defender submits', () => {
    document.body.innerHTML = `<div id="app">${renderAppShell()}</div>`
    const seat1 = makeUiSeat(1, true)
    const seat2 = makeUiSeat(2, false)
    const seats = [seat1, seat2]
    let turnState = makeUiTurnState({
      prioritySeatId: 2,
      searchLockExemptions: [
        { cardId: 'arbiter-1', cardName: 'Leonin Arbiter', controllerSeatId: 2, manaCost: { generic: 2 } },
      ],
      pendingPayBeforeStepEffects: [
        { id: 'qf-1', label: 'Quenchable Fire', controllerSeatId: 2, payerSeatId: 1, manaCost: { blue: 1 }, paid: false },
      ],
    })
    const socket = { connected: true, timeout: vi.fn(() => ({ emit: vi.fn() })) } as any
    const controller = createSpecialActionsController({
      doc: document,
      socket,
      autoTapDialog: createAutoTapDialogController(document),
      getSeats: () => seats,
      getTurnState: () => turnState,
      ownedSeat: () => seat1,
      getSeatDisplayName: (s) => s.playerName ?? '',
      showTableNotice: vi.fn(),
      getLandManaAbilityChoices: () => [],
      isLandManaOptionAvailable: () => false,
    })

    // Without priority -> buttons disabled.
    controller.sync(turnState, seats, seat1)
    const arbiterBtn = document.querySelector<HTMLButtonElement>('[data-testid="special-action-leonin-arbiter"]')!
    const qfBtn = document.querySelector<HTMLButtonElement>('[data-testid="special-action-quenchable-fire"]')!
    expect(arbiterBtn.disabled).toBe(true)
    expect(qfBtn.disabled).toBe(true)

    // With priority but pending interaction open -> still disabled.
    turnState = makeUiTurnState({
      ...turnState,
      prioritySeatId: 1,
      pendingWardPayment: { targetStackObjectId: 'stack-1', payerSeatId: 1, amount: 2 },
    })
    controller.sync(turnState, seats, seat1)
    expect(document.querySelector<HTMLButtonElement>('[data-testid="special-action-leonin-arbiter"]')!.disabled).toBe(true)
    expect(document.querySelector<HTMLButtonElement>('[data-testid="special-action-quenchable-fire"]')!.disabled).toBe(true)

    // With priority and no pending interaction -> enabled.
    turnState = makeUiTurnState({
      ...turnState,
      prioritySeatId: 1,
      pendingWardPayment: null,
    })
    controller.sync(turnState, seats, seat1)
    expect(document.querySelector<HTMLButtonElement>('[data-testid="special-action-leonin-arbiter"]')!.disabled).toBe(false)
    expect(document.querySelector<HTMLButtonElement>('[data-testid="special-action-quenchable-fire"]')!.disabled).toBe(false)

    // Camouflage button hides once seat 1 is in camouflageSubmittedDefenderSeatIds.
    turnState = makeUiTurnState({
      step: 'declareBlockers',
      camouflageActiveThisTurn: true,
      camouflagePendingDefenderSeatIds: [1],
      camouflageSubmittedDefenderSeatIds: [],
      attackers: [{ cardId: 'atk-1', defenderSeatId: 1 }],
    })
    controller.sync(turnState, seats, seat1)
    expect(document.querySelector('[data-testid="special-action-camouflage"]')).toBeTruthy()

    turnState = {
      ...turnState,
      camouflageSubmittedDefenderSeatIds: [1],
    }
    controller.sync(turnState, seats, seat1)
    expect(document.querySelector('[data-testid="special-action-camouflage"]')).toBeNull()
    document.body.innerHTML = ''
  })
})

describe('PR #420 Item 3.1: Ability mana shortfalls include usableRestrictedMana and applicableSpellRestrictions', () => {
  it('returns usableRestrictedMana and applicableSpellRestrictions for activated permanent abilities and keyword abilities', () => {
    const seats = [makeServerSeat(1), makeServerSeat(2)]
    seats[0].restrictedManaCounters = { powerstone: { colorless: 1 } }
    const turnState = makeServerTurnState({ prioritySeatId: 1 })

    // 1. Activated permanent ability via activateLandAbility (activation-costs.mjs)
    const staff = cardByName('Staff of Domination', 'staff-1', 1)
    seats[0].battlefieldCards.push(staff)
    // Staff of Domination's 2nd ability ({2}, {T}: Gain 1 life) costs {2} so 1 Powerstone mana falls short.
    const res1: any = activateLandAbility(seats, turnState, 1, staff.id, 1)
    expect(res1.ok).toBe(false)
    expect(res1.neededManaCost).toBeTruthy()
    expect(res1.usableRestrictedMana).toMatchObject({ colorless: 1 })
    expect(res1.applicableSpellRestrictions).toContain('powerstone')

    // 2. Keyword ability via activateKeywordAbility (rules-keyword-activations/shared.mjs)
    const sword = cardByName('Sword of Feast and Famine', 'sword-1', 1)
    const bear = cardByName('Grizzly Bears', 'bear-1', 1)
    seats[0].battlefieldCards.push(sword, bear)
    const res2: any = activateKeywordAbility(seats, turnState, 1, sword.id, 'equip', bear.id)
    expect(res2.ok).toBe(false)
    expect(res2.neededManaCost).toBeTruthy()
    expect(res2.usableRestrictedMana).toMatchObject({ colorless: 1 })
    expect(res2.applicableSpellRestrictions).toContain('powerstone')
  })
})

describe('PR #420 Item 3.4: set-dungeon-room guard, Partner Commander commanderNinjutsu, dynamic .command-zone-label, and chooseObjects droppedStaleCount', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  afterEach(() => {
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  })

  it('rejects set-dungeon-room when rulesEnabled is true', () => {
    const handlers = new Map<string, (payload: any, ack: (res: any) => void) => void>()
    const socket = {
      id: 'sock-1',
      on: (event: string, fn: any) => handlers.set(event, fn),
    }
    const seats = [makeServerSeat(1)]
    let turnState = makeServerTurnState({ rulesEnabled: true })
    const broadcastTable = vi.fn()
    registerManualSandboxHandlers(socket, {
      seats,
      cardCatalog: [],
      withLocalImages: (c: any) => c,
      zoneViewers: new Map(),
      log: { recordLifeChange: vi.fn() },
      getTurnState: () => turnState,
      requireActiveSeatedPlayer: () => ({ ok: true, seat: seats[0] }),
      broadcastTable,
    })

    const handler = handlers.get('set-dungeon-room')!
    expect(handler).toBeTypeOf('function')

    let ackRes: any = null
    handler({ cardId: 'dungeon-1', roomId: 'room-1' }, (res) => { ackRes = res })
    expect(ackRes.ok).toBe(false)
    expect(ackRes.error).toMatch(/disabled while rules are enabled/i)
    expect(broadcastTable).not.toHaveBeenCalled()
  })

  it('supports Partner Commander for commanderNinjutsu lookup, activation, and resolution', () => {
    const seats = [makeServerSeat(1), makeServerSeat(2)]
    const yuriko = cardByName("Yuriko, the Tiger's Shadow", 'yuriko-partner', 1)
    const attacker = cardByName('Grizzly Bears', 'bear-atk', 1)
    seats[0].partnerCommanderCard = yuriko
    seats[0].battlefieldCards.push(attacker)
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.black = 1

    const turnState = makeServerTurnState({
      step: 'declareBlockers',
      attackersFinalized: true,
      blockersFinalized: true,
      prioritySeatId: 1,
      attackers: [{ cardId: attacker.id, defenderSeatId: 2 }],
      blockers: [],
    })

    const found = findKeywordAbilityCard(seats, turnState, seats[0], 'commanderNinjutsu', yuriko.id)
    expect(found.zone).toBe('commander')
    expect(found.card?.id).toBe(yuriko.id)

    const activated: any = activateKeywordAbility(seats, turnState, 1, yuriko.id, 'commanderNinjutsu', attacker.id)
    expect(activated.ok, activated.error).toBe(true)

    const resolved: any = resolveTopOfStack(seats, turnState)
    expect(resolved.ok, resolved.error).toBe(true)
    expect(seats[0].partnerCommanderCard).toBeNull()
    expect(seats[0].battlefieldCards.some((c: any) => c.id === yuriko.id)).toBe(true)
  })

  it('dynamically updates .command-zone-label for Commander, Partner Commander, and Companion slots', () => {
    document.body.innerHTML = `<div id="app">${renderAppShell()}</div>`
    const commander = makeHandCard({ id: 'cmd-1', name: 'Thrasios, Triton Hero' })
    const partner = makeHandCard({ id: 'cmd-2', name: 'Tymna the Weaver' })
    const companion = makeHandCard({ id: 'comp-1', name: 'Lurrus of the Dream-Den' })

    let seat = makeUiSeat(1, true, { commanderCard: commander, partnerCommanderCard: partner, companionCard: null })
    const renderer = createHandAndZonesRenderer({
      store: {
        getSeats: () => [seat],
        getTurnState: () => makeUiTurnState({ rulesEnabled: true }),
        isHandTrayCollapsed: () => false,
        setHandTrayCollapsed: vi.fn(),
      } as never,
      socket: { connected: true, timeout: vi.fn(() => ({ emit: vi.fn() })) } as never,
      cardPreview: { attach: vi.fn(), clearWithin: vi.fn(), refresh: vi.fn() } as never,
      promptDialog: { prompt: vi.fn(), confirm: vi.fn() } as never,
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
      openRulesCastDialog: vi.fn(),
      playLand: vi.fn(),
      activateKeywordAbility: vi.fn(),
      drawSupplementalCard: vi.fn(),
      claimOrLeaveSeat: vi.fn(),
      openAiSeatDialog: vi.fn().mockResolvedValue(undefined),
      removeAiSeat: vi.fn(),
      adjustSeatLife: vi.fn(),
      showTableNotice: vi.fn(),
    })

    // Commander + Partner Commander
    renderer.renderCommandZones(seat)
    const cmdLabel = document.querySelector('[data-command-slot="commander-1"]')!.closest('.command-zone')!.querySelector('.command-zone-label')!
    const secondLabel = document.querySelector('[data-command-slot="companion-1"]')!.closest('.command-zone')!.querySelector('.command-zone-label')!
    expect(cmdLabel.textContent).toBe('Commander')
    expect(secondLabel.textContent).toBe('Partner Commander')

    // Commander + Companion (no Partner Commander) -> second slot label switches to Companion
    seat = makeUiSeat(1, true, { commanderCard: commander, partnerCommanderCard: null, companionCard: companion })
    renderer.renderCommandZones(seat)
    expect(secondLabel.textContent).toBe('Companion')
  })

  it('rejects forged/bogus IDs in chooseObjects while still tolerating genuinely stale offered IDs', () => {
    const seats = [makeServerSeat(1), makeServerSeat(2)]
    const c1 = cardByName('Grizzly Bears', 'c1', 1)
    const c2 = cardByName('Hill Giant', 'c2', 1)
    seats[0].battlefieldCards.push(c1, c2)
    const turnState = makeServerTurnState()

    const program = [
      {
        do: 'chooseObjects',
        chooser: 'you',
        from: { types: ['Creature'], controller: 'you' },
        min: 1,
        max: 1,
        bind: 'chosen',
        prompt: 'Choose a creature you control.',
      },
    ]

    const runCtx = {
      seats,
      turnState,
      stackObject: { controllerSeatId: 1, ownerSeatId: 1, sourceCardId: 'src-1', label: 'Test' },
      events: [],
    }

    // 1. Pause and verify forged/bogus ID is rejected (never satisfies effectiveMin via droppedStaleCount).
    const cont1 = createContinuation(program)
    const pause1: any = runContinuation(runCtx, cont1)
    expect(pause1.status).toBe('waiting')
    expect(cont1.frames[0].offeredCardIds).toEqual(['c1', 'c2'])

    cont1.pending = null
    cont1.answer = { type: 'chooseObjects', cardIds: ['forged-nonexistent-id'] }
    const forgedRes: any = runContinuation(runCtx, cont1)
    expect(forgedRes.status).toBe('error')
    expect(forgedRes.error).toMatch(/invalid object/i)

    // 2. Pause, then remove one genuinely offered card from the battlefield before resuming -> stale ID is tolerated.
    const cont2 = createContinuation(program)
    const pause2: any = runContinuation(runCtx, cont2)
    expect(pause2.status).toBe('waiting')

    seats[0].battlefieldCards = [c2]
    cont2.pending = null
    cont2.answer = { type: 'chooseObjects', cardIds: ['c1'] }
    const staleRes: any = runContinuation(runCtx, cont2)
    expect(staleRes.status).toBe('done')
    expect(cont2.bindings.chosen).toEqual([])
    expect(cont2.frames).toEqual([])
  })
})
