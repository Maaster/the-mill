import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { legacy } from './support/compiled'
import {
  activateLandAbility,
  deriveCardCharacteristics,
  playBasicLand,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { resolveCombatDamage } from '../server/combat-rules.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardLandRulesDefinition,
} from '../server/card-rules.mjs'

const cohortNames = [
  'Barad-dûr',
  'Castle Embereth',
  'Contested War Zone',
  'Crawling Barrens',
  'Daru Encampment',
  'Drannith Ruins',
  'Fortified Beachhead',
  'Goblin Burrows',
  'Griffin Canyon',
  'Okina, Temple to the Grandfathers',
  'Pendelhaven',
  'Rockface Village',
  'Shefet Dunes',
]

function createSeat(id: number): any {
  return {
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 40,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    snowManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    mainDeck: [] as Array<Record<string, any>>,
    handCards: [] as Array<Record<string, any>>,
    handCount: 0,
    battlefieldCards: [] as Array<Record<string, any>>,
    battlefieldCount: 0,
    graveyardCards: [] as Array<Record<string, any>>,
    graveyardCount: 0,
    exileCards: [] as Array<Record<string, any>>,
    exileCount: 0,
  }
}

function createSeats(): any {
  return [createSeat(1), createSeat(2), createSeat(3)]
}

function createTurnState(): any {
  return {
    turnNumber: 1,
    activeSeatId: 1,
    rulesEnabled: true,
    step: 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    stack: [] as Array<Record<string, any>>,
    attackers: [] as Array<Record<string, any>>,
    blockers: [] as Array<Record<string, any>>,
    continuousEffects: [] as Array<Record<string, any>>,
    replacementEffects: [] as Array<Record<string, any>>,
  }
}

function createLand(
  name: string,
  oracleText: string,
  producedMana: string[] = ['C'],
  typeLine = 'Land',
): any {
  const card = {
    id: name.toLocaleLowerCase('en').replaceAll(/[^a-z0-9]+/g, '-'),
    name,
    ownerSeatId: 1,
    type_line: typeLine,
    mana_cost: '',
    cmc: 0,
    colors: [],
    keywords: [],
    keywordValues: {},
    keywordCosts: {},
    produced_mana: producedMana,
    oracle_text: oracleText,
    card_faces: [],
    tokens: [],
    rotation: 0,
  }
  return { ...card, landRulesDefinition: getCardLandRulesDefinition(card) }
}

function createCreature(
  id: string,
  typeLine = 'Creature — Human',
  power = '1',
  toughness = '1',
): any {
  return {
    id,
    name: id,
    ownerSeatId: 1,
    type_line: typeLine,
    mana_cost: '',
    cmc: 1,
    colors: [],
    keywords: [],
    keywordValues: {},
    keywordCosts: {},
    power,
    toughness,
    plusOneCounters: 0,
    rotation: 0,
  }
}

