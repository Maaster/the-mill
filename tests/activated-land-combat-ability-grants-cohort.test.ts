import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import {
  activateLandAbility,
  castSpell,
  deriveCardCharacteristics,
  resolveTopOfStack,
  tapBasicLandForMana,
} from '../server/rules-engine.mjs'
import { declareBlocker } from '../server/combat-rules.mjs'
import { getCardLandRulesDefinition } from '../server/card-rules.mjs'
import { getLandManaAbilityOptions } from '../server/rules-characteristics.mjs'

const cohortNames = [
  'Secret Tunnel',
  'Shinka, the Bloodsoaked Keep',
  "Shizo, Death's Storehouse",
  'Turtle Lair',
  'Vault of the Archangel',
  "Witch's Clinic",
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

function createLand(name: string, oracleText: string, producedMana: string[] = ['C'], typeLine = 'Land'): any {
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

function createCreature(id: string, typeLine = 'Creature — Human', colors: string[] = []): any {
  return {
    id,
    name: id,
    ownerSeatId: 1,
    type_line: typeLine,
    mana_cost: '',
    cmc: 1,
    colors,
    keywords: [],
    keywordValues: {},
    keywordCosts: {},
    power: '2',
    toughness: '2',
    plusOneCounters: 0,
    rotation: 0,
  }
}

function activateTargetedLandAbility(
  seats: ReturnType<typeof createSeats>,
  state: ReturnType<typeof createTurnState>,
  land: ReturnType<typeof createLand>,
  targetCardId: string,
  secondTargetCardId?: string,
) {
  return activateLandAbility(
    seats,
    state,
    1,
    land.id,
    0,
    targetCardId,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    secondTargetCardId,
  )
}

describe('combat ability grant and evasion land cohort', () => {
  it('compiles every Commander-legal Oracle profile in the six-name cohort', async () => {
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

  it('grants first strike and fear to targeted legendary creatures', () => {
    const seats = createSeats()
    const state = createTurnState()
    const shinka = createLand(
      'Shinka, the Bloodsoaked Keep',
      '{T}: Add {R}.\n{R}, {T}: Target legendary creature gains first strike until end of turn.',
      ['R'],
      'Legendary Land',
    )
    const shizo = createLand(
      "Shizo, Death's Storehouse",
      "{T}: Add {B}.\n{B}, {T}: Target legendary creature gains fear until end of turn. (It can't be blocked except by artifact creatures and/or black creatures.)",
      ['B'],
      'Legendary Land',
    )
    const legend = createCreature('legend', 'Legendary Creature — Human')
    seats[0].battlefieldCards.push(shinka, shizo, legend)
    seats[0].manaCounters.red = 1
    expect(activateTargetedLandAbility(seats, state, shinka, legend.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(legend, state.continuousEffects, seats, state).keywords)
      .toContain('First strike')

    state.prioritySeatId = 1
    seats[0].manaCounters.black = 1
    expect(activateTargetedLandAbility(seats, state, shizo, legend.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(legend, state.continuousEffects, seats, state).keywords)
      .toContain('Fear')
  })

  it('requires Ninja or Turtle for Turtle Lair and grants evasion until end of turn', () => {
    const seats = createSeats()
    const state = createTurnState()
    const lair = createLand(
      'Turtle Lair',
      '{T}: Add {C}.\n{T}: Add one mana of any color. Spend this mana only to cast a Ninja or Turtle spell.\n{3}, {T}: Target Ninja or Turtle can\'t be blocked this turn.',
      ['B', 'C', 'G', 'R', 'U', 'W'],
    )
    const human = createCreature('human', 'Creature — Human')
    const ninja = createCreature('ninja', 'Creature — Ninja')
    seats[0].battlefieldCards.push(lair, human, ninja)
    seats[0].manaCounters.colorless = 3

    expect(activateTargetedLandAbility(seats, state, lair, human.id).ok).toBe(false)
    expect(activateTargetedLandAbility(seats, state, lair, ninja.id)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(ninja, state.continuousEffects, seats, state).keywords)
      .toContain("Can't be blocked")
  })

  it('spends Turtle Lair restricted mana only to cast Ninja or Turtle spells', () => {
    const attemptCast = (typeLine: string) => {
      const seats = createSeats()
      const state = createTurnState()
      const lair = createLand(
        'Turtle Lair',
        '{T}: Add {C}.\n{T}: Add one mana of any color. Spend this mana only to cast a Ninja or Turtle spell.\n{3}, {T}: Target Ninja or Turtle can\'t be blocked this turn.',
        ['B', 'C', 'G', 'R', 'U', 'W'],
      )
      const manaOptions = getLandManaAbilityOptions(lair)
      const manaOptionIndex = manaOptions.findIndex(
        (option) => option.spellRestriction === 'ninja-or-turtle',
      )
      seats[0].battlefieldCards.push(lair)
      const manaActivation = tapBasicLandForMana(
        seats, state, 1, lair.id, undefined, manaOptionIndex,
      )
      expect(manaActivation.ok, JSON.stringify({ manaOptionIndex, manaOptions, manaActivation }))
        .toBe(true)
      const spell = {
        id: `spell-${typeLine.replaceAll(/[^a-z]+/gi, '-').toLowerCase()}`,
        name: 'Test spell',
        type_line: typeLine,
        colors: ['R'],
        keywords: [],
        card_faces: [],
      }
      seats[0].handCards.push(spell)
      seats[0].handCount = 1
      return castSpell(seats, state, 1, spell.id, {
        speed: 'sorcery',
        permanentType: 'creature',
        manaCost: { generic: 1 },
        instructions: [],
      })
    }

    expect(attemptCast('Creature — Ninja').ok).toBe(true)
    expect(attemptCast('Creature — Turtle').ok).toBe(true)
    expect(attemptCast('Creature — Human').ok).toBe(false)
  })

  it('grants deathtouch and lifelink to creatures its controller controls', () => {
    const seats = createSeats()
    const state = createTurnState()
    const vault = createLand(
      'Vault of the Archangel',
      '{T}: Add {C}.\n{2}{W}{B}, {T}: Creatures you control gain deathtouch and lifelink until end of turn.',
    )
    const ownCreature = createCreature('own-creature')
    const otherCreature = createCreature('other-creature')
    seats[0].battlefieldCards.push(vault, ownCreature)
    seats[1].battlefieldCards.push(otherCreature)
    seats[0].manaCounters.colorless = 2
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.black = 1

    expect(activateLandAbility(seats, state, 1, vault.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const ownKeywords = deriveCardCharacteristics(ownCreature, state.continuousEffects, seats, state).keywords
    const opposingKeywords = deriveCardCharacteristics(otherCreature, state.continuousEffects, seats, state).keywords
    expect(ownKeywords).toEqual(expect.arrayContaining(['Deathtouch', 'Lifelink']))
    expect(opposingKeywords).not.toContain('Deathtouch')
    expect(opposingKeywords).not.toContain('Lifelink')
  })

  it('only targets a commander with Witch’s Clinic', () => {
    const seats = createSeats()
    const state = createTurnState()
    const clinic = createLand(
      "Witch's Clinic",
      '{T}: Add {C}.\n{2}, {T}: Target commander gains lifelink until end of turn.',
    )
    const commander = createCreature('commander', 'Legendary Creature — Human')
    const other = createCreature('other', 'Legendary Creature — Human')
    seats[0].commanderCard = commander
    seats[0].battlefieldCards.push(clinic, commander, other)
    seats[0].manaCounters.colorless = 2

    expect(activateTargetedLandAbility(seats, state, clinic, other.id).ok).toBe(false)
    expect(activateTargetedLandAbility(seats, state, clinic, commander.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(commander, state.continuousEffects, seats, state).keywords)
      .toContain('Lifelink')
  })

  it('requires two controlled creatures to share a type for Secret Tunnel', () => {
    const seats = createSeats()
    const state = createTurnState()
    const tunnel = createLand(
      'Secret Tunnel',
      "This land can't be blocked.\n{T}: Add {C}.\n{4}, {T}: Two target creatures you control that share a creature type can't be blocked this turn.",
      ['C'],
      'Land — Cave',
    )
    const first = createCreature('first', 'Creature — Human Soldier')
    const second = createCreature('second', 'Creature — Human Wizard')
    const unrelated = createCreature('unrelated', 'Creature — Elf')
    seats[0].battlefieldCards.push(tunnel, first, second, unrelated)
    seats[0].manaCounters.colorless = 4

    expect(deriveCardCharacteristics(tunnel, state.continuousEffects, seats, state).keywords)
      .toContain("Can't be blocked")
    expect(activateTargetedLandAbility(seats, state, tunnel, first.id, unrelated.id).ok).toBe(false)
    const activation = activateTargetedLandAbility(seats, state, tunnel, first.id, second.id)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(first, state.continuousEffects, seats, state).keywords)
      .toContain("Can't be blocked")
    expect(deriveCardCharacteristics(second, state.continuousEffects, seats, state).keywords)
      .toContain("Can't be blocked")
  })

  it('makes a creature with granted fear unblockable by nonartifact, nonblack blockers', () => {
    const seats = createSeats()
    const state = createTurnState()
    const attacker = createCreature('attacker', 'Legendary Creature — Human')
    attacker.keywords = ['Fear']
    const blocker = createCreature('blocker', 'Creature — Soldier', ['W'])
    seats[0].battlefieldCards.push(attacker)
    seats[1].battlefieldCards.push(blocker)
    state.step = 'declareBlockers'
    state.attackers = [{ cardId: attacker.id, defenderSeatId: 2 }]

    expect(declareBlocker(seats, state, 2, blocker.id, attacker.id)).toMatchObject({
      ok: false,
      error: expect.stringContaining('fear'),
    })
  })
})
