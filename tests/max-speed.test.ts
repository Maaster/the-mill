import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { castSpell } from '../server/rules-engine.mjs'
import { MAX_SPEED } from '../server/card-rules.mjs'
import { executeRuleInstruction, isValidRuleInstruction } from '../server/rules-instructions.mjs'
import {
  advanceSeatSpeedOnOpponentLifeLoss,
  markSeatLostLifeThisTurn,
  startSeatEngines,
} from '../server/rules-state.mjs'
import { loadTableState, loadTurnState, saveTableState } from '../server/table/table-store.mjs'

const stateFilePath = join(process.cwd(), 'tests', '.max-speed-test-table-state.json')

afterEach(() => {
  if (existsSync(stateFilePath)) rmSync(stateFilePath)
})

function createSeats(): any {
  return [1, 2].map((id) => ({
    id,
    resumeToken: `player-${id}`,
    lifeTotal: 20,
    speed: 0,
    mainDeck: [],
    handCards: [],
    handCount: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    battlefieldCards: [],
    graveyardCards: [],
    graveyardCount: 0,
    exileCards: [],
    exileCount: 0,
  }))
}

function createTurnState(): any {
  return {
    turnNumber: 1,
    activeSeatId: 1,
    rulesEnabled: true,
    step: 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    stack: [],
  }
}

describe('Max speed', () => {
  it('does not advance speed for spell casts', () => {
    const seats = createSeats()
    const state = createTurnState()
    seats[0].manaCounters.green = 2
    const firstSpell = { id: 'speed-first', name: 'First spell', type_line: 'Instant' }
    const secondSpell = { id: 'speed-second', name: 'Second spell', type_line: 'Instant' }
    seats[0].handCards.push(firstSpell, secondSpell)
    seats[0].handCount = 2

    expect(castSpell(seats, state, 1, firstSpell.id, {
      speed: 'instant',
      manaCost: { generic: 1 },
      instructions: [],
    }).ok).toBe(true)
    expect(seats[0].speed).toBe(0)

    expect(castSpell(seats, state, 1, secondSpell.id, {
      speed: 'instant',
      manaCost: { generic: 1 },
      instructions: [],
    }).ok).toBe(true)
    expect(seats[0].speed).toBe(0)

    state.activeSeatId = 2
    state.prioritySeatId = 1
    seats[0].handCards.push({ id: 'off-turn-spell', name: 'Off-turn spell', type_line: 'Instant' })
    seats[0].handCount = 1
    expect(castSpell(seats, state, 1, 'off-turn-spell', {
      speed: 'instant',
      manaCost: {},
      instructions: [],
    }).ok).toBe(true)
    expect(seats[0].speed).toBe(0)

    state.prioritySeatId = 2
    seats[1].handCards.push({ id: 'opponent-spell', name: 'Opponent spell', type_line: 'Instant' })
    seats[1].handCount = 1
    expect(castSpell(seats, state, 2, 'opponent-spell', {
      speed: 'instant',
      manaCost: {},
      instructions: [],
    }).ok).toBe(true)
    expect(seats[1].speed).toBe(0)
  })

  it('starts engines and advances speed once when an opponent loses life on your turn', () => {
    const seats = createSeats()
    const turnState = createTurnState()
    startSeatEngines(seats[0])
    expect(seats[0].speed).toBe(1)
    markSeatLostLifeThisTurn(turnState, 2, seats)
    expect(seats[0].speed).toBe(2)
    markSeatLostLifeThisTurn(turnState, 2, seats)
    expect(seats[0].speed).toBe(2)
    turnState.speedAdvancedSeatIdsThisTurn = []
    markSeatLostLifeThisTurn(turnState, 1, seats)
    expect(seats[0].speed).toBe(2)
    turnState.speedAdvancedSeatIdsThisTurn = []
    seats[0].speed = MAX_SPEED - 1
    expect(advanceSeatSpeedOnOpponentLifeLoss(seats, turnState, 2)).toBe(true)
    expect(seats[0].speed).toBe(MAX_SPEED)
    expect(advanceSeatSpeedOnOpponentLifeLoss(seats, turnState, 2)).toBe(false)
    expect(seats[0].speed).toBe(MAX_SPEED)

    // "As long as your speed is 4" through the engine's speed quantity.
    const instruction = {
      type: 'effectProgram',
      program: [{ do: 'if', condition: { compare: { speed: 'you' }, is: 'gte', to: MAX_SPEED },
        then: [{ op: 'gainLife', players: 'you', amount: 3 }] }],
    }
    expect(isValidRuleInstruction(instruction)).toBe(true)
    expect(isValidRuleInstruction({ type: 'ifSpeedAtLeast', threshold: MAX_SPEED,
      instructions: [{ type: 'gainLife', seatId: 1, amount: 3 }] })).toBe(false)
    const stackObject = { controllerSeatId: 1 }
    seats[0].speed = MAX_SPEED - 1
    executeRuleInstruction(seats, turnState, stackObject, instruction, [])
    expect(seats[0].lifeTotal).toBe(20)
    seats[0].speed = MAX_SPEED
    executeRuleInstruction(seats, turnState, stackObject, instruction, [])
    expect(seats[0].lifeTotal).toBe(23)
  })

  it('persists player speed and sanitizes the per-turn advancement marker', () => {
    const seats = createSeats()
    seats[0].speed = 3
    const turnState = {
      ...createTurnState(),
      speedAdvancedSeatIdsThisTurn: [1, 999],
    }
    saveTableState(stateFilePath, seats, turnState)
    const saved = JSON.parse(readFileSync(stateFilePath, 'utf8'))
    expect(saved.seats[0].speed).toBe(3)
    saved.seats[0].speed = 999
    writeFileSync(stateFilePath, JSON.stringify(saved), 'utf8')
    const restoredSeats = loadTableState(stateFilePath, createSeats())
    const restoredTurnState = loadTurnState(stateFilePath, restoredSeats)

    expect(restoredSeats[0].speed).toBe(MAX_SPEED)
    expect(restoredSeats[1].speed).toBe(0)
    expect(restoredTurnState.speedAdvancedSeatIdsThisTurn).toEqual([1])
  })
})
