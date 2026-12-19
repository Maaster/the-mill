import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { expireEndOfTurnEffects, performStateBasedActions } from '../server/rules-state.mjs'
import { deriveCardCharacteristics, getKeywordValue } from '../server/rules-characteristics.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// LT2: the Devil token ('1/1 red Devil creature token with "When this token
// dies, it deals 1 damage to any target."') and the Phyrexian Mite token
// ('1/1 colorless Phyrexian Mite artifact creature token with toxic 1 and
// "This token can't block."'); and tokens that gain haste until end of turn
// ("Create two 1/1 red Warrior creature tokens. They gain haste until end of turn.").
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Dance with Devils', 'Basilica Shepherd', 'Salt Road Skirmish', 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const trigger = (events: any[]) => {
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
  }
  const cast = (name: string, id: string, targets: any = {}) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities, {})
    expect(response.ok, response.error).toBe(true)
    resolve()
  }
  const tokens = (name: string) => seats[0].battlefieldCards.filter((card: any) => card.name === name)
  const traits = (card: any) => deriveCardCharacteristics(card, state.continuousEffects ?? [], seats, state)
  return { seats, state, copy, resolve, trigger, cast, tokens, traits }
}

describe('Devil and Phyrexian Mite tokens', () => {
  it('creates red 1/1 Devils, and a Devil that dies deals 1 damage to the target chosen (Dance with Devils)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2))
    game.cast('Dance with Devils', 'dance')
    const devils = game.tokens('Devil')
    expect(devils).toHaveLength(2)
    expect(devils[0]).toMatchObject({ isToken: true })
    expect(game.traits(devils[0])).toMatchObject({ power: 1, toughness: 1 })
    expect(game.traits(devils[0]).colors).toEqual(['R'])
    devils[0].damageMarked = 1
    const { events } = performStateBasedActions(game.seats, game.state) as any
    expect(game.tokens('Devil')).toHaveLength(1)
    game.trigger(events)
    const options = game.state.pendingKeywordChoice?.decision?.options?.map((option: any) => option.value) ?? []
    expect(options).toEqual(expect.arrayContaining(['bears']))
    const opponent = options.find((value: string) => /2/.test(value) && value !== 'bears')
    expect(opponent).toBeDefined()
    const answered: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: opponent })
    expect(answered.ok, answered.error).toBe(true)
    game.resolve()
    expect(game.seats[1].lifeTotal).toBe(19)
    expect(game.seats[1].battlefieldCards.find((card: any) => card.id === 'bears').damageMarked ?? 0).toBe(0)
  })

  it('creates two Phyrexian Mites with toxic 1 that can\'t block (Basilica Shepherd)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Basilica Shepherd', 'shepherd'))
    game.trigger([{ type: 'permanent-entered', cardId: 'shepherd', seatId: 1 }])
    game.resolve()
    const mites = game.tokens('Phyrexian Mite')
    expect(mites).toHaveLength(2)
    const traits = game.traits(mites[0])
    expect(traits).toMatchObject({ power: 1, toughness: 1 })
    expect(traits.typeLine).toMatch(/\bArtifact Creature\b/)
    expect(traits.colors).toEqual([])
    expect(traits.keywords).toEqual(expect.arrayContaining(['Toxic', "Can't block"]))
    expect(getKeywordValue(mites[0], 'Toxic', game.seats, game.state)).toBe(1)
  })

  it('creates Warriors that have haste this turn only (Salt Road Skirmish)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2))
    game.cast('Salt Road Skirmish', 'skirmish', { targetCardId: 'bears' })
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['bears'])
    const warriors = game.tokens('Warrior')
    expect(warriors).toHaveLength(2)
    expect(game.traits(warriors[0]).keywords).toContain('Haste')
    expireEndOfTurnEffects(game.state, game.seats)
    expect(game.traits(warriors[0]).keywords ?? []).not.toContain('Haste')
  })
})
