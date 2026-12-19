import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilityDefinition,
  getCardKeywordAbilitySummary,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import { activateKeywordAbility, activateLandAbility, resolveTopOfStack } from '../server/rules-engine.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'

const names = ['Cargo Ship', "Cultivator's Caravan", 'Dependable Quinjet', 'Flywheel Racer']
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

function createSeat(cardsOnBattlefield: any[]) {
  return { id: 1, resumeToken: 'one', lifeTotal: 40, battlefieldCards: cardsOnBattlefield,
    handCards: [], graveyardCards: [], exileCards: [], mainDeck: [], manaCounters: {
      white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0,
    } }
}

function createTurn() {
  return { rulesEnabled: true, activeSeatId: 1, prioritySeatId: 1, turnNumber: 1,
    step: 'precombatMain', stack: [], continuousEffects: [], replacementEffects: [], passedPrioritySeatIds: [] }
}

function activate(seat: any, turn: any, card: any, abilityIndex: number, chosenManaColor?: string) {
  return activateLandAbility(seat ? [seat] : [], turn, seat.id, card.id, abilityIndex,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, chosenManaColor)
}

describe('Vehicles and crew: mana and resource effects (slice 1)', () => {
  it('compiles a spell and a mana ability for every assigned card', () => {
    expect(cards.size).toBe(names.length)
    for (const name of names) {
      expect(getCardSpellDefinition(cards.get(name)), name).not.toBeNull()
      const manaAbility = getCardActivatedAbilityDefinition(cards.get(name))?.activatedAbilities
        ?.find((ability: any) => ability.manaAbility === true)
      expect(manaAbility, name).toBeDefined()
    }
    expect(getCardKeywordAbilitySummary(cards.get('Cargo Ship'))?.crew?.amount).toBe(1)
    expect(getCardKeywordAbilitySummary(cards.get("Cultivator's Caravan"))?.crew?.amount).toBe(3)
    expect(getCardKeywordAbilitySummary(cards.get('Dependable Quinjet'))?.crew?.amount).toBe(4)
    expect(getCardKeywordAbilitySummary(cards.get('Flywheel Racer'))?.crew?.amount).toBe(1)
  })

  it('produces colorless mana from Cargo Ship restricted to artifact spells and abilities', () => {
    const ship = { ...cards.get('Cargo Ship'), id: 'cargo', ownerSeatId: 1, rotation: 0 }
    const seat: any = createSeat([ship])
    const turn: any = createTurn()
    const ability = getCardActivatedAbilityDefinition(cards.get('Cargo Ship'))!.activatedAbilities[0]
    expect(ability).toMatchObject({ manaAbility: true, spellRestriction: 'artifact', tapCost: true })
    expect(activate(seat, turn, ship, 0).ok).toBe(true)
    expect(turn.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.restrictedManaCounters.artifact.colorless).toBe(1)
  })

  it('lets Caravan and Quinjet choose any color for their mana abilities', () => {
    for (const name of ["Cultivator's Caravan", 'Dependable Quinjet']) {
      const vehicle = { ...cards.get(name), id: `${name}-vehicle`, ownerSeatId: 1, rotation: 0 }
      const seat: any = createSeat([vehicle])
      const turn: any = createTurn()
      const ability = getCardActivatedAbilityDefinition(cards.get(name))!.activatedAbilities[0]
      expect(ability.manaChoice).toBe('color')
      expect(activate(seat, turn, vehicle, 0, 'red').ok, name).toBe(true)
      expect(turn.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
      expect(seat.manaCounters.red, name).toBe(1)
    }
  })

  it('only lets Flywheel Racer tap for mana while it is a creature', () => {
    const racer = { ...cards.get('Flywheel Racer'), id: 'racer', ownerSeatId: 1, rotation: 0 }
    const pilot = { id: 'pilot', name: 'Pilot', ownerSeatId: 1, type_line: 'Creature — Pilot',
      power: '1', toughness: '1', keywords: [], rotation: 0 }
    const seat: any = createSeat([racer, pilot])
    const turn: any = createTurn()
    const ability = getCardActivatedAbilityDefinition(cards.get('Flywheel Racer'))!.activatedAbilities[0]
    expect(activate(seat, turn, racer, 0, 'green').ok).toBe(false)
    expect(activateKeywordAbility([seat], turn, 1, racer.id, 'crew', undefined,
      getBattlefieldTriggeredAbilities, [pilot.id]).ok).toBe(true)
    expect(resolveTopOfStack([seat], turn, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(deriveCardCharacteristics(racer, turn.continuousEffects, [seat], turn).typeLine).toContain('Creature')
    expect(ability.activationCondition).toEqual({ type: 'sourceIsCreature' })
    expect(activate(seat, turn, racer, 0, 'green').ok).toBe(true)
    expect(turn.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.manaCounters.green).toBe(1)
  })
})
