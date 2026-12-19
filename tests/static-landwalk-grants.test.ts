import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { canBlockAttacker } from '../server/combat-rules/legality.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, deriveCardCharacteristics } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Statics that grant a landwalk keyword (KC2): an Aura's enchanted creature and
// a lord's creatures have forestwalk, mountainwalk, islandwalk and so on.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(["Dryad's Favor", 'Goblin King', 'Master of the Pearl Trident', 'Grizzly Bears',
    'Raging Goblin', 'Merfolk of the Pearl Trident', 'Forest', 'Mountain', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const cast = (name: string, targetCardId: string, seatId = 1) => {
    const id = `${name}-${targetCardId}`
    const card = copy(name, id, seatId)
    seats[seatId - 1].handCards.push(card)
    state.prioritySeatId = seatId
    const result: any = castSpell(seats, state, seatId, id, getCardSpellDefinition(card), { targetCardId },
      getBattlefieldTriggeredAbilities, {})
    if (result.ok) {
      while (state.stack.length) expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    }
    return result
  }
  const keywords = (card: any) => deriveCardCharacteristics(card, state.continuousEffects ?? [], seats, state).keywords
  return { seats, state, copy, cast, keywords }
}

describe('statics that grant landwalk', () => {
  it("the enchanted creature has forestwalk (Dryad's Favor)", () => {
    const game = table()
    const attacker = game.copy('Grizzly Bears', 'attacker', 1)
    game.seats[0].battlefieldCards.push(attacker)
    const blocker = game.copy('Grizzly Bears', 'blocker', 2)
    game.seats[1].battlefieldCards.push(blocker, game.copy('Forest', 'forest', 2))
    expect(canBlockAttacker(game.seats, game.state, blocker, attacker, game.seats[1])).toBe(true)
    expect(game.cast("Dryad's Favor", 'attacker').ok).toBe(true)
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(game.keywords(attacker)).toContain('Forestwalk')
    expect(canBlockAttacker(game.seats, game.state, blocker, attacker, game.seats[1])).toBe(false)
    // The blocker has no Aura: it can still be blocked.
    expect(canBlockAttacker(game.seats, game.state, attacker, blocker, game.seats[0])).toBe(true)
  })

  it('other Goblins get +1/+1 and have mountainwalk, the King itself does not (Goblin King)', () => {
    const game = table()
    const king = game.copy('Goblin King', 'king', 1)
    const goblin = game.copy('Raging Goblin', 'goblin', 1)
    const bear = game.copy('Grizzly Bears', 'bear', 1)
    game.seats[0].battlefieldCards.push(king, goblin, bear)
    const blocker = game.copy('Grizzly Bears', 'blocker', 2)
    game.seats[1].battlefieldCards.push(blocker)
    refreshBattlefieldRuleEffects(game.seats, game.state)
    // Without a Mountain the defender can block.
    expect(canBlockAttacker(game.seats, game.state, blocker, goblin, game.seats[1])).toBe(true)
    game.seats[1].battlefieldCards.push(game.copy('Mountain', 'mountain', 2))
    expect(canBlockAttacker(game.seats, game.state, blocker, goblin, game.seats[1])).toBe(false)
    expect(canBlockAttacker(game.seats, game.state, blocker, king, game.seats[1])).toBe(true)
    expect(canBlockAttacker(game.seats, game.state, blocker, bear, game.seats[1])).toBe(true)
    const derived = deriveCardCharacteristics(goblin, game.state.continuousEffects ?? [], game.seats, game.state)
    expect([derived.power, derived.toughness]).toEqual([2, 2])
  })

  it('only Merfolk you control have islandwalk (Master of the Pearl Trident)', () => {
    const game = table()
    const master = game.copy('Master of the Pearl Trident', 'master', 1)
    const merfolk = game.copy('Merfolk of the Pearl Trident', 'merfolk', 1)
    const theirMerfolk = game.copy('Merfolk of the Pearl Trident', 'theirs', 2)
    game.seats[0].battlefieldCards.push(master, merfolk, game.copy('Island', 'my-island', 1))
    game.seats[1].battlefieldCards.push(theirMerfolk, game.copy('Island', 'island', 2))
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(game.keywords(merfolk)).toContain('Islandwalk')
    expect(game.keywords(theirMerfolk)).not.toContain('Islandwalk')
    expect(canBlockAttacker(game.seats, game.state, theirMerfolk, merfolk, game.seats[1])).toBe(false)
    expect(canBlockAttacker(game.seats, game.state, merfolk, theirMerfolk, game.seats[0])).toBe(true)
  })
})
