import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { activateLandAbility, createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZC9: "Return this card from your graveyard to the battlefield tapped with
// two +1/+1 counters on it" (it enters with them), and "Exile all creatures.
// Incubate X, where X is the number of creatures exiled this way".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Retrofitted Transmogrant', 'Sunfall', 'Grizzly Bears', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [copy('Island', `deck-${id}`, id)],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  return { seats, state, copy }
}

describe('counted returns and exiles', () => {
  it('returns tapped with two +1/+1 counters on it (Retrofitted Transmogrant)', () => {
    const game = table()
    game.seats[0].graveyardCards.push(game.copy('Retrofitted Transmogrant', 'transmogrant'))
    const activation: any = activateLandAbility(game.seats, game.state, 1, 'transmogrant', 0)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    const returned = game.seats[0].battlefieldCards.find((card: any) => card.id === 'transmogrant')
    expect(returned?.rotation).toBe(90)
    expect(returned?.plusOneCounters).toBe(2)
  })

  it('incubates the number of creatures exiled (Sunfall)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'mine'))
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'theirs-1', 2), game.copy('Grizzly Bears', 'theirs-2', 2))
    const spell = game.copy('Sunfall', 'sunfall')
    game.seats[0].handCards.push(spell)
    const cast: any = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[1].exileCards).toHaveLength(2)
    const incubator = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Incubator')
    expect(incubator?.plusOneCounters).toBe(3)
  })
})