describe('creature growth, counters, and animation land cohort', () => {
  it('compiles every Commander-legal Oracle profile in the thirteen-name cohort', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const escapedNames = cohortNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
    const result = database.exec(`
      SELECT name, type_line, cmc, mana_cost, colors, keywords, keyword_values,
        keyword_costs, oracle_text, produced_mana, card_faces, legalities
      FROM cards
      WHERE name IN (${escapedNames})
    `)
    const supportedNames = new Set<string>()
    const failures: string[] = []
    let profileCount = 0
    try {
      for (const row of result[0]?.values ?? []) {
        const [
          name, typeLine, cmc, manaCost, colors, keywords, keywordValues,
          keywordCosts, oracleText, producedMana, cardFaces, legalities,
        ] = row as [
          string, string, number, string, string, string, string, string, string, string, string, string,
        ]
        if (JSON.parse(legalities || '{}').commander !== 'legal') continue
        supportedNames.add(name)
        const card = {
          name,
          type_line: typeLine,
          cmc,
          mana_cost: manaCost,
          colors: JSON.parse(colors || '[]'),
          keywords: JSON.parse(keywords || '[]'),
          keywordValues: JSON.parse(keywordValues || '{}'),
          keywordCosts: JSON.parse(keywordCosts || '{}'),
          oracle_text: oracleText,
          produced_mana: JSON.parse(producedMana || '[]'),
          card_faces: JSON.parse(cardFaces || '[]'),
        }
        profileCount += 1
        const definition = getCardLandRulesDefinition(card)
        if (!definition?.activatedAbilities?.length) failures.push(`${name}: ${oracleText}`)
      }
    } finally {
      database.close()
    }
    expect([...supportedNames].sort()).toEqual([...cohortNames].sort())
    expect(profileCount).toBeGreaterThan(cohortNames.length)
    expect(failures).toEqual([])
  })

  it('requires a creature death for Barad-dûr and resolves Amass Orcs X', () => {
    const seats = createSeats()
    const state = createTurnState()
    const baradDur = createLand(
      'Barad-dûr',
      'Barad-dûr enters tapped unless you control a legendary creature.\n{T}: Add {B}.\n{X}{X}{B}, {T}: Amass Orcs X. Activate only if a creature died this turn.',
      ['B'],
      'Legendary Land',
    )
    seats[0].battlefieldCards.push(baradDur)
    seats[0].manaCounters.black = 1
    seats[0].manaCounters.colorless = 4

    expect(activateLandAbility(seats, state, 1, baradDur.id, 0, undefined, 2).ok).toBe(false)
    state.creaturesDiedThisTurn = 1
    expect(activateLandAbility(seats, state, 1, baradDur.id, 0, undefined, 2).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const army = seats[0].battlefieldCards.find((card) => /\bArmy\b/i.test(card.type_line ?? ''))
    expect(army).toMatchObject({ plusOneCounters: 2, power: '0', toughness: '0' })
  })

  it('applies Barad-dûr and Fortified Beachhead entry conditions', () => {
    const baradDur = createLand(
      'Barad-dûr',
      'Barad-dûr enters tapped unless you control a legendary creature.\n{T}: Add {B}.\n{X}{X}{B}, {T}: Amass Orcs X. Activate only if a creature died this turn.',
      ['B'],
    )
    const beachhead = createLand(
      'Fortified Beachhead',
      'As this land enters, you may reveal a Soldier card from your hand. This land enters tapped unless you revealed a Soldier card this way or you control a Soldier.\n{T}: Add {W} or {U}.\n{5}, {T}: Soldiers you control get +1/+1 until end of turn.',
      ['W', 'U'],
    )
    const noLegendSeats = createSeats()
    const noLegendState = createTurnState()
    noLegendSeats[0].handCards.push(baradDur)
    expect(playBasicLand(noLegendSeats, noLegendState, 1, baradDur.id).ok).toBe(true)
    expect(noLegendSeats[0].battlefieldCards[0].rotation).toBe(90)

    const legendSeats = createSeats()
    const legendState = createTurnState()
    const legend = createCreature('legend', 'Legendary Creature — Human')
    legendSeats[0].battlefieldCards.push(legend)
    legendSeats[0].handCards.push(baradDur)
    expect(playBasicLand(legendSeats, legendState, 1, baradDur.id).ok).toBe(true)
    expect(legendSeats[0].battlefieldCards[0].rotation).toBe(0)

    const beachheadSeats = createSeats()
    const beachheadState = createTurnState()
    const soldierCard = createCreature('soldier-card', 'Creature — Soldier')
    beachheadSeats[0].handCards.push(beachhead, soldierCard)
    expect(playBasicLand(beachheadSeats, beachheadState, 1, beachhead.id, {
      revealCardId: soldierCard.id,
    }).ok).toBe(true)
    expect(beachheadSeats[0].battlefieldCards[0].rotation).toBe(0)
  })

  it('puts Crawling Barrens counters on before asking whether to animate it', () => {
    const seats = createSeats()
    const state = createTurnState()
    const barrens = createLand(
      'Crawling Barrens',
      "{T}: Add {C}.\n{4}: Put two +1/+1 counters on this land. Then you may have it become a 0/0 Elemental creature until end of turn. It's still a land.",
      ['C'],
    )
    seats[0].battlefieldCards.push(barrens)
    seats[0].manaCounters.colorless = 4

    expect(activateLandAbility(seats, state, 1, barrens.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state)).toMatchObject({
      ok: true,
      pendingKeywordChoice: true,
    })
    expect(barrens.plusOneCounters).toBe(2)
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', chooserSeatId: 1,
      decision: { type: 'yesNo' } })

    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(state.continuousEffects).toEqual(expect.arrayContaining([
      expect.objectContaining({
        targetCardId: barrens.id,
        operation: expect.objectContaining({ type: 'setTypeLine' }),
      }),
    ]))
    expect(deriveCardCharacteristics(barrens, state.continuousEffects, seats, state))
      .toMatchObject({ power: 2, toughness: 2, typeLine: expect.stringContaining('Elemental') })
  })

  it('enforces Drannith Ruins target restrictions and supports every single-creature buff pattern', () => {
    const seats = createSeats()
    const state = createTurnState()
    const ruins = createLand(
      'Drannith Ruins',
      '{T}: Add {C}.\n{2}, {T}: Put two +1/+1 counters on target non-Human creature that entered this turn.',
    )
    const daruEncampment = createLand(
      'Daru Encampment',
      '{T}: Add {C}.\n{W}, {T}: Target Soldier creature gets +1/+1 until end of turn.',
      ['C'],
    )
    const goblinBurrows = createLand(
      'Goblin Burrows',
      '{T}: Add {C}.\n{1}{R}, {T}: Target Goblin creature gets +2/+0 until end of turn.',
      ['C'],
    )
    const okina = createLand(
      'Okina, Temple to the Grandfathers',
      '{T}: Add {G}.\n{G}, {T}: Target legendary creature gets +1/+1 until end of turn.',
      ['G'],
    )
    const pendelhaven = createLand(
      'Pendelhaven',
      '{T}: Add {G}.\n{T}: Target 1/1 creature gets +1/+2 until end of turn.',
      ['G'],
    )
    const rockface = createLand(
      'Rockface Village',
      '{T}: Add {C}.\n{T}: Add {R}. Spend this mana only to cast a creature spell.\n{R}, {T}: Target Lizard, Mouse, Otter, or Raccoon you control gets +1/+0 and gains haste until end of turn. Activate only as a sorcery.',
      ['C', 'R'],
    )
    const human = createCreature('human', 'Creature — Human')
    human.enteredTurnNumber = state.turnNumber
    const oldCreature = createCreature('old-creature', 'Creature — Elf')
    oldCreature.enteredTurnNumber = state.turnNumber - 1
    const soldier = createCreature('soldier', 'Creature — Soldier')
    const goblin = createCreature('goblin', 'Creature — Goblin')
    const legendary = createCreature('legendary', 'Legendary Creature — Elf')
    const oneOne = createCreature('one-one', 'Creature — Spirit')
    const otter = createCreature('otter', 'Creature — Otter')
    for (const creature of [soldier, goblin, legendary, oneOne, otter]) {
      creature.enteredTurnNumber = state.turnNumber
    }
    seats[0].battlefieldCards.push(
      ruins, daruEncampment, goblinBurrows, okina, pendelhaven, rockface,
      human, oldCreature, soldier, goblin, legendary, oneOne, otter,
    )
    seats[0].manaCounters.colorless = 4
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.red = 2
    seats[0].manaCounters.green = 1

    expect(activateLandAbility(seats, state, 1, ruins.id, 0, human.id).ok).toBe(false)
    expect(activateLandAbility(seats, state, 1, ruins.id, 0, oldCreature.id).ok).toBe(false)
    expect(activateLandAbility(seats, state, 1, ruins.id, 0, soldier.id)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(soldier.plusOneCounters).toBe(2)

    expect(activateLandAbility(seats, state, 1, daruEncampment.id, 0, soldier.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(soldier, state.continuousEffects, seats, state))
      .toMatchObject({ power: 4, toughness: 4 })

    const goblinActivation = activateLandAbility(seats, state, 1, goblinBurrows.id, 0, goblin.id)
    expect(goblinActivation.ok, goblinActivation.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(goblin, state.continuousEffects, seats, state).power).toBe(3)

    expect(activateLandAbility(seats, state, 1, okina.id, 0, legendary.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(legendary, state.continuousEffects, seats, state))
      .toMatchObject({ power: 2, toughness: 2 })

    expect(activateLandAbility(seats, state, 1, pendelhaven.id, 0, oneOne.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(oneOne, state.continuousEffects, seats, state))
      .toMatchObject({ power: 2, toughness: 3 })

    expect(activateLandAbility(seats, state, 1, rockface.id, 0, otter.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const otterCharacteristics = deriveCardCharacteristics(otter, state.continuousEffects, seats, state)
    expect(otterCharacteristics.power).toBe(2)
    expect(otterCharacteristics.keywords).toContain('Haste')
  })

  it('lets Griffin Canyon target a noncreature Griffin permanent', () => {
    const seats = createSeats()
    const state = createTurnState()
    const canyon = createLand(
      'Griffin Canyon',
      "{T}: Add {C}.\n{T}: Untap target Griffin. If it's a creature, it gets +1/+1 until end of turn.",
    )
    const griffin = {
      ...createCreature('griffin', 'Enchantment — Griffin'),
      rotation: 90,
    }
    seats[0].battlefieldCards.push(canyon, griffin)

    const canyonActivation = activateLandAbility(seats, state, 1, canyon.id, 0, griffin.id)
    expect(canyonActivation.ok, canyonActivation.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(griffin.rotation).toBe(0)
    expect(state.continuousEffects).toHaveLength(0)
  })

  it('applies creature-team buffs, including Soldier-only buffs and Desert costs', () => {
    const seats = createSeats()
    const state = createTurnState()
    const castle = createLand(
      'Castle Embereth',
      'This land enters tapped unless you control a Mountain.\n{T}: Add {R}.\n{1}{R}{R}, {T}: Creatures you control get +1/+0 until end of turn.',
      ['R'],
    )
    const beachhead = createLand(
      'Fortified Beachhead',
      'As this land enters, you may reveal a Soldier card from your hand. This land enters tapped unless you revealed a Soldier card this way or you control a Soldier.\n{T}: Add {W} or {U}.\n{5}, {T}: Soldiers you control get +1/+1 until end of turn.',
      ['W', 'U'],
    )
    const dunes = createLand(
      'Shefet Dunes',
      '{T}: Add {C}.\n{T}, Pay 1 life: Add {W}.\n{2}{W}{W}, {T}, Sacrifice a Desert: Creatures you control get +1/+1 until end of turn.',
      ['C', 'W'],
      'Land — Desert',
    )
    const desert = createLand('Other Desert', '', ['C'], 'Land — Desert')
    const soldier = createCreature('soldier', 'Creature — Human Soldier')
    const nonSoldier = createCreature('non-soldier', 'Creature — Human')
    seats[0].battlefieldCards.push(castle, beachhead, dunes, desert, soldier, nonSoldier)
    seats[0].manaCounters.colorless = 5
    seats[0].manaCounters.red = 2
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.blue = 1

    const castleActivation = activateLandAbility(seats, state, 1, castle.id, 0)
    expect(castleActivation.ok, castleActivation.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(soldier, state.continuousEffects, seats, state).power).toBe(2)
    expect(deriveCardCharacteristics(nonSoldier, state.continuousEffects, seats, state).power).toBe(2)

    seats[0].manaCounters.colorless = 5
    expect(activateLandAbility(seats, state, 1, beachhead.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(soldier, state.continuousEffects, seats, state))
      .toMatchObject({ power: 3, toughness: 2 })
    expect(deriveCardCharacteristics(nonSoldier, state.continuousEffects, seats, state))
      .toMatchObject({ power: 2, toughness: 1 })

    seats[0].manaCounters.colorless = 2
    seats[0].manaCounters.white = 2
    expect(activateLandAbility(
      seats, state, 1, dunes.id, 0, undefined, undefined, undefined, undefined, undefined,
      undefined, desert.id,
    ).ok).toBe(true)
    expect(seats[0].battlefieldCards).not.toContain(desert)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(nonSoldier, state.continuousEffects, seats, state))
      .toMatchObject({ power: 3, toughness: 2 })
  })

  it('buffs attacking creatures and transfers Contested War Zone after combat damage', () => {
    const seats = createSeats()
    const state = createTurnState()
    state.step = 'combatDamage'
    state.activeSeatId = 2
    const warZone = createLand(
      'Contested War Zone',
      "Whenever a creature deals combat damage to you, that creature's controller gains control of this land.\n{T}: Add {C}.\n{1}, {T}: Attacking creatures get +1/+0 until end of turn.",
    )
    const attacker = createCreature('attacker', 'Creature — Goblin', '2', '2')
    seats[0].battlefieldCards.push(warZone)
    seats[1].battlefieldCards.push(attacker)
    state.attackers = [{ cardId: attacker.id, defenderSeatId: 1 }]
    state.prioritySeatId = 1
    seats[0].manaCounters.colorless = 1

    expect(activateLandAbility(seats, state, 1, warZone.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(attacker, state.continuousEffects, seats, state).power).toBe(3)
    state.step = 'combatDamage'
    const result = resolveCombatDamage(
      seats,
      state,
      (currentSeats, events, currentState) =>
        getBattlefieldTriggeredAbilities(currentSeats, events, currentState),
    )
    expect(result).toMatchObject({ ok: true, queuedTriggerCount: 1 })
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards).not.toContain(warZone)
    expect(seats[1].battlefieldCards).toContain(warZone)
  })
})
