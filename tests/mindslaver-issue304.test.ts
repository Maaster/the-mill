import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { legacy } from './support/compiled'
import {
  getCardActivatedAbilityDefinition,
  getCardRuleDefinition,
} from '../server/card-rules.mjs'
import { advanceTurnWithCombat } from '../server/combat-rules.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import {
  getActingSeatForSocket,
  isSeatControlledBySocket,
} from '../server/table/seat-session.mjs'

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
      WHERE name = 'Mindslaver'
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

function createSeat(id: number, socketId: string): TestSeat {
  return {
    id,
    ownerSocketId: socketId,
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
    activeSeatId: 2,
    step: 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    rulesEnabled: true,
    stack: [],
    continuousEffects: [],
    replacementEffects: [],
    pendingPlayerControlEffects: [],
    extraTurnSeatIds: [],
    skippedTurnSeatIds: [],
    ...overrides,
  }
}

describe('Mindslaver (issue #304)', () => {
  it('audits Commander-legal printings and defines its sacrifice activation', () => {
    expect(cards.length).toBeGreaterThan(0)
    for (const card of cards) {
      const ability = getCardActivatedAbilityDefinition(card)?.activatedAbilities?.[0]
      expect(getCardRuleDefinition(card)?.activatedAbilities).toHaveLength(1)
      expect(ability).toMatchObject({
        kind: 'ruleSequence',
        manaCost: { generic: 4 },
        tapCost: true,
        sacrificeSource: true,
        targetKind: 'player',
        targetController: 'any',
        instructions: [{
          type: 'effectProgram',
          targetSeatId: 'targetSeat',
          program: [{ op: 'controlPlayerNextTurn', player: { seat: { slot: 'targetSeatId' } } }],
        }],
      })
    }
  })

  it('pays the activation costs and controls the target on their next turn only', () => {
    const controller = createSeat(1, 'socket-1')
    const target = createSeat(2, 'socket-2')
    const interveningPlayer = createSeat(3, 'socket-3')
    controller.manaCounters.colorless = 4
    const profile = cards[0]
    const mindslaver = {
      ...structuredClone(profile),
      id: 'mindslaver',
      ownerSeatId: controller.id,
      rotation: 0,
    }
    controller.battlefieldCards.push(mindslaver)
    const seats = [controller, target, interveningPlayer]
    let turnState = createState()

    const activation = activateLandAbility(
      seats, turnState, controller.id, mindslaver.id, 0,
      undefined, undefined, target.id,
    )
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(controller.manaCounters.colorless).toBe(0)
    expect(controller.battlefieldCards).toHaveLength(0)
    expect(controller.graveyardCards[0]?.id).toBe(mindslaver.id)

    expect(resolveTopOfStack(seats, turnState).ok).toBe(true)
    expect(turnState.pendingPlayerControlEffects).toEqual([{
      controllerSeatId: controller.id,
      targetSeatId: target.id,
      afterTurnNumber: 5,
    }])

    turnState = advanceTurnWithCombat(seats, turnState)
    expect(turnState.activeSeatId).toBe(interveningPlayer.id)
    expect(turnState.controlledPlayerTurn).toBeNull()
    turnState = advanceTurnWithCombat(seats, turnState)
    expect(turnState.activeSeatId).toBe(controller.id)
    expect(turnState.controlledPlayerTurn).toBeNull()
    turnState = advanceTurnWithCombat(seats, turnState)
    expect(turnState.activeSeatId).toBe(target.id)
    expect(turnState.controlledPlayerTurn).toEqual({
      controllerSeatId: controller.id,
      targetSeatId: target.id,
    })
    expect(isSeatControlledBySocket(seats, turnState, 'socket-1', target.id)).toBe(true)
    expect(getActingSeatForSocket(seats, turnState, 'socket-1')?.id).toBe(target.id)
    expect(getActingSeatForSocket(seats, turnState, 'socket-2')).toBeUndefined()
    expect(getActingSeatForSocket(seats, turnState, 'socket-3')?.id).toBe(interveningPlayer.id)

    turnState = advanceTurnWithCombat(seats, turnState)
    expect(turnState.controlledPlayerTurn).toBeNull()
  })
})
