import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { resolveCombatDamage } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// DR1: "<damage> that would be dealt this turn ... is dealt to <recipient>
// instead" on real catalog cards: the next 1 damage (the rest stays), all
// damage, and the next time damage would be dealt; noncombat and combat damage.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Lancers en-Kor', 'Zhalfirin Crusader', 'Mirrorwood Treefolk', "Sivvi's Valor",
    'Turn the Tables', 'Saving Grace', 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], attackers: [], blockers: [],
    continuousEffects: [], replacementEffects: [] }
  const resolve = () => {
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
      const events = resolved.events ?? []
      if (events.length) queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
      if (state.pendingKeywordChoice?.decision?.type === 'orderObjects') {
        const decision = state.pendingKeywordChoice.decision
        const answered: any = resolvePendingKeywordChoice(
          seats,
          state,
          decision.chooserSeatId,
          { values: decision.options.map((option: any) => option.id) },
          getBattlefieldTriggeredAbilities,
        )
        expect(answered.ok, answered.error).toBe(true)
      }
    }
  }
  const put = (name: string, id: string, seatId = 1) => {
    const card = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(card)
    return card
  }
  const cast = (name: string, id: string, target: Record<string, unknown>, seatId = 1) => {
    const card = copy(name, id, seatId)
    seats[seatId - 1].handCards.push(card)
    state.prioritySeatId = seatId
    const result: any = castSpell(seats, state, seatId, id, getCardSpellDefinition(card), target, getBattlefieldTriggeredAbilities, {})
    expect(result.ok, result.error).toBe(true)
    resolve()
  }
  // Activate the source's first activated ability, at a card or a player.
  const activate = (cardId: string, target: { card?: string, seat?: number }, seatId = 1) => {
    state.prioritySeatId = seatId
    const result: any = activateLandAbility(seats, state, seatId, cardId, 0, target.card, undefined, target.seat)
    expect(result.ok, result.error).toBe(true)
    resolve()
  }
  const bolt = (target: Record<string, unknown>, id = `bolt-${Math.random()}`) => cast('Lightning Bolt', id, target, 2)
  return { seats, state, put, cast, activate, bolt, resolve }
}

describe('damage redirection (DR1)', () => {
  it('Lancers en-Kor: the next 1 damage goes to the target creature, the rest stays', () => {
    const game = table()
    const lancers = game.put('Lancers en-Kor', 'lancers')
    const bears = game.put('Grizzly Bears', 'bears')
    game.activate('lancers', { card: 'bears' })
    game.bolt({ targetCardId: 'lancers' })
    expect(lancers.damageMarked).toBe(2)
    expect(bears.damageMarked).toBe(1)
  })

  it('Lancers en-Kor: activated twice, the next 2 damage is redirected; used up, nothing more is', () => {
    const game = table()
    const lancers = game.put('Lancers en-Kor', 'lancers')
    const bears = game.put('Grizzly Bears', 'bears')
    const giant = game.put('Hill Giant', 'giant')
    game.activate('lancers', { card: 'bears' })
    game.activate('lancers', { card: 'giant' })
    game.bolt({ targetCardId: 'lancers' })
    expect([lancers.damageMarked, bears.damageMarked, giant.damageMarked]).toEqual([1, 1, 1])
  })

  it('Lancers en-Kor: combat damage is split the same way', () => {
    const game = table()
    const lancers = game.put('Lancers en-Kor', 'lancers')
    const bears = game.put('Grizzly Bears', 'bears')
    const giant = game.put('Hill Giant', 'giant', 2)
    game.activate('lancers', { card: 'bears' })
    game.state.activeSeatId = 2
    game.state.attackers = [{ cardId: 'giant', defenderSeatId: 1 }]
    game.state.blockers = [{ cardId: 'lancers', attackerId: 'giant' }]
    game.state.step = 'combatDamage'
    const result: any = resolveCombatDamage(game.seats, game.state)
    expect(result.ok, result.error).toBe(true)
    expect(bears.damageMarked).toBe(1)
    expect(lancers.damageMarked).toBe(2)
    // Lancers' 3 damage destroyed the Giant.
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['giant'])
  })

  it('Zhalfirin Crusader: the next 1 damage can go to a player (any target)', () => {
    const game = table()
    const crusader = game.put('Zhalfirin Crusader', 'crusader')
    game.activate('crusader', { seat: 2 })
    game.bolt({ targetCardId: 'crusader' })
    expect(game.seats[1].lifeTotal).toBe(19)
    // 2 damage stays with the 2/2 Crusader, which dies.
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['crusader'])
    expect(crusader.id).toBe('crusader')
  })

  it("Sivvi's Valor: all damage to the target creature this turn is dealt to you", () => {
    const game = table()
    const bears = game.put('Grizzly Bears', 'bears')
    game.cast("Sivvi's Valor", 'valor', { targetCardId: 'bears' })
    game.bolt({ targetCardId: 'bears' })
    game.bolt({ targetCardId: 'bears' })
    expect(bears.damageMarked).toBe(0)
    expect(game.seats[0].lifeTotal).toBe(14)
  })

  it('Mirrorwood Treefolk: only the next time damage would be dealt to it', () => {
    const game = table()
    const treefolk = game.put('Mirrorwood Treefolk', 'treefolk')
    game.activate('treefolk', { seat: 2 })
    game.bolt({ targetCardId: 'treefolk' })
    expect(game.seats[1].lifeTotal).toBe(17)
    expect(treefolk.damageMarked).toBe(0)
    game.bolt({ targetCardId: 'treefolk' })
    expect(treefolk.damageMarked).toBe(3)
    expect(game.seats[1].lifeTotal).toBe(17)
  })

  it('Turn the Tables: combat damage to you is dealt to the target attacking creature', () => {
    const game = table()
    const giant = game.put('Hill Giant', 'giant', 2)
    game.state.activeSeatId = 2
    game.state.step = 'declareBlockers'
    game.state.attackers = [{ cardId: 'giant', defenderSeatId: 1 }]
    game.cast('Turn the Tables', 'tables', { targetCardId: 'giant' })
    game.state.step = 'combatDamage'
    const result: any = resolveCombatDamage(game.seats, game.state)
    expect(result.ok, result.error).toBe(true)
    expect(game.seats[0].lifeTotal).toBe(20)
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['giant'])
    expect(giant.id).toBe('giant')
    // Noncombat damage to you isn't redirected.
    game.bolt({ targetSeatId: 1 })
    expect(game.seats[0].lifeTotal).toBe(17)
  })

  it('Saving Grace: damage to you and your permanents is dealt to the enchanted creature', () => {
    const game = table()
    const giant = game.put('Hill Giant', 'giant')
    const bears = game.put('Grizzly Bears', 'bears')
    game.cast('Saving Grace', 'grace', { targetCardId: 'giant' })
    game.bolt({ targetSeatId: 1 })
    expect(game.seats[0].lifeTotal).toBe(20)
    expect(giant.damageMarked).toBe(3)
    // The Giant (3/6 with Saving Grace) takes the Bears' 3 damage too and dies.
    game.bolt({ targetCardId: 'bears' })
    expect(bears.damageMarked).toBe(0)
    expect(game.seats[0].graveyardCards.map((card: any) => card.id).sort()).toEqual(['giant', 'grace'])
  })
})
