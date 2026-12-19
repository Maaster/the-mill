import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadCommanderCardMap } from './support/game-fixtures'
import { siegeTable } from './support/tf3-table'
import {
  getBattlefieldTriggeredAbilities,
  getCardAdventureSpellDefinition,
  getCardSpellDefinition,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import {
  activateLandAbility,
  castCompanion,
  castSpell,
  createRulesRuntimeState,
  deriveCardCharacteristics,
  expireEndOfTurnEffects,
  performStateBasedActions,
  playBasicLand,
  queueTriggeredAbilities,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
  tapBasicLandForMana,
} from '../server/rules-engine.mjs'
import { declareAttacker, resolveCombatDamage } from '../server/combat-rules.mjs'
import { attack, dealCombatDamage } from './support/combat-table'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { mulligan, shuffleLibrary } from '../server/table/library-actions.mjs'
import { loadTableState, saveTableState } from '../server/table/table-store.mjs'
import { releaseSeat, resetSeat } from '../server/table/seat-session.mjs'
import { getSeatPlayPermissionView, getSeatSideboardView } from '../server/table-view.mjs'
import { castSourceLabel, findCastCard } from '../server/rules-casting/client-cast.mjs'
import {
  applySideboardUpdate,
  countSeatSideboardCards,
  getSeatSideboardCards,
  setSeatSideboard,
} from '../server/engine/sideboard.mjs'
import { parseDecklist } from '../src/services/deck-data'
import { canEditSideboard, parseSideboardText } from '../src/features/sideboard'

const tempDirs: string[] = []
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const CARD_NAMES = [
  // All 23 P6.1B cards
  'Burning Wish',
  'Coax from the Blind Eternities',
  'Cunning Wish',
  'Death Wish',
  'Divide by Zero',
  'Extrapolate the Impossible',
  'Fae of Wishes // Granted',
  'Glittering Wish',
  'Golden Wish',
  'Gyruda, Doom of Depths',
  'Invasion of Arcavios // Invocation of the Founders',
  'Karn, the Great Creator',
  'Legion Angel',
  'Living Wish',
  "Mastermind's Acquisition",
  'North Wind Avatar',
  'Research // Development',
  'Retriever Phoenix',
  'Spawnsire of Ulamog',
  "The Raven's Warning",
  'Turtles Forever',
  'Vivien, Arkbow Ranger',
  'Wish',
  // Supporting cards for sideboard/target/filter/mill/combat tests
  'Lightning Bolt',
  'Divination',
  'Grizzly Bears',
  'Ornithopter',
  'Sol Ring',
  'Arcane Signet',
  'Pacifism',
  'Forest',
  'Island',
  'Mountain',
  'Plains',
  'Swamp',
  'Shock',
  'Lightning Helix',
  'Environmental Sciences',
  'Introduction to Annihilation',
  'Kozilek, Butcher of Truth',
  'Artisan of Kozilek',
  'Ulamog, the Infinite Gyre',
  'Isamaru, Hound of Konda',
  'Thalia, Guardian of Thraben',
  'Ragavan, Nimble Pilferer',
  'Yoshimaru, Ever Faithful',
  'Baral, Chief of Compliance',
  'Serra Angel',
  'Wind Drake',
  'Hill Giant',
  'Jace Beleren',
  'Commander\'s Sphere',
]

let catalog: Map<string, any>

beforeAll(async () => {
  catalog = await loadCommanderCardMap(CARD_NAMES)
})

function makeCard(name: string, id: string, ownerSeatId = 1, extra: Record<string, any> = {}): any {
  const row = catalog.get(name)
  if (!row) throw new Error(`Missing catalog card: ${name}`)
  return {
    ...structuredClone(row),
    id,
    ownerSeatId,
    rotation: 0,
    x: 20,
    y: 50,
    ...extra,
  }
}

function makeSeat(id: number): any {
  return {
    id,
    ownerSocketId: `socket-${id}`,
    resumeToken: `token-${id}`,
    playerName: `Player ${id}`,
    isEliminated: false,
    lifeTotal: 40,
    poisonCounters: 0,
    energyCounters: 0,
    mainDeck: [] as any[],
    sideboard: [] as any[],
    sideboardCards: [] as any[],
    handCards: [] as any[],
    handCount: 0,
    graveyardCards: [] as any[],
    graveyardCount: 0,
    exileCards: [] as any[],
    exileCount: 0,
    battlefieldCards: [] as any[],
    commanderCard: null as any,
    partnerCommanderCard: null as any,
    companionCard: null as any,
    companionHasBeenCast: false,
    commanderCount: 0,
    partnerCount: 0,
    manaCounters: { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 20 },
    snowManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    endOfTurnManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    commanderDamage: {},
  }
}

function makeGame(): any {
  const seats = [makeSeat(1), makeSeat(2)]
  const state: any = {
    ...createRulesRuntimeState(),
    rulesEnabled: true,
    turnNumber: 1,
    activeSeatId: 1,
    prioritySeatId: 1,
    step: 'precombatMain',
    passedPrioritySeatIds: [],
    stack: [],
  }
  return { seats, state }
}

function castFromHand(
  seats: any[],
  state: any,
  seatId: number,
  card: any,
  targets: Record<string, any> = {},
  choices: Record<string, any> = {},
  faceIndex?: number,
) {
  const seat = seats.find((s) => s.id === seatId)
  if (!seat.handCards.some((c: any) => c.id === card.id)) {
    seat.handCards.push(card)
    seat.handCount = seat.handCards.length
  }
  const def = choices.adventureFaceIndex !== undefined
    ? getCardAdventureSpellDefinition(card, choices.adventureFaceIndex)
    : getCardSpellDefinition(card, faceIndex)
  if (!def) throw new Error(`No spell definition for ${card.name} (face ${faceIndex})`)
  return castSpell(seats, state, seatId, card.id, def, targets, getBattlefieldTriggeredAbilities, choices)
}

function resolveAll(seats: any[], state: any) {
  let last: any = null
  let guard = 0
  while ((state.stack?.length ?? 0) > 0 && !state.pendingKeywordChoice && !seats.some((s) => s.pendingLandcycling)) {
    if (++guard > 50) throw new Error('resolveAll exceeded 50 iterations')
    last = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(last.ok, last.error).toBe(true)
    if (last.pendingKeywordChoice) break
  }
  return last
}

function activate(
  seats: any[],
  state: any,
  seatId: number,
  cardId: string,
  abilityIndex: number,
  opts: {
    targetCardId?: string
    secondTargetCardId?: string
    targetCardIds?: string[]
    divisions?: number[]
    costPayments?: any
    targetGroups?: any
    askTargetGroups?: boolean
  } = {},
) {
  return activateLandAbility(
    seats, state, seatId, cardId, abilityIndex,
    opts.targetCardId, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    opts.secondTargetCardId, undefined, undefined, undefined, undefined,
    opts.targetCardIds, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    opts.divisions, opts.costPayments, undefined, opts.targetGroups, opts.askTargetGroups,
  )
}

function answerChoice(seats: any[], state: any, answer: any, actorSeatId?: number) {
  const chooser = actorSeatId ?? state.pendingKeywordChoice?.chooserSeatId ?? 1
  return resolvePendingKeywordChoice(seats, state, chooser, answer, getBattlefieldTriggeredAbilities)
}

describe('P6.1B: Sideboard zone, redaction, persistence, editor, and Companion', () => {
  it('parses decklist Sideboard sections and plain-text sideboard entries', () => {
    const parsed = parseDecklist([
      'Commander',
      '1 Gyruda, Doom of Depths',
      '',
      'Deck',
      '1 Island',
      '1 Swamp',
      '',
      'Sideboard',
      '2 Burning Wish',
      '1 Environmental Sciences',
    ].join('\n'))
    expect(parsed.sideboard).toEqual([
      { name: 'Burning Wish', quantity: 2 },
      { name: 'Environmental Sciences', quantity: 1 },
    ])

    expect(parseSideboardText('Sideboard\n2x Legion Angel\n1 Lightning Bolt (LEA) 161\n1 Legion Angel')).toEqual([
      { name: 'Legion Angel', quantity: 3 },
      { name: 'Lightning Bolt', quantity: 1 },
    ])
  })

  it('redacts opponent sideboard contents while showing sideboardCount, and keeps sideboard isolated from shuffle/mulligan', () => {
    const { seats } = makeGame()
    const seat1 = seats[0]
    setSeatSideboard(seat1, [
      { ...catalog.get('Burning Wish'), quantity: 2 },
      { ...catalog.get('Environmental Sciences'), quantity: 1 },
    ])
    seat1.mainDeck = Array.from({ length: 12 }, (_, i) => makeCard('Island', `lib-${i}`, 1))

    // Owner sees full sideboard and individual cards; opponent sees count only.
    const ownerView = getSeatSideboardView(seat1, true)
    expect(ownerView.sideboardCount).toBe(3)
    expect(ownerView.sideboardCards).toHaveLength(3)
    expect(ownerView.sideboard).toHaveLength(2)

    const oppView = getSeatSideboardView(seat1, false)
    expect(oppView.sideboardCount).toBe(3)
    expect(oppView.sideboardCards).toEqual([])
    expect(oppView.sideboard).toEqual([])

    // Shuffle and mulligan never mix sideboard cards into library or hand.
    shuffleLibrary(seat1)
    mulligan(seat1, { turnNumber: 0, mulliganWindowOpen: true })
    expect(countSeatSideboardCards(seat1)).toBe(3)
    expect(seat1.mainDeck.some((c) => c.name === 'Burning Wish' || c.name === 'Environmental Sciences')).toBe(false)
    expect(seat1.handCards.some((c) => c.name === 'Burning Wish' || c.name === 'Environmental Sciences')).toBe(false)
  })

  it('persists sideboardCards through table-store, preserves on releaseSeat, and clears on resetSeat', () => {
    const dir = mkdtempSync(join(tmpdir(), 'p6-1b-store-'))
    tempDirs.push(dir)
    const filePath = join(dir, 'table.json')
    const { seats, state } = makeGame()
    setSeatSideboard(seats[0], [{ ...catalog.get('Legion Angel'), quantity: 2 }])

    saveTableState(filePath, seats, state)
    const defaults = [makeSeat(1), makeSeat(2)]
    const loaded = loadTableState(filePath, defaults)
    expect(loaded[0].sideboardCards).toHaveLength(2)
    expect(loaded[0].sideboardCards.every((c: any) => c.name === 'Legion Angel' && c.ownerSeatId === 1)).toBe(true)

    releaseSeat(loaded[0], loaded)
    expect(loaded[0].sideboardCards).toHaveLength(2)

    resetSeat(loaded[0])
    expect(loaded[0].sideboardCards).toEqual([])
    expect(loaded[0].sideboard).toEqual([])
  })

  it('supports pre-game sideboard editor actions (add, remove, clear, set, setCompanion) and locks after game start', () => {
    const { seats, state } = makeGame()
    const lookup = (name: string) => catalog.get(name) ?? null
    const pregameState = { ...state, turnNumber: 0, mulliganWindowOpen: true }
    expect(canEditSideboard(pregameState as any)).toBe(true)

    const addRes = applySideboardUpdate(seats[0], pregameState, { action: 'add', name: 'Gyruda, Doom of Depths', quantity: 1 }, lookup)
    expect(addRes.ok).toBe(true)
    expect(applySideboardUpdate(seats[0], pregameState, { action: 'add', name: 'Lightning Bolt', quantity: 2 }, lookup).ok).toBe(true)
    expect(countSeatSideboardCards(seats[0])).toBe(3)

    // Non-companion card cannot be declared Companion.
    const badComp = applySideboardUpdate(seats[0], pregameState, { action: 'setCompanion', name: 'Lightning Bolt' }, lookup)
    expect(badComp.ok).toBe(false)

    // Declare Gyruda as Companion from sideboard.
    const goodComp = applySideboardUpdate(seats[0], pregameState, { action: 'setCompanion', name: 'Gyruda, Doom of Depths' }, lookup)
    expect(goodComp.ok).toBe(true)
    expect(seats[0].companionCard?.name).toBe('Gyruda, Doom of Depths')
    expect(countSeatSideboardCards(seats[0])).toBe(2)

    // Remove one Lightning Bolt.
    const remRes = applySideboardUpdate(seats[0], pregameState, { action: 'remove', name: 'Lightning Bolt' }, lookup)
    expect(remRes.ok).toBe(true)
    expect(countSeatSideboardCards(seats[0])).toBe(1)

    // Editing blocked once rules game has started and mulligan window is closed.
    const liveState = { ...state, turnNumber: 1, mulliganWindowOpen: false }
    expect(canEditSideboard(liveState as any)).toBe(false)
    expect(applySideboardUpdate(seats[0], liveState, { action: 'add', name: 'Shock' }, lookup).ok).toBe(false)
  })

  it('lets Companion special action put Gyruda into hand for {3} at sorcery speed from sideboard or companion slot', () => {
    const { seats, state } = makeGame()
    const gyruda = makeCard('Gyruda, Doom of Depths', 'gyruda-sb', 1)
    seats[0].sideboardCards = [gyruda]
    seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }

    // Not enough mana -> rejected.
    expect(castCompanion(seats, state, 1, gyruda.id).ok).toBe(false)

    // Wrong step (not main phase) -> rejected.
    seats[0].manaCounters.colorless = 3
    state.step = 'upkeep'
    expect(castCompanion(seats, state, 1, gyruda.id).ok).toBe(false)

    // Main phase, empty stack, {3} mana -> succeeds from sideboard directly.
    state.step = 'precombatMain'
    const res = castCompanion(seats, state, 1, gyruda.id)
    expect(res).toMatchObject({ ok: true, cardName: 'Gyruda, Doom of Depths', ability: 'Companion' })
    expect(seats[0].handCards.map((c) => c.id)).toContain('gyruda-sb')
    expect(getSeatSideboardCards(seats[0])).toHaveLength(0)

    // Once per game -> second attempt fails.
    seats[0].manaCounters.colorless = 3
    seats[0].companionCard = makeCard('Gyruda, Doom of Depths', 'gyruda-2', 1)
    expect(castCompanion(seats, state, 1).ok).toBe(false)
  })
})

