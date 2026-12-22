import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import t03 from '../server/card-scripts/authored/cards/t-03.mjs'
import { buildCardSurfacesFromDefinition } from '../server/card-scripts/compile.mjs'
import { compileOracleCardDefinition } from '../server/card-scripts/oracle-compiler/index.mjs'
import { overloadEffect } from '../server/card-scripts/overload.mjs'
import { OPERATION_REGISTRY } from '../server/engine/ops/index.mjs'
import { resetRandomIntForTests, setRandomIntForTests } from '../server/engine/random.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'

function makeCard(id: string, name: string, typeLine: string, extra: Record<string, any> = {}): any {
  return {
    id,
    name,
    type_line: typeLine,
    oracle_text: '',
    mana_cost: '',
    cmc: 0,
    colors: [],
    keywords: [],
    card_faces: [],
    tokens: [],
    ownerSeatId: 1,
    rotation: 0,
    ...extra,
  }
}

function makeSeat(id: number, overrides: Record<string, any> = {}): any {
  return {
    id,
    playerName: `Player ${id}`,
    resumeToken: `token-${id}`,
    isEliminated: false,
    lifeTotal: 40,
    startingLifeTotal: 40,
    battlefieldCards: [],
    battlefieldCount: 0,
    handCards: [],
    handCount: 0,
    graveyardCards: [],
    graveyardCount: 0,
    exileCards: [],
    exileCount: 0,
    mainDeck: [],
    deckCount: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    ...overrides,
  }
}

function makeStackProgram(program: any[], controllerSeatId = 1, sourceCard?: any, extra: Record<string, any> = {}) {
  const snap = sourceCard ?? makeCard('src-1', 'Test Source', 'Artifact', { ownerSeatId: controllerSeatId })
  return {
    id: 'stack-1',
    kind: 'triggeredAbility',
    controllerSeatId,
    ownerSeatId: controllerSeatId,
    sourceCardId: snap.id,
    cardSnapshot: structuredClone(snap),
    label: 'Test',
    targets: [],
    instructions: [{ type: 'effectProgram', program }],
    ...extra,
  }
}

function makeRuntimeState(overrides: Record<string, any> = {}) {
  return {
    ...createRulesRuntimeState(),
    rulesEnabled: true,
    turnNumber: 1,
    activeSeatId: 1,
    prioritySeatId: 1,
    step: 'precombatMain',
    passedPrioritySeatIds: [],
    stack: [],
    continuousEffects: [],
    ...overrides,
  }
}

afterEach(() => {
  resetRandomIntForTests()
})

