import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { passPriority } from '../server/combat-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// AD1: "Whenever you (a player) attack with one or more (N or more) <creatures>":
// counted among the declared attackers as attackers are declared.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Chivalric Alliance', 'Tide Skimmer', 'Grizzly Bears', 'Wind Drake', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 5 }, (_, index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'declareAttackers',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  // Declare these attackers and pass priority: the attack triggers go on the stack.
  const attackWith = (cardIds: string[]) => {
    const declared = structuredClone(state)
    declared.attackers = cardIds.map((cardId) => ({ cardId, defenderSeatId: 2 }))
    // The other player has passed: the active player's pass ends attack declarations.
    declared.passedPrioritySeatIds = [2]
    const result: any = passPriority(seats, declared, 1, getBattlefieldTriggeredAbilities as any)
    expect(result.ok, result.error).toBe(true)
    return result.turnState.stack.map((item: any) => item.sourceCardId)
  }
  return { seats, state, copy, attackWith }
}

describe('attackers-declared triggers', () => {
  it('triggers when you attack with two or more creatures (Chivalric Alliance)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Chivalric Alliance', 'alliance'),
      game.copy('Grizzly Bears', 'bears-1'), game.copy('Grizzly Bears', 'bears-2'))
    expect(game.attackWith(['bears-1'])).not.toContain('alliance')
    expect(game.attackWith(['bears-1', 'bears-2'])).toContain('alliance')
  })

  it('counts only attackers with flying (Tide Skimmer)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Tide Skimmer', 'skimmer'), game.copy('Wind Drake', 'drake'),
      game.copy('Grizzly Bears', 'bears'))
    expect(game.attackWith(['drake', 'bears'])).not.toContain('skimmer')
    expect(game.attackWith(['drake', 'skimmer'])).toContain('skimmer')
  })
})
