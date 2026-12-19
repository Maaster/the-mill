import { describe, expect, it } from 'vitest'
import { legacy } from './support/compiled'
import {
  advanceCombatStep,
  advanceTurnWithCombat,
  declareAttacker,
  declareBlocker,
  enableCombatRules,
  orderCombatBlockers,
  passPriority,
  resolveCombatDamage,
  unassignBlocker,
} from '../server/combat-rules.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { canBlockAttacker } from '../server/combat-rules/legality.mjs'
import {
  deriveCardCharacteristics,
  expireEndOfTurnEffects,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'

function createSeats(): any {
  return [
    { id: 1, resumeToken: 'one', lifeTotal: 40, mainDeck: [{ id: 'drawn', name: 'Card' }], handCards: [], battlefieldCards: [], graveyardCards: [], graveyardCount: 0 },
    { id: 2, resumeToken: 'two', lifeTotal: 40, mainDeck: [], handCards: [], battlefieldCards: [], graveyardCards: [], graveyardCount: 0 },
  ]
}

function createCreature(id: string, overrides: Record<string, unknown> = {}): any {
  return {
    id,
    name: id,
    type_line: 'Creature — Test',
    power: '2',
    toughness: '2',
    keywords: [],
    rotation: 0,
    ...overrides,
  }
}

function createTurnState(overrides: Record<string, unknown> = {}): any {
  return {
    turnNumber: 1,
    activeSeatId: 1,
    rulesEnabled: true,
    step: 'declareAttackers',
    attackers: [],
    blockers: [],
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    ...overrides,
  }
}

describe('opt-in combat rules', () => {
  it('orders combat damage replacements through a procedure before applying simultaneous damage', () => {
    const seats = createSeats()
    seats[0].battlefieldCards.push(createCreature('attacker', { power: '3' }))
    seats[1].mainDeck = [{ id: 'combat-top', name: 'Combat Top' }]
    const turnState = createTurnState({ step: 'combatDamage', attackers: [{ cardId: 'attacker', defenderSeatId: 2 }],
      replacementEffects: [
        { id: 'exile-first', eventType: 'damage', operation: { type: 'exileCardsForDamage' }, sourceCardId: 'attacker', timestamp: 1 },
        { id: 'prevent-second', eventType: 'damage', operation: { type: 'prevent' }, sourceCardId: 'attacker', timestamp: 2 },
      ] })

    const started = resolveCombatDamage(seats, turnState, getBattlefieldTriggeredAbilities)
    expect(started).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(seats[1].lifeTotal).toBe(40)
    expect(seats[1].exileCards ?? []).toEqual([])
    expect(turnState.pendingKeywordChoice?.decision).toMatchObject({ type: 'orderObjects', chooserSeatId: 2,
      options: [{ id: 'exile-first' }, { id: 'prevent-second' }] })

    const result = resolvePendingKeywordChoice(seats, turnState, 2, { values: ['prevent-second', 'exile-first'] },
      getBattlefieldTriggeredAbilities)
    expect(result.ok, result.error).toBe(true)
    expect(seats[1].lifeTotal).toBe(40)
    expect(seats[1].exileCards ?? []).toEqual([])
    expect(turnState.pendingProcedure).toBeUndefined()
  })

  it('enables rules at the precombat main phase and clears stale combat declarations', () => {
    const result = enableCombatRules({
      turnNumber: 3,
      activeSeatId: 1,
      rulesEnabled: false,
      step: null,
      attackers: [{ cardId: 'old', defenderSeatId: 2 }],
      blockers: [{ cardId: 'old-blocker', attackerId: 'old' }],
    }, true)

    expect(result).toEqual({
      ok: true,
      turnState: {
        turnNumber: 3,
        activeSeatId: 1,
        mulliganWindowOpen: false,
        rulesEnabled: true,
        step: 'precombatMain',
        attackers: [],
        blockers: [],
        menaceAttackerIds: [],
        blockerCorrectionRequired: false,
        damageResolved: false,
        prioritySeatId: 1,
        passedPrioritySeatIds: [],
        combatPhaseNumber: 0,
        additionalCombatPhasesPending: 0,
        nonlandPermanentLeftBattlefieldThisTurn: false,
        spellWarpedThisTurn: false,
        landPlayUsedThisTurn: false,
        landPlaysThisTurn: 0,
        additionalLandPlaysThisTurn: 0,
        landPlayedSeatIdsThisTurn: [],
        damagedSeatIdsThisTurn: [],
        combatDamagedSeatIdsThisTurn: [],
        damageDealtToSeatsThisTurn: {},
        lifeLostSeatIdsThisTurn: [],
        lifeLostTotalThisTurn: 0,
        lifeChangedBySeatThisTurn: {},
        lifeGainedBySeatThisTurn: {},
        lifeLostBySeatThisTurn: {},
        spellCastSeatIdsThisTurn: [],
        instantSorceryCastSeatIdsThisTurn: [],
        speedAdvancedSeatIdsThisTurn: [],
        spellCastCountThisTurn: 0,
        spellCastCountsBySeatThisTurn: {},
        spellsCastThisTurn: [],
        creaturesEnteredThisTurnBySeatId: {},
        nonlandPermanentsEnteredThisTurnBySeatId: {},
      artifactsEnteredThisTurnBySeatId: {},
        previousTurnSpellCastCountsBySeatId: {},
        dayNight: null,
        completedDungeonSeatIds: [],
        provokeBlockRequirements: [],
        permanentsDiedThisTurn: 0,
        creaturesDiedThisTurn: 0,
        attackedCardIdsThisTurn: [],
        attackedCreatureEntriesThisTurn: [],
        boastedCardIdsThisTurn: [],
        combatDamageSeatIdsThisTurn: [],
        prowlDamageThisTurn: [],
        unblockedAttackerSeatIdsThisTurn: [],
        firstDrawSeatIdsThisTurn: [],
        discardedCardIdsThisTurn: [],
        energyPaidOrLostBySeatIdThisTurn: {},
        handSizeAtTurnStartBySeatId: {},
        noncreatureSpellCastSeatIdsThisTurn: [],
        noncreatureSpellCastCountsBySeatThisTurn: {},
        gameOver: false,
        winnerSeatId: null,
        stack: [],
        continuousEffects: [],
        replacementEffects: [],
        nextEffectTimestamp: 1,
        paradigmSpells: [],
        extraTurnSeatIds: [],
        skippedTurnSeatIds: [],
      },
    })
  })

  it('advances through turn steps, draws on the draw step, and advances the active player after cleanup', () => {
    const seats = createSeats()
    const initial = createTurnState({ step: 'upkeep' })

    const drawStep = advanceCombatStep(seats, initial)
    expect(drawStep.ok).toBe(true)
    expect(drawStep.turnState.step).toBe('draw')
    expect(seats[0].handCards).toHaveLength(1)
    expect(seats[0].mainDeck).toHaveLength(0)

    const newTurn = advanceCombatStep(seats, createTurnState({ step: 'cleanup' }))
    expect(newTurn.turnState).toMatchObject({ turnNumber: 2, activeSeatId: 2, step: 'untap' })
  })

  it('ventures into Undercity at upkeep only for the player who has the initiative', () => {
    const seats = createSeats()
    const result = advanceCombatStep(
      seats,
      createTurnState({ step: 'untap', initiativeSeatId: 1 }),
    )

    expect(result.turnState.step).toBe('upkeep')
    expect(result.queuedTriggerCount).toBe(1)
    expect(result.turnState.stack[0].instructions).toEqual([
      { type: 'effectProgram', program: [{ do: 'venture', undercity: true }] },
    ])
    expect(resolveTopOfStack(seats, result.turnState).ok).toBe(true)
    expect(seats[0].battlefieldCards.find((card) =>
      card.isSystemDungeon === true && card.name === 'Undercity'))
      .toMatchObject({ dungeonRoom: 0, dungeonCompleted: false })

    const otherPlayerResult = advanceCombatStep(
      seats,
      createTurnState({ step: 'untap', initiativeSeatId: 2 }),
    )
    expect(otherPlayerResult.queuedTriggerCount).toBe(0)
  })

  it('empties all mana pools when a step ends', () => {
    const seats = createSeats()
    seats[0].manaCounters = { white: 1, blue: 2, black: 3, red: 4, green: 5, colorless: 6 }
    seats[1].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 }

    const result = advanceCombatStep(seats, createTurnState({ step: 'upkeep' }))

    expect(result.turnState.step).toBe('draw')
    expect(seats.map((seat) => seat.manaCounters)).toEqual([
      { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    ])
  })

  it('resets the land play and untaps permanents at the next turn', () => {
    const seats = createSeats()
    const land = { id: 'island', name: 'Island', type_line: 'Basic Land — Island', rotation: 90 }
    seats[1].battlefieldCards.push(land)
    seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 }
    const state = createTurnState({ step: 'cleanup', landPlayUsedThisTurn: true })

    const result = advanceCombatStep(seats, state)

    expect(result.turnState).toMatchObject({
      turnNumber: 2,
      activeSeatId: 2,
      step: 'untap',
      landPlayUsedThisTurn: false,
    })
    expect(land.rotation).toBe(0)
    expect(seats[0].manaCounters.red).toBe(0)
  })

  it('requires creatures to be ready to attack, except creatures with haste', () => {
    const seats = createSeats()
    seats[0].battlefieldCards.push(
      createCreature('new', { enteredTurnNumber: 1 }),
      createCreature('haste', { enteredTurnNumber: 1, keywords: ['Haste'] }),
    )
    const turnState = createTurnState()

    expect(declareAttacker(seats, turnState, 1, 'new', 2).ok).toBe(false)
    expect(declareAttacker(seats, turnState, 1, 'haste', 2)).toEqual({ ok: true })
    expect(seats[0].battlefieldCards[1].rotation).toBe(90)
  })

  it('allows attacking an opposing planeswalker and applies combat damage to loyalty', () => {
    const seats = createSeats()
    const attacker = createCreature('attacker', { power: '2' })
    const planeswalker = {
      id: 'opposing-planeswalker',
      name: 'Jace',
      type_line: 'Legendary Planeswalker — Jace',
      loyalty: '5',
      numberCounter: 5,
      ownerSeatId: 2,
    }
    seats[0].battlefieldCards.push(attacker)
    seats[1].battlefieldCards.push(planeswalker)
    const state = createTurnState()

    expect(declareAttacker(seats, state, 1, attacker.id, 2, undefined, undefined, planeswalker.id))
      .toEqual({ ok: true })
    expect(state.attackers).toContainEqual({
      cardId: attacker.id,
      defenderSeatId: 2,
      defenderCardId: planeswalker.id,
    })

    state.step = 'combatDamage'
    expect(resolveCombatDamage(seats, state).ok).toBe(true)
    expect(planeswalker.numberCounter).toBe(3)
    expect(seats[1].lifeTotal).toBe(40)
  })

  it('allows attacking a protected Battle and removes defense counters with combat damage', () => {
    const seats = createSeats()
    const attacker = createCreature('battle-attacker', { power: '2' })
    const battle = {
      id: 'protected-battle',
      name: 'Invasion of Test',
      type_line: 'Battle — Siege',
      defense: '4',
      defenseCounters: 4,
      battleProtectorSeatId: 2,
      ownerSeatId: 3,
    }
    seats[0].battlefieldCards.push(attacker)
    const battleController = {
      id: 3,
      resumeToken: 'three',
      lifeTotal: 40,
      battlefieldCards: [battle],
      graveyardCards: [],
      exileCards: [],
    }
    seats.push(battleController)
    const state = createTurnState()

    expect(declareAttacker(seats, state, 1, attacker.id, 2, undefined, undefined, battle.id))
      .toEqual({ ok: true })
    state.step = 'combatDamage'
    expect(resolveCombatDamage(seats, state).ok).toBe(true)
    expect(battle.defenseCounters).toBe(2)
    expect(battleController.exileCards).toHaveLength(0)
  })

  it('exiles a Battle when combat removes its last defense counter', () => {
    const seats = createSeats()
    const attacker = createCreature('battle-defeating-attacker', { power: '2' })
    const battle = {
      id: 'defeated-battle',
      name: 'Invasion of Test',
      type_line: 'Battle — Siege',
      defense: '2',
      defenseCounters: 2,
      battleProtectorSeatId: 2,
      ownerSeatId: 3,
    }
    seats[0].battlefieldCards.push(attacker)
    const battleController = {
      id: 3,
      resumeToken: 'three',
      lifeTotal: 40,
      battlefieldCards: [battle],
      graveyardCards: [],
      exileCards: [],
    }
    seats.push(battleController)
    const state = createTurnState()

    expect(declareAttacker(seats, state, 1, attacker.id, 2, undefined, undefined, battle.id))
      .toEqual({ ok: true })
    state.step = 'combatDamage'
    expect(resolveCombatDamage(seats, state).ok).toBe(true)
    expect(battleController.battlefieldCards).not.toContain(battle)
    expect(battleController.exileCards).toContain(battle)
  })

  it('Enlist taps an eligible nonattacking creature and adds its power to the attacker', () => {
    const seats = createSeats()
    const attacker = createCreature('enlist-attacker', { keywords: ['Enlist'], power: '2' })
    const enlistingCreature = createCreature('enlisted-creature', { power: '3' })
    seats[0].battlefieldCards.push(attacker, enlistingCreature)
    const turnState = createTurnState()

    expect(declareAttacker(seats, turnState, 1, attacker.id, 2, enlistingCreature.id))
      .toEqual({ ok: true })
    expect(enlistingCreature.rotation).toBe(90)
    expect(attacker.enlistPowerBonus).toBe(3)
    expect(deriveCardCharacteristics(attacker, [], seats).power).toBe(5)
    expireEndOfTurnEffects(turnState, seats)
    expect(deriveCardCharacteristics(attacker, [], seats).power).toBe(2)
  })

  it('does not tap a creature with vigilance when it attacks', () => {
    const seats = createSeats()
    const vigilantCreature = createCreature('vigilant', { keywords: ['Vigilance'] })
    seats[0].battlefieldCards.push(vigilantCreature)
    const turnState = createTurnState()

    expect(declareAttacker(seats, turnState, 1, 'vigilant', 2)).toEqual({ ok: true })
    expect(vigilantCreature.rotation).toBe(0)
    expect(turnState.attackers).toEqual([{ cardId: 'vigilant', defenderSeatId: 2 }])
  })

  it('prevents a creature with defender from attacking, even if it has haste', () => {
    const seats = createSeats()
    const defender = createCreature('wall', { keywords: ['Defender', 'Haste'] })
    seats[0].battlefieldCards.push(defender)
    const turnState = createTurnState()

    expect(declareAttacker(seats, turnState, 1, 'wall', 2)).toEqual({
      ok: false,
      error: 'A creature with defender cannot attack.',
    })
    expect(defender.rotation).toBe(0)
    expect(turnState.attackers).toEqual([])
  })

  it('rejects illegal flying blocks and accepts blockers with flying or reach', () => {
    const seats = createSeats()
    seats[0].battlefieldCards.push(createCreature('attacker', { keywords: ['Flying'] }))
    seats[1].battlefieldCards.push(
      createCreature('ground-blocker'),
      createCreature('reach-blocker', { keywords: ['Reach'] }),
    )
    const turnState = createTurnState({
      step: 'declareBlockers',
      attackers: [{ cardId: 'attacker', defenderSeatId: 2 }],
    })

    expect(declareBlocker(seats, turnState, 2, 'ground-blocker', 'attacker').ok).toBe(false)
    expect(declareBlocker(seats, turnState, 2, 'reach-blocker', 'attacker')).toEqual({ ok: true })
  })

  it('restricts fear blocks to black creatures and artifact creatures', () => {
    const seats = createSeats()
    seats[0].battlefieldCards.push(createCreature('fear-attacker', { keywords: ['Fear'] }))
    seats[1].battlefieldCards.push(
      createCreature('white-blocker', { colors: ['W'] }),
      createCreature('black-blocker', { colors: ['B'] }),
      createCreature('artifact-blocker', { type_line: 'Artifact Creature — Test' }),
    )
    const turnState = createTurnState({
      step: 'declareBlockers',
      attackers: [{ cardId: 'fear-attacker', defenderSeatId: 2 }],
    })

    expect(declareBlocker(seats, turnState, 2, 'white-blocker', 'fear-attacker')).toMatchObject({
      ok: false,
      error: 'A creature with fear can only be blocked by artifact creatures or black creatures.',
    })
    expect(declareBlocker(seats, turnState, 2, 'black-blocker', 'fear-attacker')).toEqual({ ok: true })
    expect(declareBlocker(seats, turnState, 2, 'artifact-blocker', 'fear-attacker')).toEqual({ ok: true })
  })

  it('restricts intimidate blocks to artifact creatures or creatures sharing a color', () => {
    const seats = createSeats()
    seats[0].battlefieldCards.push(createCreature('intimidate-attacker', {
      colors: ['R'],
      keywords: ['Intimidate'],
    }))
    seats[1].battlefieldCards.push(
      createCreature('green-blocker', { colors: ['G'] }),
      createCreature('red-blocker', { colors: ['R'] }),
      createCreature('artifact-blocker', { type_line: 'Artifact Creature — Test' }),
    )
    const turnState = createTurnState({
      step: 'declareBlockers',
      attackers: [{ cardId: 'intimidate-attacker', defenderSeatId: 2 }],
    })

    expect(declareBlocker(seats, turnState, 2, 'green-blocker', 'intimidate-attacker')).toMatchObject({
      ok: false,
      error: 'A creature with intimidate can only be blocked by artifact creatures or creatures that share a color with it.',
    })
    expect(declareBlocker(seats, turnState, 2, 'red-blocker', 'intimidate-attacker')).toEqual({ ok: true })
    expect(declareBlocker(seats, turnState, 2, 'artifact-blocker', 'intimidate-attacker')).toEqual({ ok: true })
  })

  it('prevents blocking islandwalk, swampwalk, or forestwalk creatures when the defender controls that land type', () => {
    const landwalkCases = [
      { keyword: 'Islandwalk', landType: 'Island' },
      { keyword: 'Swampwalk', landType: 'Swamp' },
      { keyword: 'Forestwalk', landType: 'Forest' },
    ]

    for (const { keyword, landType } of landwalkCases) {
      const seats = createSeats()
      const attackerId = `${keyword}-attacker`
      const blockerId = `${keyword}-blocker`
      seats[0].battlefieldCards.push(createCreature(attackerId, { keywords: [keyword] }))
      seats[1].battlefieldCards.push(
        createCreature(blockerId),
        { id: `${landType}-land`, name: landType, type_line: `Basic Land — ${landType}`, rotation: 0 },
      )
      const turnState = createTurnState({
        step: 'declareBlockers',
        attackers: [{ cardId: attackerId, defenderSeatId: 2 }],
      })

      expect(declareBlocker(seats, turnState, 2, blockerId, attackerId)).toMatchObject({
        ok: false,
        error: `A creature with ${keyword.toLocaleLowerCase('en')} cannot be blocked while the defending player controls a matching land.`,
      })
      seats[1].battlefieldCards.pop()
      expect(declareBlocker(seats, turnState, 2, blockerId, attackerId)).toEqual({ ok: true })
    }
  })

  it('checks every landwalk ability on an attacker', () => {
    const seats = createSeats()
    seats[0].battlefieldCards.push(createCreature('multi-landwalk-attacker', {
      keywords: ['Islandwalk', 'Swampwalk'],
    }))
    seats[1].battlefieldCards.push(
      createCreature('blocker'),
      { id: 'swamp', name: 'Swamp', type_line: 'Basic Land — Swamp', rotation: 0 },
    )
    const turnState = createTurnState({
      step: 'declareBlockers',
      attackers: [{ cardId: 'multi-landwalk-attacker', defenderSeatId: 2 }],
    })

    expect(declareBlocker(seats, turnState, 2, 'blocker', 'multi-landwalk-attacker')).toMatchObject({
      ok: false,
      error: 'A creature with swampwalk cannot be blocked while the defending player controls a matching land.',
    })
  })

  it('supports plainswalk, mountainwalk, desertwalk, snow landwalk, and legendary landwalk', () => {
    const landwalkCases = [
      { keyword: 'Plainswalk', typeLine: 'Basic Land — Plains' },
      { keyword: 'Mountainwalk', typeLine: 'Basic Land — Mountain' },
      { keyword: 'Desertwalk', typeLine: 'Land — Desert' },
      { keyword: 'Snow landwalk', typeLine: 'Snow Land — Island' },
      { keyword: 'Legendary landwalk', typeLine: 'Legendary Land — Urza’s Mine' },
    ]

    for (const { keyword, typeLine } of landwalkCases) {
      const seats = createSeats()
      const attackerId = `${keyword}-attacker`
      const blockerId = `${keyword}-blocker`
      seats[0].battlefieldCards.push(createCreature(attackerId, { keywords: [keyword] }))
      seats[1].battlefieldCards.push(
        createCreature(blockerId),
        { id: `${keyword}-land`, name: 'Matching land', type_line: typeLine, rotation: 0 },
      )
      const turnState = createTurnState({
        step: 'declareBlockers',
        attackers: [{ cardId: attackerId, defenderSeatId: 2 }],
      })

      expect(declareBlocker(seats, turnState, 2, blockerId, attackerId)).toMatchObject({
        ok: false,
        error: `A creature with ${keyword.toLocaleLowerCase('en')} cannot be blocked while the defending player controls a matching land.`,
      })
    }
  })

  it('supports general landwalk and nonbasic landwalk', () => {
    const cases = [
      { keyword: 'Landwalk', typeLine: 'Basic Land — Forest', keywords: ['Landwalk'] },
      {
        keyword: 'Nonbasic landwalk',
        typeLine: 'Land — Desert',
        keywords: ['Landwalk', 'Nonbasic landwalk'],
      },
    ]

    for (const { keyword, typeLine, keywords } of cases) {
      const seats = createSeats()
      seats[0].battlefieldCards.push(createCreature(`${keyword}-attacker`, { keywords }))
      seats[1].battlefieldCards.push(
        createCreature(`${keyword}-blocker`),
        { id: `${keyword}-land`, name: 'Matching land', type_line: typeLine, rotation: 0 },
      )
      const turnState = createTurnState({
        step: 'declareBlockers',
        attackers: [{ cardId: `${keyword}-attacker`, defenderSeatId: 2 }],
      })

      expect(declareBlocker(seats, turnState, 2, `${keyword}-blocker`, `${keyword}-attacker`)).toMatchObject({
        ok: false,
        error: `A creature with ${keyword.toLocaleLowerCase('en')} cannot be blocked while the defending player controls a matching land.`,
      })
    }

    const seats = createSeats()
    seats[0].battlefieldCards.push(createCreature('nonbasic-walk-attacker', {
      keywords: ['Nonbasic landwalk'],
    }))
    seats[1].battlefieldCards.push(
      createCreature('basic-land-blocker'),
      { id: 'basic-land', name: 'Forest', type_line: 'Basic Land — Forest', rotation: 0 },
    )
    const turnState = createTurnState({
      step: 'declareBlockers',
      attackers: [{ cardId: 'nonbasic-walk-attacker', defenderSeatId: 2 }],
    })
    expect(declareBlocker(seats, turnState, 2, 'basic-land-blocker', 'nonbasic-walk-attacker'))
      .toEqual({ ok: true })
  })

  it('requires both snow and the matching basic land type for combined landwalk', () => {
    const cases = [
      { keyword: 'Snow Forestwalk', type: 'Forest' },
      { keyword: 'Snow Plainswalk', type: 'Plains' },
      { keyword: 'Snow Swampwalk', type: 'Swamp' },
    ]

    for (const { keyword, type } of cases) {
      const seats = createSeats()
      const attackerId = `${keyword}-attacker`
      const blockerId = `${keyword}-blocker`
      seats[0].battlefieldCards.push(createCreature(attackerId, { keywords: [keyword] }))
      seats[1].battlefieldCards.push(createCreature(blockerId),
        { id: `${keyword}-land`, name: 'Matching land', type_line: `Snow Land — ${type}`, rotation: 0 })
      const turnState = createTurnState({ step: 'declareBlockers',
        attackers: [{ cardId: attackerId, defenderSeatId: 2 }] })

      expect(declareBlocker(seats, turnState, 2, blockerId, attackerId)).toMatchObject({ ok: false })
      const nonSnowSeats = createSeats()
      nonSnowSeats[0].battlefieldCards.push(createCreature(attackerId, { keywords: [keyword] }))
      nonSnowSeats[1].battlefieldCards.push(createCreature(blockerId),
        { id: `${keyword}-land`, name: 'Matching land', type_line: `Land — ${type}`, rotation: 0 })
      const nonSnowTurn = createTurnState({ step: 'declareBlockers',
        attackers: [{ cardId: attackerId, defenderSeatId: 2 }] })
      expect(declareBlocker(nonSnowSeats, nonSnowTurn, 2, blockerId, attackerId)).toEqual({ ok: true })
    }
  })

  it('allows creatures with shadow to block only creatures with shadow', () => {
    const seats = createSeats()
    seats[0].battlefieldCards.push(createCreature('shadow-attacker', { keywords: ['Shadow'] }))
    seats[1].battlefieldCards.push(
      createCreature('ground-blocker'),
      createCreature('shadow-blocker', { keywords: ['Shadow'] }),
    )
    const turnState = createTurnState({
      step: 'declareBlockers',
      attackers: [{ cardId: 'shadow-attacker', defenderSeatId: 2 }],
    })

    expect(declareBlocker(seats, turnState, 2, 'ground-blocker', 'shadow-attacker')).toMatchObject({
      ok: false,
      error: 'A creature with shadow can only be blocked by another creature with shadow.',
    })
    expect(declareBlocker(seats, turnState, 2, 'shadow-blocker', 'shadow-attacker')).toEqual({ ok: true })

    const reverseState = createTurnState({
      step: 'declareBlockers',
      attackers: [{ cardId: 'ground-attacker', defenderSeatId: 2 }],
    })
    seats[0].battlefieldCards.push(createCreature('ground-attacker'))
    seats[1].battlefieldCards.push(createCreature('other-shadow-blocker', { keywords: ['Shadow'] }))
    expect(declareBlocker(seats, reverseState, 2, 'other-shadow-blocker', 'ground-attacker').ok).toBe(false)
  })

  it('allows creatures with horsemanship to block only creatures with horsemanship', () => {
    const seats = createSeats()
    seats[0].battlefieldCards.push(createCreature('horse-attacker', { keywords: ['Horsemanship'] }))
    seats[1].battlefieldCards.push(
      createCreature('ground-blocker'),
      createCreature('horse-blocker', { keywords: ['Horsemanship'] }),
    )
    const turnState = createTurnState({
      step: 'declareBlockers',
      attackers: [{ cardId: 'horse-attacker', defenderSeatId: 2 }],
    })

    expect(declareBlocker(seats, turnState, 2, 'ground-blocker', 'horse-attacker').ok).toBe(false)
    expect(declareBlocker(seats, turnState, 2, 'horse-blocker', 'horse-attacker')).toEqual({ ok: true })
  })

  it('prevents creatures with greater power from blocking a creature with skulk', () => {
    const seats = createSeats()
    seats[0].battlefieldCards.push(createCreature('skulk-attacker', {
      power: '2',
      keywords: ['Skulk'],
    }))
    seats[1].battlefieldCards.push(
      createCreature('strong-blocker', { power: '3' }),
      createCreature('equal-blocker', { power: '2' }),
    )
    const turnState = createTurnState({
      step: 'declareBlockers',
      attackers: [{ cardId: 'skulk-attacker', defenderSeatId: 2 }],
    })

    expect(declareBlocker(seats, turnState, 2, 'strong-blocker', 'skulk-attacker')).toMatchObject({
      ok: false,
      error: 'A creature with greater power cannot block a creature with skulk.',
    })
    expect(declareBlocker(seats, turnState, 2, 'equal-blocker', 'skulk-attacker')).toEqual({ ok: true })
  })

  it('prevents creatures with greater power from blocking the Ring-bearer', () => {
    const seats = createSeats()
    const attacker = createCreature('ring-bearer', { power: '2' })
    const strongBlocker = createCreature('strong-blocker', { power: '3' })
    const equalBlocker = createCreature('equal-blocker', { power: '2' })
    seats[0].battlefieldCards.push(attacker)
    seats[1].battlefieldCards.push(strongBlocker, equalBlocker)
    const state = createTurnState({
      ringLevelsBySeatId: { 1: 1 },
      ringBearerCardIdsBySeatId: { 1: attacker.id },
    })

    expect(canBlockAttacker(seats, state, strongBlocker, attacker, seats[1])).toBe(false)
    expect(canBlockAttacker(seats, state, equalBlocker, attacker, seats[1])).toBe(true)
  })

  it('allows a creature that entered this turn to block', () => {
    const seats = createSeats()
    seats[0].battlefieldCards.push(createCreature('attacker'))
    seats[1].battlefieldCards.push(createCreature('new-blocker', { enteredTurnNumber: 1 }))
    const turnState = createTurnState({
      step: 'declareBlockers',
      attackers: [{ cardId: 'attacker', defenderSeatId: 2 }],
    })

    expect(declareBlocker(seats, turnState, 2, 'new-blocker', 'attacker')).toEqual({ ok: true })
  })

  it('requires two blockers for menace and allows the defender to correct the assignment', () => {
    const seats = createSeats()
    seats[0].battlefieldCards.push(createCreature('menace-attacker', { keywords: ['Menace'] }))
    seats[1].battlefieldCards.push(createCreature('first-blocker'), createCreature('second-blocker'))
    const turnState = createTurnState({
      step: 'declareBlockers',
      attackers: [{ cardId: 'menace-attacker', defenderSeatId: 2 }],
    })

    expect(declareBlocker(seats, turnState, 2, 'first-blocker', 'menace-attacker')).toEqual({ ok: true })
    const firstPass = passPriority(seats, turnState, 1)
    const correction = passPriority(seats, firstPass.turnState, 2)

    expect(correction).toMatchObject({
      ok: true,
      warning: 'A creature with menace must be blocked by two or more creatures.',
      blockerCorrectionRequired: true,
      turnState: {
        step: 'declareBlockers',
        prioritySeatId: 2,
        passedPrioritySeatIds: [],
        blockerCorrectionRequired: true,
      },
    })
    expect(declareBlocker(seats, correction.turnState, 2, 'second-blocker', 'menace-attacker')).toEqual({ ok: true })
    expect(correction.turnState.blockerCorrectionRequired).toBe(false)
    const defenderPass = passPriority(seats, correction.turnState, 2)
    const advance = passPriority(seats, defenderPass.turnState, 1)

    expect(advance.turnState.step).toBe('combatDamage')
    expect(advance.turnState.menaceAttackerIds).toBeUndefined()
  })

  it('queues Exalted when a single creature attacks and applies its bonus on resolution', () => {
    const seats = createSeats()
    const attacker = createCreature('attacker')
    const exaltedSource = createCreature('exalted-source', { keywords: ['Exalted'] })
    seats[0].battlefieldCards.push(attacker, exaltedSource)
    const turnState = createTurnState({
      attackers: [{ cardId: attacker.id, defenderSeatId: 2 }],
    })

    const firstPass = passPriority(seats, turnState, 1, getBattlefieldTriggeredAbilities)
    const trigger = passPriority(seats, firstPass.turnState, 2, getBattlefieldTriggeredAbilities)

    expect(trigger).toMatchObject({
      ok: true,
      queuedTriggerCount: 1,
      turnState: {
        step: 'declareAttackers',
        attackersFinalized: true,
        stack: [{ label: "exalted-source's exalted" }],
      },
    })
    resolveTopOfStack(seats, trigger.turnState, getBattlefieldTriggeredAbilities)
    const characteristics = deriveCardCharacteristics(attacker, trigger.turnState.continuousEffects, seats)
    expect(characteristics.power).toBe(3)
    expect(characteristics.toughness).toBe(3)
  })

  it('gives Melee a bonus for each different opponent attacked this combat', () => {
    const seats = createSeats()
    seats.push({
      id: 3,
      resumeToken: 'three',
      lifeTotal: 40,
      mainDeck: [],
      handCards: [],
      battlefieldCards: [],
      graveyardCards: [],
      graveyardCount: 0,
    })
    const melee = createCreature('melee-attacker', { keywords: ['Melee'] })
    const otherAttacker = createCreature('other-attacker')
    seats[0].battlefieldCards.push(melee, otherAttacker)
    const turnState = createTurnState({
      attackers: [
        { cardId: melee.id, defenderSeatId: 2 },
        { cardId: otherAttacker.id, defenderSeatId: 3 },
      ],
    })

    const firstPass = passPriority(seats, turnState, 1)
    const secondPass = passPriority(seats, firstPass.turnState, 2)
    const trigger = passPriority(seats, secondPass.turnState, 3, getBattlefieldTriggeredAbilities)

    expect(trigger.queuedTriggerCount).toBe(1)
    resolveTopOfStack(seats, trigger.turnState, getBattlefieldTriggeredAbilities)
    expect(deriveCardCharacteristics(melee, trigger.turnState.continuousEffects, seats))
      .toMatchObject({ power: 4, toughness: 4 })
  })

  it('creates Mobilize tokens attacking and sacrifices them at the next end step', () => {
    const seats = createSeats()
    const mobilize = createCreature('mobilize-attacker', {
      keywords: ['Mobilize'],
      keywordValues: { Mobilize: 2 },
    })
    seats[0].battlefieldCards.push(mobilize)
    const attackState = createTurnState({
      attackers: [{ cardId: mobilize.id, defenderSeatId: 2 }],
    })
    const firstPass = passPriority(seats, attackState, 1)
    const attackTrigger = passPriority(
      seats,
      firstPass.turnState,
      2,
      getBattlefieldTriggeredAbilities,
    )
    resolveTopOfStack(seats, attackTrigger.turnState, getBattlefieldTriggeredAbilities)
    const tokens = seats[0].battlefieldCards.filter((card) => card.mobilizeToken === true)

    expect(tokens).toHaveLength(2)
    expect(tokens.every((token) => token.rotation === 90)).toBe(true)
    expect(attackTrigger.turnState.attackers.filter((attack) =>
      tokens.some((token) => token.id === attack.cardId))).toHaveLength(2)

    const endStep = advanceCombatStep(
      seats,
      createTurnState({ step: 'postcombatMain' }),
      getBattlefieldTriggeredAbilities,
    )
    expect(endStep.queuedTriggerCount).toBe(2)
    resolveTopOfStack(seats, endStep.turnState, getBattlefieldTriggeredAbilities)
    resolveTopOfStack(seats, endStep.turnState, getBattlefieldTriggeredAbilities)
    expect(seats[0].battlefieldCards.some((card) => card.mobilizeToken === true)).toBe(false)
  })

  it('adds Firebending mana when its creature attacks', () => {
    const seats = createSeats()
    const attacker = createCreature('firebender', {
      keywords: ['Firebending'],
      keywordValues: { Firebending: 3 },
    })
    seats[0].battlefieldCards.push(attacker)
    const state = createTurnState({
      attackers: [{ cardId: attacker.id, defenderSeatId: 2 }],
    })

    const firstPass = passPriority(seats, state, 1)
    const attackTrigger = passPriority(seats, firstPass.turnState, 2, getBattlefieldTriggeredAbilities)
    const resolved = resolveTopOfStack(seats, attackTrigger.turnState, getBattlefieldTriggeredAbilities)

    expect(attackTrigger.queuedTriggerCount).toBe(1)
    expect(resolved.ok).toBe(true)
    expect(seats[0].manaCounters.red).toBe(3)

    const endOfCombat = advanceCombatStep(seats, createTurnState({
      step: 'combatDamage',
      damageResolved: true,
    }))
    expect(endOfCombat.turnState.step).toBe('endOfCombat')
    expect(seats[0].manaCounters.red).toBe(3)

    const postcombatMain = advanceCombatStep(seats, endOfCombat.turnState)
    expect(postcombatMain.turnState.step).toBe('postcombatMain')
    expect(seats[0].manaCounters.red).toBe(0)
    expect(seats[0].firebendingManaCounters.red).toBe(0)
  })

  it('creates Myriad copies attacking other opponents and exiles them at end of combat', () => {
    const seats = createSeats()
    seats.push(
      {
        id: 3,
        resumeToken: 'three',
        lifeTotal: 40,
        mainDeck: [],
        handCards: [],
        battlefieldCards: [],
        graveyardCards: [],
        graveyardCount: 0,
      },
      {
        id: 4,
        resumeToken: 'four',
        lifeTotal: 40,
        mainDeck: [],
        handCards: [],
        battlefieldCards: [],
        graveyardCards: [],
        graveyardCount: 0,
      },
    )
    const attacker = createCreature('myriad-attacker', { keywords: ['Myriad'] })
    seats[0].battlefieldCards.push(attacker)
    const state = createTurnState({
      attackers: [{ cardId: attacker.id, defenderSeatId: 2 }],
    })
    const firstPass = passPriority(seats, state, 1)
    const secondPass = passPriority(seats, firstPass.turnState, 2)
    const thirdPass = passPriority(seats, secondPass.turnState, 3)
    const attackTrigger = passPriority(seats, thirdPass.turnState, 4, getBattlefieldTriggeredAbilities)
    const copiesCreated = resolveTopOfStack(seats, attackTrigger.turnState, getBattlefieldTriggeredAbilities)
    // "You may create": one choice for each opponent other than the defending player.
    for (let guard = 0; guard < 4 && attackTrigger.turnState.pendingKeywordChoice; guard += 1) {
      expect(resolvePendingKeywordChoice(seats, attackTrigger.turnState, 1, { value: 'yes' }, getBattlefieldTriggeredAbilities).ok).toBe(true)
    }
    const copies = seats[0].battlefieldCards.filter((card) =>
      card.myriadTokenTurnNumber === state.turnNumber)

    expect(attackTrigger.queuedTriggerCount).toBe(1)
    expect(copies).toHaveLength(2)
    expect(copies.every((copy) => copy.rotation === 90 && !/\bLegendary\b/i.test(copy.type_line)))
      .toBe(true)
    expect(copiesCreated.ok).toBe(true)
    expect(attackTrigger.turnState.attackers
      .filter((attack) => copies.some((copy) => copy.id === attack.cardId))
      .map((attack) => attack.defenderSeatId)).toEqual([3, 4])

    const endOfCombat = advanceCombatStep(
      seats,
      createTurnState({ step: 'combatDamage', damageResolved: true }),
      getBattlefieldTriggeredAbilities,
    )
    expect(endOfCombat.queuedTriggerCount).toBe(2)
    resolveTopOfStack(seats, endOfCombat.turnState, getBattlefieldTriggeredAbilities)
    resolveTopOfStack(seats, endOfCombat.turnState, getBattlefieldTriggeredAbilities)
    expect(copies.every((copy) => !seats[0].battlefieldCards.some((card) => card.id === copy.id)))
      .toBe(true)
  })

  describe('Myriad choices (RV36S)', () => {
    const table = (legendary = false, walker = false) => {
      const seats = createSeats()
      for (const id of [3, 4]) {
        seats.push({ id, resumeToken: `seat-${id}`, lifeTotal: 40, mainDeck: [], handCards: [], battlefieldCards: [], graveyardCards: [], graveyardCount: 0 } as any)
      }
      if (walker) seats[2].battlefieldCards.push({ id: 'walker', name: 'Test Walker', type_line: 'Legendary Planeswalker — Test', ownerSeatId: 3, rotation: 0, loyalty: '4', numberCounter: 4 } as any)
      const attacker = createCreature('myriad-attacker', { keywords: ['Myriad'], type_line: legendary ? 'Legendary Creature — Bear' : 'Creature — Bear' } as any)
      seats[0].battlefieldCards.push(attacker)
      const state = createTurnState({ attackers: [{ cardId: attacker.id, defenderSeatId: 2 }] })
      const first = passPriority(seats, state, 1)
      const second = passPriority(seats, first.turnState, 2)
      const third = passPriority(seats, second.turnState, 3)
      const trigger = passPriority(seats, third.turnState, 4, getBattlefieldTriggeredAbilities)
      resolveTopOfStack(seats, trigger.turnState, getBattlefieldTriggeredAbilities)
      return { seats, turn: trigger.turnState as any }
    }
    const answer = (game: any, seatId: number, choice: any) => {
      const done = resolvePendingKeywordChoice(game.seats, game.turn, seatId, choice, getBattlefieldTriggeredAbilities)
      expect(done.ok, (done as any).error).toBe(true)
    }
    const tokens = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.myriadTokenTurnNumber === game.turn.turnNumber)
    it('lets you decline for one opponent and create the token for another', () => {
      const game = table()
      expect(game.turn.pendingKeywordChoice?.decision?.type).toBe('yesNo')
      answer(game, 1, { value: 'no' })
      answer(game, 1, { value: 'yes' })
      expect(game.turn.pendingKeywordChoice).toBeFalsy()
      expect(tokens(game)).toHaveLength(1)
      expect(game.turn.attackers.find((attack: any) => attack.cardId === tokens(game)[0].id).defenderSeatId).toBe(4)
    })
    it('lets you choose a planeswalker of that opponent for the token to attack, or none', () => {
      const game = table(false, true)
      answer(game, 1, { value: 'yes' })
      expect(game.turn.pendingKeywordChoice?.decision?.type).toBe('chooseObjects')
      answer(game, 1, { cardIds: ['walker'], values: ['walker'] })
      answer(game, 1, { value: 'yes' })
      expect(game.turn.pendingKeywordChoice).toBeFalsy()
      const attacks = tokens(game).map((token: any) => game.turn.attackers.find((attack: any) => attack.cardId === token.id))
      expect(attacks).toHaveLength(2)
      expect(attacks.find((attack: any) => attack.defenderSeatId === 3)).toMatchObject({ defenderCardId: 'walker' })
      expect(attacks.find((attack: any) => attack.defenderSeatId === 4).defenderCardId).toBeUndefined()
    })
    it('keeps Legendary on the token copy, so the legend rule applies to it', () => {
      const game = table(true)
      answer(game, 1, { value: 'yes' }); answer(game, 1, { value: 'no' })
      expect(tokens(game)).toHaveLength(1)
      expect(tokens(game)[0].type_line).toMatch(/Legendary/)
      expect(game.turn.pendingKeywordChoice?.decision?.prompt).toMatch(/Legend rule/)
    })
  })

  it('queues Battle cry for an attacking creature and boosts its other attackers', () => {
    const seats = createSeats()
    const battleCry = createCreature('battle-cry', { keywords: ['Battle cry'] })
    const otherAttacker = createCreature('other-attacker')
    seats[0].battlefieldCards.push(battleCry, otherAttacker)
    const turnState = createTurnState({
      attackers: [
        { cardId: battleCry.id, defenderSeatId: 2 },
        { cardId: otherAttacker.id, defenderSeatId: 2 },
      ],
    })

    const firstPass = passPriority(seats, turnState, 1, getBattlefieldTriggeredAbilities)
    const trigger = passPriority(seats, firstPass.turnState, 2, getBattlefieldTriggeredAbilities)

    expect(trigger.queuedTriggerCount).toBe(1)
    resolveTopOfStack(seats, trigger.turnState, getBattlefieldTriggeredAbilities)
    const boostedCharacteristics = deriveCardCharacteristics(otherAttacker, trigger.turnState.continuousEffects, seats)
    const battleCryCharacteristics = deriveCardCharacteristics(battleCry, trigger.turnState.continuousEffects, seats)
    expect(boostedCharacteristics.power).toBe(3)
    expect(boostedCharacteristics.toughness).toBe(2)
    expect(battleCryCharacteristics.power).toBe(2)
  })

  it('queues Flanking when blocked by a creature without flanking', () => {
    const seats = createSeats()
    const attacker = createCreature('flanking-attacker', { keywords: ['Flanking'] })
    const blocker = createCreature('blocker', { toughness: '3' })
    seats[0].battlefieldCards.push(attacker)
    seats[1].battlefieldCards.push(blocker)
    const turnState = createTurnState({
      step: 'declareBlockers',
      attackers: [{ cardId: attacker.id, defenderSeatId: 2 }],
      blockers: [{ cardId: blocker.id, attackerId: attacker.id }],
    })

    const firstPass = passPriority(seats, turnState, 1, getBattlefieldTriggeredAbilities)
    const trigger = passPriority(seats, firstPass.turnState, 2, getBattlefieldTriggeredAbilities)

    expect(trigger).toMatchObject({
      ok: true,
      queuedTriggerCount: 1,
      turnState: { step: 'declareBlockers', blockersFinalized: true },
    })
    resolveTopOfStack(seats, trigger.turnState, getBattlefieldTriggeredAbilities)
    const characteristics = deriveCardCharacteristics(blocker, trigger.turnState.continuousEffects, seats)
    expect(characteristics.power).toBe(1)
    expect(characteristics.toughness).toBe(2)
  })

  it('puts a +1/+1 counter on a Training creature attacking with a stronger creature', () => {
    const seats = createSeats()
    const trainee = createCreature('trainee', { keywords: ['Training'] })
    const strongerAttacker = createCreature('stronger-attacker', { power: '3' })
    seats[0].battlefieldCards.push(trainee, strongerAttacker)
    const turnState = createTurnState({
      attackers: [
        { cardId: trainee.id, defenderSeatId: 2 },
        { cardId: strongerAttacker.id, defenderSeatId: 2 },
      ],
    })

    const firstPass = passPriority(seats, turnState, 1, getBattlefieldTriggeredAbilities)
    const trigger = passPriority(seats, firstPass.turnState, 2, getBattlefieldTriggeredAbilities)

    expect(trigger.queuedTriggerCount).toBe(1)
    resolveTopOfStack(seats, trigger.turnState, getBattlefieldTriggeredAbilities)
    expect(trainee.plusOneCounters).toBe(1)
    expect(trainee.showPlusOneCounters).toBe(true)
    expect(deriveCardCharacteristics(trainee).power).toBe(3)
    expect(deriveCardCharacteristics(trainee).toughness).toBe(3)
  })

  it('allows the defender to withdraw a single blocker rather than block a menace creature illegally', () => {
    const seats = createSeats()
    seats[0].battlefieldCards.push(createCreature('menace-attacker', { keywords: ['Menace'] }))
    seats[1].battlefieldCards.push(createCreature('blocker'))
    const turnState = createTurnState({
      step: 'declareBlockers',
      attackers: [{ cardId: 'menace-attacker', defenderSeatId: 2 }],
    })
    declareBlocker(seats, turnState, 2, 'blocker', 'menace-attacker')
    const firstPass = passPriority(seats, turnState, 1)
    const correction = passPriority(seats, firstPass.turnState, 2)

    expect(unassignBlocker(seats, correction.turnState, 2, 'blocker')).toEqual({ ok: true })
    expect(correction.turnState.blockers).toEqual([])
    expect(correction.turnState.blockerCorrectionRequired).toBe(false)
    const defenderPass = passPriority(seats, correction.turnState, 2)
    const advance = passPriority(seats, defenderPass.turnState, 1)

    expect(advance.turnState.step).toBe('combatDamage')
    expect(seats[1].battlefieldCards).toHaveLength(1)
  })

  it('deals blocked combat damage simultaneously, gains lifelink life, and puts lethal creatures into graveyard', () => {
    const seats = createSeats()
    seats[0].battlefieldCards.push(createCreature('attacker', { power: '3', keywords: ['Lifelink'] }))
    seats[1].battlefieldCards.push(createCreature('blocker', { power: '1', toughness: '2' }))
    const turnState = createTurnState({
      step: 'combatDamage',
      attackers: [{ cardId: 'attacker', defenderSeatId: 2 }],
      blockers: [{ cardId: 'blocker', attackerId: 'attacker' }],
    })

    const result = resolveCombatDamage(seats, turnState)

    expect(result).toMatchObject({
      ok: true,
      lifeChanges: [{ seatId: 1, delta: 3 }],
      destroyedCards: [{ seatId: 2, name: 'blocker', isToken: false }],
    })
    expect(seats[0].lifeTotal).toBe(43)
    expect(seats[1].lifeTotal).toBe(40)
    expect(seats[0].battlefieldCards[0].damageMarked).toBe(1)
    expect(seats[1].battlefieldCards).toHaveLength(0)
    expect(seats[1].graveyardCount).toBe(1)
  })

  it('applies flying attacker lifelink to combat damage dealt to a player', () => {
    const seats = createSeats()
    seats[0].battlefieldCards.push(createCreature('attacker', {
      power: '4',
      keywords: ['Flying', 'Lifelink'],
    }))
    const turnState = createTurnState({
      step: 'combatDamage',
      attackers: [{ cardId: 'attacker', defenderSeatId: 2 }],
    })

    const result = resolveCombatDamage(seats, turnState)

    expect(result.lifeChanges).toEqual([
      { seatId: 2, delta: -4 },
      { seatId: 1, delta: 4 },
    ])
    expect(seats[0].lifeTotal).toBe(44)
    expect(seats[1].lifeTotal).toBe(36)
  })

  it('carries a declared attacker through blocker and damage steps before applying life loss', () => {
    const seats = createSeats()
    seats[0].battlefieldCards.push(createCreature('attacker', { power: '3', toughness: '3' }))
    const state = createTurnState()

    expect(declareAttacker(seats, state, 1, 'attacker', 2)).toEqual({ ok: true })
    const blockers = advanceCombatStep(seats, state)
    expect(blockers.turnState.step).toBe('declareBlockers')
    const damageStep = advanceCombatStep(seats, blockers.turnState)
    expect(damageStep.turnState.step).toBe('combatDamage')
    expect(seats[1].lifeTotal).toBe(40)
    expect(advanceCombatStep(seats, damageStep.turnState)).toEqual({
      ok: false,
      error: 'Resolve combat damage before advancing to the next step.',
    })

    const result = resolveCombatDamage(seats, damageStep.turnState)
    expect(result).toMatchObject({
      ok: true,
      lifeChanges: [{ seatId: 2, delta: -3 }],
    })
    expect(seats[1].lifeTotal).toBe(37)
    expect(resolveCombatDamage(seats, { ...damageStep.turnState, damageResolved: true }).ok).toBe(false)
  })

  it('prevents Decayed creatures from blocking and sacrifices an attacking Decayed creature at end of combat', () => {
    const seats = createSeats()
    const decayed = createCreature('decayed', { keywords: ['Decayed'] })
    const attacker = createCreature('attacker')
    seats[0].battlefieldCards.push(decayed)
    seats[1].battlefieldCards.push(attacker)
    const blockerState = createTurnState({
      step: 'declareBlockers',
      activeSeatId: 1,
      attackers: [{ cardId: attacker.id, defenderSeatId: 1 }],
      prioritySeatId: 1,
    })
    expect(declareBlocker(seats, blockerState, 1, decayed.id, attacker.id)).toMatchObject({
      ok: false,
      error: expect.stringContaining('Decayed'),
    })

    const endCombatState = createTurnState({
      step: 'combatDamage',
      damageResolved: true,
      attackers: [{ cardId: decayed.id, defenderSeatId: 2 }],
    })
    const endCombat = advanceCombatStep(seats, endCombatState, getBattlefieldTriggeredAbilities)
    expect(endCombat.turnState.step).toBe('endOfCombat')
    expect(endCombat.queuedTriggerCount).toBe(1)
    expect(resolveTopOfStack(seats, endCombat.turnState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards).not.toContain(decayed)
    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: decayed.id }))
  })

  it('eliminates a player who attempts to draw from an empty library', () => {
    const seats = createSeats()
    seats[0].mainDeck = []
    const state = createTurnState({ step: 'upkeep' })

    const result = advanceCombatStep(seats, state)

    expect(result).toMatchObject({
      ok: true,
      turnState: { step: null, activeSeatId: null, gameOver: true, winnerSeatId: 2 },
      warning: 'Player 1 lost for attempting to draw from an empty library.',
      drewCard: false,
      eliminatedSeatIds: [1],
    })
    expect(seats[0].isEliminated).toBe(true)
  })

  it('assigns attacker damage in blocker order and tramples excess damage to the defending player', () => {
    const seats = createSeats()
    seats[0].battlefieldCards.push(createCreature('attacker', { power: '5', keywords: ['Trample'] }))
    seats[1].battlefieldCards.push(
      createCreature('first-blocker', { toughness: '2' }),
      createCreature('second-blocker', { toughness: '2' }),
    )
    const state = createTurnState({
      step: 'combatDamage',
      attackers: [{ cardId: 'attacker', defenderSeatId: 2, blockerOrder: ['second-blocker', 'first-blocker'] }],
      blockers: [
        { cardId: 'first-blocker', attackerId: 'attacker' },
        { cardId: 'second-blocker', attackerId: 'attacker' },
      ],
    })

    const result = resolveCombatDamage(seats, state)

    expect(result.lifeChanges).toEqual([{ seatId: 2, delta: -1 }])
    expect(seats[1].battlefieldCards).toHaveLength(0)
  })

  it('uses first-strike damage before regular damage and respects indestructible', () => {
    const seats = createSeats()
    seats[0].battlefieldCards.push(createCreature('first-striker', {
      power: '2',
      keywords: ['First strike', 'Deathtouch'],
    }))
    seats[1].battlefieldCards.push(createCreature('indestructible', {
      power: '2',
      toughness: '2',
      keywords: ['Indestructible'],
    }))
    const state = createTurnState({
      step: 'declareBlockers',
      attackers: [{ cardId: 'first-striker', defenderSeatId: 2 }],
      blockers: [{ cardId: 'indestructible', attackerId: 'first-striker' }],
    })

    const firstStrikeStep = advanceCombatStep(seats, state)
    expect(firstStrikeStep.turnState.step).toBe('firstStrikeDamage')
    const firstStrike = resolveCombatDamage(seats, firstStrikeStep.turnState)
    expect(firstStrike.destroyedCards).toEqual([])
    expect(seats[0].battlefieldCards).toHaveLength(1)
    expect(seats[1].battlefieldCards).toHaveLength(1)
    expect(advanceCombatStep(seats, { ...firstStrikeStep.turnState, damageResolved: true }).turnState.step)
      .toBe('combatDamage')
  })

  it('destroys a creature dealt combat damage by a creature with Deathtouch', () => {
    const seats = createSeats()
    seats[0].battlefieldCards.push(createCreature('deathtouch-attacker', {
      power: '1',
      toughness: '3',
      keywords: ['Deathtouch'],
    }))
    seats[1].battlefieldCards.push(createCreature('large-blocker', {
      power: '1',
      toughness: '5',
    }))
    const state = createTurnState({
      step: 'combatDamage',
      attackers: [{ cardId: 'deathtouch-attacker', defenderSeatId: 2 }],
      blockers: [{ cardId: 'large-blocker', attackerId: 'deathtouch-attacker' }],
    })

    const result = resolveCombatDamage(seats, state)

    expect(result.ok).toBe(true)
    expect(seats[1].battlefieldCards).not.toContainEqual(expect.objectContaining({ id: 'large-blocker' }))
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({ id: 'deathtouch-attacker' }))
  })

  it('deals combat damage in both combat damage steps for Double strike', () => {
    const seats = createSeats()
    const attacker = createCreature('double-striker', {
      power: '2',
      toughness: '4',
      keywords: ['Double strike'],
    })
    const blocker = createCreature('double-strike-blocker', {
      power: '2',
      toughness: '4',
    })
    seats[0].battlefieldCards.push(attacker)
    seats[1].battlefieldCards.push(blocker)
    const state = createTurnState({
      step: 'declareBlockers',
      attackers: [{ cardId: attacker.id, defenderSeatId: 2 }],
      blockers: [{ cardId: blocker.id, attackerId: attacker.id }],
    })

    const firstStrikeStep = advanceCombatStep(seats, state)
    expect(firstStrikeStep.turnState.step).toBe('firstStrikeDamage')
    expect(resolveCombatDamage(seats, firstStrikeStep.turnState).ok).toBe(true)
    expect(blocker.damageMarked).toBe(2)
    expect(attacker.damageMarked).toBeUndefined()

    const combatDamageStep = advanceCombatStep(
      seats,
      { ...firstStrikeStep.turnState, damageResolved: true },
    )
    expect(combatDamageStep.turnState.step).toBe('combatDamage')
    expect(resolveCombatDamage(seats, combatDamageStep.turnState).ok).toBe(true)
    expect(seats[1].battlefieldCards).not.toContainEqual(expect.objectContaining({ id: blocker.id }))
    expect(attacker.damageMarked).toBe(2)
  })

  it('passes priority around seated players before advancing a step', () => {
    const seats = createSeats()
    const state = createTurnState({ step: 'upkeep' })

    const firstPass = passPriority(seats, state, 1)
    expect(firstPass.turnState).toMatchObject({ prioritySeatId: 2, passedPrioritySeatIds: [1] })
    const secondPass = passPriority(seats, firstPass.turnState, 2)
    expect(secondPass.turnState).toMatchObject({ step: 'draw', prioritySeatId: 1, passedPrioritySeatIds: [] })
  })

  it("ends the eliminated active player's turn when other players remain", () => {
    const seats = createSeats()
    seats[0].lifeTotal = 1
    seats.push({
      id: 3,
      resumeToken: 'three',
      lifeTotal: 40,
      mainDeck: [],
      handCards: [],
      battlefieldCards: [],
      graveyardCards: [],
      graveyardCount: 0,
    })
    seats[1].battlefieldCards.push(createCreature('attacker'))
    seats[2].battlefieldCards.push(createCreature('survivor', { damageMarked: 1 }))
    const state = createTurnState({
      step: 'combatDamage',
      attackers: [{ cardId: 'attacker', defenderSeatId: 1 }],
    })

    const result = resolveCombatDamage(seats, state)

    expect(result).toMatchObject({ gameOver: false, turnEnded: true, eliminatedSeatIds: [1] })
    const nextTurn = advanceTurnWithCombat(seats, { ...state, damageResolved: true })
    expect(nextTurn).toMatchObject({ turnNumber: 2, activeSeatId: 2, step: 'untap' })
    expect(seats[2].battlefieldCards[0].damageMarked).toBe(0)
  })

  it('keeps the turn at upkeep if a pending library choice prevents the draw step', () => {
    const seats = createSeats()
    seats[0].pendingInspection = 'scry'
    const state = createTurnState({ step: 'upkeep' })

    expect(advanceCombatStep(seats, state)).toEqual({
      ok: false,
      error: 'Draw step: Resolve your current library choice first.',
    })
    expect(state.step).toBe('upkeep')
  })
})