describe('Wave 2B-1: Top-level ops & card-scripts refactors and bug fixes', () => {
  it('keeps every top-level server/engine/ops/*.mjs < 850 lines and compile.mjs < 500 lines, retiring merged tiny files and engine/overload.mjs', () => {
    const opsDir = join(process.cwd(), 'server', 'engine', 'ops')
    const opFiles = readdirSync(opsDir).filter((name) => name.endsWith('.mjs'))
    const violations: string[] = []
    for (const name of opFiles) {
      const lines = readFileSync(join(opsDir, name), 'utf8').split(/\r?\n/).length
      if (lines >= 850) violations.push(`ops/${name}: ${lines}`)
    }
    expect(violations).toEqual([])

    for (const retired of [
      'server/engine/overload.mjs',
      'server/engine/ops/piles.mjs',
      'server/engine/ops/search.mjs',
      'server/engine/ops/stack-and-mana-pool.mjs',
      'server/engine/ops/spell-copy-and-player-costs.mjs',
      'server/engine/ops/entries.mjs',
      'server/engine/ops/keyword-copies.mjs',
      'server/engine/ops/combat.mjs',
    ]) {
      expect(existsSync(join(process.cwd(), retired)), retired).toBe(false)
    }

    const compileLines = readFileSync(join(process.cwd(), 'server', 'card-scripts', 'compile.mjs'), 'utf8').split(/\r?\n/).length
    expect(compileLines).toBeLessThan(500)
    expect(OPERATION_REGISTRY.size).toBeGreaterThan(800)
    expect(typeof overloadEffect).toBe('function')
  })

  it('mills from the TOP of the library on Dredge (CR 702.52a) and updates rightSeat.deckCount on fromRightLibrary with unclaimed seats', () => {
    // 1. Dredge mills top cards (end of mainDeck), not bottom (index 0)
    const s1 = makeSeat(1, {
      mainDeck: [
        makeCard('bottom-1', 'Bottom 1', 'Instant'),
        makeCard('bottom-2', 'Bottom 2', 'Instant'),
        makeCard('top-2', 'Top 2', 'Instant'),
        makeCard('top-1', 'Top 1', 'Instant'),
      ],
      deckCount: 4,
      graveyardCards: [
        makeCard('dredger', 'Golgari Grave-Troll', 'Creature — Troll Skeleton', {
          keywords: ['Dredge'],
          keywordValues: { Dredge: 2 },
        }),
      ],
      graveyardCount: 1,
    })
    const state = createRulesRuntimeState([s1], { turnNumber: 1, activeSeatId: 1, step: 'precombatMain' })
    state.stack = [makeStackProgram([{ op: 'draw', players: 'you', amount: 1 }])]
    expect(resolveTopOfStack([s1], state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    const res = resolvePendingKeywordChoice([s1], state, 1, { value: 'dredger' })
    expect(res.ok).toBe(true)
    expect(s1.handCards.map((c: any) => c.id)).toEqual(['dredger'])
    expect(s1.graveyardCards.map((c: any) => c.id)).toEqual(['top-1', 'top-2'])
    expect(s1.mainDeck.map((c: any) => c.id)).toEqual(['bottom-1', 'bottom-2'])
    expect(s1.deckCount).toBe(2)
    expect(res.events).toContainEqual(expect.objectContaining({ type: 'cards-milled', seatId: 1, cardIds: ['top-1', 'top-2'] }))

    // 2. fromRightLibrary works with unclaimed headless seats (no resumeToken) and updates rightSeat.deckCount
    const u1 = makeSeat(1, { resumeToken: undefined, mainDeck: [makeCard('d1', 'D1', 'Land')], deckCount: 1 })
    const u2 = makeSeat(2, { resumeToken: undefined, mainDeck: [makeCard('d2', 'D2', 'Land')], deckCount: 1 })
    const st2 = createRulesRuntimeState([u1, u2], { turnNumber: 1, activeSeatId: 1, step: 'precombatMain' })
    st2.stack = [makeStackProgram([{ op: 'draw', players: 'all', amount: 1, fromRightLibrary: true }])]
    expect(resolveTopOfStack([u1, u2], st2).ok).toBe(true)
    expect(u1.handCards.map((c: any) => c.id)).toEqual(['d2'])
    expect(u2.handCards.map((c: any) => c.id)).toEqual(['d1'])
    expect(u1.deckCount).toBe(0)
    expect(u2.deckCount).toBe(0)
  })

  it('unwraps array bindings in putHandCreatureOntoBattlefield and routes through putPermanentCardOntoBattlefield entry counters & replacements', () => {
    const triskelion = makeCard('hand-c1', 'Triskelion', 'Artifact Creature — Construct', {
      mana_cost: '{6}',
      cmc: 6,
      power: '1',
      toughness: '1',
      oracle_text: 'Triskelion enters with three +1/+1 counters on it.\nRemove a +1/+1 counter from Triskelion: It deals 1 damage to any target.',
    })
    const backup = makeCard('hand-c2', 'Grizzly Bears', 'Creature — Bear')
    const s1 = makeSeat(1, {
      handCards: [triskelion, backup],
      handCount: 2,
      battlefieldCards: [],
      battlefieldCount: 0,
    })
    const s2 = makeSeat(2)
    const state = makeRuntimeState()
    state.stack = [makeStackProgram([
      { do: 'chooseObjects', chooser: 'you', bind: 'chosenCreature', min: 1, max: 1, prompt: 'Choose', from: { cards: { player: 'you', zones: [{ zone: 'hand' }] } } },
      { op: 'putHandCreatureOntoBattlefield', cardFrom: 'chosenCreature' },
    ])]
    expect(resolveTopOfStack([s1, s2], state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(resolvePendingKeywordChoice([s1, s2], state, 1, { cardIds: ['hand-c1'] }).ok).toBe(true)
    expect(s1.handCount).toBe(1)
    const entered = s1.battlefieldCards.find((c: any) => c.id === 'hand-c1')
    expect(entered).toBeDefined()
    // Entry counters & battlefieldTimestamp from putPermanentCardOntoBattlefield!
    expect(getCounterAmount(entered, '+1/+1')).toBe(3)
    expect(entered!.battlefieldTimestamp).toBeGreaterThanOrEqual(1)
  })

  it('enforces opponent discard prohibition on discardHand and stopIfArtifact in simultaneous discard', () => {
    // 1. Tamiyo, Collector of Tales prevents opponent-caused discardHand
    const tamiyo = makeCard('tamiyo', 'Tamiyo, Collector of Tales', 'Legendary Planeswalker — Tamiyo', {
      ownerSeatId: 2,
      sculptingSteelCopied: true,
      copiedCardRuleDefinition: { opponentsCantCauseDiscardOrSacrifice: [true] },
    })
    const s1 = makeSeat(1)
    const s2 = makeSeat(2, {
      battlefieldCards: [tamiyo],
      battlefieldCount: 1,
      handCards: [makeCard('h1', 'Mountain', 'Basic Land — Mountain', { ownerSeatId: 2 })],
      handCount: 1,
    })
    const state = makeRuntimeState()
    state.stack = [makeStackProgram([{ op: 'discardHand', player: { seat: 2 }, bind: 'disc' }], 1)]
    expect(resolveTopOfStack([s1, s2], state).ok).toBe(true)
    expect(s2.handCards).toHaveLength(1)

    // 2. Simultaneous discard respects stopIfArtifact after first artifact choice
    const p1 = makeSeat(1, {
      handCards: [
        makeCard('a1', 'Sol Ring', 'Artifact', { ownerSeatId: 1 }),
        makeCard('l1', 'Plains', 'Basic Land — Plains', { ownerSeatId: 1 }),
      ],
      handCount: 2,
    })
    const p2 = makeSeat(2, { handCards: [], handCount: 0 })
    const st2 = makeRuntimeState()
    st2.stack = [makeStackProgram([{ op: 'discard', players: 'all', count: 2, stopIfArtifact: true }], 1)]
    expect(resolveTopOfStack([p1, p2], st2)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    const afterPick = resolvePendingKeywordChoice([p1, p2], st2, 1, { value: 'a1' })
    expect(afterPick.ok).toBe(true)
    expect(afterPick.pendingKeywordChoice).toBeFalsy()
    expect(p1.handCards.map((c: any) => c.id)).toEqual(['l1'])
    expect(p1.graveyardCards.map((c: any) => c.id)).toEqual(['a1'])
  })

  it('preserves graveyard cards when Grafdigger-style prohibition blocks assimilate and allows permanent//spell DFCs', () => {
    const cage = makeCard('cage', "Grafdigger's Cage", 'Artifact', {
      sculptingSteelCopied: true,
      copiedCardRuleDefinition: { cantEnterFromGraveyard: 'creatures' },
    })
    const gyCreature = makeCard('gy-bear', 'Grizzly Bears', 'Creature — Bear', { ownerSeatId: 2 })
    const advCreature = makeCard('adv-knight', 'Bonecrusher Giant // Stomp', 'Creature — Giant // Instant — Adventure', { ownerSeatId: 2 })
    const s1 = makeSeat(1, { battlefieldCards: [cage], battlefieldCount: 1 })
    const s2 = makeSeat(2, {
      graveyardCards: [gyCreature],
      graveyardCount: 1,
      exileCards: [advCreature],
      exileCount: 1,
    })
    const state = makeRuntimeState()
    state.stack = [makeStackProgram([
      { op: 'assimilate', card: 'gy-bear', bind: 'blocked' },
      { op: 'assimilate', card: 'adv-knight', bind: 'allowed' },
    ], 1)]
    expect(resolveTopOfStack([s1, s2], state).ok).toBe(true)
    // gy-bear stays in graveyard, NOT deleted from the game!
    expect(s2.graveyardCards.map((c: any) => c.id)).toEqual(['gy-bear'])
    expect(s2.graveyardCount).toBe(1)
    // Creature // Instant Adventure enters battlefield assimilated!
    expect(s1.battlefieldCards.some((c: any) => c.id === 'adv-knight')).toBe(true)
    expect(s2.exileCount).toBe(0)
  })

  it('fixes unset-mechanics ricochetTrigger target legality, gerrymanderLands attachment cleanup, and commander words', () => {
    // 1. ricochetTrigger checks hexproof on winning player
    const bolt = {
      id: 'spell-1',
      kind: 'spell',
      controllerSeatId: 1,
      ownerSeatId: 1,
      sourceCardId: 'bolt-card',
      cardSnapshot: makeCard('bolt-card', 'Lava Spike', 'Sorcery'),
      targetSeatId: 3,
      targets: [{ seatId: 3, requirePlayer: true }],
      instructions: [{ type: 'effectProgram', targets: [{ seatId: 'targetSeat', requirePlayer: true }], targetSeatId: 3, program: [] }],
    }
    const s1 = makeSeat(1)
    const s2 = makeSeat(2)
    const s3 = makeSeat(3)
    const rolls = [5, 0, 5] // seat 2 rolls lowest (1), but seat 2 has hexproof!
    setRandomIntForTests(() => rolls.shift() ?? 0)
    const state = makeRuntimeState()
    state.stack = [
      bolt,
      makeStackProgram([
        { op: 'restrictPlayers', players: { seat: 2 }, restriction: 'hexproof' },
        { op: 'ricochetTrigger' },
      ], 3, undefined, { eventStackObjectId: 'spell-1' }),
    ]
    expect(resolveTopOfStack([s1, s2, s3], state).ok).toBe(true)
    expect(bolt.targetSeatId).toBe(3) // illegal target seat 2 rejected!

    // 2. gerrymanderLands detaches Auras/Equipment and removes lands from combat
    setRandomIntForTests(() => 0)
    const land = makeCard('land-1', 'Animated Forest', 'Basic Land — Forest', { ownerSeatId: 1 })
    const equip = makeCard('eq-1', 'Bonesplitter', 'Artifact — Equipment', { ownerSeatId: 1, attachedToCardId: 'land-1' })
    const gs1 = makeSeat(1, { battlefieldCards: [land, equip], battlefieldCount: 2 })
    const gState = makeRuntimeState({ step: 'declareAttackers' })
    gState.attackers = [{ cardId: 'land-1', defenderSeatId: 2 }]
    gState.stack = [makeStackProgram([{ op: 'gerrymanderLands' }], 1)]
    expect(resolveTopOfStack([gs1], gState).ok).toBe(true)
    expect(equip.attachedToCardId).toBeUndefined()
    expect(gState.attackers).toEqual([])

    // 3. chooseMagicWord includes words from seat.commanderCard
    const cs1 = makeSeat(1, {
      commanderCard: makeCard('cmd-1', 'Zaxara, the Exemplary', 'Legendary Creature — Nightmare Hydra'),
    })
    const cState = makeRuntimeState()
    cState.stack = [makeStackProgram([{ op: 'chooseMagicWord', minLength: 6, bind: 'word' }], 1)]
    expect(resolveTopOfStack([cs1], cState)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    const opts = cState.pendingKeywordChoice.decision.options.map((o: any) => o.value)
    expect(opts).toContain('zaxara')
  })

  it('prompts Seat 3 in Tug of War startSubgame when Seat 2 has zero library permanents', () => {
    const s1 = makeSeat(1, { mainDeck: [makeCard('p1', 'Forest', 'Basic Land — Forest', { ownerSeatId: 1 })], deckCount: 1 })
    const s2 = makeSeat(2, { mainDeck: [makeCard('i2', 'Opt', 'Instant', { ownerSeatId: 2 })], deckCount: 1 })
    const s3 = makeSeat(3, { mainDeck: [makeCard('p3', 'Plains', 'Basic Land — Plains', { ownerSeatId: 3 })], deckCount: 1 })
    const state = createRulesRuntimeState([s1, s2, s3], { turnNumber: 1, activeSeatId: 1, step: 'precombatMain' })
    state.stack = [makeStackProgram([{ op: 'startSubgame', variant: 'tugOfWar' }], 1)]
    expect(resolveTopOfStack([s1, s2, s3], state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice.decision.chooserSeatId).toBe(1)

    const afterSeat1 = resolvePendingKeywordChoice([s1, s2, s3], state, 1, { type: 'chooseObjects', cardIds: ['p1'] })
    expect(afterSeat1.ok).toBe(true)
    expect(afterSeat1.pendingKeywordChoice).toBe(true)
    expect(state.pendingKeywordChoice.decision.chooserSeatId).toBe(3)
  })

  it('clamps addEnergy to 999, keeps extraTurnIds aligned in resolveTimesifter, and enforces cantChangeControl', () => {
    // 1. addEnergy clamps to 999 without failing
    const s1 = makeSeat(1, { energyCounters: 998 })
    const state = createRulesRuntimeState([s1], { turnNumber: 1, activeSeatId: 1, step: 'precombatMain' })
    state.stack = [makeStackProgram([{ op: 'addEnergy', players: 'you', amount: 5 }], 1)]
    const energyRes = resolveTopOfStack([s1], state)
    expect(energyRes.ok).toBe(true)
    expect(s1.energyCounters).toBe(999)
    expect(energyRes.events).toContainEqual({ type: 'counter-added', seatId: 1, counterType: 'energy', amount: 1 })

    // 2. resolveTimesifter keeps extraTurnIds aligned when extraTurnIds is active
    const ts1 = makeSeat(1, { mainDeck: [makeCard('hi', 'Draco', 'Artifact Creature', { cmc: 16, ownerSeatId: 1 })], deckCount: 1 })
    const ts2 = makeSeat(2, { mainDeck: [makeCard('lo', 'Ornithopter', 'Artifact Creature', { cmc: 0, ownerSeatId: 2 })], deckCount: 1 })
    const tState = createRulesRuntimeState([ts1, ts2], { turnNumber: 1, activeSeatId: 1, step: 'upkeep' })
    tState.extraTurnSeatIds = [2]
    tState.extraTurnIds = ['named-turn-1']
    tState.stack = [makeStackProgram([{ op: 'resolveTimesifter' }], 1)]
    expect(resolveTopOfStack([ts1, ts2], tState).ok).toBe(true)
    expect(tState.extraTurnSeatIds).toEqual([2, 1])
    expect(tState.extraTurnIds).toEqual(['named-turn-1', null])

    // 3. gainControlUntilEndOfTurn and restoreOwnerControl respect cantChangeControl
    const locked = makeCard('locked-c', 'Guardian BeastTarget', 'Artifact Creature', { ownerSeatId: 1 })
    const cs1 = makeSeat(1)
    const cs2 = makeSeat(2, { battlefieldCards: [locked], battlefieldCount: 1 })
    const cState = createRulesRuntimeState([cs1, cs2], { turnNumber: 1, activeSeatId: 1, step: 'precombatMain' })
    cState.continuousEffects.push({
      id: 'lock-1',
      targetCardId: 'locked-c',
      layer: 'ability',
      duration: 'permanent',
      timestamp: 1,
      operation: { type: 'cantChangeControl' },
    })
    cState.stack = [makeStackProgram([
      { op: 'gainControlUntilEndOfTurn', objects: { card: 'locked-c' } },
      { op: 'restoreOwnerControl', cardTypes: 'permanent' },
    ], 1)]
    expect(resolveTopOfStack([cs1, cs2], cState).ok).toBe(true)
    expect(cs2.battlefieldCards.map((c: any) => c.id)).toEqual(['locked-c'])
    expect(cs1.battlefieldCards).toHaveLength(0)
  })

  it('stamps monotonic timestamps in augmentHost, respects count+anyOwner in bindRandomHandCard, and treats face-down permanents as MV 0 in bindLowestManaValue', () => {
    // 1. augmentHost stamps unique UUIDs + monotonic timestamps
    const host = makeCard('host-1', 'Adorable Kitten', 'Host Creature — Cat', { ownerSeatId: 1 })
    const s1 = makeSeat(1, { battlefieldCards: [host], battlefieldCount: 1 })
    const state = createRulesRuntimeState([s1], { turnNumber: 1, activeSeatId: 1, step: 'precombatMain' })
    state.nextEffectTimestamp = 10
    state.stack = [makeStackProgram([
      { op: 'augmentHost', host: { card: 'host-1' }, powerBonus: 2, toughnessBonus: 2, addKeywords: ['Trample'] },
    ], 1)]
    expect(resolveTopOfStack([s1], state).ok).toBe(true)
    expect(state.continuousEffects).toHaveLength(2)
    expect(state.continuousEffects[0].timestamp).toBe(10)
    expect(state.continuousEffects[1].timestamp).toBe(11)
    expect(state.continuousEffects[0].id).not.toBe(state.continuousEffects[1].id)

    // 2. bindRandomHandCard respects count with anyOwner: true and bindLowestManaValue gives MV 0 to face-down battlefield permanents
    setRandomIntForTests(() => 0)
    const faceDownBig = makeCard('fd-1', 'Colossus', 'Creature', {
      cmc: 9,
      isFlipped: true,
      isMorphedFaceDown: true,
      ownerSeatId: 1,
    })
    const faceUpTwo = makeCard('fu-2', 'Bear', 'Creature — Bear', { cmc: 2, ownerSeatId: 1 })
    const bs1 = makeSeat(1, {
      battlefieldCards: [faceDownBig, faceUpTwo],
      battlefieldCount: 2,
      exileCards: [makeCard('ex-1', 'Ex 1', 'Instant', { ownerSeatId: 1 })],
      exileCount: 1,
    })
    const bs2 = makeSeat(2, {
      exileCards: [makeCard('ex-2', 'Ex 2', 'Instant', { ownerSeatId: 2 })],
      exileCount: 1,
    })
    const bState = createRulesRuntimeState([bs1, bs2], { turnNumber: 1, activeSeatId: 1, step: 'precombatMain' })
    let capturedRandom: any = null
    let capturedLowest: any = null
    const bindRand = OPERATION_REGISTRY.get('bindRandomHandCard')!
    const bindLow = OPERATION_REGISTRY.get('bindLowestManaValue')!
    const ctx: any = {
      seats: [bs1, bs2],
      turnState: bState,
      stackObject: makeStackProgram([], 1),
      bindings: { bothBf: [{ cardId: 'fd-1', seatId: 1 }, { cardId: 'fu-2', seatId: 1 }] },
      events: [],
    }
    bindRand.execute(ctx, { player: 'you', zone: 'exile', anyOwner: true, count: 2, bind: 'pickedExile' })
    bindLow.execute(ctx, { cards: 'bothBf', bind: 'lowestMv' })
    capturedRandom = ctx.bindings.pickedExile
    capturedLowest = ctx.bindings.lowestMv
    expect(capturedRandom).toHaveLength(2)
    expect(capturedLowest).toEqual([{ cardId: 'fd-1', seatId: 1 }])
  })

  it('compiles modal triggers with intervening-if & graveyard zone, parses Demonstrate, and authors The Chain Veil with end-step trigger + loyalty extra activation', () => {
    // 1. Modal trigger with intervening-if attaches condition and resolution-time if guard on each mode
    const modalIfDef = compileOracleCardDefinition({
      name: 'Test Modal Intervening',
      type_line: 'Creature — Wizard',
      mana_cost: '{2}{U}',
      oracle_text: 'At the beginning of your upkeep, if a creature died this turn, choose one —\n• Draw a card.\n• You gain 2 life.',
    })
    const modalTrig = modalIfDef?.face?.abilities?.[0]
    expect(modalTrig).toMatchObject({
      kind: 'triggered',
      trigger: 'yourUpkeep',
      condition: { compare: { watcher: 'creaturesDiedThisTurn' }, is: 'gte', to: 1 },
    })
    expect(modalTrig.modes).toHaveLength(2)
    expect(modalTrig.modes[0].effect[0].program[0]).toMatchObject({
      do: 'if',
      condition: { compare: { watcher: 'creaturesDiedThisTurn' }, is: 'gte', to: 1 },
    })

    // 2. Modal graveyard trigger attaches zone: 'graveyard'
    const modalGyDef = compileOracleCardDefinition({
      name: 'Test Modal Graveyard',
      type_line: 'Creature — Spirit',
      mana_cost: '{1}{B}',
      oracle_text: 'At the beginning of your upkeep, if this card is in your graveyard, choose one —\n• You gain 1 life.\n• Each opponent loses 1 life.',
    })
    expect(modalGyDef?.face?.abilities?.[0]?.zone).toBe('graveyard')

    // 3. Demonstrate bare keyword is reachable on instants/sorceries
    const demoDef = compileOracleCardDefinition({
      name: 'Test Demonstrate Spell',
      type_line: 'Sorcery',
      mana_cost: '{1}{R}',
      oracle_text: 'Demonstrate\nDraw two cards.',
    })
    expect(demoDef?.face?.abilities?.[0]).toMatchObject({
      kind: 'spell',
      demonstrate: true,
    })

    // 4. Authored The Chain Veil has both {4}, {T} loyalty extra activation and yourEndStep intervening-if 2-life loss
    const chainVeilDef = (t03 as any[]).find((entry) => entry.name === 'The Chain Veil')
    expect(chainVeilDef).toBeDefined()
    const surfaces = buildCardSurfacesFromDefinition({
      id: '0415cc0e-979e-42cc-a56d-88d13153a7de',
      name: 'The Chain Veil',
      type_line: 'Legendary Artifact',
      mana_cost: '{4}',
      oracle_text: chainVeilDef.oracleText,
    }, chainVeilDef)
    expect(surfaces?.activated?.activatedAbilities).toContainEqual(expect.objectContaining({
      manaCost: { generic: 4 },
      tapCost: true,
      sorcerySpeed: true,
    }))
    expect(surfaces?.rule?.triggeredAbilities).toHaveLength(1)
    expect(surfaces?.rule?.triggeredAbilities[0]).toMatchObject({
      eventType: 'turn-end-step-begins',
      filterSeatId: 'controller',
      interveningIf: { not: { fact: 'loyaltyAbilityActivatedThisTurn' } },
    })
  })
})
