import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { legacy, entryChoice, animated } from './support/compiled'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilityDefinition,
  getCardKeywordAbilitySummary,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import {
  activateKeywordAbility,
  activateLandAbility,
  castSpell,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'

const names = [
  'Air Response Unit', 'Aradara Express', 'Brotherhood Vertibird', 'Brute Suit',
  'Capenna Express', 'Consulate Dreadnought', 'Demolition Stomper', 'Dragonfly Suit',
  'Dusk Legion Dreadnought', 'Funeral Longboat', 'Futurist Sentinel',
  'Gilded Assault Cart', 'Grond, the Gatebreaker', 'Honeymoon Hearse', 'Imposter Mech',
  'Irontread Crusher', 'Midnight Mangler', 'Ovalchase Dragster', 'Peacewalker Colossus',
  'Sky Skiff', "Skyseer's Chariot", 'Sleek Schooner', 'Thundering Chariot',
  'Thundersteel Colossus',
]
let cards = new Map<string, any>()

beforeAll(async () => {
  const SQL = await initSqlJs()
  const db = new SQL.Database()
  try {
    const escaped = names.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
    const rows = db.exec(`SELECT id,name,type_line,mana_cost,cmc,oracle_text,keywords,card_faces,colors,power,toughness FROM cards WHERE name IN (${escaped})`)[0].values
    cards = new Map(rows.map((row: any[]) => [String(row[1]), {
      id: String(row[0]), name: String(row[1]), type_line: String(row[2] ?? ''),
      mana_cost: String(row[3] ?? ''), cmc: Number(row[4] ?? 0),
      oracle_text: String(row[5] ?? ''), keywords: JSON.parse(String(row[6] ?? '[]')),
      card_faces: JSON.parse(String(row[7] ?? '[]')), colors: JSON.parse(String(row[8] ?? '[]')),
      power: row[9], toughness: row[10],
    }]))
  } finally { db.close() }
})

describe('Vehicles and crew: other vehicles (slice 1)', () => {
  it('compiles a spell and the printed Crew value for every assigned Vehicle', () => {
    expect(cards.size).toBe(names.length)
    for (const name of names) {
      expect(getCardSpellDefinition(cards.get(name)), name).not.toBeNull()
      const amount = /^Crew\s+(\d+)/mi.exec(cards.get(name).oracle_text)?.[1]
      expect(getCardKeywordAbilitySummary(cards.get(name))?.crew?.amount, name)
        .toBe(amount === undefined ? undefined : Number(amount))
    }
  })

  it('compiles the bespoke activation and entry abilities', () => {
    expect(getCardActivatedAbilityDefinition(cards.get('Capenna Express'))?.activatedAbilities)
      .toMatchObject([{ additionalPermanentCost: { action: 'sacrifice', filter: 'treasure', count: 1 } }])
    expect(getCardActivatedAbilityDefinition(cards.get('Gilded Assault Cart'))?.activatedAbilities)
      .toMatchObject([{ activationZone: 'graveyard',
        additionalPermanentCost: { action: 'sacrifice', filter: 'treasure', count: 2 },
        instructions: [{ type: 'effectProgram', program: [{ op: 'mark', mark: 'graveyardCardToHand', value: 'source' }] }] }])
    expect(getCardActivatedAbilityDefinition(cards.get('Honeymoon Hearse'))?.activatedAbilities)
      .toMatchObject([{ additionalPermanentCost: { action: 'tap', filter: 'creature', count: 2 } }])
    expect(getCardSpellDefinition(cards.get('Imposter Mech'))?.instructions)
      .toContainEqual(expect.objectContaining({ type: 'effectProgram',
      program: expect.arrayContaining([expect.objectContaining({ mark: 'imposterMechCopiedCreature' })]) }))
    expect(getCardActivatedAbilityDefinition(cards.get('Peacewalker Colossus'))?.activatedAbilities)
      .toMatchObject([{ targetFilter: 'vehicle', targetController: 'controller' }])
    expect(getCardSpellDefinition(cards.get("Skyseer's Chariot"))?.instructions)
      .toContainEqual(entryChoice('chosenCardName'))
  })

  it('derives dynamic stats and turn-dependent Vehicle creature types', () => {
    const vertibird = { ...cards.get('Brotherhood Vertibird'), id: 'vertibird' }
    const artifact = { id: 'artifact', type_line: 'Artifact — Treasure' }
    const stomper = { ...cards.get('Demolition Stomper'), id: 'stomper' }
    const grond = { ...cards.get('Grond, the Gatebreaker'), id: 'grond' }
    const mangler = { ...cards.get('Midnight Mangler'), id: 'mangler' }
    const army = { id: 'army', type_line: 'Creature — Army' }
    const ownTurn = { activeSeatId: 1 }
    const seat: any = { id: 1, battlefieldCards: [vertibird, artifact, stomper, grond, mangler, army] }
    expect(deriveCardCharacteristics(vertibird, [], [seat], ownTurn).power).toBe(5)
    expect(deriveCardCharacteristics(stomper, [], [seat], ownTurn).cantBeBlockedByPowerAtMost).toBe(2)
    expect(deriveCardCharacteristics(grond, [], [seat], ownTurn).typeLine).toContain('Creature')
    expect(deriveCardCharacteristics(mangler, [], [seat], ownTurn).typeLine).not.toContain('Creature')
    expect(deriveCardCharacteristics(mangler, [], [seat], { activeSeatId: 2 }).typeLine).toContain('Creature')
  })

  it('crews a Vehicle and pays Capenna Express with a Treasure', () => {
    const vehicle = { ...cards.get('Air Response Unit'), id: 'vehicle', ownerSeatId: 1, rotation: 0 }
    const pilot = { id: 'pilot', ownerSeatId: 1, type_line: 'Creature — Pilot',
      power: '1', toughness: '1', keywords: [], rotation: 0 }
    const capenna = { ...cards.get('Capenna Express'), id: 'capenna', ownerSeatId: 1, rotation: 0 }
    const treasure = { id: 'treasure', ownerSeatId: 1, type_line: 'Artifact Token — Treasure',
      keywords: [], rotation: 0, isToken: true }
    const seat: any = { id: 1, resumeToken: 'one', lifeTotal: 40,
      battlefieldCards: [vehicle, pilot, capenna, treasure],
      handCards: [], graveyardCards: [], exileCards: [], manaCounters: {
        white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0,
      } }
    const turn: any = { rulesEnabled: true, activeSeatId: 1, prioritySeatId: 1,
      turnNumber: 1, step: 'precombatMain', stack: [], continuousEffects: [], replacementEffects: [],
      passedPrioritySeatIds: [] }
    const crew = activateKeywordAbility([seat], turn, 1, vehicle.id, 'crew', undefined,
      getBattlefieldTriggeredAbilities, [pilot.id])
    expect(crew.ok, crew.error).toBe(true)
    expect(resolveTopOfStack([seat], turn, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(deriveCardCharacteristics(vehicle, [], [seat], turn).typeLine).toContain('Creature')

    const capennaTurn: any = { rulesEnabled: true, activeSeatId: 1, prioritySeatId: 1,
      turnNumber: 1, step: 'precombatMain', stack: [], continuousEffects: [], replacementEffects: [],
      passedPrioritySeatIds: [] }
    const payment = activateLandAbility([seat], capennaTurn, 1, capenna.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      [treasure.id])
    expect(payment.ok, payment.error).toBe(true)
    expect(capennaTurn.stack.at(-1).instructions).toContainEqual(animated())
    const resolution = resolveTopOfStack([seat], capennaTurn, getBattlefieldTriggeredAbilities)
    expect(resolution.ok, resolution.error).toBe(true)
    expect(seat.battlefieldCards.some((card: any) => card.id === treasure.id)).toBe(false)
    expect(capennaTurn.continuousEffects).toHaveLength(2)
    expect(deriveCardCharacteristics(capenna, capennaTurn.continuousEffects, [seat], capennaTurn)
      .typeLine).toContain('Creature')
  })

  it('activates Gilded Assault Cart from the graveyard by sacrificing two Treasures', () => {
    const cart = { ...cards.get('Gilded Assault Cart'), id: 'cart', ownerSeatId: 1 }
    const treasures = [1, 2].map((index) => ({ id: `treasure-${index}`, ownerSeatId: 1,
      type_line: 'Artifact Token — Treasure', keywords: [], rotation: 0, isToken: true }))
    const seat: any = { id: 1, resumeToken: 'one', lifeTotal: 40, battlefieldCards: treasures,
      handCards: [], graveyardCards: [cart], exileCards: [], manaCounters: {
        white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0,
      } }
    const turn: any = { rulesEnabled: true, activeSeatId: 1, prioritySeatId: 1,
      turnNumber: 1, step: 'precombatMain', stack: [], continuousEffects: [], replacementEffects: [],
      passedPrioritySeatIds: [] }
    const activation = activateLandAbility([seat], turn, 1, cart.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      treasures.map((treasure) => treasure.id))
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack([seat], turn, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seat.graveyardCards).not.toContainEqual(expect.objectContaining({ id: cart.id }))
    expect(seat.handCards).toContainEqual(expect.objectContaining({ id: cart.id }))
    expect(seat.battlefieldCards).toHaveLength(0)
  })

  it('lets Imposter Mech copy a creature controlled by an opponent as a Vehicle', () => {
    const mech = { ...cards.get('Imposter Mech'), id: 'imposter', ownerSeatId: 1 }
    const opponentCreature = { id: 'opponent-creature', ownerSeatId: 2,
      name: 'Opponent Bear', type_line: 'Creature — Bear', mana_cost: '{2}{G}', cmc: 3,
      colors: ['G'], keywords: ['Trample'], power: '3', toughness: '3' }
    const first: any = { id: 1, resumeToken: 'one', lifeTotal: 40, battlefieldCards: [],
      handCards: [mech], graveyardCards: [], exileCards: [], manaCounters: {
        white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 1,
      } }
    const second: any = { id: 2, resumeToken: 'two', lifeTotal: 40,
      battlefieldCards: [opponentCreature], handCards: [], graveyardCards: [], exileCards: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const seats = [first, second]
    const turn: any = { rulesEnabled: true, activeSeatId: 1, prioritySeatId: 1,
      turnNumber: 1, step: 'precombatMain', stack: [], continuousEffects: [], replacementEffects: [],
      passedPrioritySeatIds: [] }
    const spell = getCardSpellDefinition(mech)
    expect(castSpell(seats, turn, 1, mech.id, spell).ok).toBe(true)
    const choice = resolveTopOfStack(seats, turn, getBattlefieldTriggeredAbilities)
    expect(choice.ok, choice.error).toBe(true)
    expect(turn.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    const copied = resolvePendingKeywordChoice(seats, turn, 1,
      { value: opponentCreature.id }, getBattlefieldTriggeredAbilities)
    expect(copied.ok, copied.error).toBe(true)
    expect(turn.stack).toHaveLength(0)
    const entered = first.battlefieldCards.find((card: any) => card.id === mech.id)
    expect(entered.type_line).toBe('Artifact — Vehicle')
    expect(entered.power).toBe('3')
    expect(entered.toughness).toBe('3')
    expect(entered.keywords).toContain('Trample')
    expect(getCardKeywordAbilitySummary(entered)?.crew?.amount).toBe(3)
  })

  it('adds Skyseer’s Chariot’s tax to activated abilities with the chosen name', () => {
    const chariot = { ...cards.get("Skyseer's Chariot"), id: 'chariot', ownerSeatId: 1,
      chosenCardName: 'Peacewalker Colossus', rotation: 0 }
    const source = { ...cards.get('Peacewalker Colossus'), id: 'source', ownerSeatId: 1, rotation: 0 }
    const target = { ...cards.get('Air Response Unit'), id: 'target', ownerSeatId: 1, rotation: 0 }
    const seat: any = { id: 1, resumeToken: 'one', battlefieldCards: [chariot, source, target],
      handCards: [], graveyardCards: [], exileCards: [], manaCounters: {
        white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 1,
      } }
    const turn: any = { rulesEnabled: true, activeSeatId: 1, prioritySeatId: 1,
      turnNumber: 1, step: 'precombatMain', stack: [], continuousEffects: [], replacementEffects: [],
      passedPrioritySeatIds: [] }
    const activation = activateLandAbility([seat], turn, 1, source.id, 0, target.id)
    expect(activation.ok).toBe(false)
    expect(activation.error).toContain('not have enough mana')
  })
})
