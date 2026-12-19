import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilityDefinition,
  getCardLandRulesDefinition,
  getCardSpellDefinition,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import {
  advanceCombatStep,
  answerKeywordChoice,
  passPriority,
  resolveCombatDamage,
} from '../server/combat-rules.mjs'
import { lockInOpeningHand } from '../server/engine/pregame.mjs'
import { mulligan, resolveInspection } from '../server/table/library-actions.mjs'
import {
  activateKeywordAbility,
  activateLandAbility,
  castSpell,
  createRulesRuntimeState,
  deriveCardCharacteristics,
  getLandManaAbilityOptionsForGame,
  hasKeyword,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { changeLifeTotalForRules } from '../server/rules-state.mjs'
import { putCardIntoGraveyard } from '../server/rules-state/graveyard-moves.mjs'
import { dealDamageForRules } from '../server/rules-state/rules-damage.mjs'
import { loadTableState, loadTurnState, saveTableState } from '../server/table/table-store.mjs'
import { getPendingRulesChoiceForSeat, getPublicTurnState } from '../server/table-view.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

const PREGAME_CARD_NAMES = [
  'Leyline Axe',
  'Leyline of Abundance',
  'Leyline of Anticipation',
  'Leyline of Combustion',
  'Leyline of Hope',
  'Leyline of Lifeforce',
  'Leyline of Lightning',
  'Leyline of Mutation',
  'Leyline of Punishment',
  'Leyline of Resonance',
  'Leyline of Sanctity',
  'Leyline of Singularity',
  'Leyline of the Guildpact',
  'Leyline of the Meek',
  'Leyline of Transformation',
  'Leyline of Vitality',
  'Leyline of the Void',
  'Quicksilver, Brash Blur',
  'Gemstone Caverns',
  'Chancellor of the Annex',
  'Chancellor of the Dross',
  'Chancellor of the Forge',
  'Chancellor of the Spires',
  'Chancellor of the Tangle',
  'Devourer of Destiny',
  'Providence',
  'Sphinx of Foresight',
  'Clara Oswald',
  'Faceless One',
  'The Prismatic Piper',
  // Helper cards for behavioral verification
  'Grizzly Bears',
  'Llanowar Elves',
  'Lightning Bolt',
  'Counterspell',
  'Giant Growth',
  'Opt',
  'Healing Salve',
  'Fog',
  'Forest',
  'Mountain',
  'Sol Ring',
  'The First Doctor',
  'Elvish Visionary',
  'Shock',
  'Arc Lightning',
]

let catalog: Map<string, any>
let seq = 1

function makeCard(name: string, overrides: Record<string, unknown> = {}): any {
  const base = catalog.get(name)
  if (!base) throw new Error(`Missing card in local catalog: ${name}`)
  return {
    ...structuredClone(base),
    id: overrides.id ?? `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${seq++}`,
    rotation: 0,
    isFlipped: false,
    isTransformed: false,
    ...overrides,
  }
}

function makeFillerCards(count: number, prefix = 'filler') {
  return Array.from({ length: count }, (_, index) => ({
    id: `${prefix}-${seq++}-${index}`,
    name: `Forest ${index + 1}`,
    type_line: 'Basic Land — Forest',
    oracle_text: '{T}: Add {G}.',
    colors: [],
    keywords: [],
    cmc: 0,
    mana_cost: '',
  }))
}

function makeSeat(id: number, overrides: Record<string, unknown> = {}): any {
  const handCards = (overrides.handCards as any[]) ?? []
  const mainDeck = (overrides.mainDeck as any[]) ?? makeFillerCards(10, `deck-${id}`)
  return {
    id,
    ownerSocketId: `socket-${id}`,
    resumeToken: `token-${id}`,
    playerName: `Player ${id}`,
    isEliminated: false,
    lifeTotal: 40,
    startingLifeTotal: 40,
    poisonCounters: 0,
    energyCounters: 0,
    experienceCounters: 0,
    ticketCounters: 0,
    commanderCount: 0,
    partnerCount: 0,
    commanderCard: null,
    partnerCommanderCard: null,
    companionCard: null,
    companionHasBeenCast: false,
    commanderDamage: {},
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    endOfTurnManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    snowManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    landManaProvenance: [],
    sideboard: [],
    fetchableBasicLands: [],
    attractionPile: [],
    contraptionPile: [],
    handCards,
    handCount: handCards.length,
    mainDeck,
    deckCount: mainDeck.length,
    battlefieldCards: [],
    battlefieldCount: 0,
    graveyardCards: [],
    graveyardCount: 0,
    exileCards: [],
    exileCount: 0,
    pendingInspection: null,
    pendingInspectionCount: 0,
    pendingDiscover: null,
    pendingCascade: null,
    pendingMadness: null,
    pendingLandcycling: null,
    ...overrides,
  }
}

function makePregameTurnState(overrides: Record<string, unknown> = {}) {
  return {
    ...createRulesRuntimeState(),
    turnNumber: 0,
    activeSeatId: null,
    mulliganWindowOpen: true,
    rulesEnabled: true,
    step: null,
    attackers: [],
    blockers: [],
    damageResolved: false,
    prioritySeatId: null,
    passedPrioritySeatIds: [],
    gameOver: false,
    winnerSeatId: null,
    ...overrides,
  }
}

function lockAllSeats(seats: any[], turnState: any, startingSeatId = 1) {
  let state = turnState
  let lastResult: any = null
  for (const seat of seats) {
    const res = lockInOpeningHand(seats, state, seat.id, {
      startingSeatId,
      triggerDefinitions: getBattlefieldTriggeredAbilities,
    })
    expect(res.ok, res.error).toBe(true)
    state = res.turnState
    lastResult = res
  }
  return { state, result: lastResult }
}

function answerPregame(seats: any[], state: any, seatId: number, choice: Record<string, unknown>) {
  const res = answerKeywordChoice(seats, state, seatId, choice, getBattlefieldTriggeredAbilities)
  expect(res.ok, res.error).toBe(true)
  return { state: res.turnState, result: res }
}

function resolveAllStack(seats: any[], state: any) {
  let current = state
  let guard = 0
  while ((current.stack?.length ?? 0) > 0 && guard < 20) {
    guard += 1
    const res = resolveTopOfStack(seats, current, getBattlefieldTriggeredAbilities)
    expect(res.ok, res.error).toBe(true)
    current = res.turnState ?? current
    if (current.pendingKeywordChoice || seats.some((s) => s.pendingInspection)) break
  }
  return current
}

function advanceToStep(seats: any[], state: any, targetStep: string, targetActiveSeatId?: number) {
  let current = state
  let guard = 0
  while (guard < 60) {
    if (current.step === targetStep && (targetActiveSeatId === undefined || current.activeSeatId === targetActiveSeatId)) {
      return current
    }
    guard += 1
    if ((current.step === 'combatDamage' || current.step === 'firstStrikeDamage') && !current.damageResolved) {
      const dmg = resolveCombatDamage(seats, current, getBattlefieldTriggeredAbilities)
      expect(dmg.ok, dmg.error).toBe(true)
      current = dmg.turnState ?? current
      current.damageResolved = true
      continue
    }
    const res = advanceCombatStep(seats, current, getBattlefieldTriggeredAbilities)
    expect(res.ok, res.error).toBe(true)
    current = res.turnState
  }
  throw new Error(`Did not reach step ${targetStep} (at ${current.step}, seat ${current.activeSeatId})`)
}

beforeAll(async () => {
  catalog = await loadCommanderCardMap(PREGAME_CARD_NAMES)
}, 30_000)

describe('P6.1C: Mulligan Lock-In & CR 103.6 Pregame-Action Window', () => {
  it('waits until all active players lock in, prevents further mulligans once locked in, and hides private pregame state', () => {
    const seats = [
      makeSeat(1, { handCards: makeFillerCards(7, 's1') }),
      makeSeat(2, { handCards: [makeCard('Leyline of Sanctity'), ...makeFillerCards(6, 's2')] }),
      makeSeat(3, { handCards: makeFillerCards(7, 's3') }),
    ]
    let state: any = makePregameTurnState()

    // Seat 1 locks in -> game waits for seats 2 and 3.
    const r1 = lockInOpeningHand(seats, state, 1, { startingSeatId: 1, triggerDefinitions: getBattlefieldTriggeredAbilities })
    expect(r1.ok).toBe(true)
    expect(r1.allLockedIn).toBe(false)
    expect(r1.remainingSeatIds).toEqual([2, 3])
    expect(state.mulliganWindowOpen).toBe(true)
    expect(seats[0].openingHandLockedIn).toBe(true)

    // CR 103.5: Seat 1 cannot mulligan or lock in again once locked in.
    expect(mulligan(seats[0], state).ok).toBe(false)
    expect(lockInOpeningHand(seats, state, 1).ok).toBe(false)

    // Seat 3 can still mulligan before locking in.
    expect(mulligan(seats[2], state, () => 0.5).ok).toBe(true)

    // Seat 2 locks in -> still waiting for seat 3.
    const r2 = lockInOpeningHand(seats, state, 2, { startingSeatId: 1, triggerDefinitions: getBattlefieldTriggeredAbilities })
    expect(r2.ok).toBe(true)
    expect(r2.allLockedIn).toBe(false)
    expect(r2.remainingSeatIds).toEqual([3])

    // Seat 3 locks in -> all locked in -> pregame window opens for Seat 2's Leyline of Sanctity.
    const r3 = lockInOpeningHand(seats, state, 3, { startingSeatId: 1, triggerDefinitions: getBattlefieldTriggeredAbilities })
    expect(r3.ok).toBe(true)
    expect(r3.allLockedIn).toBe(true)
    expect(r3.waitingForChoice).toBe(true)
    state = r3.turnState
    expect(state.mulliganWindowOpen).toBe(false)
    expect(state.pendingKeywordChoice?.chooserSeatId).toBe(2)

    // Hidden information hygiene: public turnState hides private pregameWindow and pendingKeywordChoice.
    const publicState = getPublicTurnState(state)
    expect(publicState.pregameWindow).toBeUndefined()
    expect(publicState.pendingKeywordChoice).toBeUndefined()
    expect(publicState.pregameStatus).toEqual({ active: true, phase: 'openingHand', awaitingSeatId: 2 })
    expect(getPendingRulesChoiceForSeat(seats[0], state.pendingKeywordChoice, () => true)).toBeNull()
    expect(getPendingRulesChoiceForSeat(seats[1], state.pendingKeywordChoice, () => true)?.chooserSeatId).toBe(2)

    // Table-store persistence round-trip preserves openingHandLockedIn & pregameWindow cleanly.
    const dir = mkdtempSync(join(tmpdir(), 'p6-1c-store-'))
    try {
      const storeFile = join(dir, 'table.json')
      saveTableState(storeFile, seats, state)
      const reloadedSeats = loadTableState(storeFile, [makeSeat(1), makeSeat(2), makeSeat(3)])
      expect(reloadedSeats.map((s) => s.openingHandLockedIn)).toEqual([true, true, true])
      const reloadedTurn = loadTurnState(storeFile, reloadedSeats)
      expect(reloadedTurn.pregameWindow?.startingSeatId).toBe(1)
      expect(reloadedTurn.pendingKeywordChoice?.chooserSeatId).toBe(2)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }

    // Seat 2 declines Leyline -> transitions cleanly into Turn 1 upkeep for starting player (Seat 1).
    const done = answerPregame(seats, state, 2, { value: 'decline' })
    expect(done.state.turnNumber).toBe(1)
    expect(done.state.activeSeatId).toBe(1)
    expect(done.state.step).toBe('upkeep')
    expect(done.state.pregameWindow).toBeUndefined()
    expect(seats[1].handCards.some((c) => c.name === 'Leyline of Sanctity')).toBe(true)
    expect(seats[1].battlefieldCards).toHaveLength(0)
  })

  it('sequences CR 103.6 pregame prompts in turn order starting with the starting player and supports multi-card ordering', () => {
    const leyline2 = makeCard('Leyline of Sanctity', { id: 'ley-s2' })
    const leyline3 = makeCard('Leyline of Anticipation', { id: 'ley-s3' })
    const leyline1 = makeCard('Leyline of Vitality', { id: 'ley-s1' })
    const dross1 = makeCard('Chancellor of the Dross', { id: 'dross-s1' })
    const seats = [
      makeSeat(1, { handCards: [leyline1, dross1, ...makeFillerCards(5, 's1')] }),
      makeSeat(2, { handCards: [leyline2, ...makeFillerCards(6, 's2')] }),
      makeSeat(3, { handCards: [leyline3, ...makeFillerCards(6, 's3')] }),
    ]
    // Starting player is Seat 2 -> clockwise turn order is 2 -> 3 -> 1.
    let { state } = lockAllSeats(seats, makePregameTurnState(), 2)

    // 1st prompt: Seat 2
    expect(state.pendingKeywordChoice?.chooserSeatId).toBe(2)
    ;({ state } = answerPregame(seats, state, 2, { value: leyline2.id }))
    expect(seats[1].battlefieldCards.some((c) => c.id === leyline2.id)).toBe(true)

    // 2nd prompt: Seat 3
    expect(state.pendingKeywordChoice?.chooserSeatId).toBe(3)
    ;({ state } = answerPregame(seats, state, 3, { value: 'decline' }))
    expect(seats[2].battlefieldCards).toHaveLength(0)

    // 3rd prompt: Seat 1 has TWO pregame cards (Leyline + Chancellor) and may choose in any order.
    expect(state.pendingKeywordChoice?.chooserSeatId).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.options?.map((o: any) => o.value)).toEqual([
      leyline1.id,
      dross1.id,
      'decline',
    ])
    // Choose Chancellor of the Dross first; CR 103.6b: cannot reveal it a second time.
    ;({ state } = answerPregame(seats, state, 1, { value: dross1.id }))
    expect(state.pendingKeywordChoice?.chooserSeatId).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.options?.map((o: any) => o.value)).toEqual([
      leyline1.id,
      'decline',
    ])
    // Now put Leyline of Vitality onto the battlefield -> Turn 1 begins with Seat 2 in upkeep!
    ;({ state } = answerPregame(seats, state, 1, { value: leyline1.id }))
    expect(state.turnNumber).toBe(1)
    expect(state.activeSeatId).toBe(2)
    expect(state.step).toBe('upkeep')
    expect(seats[0].battlefieldCards.some((c) => c.id === leyline1.id)).toBe(true)
    // Seat 1's Chancellor of the Dross trigger fired at Seat 2's Turn 1 upkeep!
    expect(state.stack).toHaveLength(1)
    state = resolveAllStack(seats, state)
    expect(seats[1].lifeTotal).toBe(37)
    expect(seats[2].lifeTotal).toBe(37)
    expect(seats[0].lifeTotal).toBe(46)
  })

  it('offers Gemstone Caverns only to non-starting players, exiles a hand card, enters with luck counter, and supports decline', () => {
    // Starting player has Gemstone Caverns -> NOT offered!
    const cavernsStart = makeCard('Gemstone Caverns', { id: 'cav-start', produced_mana: ['B', 'C', 'G', 'R', 'U', 'W'] })
    cavernsStart.landRulesDefinition = getCardLandRulesDefinition(cavernsStart)
    const cavernsSecond = makeCard('Gemstone Caverns', { id: 'cav-second', produced_mana: ['B', 'C', 'G', 'R', 'U', 'W'] })
    cavernsSecond.landRulesDefinition = getCardLandRulesDefinition(cavernsSecond)
    const exileTarget = makeCard('Grizzly Bears', { id: 'exile-me' })
    const seats = [
      makeSeat(1, { handCards: [cavernsStart, ...makeFillerCards(6, 's1')] }),
      makeSeat(2, { handCards: [cavernsSecond, exileTarget, ...makeFillerCards(5, 's2')] }),
    ]
    let { state } = lockAllSeats(seats, makePregameTurnState(), 1)

    // Seat 1 is NOT prompted; Seat 2 IS prompted immediately.
    expect(state.pendingKeywordChoice?.chooserSeatId).toBe(2)
    ;({ state } = answerPregame(seats, state, 2, { value: cavernsSecond.id }))
    // Follow-up prompt asks Seat 2 which card in hand to exile.
    expect(state.pendingKeywordChoice?.chooserSeatId).toBe(2)
    ;({ state } = answerPregame(seats, state, 2, { value: exileTarget.id }))

    expect(state.turnNumber).toBe(1)
    expect(state.activeSeatId).toBe(1)
    expect(seats[0].handCards.some((c) => c.id === cavernsStart.id)).toBe(true)
    expect(seats[0].battlefieldCards).toHaveLength(0)
    const bfCavern = seats[1].battlefieldCards.find((c) => c.id === cavernsSecond.id)
    expect(bfCavern?.luckCounters).toBe(1)
    expect(seats[1].exileCards.some((c) => c.id === exileTarget.id)).toBe(true)
    expect(getLandManaAbilityOptionsForGame(bfCavern, seats).map((o: any) => o.colors)).toEqual([
      ['white'], ['blue'], ['black'], ['red'], ['green'],
    ])

    // Negative/decline case: non-starting player declines Gemstone Caverns.
    const cavernsDecline = makeCard('Gemstone Caverns', { id: 'cav-dec' })
    const seats2 = [
      makeSeat(1, { handCards: makeFillerCards(7, 'd1') }),
      makeSeat(2, { handCards: [cavernsDecline, ...makeFillerCards(6, 'd2')] }),
    ]
    let { state: state2 } = lockAllSeats(seats2, makePregameTurnState(), 1)
    expect(state2.pendingKeywordChoice?.chooserSeatId).toBe(2)
    ;({ state: state2 } = answerPregame(seats2, state2, 2, { value: 'decline' }))
    expect(state2.turnNumber).toBe(1)
    expect(seats2[1].battlefieldCards).toHaveLength(0)
    expect(seats2[1].handCards.some((c) => c.id === cavernsDecline.id)).toBe(true)
  })

  it('resolves commander pregame color choice for Clara Oswald, Faceless One, and The Prismatic Piper (and Clara doubles Doctor triggers)', () => {
    const clara = makeCard('Clara Oswald', { id: 'cmd-clara' })
    const faceless = makeCard('Faceless One', { id: 'cmd-faceless' })
    const piper = makeCard('The Prismatic Piper', { id: 'cmd-piper' })
    const claraInHand = makeCard('Clara Oswald', { id: 'hand-clara' })
    const seats = [
      makeSeat(1, { commanderCard: clara, handCards: makeFillerCards(7, 'c1') }),
      makeSeat(2, { commanderCard: faceless, partnerCommanderCard: piper, handCards: [claraInHand, ...makeFillerCards(6, 'c2')] }),
    ]
    let { state } = lockAllSeats(seats, makePregameTurnState(), 1)

    // Seat 1 chooses blue for Clara Oswald
    expect(state.pendingKeywordChoice?.chooserSeatId).toBe(1)
    ;({ state } = answerPregame(seats, state, 1, { value: 'blue' }))
    expect(clara.colors).toEqual(['U'])
    expect(clara.color_identity).toEqual(['U'])
    expect(clara.chosenManaColor).toBe('blue')

    // Seat 2 chooses black for Faceless One, then red for partner The Prismatic Piper
    expect(state.pendingKeywordChoice?.chooserSeatId).toBe(2)
    ;({ state } = answerPregame(seats, state, 2, { value: 'black' }))
    expect(faceless.colors).toEqual(['B'])
    expect(faceless.color_identity).toEqual(['B'])

    expect(state.pendingKeywordChoice?.chooserSeatId).toBe(2)
    ;({ state } = answerPregame(seats, state, 2, { value: 'red' }))
    expect(piper.colors).toEqual(['R'])
    expect(piper.color_identity).toEqual(['R'])

    // Clara Oswald in Seat 2's hand is NOT offered a pregame color choice -> Turn 1 starts immediately!
    expect(state.turnNumber).toBe(1)
    expect(claraInHand.colors).toEqual([])
    expect(deriveCardCharacteristics(clara, state.continuousEffects ?? [], seats, state).colors).toEqual(['U'])
    expect(deriveCardCharacteristics(faceless, state.continuousEffects ?? [], seats, state).colors).toEqual(['B'])
    expect(deriveCardCharacteristics(piper, state.continuousEffects ?? [], seats, state).colors).toEqual(['R'])

    // Clara Oswald on the battlefield doubles triggered abilities of a Doctor you control (and NOT a non-Doctor).
    state = advanceToStep(seats, state, 'precombatMain', 1)
    seats[0].battlefieldCards.push(clara)
    refreshBattlefieldRuleEffects(seats, state)
    const doctor = makeCard('Elvish Visionary', {
      id: 'doctor-etb',
      type_line: 'Creature — Time Lord Doctor',
    })
    const nonDoctor = makeCard('Elvish Visionary', { id: 'elf-etb' })
    seats[0].handCards.push(doctor, nonDoctor)
    seats[0].manaCounters.green = 10
    const castDoc = castSpell(seats, state, 1, doctor.id, getCardSpellDefinition(doctor), {}, getBattlefieldTriggeredAbilities)
    expect(castDoc.ok, castDoc.error).toBe(true)
    state = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).turnState
    // Doctor ETB triggered TWICE!
    expect(state.stack.filter((item: any) => item.kind === 'triggeredAbility')).toHaveLength(2)
    state = resolveAllStack(seats, state)

    const castElf = castSpell(seats, state, 1, nonDoctor.id, getCardSpellDefinition(nonDoctor), {}, getBattlefieldTriggeredAbilities)
    expect(castElf.ok, castElf.error).toBe(true)
    state = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).turnState
    // Non-Doctor ETB triggered ONCE!
    expect(state.stack.filter((item: any) => item.kind === 'triggeredAbility')).toHaveLength(1)
  })

  describe('Opening-hand reveal triggers (Chancellors, Devourer of Destiny, Providence, Sphinx of Foresight)', () => {
    it('Chancellor of the Annex: taxes each opponent first spell of the game (once per opponent) + battlefield cast trigger', () => {
      const annex = makeCard('Chancellor of the Annex', { id: 'annex-1' })
      const bear2a = makeCard('Grizzly Bears', { id: 'bear-2a' })
      const bear2b = makeCard('Grizzly Bears', { id: 'bear-2b' })
      const bear3a = makeCard('Grizzly Bears', { id: 'bear-3a' })
      const seats = [
        makeSeat(1, { handCards: [annex, ...makeFillerCards(6, 'a1')] }),
        makeSeat(2, { handCards: [bear2a, bear2b, ...makeFillerCards(5, 'a2')] }),
        makeSeat(3, { handCards: [bear3a, ...makeFillerCards(6, 'a3')] }),
      ]
      let { state } = lockAllSeats(seats, makePregameTurnState(), 2)
      expect(state.pendingKeywordChoice?.chooserSeatId).toBe(1)
      ;({ state } = answerPregame(seats, state, 1, { value: annex.id }))
      expect(seats[0].handCards.some((c) => c.id === annex.id)).toBe(true)

      // Seat 2 casts first spell of the game -> Annex delayed trigger fires, Seat 2 declines {1} -> countered!
      state = advanceToStep(seats, state, 'precombatMain', 2)
      seats[1].manaCounters.green = 10
      const c1 = castSpell(seats, state, 2, bear2a.id, getCardSpellDefinition(bear2a), {}, getBattlefieldTriggeredAbilities)
      expect(c1.ok, c1.error).toBe(true)
      expect(state.stack).toHaveLength(2) // spell + Annex pregame trigger
      const res1 = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(res1.pendingKeywordChoice).toBe(true)
      const decline = answerKeywordChoice(seats, state, 2, { value: 'decline' }, getBattlefieldTriggeredAbilities)
      expect(decline.ok).toBe(true)
      state = decline.turnState
      expect(seats[1].graveyardCards.some((c) => c.id === bear2a.id)).toBe(true)
      expect(state.stack).toHaveLength(0)

      // Seat 2 casts SECOND spell of the game -> pregame trigger does NOT fire again!
      const c2 = castSpell(seats, state, 2, bear2b.id, getCardSpellDefinition(bear2b), {}, getBattlefieldTriggeredAbilities)
      expect(c2.ok, c2.error).toBe(true)
      expect(state.stack).toHaveLength(1)
      state = resolveAllStack(seats, state)
      expect(seats[1].battlefieldCards.some((c) => c.id === bear2b.id)).toBe(true)

      // Seat 3 casts their FIRST spell of the game -> Annex delayed trigger fires for Seat 3, Seat 3 pays {1} -> resolves!
      state = advanceToStep(seats, state, 'precombatMain', 3)
      seats[2].manaCounters.green = 10
      const c3 = castSpell(seats, state, 3, bear3a.id, getCardSpellDefinition(bear3a), {}, getBattlefieldTriggeredAbilities)
      expect(c3.ok, c3.error).toBe(true)
      expect(state.stack).toHaveLength(2)
      resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      const pay = answerKeywordChoice(seats, state, 3, { value: 'pay' }, getBattlefieldTriggeredAbilities)
      expect(pay.ok).toBe(true)
      state = resolveAllStack(seats, pay.turnState)
      expect(seats[2].battlefieldCards.some((c) => c.id === bear3a.id)).toBe(true)

      // Battlefield trigger: with Chancellor of the Annex on Seat 1's battlefield, opponent's spell is taxed {1}.
      seats[0].battlefieldCards.push(annex)
      const bear3b = makeCard('Grizzly Bears', { id: 'bear-3b' })
      seats[2].handCards.push(bear3b)
      const c4 = castSpell(seats, state, 3, bear3b.id, getCardSpellDefinition(bear3b), {}, getBattlefieldTriggeredAbilities)
      expect(c4.ok, c4.error).toBe(true)
      expect(state.stack).toHaveLength(2)
      resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      const decline2 = answerKeywordChoice(seats, state, 3, { value: 'decline' }, getBattlefieldTriggeredAbilities)
      expect(decline2.ok).toBe(true)
      expect(seats[2].graveyardCards.some((c) => c.id === bear3b.id)).toBe(true)
    })

    it('Chancellor of the Forge: creates 1/1 Phyrexian Goblin with haste on first upkeep + ETB creates X tokens', () => {
      const forge = makeCard('Chancellor of the Forge', { id: 'forge-1' })
      const seats = [
        makeSeat(1, { handCards: [forge, ...makeFillerCards(6, 'f1')] }),
        makeSeat(2, { handCards: makeFillerCards(7, 'f2') }),
      ]
      let { state } = lockAllSeats(seats, makePregameTurnState(), 2)
      ;({ state } = answerPregame(seats, state, 1, { value: forge.id }))
      expect(state.stack).toHaveLength(1)
      state = resolveAllStack(seats, state)
      const goblins = seats[0].battlefieldCards.filter((c) => c.name === 'Phyrexian Goblin')
      expect(goblins).toHaveLength(1)
      expect(hasKeyword(deriveCardCharacteristics(goblins[0], state.continuousEffects ?? [], seats, state), 'Haste')).toBe(true)

      // Cast Chancellor of the Forge on Seat 1's main phase with 1 existing Goblin -> enters as 2nd creature -> creates 2 tokens!
      state = advanceToStep(seats, state, 'precombatMain', 1)
      seats[0].manaCounters.red = 10
      const cast = castSpell(seats, state, 1, forge.id, getCardSpellDefinition(forge), {}, getBattlefieldTriggeredAbilities)
      expect(cast.ok, cast.error).toBe(true)
      state = resolveAllStack(seats, state)
      expect(seats[0].battlefieldCards.filter((c) => c.name === 'Phyrexian Goblin')).toHaveLength(3)
    })

    it('Chancellor of the Spires: mills each opponent 7 on first upkeep + ETB casts instant/sorcery from opponent graveyard for free', () => {
      const spires = makeCard('Chancellor of the Spires', { id: 'spires-1' })
      const bolt = makeCard('Lightning Bolt', { id: 'opp-bolt' })
      const seats = [
        makeSeat(1, { handCards: [spires, ...makeFillerCards(6, 'sp1')] }),
        makeSeat(2, { handCards: makeFillerCards(7, 'sp2'), mainDeck: makeFillerCards(10, 'sp2d'), graveyardCards: [bolt] }),
      ]
      let { state } = lockAllSeats(seats, makePregameTurnState(), 2)
      ;({ state } = answerPregame(seats, state, 1, { value: spires.id }))
      state = resolveAllStack(seats, state)
      // Opponent milled 7 cards (10 -> 3 left in library, 1 + 7 = 8 in graveyard).
      expect(seats[1].mainDeck).toHaveLength(3)
      expect(seats[1].graveyardCards).toHaveLength(8)

      // Cast Chancellor of the Spires targeting opponent's Lightning Bolt in graveyard -> offerCast free -> cast Bolt at Seat 2!
      state = advanceToStep(seats, state, 'precombatMain', 1)
      seats[0].manaCounters.blue = 10
      const cast = castSpell(seats, state, 1, spires.id, getCardSpellDefinition(spires), {}, getBattlefieldTriggeredAbilities)
      expect(cast.ok, cast.error).toBe(true)
      // Resolve creature spell -> ETB trigger asks for target in opponent's graveyard.
      const entered = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(entered.ok).toBe(true)
      expect(state.pendingKeywordChoice?.chooserSeatId).toBe(1)
      const pickTarget = answerKeywordChoice(seats, state, 1, { value: bolt.id }, getBattlefieldTriggeredAbilities)
      expect(pickTarget.ok, pickTarget.error).toBe(true)
      state = pickTarget.turnState
      // Resolve ETB trigger -> offers free cast of Lightning Bolt.
      const offer = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(offer.ok, offer.error).toBe(true)
      expect(state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
      const castFree = castSpell(seats, state, 1, bolt.id, getCardSpellDefinition(bolt), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, {
        sourceZone: 'effect',
        castWithoutPayingManaCost: true,
      })
      expect(castFree.ok, castFree.error).toBe(true)
      state = resolveAllStack(seats, state)
      expect(seats[1].lifeTotal).toBe(37)
    })

    it('Chancellor of the Tangle: adds {G} at the beginning of YOUR first main phase (not opponent first main phase)', () => {
      const tangle = makeCard('Chancellor of the Tangle', { id: 'tangle-1' })
      const seats = [
        makeSeat(1, { handCards: makeFillerCards(7, 't1') }),
        makeSeat(2, { handCards: [tangle, ...makeFillerCards(6, 't2')] }),
      ]
      let { state } = lockAllSeats(seats, makePregameTurnState(), 1)
      ;({ state } = answerPregame(seats, state, 2, { value: tangle.id }))

      // Seat 1's precombatMain -> Seat 2's Chancellor of the Tangle does NOT trigger.
      state = advanceToStep(seats, state, 'precombatMain', 1)
      expect(state.stack).toHaveLength(0)
      expect(seats[1].manaCounters.green).toBe(0)

      // Seat 2's first precombatMain -> triggers and adds {G}!
      state = advanceToStep(seats, state, 'precombatMain', 2)
      expect(state.stack).toHaveLength(1)
      state = resolveAllStack(seats, state)
      expect(seats[1].manaCounters.green).toBe(1)

      // Seat 2's second turn precombatMain -> does NOT trigger again.
      state = advanceToStep(seats, state, 'precombatMain', 1)
      state = advanceToStep(seats, state, 'precombatMain', 2)
      expect(state.stack).toHaveLength(0)
    })

    it('Devourer of Destiny: pregame reveal looks at top 4 on your first upkeep (1 on top, 3 exiled) + cast trigger exiles colored permanent', () => {
      const devourer = makeCard('Devourer of Destiny', { id: 'dev-1' })
      const topCards = [
        makeCard('Grizzly Bears', { id: 'dev-top-4' }),
        makeCard('Lightning Bolt', { id: 'dev-top-3' }),
        makeCard('Opt', { id: 'dev-top-2' }),
        makeCard('Giant Growth', { id: 'dev-top-1' }),
      ]
      const seats = [
        makeSeat(1, { handCards: makeFillerCards(7, 'dv1') }),
        makeSeat(2, { handCards: [devourer, ...makeFillerCards(6, 'dv2')], mainDeck: [...makeFillerCards(3, 'bot'), ...topCards] }),
      ]
      let { state } = lockAllSeats(seats, makePregameTurnState(), 1)
      ;({ state } = answerPregame(seats, state, 2, { value: devourer.id }))
      // Does NOT fire on Seat 1's upkeep!
      expect(state.stack).toHaveLength(0)

      // Fires on Seat 2's first upkeep!
      state = advanceToStep(seats, state, 'upkeep', 2)
      expect(state.stack).toHaveLength(1)
      resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(state.pendingKeywordChoice?.chooserSeatId).toBe(2)
      // Put Lightning Bolt back on top, exile the other 3!
      const chosen = answerKeywordChoice(seats, state, 2, { cardIds: ['dev-top-3'] }, getBattlefieldTriggeredAbilities)
      expect(chosen.ok, chosen.error).toBe(true)
      state = chosen.turnState
      expect(seats[1].mainDeck.at(-1)?.id).toBe('dev-top-3')
      expect(seats[1].exileCards.map((c) => c.id).sort()).toEqual(['dev-top-1', 'dev-top-2', 'dev-top-4'])

      // Cast trigger: exiles a colored permanent, rejects a colorless permanent!
      state = advanceToStep(seats, state, 'precombatMain', 2)
      const coloredBear = makeCard('Grizzly Bears', { id: 'colored-bear' })
      const colorlessRing = makeCard('Sol Ring', { id: 'colorless-ring' })
      seats[0].battlefieldCards.push(coloredBear, colorlessRing)
      seats[1].manaCounters.colorless = 10
      const cast = castSpell(seats, state, 2, devourer.id, getCardSpellDefinition(devourer), {}, getBattlefieldTriggeredAbilities)
      expect(cast.ok, cast.error).toBe(true)
      expect(state.pendingKeywordChoice?.chooserSeatId).toBe(2)
      // Rejects colorless Sol Ring!
      expect(answerKeywordChoice(seats, state, 2, { value: colorlessRing.id }, getBattlefieldTriggeredAbilities).ok).toBe(false)
      // Accepts colored Grizzly Bears and exiles it!
      const pick = answerKeywordChoice(seats, state, 2, { value: coloredBear.id }, getBattlefieldTriggeredAbilities)
      expect(pick.ok, pick.error).toBe(true)
      state = resolveAllStack(seats, pick.turnState)
      expect(seats[0].exileCards.some((c) => c.id === coloredBear.id)).toBe(true)
      expect(seats[1].battlefieldCards.some((c) => c.id === devourer.id)).toBe(true)
    })

    it('Providence: sets life total to 26 on first upkeep when revealed, and sets life total to 26 when cast', () => {
      const prov = makeCard('Providence', { id: 'prov-1' })
      const seats = [
        makeSeat(1, { handCards: [prov, ...makeFillerCards(6, 'p1')], lifeTotal: 40 }),
        makeSeat(2, { handCards: makeFillerCards(7, 'p2'), lifeTotal: 40 }),
      ]
      let { state } = lockAllSeats(seats, makePregameTurnState(), 2)
      ;({ state } = answerPregame(seats, state, 1, { value: prov.id }))
      expect(state.stack).toHaveLength(1)
      state = resolveAllStack(seats, state)
      expect(seats[0].lifeTotal).toBe(26)

      // Later take damage down to 10, cast Providence -> life total becomes 26 again.
      seats[0].lifeTotal = 10
      state = advanceToStep(seats, state, 'precombatMain', 1)
      seats[0].manaCounters.white = 10
      const cast = castSpell(seats, state, 1, prov.id, getCardSpellDefinition(prov), {}, getBattlefieldTriggeredAbilities)
      expect(cast.ok, cast.error).toBe(true)
      state = resolveAllStack(seats, state)
      expect(seats[0].lifeTotal).toBe(26)
    })

    it('Sphinx of Foresight: scries 3 at your first upkeep when revealed + scries 1 on your upkeep while on battlefield', () => {
      const sphinx = makeCard('Sphinx of Foresight', { id: 'sphinx-1' })
      const seats = [
        makeSeat(1, { handCards: makeFillerCards(7, 'sx1') }),
        makeSeat(2, { handCards: [sphinx, ...makeFillerCards(6, 'sx2')], mainDeck: makeFillerCards(8, 'sx2d') }),
      ]
      let { state } = lockAllSeats(seats, makePregameTurnState(), 1)
      ;({ state } = answerPregame(seats, state, 2, { value: sphinx.id }))
      // Not on Seat 1's upkeep
      expect(state.stack).toHaveLength(0)

      // Seat 2's first upkeep -> scry 3!
      state = advanceToStep(seats, state, 'upkeep', 2)
      expect(state.stack).toHaveLength(1)
      resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(seats[1].pendingInspection).toBe('scry')
      expect(seats[1].pendingInspectionCount).toBe(3)
      expect(resolveInspection(seats[1], ['top', 'bottom', 'top'], [0, 1, 2]).ok).toBe(true)
      delete state.pendingInspectionSeatId

      // Put Sphinx of Foresight on Seat 2's battlefield -> next Seat 2 upkeep triggers scry 1!
      seats[1].battlefieldCards.push(sphinx)
      state = advanceToStep(seats, state, 'upkeep', 1)
      state = advanceToStep(seats, state, 'upkeep', 2)
      expect(state.stack).toHaveLength(1)
      resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(seats[1].pendingInspection).toBe('scry')
      expect(seats[1].pendingInspectionCount).toBe(1)
    })
  })

  describe('Leylines & battlefield-start cards (pregame entry + full in-game behavior)', () => {
    function startWithOnBattlefield(cardName: string, extraP1Hand: any[] = [], extraP2Hand: any[] = []) {
      const target = makeCard(cardName)
      const seats = [
        makeSeat(1, { handCards: [target, ...extraP1Hand, ...makeFillerCards(Math.max(0, 6 - extraP1Hand.length), 'p1')] }),
        makeSeat(2, { handCards: [...extraP2Hand, ...makeFillerCards(Math.max(0, 7 - extraP2Hand.length), 'p2')] }),
      ]
      let { state } = lockAllSeats(seats, makePregameTurnState(), 1)
      expect(state.pendingKeywordChoice?.chooserSeatId).toBe(1)
      ;({ state } = answerPregame(seats, state, 1, { value: target.id }))
      const onBf = seats[0].battlefieldCards.find((c) => c.id === target.id)
      expect(onBf).toBeDefined()
      return { seats, state, card: onBf }
    }

    it('Leyline Axe: starts on battlefield and equips for {3} granting +1/+1, Double strike, and Trample', () => {
      let { seats, state, card } = startWithOnBattlefield('Leyline Axe')
      state = advanceToStep(seats, state, 'precombatMain', 1)
      const bear = makeCard('Grizzly Bears')
      seats[0].battlefieldCards.push(bear)
      seats[0].manaCounters.colorless = 3
      const eq = activateKeywordAbility(seats, state, 1, card.id, 'equip', bear.id, getBattlefieldTriggeredAbilities)
      expect(eq.ok, eq.error).toBe(true)
      state = resolveAllStack(seats, state)
      const stats = deriveCardCharacteristics(bear, state.continuousEffects ?? [], seats, state)
      expect(stats.power).toBe(3)
      expect(stats.toughness).toBe(3)
      expect(hasKeyword(stats, 'Double strike')).toBe(true)
      expect(hasKeyword(stats, 'Trample')).toBe(true)
    })

    it('Leyline of Abundance: tapping a creature for mana adds extra {G}, and {6}{G}{G} puts +1/+1 on each creature you control', () => {
      let { seats, state, card } = startWithOnBattlefield('Leyline of Abundance')
      state = advanceToStep(seats, state, 'precombatMain', 1)
      const elf = makeCard('Llanowar Elves', { enteredTurnNumber: 0 })
      const bear = makeCard('Grizzly Bears', { enteredTurnNumber: 0 })
      seats[0].battlefieldCards.push(elf, bear)
      refreshBattlefieldRuleEffects(seats, state)
      const tapRes = activateLandAbility(seats, state, 1, elf.id, 0)
      expect(tapRes.ok, tapRes.error).toBe(true)
      expect(seats[0].manaCounters.green).toBe(2)

      // Activate {6}{G}{G} -> +1/+1 counter on both creatures
      seats[0].manaCounters.green = 8
      const act = activateLandAbility(seats, state, 1, card.id, 0)
      expect(act.ok, act.error).toBe(true)
      state = resolveAllStack(seats, state)
      expect(elf.plusOneCounters).toBe(1)
      expect(bear.plusOneCounters).toBe(1)
    })

    it('Leyline of Anticipation: lets you cast a sorcery-speed creature on opponent turn as though it had flash', () => {
      const bear = makeCard('Grizzly Bears')
      let { seats, state } = startWithOnBattlefield('Leyline of Anticipation', [bear])
      state = advanceToStep(seats, state, 'precombatMain', 2)
      // Pass priority from Seat 2 to Seat 1 on Seat 2's main phase.
      state = passPriority(seats, state, 2, getBattlefieldTriggeredAbilities).turnState
      seats[0].manaCounters.green = 2
      const cast = castSpell(seats, state, 1, bear.id, getCardSpellDefinition(bear), {}, getBattlefieldTriggeredAbilities)
      expect(cast.ok, cast.error).toBe(true)
    })

    it('Leyline of Combustion: deals 2 damage to opponent targeting you/your permanent (once for multi-target), not on own spell', () => {
      const bolt1 = makeCard('Lightning Bolt', { id: 'own-bolt' })
      const arc = makeCard('Arc Lightning', { id: 'opp-arc' })
      let { seats, state } = startWithOnBattlefield('Leyline of Combustion', [bolt1], [arc])
      state = advanceToStep(seats, state, 'precombatMain', 1)
      const bear = makeCard('Grizzly Bears')
      seats[0].battlefieldCards.push(bear)

      // Own spell targeting own creature does NOT trigger Leyline of Combustion.
      seats[0].manaCounters.red = 2
      const ownCast = castSpell(seats, state, 1, bolt1.id, getCardSpellDefinition(bolt1), { targetCardId: bear.id }, getBattlefieldTriggeredAbilities)
      expect(ownCast.ok, ownCast.error).toBe(true)
      expect(state.stack).toHaveLength(1)
      state = resolveAllStack(seats, state)
      expect(seats[1].lifeTotal).toBe(40)

      // Opponent spell targeting BOTH Seat 1 AND Seat 1's Leyline/permanent triggers ONLY ONCE (2 damage, not 4!).
      state = advanceToStep(seats, state, 'precombatMain', 2)
      const bear2 = makeCard('Grizzly Bears')
      seats[0].battlefieldCards.push(bear2)
      const shock = makeCard('Shock')
      seats[1].handCards.push(shock)
      seats[1].manaCounters.red = 5
      // Cast Arc Lightning dividing 2 damage to Seat 1 and 1 damage to bear2 -> triggers once!
      const oppCast = castSpell(seats, state, 2, arc.id, getCardSpellDefinition(arc), {
        targetCardIds: [bear2.id],
        targetSeatIds: [1],
        divisions: [1, 2],
      }, getBattlefieldTriggeredAbilities)
      expect(oppCast.ok, oppCast.error).toBe(true)
      expect(state.stack.filter((s: any) => s.kind === 'triggeredAbility')).toHaveLength(1)
      state = resolveAllStack(seats, state)
      expect(seats[1].lifeTotal).toBe(38)
    })

    it('Leyline of Hope: adds +1 to life gain and buffs your creatures +2/+2 only at startingLife + 7 or more', () => {
      let { seats, state } = startWithOnBattlefield('Leyline of Hope')
      const bear = makeCard('Grizzly Bears')
      seats[0].battlefieldCards.push(bear)
      refreshBattlefieldRuleEffects(seats, state)

      // Life gain replacement: +2 becomes +3 (40 -> 43).
      changeLifeTotalForRules(seats, state, 1, 2)
      expect(seats[0].lifeTotal).toBe(43)

      // At 46 life (6 more than 40) -> NO +2/+2 buff.
      seats[0].lifeTotal = 46
      expect(deriveCardCharacteristics(bear, state.continuousEffects ?? [], seats, state).power).toBe(2)

      // At 47 life (7 more than 40) -> +2/+2 buff!
      seats[0].lifeTotal = 47
      const buffed = deriveCardCharacteristics(bear, state.continuousEffects ?? [], seats, state)
      expect(buffed.power).toBe(4)
      expect(buffed.toughness).toBe(4)
    })

    it('Leyline of Lifeforce: prevents creature spells from being countered, while noncreature spells can still be countered', () => {
      const bear = makeCard('Grizzly Bears')
      const opt = makeCard('Opt')
      const cs1 = makeCard('Counterspell')
      const cs2 = makeCard('Counterspell')
      let { seats, state } = startWithOnBattlefield('Leyline of Lifeforce', [bear, opt], [cs1, cs2])
      state = advanceToStep(seats, state, 'precombatMain', 1)
      seats[0].manaCounters.green = 5
      seats[0].manaCounters.blue = 5
      seats[1].manaCounters.blue = 10

      // Creature spell cannot be countered.
      const castBear = castSpell(seats, state, 1, bear.id, getCardSpellDefinition(bear), {}, getBattlefieldTriggeredAbilities)
      expect(castBear.ok, castBear.error).toBe(true)
      const bearStackId = state.stack[0].id
      state = passPriority(seats, state, 1, getBattlefieldTriggeredAbilities).turnState
      const castCs1 = castSpell(seats, state, 2, cs1.id, getCardSpellDefinition(cs1), { stackObjectId: bearStackId }, getBattlefieldTriggeredAbilities)
      expect(castCs1.ok, castCs1.error).toBe(true)
      state = resolveAllStack(seats, state)
      expect(seats[0].battlefieldCards.some((c) => c.id === bear.id)).toBe(true)

      // Noncreature spell CAN still be countered.
      const castOpt = castSpell(seats, state, 1, opt.id, getCardSpellDefinition(opt), {}, getBattlefieldTriggeredAbilities)
      expect(castOpt.ok, castOpt.error).toBe(true)
      const optStackId = state.stack[0].id
      state = passPriority(seats, state, 1, getBattlefieldTriggeredAbilities).turnState
      const castCs2 = castSpell(seats, state, 2, cs2.id, getCardSpellDefinition(cs2), { stackObjectId: optStackId }, getBattlefieldTriggeredAbilities)
      expect(castCs2.ok, castCs2.error).toBe(true)
      state = resolveAllStack(seats, state)
      expect(seats[0].graveyardCards.some((c) => c.id === opt.id)).toBe(true)
    })

    it('Leyline of Lightning: casting a spell lets you pay {1} to deal 1 damage to target player, or decline', () => {
      const opt1 = makeCard('Opt')
      const opt2 = makeCard('Opt')
      let { seats, state } = startWithOnBattlefield('Leyline of Lightning', [opt1, opt2])
      state = advanceToStep(seats, state, 'precombatMain', 1)
      seats[0].manaCounters.blue = 5

      // Cast spell 1 -> target Seat 2 -> pay {1} -> deals 1 damage.
      castSpell(seats, state, 1, opt1.id, getCardSpellDefinition(opt1), {}, getBattlefieldTriggeredAbilities)
      expect(state.pendingKeywordChoice?.chooserSeatId).toBe(1)
      state = answerKeywordChoice(seats, state, 1, { seatId: 2 }, getBattlefieldTriggeredAbilities).turnState
      resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      state = answerKeywordChoice(seats, state, 1, { value: 'pay' }, getBattlefieldTriggeredAbilities).turnState
      expect(seats[1].lifeTotal).toBe(39)
      state = resolveAllStack(seats, state)
      if (seats[0].pendingInspection) {
        resolveInspection(seats[0], ['top'], [0])
        delete state.pendingInspectionSeatId
      }

      // Cast spell 2 -> target Seat 2 -> decline {1} -> deals 0 damage.
      castSpell(seats, state, 1, opt2.id, getCardSpellDefinition(opt2), {}, getBattlefieldTriggeredAbilities)
      state = answerKeywordChoice(seats, state, 1, { seatId: 2 }, getBattlefieldTriggeredAbilities).turnState
      resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      state = answerKeywordChoice(seats, state, 1, { value: 'decline' }, getBattlefieldTriggeredAbilities).turnState
      expect(seats[1].lifeTotal).toBe(39)
    })

    it('Leyline of Mutation: lets you pay {W}{U}{B}{R}{G} instead of a spell mana cost', () => {
      let { seats, state } = startWithOnBattlefield('Leyline of Mutation')
      const prov = makeCard('Providence')
      seats[0].handCards.push(prov)
      state = advanceToStep(seats, state, 'precombatMain', 1)
      seats[0].manaCounters = { white: 1, blue: 1, black: 1, red: 1, green: 1, colorless: 0 }
      const cast = castSpell(seats, state, 1, prov.id, getCardSpellDefinition(prov), {}, getBattlefieldTriggeredAbilities, {
        fistOfSunsAlternativeCost: true,
      })
      expect(cast.ok, cast.error).toBe(true)
      state = resolveAllStack(seats, state)
      expect(seats[0].lifeTotal).toBe(26)
    })

    it('Leyline of Punishment: prevents all players from gaining life and prevents damage prevention', () => {
      const fog = makeCard('Fog')
      let { seats, state } = startWithOnBattlefield('Leyline of Punishment', [fog])
      state = advanceToStep(seats, state, 'precombatMain', 1)

      // Players can't gain life.
      changeLifeTotalForRules(seats, state, 1, 5)
      changeLifeTotalForRules(seats, state, 2, 5)
      expect(seats[0].lifeTotal).toBe(40)
      expect(seats[1].lifeTotal).toBe(40)

      // Damage can't be prevented (Fog does not prevent combat damage).
      seats[0].manaCounters.green = 1
      castSpell(seats, state, 1, fog.id, getCardSpellDefinition(fog), {}, getBattlefieldTriggeredAbilities)
      state = resolveAllStack(seats, state)
      const dmgEvents: any[] = []
      const src = makeCard('Grizzly Bears')
      dealDamageForRules(seats, state, { sourceCardId: src.id, controllerSeatId: 1, cardSnapshot: src },
        { sourceCardId: src.id, targetSeatId: 2, combatDamage: true }, dmgEvents, () => 2)
      expect(seats[1].lifeTotal).toBe(38)
    })

    it('Leyline of Resonance: copies an instant/sorcery targeting only a single creature you control (and not opponent creature)', () => {
      const growth1 = makeCard('Giant Growth')
      const growth2 = makeCard('Giant Growth')
      let { seats, state } = startWithOnBattlefield('Leyline of Resonance', [growth1, growth2])
      state = advanceToStep(seats, state, 'precombatMain', 1)
      const myBear = makeCard('Grizzly Bears')
      const oppBear = makeCard('Grizzly Bears')
      seats[0].battlefieldCards.push(myBear)
      seats[1].battlefieldCards.push(oppBear)
      seats[0].manaCounters.green = 5

      // Targets only single creature you control -> copies!
      const castG1 = castSpell(seats, state, 1, growth1.id, getCardSpellDefinition(growth1), { targetCardId: myBear.id }, getBattlefieldTriggeredAbilities)
      expect(castG1.ok, castG1.error).toBe(true)
      expect(state.stack).toHaveLength(2)
      // Resolve Leyline of Resonance trigger -> creates copy on stack; resolve copy -> opens copyTargets choice!
      state = resolveAllStack(seats, state)
      if (state.pendingKeywordChoice) {
        const keepRes = answerKeywordChoice(seats, state, 1, { value: 'keep' }, getBattlefieldTriggeredAbilities)
        expect(keepRes.ok, keepRes.error).toBe(true)
        state = keepRes.turnState ?? state
      }
      state = resolveAllStack(seats, state)
      // +3/+3 twice -> 8/8!
      expect(deriveCardCharacteristics(myBear, state.continuousEffects ?? [], seats, state).power).toBe(8)

      // Targets opponent's creature -> does NOT trigger!
      castSpell(seats, state, 1, growth2.id, getCardSpellDefinition(growth2), { targetCardId: oppBear.id }, getBattlefieldTriggeredAbilities)
      expect(state.stack).toHaveLength(1)
    })

    it('Leyline of Sanctity: grants controller hexproof so opponent cannot target you, while you can target yourself', () => {
      const ownBolt = makeCard('Lightning Bolt')
      const bolt = makeCard('Lightning Bolt')
      let { seats, state } = startWithOnBattlefield('Leyline of Sanctity', [ownBolt], [bolt])
      state = advanceToStep(seats, state, 'precombatMain', 2)
      seats[1].manaCounters.red = 1
      const badCast = castSpell(seats, state, 2, bolt.id, getCardSpellDefinition(bolt), { targetSeatId: 1 }, getBattlefieldTriggeredAbilities)
      expect(badCast.ok).toBe(false)

      // Controller can still target themselves!
      state = advanceToStep(seats, state, 'precombatMain', 1)
      seats[0].manaCounters.red = 1
      const okCast = castSpell(seats, state, 1, ownBolt.id, getCardSpellDefinition(ownBolt), { targetSeatId: 1 }, getBattlefieldTriggeredAbilities)
      expect(okCast.ok, okCast.error).toBe(true)
    })

    it('Leyline of Singularity: makes all nonland permanents legendary while lands stay nonlegendary', () => {
      const { seats, state } = startWithOnBattlefield('Leyline of Singularity')
      const bear = makeCard('Grizzly Bears')
      const forest = makeCard('Forest')
      seats[0].battlefieldCards.push(bear, forest)
      refreshBattlefieldRuleEffects(seats, state)
      expect(deriveCardCharacteristics(bear, state.continuousEffects ?? [], seats, state).typeLine).toContain('Legendary')
      expect(deriveCardCharacteristics(forest, state.continuousEffects ?? [], seats, state).typeLine).not.toContain('Legendary')
    })

    it('Leyline of the Guildpact: makes your nonland permanents all colors and your lands every basic land type', () => {
      const { seats, state } = startWithOnBattlefield('Leyline of the Guildpact')
      const ring = makeCard('Sol Ring')
      const mountain = makeCard('Mountain')
      const oppRing = makeCard('Sol Ring')
      seats[0].battlefieldCards.push(ring, mountain)
      seats[1].battlefieldCards.push(oppRing)
      refreshBattlefieldRuleEffects(seats, state)
      expect(deriveCardCharacteristics(ring, state.continuousEffects ?? [], seats, state).colors.sort()).toEqual(['B', 'G', 'R', 'U', 'W'])
      const landType = deriveCardCharacteristics(mountain, state.continuousEffects ?? [], seats, state).typeLine
      for (const basic of ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest']) {
        expect(landType).toContain(basic)
      }
      // Opponent's permanent is unaffected.
      expect(deriveCardCharacteristics(oppRing, state.continuousEffects ?? [], seats, state).colors).toEqual([])
    })

    it('Leyline of the Meek: gives ALL creature tokens +1/+1 (yours and opponents) and not nontoken creatures', () => {
      const { seats, state } = startWithOnBattlefield('Leyline of the Meek')
      const myToken = { id: 'tok-1', name: 'Goblin', type_line: 'Token Creature — Goblin', power: '1', toughness: '1', isToken: true, colors: ['R'], keywords: [] }
      const oppToken = { id: 'tok-2', name: 'Goblin', type_line: 'Token Creature — Goblin', power: '1', toughness: '1', isToken: true, colors: ['R'], keywords: [] }
      const bear = makeCard('Grizzly Bears')
      seats[0].battlefieldCards.push(myToken, bear)
      seats[1].battlefieldCards.push(oppToken)
      refreshBattlefieldRuleEffects(seats, state)
      expect(deriveCardCharacteristics(myToken, state.continuousEffects ?? [], seats, state).power).toBe(2)
      expect(deriveCardCharacteristics(oppToken, state.continuousEffects ?? [], seats, state).power).toBe(2)
      expect(deriveCardCharacteristics(bear, state.continuousEffects ?? [], seats, state).power).toBe(2)
    })

    it('Leyline of Transformation: prompts for creature type as it enters in pregame and adds that type in all zones', () => {
      const leyline = makeCard('Leyline of Transformation', { id: 'ley-trans' })
      const handBear = makeCard('Grizzly Bears', { id: 'hand-bear', ownerSeatId: 1 })
      const seats = [
        makeSeat(1, { handCards: [leyline, handBear, ...makeFillerCards(5, 'lt1')] }),
        makeSeat(2, { handCards: makeFillerCards(7, 'lt2') }),
      ]
      let { state } = lockAllSeats(seats, makePregameTurnState(), 1)
      ;({ state } = answerPregame(seats, state, 1, { value: leyline.id }))
      // Immediately prompts for the creature type choice as it enters!
      expect(state.pendingKeywordChoice?.chooserSeatId).toBe(1)
      expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseName')
      ;({ state } = answerPregame(seats, state, 1, { value: 'Wizard' }))
      expect(state.turnNumber).toBe(1)

      const bfLeyline = seats[0].battlefieldCards.find((c) => c.id === leyline.id)
      expect(bfLeyline?.chosenCreatureType).toBe('Wizard')
      const bfBear = makeCard('Grizzly Bears')
      seats[0].battlefieldCards.push(bfBear)
      refreshBattlefieldRuleEffects(seats, state)
      const bfType = deriveCardCharacteristics(bfBear, state.continuousEffects ?? [], seats, state).typeLine
      expect(bfType).toContain('Bear')
      expect(bfType).toContain('Wizard')
      const handType = deriveCardCharacteristics(handBear, state.continuousEffects ?? [], seats, state).typeLine
      expect(handType).toContain('Wizard')
    })

    it('Leyline of Vitality: gives your creatures +0/+1 and triggers optional +1 life when your creature enters', () => {
      const bear1 = makeCard('Grizzly Bears')
      const bear2 = makeCard('Grizzly Bears')
      let { seats, state } = startWithOnBattlefield('Leyline of Vitality', [bear1, bear2])
      state = advanceToStep(seats, state, 'precombatMain', 1)
      seats[0].manaCounters.green = 10

      // Creature 1 enters -> accept gain 1 life (40 -> 41) and gets +0/+1 (2/3).
      castSpell(seats, state, 1, bear1.id, getCardSpellDefinition(bear1), {}, getBattlefieldTriggeredAbilities)
      state = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).turnState
      resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      state = answerKeywordChoice(seats, state, 1, { value: 'yes' }, getBattlefieldTriggeredAbilities).turnState
      expect(seats[0].lifeTotal).toBe(41)
      const stats = deriveCardCharacteristics(bear1, state.continuousEffects ?? [], seats, state)
      expect(stats.power).toBe(2)
      expect(stats.toughness).toBe(3)

      // Creature 2 enters -> decline gain 1 life (stays 41).
      castSpell(seats, state, 1, bear2.id, getCardSpellDefinition(bear2), {}, getBattlefieldTriggeredAbilities)
      state = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).turnState
      resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      state = answerKeywordChoice(seats, state, 1, { value: 'no' }, getBattlefieldTriggeredAbilities).turnState
      expect(seats[0].lifeTotal).toBe(41)
    })

    it('Leyline of the Void: exiles opponent cards going to graveyard, leaves own cards and opponent tokens unexiled', () => {
      const { seats, state } = startWithOnBattlefield('Leyline of the Void')
      const oppCard = makeCard('Grizzly Bears', { ownerSeatId: 2 })
      const ownCard = makeCard('Grizzly Bears', { ownerSeatId: 1 })
      const oppToken = { id: 'opp-tok', name: 'Goblin', type_line: 'Token Creature — Goblin', ownerSeatId: 2, isToken: true }

      putCardIntoGraveyard(seats[1], oppCard, { from: 'hand', seats, turnState: state })
      expect(seats[1].exileCards.some((c) => c.id === oppCard.id)).toBe(true)
      expect(seats[1].graveyardCards.some((c) => c.id === oppCard.id)).toBe(false)

      // Own card still goes to own graveyard.
      putCardIntoGraveyard(seats[0], ownCard, { from: 'hand', seats, turnState: state })
      expect(seats[0].graveyardCards.some((c) => c.id === ownCard.id)).toBe(true)

      // Opponent token is NOT a card (CR 108.2b) -> goes to graveyard, not exile.
      putCardIntoGraveyard(seats[1], oppToken, { from: 'battlefield', seats, turnState: state })
      expect(seats[1].exileCards.some((c) => c.id === oppToken.id)).toBe(false)
    })

    it('Quicksilver, Brash Blur: starts on battlefield with haste and activates Power-up once for +1/+1 & double strike counters', () => {
      let { seats, state, card } = startWithOnBattlefield('Quicksilver, Brash Blur')
      state = advanceToStep(seats, state, 'precombatMain', 1)
      expect(hasKeyword(deriveCardCharacteristics(card, state.continuousEffects ?? [], seats, state), 'Haste')).toBe(true)

      // Entered in pregame (turn 0), so on Turn 1 Power-up costs full {4}{R}.
      seats[0].manaCounters.red = 1
      seats[0].manaCounters.colorless = 3
      expect(activateKeywordAbility(seats, state, 1, card.id, 'powerUp', undefined, getBattlefieldTriggeredAbilities).ok).toBe(false)
      seats[0].manaCounters.colorless = 4
      const up = activateKeywordAbility(seats, state, 1, card.id, 'powerUp', undefined, getBattlefieldTriggeredAbilities)
      expect(up.ok, up.error).toBe(true)
      state = resolveAllStack(seats, state)
      expect(card.plusOneCounters).toBe(1)
      expect(card.doubleStrikeCounters).toBe(1)
      expect(hasKeyword(deriveCardCharacteristics(card, state.continuousEffects ?? [], seats, state), 'Double strike')).toBe(true)

      // Power-up can only be activated once.
      seats[0].manaCounters.red = 5
      expect(activateKeywordAbility(seats, state, 1, card.id, 'powerUp', undefined, getBattlefieldTriggeredAbilities).ok).toBe(false)
    })
  })
})
