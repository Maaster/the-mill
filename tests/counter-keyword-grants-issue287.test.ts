import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import {
  getBattlefieldReplacementEffects,
  getCardActivatedAbilityDefinition,
  getCardRuleDefinition,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { applyReplacementEffects } from '../server/rules-state.mjs'
import { executeRuleInstruction, isValidRuleInstruction } from '../server/rules-instructions.mjs'
import { compiled } from './support/compiled'

const cardNames = [
  'Chariot of the Sun',
  'Drop Tower',
  'Flying Carpet',
  'Fyndhorn Bow',
  'Heartwood Shard',
  'Iron Lance',
  'Soratami Cloud Chariot',
  'The Wind Crystal',
  'War Chariot',
  'Whalebone Glider',
]
const abilityCounts: Record<string, number> = {
  'Chariot of the Sun': 1,
  'Flying Carpet': 1,
  'Fyndhorn Bow': 1,
  'Heartwood Shard': 2,
  'Iron Lance': 1,
  'Soratami Cloud Chariot': 2,
  'The Wind Crystal': 1,
  'War Chariot': 1,
  'Whalebone Glider': 1,
}

const state = () => ({
  turnNumber: 1,
  activeSeatId: 1,
  step: 'precombatMain',
  prioritySeatId: 1,
  passedPrioritySeatIds: [],
  stack: [] as Record<string, unknown>[],
  continuousEffects: [] as Record<string, unknown>[],
  replacementEffects: [] as Record<string, unknown>[],
  rulesEnabled: true,
})

const seat = (id = 1) => ({
  id,
  resumeToken: `seat-${id}`,
  lifeTotal: 30,
  manaCounters: { white: 30, blue: 30, black: 30, red: 30, green: 30, colorless: 30 },
  battlefieldCards: [] as Record<string, any>[],
  graveyardCards: [] as Record<string, any>[],
  handCards: [] as Record<string, any>[],
  exileCards: [] as Record<string, any>[],
  mainDeck: [] as Record<string, any>[],
})

const creature = (id: string, ownerSeatId: number, power = 2, toughness = 3) => ({
  id,
  name: id,
  ownerSeatId,
  type_line: 'Creature — Human',
  power,
  toughness,
  colors: [],
  keywords: [],
  rotation: 0,
})

async function loadCards() {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  const quotedNames = cardNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
  const rows = database.exec(`
    SELECT id,name,type_line,cmc,mana_cost,colors,keywords,keyword_values,
      keyword_costs,oracle_text,produced_mana,card_faces,legalities
    FROM cards
    WHERE name IN (${quotedNames})
  `)[0]?.values ?? []
  const cards = new Map<string, Record<string, any>>()
  try {
    for (const row of rows) {
      const [id, name, typeLine, cmc, manaCost, colors, keywords, keywordValues,
        keywordCosts, oracleText, producedMana, cardFaces, legalities] = row as string[]
      const existing = cards.get(name)
      const legal = JSON.parse(legalities || '{}').commander === 'legal'
      const existingLegal = existing?.legalities?.commander === 'legal'
      if (existing && (existingLegal || !legal)) continue
      cards.set(name, {
        id,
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
        legalities: JSON.parse(legalities || '{}'),
        ownerSeatId: 1,
        rotation: 0,
        tokens: [],
      })
    }
  } finally {
    database.close()
  }
  return cards
}

let cards: Map<string, Record<string, any>>

describe('Counters, stats, and keywords keyword grants issue #287', () => {
  beforeAll(async () => {
    cards = await loadCards()
  })

  it('audits all assigned card profiles and leaves the excluded Attraction unsupported', () => {
    expect([...cards.keys()].sort()).toEqual([...cardNames].sort())
    const attraction = cards.get('Drop Tower')!
    expect(attraction.type_line).toContain('Attraction')
    expect(getCardRuleDefinition(attraction)).toBeTruthy()
    expect(getCardSpellDefinition(attraction)).toBeTruthy()
    expect(getCardActivatedAbilityDefinition(attraction, [seat()])?.activatedAbilities ?? [])
      .toHaveLength(0)

    for (const [name, expectedAbilityCount] of Object.entries(abilityCounts)) {
      const card = cards.get(name)!
      const profile = getCardRuleDefinition(card)
      expect(profile, name).toBeTruthy()
      expect(getCardSpellDefinition(card), name).toBeTruthy()
      const controller = seat()
      controller.battlefieldCards.push(card)
      const abilities = getCardActivatedAbilityDefinition(card, [controller])?.activatedAbilities ?? []
      expect(abilities, name).toHaveLength(expectedAbilityCount)
      for (const ability of abilities) {
        expect(ability.instructions.every(isValidRuleInstruction), `${name} instructions`).toBe(true)
      }
    }

    expect(getCardRuleDefinition(cards.get('The Wind Crystal')!)?.spellCostReductions)
      .toContainEqual({ spellType: 'any', color: 'white', generic: 1 })
  })

  it.each([
    ['Flying Carpet', 'Flying', false],
    ['Fyndhorn Bow', 'First strike', false],
    ['Heartwood Shard', 'Trample', false],
    ['Iron Lance', 'First strike', false],
    ['Soratami Cloud Chariot', 'Flying', true],
    ['War Chariot', 'Trample', false],
    ['Whalebone Glider', 'Flying', false],
  ])('grants %s keyword from %s to a legal target', (name, keyword, controllerOnly) => {
    const controller = seat()
    const opponent = seat(2)
    const game = state()
    const source = structuredClone(cards.get(name)!)
    const targetSeat = controllerOnly ? controller : opponent
    const target = creature(`${name}-target`, targetSeat.id, name === 'Whalebone Glider' ? 3 : 2)
    controller.battlefieldCards.push(source)
    targetSeat.battlefieldCards.push(target)

    const activation = activateLandAbility(
      [controller, opponent], game, controller.id, source.id, 0, target.id,
    )
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(deriveCardCharacteristics(
      target, game.continuousEffects, [controller, opponent], game,
    ).keywords).toContain(keyword)
  })

  it('sets only the target creature base toughness with Chariot of the Sun', () => {
    const controller = seat()
    const opponent = seat(2)
    const game = state()
    const source = structuredClone(cards.get('Chariot of the Sun')!)
    const target = creature('chariot-target', controller.id, 4, 6)
    controller.battlefieldCards.push(source, target)
    opponent.battlefieldCards.push(creature('opponent-creature', opponent.id))

    expect(activateLandAbility(
      [controller, opponent], game, controller.id, source.id, 0, 'opponent-creature',
    ).ok).toBe(false)
    const activation = activateLandAbility(
      [controller, opponent], game, controller.id, source.id, 0, target.id,
    )
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    const characteristics = deriveCardCharacteristics(
      target, game.continuousEffects, [controller, opponent], game,
    )
    expect(characteristics.power).toBe(4)
    expect(characteristics.toughness).toBe(1)
    expect(characteristics.keywords).toContain('Flying')
  })

  it('supports both Heartwood Shard activation costs', () => {
    const controller = seat()
    const game = state()
    const source = structuredClone(cards.get('Heartwood Shard')!)
    const target = creature('heartwood-target', controller.id)
    controller.manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 0 }
    controller.battlefieldCards.push(source, target)

    const abilities = getCardRuleDefinition(source)?.activatedAbilities ?? []
    expect(abilities.map((ability: any) => ability.manaCost)).toEqual([
      { generic: 3 },
      { generic: 0, green: 1 },
    ])
    expect(activateLandAbility(
      [controller], game, controller.id, source.id, 0, target.id,
    ).ok).toBe(false)
    const activation = activateLandAbility(
      [controller], game, controller.id, source.id, 1, target.id,
    )
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(deriveCardCharacteristics(target, game.continuousEffects, [controller], game).keywords)
      .toContain('Trample')
  })

  it('limits Whalebone Glider to creatures with power 3 or less', () => {
    const controller = seat()
    const game = state()
    const source = structuredClone(cards.get('Whalebone Glider')!)
    const target = creature('glider-target', controller.id, 4)
    controller.battlefieldCards.push(source, target)
    const activation = activateLandAbility(
      [controller], game, controller.id, source.id, 0, target.id,
    )
    expect(activation.ok).toBe(false)
  })

  it('prevents combat damage to and from Soratami Cloud Chariot’s target', () => {
    const controller = seat()
    const opponent = seat(2)
    const game = state()
    const source = structuredClone(cards.get('Soratami Cloud Chariot')!)
    const target = creature('chariot-damage-target', controller.id)
    controller.battlefieldCards.push(source, target)
    const activation = activateLandAbility(
      [controller, opponent], game, controller.id, source.id, 1, target.id,
    )
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)

    expect(applyReplacementEffects([controller, opponent], game, {
      type: 'damage',
      sourceCardId: 'attacker',
      targetCardId: target.id,
      amount: 4,
      combatDamage: true,
    }).event.amount).toBe(0)
    expect(applyReplacementEffects([controller, opponent], game, {
      type: 'damage',
      sourceCardId: target.id,
      targetSeatId: opponent.id,
      amount: 4,
      combatDamage: true,
    }).event.amount).toBe(0)
    expect(applyReplacementEffects([controller, opponent], game, {
      type: 'damage',
      sourceCardId: 'attacker',
      targetCardId: target.id,
      amount: 4,
      combatDamage: false,
    }).event.amount).toBe(4)
  })

  it('grants flying and lifelink to its controller’s creatures and doubles only their life gain', () => {
    const controller = seat()
    const opponent = seat(2)
    const game = state()
    const source = structuredClone(cards.get('The Wind Crystal')!)
    const controlledCreature = creature('wind-controlled-creature', controller.id)
    const opponentCreature = creature('wind-opponent-creature', opponent.id)
    controller.battlefieldCards.push(source, controlledCreature)
    opponent.battlefieldCards.push(opponentCreature)

    const activation = activateLandAbility(
      [controller, opponent], game, controller.id, source.id,
    )
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    const controlledKeywords = deriveCardCharacteristics(
      controlledCreature, game.continuousEffects, [controller, opponent], game,
    ).keywords
    const opponentKeywords = deriveCardCharacteristics(
      opponentCreature, game.continuousEffects, [controller, opponent], game,
    ).keywords
    expect(controlledKeywords).toEqual(expect.arrayContaining(['Flying', 'Lifelink']))
    expect(opponentKeywords).not.toEqual(expect.arrayContaining(['Flying', 'Lifelink']))

    game.replacementEffects = getBattlefieldReplacementEffects([controller, opponent])
    const stackObject = { controllerSeatId: controller.id }
    expect(executeRuleInstruction([controller, opponent], game, stackObject, compiled({
      type: 'gainLife', seatId: controller.id, amount: 3,
    }), [])).toBeNull()
    expect(executeRuleInstruction([controller, opponent], game, stackObject, compiled({
      type: 'gainLife', seatId: opponent.id, amount: 3,
    }), [])).toBeNull()
    expect(controller.lifeTotal).toBe(36)
    expect(opponent.lifeTotal).toBe(33)
  })
})
