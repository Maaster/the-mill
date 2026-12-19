import { describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardLandRulesDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { startProcedure } from '../server/engine/index.mjs'
import { activateManaAbility, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { sanitizeRulesRuntimeState } from '../server/engine/rules-runtime.mjs'
import { getPublicTurnState } from '../server/table-view.mjs'

// CR 605.3b + CR 616.1: activating a mana ability pays costs, taps the land,
// and adds mana immediately. Post-mana damage/life-gain events run in a
// resumable procedure that pauses at the event when replacement choices apply,
// then completes and restores priority (or a suspended outer payCost choice).

function makeLand(overrides: Record<string, unknown>): any {
  const card: Record<string, unknown> = {
    type_line: 'Land',
    ownerSeatId: 1,
    rotation: 0,
    mana_cost: '',
    cmc: 0,
    colors: [],
    keywords: [],
    card_faces: [],
    tokens: [],
    ...overrides,
  }
  card.landRulesDefinition = getCardLandRulesDefinition(card)
  return card
}

function createGame(replacementEffects: Record<string, unknown>[] = [], extras: {
  seat1Life?: number
  seat2Life?: number
  seat1Battlefield?: Record<string, unknown>[]
  seat2Battlefield?: Record<string, unknown>[]
} = {}): any {
  const reef = makeLand({
    id: 'reef',
    name: 'Shivan Reef',
    produced_mana: ['C', 'U', 'R'],
    oracle_text: '{T}: Add {C}.\n{T}: Add {U} or {R}. This land deals 1 damage to you.',
  })
  const seats = [
    {
      id: 1,
      resumeToken: 'one',
      lifeTotal: extras.seat1Life ?? 40,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      handCards: [],
      battlefieldCards: extras.seat1Battlefield ?? [reef],
      graveyardCards: [],
      exileCards: [],
      mainDeck: [{ id: 'top-1', name: 'Top One' }, { id: 'top-2', name: 'Top Two' }],
    },
    {
      id: 2,
      resumeToken: 'two',
      lifeTotal: extras.seat2Life ?? 40,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      handCards: [],
      battlefieldCards: extras.seat2Battlefield ?? [],
      graveyardCards: [],
      exileCards: [],
      mainDeck: [],
    },
  ]
  const turnState: any = {
    turnNumber: 1,
    activeSeatId: 1,
    rulesEnabled: true,
    step: 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    stack: [],
    continuousEffects: [],
    replacementEffects,
  }
  return { seats, turnState, reef }
}

const EXILE_THEN_PREVENT = [
  { id: 'exile-first', eventType: 'damage', operation: { type: 'exileCardsForDamage' }, sourceCardId: 'reef', timestamp: 1 },
  { id: 'prevent-second', eventType: 'damage', operation: { type: 'prevent' }, sourceCardId: 'reef', timestamp: 2 },
]

describe('mana ability resumable replacement choices (#328)', () => {
  it('taps and adds mana immediately (CR 605.3b), pauses at damage replacement order, then finishes', () => {
    const { seats, turnState, reef } = createGame(structuredClone(EXILE_THEN_PREVENT))
    const started: any = activateManaAbility(seats, turnState, 1, 'reef', 'red')
    expect(started).toMatchObject({ ok: true, pendingReplacementOrder: true, pendingKeywordChoice: true, waitingForChoice: true })
    // CR 605.3b: cost paid, land tapped, and mana added before pausing at the damage event.
    expect(reef.rotation).toBe(90)
    expect(seats[0].manaCounters).toMatchObject({ red: 1 })
    // Damage has not happened yet: life and library are untouched.
    expect(seats[0].lifeTotal).toBe(40)
    expect(seats[0].mainDeck).toHaveLength(2)
    expect(turnState.pendingKeywordChoice?.decision).toMatchObject({
      type: 'orderObjects',
      chooserSeatId: 1,
      options: [{ id: 'exile-first' }, { id: 'prevent-second' }],
    })
    // Public view never leaks internal pendingProcedure.
    expect(getPublicTurnState(turnState).pendingProcedure).toBeUndefined()

    // Prevention first: no damage is left to exile cards for.
    const result: any = resolvePendingKeywordChoice(seats, turnState, 1, { values: ['prevent-second', 'exile-first'] },
      getBattlefieldTriggeredAbilities)
    expect(result.ok, result.error).toBe(true)
    expect(reef.rotation).toBe(90)
    expect(seats[0].manaCounters).toMatchObject({ red: 1 })
    expect(seats[0].lifeTotal).toBe(40)
    expect(seats[0].mainDeck).toHaveLength(2)
    expect(turnState.pendingProcedure).toBeUndefined()
    expect(turnState.pendingKeywordChoice).toBeNull()
    // The activating player keeps priority.
    expect(turnState.prioritySeatId).toBe(1)
  })

  it('applies the chosen order when the other effect goes first', () => {
    const { seats, turnState, reef } = createGame(structuredClone(EXILE_THEN_PREVENT))
    expect(activateManaAbility(seats, turnState, 1, 'reef', 'red')).toMatchObject({ pendingReplacementOrder: true })
    expect(reef.rotation).toBe(90)
    expect(seats[0].manaCounters).toMatchObject({ red: 1 })
    expect(seats[0].mainDeck).toHaveLength(2)

    const result: any = resolvePendingKeywordChoice(seats, turnState, 1, { values: ['exile-first', 'prevent-second'] },
      getBattlefieldTriggeredAbilities)
    expect(result.ok, result.error).toBe(true)
    expect(reef.rotation).toBe(90)
    // The damage became exiling the top card instead.
    expect(seats[0].mainDeck).toHaveLength(1)
    expect(seats[0].lifeTotal).toBe(40)
  })

  it('activates at once when the order does not matter', () => {
    const { seats, turnState, reef } = createGame([EXILE_THEN_PREVENT[1]])
    const result: any = activateManaAbility(seats, turnState, 1, 'reef', 'red')
    expect(result.ok, result.error).toBe(true)
    expect(result.pendingReplacementOrder).toBeUndefined()
    expect(reef.rotation).toBe(90)
    expect(seats[0].lifeTotal).toBe(40)
    expect(turnState.pendingKeywordChoice).toBeUndefined()
  })

  it('activates at once for a mana ability without damage', () => {
    const { seats, turnState, reef } = createGame(structuredClone(EXILE_THEN_PREVENT))
    const result: any = activateManaAbility(seats, turnState, 1, 'reef', 'colorless')
    expect(result.ok, result.error).toBe(true)
    expect(result.pendingReplacementOrder).toBeUndefined()
    expect(reef.rotation).toBe(90)
    expect(seats[0].manaCounters).toMatchObject({ colorless: 1 })
  })

  it('pauses a pain land during an open payCost decision, persists cleanly, and restores payCost with canPay: true', () => {
    const { seats, turnState, reef } = createGame(structuredClone(EXILE_THEN_PREVENT))
    // Open an outer payCost procedure asking seat 1 for {R} (currently unaffordable).
    const outerStart = startProcedure(seats, turnState, {
      kind: 'effect',
      controllerSeatId: 2,
      label: 'Tax payment',
      program: [{
        do: 'payCost',
        payer: { seat: 1 },
        mana: { red: 1 },
        prompt: 'Pay {R}?',
        then: [],
      }],
    })
    expect(outerStart.status).toBe('waiting')
    const outerProcId = turnState.pendingProcedure.id
    expect(turnState.pendingKeywordChoice?.decision).toMatchObject({ type: 'payCost', canPay: false })

    // Seat 1 taps Shivan Reef for {R} while payCost is open (CR 605.3a).
    const started: any = activateManaAbility(seats, turnState, 1, 'reef', 'red')
    expect(started).toMatchObject({ ok: true, pendingReplacementOrder: true, waitingForChoice: true })
    expect(reef.rotation).toBe(90)
    expect(seats[0].manaCounters).toMatchObject({ red: 1 })
    expect(turnState.pendingKeywordChoice?.decision).toMatchObject({ type: 'orderObjects', chooserSeatId: 1 })
    expect(turnState.pendingProcedure?.kind).toBe('manaAbility')
    expect(turnState.pendingProcedure?.id).not.toBe(outerProcId)

    // Verify sanitizeRulesRuntimeState preserves nested manaAbilityResume + outer procedure.
    const sanitized = sanitizeRulesRuntimeState(structuredClone(turnState))
    expect(sanitized.pendingProcedure?.id).toBe(turnState.pendingProcedure.id)
    expect(sanitized.pendingProcedure?.manaAbilityResume?.savedOuter?.pendingProcedure?.id).toBe(outerProcId)

    // Answer the damage replacement order -> outer payCost is restored and now affordable!
    const resumed: any = resolvePendingKeywordChoice(seats, turnState, 1, { values: ['prevent-second', 'exile-first'] },
      getBattlefieldTriggeredAbilities)
    expect(resumed.ok, resumed.error).toBe(true)
    expect(resumed.waitingForChoice).toBe(true)
    expect(turnState.pendingProcedure?.id).toBe(outerProcId)
    expect(turnState.pendingKeywordChoice).toMatchObject({
      procedureId: outerProcId,
      chooserSeatId: 1,
      decision: { type: 'payCost', canPay: true },
    })
  })

  it('orders life-gain replacement effects on Grove of the Burnwillows (opponent life gain)', () => {
    const grove = makeLand({
      id: 'grove',
      name: 'Grove of the Burnwillows',
      produced_mana: ['C', 'R', 'G'],
      oracle_text: '{T}: Add {C}.\n{T}: Add {R} or {G}. Each opponent gains 1 life.',
    })
    const lifeReplacements = [
      { id: 'boon', eventType: 'life-gain', operation: { type: 'doubleLifeGain' }, sourceCardId: 'grove', timestamp: 1 },
      { id: 'cleric', eventType: 'life-gain', operation: { type: 'modifyAmount', amount: 1 }, sourceCardId: 'grove', timestamp: 2 },
    ]
    const { seats, turnState } = createGame(structuredClone(lifeReplacements), { seat1Battlefield: [grove] })

    // Seat 1 taps Grove for red -> seat 2 (affected opponent) chooses life-gain replacement order!
    const started: any = activateManaAbility(seats, turnState, 1, 'grove', 'red')
    expect(started).toMatchObject({ ok: true, pendingReplacementOrder: true, waitingForChoice: true })
    expect(grove.rotation).toBe(90)
    expect(seats[0].manaCounters).toMatchObject({ red: 1 })
    expect(seats[1].lifeTotal).toBe(40)
    expect(turnState.pendingKeywordChoice?.decision).toMatchObject({
      type: 'orderObjects',
      chooserSeatId: 2,
      options: [{ id: 'boon' }, { id: 'cleric' }],
    })

    // Cleric (+1) then Boon (x2): (1 + 1) * 2 = 4 life gained.
    const res: any = resolvePendingKeywordChoice(seats, turnState, 2, { values: ['cleric', 'boon'] },
      getBattlefieldTriggeredAbilities)
    expect(res.ok, res.error).toBe(true)
    expect(seats[1].lifeTotal).toBe(44)
    expect(turnState.prioritySeatId).toBe(1)
  })

  it('orders life-gain replacement effects on Springjack Pasture (controller lifeGainX with Tainted Remedy)', () => {
    const pasture = makeLand({
      id: 'pasture',
      name: 'Springjack Pasture',
      produced_mana: ['C', 'W', 'U', 'B', 'R', 'G'],
      oracle_text: '{T}: Add {C}.\n{4}, {T}: Create a 0/1 white Goat creature token.\n{T}, Sacrifice X Goats: Add X mana of any one color. You gain X life.',
    })
    const goat = {
      id: 'goat-1',
      name: 'Goat',
      type_line: 'Creature — Goat',
      ownerSeatId: 1,
      rotation: 0,
      power: '0',
      toughness: '1',
      colors: ['W'],
      keywords: [],
      card_faces: [],
      tokens: [],
      isToken: true,
    }
    const lifeReplacements = [
      { id: 'boon', eventType: 'life-gain', operation: { type: 'doubleLifeGain' }, sourceCardId: 'pasture', timestamp: 1 },
      { id: 'remedy', eventType: 'life-gain', operation: { type: 'lifeGainToLoss' }, sourceCardId: 'pasture', timestamp: 2 },
    ]
    const { seats, turnState } = createGame(structuredClone(lifeReplacements), { seat1Battlefield: [pasture, goat] })

    // Activate Springjack Pasture sacrificing X=1 Goat for white mana + 1 life.
    const started: any = activateManaAbility(seats, turnState, 1, 'pasture', 'white', 1, 1)
    expect(started).toMatchObject({ ok: true, pendingReplacementOrder: true, waitingForChoice: true })
    expect(pasture.rotation).toBe(90)
    expect(seats[0].manaCounters).toMatchObject({ white: 1 })
    expect(seats[0].battlefieldCards.some((c: any) => c.id === 'goat-1')).toBe(false)
    expect(seats[0].lifeTotal).toBe(40)
    expect(turnState.pendingKeywordChoice?.decision).toMatchObject({
      type: 'orderObjects',
      chooserSeatId: 1,
      options: [{ id: 'boon' }, { id: 'remedy' }],
    })

    // Remedy first turns gain into loss (1 life lost), so Boon no longer applies -> 39 life.
    const res: any = resolvePendingKeywordChoice(seats, turnState, 1, { values: ['remedy', 'boon'] },
      getBattlefieldTriggeredAbilities)
    expect(res.ok, res.error).toBe(true)
    expect(seats[0].lifeTotal).toBe(39)
    expect(turnState.prioritySeatId).toBe(1)
  })

  it('orders Overabundance triggered-mana damage both via land mana ability and via engine addMana op', () => {
    const forest = makeLand({
      id: 'forest-1',
      name: 'Forest',
      type_line: 'Basic Land — Forest',
      produced_mana: ['G'],
      oracle_text: '({T}: Add {G}.)',
    })
    const overabundance = {
      id: 'over-1',
      name: 'Overabundance',
      type_line: 'Enchantment',
      ownerSeatId: 1,
      mana_cost: '{1}{R}{G}',
      cmc: 3,
      colors: ['R', 'G'],
      keywords: [],
      card_faces: [],
      tokens: [],
      oracle_text: 'Whenever a player taps a land for mana, that player adds one mana of any type that land produced, and this enchantment deals 1 damage to the player.',
    }
    const damageReplacements = [
      { id: 'exile-first', eventType: 'damage', operation: { type: 'exileCardsForDamage' }, sourceCardId: 'over-1', timestamp: 1 },
      { id: 'prevent-second', eventType: 'damage', operation: { type: 'prevent' }, sourceCardId: 'over-1', timestamp: 2 },
    ]

    // 1) Land mana ability (activateManaAbility):
    const g1 = createGame([], { seat1Battlefield: [forest, overabundance] })
    refreshBattlefieldRuleEffects(g1.seats, g1.turnState)
    g1.turnState.replacementEffects.push(...structuredClone(damageReplacements))
    const tapRes: any = activateManaAbility(g1.seats, g1.turnState, 1, 'forest-1')
    expect(tapRes).toMatchObject({ ok: true, pendingReplacementOrder: true, waitingForChoice: true })
    // Land is tapped and BOTH base {G} + Overabundance triggered {G} are in pool already!
    expect(forest.rotation).toBe(90)
    expect(g1.seats[0].manaCounters).toMatchObject({ green: 2 })
    expect(g1.seats[0].mainDeck).toHaveLength(2)
    const landDone: any = resolvePendingKeywordChoice(g1.seats, g1.turnState, 1, { values: ['exile-first', 'prevent-second'] },
      getBattlefieldTriggeredAbilities)
    expect(landDone.ok, landDone.error).toBe(true)
    expect(g1.seats[0].mainDeck).toHaveLength(1)
    expect(g1.seats[0].lifeTotal).toBe(40)

    // 2) Engine `addMana` op (when a tapped land's mana ability runs as an engine program):
    const forest2 = makeLand({
      id: 'forest-2',
      name: 'Forest',
      type_line: 'Basic Land — Forest',
      produced_mana: ['G'],
      oracle_text: '({T}: Add {G}.)',
    })
    const g2 = createGame([], { seat1Battlefield: [forest2, structuredClone(overabundance)] })
    refreshBattlefieldRuleEffects(g2.seats, g2.turnState)
    g2.turnState.replacementEffects.push(...structuredClone(damageReplacements))
    const stackObj = {
      id: 'mana-op-1',
      kind: 'activatedAbility',
      controllerSeatId: 1,
      sourceCardId: 'forest-2',
      label: 'Forest mana ability',
      manaAbility: true,
      tappedForMana: true,
      cardSnapshot: structuredClone(forest2),
      instructions: [],
    }
    g2.turnState.stack.push(stackObj)
    const procStart = startProcedure(g2.seats, g2.turnState, {
      kind: 'effect',
      controllerSeatId: 1,
      sourceCardId: 'forest-2',
      stackObjectId: 'mana-op-1',
      label: 'Forest mana ability',
      program: [{ op: 'addMana', player: 'you', color: 'green', amount: 1 }],
    })
    expect(procStart.status).toBe('waiting')
    expect(g2.seats[0].manaCounters).toMatchObject({ green: 2 })
    expect(g2.turnState.pendingKeywordChoice?.decision).toMatchObject({
      type: 'orderObjects',
      chooserSeatId: 1,
      options: [{ id: 'exile-first' }, { id: 'prevent-second' }],
    })
    const opDone: any = resolvePendingKeywordChoice(g2.seats, g2.turnState, 1, { values: ['prevent-second', 'exile-first'] },
      getBattlefieldTriggeredAbilities)
    expect(opDone.ok, opDone.error).toBe(true)
    expect(g2.seats[0].mainDeck).toHaveLength(2)
    expect(g2.seats[0].lifeTotal).toBe(40)
  })

  it('asks a single optional damage replacement (Blood of the Martyr yesNo) on a pain land', () => {
    const martyrEffect = [{
      id: 'martyr-1',
      eventType: 'damage',
      controllerSeatId: 2,
      sourceCardId: 'reef',
      operation: { type: 'optionalRedirectSeat', seatId: 2 },
      timestamp: 1,
    }]

    // Accept redirect -> seat 2 takes 1 damage, seat 1 stays at 40.
    const gYes = createGame(structuredClone(martyrEffect))
    const startedYes: any = activateManaAbility(gYes.seats, gYes.turnState, 1, 'reef', 'red')
    expect(startedYes).toMatchObject({ ok: true, pendingReplacementOrder: true, waitingForChoice: true })
    expect(gYes.reef.rotation).toBe(90)
    expect(gYes.seats[0].manaCounters).toMatchObject({ red: 1 })
    expect(gYes.turnState.pendingKeywordChoice?.decision).toMatchObject({ type: 'yesNo', chooserSeatId: 2 })
    const ansYes: any = resolvePendingKeywordChoice(gYes.seats, gYes.turnState, 2, { value: 'yes' },
      getBattlefieldTriggeredAbilities)
    expect(ansYes.ok, ansYes.error).toBe(true)
    expect(gYes.seats[0].lifeTotal).toBe(40)
    expect(gYes.seats[1].lifeTotal).toBe(39)
    expect(gYes.turnState.prioritySeatId).toBe(1)

    // Decline redirect -> seat 1 takes 1 damage, seat 2 stays at 40.
    const gNo = createGame(structuredClone(martyrEffect))
    expect(activateManaAbility(gNo.seats, gNo.turnState, 1, 'reef', 'red')).toMatchObject({ pendingReplacementOrder: true })
    const ansNo: any = resolvePendingKeywordChoice(gNo.seats, gNo.turnState, 2, { value: 'no' },
      getBattlefieldTriggeredAbilities)
    expect(ansNo.ok, ansNo.error).toBe(true)
    expect(gNo.seats[0].lifeTotal).toBe(39)
    expect(gNo.seats[1].lifeTotal).toBe(40)
    expect(gNo.turnState.prioritySeatId).toBe(1)
  })

  it('eliminates the player and does not restore suspended payCost on lethal pain-land damage', () => {
    const martyrEffect = [{
      id: 'martyr-1',
      eventType: 'damage',
      controllerSeatId: 2,
      sourceCardId: 'reef',
      operation: { type: 'optionalRedirectSeat', seatId: 2 },
      timestamp: 1,
    }]
    // 1) Resumed lethal damage after pausing during an open payCost:
    const g1 = createGame(structuredClone(martyrEffect), { seat1Life: 1 })
    startProcedure(g1.seats, g1.turnState, {
      kind: 'effect',
      controllerSeatId: 2,
      label: 'Tax payment',
      program: [{ do: 'payCost', payer: { seat: 1 }, mana: { red: 1 }, prompt: 'Pay {R}?', then: [] }],
    })
    expect(g1.turnState.pendingKeywordChoice?.decision?.type).toBe('payCost')

    const started: any = activateManaAbility(g1.seats, g1.turnState, 1, 'reef', 'red')
    expect(started).toMatchObject({ ok: true, pendingReplacementOrder: true })
    expect(g1.seats[0].lifeTotal).toBe(1)

    // Seat 2 declines redirect -> seat 1 takes 1 lethal damage -> eliminated & game over; payCost NOT restored!
    const res: any = resolvePendingKeywordChoice(g1.seats, g1.turnState, 2, { value: 'no' },
      getBattlefieldTriggeredAbilities)
    expect(res.ok, res.error).toBe(true)
    expect(g1.seats[0].isEliminated).toBe(true)
    expect(g1.turnState.gameOver).toBe(true)
    expect(g1.turnState.winnerSeatId).toBe(2)
    expect(g1.turnState.pendingKeywordChoice).toBeNull()
    expect(g1.turnState.pendingProcedure).toBeUndefined()
    expect(res.eliminatedSeatIds).toEqual([1])
    expect(res.waitingForChoice).toBe(false)

    // 2) Synchronous lethal pain-land damage during an open payCost (no replacement choice):
    const g2 = createGame([], { seat1Life: 1 })
    startProcedure(g2.seats, g2.turnState, {
      kind: 'effect',
      controllerSeatId: 2,
      label: 'Tax payment',
      program: [{ do: 'payCost', payer: { seat: 1 }, mana: { red: 1 }, prompt: 'Pay {R}?', then: [] }],
    })
    const syncRes: any = activateManaAbility(g2.seats, g2.turnState, 1, 'reef', 'red')
    expect(syncRes.ok, syncRes.error).toBe(true)
    expect(g2.seats[0].isEliminated).toBe(true)
    expect(g2.turnState.gameOver).toBe(true)
    expect(g2.turnState.winnerSeatId).toBe(2)
    expect(g2.turnState.pendingKeywordChoice).toBeNull()
    expect(g2.turnState.pendingProcedure).toBeUndefined()
  })
})