describe('P6.1B: All 23 Wish and Learn cards', () => {
  it('1. Burning Wish: filters sorceries, reveals to hand, exiles itself; declines gracefully on empty sideboard', () => {
    const { seats, state } = makeGame()
    const sorc = makeCard('Divination', 'sb-sorc', 1)
    const inst = makeCard('Lightning Bolt', 'sb-inst', 1)
    seats[0].sideboardCards = [sorc, inst]
    const wish = makeCard('Burning Wish', 'bw-1', 1)

    expect(castFromHand(seats, state, 1, wish).ok).toBe(true)
    resolveAll(seats, state)
    const decision = state.pendingKeywordChoice?.decision
    expect(decision?.type).toBe('chooseObjects')
    expect(decision.options.map((o: any) => o.id)).toEqual(['sb-sorc'])

    const res = answerChoice(seats, state, { type: 'chooseObjects', cardIds: ['sb-sorc'] })
    expect(res.ok).toBe(true)
    expect(res.events.some((e: any) => e.type === 'card-revealed' && e.cardId === 'sb-sorc')).toBe(true)
    expect(seats[0].handCards.map((c) => c.id)).toContain('sb-sorc')
    expect(seats[0].exileCards.map((c) => c.id)).toContain('bw-1')
    expect(seats[0].graveyardCards.map((c) => c.id)).not.toContain('bw-1')

    // Empty sideboard: no prompt, still exiles Burning Wish.
    seats[0].sideboardCards = []
    const wish2 = makeCard('Burning Wish', 'bw-2', 1)
    expect(castFromHand(seats, state, 1, wish2).ok).toBe(true)
    resolveAll(seats, state)
    expect(state.pendingKeywordChoice).toBeNull()
    expect(seats[0].exileCards.map((c) => c.id)).toContain('bw-2')
  })

  it('2. Coax from the Blind Eternities: picks Eldrazi from sideboard or face-up exile, excludes face-down exile and non-Eldrazi', () => {
    const { seats, state } = makeGame()
    const sbEldrazi = makeCard('Kozilek, Butcher of Truth', 'sb-eldrazi', 1)
    const sbNonEldrazi = makeCard('Grizzly Bears', 'sb-bear', 1)
    const exFaceUp = makeCard('Ulamog, the Infinite Gyre', 'ex-eldrazi-up', 1)
    const exFaceDown = makeCard('Artisan of Kozilek', 'ex-eldrazi-down', 1, { faceDown: true })
    seats[0].sideboardCards = [sbEldrazi, sbNonEldrazi]
    seats[0].exileCards = [exFaceUp, exFaceDown]
    seats[0].exileCount = 2

    const coax = makeCard('Coax from the Blind Eternities', 'coax-1', 1)
    expect(castFromHand(seats, state, 1, coax).ok).toBe(true)
    resolveAll(seats, state)
    const ids = state.pendingKeywordChoice.decision.options.map((o: any) => o.id)
    expect(ids).toEqual(['sb-eldrazi', 'ex-eldrazi-up'])

    const res = answerChoice(seats, state, { type: 'chooseObjects', cardIds: ['ex-eldrazi-up'] })
    expect(res.ok).toBe(true)
    expect(seats[0].handCards.map((c) => c.id)).toContain('ex-eldrazi-up')
    expect(seats[0].exileCards.map((c) => c.id)).toEqual(['ex-eldrazi-down'])
  })

  it('3. Cunning Wish: instant speed, filters instants, reveals to hand, exiles itself', () => {
    const { seats, state } = makeGame()
    state.step = 'declareAttackers'
    const inst = makeCard('Lightning Bolt', 'sb-bolt', 1)
    const sorc = makeCard('Divination', 'sb-div', 1)
    seats[0].sideboardCards = [inst, sorc]

    const cw = makeCard('Cunning Wish', 'cw-1', 1)
    expect(castFromHand(seats, state, 1, cw).ok).toBe(true)
    resolveAll(seats, state)
    expect(state.pendingKeywordChoice.decision.options.map((o: any) => o.id)).toEqual(['sb-bolt'])

    const res = answerChoice(seats, state, { type: 'chooseObjects', cardIds: ['sb-bolt'] })
    expect(res.ok).toBe(true)
    expect(seats[0].handCards.map((c) => c.id)).toContain('sb-bolt')
    expect(seats[0].exileCards.map((c) => c.id)).toContain('cw-1')
  })

  it('4. Death Wish: takes any card without reveal, loses half life rounded up even on decline, exiles itself', () => {
    const { seats, state } = makeGame()
    seats[0].lifeTotal = 25
    const bear = makeCard('Grizzly Bears', 'sb-bear', 1)
    seats[0].sideboardCards = [bear]

    const dw = makeCard('Death Wish', 'dw-1', 1)
    expect(castFromHand(seats, state, 1, dw).ok).toBe(true)
    resolveAll(seats, state)
    const res = answerChoice(seats, state, { type: 'chooseObjects', cardIds: ['sb-bear'] })
    expect(res.ok).toBe(true)
    expect(res.events.some((e: any) => e.type === 'card-revealed')).toBe(false)
    expect(seats[0].handCards.map((c) => c.id)).toContain('sb-bear')
    expect(seats[0].lifeTotal).toBe(12) // 25 - ceil(25/2)=13 = 12
    expect(seats[0].exileCards.map((c) => c.id)).toContain('dw-1')

    // Declining with empty sideboard still loses half life rounded up (12 -> 6).
    const dw2 = makeCard('Death Wish', 'dw-2', 1)
    expect(castFromHand(seats, state, 1, dw2).ok).toBe(true)
    resolveAll(seats, state)
    expect(seats[0].lifeTotal).toBe(6)
  })

  it('5. Divide by Zero: bounces spell or permanent MV >= 1 (rejects MV 0), then Learns (Lesson vs discard-draw)', () => {
    const { seats, state } = makeGame()
    const zeroPerm = makeCard('Ornithopter', 'mv0', 2)
    const bear = makeCard('Grizzly Bears', 'mv2', 2)
    seats[1].battlefieldCards = [zeroPerm, bear]
    seats[0].sideboardCards = [makeCard('Environmental Sciences', 'sb-lesson', 1)]
    seats[0].mainDeck = [makeCard('Island', 'draw-1', 1)]

    // MV 0 permanent is an illegal target.
    const dzBad = makeCard('Divide by Zero', 'dz-bad', 1)
    expect(castFromHand(seats, state, 1, dzBad, { targetCardId: 'mv0' }).ok).toBe(false)

    // Bounce MV 2 creature and reveal Lesson from sideboard.
    const dz1 = makeCard('Divide by Zero', 'dz-1', 1)
    expect(castFromHand(seats, state, 1, dz1, { targetCardId: 'mv2' }).ok).toBe(true)
    resolveAll(seats, state)
    expect(seats[1].handCards.map((c) => c.id)).toContain('mv2')
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(answerChoice(seats, state, { type: 'chooseOption', value: 'lesson:sb-lesson' }).ok).toBe(true)
    expect(seats[0].handCards.map((c) => c.id)).toContain('sb-lesson')

    // Bounce a spell on the stack and choose discard-to-draw for Learn.
    const bolt = makeCard('Lightning Bolt', 'opp-bolt', 2)
    seats[1].handCards.push(bolt)
    seats[1].handCount = seats[1].handCards.length
    state.prioritySeatId = 2
    expect(castFromHand(seats, state, 2, bolt, { targetSeatId: 1 }).ok).toBe(true)
    const boltStackId = state.stack.at(-1).id
    state.prioritySeatId = 1
    const discardFodder = makeCard('Plains', 'fodder', 1)
    seats[0].handCards.push(discardFodder)
    seats[0].handCount = seats[0].handCards.length
    const dz2 = makeCard('Divide by Zero', 'dz-2', 1)
    expect(castFromHand(seats, state, 1, dz2, { stackObjectId: boltStackId }).ok).toBe(true)
    resolveAll(seats, state)
    expect(seats[1].handCards.map((c) => c.id)).toContain('opp-bolt')
    expect(answerChoice(seats, state, { type: 'chooseOption', value: 'discard-draw' }).ok).toBe(true)
    // Choose card to discard.
    if (state.pendingKeywordChoice?.decision?.type === 'chooseOption') {
      expect(answerChoice(seats, state, { type: 'chooseOption', value: 'fodder' }).ok).toBe(true)
    } else if (state.pendingKeywordChoice?.decision?.type === 'chooseObjects') {
      expect(answerChoice(seats, state, { type: 'chooseObjects', cardIds: ['fodder'] }).ok).toBe(true)
    }
    expect(seats[0].graveyardCards.map((c) => c.id)).toContain('fodder')
    expect(seats[0].handCards.map((c) => c.id)).toContain('draw-1')
  })

  it('6. Extrapolate the Impossible: requires 0 or exactly 2 distinct names, opponent picks 1, unchosen stays in sideboard', () => {
    const { seats, state } = makeGame()
    seats[0].sideboardCards = [
      makeCard('Lightning Bolt', 'sb-1', 1),
      makeCard('Lightning Bolt', 'sb-2', 1),
      makeCard('Divination', 'sb-3', 1),
    ]
    const ext = makeCard('Extrapolate the Impossible', 'ext-1', 1)
    expect(castFromHand(seats, state, 1, ext).ok).toBe(true)
    resolveAll(seats, state)

    // Reject 1 card.
    expect(answerChoice(seats, state, { type: 'chooseObjects', cardIds: ['sb-1'] }).ok).toBe(false)
    // Reject 2 cards with the same name.
    expect(answerChoice(seats, state, { type: 'chooseObjects', cardIds: ['sb-1', 'sb-2'] }).ok).toBe(false)
    // Accept 2 cards with different names.
    expect(answerChoice(seats, state, { type: 'chooseObjects', cardIds: ['sb-1', 'sb-3'] }).ok).toBe(true)
    // Opponent chooses one of the two revealed cards.
    expect(state.pendingKeywordChoice?.chooserSeatId).toBe(2)
    expect(answerChoice(seats, state, { type: 'chooseObjects', cardIds: ['sb-3'] }, 2).ok).toBe(true)
    expect(seats[0].handCards.map((c) => c.id)).toContain('sb-3')
    // The unchosen card remains in sideboard!
    expect(seats[0].sideboardCards.map((c) => c.id)).toEqual(['sb-1', 'sb-2'])
  })

  it('7. Fae of Wishes // Granted: Adventure filters noncreature cards; creature activates discard-2 bounce', () => {
    const { seats, state } = makeGame()
    seats[0].sideboardCards = [
      makeCard('Grizzly Bears', 'sb-crea', 1),
      makeCard('Pacifism', 'sb-ench', 1),
    ]
    const fae = makeCard('Fae of Wishes // Granted', 'fae-1', 1)
    expect(castFromHand(seats, state, 1, fae, {}, { adventureFaceIndex: 1 }).ok).toBe(true)
    resolveAll(seats, state)
    expect(state.pendingKeywordChoice.decision.options.map((o: any) => o.id)).toEqual(['sb-ench'])
    expect(answerChoice(seats, state, { type: 'chooseObjects', cardIds: ['sb-ench'] }).ok).toBe(true)
    expect(seats[0].handCards.map((c) => c.id)).toContain('sb-ench')
    expect(seats[0].exileCards.map((c) => c.id)).toContain('fae-1')

    // Cast creature face from exile on adventure, then activate "{1}{U}, Discard two cards: Return this creature to its owner's hand."
    const faeInExile = seats[0].exileCards.find((c) => c.id === 'fae-1')
    const castFae = castSpell(seats, state, 1, faeInExile.id, getCardSpellDefinition(faeInExile), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
    expect(castFae.ok, castFae.error).toBe(true)
    resolveAll(seats, state)
    expect(seats[0].battlefieldCards.map((c) => c.id)).toContain('fae-1')

    // Fails with < 2 cards in hand.
    seats[0].handCards = [makeCard('Island', 'h-only', 1)]
    seats[0].handCount = 1
    expect(activate(seats, state, 1, 'fae-1', 0, { costPayments: [{ cardIds: ['h-only'] }] }).ok).toBe(false)

    // Succeeds with 2 cards discarded.
    seats[0].handCards.push(makeCard('Mountain', 'h-two', 1))
    seats[0].handCount = 2
    const bounce = activate(seats, state, 1, 'fae-1', 0, { costPayments: [{ cardIds: ['h-only', 'h-two'] }] })
    expect(bounce.ok, bounce.error).toBe(true)
    resolveAll(seats, state)
    expect(seats[0].handCards.map((c) => c.id)).toContain('fae-1')
  })

  it('8. Glittering Wish: filters multicolored cards only, reveals to hand, exiles itself', () => {
    const { seats, state } = makeGame()
    seats[0].sideboardCards = [
      makeCard('Lightning Helix', 'sb-multi', 1),
      makeCard('Lightning Bolt', 'sb-mono', 1),
    ]
    const gw = makeCard('Glittering Wish', 'gw-1', 1)
    expect(castFromHand(seats, state, 1, gw).ok).toBe(true)
    resolveAll(seats, state)
    expect(state.pendingKeywordChoice.decision.options.map((o: any) => o.id)).toEqual(['sb-multi'])
    expect(answerChoice(seats, state, { type: 'chooseObjects', cardIds: ['sb-multi'] }).ok).toBe(true)
    expect(seats[0].handCards.map((c) => c.id)).toContain('sb-multi')
    expect(seats[0].exileCards.map((c) => c.id)).toContain('gw-1')
  })

  it('9. Golden Wish: filters artifact or enchantment cards only, reveals to hand, exiles itself', () => {
    const { seats, state } = makeGame()
    seats[0].sideboardCards = [
      makeCard('Sol Ring', 'sb-art', 1),
      makeCard('Pacifism', 'sb-ench', 1),
      makeCard('Grizzly Bears', 'sb-bear', 1),
    ]
    const gold = makeCard('Golden Wish', 'gold-1', 1)
    expect(castFromHand(seats, state, 1, gold).ok).toBe(true)
    resolveAll(seats, state)
    expect(state.pendingKeywordChoice.decision.options.map((o: any) => o.id)).toEqual(['sb-art', 'sb-ench'])
    expect(answerChoice(seats, state, { type: 'chooseObjects', cardIds: ['sb-art'] }).ok).toBe(true)
    expect(seats[0].handCards.map((c) => c.id)).toContain('sb-art')
    expect(seats[0].exileCards.map((c) => c.id)).toContain('gold-1')
  })

  it('10. Gyruda, Doom of Depths: mills 4 for each player and puts an even-MV creature from among milled cards onto battlefield under your control', () => {
    const { seats, state } = makeGame()
    // Top of library is end of mainDeck array.
    seats[0].mainDeck = [
      makeCard('Island', 'p1-1', 1),
      makeCard('Hill Giant', 'p1-even', 1), // MV 4 creature (even!)
      makeCard('Wind Drake', 'p1-odd', 1), // MV 3 creature (odd)
      makeCard('Lightning Bolt', 'p1-bolt', 1),
    ]
    seats[1].mainDeck = [
      makeCard('Swamp', 'p2-1', 2),
      makeCard('Grizzly Bears', 'p2-even', 2), // MV 2 creature (even!)
      makeCard('Serra Angel', 'p2-odd', 2), // MV 5 creature (odd)
      makeCard('Sol Ring', 'p2-art', 2),
    ]
    const gyruda = makeCard('Gyruda, Doom of Depths', 'gyruda-1', 1)
    expect(castFromHand(seats, state, 1, gyruda, {}, { hybridManaPayments: ['blue', 'black'] }).ok).toBe(true)
    resolveAll(seats, state) // resolves Gyruda -> ETB triggers -> resolves ETB
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseObjects')
    const eligibleIds = state.pendingKeywordChoice.decision.options.map((o: any) => o.id).sort()
    expect(eligibleIds).toEqual(['p1-even', 'p2-even'])

    // Put opponent's milled even-MV creature onto battlefield under seat 1's control.
    expect(answerChoice(seats, state, { type: 'chooseObjects', cardIds: ['p2-even'] }).ok).toBe(true)
    expect(seats[0].battlefieldCards.map((c) => c.id)).toContain('p2-even')
  })

  it('11. Invasion of Arcavios // Invocation of the Founders: searches library/graveyard/sideboard for instant/sorcery; back copies instant/sorcery cast from hand only', () => {
    const game = siegeTable(catalog)
    game.seats[0].mainDeck = [makeCard('Lightning Bolt', 'lib-bolt', 1), makeCard('Forest', 'lib-forest', 1)]
    game.seats[0].graveyardCards = [makeCard('Divination', 'gy-div', 1)]
    game.seats[0].graveyardCount = 1
    game.seats[0].sideboardCards = [makeCard('Shock', 'sb-shock', 1), makeCard('Grizzly Bears', 'sb-bear', 1)]

    game.ok(game.cast(1, 'Invasion of Arcavios // Invocation of the Founders', 'arcavios'))
    resolveAll(game.seats, game.state)
    // Choose opponent 2 as protector if asked.
    if (game.state.pendingKeywordChoice?.decision?.type === 'choosePlayer') {
      expect(answerChoice(game.seats, game.state, { type: 'choosePlayer', seatId: 2 }).ok).toBe(true)
      resolveAll(game.seats, game.state)
    }
    const optIds = game.state.pendingKeywordChoice?.decision?.options?.map((o: any) => o.id) ?? []
    expect(optIds.sort()).toEqual(['gy-div', 'lib-bolt', 'sb-shock'])
    expect(answerChoice(game.seats, game.state, { type: 'chooseObjects', cardIds: ['sb-shock'] }).ok).toBe(true)
    expect(game.seats[0].handCards.map((c: any) => c.id)).toContain('sb-shock')

    // Defeat Siege and cast transformed back face Invocation of the Founders.
    game.defeat('arcavios')
    game.resolve()
    expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
    game.ok(game.castOffered('arcavios'))
    game.drain()
    expect(game.onBattlefield(1, 'arcavios').isTransformed).toBe(true)

    // Casting an instant from hand triggers copy!
    const lifeBeforeShock = game.seats[1].lifeTotal
    const shock = game.seats[0].handCards.find((c: any) => c.id === 'sb-shock')
    game.ok(castSpell(game.seats, game.state, 1, shock.id, getCardSpellDefinition(shock), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities))
    expect(game.state.stack.some((s: any) => s.kind === 'triggeredAbility')).toBe(true)
    resolveAll(game.seats, game.state) // resolves trigger -> asks "copy?"
    expect(answerChoice(game.seats, game.state, { type: 'yesNo', value: 'yes' }).ok).toBe(true)
    // Resolve copy target selection + both Shock copy and original Shock -> 4 total damage to seat 2!
    let copyGuard = 0
    while ((game.state.stack.length > 0 || game.state.pendingKeywordChoice) && ++copyGuard < 20) {
      if (game.state.pendingKeywordChoice) {
        const dec = game.state.pendingKeywordChoice.decision
        if (dec.type === 'yesNo') {
          expect(answerChoice(game.seats, game.state, { type: 'yesNo', value: 'no' }).ok).toBe(true)
        } else if (dec.type === 'chooseOption') {
          const keep = dec.options.find((o: any) => o.value === 'keep' || o.value === 'seat:2' || /keep|seat 2/i.test(o.label)) ?? dec.options.at(-1)
          expect(answerChoice(game.seats, game.state, { type: 'chooseOption', value: keep.value }).ok).toBe(true)
        } else break
      } else {
        resolveAll(game.seats, game.state)
      }
    }
    expect(game.seats[1].lifeTotal).toBe(lifeBeforeShock - 4)

    // Casting an instant from sideboard via Wish does NOT trigger Invocation of the Founders ("from your hand").
    const wishCard = makeCard('Wish', 'wish-check', 1)
    expect(castFromHand(game.seats, game.state, 1, wishCard).ok).toBe(true)
    // Decline copying Wish itself.
    resolveAll(game.seats, game.state)
    expect(answerChoice(game.seats, game.state, { type: 'yesNo', value: 'no' }).ok).toBe(true)
    resolveAll(game.seats, game.state)
    const sbBolt = makeCard('Lightning Bolt', 'sb-bolt-2', 1)
    game.seats[0].sideboardCards = [sbBolt]
    expect(castSpell(game.seats, game.state, 1, sbBolt.id, getCardSpellDefinition(sbBolt), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'sideboard' }).ok).toBe(true)
    // No copy trigger queued because Lightning Bolt was cast from outside the game, not from hand!
    expect(game.state.stack.filter((s: any) => s.kind === 'triggeredAbility')).toHaveLength(0)
  })

  it('12. Karn, the Great Creator: locks opponent artifacts (incl. mana abilities), +1 animates noncreature artifact to MV/MV, -2 grabs artifact from sideboard or face-up exile', () => {
    const { seats, state } = makeGame()
    const karn = makeCard('Karn, the Great Creator', 'karn-1', 1, { numberCounter: 5 })
    const myRing = makeCard('Sol Ring', 'my-ring', 1)
    const oppRing = makeCard('Sol Ring', 'opp-ring', 2)
    const sphere = makeCard("Commander's Sphere", 'sphere-3', 1) // MV 3 noncreature artifact
    seats[0].battlefieldCards = [karn, myRing, sphere]
    seats[1].battlefieldCards = [oppRing]
    seats[0].sideboardCards = [makeCard('Arcane Signet', 'sb-signet', 1), makeCard('Grizzly Bears', 'sb-bear', 1)]
    seats[0].exileCards = [
      makeCard('Sol Ring', 'ex-ring-up', 1),
      makeCard('Arcane Signet', 'ex-signet-down', 1, { faceDown: true }),
    ]
    seats[0].exileCount = 2
    refreshBattlefieldRuleEffects(seats, state)

    // Static: opponent cannot activate Sol Ring mana ability (even with priority); controller can!
    state.prioritySeatId = 2
    const oppTap = activateLandAbility(seats, state, 2, 'opp-ring', 0)
    expect(oppTap.ok).toBe(false)
    expect(oppTap.error).toMatch(/can't be activated|Karn/i)
    state.prioritySeatId = 1
    const myTap = activateLandAbility(seats, state, 1, 'my-ring', 0)
    expect(myTap.ok, myTap.error).toBe(true)

    // +1: animate Commander's Sphere (MV 3) into a 3/3 artifact creature until your next turn.
    const plus1 = activate(seats, state, 1, 'karn-1', 0, { targetCardIds: ['sphere-3'] })
    expect(plus1.ok, plus1.error).toBe(true)
    resolveAll(seats, state)
    const chars = deriveCardCharacteristics(sphere, state.continuousEffects ?? [], seats, state)
    expect(chars.typeLine).toMatch(/\bArtifact\b/)
    expect(chars.typeLine).toMatch(/\bCreature\b/)
    expect(chars.power).toBe(3)
    expect(chars.toughness).toBe(3)

    // Next turn: -2 grabs artifact from sideboard or face-up exile (excluding bear & face-down exile).
    state.turnNumber += 1
    const minus2 = activate(seats, state, 1, 'karn-1', 1)
    expect(minus2.ok, minus2.error).toBe(true)
    resolveAll(seats, state)
    expect(state.pendingKeywordChoice.decision.options.map((o: any) => o.id)).toEqual(['sb-signet', 'ex-ring-up'])
    expect(answerChoice(seats, state, { type: 'chooseObjects', cardIds: ['sb-signet'] }).ok).toBe(true)
    expect(seats[0].handCards.map((c) => c.id)).toContain('sb-signet')
  })

  it('13. Legion Angel: ETB reveals a card named Legion Angel from sideboard into hand (excludes other Angels)', () => {
    const { seats, state } = makeGame()
    seats[0].sideboardCards = [
      makeCard('Legion Angel', 'sb-legion', 1),
      makeCard('Serra Angel', 'sb-serra', 1),
    ]
    const angel = makeCard('Legion Angel', 'legion-1', 1)
    expect(castFromHand(seats, state, 1, angel).ok).toBe(true)
    resolveAll(seats, state)
    expect(state.pendingKeywordChoice.decision.options.map((o: any) => o.id)).toEqual(['sb-legion'])
    expect(answerChoice(seats, state, { type: 'chooseObjects', cardIds: ['sb-legion'] }).ok).toBe(true)
    expect(seats[0].handCards.map((c) => c.id)).toContain('sb-legion')
  })

  it('14. Living Wish: filters creature or land cards only, reveals to hand, exiles itself', () => {
    const { seats, state } = makeGame()
    seats[0].sideboardCards = [
      makeCard('Grizzly Bears', 'sb-bear', 1),
      makeCard('Forest', 'sb-forest', 1),
      makeCard('Lightning Bolt', 'sb-bolt', 1),
    ]
    const lw = makeCard('Living Wish', 'lw-1', 1)
    expect(castFromHand(seats, state, 1, lw).ok).toBe(true)
    resolveAll(seats, state)
    expect(state.pendingKeywordChoice.decision.options.map((o: any) => o.id)).toEqual(['sb-bear', 'sb-forest'])
    expect(answerChoice(seats, state, { type: 'chooseObjects', cardIds: ['sb-forest'] }).ok).toBe(true)
    expect(seats[0].handCards.map((c) => c.id)).toContain('sb-forest')
    expect(seats[0].exileCards.map((c) => c.id)).toContain('lw-1')
  })

  it("15. Mastermind's Acquisition: Mode 0 tutors library without reveal; Mode 1 takes sideboard card without reveal", () => {
    const { seats, state } = makeGame()
    seats[0].mainDeck = [makeCard('Lightning Bolt', 'lib-bolt', 1), makeCard('Island', 'lib-island', 1)]
    seats[0].sideboardCards = [makeCard('Sol Ring', 'sb-ring', 1)]

    // Mode 1: outside the game to hand (no reveal).
    const acq1 = makeCard("Mastermind's Acquisition", 'acq-1', 1)
    expect(castFromHand(seats, state, 1, acq1, {}, { modeIndexes: [1] }).ok).toBe(true)
    resolveAll(seats, state)
    const res1 = answerChoice(seats, state, { type: 'chooseObjects', cardIds: ['sb-ring'] })
    expect(res1.ok).toBe(true)
    expect(res1.events.some((e: any) => e.type === 'card-revealed')).toBe(false)
    expect(seats[0].handCards.map((c) => c.id)).toContain('sb-ring')

    // Mode 0: search library for any card to hand.
    const acq2 = makeCard("Mastermind's Acquisition", 'acq-2', 1)
    expect(castFromHand(seats, state, 1, acq2, {}, { modeIndexes: [0] }).ok).toBe(true)
    resolveAll(seats, state)
    expect(seats[0].pendingLandcycling?.candidateCardIds).toContain('lib-bolt')
  })

  it('16. North Wind Avatar: triggers when cast (puts sideboard card into hand without reveal), does not trigger when not cast', () => {
    const { seats, state } = makeGame()
    seats[0].sideboardCards = [makeCard('Island', 'sb-island', 1)]

    // Put onto battlefield without casting -> no trigger!
    const avatarNotCast = makeCard('North Wind Avatar', 'nwa-nocast', 1)
    seats[0].battlefieldCards.push(avatarNotCast)
    queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered',
      cardId: avatarNotCast.id,
      seatId: 1,
      name: avatarNotCast.name,
      typeLine: avatarNotCast.type_line,
      wasCast: false,
    }], getBattlefieldTriggeredAbilities)
    expect(state.stack).toHaveLength(0)

    // Cast normally -> triggers!
    const avatarCast = makeCard('North Wind Avatar', 'nwa-cast', 1)
    expect(castFromHand(seats, state, 1, avatarCast).ok).toBe(true)
    resolveAll(seats, state)
    const res = answerChoice(seats, state, { type: 'chooseObjects', cardIds: ['sb-island'] })
    expect(res.ok).toBe(true)
    expect(res.events.some((e: any) => e.type === 'card-revealed')).toBe(false)
    expect(seats[0].handCards.map((c) => c.id)).toContain('sb-island')
  })

  it('17. Research // Development: Research shuffles up to 4 sideboard cards into library; Development repeats 3x draw-or-3/1-Elemental', () => {
    const { seats, state } = makeGame()
    seats[0].mainDeck = [makeCard('Island', 'lib-1', 1), makeCard('Mountain', 'lib-2', 1), makeCard('Forest', 'lib-3', 1)]
    seats[0].sideboardCards = [
      makeCard('Lightning Bolt', 'sb-1', 1),
      makeCard('Shock', 'sb-2', 1),
      makeCard('Divination', 'sb-3', 1),
      makeCard('Sol Ring', 'sb-4', 1),
      makeCard('Pacifism', 'sb-5', 1),
    ]
    const research = makeCard('Research // Development', 'rd-1', 1)
    expect(castFromHand(seats, state, 1, research, {}, { splitFaceIndex: 0 }, 0).ok).toBe(true)
    resolveAll(seats, state)
    expect(state.pendingKeywordChoice.decision.max).toBe(4)
    expect(answerChoice(seats, state, { type: 'chooseObjects', cardIds: ['sb-1', 'sb-2', 'sb-3', 'sb-4'] }).ok).toBe(true)
    expect(seats[0].mainDeck).toHaveLength(7)
    expect(seats[0].sideboardCards.map((c) => c.id)).toEqual(['sb-5'])

    // Development: pass 1 opponent says yes (draw 1), pass 2 & 3 opponent declines (two 3/1 Elementals).
    const handBefore = seats[0].handCards.length
    const dev = makeCard('Research // Development', 'rd-2', 1)
    expect(castFromHand(seats, state, 1, dev, {}, { splitFaceIndex: 1 }, 1).ok).toBe(true)
    resolveAll(seats, state)
    expect(state.pendingKeywordChoice?.chooserSeatId).toBe(2)
    expect(answerChoice(seats, state, { type: 'yesNo', value: 'yes' }, 2).ok).toBe(true)
    expect(answerChoice(seats, state, { type: 'yesNo', value: 'no' }, 2).ok).toBe(true)
    expect(answerChoice(seats, state, { type: 'yesNo', value: 'no' }, 2).ok).toBe(true)
    expect(seats[0].handCards.length).toBe(handBefore + 1)
    const elementals = seats[0].battlefieldCards.filter((c) => c.name === 'Elemental')
    expect(elementals).toHaveLength(2)
    expect(Number(elementals[0].power)).toBe(3)
    expect(Number(elementals[0].toughness)).toBe(1)
  })

  it('18. Retriever Phoenix: ETB learns if cast; while in graveyard, may return to battlefield instead of learning', () => {
    const { seats, state } = makeGame()
    seats[0].sideboardCards = [makeCard('Environmental Sciences', 'sb-lesson', 1)]

    // Cast Retriever Phoenix -> ETB triggers Learn -> reveal Lesson into hand.
    const phoenix = makeCard('Retriever Phoenix', 'phx-1', 1)
    expect(castFromHand(seats, state, 1, phoenix).ok).toBe(true)
    resolveAll(seats, state)
    expect(answerChoice(seats, state, { type: 'chooseOption', value: 'lesson:sb-lesson' }).ok).toBe(true)
    expect(seats[0].handCards.map((c) => c.id)).toContain('sb-lesson')

    // Move Retriever Phoenix to graveyard, then Learn via Divide by Zero -> return Phoenix instead!
    seats[0].battlefieldCards = seats[0].battlefieldCards.filter((c) => c.id !== 'phx-1')
    seats[0].graveyardCards.push(phoenix)
    seats[0].graveyardCount = 1
    seats[0].sideboardCards = [makeCard('Introduction to Annihilation', 'sb-lesson-2', 1)]
    seats[1].battlefieldCards = [makeCard('Grizzly Bears', 'opp-bear', 2)]
    const dz = makeCard('Divide by Zero', 'dz-phx', 1)
    expect(castFromHand(seats, state, 1, dz, { targetCardId: 'opp-bear' }).ok).toBe(true)
    resolveAll(seats, state)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(state.pendingKeywordChoice.decision.options.some((o: any) => o.value === 'return:phx-1')).toBe(true)
    expect(answerChoice(seats, state, { type: 'chooseOption', value: 'return:phx-1' }).ok).toBe(true)
    expect(seats[0].battlefieldCards.map((c) => c.id)).toContain('phx-1')
    // Learning was replaced (Lesson stayed in sideboard, no Learn prompt opened).
    expect(state.pendingKeywordChoice).toBeNull()
    expect(seats[0].sideboardCards.map((c) => c.id)).toEqual(['sb-lesson-2'])
  })

  it('19. Spawnsire of Ulamog: Annihilator 1, {4} makes two Eldrazi Spawn tokens, {20} casts Eldrazi spells from sideboard free', () => {
    const { seats, state } = makeGame()
    const spawnsire = makeCard('Spawnsire of Ulamog', 'spawn-1', 1, { enteredTurnNumber: 0, keywordValues: { Annihilator: 1 } })
    const oppLand = makeCard('Forest', 'opp-land', 2)
    seats[0].mainDeck = Array.from({ length: 6 }, (_, i) => makeCard('Island', `lib-sp-${i}`, 1))
    seats[0].battlefieldCards = [spawnsire]
    seats[1].battlefieldCards = [oppLand]
    seats[0].sideboardCards = [
      makeCard('Kozilek, Butcher of Truth', 'sb-koz', 1),
      makeCard('Grizzly Bears', 'sb-bear', 1),
    ]
    seats[0].manaCounters.colorless = 24

    // {4}: Create two 0/1 Eldrazi Spawn tokens.
    expect(activateLandAbility(seats, state, 1, 'spawn-1', 0).ok).toBe(true)
    resolveAll(seats, state)
    const spawns = seats[0].battlefieldCards.filter((c) => c.name === 'Eldrazi Spawn')
    expect(spawns).toHaveLength(2)

    // {20}: Cast any number of Eldrazi spells from sideboard without paying mana costs.
    expect(activateLandAbility(seats, state, 1, 'spawn-1', 1).ok).toBe(true)
    resolveAll(seats, state)
    expect(state.pendingKeywordChoice.decision.options.map((o: any) => o.id)).toEqual(['sb-koz'])
    expect(answerChoice(seats, state, { type: 'chooseObjects', cardIds: ['sb-koz'] }).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('castOffer')

    // Client-cast lookup finds offered sideboard card.
    const offeredCard = findCastCard(seats, state, seats[0], 'effect', 'sb-koz')
    expect(offeredCard?.id).toBe('sb-koz')
    const castKoz = castSpell(seats, state, 1, 'sb-koz', getCardSpellDefinition(offeredCard), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
    expect(castKoz.ok, castKoz.error).toBe(true)
    // Offer loop ends once chosen Eldrazi is cast; resolve Kozilek onto battlefield!
    resolveAll(seats, state)
    expect(seats[0].battlefieldCards.map((c) => c.id)).toContain('sb-koz')
    expect(seats[0].sideboardCards.map((c) => c.id)).toEqual(['sb-bear'])

    // Annihilator 1 on attack forces defender to sacrifice a permanent.
    attack({ seats, state }, 'spawn-1')
    resolveAll(seats, state)
    expect(seats[1].graveyardCards.map((c) => c.id)).toContain('opp-land')
  })

  it("20. The Raven's Warning: Ch I Bird+2 life, Ch II flyer combat damage looks at hand & draws once per player, Ch III sideboard card to library top", () => {
    const { seats, state } = makeGame()
    const raven = makeCard("The Raven's Warning", 'raven-1', 1)
    seats[0].mainDeck = [makeCard('Island', 'draw-1', 1), makeCard('Plains', 'draw-2', 1)]
    seats[0].sideboardCards = [makeCard('Lightning Bolt', 'sb-top', 1)]
    seats[1].handCards = [makeCard('Swamp', 'opp-hand', 2)]
    seats[1].handCount = 1

    // Cast Saga -> enters with 1 lore counter -> Chapter I creates 1/1 blue Bird with flying & gains 2 life.
    expect(castFromHand(seats, state, 1, raven).ok).toBe(true)
    resolveAll(seats, state)
    expect(seats[0].lifeTotal).toBe(42)
    const bird = seats[0].battlefieldCards.find((c) => c.name === 'Bird')
    expect(bird).toBeTruthy()
    expect(bird.colors).toEqual(['U'])

    // Advance to next turn so Bird and Drake have no summoning sickness, then Chapter II triggers!
    state.turnNumber += 1
    const sagaOnBf = seats[0].battlefieldCards.find((c) => c.id === 'raven-1')
    sagaOnBf.loreCounters = 2
    queueTriggeredAbilities(seats, state, [{ type: 'saga-chapter', cardId: 'raven-1', seatId: 1, chapterNumber: 2 }], getBattlefieldTriggeredAbilities)
    resolveAll(seats, state)

    // Two flyers deal combat damage to player 2 -> triggers ONCE ("one or more creatures").
    bird.enteredTurnNumber = 0
    bird.enteredBattlefieldTurnNumber = 0
    const drake = makeCard('Wind Drake', 'drake-1', 1, { enteredTurnNumber: 0, enteredBattlefieldTurnNumber: 0 })
    seats[0].battlefieldCards.push(drake)
    const combatGame = { seats, state }
    attack(combatGame, bird.id, drake.id)
    dealCombatDamage(combatGame)
    expect(state.stack.filter((s: any) => s.kind === 'triggeredAbility')).toHaveLength(1)
    const handBefore = seats[0].handCards.length
    resolveAll(seats, state)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('look')
    expect(state.pendingKeywordChoice.decision.cards.map((c: any) => c.id)).toEqual(['opp-hand'])
    expect(answerChoice(seats, state, { value: 'done' }).ok).toBe(true)
    expect(seats[0].handCards.length).toBe(handBefore + 1)

    // Chapter III: put card from sideboard on top of library.
    state.step = 'precombatMain'
    sagaOnBf.loreCounters = 3
    queueTriggeredAbilities(seats, state, [{ type: 'saga-chapter', cardId: 'raven-1', seatId: 1, chapterNumber: 3 }], getBattlefieldTriggeredAbilities)
    resolveAll(seats, state)
    expect(answerChoice(seats, state, { type: 'chooseObjects', cardIds: ['sb-top'] }).ok).toBe(true)
    expect(seats[0].mainDeck.at(-1)?.id).toBe('sb-top')
  })

  it('21. Turtles Forever: searches library and/or sideboard for exactly 4 distinct legendary creatures, opponent picks 2 to hand, rest shuffled into library', () => {
    const { seats, state } = makeGame()
    seats[0].mainDeck = [
      makeCard('Isamaru, Hound of Konda', 'lib-leg-1', 1),
      makeCard('Thalia, Guardian of Thraben', 'lib-leg-2', 1),
      makeCard('Grizzly Bears', 'lib-nonleg', 1),
    ]
    seats[0].sideboardCards = [
      makeCard('Ragavan, Nimble Pilferer', 'sb-leg-3', 1),
      makeCard('Yoshimaru, Ever Faithful', 'sb-leg-4', 1),
      makeCard('Yoshimaru, Ever Faithful', 'sb-leg-4-dup', 1),
    ]
    const turtles = makeCard('Turtles Forever', 'tf-1', 1)
    expect(castFromHand(seats, state, 1, turtles).ok).toBe(true)
    resolveAll(seats, state)

    // Reject duplicate names or fewer than 4 cards.
    expect(answerChoice(seats, state, { type: 'chooseObjects', cardIds: ['lib-leg-1', 'lib-leg-2', 'sb-leg-3'] }).ok).toBe(false)
    expect(answerChoice(seats, state, { type: 'chooseObjects', cardIds: ['lib-leg-1', 'lib-leg-2', 'sb-leg-4', 'sb-leg-4-dup'] }).ok).toBe(false)

    // Choose 4 distinct legendary creatures across library + sideboard.
    expect(answerChoice(seats, state, { type: 'chooseObjects', cardIds: ['lib-leg-1', 'lib-leg-2', 'sb-leg-3', 'sb-leg-4'] }).ok).toBe(true)
    // Opponent chooses 2 of them to put into your hand.
    expect(state.pendingKeywordChoice?.chooserSeatId).toBe(2)
    expect(answerChoice(seats, state, { type: 'chooseObjects', cardIds: ['lib-leg-1', 'sb-leg-3'] }, 2).ok).toBe(true)

    expect(seats[0].handCards.map((c) => c.id)).toEqual(expect.arrayContaining(['lib-leg-1', 'sb-leg-3']))
    // Unchosen cards (including sb-leg-4 from sideboard!) are shuffled into library.
    expect(seats[0].mainDeck.map((c) => c.id)).toEqual(expect.arrayContaining(['lib-leg-2', 'sb-leg-4', 'lib-nonleg']))
    // Only the unpicked duplicate stays in sideboard.
    expect(seats[0].sideboardCards.map((c) => c.id)).toEqual(['sb-leg-4-dup'])
  })

  it('22. Vivien, Arkbow Ranger: +1 distributes 2 +1/+1 counters & trample among up to 2 creatures, -3 bites creature/PW, -5 wishes creature from sideboard', () => {
    const { seats, state } = makeGame()
    const vivien = makeCard('Vivien, Arkbow Ranger', 'viv-1', 1, { numberCounter: 4 })
    const bear1 = makeCard('Grizzly Bears', 'bear-1', 1)
    const bear2 = makeCard('Hill Giant', 'bear-2', 1) // 3/3
    const oppPw = makeCard('Jace Beleren', 'opp-jace', 2, { numberCounter: 3 })
    seats[0].battlefieldCards = [vivien, bear1, bear2]
    seats[1].battlefieldCards = [oppPw]
    seats[0].sideboardCards = [
      makeCard('Serra Angel', 'sb-angel', 1),
      makeCard('Lightning Bolt', 'sb-bolt', 1),
    ]

    // +1: distribute 1 counter to bear1 and 1 to bear2 -> both gain trample until EOT.
    const plus1 = activate(seats, state, 1, 'viv-1', 0, { targetCardIds: ['bear-1', 'bear-2'], divisions: [1, 1] })
    expect(plus1.ok, plus1.error).toBe(true)
    resolveAll(seats, state)
    expect(bear1.plusOneCounters).toBe(1)
    expect(bear2.plusOneCounters).toBe(1)
    expect(deriveCardCharacteristics(bear1, state.continuousEffects ?? [], seats, state).keywords).toContain('Trample')
    expect(vivien.numberCounter).toBe(5)

    // Next turn: -5 reveals a creature card from sideboard into hand (excludes noncreature).
    state.turnNumber += 1
    const minus5 = activate(seats, state, 1, 'viv-1', 2)
    expect(minus5.ok, minus5.error).toBe(true)
    resolveAll(seats, state)
    expect(state.pendingKeywordChoice.decision.options.map((o: any) => o.id)).toEqual(['sb-angel'])
    expect(answerChoice(seats, state, { type: 'chooseObjects', cardIds: ['sb-angel'] }).ok).toBe(true)
    expect(seats[0].handCards.map((c) => c.id)).toContain('sb-angel')

    // Put fresh Vivien on battlefield for -3 bite onto opponent planeswalker!
    const viv2 = makeCard('Vivien, Arkbow Ranger', 'viv-2', 1, { numberCounter: 4 })
    seats[0].battlefieldCards.push(viv2)
    const minus3 = activate(seats, state, 1, 'viv-2', 1, {
      targetCardId: 'bear-2', // 3/3 + 1/+1 counter = 4 power
      secondTargetCardId: 'opp-jace', // 3 loyalty -> dies!
    })
    expect(minus3.ok, minus3.error).toBe(true)
    resolveAll(seats, state)
    performStateBasedActions(seats, state)
    expect(seats[1].graveyardCards.map((c) => c.id)).toContain('opp-jace')
  })

  it('23. Wish: grants turn-scoped play-from-sideboard permission for spells AND lands, consumes one use per play, and expires at end of turn', () => {
    const { seats, state } = makeGame()
    const sbBolt = makeCard('Lightning Bolt', 'sb-bolt', 1)
    const sbShock = makeCard('Shock', 'sb-shock', 1)
    const sbForest = makeCard('Forest', 'sb-forest', 1)
    seats[0].sideboardCards = [sbBolt, sbShock, sbForest]

    // Without Wish, casting spell or playing land from sideboard is rejected.
    expect(castSpell(seats, state, 1, sbBolt.id, getCardSpellDefinition(sbBolt), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'sideboard' }).ok).toBe(false)
    expect(playBasicLand(seats, state, 1, sbForest.id, { sourceZone: 'sideboard' }).ok).toBe(false)
    expect(getSeatPlayPermissionView(seats, state, seats[0]).canPlayFromSideboard).toBeUndefined()

    // Cast Wish -> permission active in table-view and client-cast!
    const wish1 = makeCard('Wish', 'wish-1', 1)
    expect(castFromHand(seats, state, 1, wish1).ok).toBe(true)
    resolveAll(seats, state)
    expect(getSeatPlayPermissionView(seats, state, seats[0]).canPlayFromSideboard).toBe(true)
    expect(castSourceLabel('sideboard')).toBe('sideboard')
    expect(findCastCard(seats, state, seats[0], 'sideboard', 'sb-bolt')?.id).toBe('sb-bolt')

    // Cast Lightning Bolt from sideboard -> succeeds and consumes the one Wish permission!
    const castBolt = castSpell(seats, state, 1, sbBolt.id, getCardSpellDefinition(sbBolt), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'sideboard' })
    expect(castBolt.ok, castBolt.error).toBe(true)
    resolveAll(seats, state)
    expect(seats[1].lifeTotal).toBe(37)
    expect(seats[0].graveyardCards.map((c) => c.id)).toContain('sb-bolt')
    expect(getSeatPlayPermissionView(seats, state, seats[0]).canPlayFromSideboard).toBeUndefined()

    // Second cast from sideboard without another Wish is rejected!
    expect(castSpell(seats, state, 1, sbShock.id, getCardSpellDefinition(sbShock), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'sideboard' }).ok).toBe(false)

    // Cast a second Wish -> play Forest as a land from sideboard!
    const wish2 = makeCard('Wish', 'wish-2', 1)
    expect(castFromHand(seats, state, 1, wish2).ok).toBe(true)
    resolveAll(seats, state)
    const landRes = playBasicLand(seats, state, 1, sbForest.id, { sourceZone: 'sideboard' })
    expect(landRes.ok, landRes.error).toBe(true)
    expect(seats[0].battlefieldCards.map((c) => c.id)).toContain('sb-forest')
    expect(getSeatPlayPermissionView(seats, state, seats[0]).canPlayFromSideboard).toBeUndefined()

    // Cast a third Wish and expire end-of-turn effects -> permission expires at end of turn!
    const wish3 = makeCard('Wish', 'wish-3', 1)
    expect(castFromHand(seats, state, 1, wish3).ok).toBe(true)
    resolveAll(seats, state)
    expect(getSeatPlayPermissionView(seats, state, seats[0]).canPlayFromSideboard).toBe(true)
    expireEndOfTurnEffects(state, seats)
    expect(getSeatPlayPermissionView(seats, state, seats[0]).canPlayFromSideboard).toBeUndefined()
  })
})
