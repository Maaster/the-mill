import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import {
  activateLandAbility,
  castSpell,
  deriveCardCharacteristics,
  playBasicLand,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
  tapBasicLandForMana,
} from '../server/rules-engine.mjs'
import {
  getCardLandRulesDefinition,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'

const cohortNames = [
  'Basilisk Gate',
  'Captivating Cave',
  'Cave of Temptation',
  'Hall of Oracles',
  'Hashep Oasis',
  'Heart of Yavimaya',
  'Kessig Wolf Run',
  'Room of Refuge',
  'Skarrg, the Rage Pits',
  "Slayers' Stronghold",
  "Spymaster's Vault",
  'Sunhome, Fortress of the Legion',
  'Villainous Hideout',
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

function createCreature(id: string, typeLine = 'Creature — Human'): any {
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
    power: '1',
    toughness: '1',
    plusOneCounters: 0,
    rotation: 0,
  }
}

describe('creature power, counters, and combat-buff land cohort', () => {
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

  it('uses the current Gate count when Basilisk Gate resolves', () => {
    const seats = createSeats()
    const state = createTurnState()
    const gate = createLand(
      'Basilisk Gate',
      '{T}: Add {C}.\n{2}, {T}: Target creature gets +X/+X until end of turn, where X is the number of Gates you control. Activate only as a sorcery.',
      ['C'],
      'Land — Gate',
    )
    const otherGate = createLand('Other Gate', '', ['C'], 'Land — Gate')
    const creature = createCreature('creature')
    seats[0].battlefieldCards.push(gate, otherGate)
    seats[1].battlefieldCards.push(creature)
    seats[0].manaCounters.colorless = 2

    expect(activateLandAbility(seats, state, 1, gate.id, 0, creature.id).ok).toBe(true)
    seats[0].battlefieldCards.push(createLand('New Gate', '', ['C'], 'Land — Gate'))
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(creature, state.continuousEffects, seats, state))
      .toMatchObject({ power: 4, toughness: 4 })
  })

  it('adds counters with a sacrificed Cave and checks Hall of Oracles spell history', () => {
    const seats = createSeats()
    const state = createTurnState()
    const cave = createLand(
      'Cave of Temptation',
      '{T}: Add {C}.\n{1}, {T}: Add one mana of any color.\n{4}, {T}, Sacrifice this land: Put two +1/+1 counters on target creature. Activate only as a sorcery.',
      ['C', 'W', 'U', 'B', 'R', 'G'],
    )
    const creature = createCreature('creature')
    seats[0].battlefieldCards.push(cave)
    seats[1].battlefieldCards.push(creature)
    seats[0].manaCounters.colorless = 4

    expect(activateLandAbility(seats, state, 1, cave.id, 0, creature.id).ok).toBe(true)
    expect(seats[0].battlefieldCards).not.toContain(cave)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(creature.plusOneCounters).toBe(2)

    const hall = createLand(
      'Hall of Oracles',
      "{T}: Add {C}.\n{1}, {T}: Add one mana of any color.\n{T}: Put a +1/+1 counter on target creature. Activate only as a sorcery and only if you've cast an instant or sorcery spell this turn.",
      ['C', 'W', 'U', 'B', 'R', 'G'],
    )
    seats[0].battlefieldCards.push(hall)
    expect(activateLandAbility(seats, state, 1, hall.id, 0, creature.id).ok).toBe(false)

    const instant = {
      id: 'test-instant',
      name: 'Test Life',
      type_line: 'Instant',
      mana_cost: '{G}',
      cmc: 1,
      colors: ['G'],
      keywords: [],
      keywordValues: {},
      keywordCosts: {},
      produced_mana: [],
      oracle_text: 'You gain 3 life.',
      card_faces: [],
    }
    seats[0].handCards.push(instant)
    seats[0].manaCounters.green = 1
    expect(castSpell(seats, state, 1, instant.id, getCardSpellDefinition(instant)).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.instantSorceryCastSeatIdsThisTurn).toContain(1)
    expect(activateLandAbility(seats, state, 1, hall.id, 0, creature.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(creature.plusOneCounters).toBe(3)
  })

  it('supports the two-counter abilities of Captivating Cave and Room of Refuge', () => {
    const seats = createSeats()
    const state = createTurnState()
    const captivatingCave = createLand(
      'Captivating Cave',
      '{T}: Add {C}.\n{1}, {T}: Add one mana of any color.\n{4}, {T}, Sacrifice this land: Put two +1/+1 counters on target creature. Activate only as a sorcery.',
      ['C', 'W', 'U', 'B', 'R', 'G'],
    )
    const roomOfRefuge = createLand(
      'Room of Refuge',
      'This land enters tapped. As it enters, choose a color.\n{T}: Add one mana of the chosen color.\n{5}, {T}, Sacrifice this land: Put two +1/+1 counters on target creature. Activate only as a sorcery.',
      ['W', 'U', 'B', 'R', 'G'],
    )
    const creature = createCreature('creature')
    seats[0].battlefieldCards.push(captivatingCave, roomOfRefuge)
    seats[1].battlefieldCards.push(creature)
    seats[0].manaCounters.colorless = 4

    expect(activateLandAbility(
      seats, state, 1, captivatingCave.id, 0, creature.id,
    ).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(creature.plusOneCounters).toBe(2)

    seats[0].manaCounters.colorless = 5
    roomOfRefuge.rotation = 0
    expect(activateLandAbility(
      seats, state, 1, roomOfRefuge.id, 0, creature.id,
    ).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(creature.plusOneCounters).toBe(4)
  })

  it('sacrifices a Desert for Hashep Oasis and applies fixed creature buffs', () => {
    const seats = createSeats()
    const state = createTurnState()
    const oasis = createLand(
      'Hashep Oasis',
      '{T}: Add {C}.\n{T}, Pay 1 life: Add {G}.\n{1}{G}{G}, {T}, Sacrifice a Desert: Target creature gets +3/+3 until end of turn. Activate only as a sorcery.',
      ['C', 'G'],
      'Land — Desert',
    )
    const desert = createLand('Other Desert', '', ['C'], 'Land — Desert')
    const creature = createCreature('creature')
    seats[0].battlefieldCards.push(oasis, desert)
    seats[1].battlefieldCards.push(creature)
    seats[0].manaCounters.colorless = 1
    seats[0].manaCounters.green = 2

    expect(activateLandAbility(
      seats, state, 1, oasis.id, 0, creature.id, undefined, undefined, undefined, undefined,
      undefined, desert.id,
    ).ok).toBe(true)
    expect(seats[0].battlefieldCards).not.toContain(desert)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(creature, state.continuousEffects, seats, state))
      .toMatchObject({ power: 4, toughness: 4 })
  })

  it('applies Heart of Yavimaya and the Gruul/Boros combat buffs', () => {
    const seats = createSeats()
    const state = createTurnState()
    const heart = createLand(
      'Heart of Yavimaya',
      '{T}: Add {G}.\n{T}: Target creature gets +1/+1 until end of turn.',
      ['G'],
    )
    const skarrg = createLand(
      'Skarrg, the Rage Pits',
      '{T}: Add {C}.\n{R}{G}, {T}: Target creature gets +1/+1 and gains trample until end of turn.',
    )
    const stronghold = createLand(
      "Slayers' Stronghold",
      '{T}: Add {C}.\n{R}{W}, {T}: Target creature gets +2/+0 and gains vigilance and haste until end of turn.',
    )
    const sunhome = createLand(
      'Sunhome, Fortress of the Legion',
      '{T}: Add {C}.\n{2}{R}{W}, {T}: Target creature gains double strike until end of turn.',
    )
    const creature = createCreature('creature')
    seats[0].battlefieldCards.push(heart, skarrg, stronghold, sunhome, creature)
    seats[0].manaCounters.red = 3
    seats[0].manaCounters.green = 1
    seats[0].manaCounters.white = 2
    seats[0].manaCounters.colorless = 2

    expect(activateLandAbility(seats, state, 1, heart.id, 0, creature.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(creature, state.continuousEffects, seats, state))
      .toMatchObject({ power: 2, toughness: 2 })

    heart.rotation = 0
    expect(activateLandAbility(seats, state, 1, skarrg.id, 0, creature.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    let characteristics = deriveCardCharacteristics(creature, state.continuousEffects, seats, state)
    expect(characteristics).toMatchObject({ power: 3, toughness: 3 })
    expect(characteristics.keywords).toContain('Trample')

    expect(activateLandAbility(seats, state, 1, stronghold.id, 0, creature.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    characteristics = deriveCardCharacteristics(creature, state.continuousEffects, seats, state)
    expect(characteristics).toMatchObject({ power: 5, toughness: 3 })
    expect(characteristics.keywords).toEqual(expect.arrayContaining(['Vigilance', 'Haste']))

    expect(activateLandAbility(seats, state, 1, sunhome.id, 0, creature.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(creature, state.continuousEffects, seats, state).keywords)
      .toContain('Double strike')
  })

  it('sacrifices a Forest or sends Heart of Yavimaya to its owner’s graveyard', () => {
    const seats = createSeats()
    const state = createTurnState()
    const heart = createLand(
      'Heart of Yavimaya',
      "If this land would enter, sacrifice a Forest instead. If you do, put this land onto the battlefield. If you don't, put it into its owner's graveyard.\n{T}: Add {G}.\n{T}: Target creature gets +1/+1 until end of turn.",
      ['G'],
    )
    const forest = createLand('Forest', '{T}: Add {G}.', ['G'], 'Basic Land — Forest')
    seats[0].handCards.push(heart)
    seats[0].battlefieldCards.push(forest)

    expect(playBasicLand(seats, state, 1, heart.id).error).toContain('Choose a Forest')
    const result = playBasicLand(seats, state, 1, heart.id, {
      sacrificeLandCardIds: [forest.id],
    })
    expect(result.ok).toBe(true)
    expect(seats[0].battlefieldCards.map((card) => card.id)).toContain(heart.id)
    expect(seats[0].graveyardCards.map((card) => card.id)).toContain(forest.id)
  })

  it('pays X for Kessig Wolf Run and grants trample', () => {
    const seats = createSeats()
    const state = createTurnState()
    const wolfRun = createLand(
      'Kessig Wolf Run',
      '{T}: Add {C}.\n{X}{R}{G}, {T}: Target creature gets +X/+0 and gains trample until end of turn.',
    )
    const creature = createCreature('creature')
    seats[0].battlefieldCards.push(wolfRun)
    seats[1].battlefieldCards.push(creature)
    seats[0].manaCounters.colorless = 3
    seats[0].manaCounters.red = 1
    seats[0].manaCounters.green = 1

    expect(activateLandAbility(seats, state, 1, wolfRun.id, 0, creature.id, 3).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const characteristics = deriveCardCharacteristics(creature, state.continuousEffects, seats, state)
    expect(characteristics).toMatchObject({ power: 4, toughness: 1 })
    expect(characteristics.keywords).toContain('Trample')
  })

  it('connives for Spymaster’s Vault based on creatures that died this turn', () => {
    const seats = createSeats()
    const state = createTurnState()
    const vault = createLand(
      "Spymaster's Vault",
      'This land enters tapped unless you control a Swamp.\n{T}: Add {B}.\n{B}, {T}: Target creature you control connives X, where X is the number of creatures that died this turn. (Draw X cards, then discard X cards. Put a +1/+1 counter on that creature for each nonland card discarded this way.)',
      ['B'],
    )
    const creature = createCreature('creature')
    seats[0].battlefieldCards.push(vault, creature)
    seats[0].manaCounters.black = 1
    seats[0].mainDeck.push(
      { id: 'spell-draw', name: 'Spell', type_line: 'Sorcery' },
      { id: 'land-draw', name: 'Land', type_line: 'Land' },
    )
    queueTriggeredAbilities(seats, state, [
      { type: 'creature-died', cardId: 'dead-creature', typeLine: 'Creature' },
      { type: 'creature-died', cardId: 'another-dead-creature', typeLine: 'Creature' },
      { type: 'permanent-destroyed', cardId: 'dead-artifact', typeLine: 'Artifact', destination: 'graveyard' },
    ])
    expect(state.creaturesDiedThisTurn).toBe(2)

    expect(activateLandAbility(seats, state, 1, vault.id, 0, creature.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).pendingKeywordChoice).toBe(true)
    expect(seats[0].handCards.map((card) => card.id)).toContain('land-draw')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'land-draw' }).ok).toBe(true)

    // The second connive draws and asks for the next discard right away.
    expect(state.pendingKeywordChoice?.decision).toBeDefined()
    expect(seats[0].handCards.map((card) => card.id)).toContain('spell-draw')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'spell-draw' }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(creature.plusOneCounters).toBe(1)
  })

  it('requires a controlled Villain for Villainous Hideout’s connive ability', () => {
    const seats = createSeats()
    const state = createTurnState()
    const hideout = createLand(
      'Villainous Hideout',
      '{T}: Add {C}.\n{T}: Add one mana of any color. Spend this mana only to cast a Villain spell or to activate an ability of a Villain source.\n{3}, {T}: Target Villain you control connives. Activate only as a sorcery. (Draw a card, then discard a card. If you discarded a nonland card, put a +1/+1 counter on that creature.)',
      ['C', 'W', 'U', 'B', 'R', 'G'],
    )
    const villain = createCreature('villain', 'Creature — Villain')
    const otherCreature = createCreature('other-creature')
    seats[0].battlefieldCards.push(hideout, villain)
    seats[1].battlefieldCards.push(otherCreature)
    seats[0].manaCounters.colorless = 3
    seats[0].mainDeck.push({ id: 'drawn-card', name: 'Drawn', type_line: 'Sorcery' })

    expect(activateLandAbility(seats, state, 1, hideout.id, 0, otherCreature.id).ok).toBe(false)
    expect(activateLandAbility(seats, state, 1, hideout.id, 0, villain.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).pendingKeywordChoice).toBe(true)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'drawn-card' }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(villain.plusOneCounters).toBe(1)

    hideout.rotation = 0
    expect(tapBasicLandForMana(seats, state, 1, hideout.id, 'red').ok).toBe(true)
    expect(seats[0].restrictedManaCounters?.villain?.red).toBe(1)

    const ordinarySpell = {
      id: 'ordinary-creature',
      name: 'Ordinary Creature',
      type_line: 'Creature — Human',
      mana_cost: '{1}',
      cmc: 1,
      colors: [],
      keywords: [],
      keywordValues: {},
      keywordCosts: {},
      power: '1',
      toughness: '1',
      produced_mana: [],
      oracle_text: '',
      card_faces: [],
    }
    const villainSpell = {
      ...ordinarySpell,
      id: 'villain-creature',
      name: 'Villain Creature',
      type_line: 'Creature — Villain',
    }
    seats[0].handCards.push(ordinarySpell, villainSpell)
    expect(castSpell(
      seats, state, 1, ordinarySpell.id, getCardSpellDefinition(ordinarySpell),
    ).ok).toBe(false)
    expect(castSpell(
      seats, state, 1, villainSpell.id, getCardSpellDefinition(villainSpell),
    ).ok).toBe(true)
  })
})
