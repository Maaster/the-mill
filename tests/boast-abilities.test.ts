import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { activateKeywordAbility, createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// EB6: imported Boast abilities run as the engine's Boast keyword ability:
// only if the creature attacked this turn, and once each turn (702.142).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Battershield Warrior', 'Usher of the Fallen', 'Grizzly Bears'])
})

function table(name: string, attacked: boolean) {
  const copy = (cardName: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(cardName)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 0, black: 0, red: 0, green: 0, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'postcombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [],
    attackedCardIdsThisTurn: attacked ? ['source'] : [] }
  seats[0].battlefieldCards.push(copy(name, 'source'), copy('Grizzly Bears', 'bears'))
  const activate = () => activateKeywordAbility(seats, state, 1, 'source', 'boast') as any
  const resolve = () => {
    while (state.stack.length) {
      const result: any = resolveTopOfStack(seats, state)
      expect(result.ok, result.error).toBe(true)
    }
    state.prioritySeatId = 1
  }
  const power = (id: string) => {
    const card = seats[0].battlefieldCards.find((entry: any) => entry.id === id)
    return deriveCardCharacteristics(card, state.continuousEffects, seats, state).power
  }
  return { seats, state, activate, resolve, power }
}

describe('Boast abilities from the import', () => {
  it('gives creatures you control +1/+1 after the creature attacked, once each turn (Battershield Warrior)', () => {
    const game = table('Battershield Warrior', true)
    const activated = game.activate()
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.power('bears')).toBe(3)
    expect(game.power('source')).toBe(3)
    expect(game.activate()).toMatchObject({ ok: false, error: 'This creature has already boasted this turn.' })
  })

  it("can't be activated if the creature didn't attack this turn (Usher of the Fallen)", () => {
    const game = table('Usher of the Fallen', false)
    expect(game.activate()).toMatchObject({ ok: false, error: 'Boast can only be activated if this creature attacked this turn.' })
    expect(game.seats[0].battlefieldCards).toHaveLength(2)
  })

  it('creates the token (Usher of the Fallen)', () => {
    const game = table('Usher of the Fallen', true)
    expect(game.activate().ok).toBe(true)
    game.resolve()
    const token = game.seats[0].battlefieldCards.find((card: any) => card.isToken)
    expect(token).toMatchObject({ name: 'Human Warrior' })
    expect(game.seats[0].manaCounters.white + game.seats[0].manaCounters.colorless).toBe(16)
  })
})
