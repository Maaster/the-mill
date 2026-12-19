import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  getCardActivatedAbilityDefinition,
  getCardKeywordAbilitySummary,
  getCardSpellDefinition,
  getBattlefieldTriggeredAbilities,
} from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { activateKeywordAbility, activateLandAbility, castSpell, resolveTopOfStack } from '../server/rules-engine.mjs'

const names = ['Apocalypse Runner', 'Dreadmobile', 'Heart of Kiran', 'Lifecraft Engine',
  'Meldweb Strider', 'Phantom Train', 'Spire Mechcycle', 'Tangle Tumbler',
  'Thunderous Velocipede', 'War Balloon']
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
      card_faces: JSON.parse(String(r[7] ?? '[]')), colors: JSON.parse(String(r[8] ?? '[]'),
      ), power: r[9], toughness: r[10] }]))
  } finally { db.close() }
})

describe('Vehicles and crew: counters, stats, and keywords (slice 1)', () => {
  it('loads and compiles every assigned Vehicle with the printed Crew value', () => {
    expect(cards.size).toBe(names.length)
    const printedCosts: Record<string, Record<string, number>> = {
      'Apocalypse Runner': { generic: 2, black: 1, red: 1 },
      Dreadmobile: { generic: 2, black: 1 },
      'Heart of Kiran': { generic: 2 },
      'Lifecraft Engine': { generic: 3 },
      'Meldweb Strider': { generic: 4, blue: 1 },
      'Phantom Train': { generic: 3, black: 1 },
      'Spire Mechcycle': { generic: 4, red: 1 },
      'Tangle Tumbler': { generic: 3 },
      'Thunderous Velocipede': { generic: 1, green: 2 },
      'War Balloon': { generic: 2, red: 1 },
    }
    for (const name of names) {
      const card = cards.get(name)
      expect(getCardSpellDefinition(card)?.manaCost, name).toEqual(printedCosts[name])
    }
    for (const [name, amount] of [['Apocalypse Runner', 3], ['Dreadmobile', 1],
      ['Heart of Kiran', 3], ['Lifecraft Engine', 3], ['Meldweb Strider', 3],
      ['Spire Mechcycle', 2], ['Thunderous Velocipede', 3], ['War Balloon', 3]] as const) {
      expect(getCardKeywordAbilitySummary(cards.get(name))?.crew?.amount, name).toBe(amount)
    }
  })

  it('compiles sacrifice, oil counter, and token crew abilities', () => {
    expect(getCardActivatedAbilityDefinition(cards.get('Dreadmobile'))?.activatedAbilities)
      .toMatchObject([{ additionalPermanentCost: { action: 'sacrifice', filter: 'artifactOrCreature' } }])
    expect(getCardSpellDefinition(cards.get('Meldweb Strider'))?.entryCounters)
      .toContainEqual({ counterType: 'oil', amount: 1 })
    expect(getCardActivatedAbilityDefinition(cards.get('Meldweb Strider'))?.activatedAbilities)
      .toMatchObject([{ removeCounterCost: { counterType: 'oil', amount: 1 } }])
    expect(getCardActivatedAbilityDefinition(cards.get('Apocalypse Runner'))?.activatedAbilities)
      .toMatchObject([{ targetFilter: 'creature', targetController: 'controller', targetPowerAtMost: 2 }])
    expect(getCardActivatedAbilityDefinition(cards.get('Tangle Tumbler'))?.activatedAbilities)
      .toHaveLength(2)
    expect(getCardActivatedAbilityDefinition(cards.get('Phantom Train'))?.activatedAbilities)
      .toHaveLength(1)
  })

  it('animates War Balloon at three fire counters and applies Lifecraft Engine type bonuses', () => {
    const balloon = { ...cards.get('War Balloon'), id: 'balloon', fireCounters: 3 }
    const seat: any = { id: 1, battlefieldCards: [balloon] }
    expect(deriveCardCharacteristics(balloon, [], [seat], {}).typeLine).toContain('Creature')

    const engine = { ...cards.get('Lifecraft Engine'), id: 'engine', chosenCreatureType: 'Elf' }
    const vehicle = { ...cards.get('Heart of Kiran'), id: 'vehicle', isCrewedThisTurn: true }
    const elf = { id: 'elf', name: 'Elf', type_line: 'Creature — Elf', power: '2', toughness: '2', keywords: [] }
    seat.battlefieldCards = [engine, vehicle, elf]
    const vehicleCharacteristics = deriveCardCharacteristics(vehicle, [], [seat], {})
    const elfCharacteristics = deriveCardCharacteristics(elf, [], [seat], {})
    expect(vehicleCharacteristics.typeLine).toContain('Elf')
    expect(vehicleCharacteristics.power).toBe(5)
    expect(elfCharacteristics.power).toBe(3)
  })

  it('lets Spire Mechcycle exhaust by tapping another Mount or Vehicle and keeps its animation', () => {
    const mech = { ...cards.get('Spire Mechcycle'), id: 'mech', ownerSeatId: 1, rotation: 0 }
    const mount = { id: 'mount', name: 'Mount', ownerSeatId: 1,
      type_line: 'Creature — Mount', power: '2', toughness: '2', keywords: [], rotation: 0 }
    const vehicle = { ...cards.get('Heart of Kiran'), id: 'other-vehicle', ownerSeatId: 1,
      rotation: 0, isCrewedThisTurn: true }
    const seat: any = { id: 1, resumeToken: 'one', battlefieldCards: [mech, mount, vehicle],
      handCards: [], graveyardCards: [], exileCards: [], manaCounters: {
        white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0,
      } }
    const turn: any = { rulesEnabled: true, activeSeatId: 1, prioritySeatId: 1,
      turnNumber: 1, step: 'precombatMain', stack: [], continuousEffects: [],
      replacementEffects: [], passedPrioritySeatIds: [] }
    const activation = activateKeywordAbility([seat], turn, 1, mech.id, 'exhaust', undefined,
      getBattlefieldTriggeredAbilities, [], 0, [mount.id])
    expect(activation.ok, activation.error).toBe(true)
    expect(mount.rotation).toBe(90)
    expect(resolveTopOfStack([seat], turn, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(mech.plusOneCounters).toBe(2)
    expect(deriveCardCharacteristics(mech, [], [seat], turn).typeLine).toContain('Creature')
  })

  it('allows Heart of Kiran to crew by removing one loyalty counter', () => {
    const heart = { ...cards.get('Heart of Kiran'), id: 'heart', ownerSeatId: 1, rotation: 0 }
    const walker = { id: 'walker', name: 'Planeswalker', ownerSeatId: 1,
      type_line: 'Legendary Planeswalker — Test', loyalty: '3', numberCounter: 3,
      keywords: [], rotation: 0 }
    const seat: any = { id: 1, resumeToken: 'one', battlefieldCards: [heart, walker],
      handCards: [], graveyardCards: [], exileCards: [], manaCounters: {
        white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0,
      } }
    const turn: any = { rulesEnabled: true, activeSeatId: 1, prioritySeatId: 1,
      turnNumber: 1, step: 'precombatMain', stack: [], continuousEffects: [],
      replacementEffects: [], passedPrioritySeatIds: [] }
    const activation = activateKeywordAbility([seat], turn, 1, heart.id, 'crew', undefined,
      getBattlefieldTriggeredAbilities, [], undefined, [walker.id])
    expect(activation.ok, activation.error).toBe(true)
    expect(walker.numberCounter).toBe(2)
    expect(resolveTopOfStack([seat], turn, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(deriveCardCharacteristics(heart, [], [seat], turn).typeLine).toContain('Creature')
  })

  it('adds entry counters from Thunderous Velocipede based on the entrant mana value', () => {
    const velocipede = { ...cards.get('Thunderous Velocipede'), id: 'velocipede', ownerSeatId: 1,
      rotation: 0 }
    const entrant = { id: 'entrant', name: 'Large Creature', ownerSeatId: 1,
      type_line: 'Creature — Giant', mana_cost: '{5}', cmc: 5, power: '5', toughness: '5',
      keywords: [], colors: [], oracle_text: '' }
    const seat: any = { id: 1, resumeToken: 'one', lifeTotal: 40, battlefieldCards: [velocipede],
      handCards: [entrant], graveyardCards: [], exileCards: [], manaCounters: {
        white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0,
      } }
    const turn: any = { rulesEnabled: true, activeSeatId: 1, prioritySeatId: 1,
      turnNumber: 1, step: 'precombatMain', stack: [], continuousEffects: [],
      replacementEffects: [], passedPrioritySeatIds: [] }
    const spell = { speed: 'sorcery', permanentType: 'creature', manaCost: {}, instructions: [] }
    expect(castSpell([seat], turn, 1, entrant.id, spell, {},
      getBattlefieldTriggeredAbilities).ok).toBe(true)
    const result = resolveTopOfStack([seat], turn, getBattlefieldTriggeredAbilities)
    expect(result.ok).toBe(true)
    expect(seat.battlefieldCards.find((card: any) => card.id === entrant.id)?.plusOneCounters).toBe(3)
  })

  it('uses another permanent as Dreadmobile and Phantom Train’s sacrifice cost', () => {
    for (const name of ['Dreadmobile', 'Phantom Train']) {
      const vehicle = { ...cards.get(name), id: `source-${name}`, ownerSeatId: 1, rotation: 0 }
      const artifact = { id: `cost-${name}`, name: 'Artifact token', ownerSeatId: 1,
        type_line: 'Artifact', isToken: true, keywords: [], rotation: 0 }
      const seat: any = { id: 1, resumeToken: 'one', lifeTotal: 40,
        battlefieldCards: [vehicle, artifact], handCards: [], graveyardCards: [], exileCards: [],
        manaCounters: { white: 0, blue: 0, black: 5, red: 0, green: 0, colorless: 5 } }
      const turn: any = { rulesEnabled: true, activeSeatId: 1, prioritySeatId: 1,
        turnNumber: 1, step: 'precombatMain', stack: [], continuousEffects: [],
        replacementEffects: [], passedPrioritySeatIds: [] }
      const activation = activateLandAbility([seat], turn, 1, vehicle.id, 0,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        undefined, [artifact.id])
      expect(activation.ok, `${name}: ${activation.error}`).toBe(true)
      expect(seat.battlefieldCards.some((card: any) => card.id === artifact.id)).toBe(false)
      expect(resolveTopOfStack([seat], turn, getBattlefieldTriggeredAbilities).ok).toBe(true)
      const resolvedVehicle = seat.battlefieldCards.find((card: any) => card.id === vehicle.id)
      expect(resolvedVehicle.plusOneCounters, name).toBe(1)
      if (name === 'Phantom Train') {
        expect(deriveCardCharacteristics(resolvedVehicle, turn.continuousEffects, [seat], turn).typeLine)
          .toContain('Spirit')
      }
    }
  })

  it('grants a creature with power two or less lifelink and evasion with Apocalypse Runner', () => {
    const runner = { ...cards.get('Apocalypse Runner'), id: 'runner', ownerSeatId: 1, rotation: 0 }
    const target = { id: 'target', name: 'Small Creature', ownerSeatId: 1,
      type_line: 'Creature — Human', power: '2', toughness: '2', keywords: [], rotation: 0 }
    const seat: any = { id: 1, resumeToken: 'one', lifeTotal: 40, battlefieldCards: [runner, target],
      handCards: [], graveyardCards: [], exileCards: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const turn: any = { rulesEnabled: true, activeSeatId: 1, prioritySeatId: 1,
      turnNumber: 1, step: 'precombatMain', stack: [], continuousEffects: [],
      replacementEffects: [], passedPrioritySeatIds: [] }
    const activation = activateLandAbility([seat], turn, 1, runner.id, 0, target.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack([seat], turn, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const keywords = deriveCardCharacteristics(target, turn.continuousEffects, [seat], turn).keywords
    expect(keywords).toContain('Lifelink')
    expect(keywords).toContain("Can't be blocked")
  })

  it('spends Meldweb oil, builds War Balloon fire counters, and animates Tangle Tumbler with tokens', () => {
    const seat: any = { id: 1, resumeToken: 'one', lifeTotal: 40, battlefieldCards: [],
      handCards: [], graveyardCards: [], exileCards: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 5 } }
    const turn: any = { rulesEnabled: true, activeSeatId: 1, prioritySeatId: 1,
      turnNumber: 1, step: 'precombatMain', stack: [], continuousEffects: [],
      replacementEffects: [], passedPrioritySeatIds: [] }
    const strider = { ...cards.get('Meldweb Strider'), id: 'strider', ownerSeatId: 1,
      rotation: 0, oilCounters: 1 }
    seat.battlefieldCards = [strider]
    expect(activateLandAbility([seat], turn, 1, strider.id).ok).toBe(true)
    expect(strider.oilCounters).toBeUndefined()
    expect(resolveTopOfStack([seat], turn, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(deriveCardCharacteristics(strider, turn.continuousEffects, [seat], turn).typeLine).toContain('Creature')

    const balloon = { ...cards.get('War Balloon'), id: 'warballoon', ownerSeatId: 1, rotation: 0 }
    seat.battlefieldCards = [balloon]
    for (let index = 0; index < 3; index += 1) {
      expect(activateLandAbility([seat], turn, 1, balloon.id).ok).toBe(true)
      expect(resolveTopOfStack([seat], turn, getBattlefieldTriggeredAbilities).ok).toBe(true)
    }
    expect(balloon.fireCounters).toBe(3)
    expect(deriveCardCharacteristics(balloon, turn.continuousEffects, [seat], turn).typeLine).toContain('Creature')

    const tumbler = { ...cards.get('Tangle Tumbler'), id: 'tumbler', ownerSeatId: 1, rotation: 0 }
    const tokens = [1, 2].map((n) => ({ id: `token-${n}`, name: `Token ${n}`,
      ownerSeatId: 1, isToken: true, type_line: 'Creature — Citizen', power: '1', toughness: '1',
      keywords: [], rotation: 0 }))
    seat.battlefieldCards = [tumbler, ...tokens]
    expect(activateLandAbility([seat], turn, 1, tumbler.id, 1,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, tokens.map((token) => token.id)).ok).toBe(true)
    expect(tokens.map((token) => token.rotation)).toEqual([90, 90])
    expect(resolveTopOfStack([seat], turn, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(deriveCardCharacteristics(tumbler, turn.continuousEffects, [seat], turn).typeLine).toContain('Creature')
  })
})
