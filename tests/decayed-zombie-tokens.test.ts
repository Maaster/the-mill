import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { canBlockAttacker } from '../server/combat-rules/legality.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TC11: "a 2/2 black Zombie creature token with decayed" (b_2_2_zombie_decayed;
// decayed, 702.147: it can't block, and when it attacks it's sacrificed at end
// of combat).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Falcon Abomination', 'Startle', 'Grizzly Bears', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [1, 2].map((index) => copy('Island', `hand-${id}-${index}`, id)), battlefieldCards: [], graveyardCards: [],
    exileCards: [], mainDeck: [1, 2, 3].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 9, red: 0, green: 0, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolveAll = () => {
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  return { seats, state, copy, resolveAll }
}

const zombies = (seat: any) => seat.battlefieldCards.filter((card: any) => card.name === 'Zombie' && card.isToken)

describe('decayed Zombie tokens', () => {
  it("creates a 2/2 black Zombie with decayed that can't block (Falcon Abomination)", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Falcon Abomination', 'falcon'))
    const events = [{ type: 'permanent-entered', cardId: 'falcon', seatId: 1 }]
    queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
    game.resolveAll()
    const [zombie] = zombies(game.seats[0])
    expect([Number(zombie.power), Number(zombie.toughness)]).toEqual([2, 2])
    expect(zombie.keywords).toContain('Decayed')
    const attacker = game.copy('Grizzly Bears', 'bears', 2)
    game.seats[1].battlefieldCards.push(attacker)
    expect(canBlockAttacker(game.seats, game.state, zombie, attacker, game.seats[0])).toBe(false)
  })

  it('shrinks the target, creates the Zombie and draws (Startle)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2))
    game.seats[0].manaCounters.blue = 1
    const spell = game.copy('Startle', 'spell')
    game.seats[0].handCards.push(spell)
    const cast: any = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId: 'bears' },
      getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
    game.resolveAll()
    expect(zombies(game.seats[0])).toHaveLength(1)
    expect(game.seats[0].handCards).toHaveLength(3)
  })
})
