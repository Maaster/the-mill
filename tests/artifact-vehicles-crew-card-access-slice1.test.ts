import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { compiled, legacy, animated } from './support/compiled'
import { getBattlefieldTriggeredAbilities, getBattlefieldContinuousEffects, getCardActivatedAbilityDefinition, getCardKeywordAbilitySummary, getCardSpellDefinition, hasLunarWhaleTopOfLibraryPermission } from '../server/card-rules.mjs'
import { ruleDefinitionWithStatics as getCardRuleDefinition } from './support/rule-view'
import { isValidRuleInstruction } from '../server/rules-instructions.mjs'
import { executeRuleInstruction } from '../server/rules-instructions.mjs'
import { activateKeywordAbility, activateLandAbility, cycleCard, resolveTopOfStack } from '../server/rules-engine.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'

const names = ['Bespoke Battlewagon', 'Clamorous Ironclad', 'Daredevil Dragster',
  'Reckoner Bankbuster', 'Shorikai, Genesis Engine', 'Skybox Ferry', 'The Last Ride', 'The Lunar Whale']
let cards = new Map<string, any>()

beforeAll(async () => {
  const SQL = await initSqlJs()
  const db = new SQL.Database()
  try {
    const escaped = names.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
    const rows = db.exec(`SELECT id,name,type_line,mana_cost,cmc,oracle_text,keywords,card_faces,colors,power,toughness FROM cards WHERE name IN (${escaped})`)[0].values
    cards = new Map(rows.map((r: any[]) => [String(r[1]), { id: String(r[0]), name: String(r[1]),
      type_line: String(r[2] ?? ''), mana_cost: String(r[3] ?? ''), cmc: Number(r[4] ?? 0),
      oracle_text: String(r[5] ?? ''), keywords: JSON.parse(String(r[6] ?? '[]')),
      card_faces: JSON.parse(String(r[7] ?? '[]')), colors: JSON.parse(String(r[8] ?? '[]')),
      power: r[9], toughness: r[10] }]))
  } finally { db.close() }
})

const rule = (name: string) => getCardRuleDefinition(cards.get(name))

