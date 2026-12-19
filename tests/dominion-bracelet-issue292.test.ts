import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { legacy } from './support/compiled'
import {
  getCardActivatedAbilityDefinition,
  getCardRuleDefinition,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import { advanceTurnWithCombat } from '../server/combat-rules.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'

type TestCard = Record<string, any>
type TestSeat = Record<string, any>
type TestState = Record<string, any>

const cards: TestCard[] = []

beforeAll(async () => {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  try {
    const rows = database.exec(`
      SELECT id, name, type_line, cmc, mana_cost, colors, keywords, keyword_values,
        keyword_costs, oracle_text, card_faces, legalities
      FROM cards
      WHERE name = 'The Dominion Bracelet'
    `)[0]?.values ?? []
    for (const row of rows) {
      const [
        id, name, typeLine, cmc, manaCost, colors, keywords, keywordValues,
        keywordCosts, oracleText, cardFaces, legalities,
      ] = row as Array<string | number | null>
      if (JSON.parse(String(legalities ?? '{}')).commander !== 'legal') continue
      cards.push({
        id: String(id),
        name: String(name),
        type_line: String(typeLine ?? ''),
        cmc: Number(cmc ?? 0),
        mana_cost: String(manaCost ?? ''),
        colors: JSON.parse(String(colors ?? '[]')),
        keywords: JSON.parse(String(keywords ?? '[]')),
        keywordValues: JSON.parse(String(keywordValues ?? '{}')),
        keywordCosts: JSON.parse(String(keywordCosts ?? '{}')),
        oracle_text: String(oracleText ?? ''),
        card_faces: JSON.parse(String(cardFaces ?? '[]')),
      })
    }
  } finally {
    database.close()
  }
})

function createSeat(id: number): TestSeat {
  return {
    id,
    ownerSocketId: `socket-${id}`,
    resumeToken: `seat-${id}`,
    isEliminated: false,
    lifeTotal: 40,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    handCards: [],
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
    mainDeck: [],
  }
}

function createState(overrides: TestState = {}): TestState {
  return {
    turnNumber: 5,
    activeSeatId: 1,
    step: 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    rulesEnabled: true,
    stack: [],
    continuousEffects: [],
    replacementEffects: [],
    pendingPlayerControlEffects: [],
    ...overrides,
  }
}

describe('The Dominion Bracelet (issue #292)', () => {
  it('audits Commander-legal printings and grants the opponent-control ability', () => {
    expect(cards.length).toBeGreaterThan(0)
    for (const card of cards) {
      const rule = getCardRuleDefinition(card)
      const equip = rule?.keywordAbilities?.equip
      const ability = equip?.grantedActivatedAbilities?.[0]
      expect(getCardSpellDefinition(card)?.manaCost).toEqual({ generic: 2 })
      expect(equip?.powerBonus).toBe(1)
      expect(equip?.toughnessBonus).toBe(1)
      expect(ability).toMatchObject({
        kind: 'ruleSequence',
        manaCost: { generic: 15 },
        exileGrantedEquipmentSource: true,
        genericCostReductionPerSourcePower: true,
        sorcerySpeed: true,
        targetKind: 'player',
        targetController: 'opponent',
        instructions: [{
          type: 'effectProgram',
          targetSeatId: 'targetSeat',
          program: [{ op: 'controlPlayerNextTurn', player: { seat: { slot: 'targetSeatId' } } }],
        }],
      })
    }
  })

  it('reduces the cost by the equipped creature power, exiles the Bracelet, and controls the opponent next turn', () => {
    const controller = createSeat(1)
    const opponent = createSeat(2)
    const creature = {
      id: 'bracelet-host',
      name: 'Bracelet Host',
      type_line: 'Creature — Human',
      power: '2',
      toughness: '2',
      ownerSeatId: controller.id,
      rotation: 0,
    }
    const bracelet = {
      ...structuredClone(cards[0]),
      id: 'dominion-bracelet',
      ownerSeatId: controller.id,
      attachedToCardId: creature.id,
      attachedPowerBonus: 1,
      attachedToughnessBonus: 1,
      rotation: 0,
    }
    controller.battlefieldCards.push(creature, bracelet)
    controller.manaCounters.colorless = 12
    const seats = [controller, opponent]
    const state = createState()
    const abilityIndex = getCardActivatedAbilityDefinition(creature, seats)
      .activatedAbilities.findIndex((ability) =>
        ability.grantedByEquipmentCardId === bracelet.id)
    expect(abilityIndex).toBeGreaterThanOrEqual(0)

    const wrongTiming = activateLandAbility(
      seats,
      createState({ step: 'beginningOfCombat' }),
      controller.id,
      creature.id,
      abilityIndex,
      undefined,
      undefined,
      opponent.id,
    )
    expect(wrongTiming.ok).toBe(false)

    const cannotTargetSelf = activateLandAbility(
      seats,
      state,
      controller.id,
      creature.id,
      abilityIndex,
      undefined,
      undefined,
      controller.id,
    )
    expect(cannotTargetSelf.ok).toBe(false)

    const activation = activateLandAbility(
      seats,
      state,
      controller.id,
      creature.id,
      abilityIndex,
      undefined,
      undefined,
      opponent.id,
    )
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(controller.manaCounters.colorless).toBe(0)
    expect(controller.battlefieldCards).toContain(creature)
    expect(controller.battlefieldCards).not.toContain(bracelet)
    expect(controller.exileCards).toContain(bracelet)

    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingPlayerControlEffects).toEqual([{
      controllerSeatId: controller.id,
      targetSeatId: opponent.id,
      afterTurnNumber: 5,
    }])

    const nextTurn = advanceTurnWithCombat(seats, state)
    expect(nextTurn.activeSeatId).toBe(opponent.id)
    expect(nextTurn.controlledPlayerTurn).toEqual({
      controllerSeatId: controller.id,
      targetSeatId: opponent.id,
    })
  })

  it('uses the equipped creature power after its bonus and requires the full generic cost if power is zero', () => {
    const controller = createSeat(1)
    const opponent = createSeat(2)
    const creature = {
      id: 'zero-power-host',
      name: 'Zero Power Host',
      type_line: 'Creature — Human',
      power: '-1',
      toughness: '2',
      ownerSeatId: controller.id,
      rotation: 0,
    }
    const bracelet = {
      ...structuredClone(cards[0]),
      id: 'zero-power-bracelet',
      ownerSeatId: controller.id,
      attachedToCardId: creature.id,
      attachedPowerBonus: 1,
      attachedToughnessBonus: 1,
      rotation: 0,
    }
    controller.battlefieldCards.push(creature, bracelet)
    controller.manaCounters.colorless = 14
    const seats = [controller, opponent]
    const abilityIndex = getCardActivatedAbilityDefinition(creature, seats)
      .activatedAbilities.findIndex((ability) =>
        ability.grantedByEquipmentCardId === bracelet.id)

    const activation = activateLandAbility(
      seats,
      createState(),
      controller.id,
      creature.id,
      abilityIndex,
      undefined,
      undefined,
      opponent.id,
    )
    expect(activation.ok).toBe(false)
    expect(controller.battlefieldCards).toContain(bracelet)
    expect(controller.manaCounters.colorless).toBe(14)
  })
})
