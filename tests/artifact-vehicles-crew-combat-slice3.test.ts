import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { legacy } from './support/compiled'
import { getBattlefieldTriggeredAbilities, getCardKeywordAbilitySummary, getCardRuleDefinition } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { executeRuleInstruction, isValidRuleInstruction } from '../server/rules-instructions.mjs'
import { queueTriggeredAbilities, resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-engine.mjs'

const names = ['The Regalia', 'The Thanos-Copter', 'Thunderhawk Gunship', 'Tundra Tank',
  'Turtle Van', 'Untethered Express', 'Vibranium Mining Mech', 'Weatherlight']
let cards = new Map<string, any>()

beforeAll(async () => {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  try {
    const escaped = names.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
    const result = database.exec(`SELECT id, name, type_line, mana_cost, cmc, oracle_text,
      keywords, card_faces, colors, power, toughness FROM cards WHERE name IN (${escaped})`)[0]
    cards = new Map(result.values.map((row: any[]) => [String(row[1]), {
      id: String(row[0]), name: String(row[1]), type_line: String(row[2] ?? ''),
      mana_cost: String(row[3] ?? ''), cmc: Number(row[4] ?? 0),
      oracle_text: String(row[5] ?? ''), keywords: JSON.parse(String(row[6] ?? '[]')),
      card_faces: JSON.parse(String(row[7] ?? '[]')), colors: JSON.parse(String(row[8] ?? '[]')),
      power: row[9], toughness: row[10],
    }]))
  } finally {
    database.close()
  }
})

const definition = (name: string) => getCardRuleDefinition(cards.get(name))

describe('Vehicles and crew: combat and attack triggers (slice 3)', () => {
  it('loads all assigned local profiles and confirms their printed Crew abilities', () => {
    expect(cards.size).toBe(names.length)
    for (const name of names) {
      expect(getCardKeywordAbilitySummary(cards.get(name))?.crew?.amount, name).toBeGreaterThan(0)
    }
  })

  it('compiles every assigned card and uses validated instructions', () => {
    for (const name of names) expect(definition(name), name).toBeTruthy()
    const invalid = names.flatMap((name) => (definition(name)?.triggeredAbilities ?? [])
      .flatMap((ability: any) => ability.instructions ?? [])
      .filter((instruction: any) => !isValidRuleInstruction(instruction))
      .map((instruction: any) => `${name}: ${instruction.type}`))
    expect(invalid).toEqual([])
    expect(definition('The Regalia')?.triggeredAbilities?.[0]?.instructions?.[0])
      .toMatchObject({ type: 'effectProgram', program: [expect.anything(), { op: 'mark', mark: 'revealedUntilLandEntersTapped' }] })
    expect(definition('The Thanos-Copter')?.triggeredAbilities)
      .toEqual(expect.arrayContaining([expect.objectContaining({ filterSourceSubtype: 'Vehicle' })]))
    expect(definition('Thunderhawk Gunship')?.triggeredAbilities)
      .toEqual(expect.arrayContaining([expect.objectContaining({ eventType: 'creature-attacks' })]))
    expect(definition('Turtle Van')?.triggeredAbilities?.[0]?.instructions)
      .toEqual(expect.arrayContaining([expect.objectContaining({ targetMustBeCrewedBySource: true })]))
    expect(definition('Weatherlight')?.triggeredAbilities?.[0]?.instructions?.[0])
      .toMatchObject(legacy({ type: 'lookAtTopCardsForCardTypeChoice', cardType: 'Historic', amount: 5 }))
  })

  it('creates two vigilant Astartes Warriors when Thunderhawk Gunship enters', () => {
    const gunship = { ...cards.get('Thunderhawk Gunship'), id: 's3-gunship', ownerSeatId: 1 }
    const seats: any[] = [{ id: 1, resumeToken: 'seat-1', lifeTotal: 30, battlefieldCards: [gunship], handCards: [],
      graveyardCards: [], exileCards: [], mainDeck: [] }]
    const state: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, step: 'precombatMain',
      continuousEffects: [], replacementEffects: [], stack: [], rulesEnabled: true }
    const event = { type: 'permanent-entered', cardId: gunship.id, seatId: 1, typeLine: gunship.type_line }
    const definitions = getBattlefieldTriggeredAbilities(seats, [event], state)
    expect(queueTriggeredAbilities(seats, state, [event], definitions)).toBe(1)
    expect(resolveTopOfStack(seats, state, definitions)).toMatchObject({ ok: true })
    expect(seats[0].battlefieldCards.filter((card: any) => card.isToken)).toHaveLength(2)
    expect(seats[0].battlefieldCards.filter((card: any) => card.isToken)).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'Astartes Warrior', power: 2,
        toughness: 2, colors: ['W'], keywords: ['Vigilance'] })]),
    )
  })

  it('creates tapped Vibranium tokens when Vibranium Mining Mech enters and attacks', () => {
    const mech = { ...cards.get('Vibranium Mining Mech'), id: 's3-vibranium-mech', ownerSeatId: 1 }
    const seats: any[] = [
      { id: 1, resumeToken: 'one', lifeTotal: 20, battlefieldCards: [mech], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [] },
      { id: 2, resumeToken: 'two', lifeTotal: 20, battlefieldCards: [], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [] },
    ]
    const state: any = { turnNumber: 1, activeSeatId: 1, continuousEffects: [],
      replacementEffects: [], stack: [] }
    for (const event of [
      { type: 'permanent-entered', cardId: mech.id, seatId: 1 },
      { type: 'creature-attacks', cardId: mech.id, seatId: 1, defenderSeatId: 2 },
    ]) {
      const definitions = getBattlefieldTriggeredAbilities(seats, [event], state)
      expect(queueTriggeredAbilities(seats, state, [event], definitions)).toBe(1)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    }
    const vibranium = seats[0].battlefieldCards.filter((permanent: any) => permanent.isToken
      && permanent.name === 'Vibranium')
    expect(vibranium).toHaveLength(2)
    expect(vibranium.every((token: any) => token.rotation === 90
      && token.keywords.includes('Indestructible'))).toBe(true)
  })

  it('reveals through the first land, puts it onto the battlefield tapped, and bottoms the rest', () => {
    const regalia = { ...cards.get('The Regalia'), id: 's3-regalia', ownerSeatId: 1 }
    const first = { id: 's3-first', name: 'Top spell', type_line: 'Sorcery', ownerSeatId: 1 }
    const second = { id: 's3-second', name: 'Next spell', type_line: 'Instant', ownerSeatId: 1 }
    const land: any = { id: 's3-land', name: 'Top land', type_line: 'Land — Forest', ownerSeatId: 1 }
    const state: any = { turnNumber: 1, continuousEffects: [], replacementEffects: [] }
    const seats: any[] = [{ id: 1, battlefieldCards: [regalia], handCards: [], graveyardCards: [],
      exileCards: [], mainDeck: [first, second, land] }]
    const events: any[] = []
    expect(executeRuleInstruction(seats, state, { controllerSeatId: 1, sourceCardId: regalia.id },
      { type: 'effectProgram', program: [{ do: 'require', condition: { playerExists: 'you' }, error: 'The library is unavailable.' },
        { op: 'mark', mark: 'revealedUntilLandEntersTapped', player: 'you' }] }, events)).toBeFalsy()
    expect(seats[0].battlefieldCards).toContain(land)
    expect(land.rotation).toBe(90)
    expect(seats[0].mainDeck).toHaveLength(2)
    expect(seats[0].mainDeck.map((card: any) => card.id)).toEqual(expect.arrayContaining([first.id, second.id]))
  })

  it('animates all controlled Vehicles for The Thanos-Copter until end of turn', () => {
    const copter = { ...cards.get('The Thanos-Copter'), id: 's3-copter', ownerSeatId: 1 }
    const other = { ...cards.get('Untethered Express'), id: 's3-other', ownerSeatId: 1 }
    const state: any = { turnNumber: 1, continuousEffects: [], replacementEffects: [] }
    const seats: any[] = [{ id: 1, battlefieldCards: [copter, other], handCards: [],
      graveyardCards: [], exileCards: [], mainDeck: [] }]
    expect(executeRuleInstruction(seats, state, { controllerSeatId: 1, sourceCardId: copter.id },
      {"type":"effectProgram","program":[{"op":"modify","objects":{"all":{"controller":"you","types":["Artifact"],"subtype":"Vehicle"}},"duration":"untilEndOfTurn","addCardTypes":["Creature"]}]}, [])).toBeFalsy()
    expect(deriveCardCharacteristics(copter, state.continuousEffects, seats, state).typeLine).toContain('Creature')
    expect(deriveCardCharacteristics(other, state.continuousEffects, seats, state).typeLine).toContain('Creature')
  })

  it('doubles only +1/+1 counters for a qualifying Turtle Van crew member', () => {
    const turtle = { id: 's3-turtle', name: 'Turtle', ownerSeatId: 1,
      type_line: 'Creature — Turtle', power: '2', toughness: '2', plusOneCounters: 2,
      rotation: 90, keywords: [] }
    const state: any = { turnNumber: 1, continuousEffects: [], replacementEffects: [] }
    const seats: any[] = [{ id: 1, battlefieldCards: [turtle], handCards: [], graveyardCards: [],
      exileCards: [], mainDeck: [] }]
    expect(executeRuleInstruction(seats, state, { controllerSeatId: 1, sourceCardId: 'van' },
      { type: 'effectProgram', program: [{ do: 'if', condition: { objects: { card: turtle.id },
        match: { anyOf: [{ creatureType: 'Mutant' }, { creatureType: 'Ninja' }, { creatureType: 'Turtle' }] } },
      then: [{ op: 'doubleCounters', objects: { card: turtle.id }, counterType: '+1/+1' }] }] }, [])).toBeFalsy()
    expect(turtle.plusOneCounters).toBe(4)
  })

  it('draws for a controlled Vehicle combat hit and lets Weatherlight select a historic card', () => {
    const copter = { ...cards.get('The Thanos-Copter'), id: 's3-copter-damage', ownerSeatId: 1 }
    const weatherlight = { ...cards.get('Weatherlight'), id: 's3-weatherlight', ownerSeatId: 1 }
    const historic = { id: 's3-historic', name: 'Historic Relic', type_line: 'Legendary Artifact', ownerSeatId: 1 }
    const instant = { id: 's3-instant', name: 'Instant', type_line: 'Instant', ownerSeatId: 1 }
    const state: any = { turnNumber: 1, activeSeatId: 1, rulesEnabled: true, step: 'combatDamage',
      prioritySeatId: 1, passedPrioritySeatIds: [], attackers: [], blockers: [], stack: [],
      continuousEffects: [], replacementEffects: [] }
    const seats: any[] = [
      { id: 1, resumeToken: 'one', lifeTotal: 20, battlefieldCards: [copter, weatherlight], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [historic, instant] },
      { id: 2, resumeToken: 'two', lifeTotal: 20, battlefieldCards: [], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [] },
    ]
    const copterDamage = { type: 'damage-dealt', sourceCardId: copter.id, targetSeatId: 2,
      seatId: 1, combatDamage: true }
    expect(queueTriggeredAbilities(seats, state, [copterDamage], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].handCards).toHaveLength(1)

    const weatherlightDamage = { ...copterDamage, sourceCardId: weatherlight.id }
    expect(queueTriggeredAbilities(seats, state, [weatherlightDamage], getBattlefieldTriggeredAbilities)).toBe(2)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseObjects')
    expect(state.pendingKeywordChoice?.decision?.options.map((card: any) => card.id)).toContain(historic.id)
    // Weatherlight's trigger finishes with the answer; the other trigger stays on the stack.
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: historic.id }).ok).toBe(true)
    expect(state.stack).toHaveLength(1)
    expect(seats[0].handCards.map((card: any) => card.id)).toContain(historic.id)
    expect(seats[0].mainDeck.map((card: any) => card.id)).not.toContain(historic.id)
  })
})