describe('Vehicles and crew: card access and selection (slice 1)', () => {
  it('loads all assigned local profiles with valid explicit rules and Crew abilities', () => {
    expect(cards.size).toBe(names.length)
    for (const name of names) {
      expect(getCardKeywordAbilitySummary(cards.get(name))?.crew?.amount, name).toBeGreaterThan(0)
    }
    const invalid = names.flatMap((name) => [
      ...(rule(name)?.triggeredAbilities ?? []),
      ...(rule(name)?.activatedAbilities ?? []),
    ].flatMap((ability: any) => ability.instructions ?? [])
      .filter((instruction: any) => !isValidRuleInstruction(instruction))
      .map((instruction: any) => `${name}: ${instruction.type}`))
    expect(invalid).toEqual([])
  })

  it('supports Bespoke Battlewagon’s energy output and all three energy activations', () => {
    const abilities = getCardActivatedAbilityDefinition(cards.get('Bespoke Battlewagon'))?.activatedAbilities ?? []
    expect(abilities).toHaveLength(4)
    expect(abilities).toEqual(expect.arrayContaining([
      expect.objectContaining({ instructions: expect.arrayContaining([
        expect.objectContaining({ type: 'effectProgram', program: [expect.objectContaining({ op: 'addEnergy', amount: 2 })] }),
      ]) }),
      expect.objectContaining({ energyCost: 2, instructions: expect.arrayContaining([
        legacy({ type: 'tapPermanent', targetCardId: 'targetCard' }),
      ]) }),
      expect.objectContaining({ energyCost: 3, instructions: expect.arrayContaining([
        expect.objectContaining(compiled({ type: 'drawCards', count: 1 })),
      ]) }),
      expect.objectContaining({ energyCost: 4, instructions: expect.arrayContaining([
        animated(),
      ]) }),
    ]))
  })

  it('cycles Clamorous Ironclad for red and Skybox Ferry for two generic mana', () => {
    for (const [name, keywordCosts, manaCounters] of [
      ['Clamorous Ironclad', { Cycling: { red: 1 } }, { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 }],
      ['Skybox Ferry', { Cycling: { generic: 2 } }, { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }],
    ] as any[]) {
      const card = { ...cards.get(name), id: `${name}-cycle`, ownerSeatId: 1, keywordCosts }
      const seat: any = { id: 1, resumeToken: 'one', lifeTotal: 40, handCards: [card], handCount: 1,
        battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [], manaCounters }
      const turn: any = { rulesEnabled: true, turnNumber: 2, activeSeatId: 1, prioritySeatId: 1,
        step: 'precombatMain', stack: [], continuousEffects: [], replacementEffects: [], passedPrioritySeatIds: [] }
      expect(cycleCard([seat], turn, 1, card.id, getBattlefieldTriggeredAbilities, 'cycling').ok, name).toBe(true)
      expect(seat.graveyardCards).toEqual([card])
    }
  })

  it('adds Daredevil Dragster’s velocity counter and only sacrifices it at two', () => {
    const dragster = { ...cards.get('Daredevil Dragster'), id: 'dragster', ownerSeatId: 1 }
    const turn: any = { stack: [], continuousEffects: [], replacementEffects: [], turnNumber: 2, step: 'endOfCombat' }
    const seat: any = { id: 1, resumeToken: 'one', lifeTotal: 40, battlefieldCards: [dragster],
      graveyardCards: [], exileCards: [], handCards: [], mainDeck: [{ id: 'draw-1' }, { id: 'draw-2' }],
      manaCounters: {} }
    const ability = rule('Daredevil Dragster')?.triggeredAbilities?.[0]
    expect(ability?.eventType).toBe('end-of-combat-begins')
    executeRuleInstruction([seat], turn, { sourceCardId: dragster.id, controllerSeatId: 1 },
      compiled({ type: 'addCounter', targetCardId: dragster.id, counterType: 'velocity', amount: 1 }), [])
    executeRuleInstruction([seat], turn, { sourceCardId: dragster.id, controllerSeatId: 1 },
      ability.instructions[1], [])
    expect(dragster.velocityCounters).toBe(1)
    expect(seat.battlefieldCards).toContain(dragster)
    dragster.velocityCounters = 2
    executeRuleInstruction([seat], turn, { sourceCardId: dragster.id, controllerSeatId: 1 },
      ability.instructions[1], [])
    expect(seat.battlefieldCards).not.toContain(dragster)
    expect(seat.graveyardCards).toContain(dragster)
    expect(seat.handCards).toHaveLength(2)
  })

  it('starts Reckoner Bankbuster with three charge counters and creates its tokens on the last activation', () => {
    expect(getCardSpellDefinition(cards.get('Reckoner Bankbuster'))?.entryCounters)
      .toEqual([{ counterType: 'charge', amount: 3 }])
    const bankbuster = { ...cards.get('Reckoner Bankbuster'), id: 'bankbuster', ownerSeatId: 1,
      chargeCounters: 1, rotation: 0 }
    const seat: any = { id: 1, resumeToken: 'one', lifeTotal: 40, battlefieldCards: [bankbuster],
      graveyardCards: [], exileCards: [], handCards: [], mainDeck: [{ id: 'draw-1' }],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } }
    const turn: any = { rulesEnabled: true, turnNumber: 2, activeSeatId: 1, prioritySeatId: 1,
      step: 'precombatMain', stack: [], continuousEffects: [], replacementEffects: [], passedPrioritySeatIds: [] }
    expect(activateLandAbility([seat], turn, 1, bankbuster.id, 0).ok).toBe(true)
    expect(bankbuster.chargeCounters ?? 0).toBe(0)
    expect(resolveTopOfStack([seat], turn, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seat.handCards).toHaveLength(1)
    expect(seat.battlefieldCards.filter((card: any) => card.isToken).map((card: any) => card.name))
      .toEqual(expect.arrayContaining(['Treasure', 'Pilot']))
    expect(seat.battlefieldCards.find((card: any) => card.name === 'Pilot')?.crewPowerBonus).toBe(2)
  })

  it('lets Shorikai draw two, discard one, and create an enhanced Pilot', () => {
    const ability = rule('Shorikai, Genesis Engine')?.activatedAbilities?.[0]
    expect(ability).toEqual(expect.objectContaining({ manaCost: { generic: 1 }, tapSource: true,
      instructions: expect.arrayContaining([
        expect.objectContaining({ type: 'effectProgram', program: expect.arrayContaining([expect.objectContaining({ op: 'draw', amount: 2 }), expect.objectContaining({ op: 'discard', count: 1 })]) }),
        expect.objectContaining({ type: 'effectProgram', program: expect.arrayContaining([
          expect.objectContaining({ op: 'createTokens', amount: 1,
            token: expect.objectContaining({ name: 'Pilot', crewPowerBonus: 2 }) }),
        ]) }),
      ]) }))
  })

  it('sets The Last Ride to 13 minus its controller’s life total', () => {
    const ride = { ...cards.get('The Last Ride'), id: 'last-ride', ownerSeatId: 1 }
    const seat: any = { id: 1, resumeToken: 'one', lifeTotal: 40, battlefieldCards: [ride], handCards: [],
      graveyardCards: [], exileCards: [], manaCounters: {} }
    const continuousEffects = getBattlefieldContinuousEffects([seat])
    expect(deriveCardCharacteristics(ride, continuousEffects, [seat], {}).power).toBe(-27)
    expect(deriveCardCharacteristics(ride, continuousEffects, [seat], {}).toughness).toBe(-27)
    seat.lifeTotal = 8
    expect(deriveCardCharacteristics(ride, continuousEffects, [seat], {}).power).toBe(5)
  })

  it('looks at and plays the library top with The Lunar Whale only after it attacked', () => {
    const whale = { ...cards.get('The Lunar Whale'), id: 'whale' }
    const seat: any = { battlefieldCards: [whale] }
    expect(rule('The Lunar Whale')).toMatchObject({ topOfLibraryLook: true,
      playTopCardFromLibraryIfAttackedThisTurn: true })
    expect(hasLunarWhaleTopOfLibraryPermission(seat, { attackedCardIdsThisTurn: [] })).toBe(false)
    expect(hasLunarWhaleTopOfLibraryPermission(seat, { attackedCardIdsThisTurn: ['whale'] })).toBe(true)
  })

  it('crews Shorikai with the printed total power and applies Vehicle creature characteristics', () => {
    const vehicle = { ...cards.get('Shorikai, Genesis Engine'), id: 'shorikai', ownerSeatId: 1, rotation: 0 }
    const crews = [4, 4].map((power, index) => ({ id: `crew-${index}`, name: 'Pilot', ownerSeatId: 1,
      type_line: 'Creature — Pilot', power: String(power), toughness: '1', rotation: 0, keywords: [] }))
    const seats: any[] = [
      { id: 1, resumeToken: 'one', battlefieldCards: [vehicle, ...crews], handCards: [],
        graveyardCards: [], exileCards: [], manaCounters: {} },
    ]
    const turn: any = { rulesEnabled: true, turnNumber: 2, activeSeatId: 1, prioritySeatId: 1,
      step: 'precombatMain', stack: [], continuousEffects: [], replacementEffects: [], passedPrioritySeatIds: [] }
    expect(deriveCardCharacteristics(vehicle, [], seats, turn).typeLine).not.toContain('Creature')
    expect(activateKeywordAbility(seats, turn, 1, vehicle.id, 'crew', undefined, [], crews.map((c) => c.id)).ok).toBe(true)
    expect(resolveTopOfStack(seats, turn, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const characteristics = deriveCardCharacteristics(vehicle, turn.continuousEffects, seats, turn)
    expect(characteristics.typeLine).toContain('Creature')
    expect(characteristics.power).toBe(8)
    expect(characteristics.toughness).toBe(8)
  })
})
