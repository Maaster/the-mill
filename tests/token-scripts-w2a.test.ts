import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { activateLandAbility, createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// W2A: imported effects creating vanilla and keyword-only tokens: the changeling
// Shapeshifter, the banding Knight, the named Minor Demon, and the three-color
// Beast.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Errand of Duty', 'Boris Devilboon', 'Irregular Cohort', 'Godsire'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (name: string, targets: Record<string, unknown> = {}) => {
    const card = copy(name, `spell-${name}`)
    seats[0].handCards.push(card)
    const response: any = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    resolve()
  }
  const enter = (name: string, id: string) => {
    seats[0].battlefieldCards.push(copy(name, id))
    trigger([{ type: 'permanent-entered', cardId: id, seatId: 1 }])
  }
  const trigger = (events: any[]) => {
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    resolve()
  }
  const tokens = (tokenName: string) => seats[0].battlefieldCards.filter((card: any) => card.isToken && card.name === tokenName)
  const characteristics = (card: any) => deriveCardCharacteristics(card, state.continuousEffects ?? [], seats, state)
  return { seats, state, copy, cast, enter, trigger, tokens, characteristics, resolve }
}

describe('token scripts (W2A)', () => {
  it('creates a 1/1 white Knight with banding (Errand of Duty)', () => {
    const game = table()
    game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 1 }
    game.cast('Errand of Duty')
    const [knight] = game.tokens('Knight')
    expect(knight).toMatchObject({ power: 1, toughness: 1, colors: ['W'] })
    expect(game.characteristics(knight).keywords).toContain('Banding')
  })

  it('creates a 1/1 black and red Demon named Minor Demon (Boris Devilboon)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Boris Devilboon', 'boris'))
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 1, red: 1, green: 0, colorless: 2 }
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'boris', 0)
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    const [demon] = game.tokens('Minor Demon')
    expect(demon).toMatchObject({ name: 'Minor Demon', power: 1, toughness: 1, colors: ['B', 'R'] })
  })

  it('creates a Shapeshifter with changeling that is every creature type (Irregular Cohort)', () => {
    const game = table()
    game.enter('Irregular Cohort', 'cohort')
    const [shifter] = game.tokens('Shapeshifter')
    expect(shifter).toMatchObject({ power: 2, toughness: 2, colors: [] })
    expect(game.characteristics(shifter).keywords).toContain('Changeling')
  })

  it("creates an 8/8 Beast that's red, green, and white (Godsire)", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Godsire', 'godsire'))
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'godsire', 0)
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    const [beast] = game.tokens('Beast')
    expect(beast).toMatchObject({ power: 8, toughness: 8, colors: ['R', 'G', 'W'] })
  })
})
