import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { activateLandAbility, createRulesRuntimeState, deriveCardCharacteristics } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// EO1: a rule over a group of creatures ("creatures your opponents control can't block / attack this turn if able",
// "creatures you control can't be blocked this turn") lasts the turn and also covers a creature that enters later (611.2c).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Hazardous Blast', 'Goblin Diplomats', 'Tezzeret\'s Gatebreaker',
    'Grizzly Bears', 'Hill Giant', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4, 5, 6, 7, 8].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const game: any = { seats, copy }
  game.state = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], attackers: [], blockers: [],
    continuousEffects: [] }
  game.resolveAll = () => {
    while (game.state.stack.length) {
      const result: any = resolveTopOfStack(seats, game.state)
      expect(result.ok, result.error).toBe(true)
    }
  }
  game.cast = (name: string, id: string) => {
    const spell = game.copy(name, id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, game.state, 1, spell.id, getCardSpellDefinition(spell), {},
      getBattlefieldTriggeredAbilities, {})
    expect(response.ok, response.error).toBe(true)
    game.resolveAll()
  }
  game.activate = (id: string) => {
    const response: any = activateLandAbility(seats, game.state, 1, id, 0)
    expect(response.ok, response.error).toBe(true)
    game.resolveAll()
  }
  game.derived = (card: any) => deriveCardCharacteristics(card, game.state.continuousEffects, seats, game.state)
  return game
}

describe('group combat rules this turn', () => {
  it("opponents' creatures can't block this turn, including one that enters later (Hazardous Blast)", () => {
    const game = table()
    const giant = game.copy('Hill Giant', 'giant', 2)
    game.seats[1].battlefieldCards.push(giant)
    const mine = game.copy('Grizzly Bears', 'mine')
    game.seats[0].battlefieldCards.push(mine)
    game.cast('Hazardous Blast', 'blast-1')
    expect(game.derived(giant).keywords).toContain("Can't block")
    expect(game.derived(mine).keywords).not.toContain("Can't block")
    const later = game.copy('Grizzly Bears', 'later', 2)
    game.seats[1].battlefieldCards.push(later)
    expect(game.derived(later).keywords).toContain("Can't block")
    // Hazardous Blast deals 1 damage to each creature an opponent controls.
    expect(giant.damageMarked).toBe(1)
  })

  it('every creature must attack this turn if able (Goblin Diplomats)', () => {
    const game = table()
    const diplomats = game.copy('Goblin Diplomats', 'diplomats')
    const bears = game.copy('Grizzly Bears', 'bears', 2)
    game.seats[0].battlefieldCards.push(diplomats)
    game.seats[1].battlefieldCards.push(bears)
    expect(game.derived(bears).mustAttack).not.toBe(true)
    game.activate('diplomats')
    expect(game.derived(bears).mustAttack).toBe(true)
    expect(game.derived(diplomats).mustAttack).toBe(true)
  })

  it('creatures you control can\'t be blocked this turn (Tezzeret\'s Gatebreaker)', () => {
    const game = table()
    const gatebreaker = game.copy('Tezzeret\'s Gatebreaker', 'gatebreaker')
    const mine = game.copy('Grizzly Bears', 'mine')
    const theirs = game.copy('Hill Giant', 'theirs', 2)
    game.seats[0].battlefieldCards.push(gatebreaker, mine)
    game.seats[1].battlefieldCards.push(theirs)
    // The ability is the second one (the first is the enters trigger's); find it by index 0 of the activated list.
    game.activate('gatebreaker')
    expect(game.derived(mine).keywords).toContain("Can't be blocked")
    expect(game.derived(theirs).keywords).not.toContain("Can't be blocked")
  })
})
