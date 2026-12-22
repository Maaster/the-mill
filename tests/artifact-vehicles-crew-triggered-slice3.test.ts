import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { compiled, legacy, animated } from './support/compiled'
import { getBattlefieldTriggeredAbilities, getCardActivatedAbilityDefinition, getCardKeywordAbilitySummary, getCardRuleDefinition } from '../server/card-rules.mjs'
import { isValidRuleInstruction } from '../server/rules-instructions.mjs'
import { activateKeywordAbility, cycleCard, queueTriggeredAbilities, resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-engine.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'

const names = ['Unidentified Hovership', "Valor's Flagship", 'Veloheart Bike', 'Voyager Glidecar']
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

describe('Vehicles and crew: other triggered abilities (slice 3)', () => {
  it('loads all four locally catalogued cards with valid explicit rules', () => {
    expect(cards.size).toBe(names.length)
    for (const name of names) {
      expect(rule(name), name).toBeTruthy()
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

  it('crews Voyager Glidecar with legal power and applies creature characteristics', () => {
    const vehicle = { ...cards.get('Voyager Glidecar'), id: 'glidecar', ownerSeatId: 1, rotation: 0 }
    const crew = { id: 'crew', name: 'Pilot', ownerSeatId: 1, type_line: 'Creature — Pilot',
      power: '1', toughness: '1', rotation: 0, keywords: [] }
    const seats: any[] = [
      { id: 1, resumeToken: 'one', battlefieldCards: [vehicle, crew], handCards: [],
        graveyardCards: [], exileCards: [], manaCounters: {} },
      { id: 2, resumeToken: 'two', battlefieldCards: [], handCards: [],
        graveyardCards: [], exileCards: [], manaCounters: {} },
    ]
    const turn: any = { rulesEnabled: true, turnNumber: 2, activeSeatId: 1, prioritySeatId: 1,
      step: 'precombatMain', stack: [], continuousEffects: [], replacementEffects: [], passedPrioritySeatIds: [] }
    expect(activateKeywordAbility(seats, turn, 1, vehicle.id, 'crew', undefined, [], [crew.id]).ok).toBe(true)
    expect(resolveTopOfStack(seats, turn, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(deriveCardCharacteristics(vehicle, turn.continuousEffects, seats, turn).typeLine).toContain('Creature')
  })

  it('exiles a target creature with toughness 5 or less and links it to Hovership', () => {
    const ability = rule('Unidentified Hovership')?.triggeredAbilities?.find((item: any) =>
      item.eventType === 'permanent-entered')
    expect(ability).toBeDefined()
    expect(ability.instructions[0]).toMatchObject({
      type: 'effectProgram',
      targetCardId: 'targetCard',
      targets: [expect.objectContaining({
        cardId: 'targetCard',
        requireCreature: true,
        requireToughnessAtMost: 5,
        minTargets: 0,
        maxTargets: 1,
      })],
    })
    const hovership = { ...cards.get('Unidentified Hovership'), id: 'hovership', ownerSeatId: 1, rotation: 0 }
    const seats: any[] = [
      { id: 1, lifeTotal: 20, resumeToken: 'one', mainDeck: [], handCards: [], graveyardCards: [], exileCards: [], battlefieldCards: [hovership] },
      { id: 2, lifeTotal: 20, resumeToken: 'two', mainDeck: [], handCards: [], graveyardCards: [], exileCards: [], battlefieldCards: [{ id: 'bear', name: 'Grizzly Bears', type_line: 'Creature — Bear', power: '2', toughness: '2', keywords: [], card_faces: [], colors: [], ownerSeatId: 2 }] },
    ]
    const turn: any = { turnNumber: 1, activeSeatId: 1, rulesEnabled: true, stack: [], continuousEffects: [], replacementEffects: [], pendingKeywordChoice: null, passedPrioritySeatIds: [] }
    queueTriggeredAbilities(seats, turn, [{ type: 'permanent-entered', cardId: 'hovership', seatId: 1 }], getBattlefieldTriggeredAbilities)
    expect(turn.pendingKeywordChoice).toBeTruthy()
    expect(resolvePendingKeywordChoice(seats, turn, 1, { value: 'bear', values: ['bear'], cardIds: ['bear'] }, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(resolveTopOfStack(seats, turn, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].battlefieldCards).toHaveLength(0)
    expect(seats[1].exileCards).toEqual([expect.objectContaining({ id: 'bear', exiledWithCardId: 'hovership' })])
    expect(rule('Unidentified Hovership')?.triggeredAbilities?.some((item: any) =>
      item.instructions?.some((instruction: any) =>
        JSON.stringify(instruction).includes('"mark":"manifestDreaded"')
          && JSON.stringify(instruction).includes('"exiledWithSource":true')))).toBe(true)
  })

  it('offers manifest dread to the owner of Hovership’s linked exiled card', () => {
    const instruction = rule('Unidentified Hovership')?.triggeredAbilities?.flatMap((item: any) => item.instructions ?? [])
      .find((item: any) => JSON.stringify(item).includes('"mark":"manifestDreaded"'))
    const seats: any[] = [
      { id: 1, resumeToken: 'one', mainDeck: [], graveyardCards: [], exileCards: [], battlefieldCards: [] },
      { id: 2, resumeToken: 'two', mainDeck: [{ id: 'top-a' }, { id: 'top-b' }],
        graveyardCards: [], exileCards: [{ id: 'exiled-creature', ownerSeatId: 2, exiledWithCardId: 'hovership' }],
        battlefieldCards: [] },
    ]
    const stackObject: any = { id: 'trigger-1', kind: 'triggeredAbility', controllerSeatId: 1, sourceCardId: 'hovership',
      cardSnapshot: { name: 'Unidentified Hovership' }, targets: [], instructions: [instruction] }
    const turn: any = { turnNumber: 1, activeSeatId: 1, rulesEnabled: true, stack: [stackObject], continuousEffects: [],
      replacementEffects: [], pendingKeywordChoice: null, passedPrioritySeatIds: [] }
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(turn.pendingKeywordChoice).toMatchObject({ chooserSeatId: 2 })
    expect(turn.pendingKeywordChoice.decision).toBeDefined()
  })

  it('creates X enhanced Pilots when Valor’s Flagship is cycled', () => {
    const ability = rule("Valor's Flagship")?.triggeredAbilities?.find((item: any) =>
      item.eventType === 'card-cycled')
    expect(ability).toEqual(expect.objectContaining({ triggerFromGraveyard: true }))
    expect(ability.instructions[0]).toMatchObject({ type: 'effectProgram', count: 'eventXValue',
      program: expect.arrayContaining([expect.objectContaining({ op: 'createTokens',
        amount: { slot: 'count' }, token: expect.objectContaining({ name: 'Pilot', power: 1,
          toughness: 1, crewPowerBonus: 2 }) })]) })
  })

  it('pays the selected X value for Valor’s Flagship cycling and queues its trigger', () => {
    const card = { ...cards.get("Valor's Flagship"), ownerSeatId: 1 }
    const seat: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, handCards: [card], handCount: 1,
      graveyardCards: [], exileCards: [], battlefieldCards: [], mainDeck: [],
      manaCounters: { white: 1, blue: 0, black: 0, red: 0, green: 4, colorless: 0 } }
    const turn: any = { rulesEnabled: true, turnNumber: 2, activeSeatId: 1, prioritySeatId: 1,
      step: 'precombatMain', stack: [], continuousEffects: [], replacementEffects: [], passedPrioritySeatIds: [] }
    const response = cycleCard([seat], turn, 1, card.id, getBattlefieldTriggeredAbilities, 'cycling', 2)
    expect(response).toMatchObject({ ok: true, queuedTriggerCount: 1 })
    expect(seat.handCards).toHaveLength(0)
    expect(seat.graveyardCards).toEqual([card])
    expect(seat.manaCounters).toMatchObject({ white: 0, green: 0 })
    expect(turn.stack).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'triggeredAbility',
      instructions: expect.arrayContaining([expect.objectContaining({ type: 'effectProgram', count: 2,
        program: expect.arrayContaining([expect.objectContaining({ op: 'createTokens', amount: { slot: 'count' },
          token: expect.objectContaining({ crewPowerBonus: 2 }) })]) })]) })]))
    expect(resolveTopOfStack([seat], turn).ok).toBe(true)
    expect(seat.battlefieldCards.filter((token: any) => token.name === 'Pilot')).toHaveLength(2)
  })

  it('implements Veloheart’s life trigger and mana ability', () => {
    expect(rule('Veloheart Bike')?.triggeredAbilities).toContainEqual(expect.objectContaining({
      eventType: 'permanent-entered', instructions: expect.arrayContaining([
        expect.objectContaining(compiled({ type: 'gainLife', seatId: 'controller', amount: 2 })),
      ]),
    }))
    expect(getCardActivatedAbilityDefinition(cards.get('Veloheart Bike'))?.activatedAbilities)
      .toEqual(expect.arrayContaining([expect.objectContaining({ manaChoice: 'color' })]))
  })

  it('scries on entry and taps three other creatures for its flying animation', () => {
    const card = rule('Voyager Glidecar')
    expect(card?.triggeredAbilities).toContainEqual(expect.objectContaining({
      eventType: 'permanent-entered', instructions: expect.arrayContaining([
        legacy({ type: 'scry', count: 1 }),
      ]),
    }))
    expect(card?.activatedAbilities).toContainEqual(expect.objectContaining({
      additionalPermanentCost: { action: 'tap', filter: 'creature', count: 3 },
      instructions: expect.arrayContaining([
        animated(),
        expect.objectContaining({ type: 'effectProgram', program: [expect.objectContaining({ effect: expect.objectContaining({
          targetCardId: 'sourceCard', operation: { type: 'addKeywords', keywords: ['Flying'] } }) })] }),
        legacy({ type: 'addPlusOneCounters', targetCardId: 'sourceCard', amount: 1 }),
      ]),
    }))
  })
})
