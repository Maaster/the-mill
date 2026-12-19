import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { advanceTurnWithCombat, resolveCombatDamage } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Putting stun, charge, spore and other named counters (CK1).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Tranquilize', 'Culling Dais','Thallid Shell-Dweller', 'Grizzly Bears', 'Forest', 'Shock', 'Vampire Nighthawk', 'Protection Magic'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  for (const seat of seats) {
    for (let index = 0; index < 6; index += 1) seat.mainDeck.push(copy('Forest', `deck-${seat.id}-${index}`, seat.id))
  }
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const resolve = () => {
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  return { seats, state, copy, resolve }
}

describe('named counters', () => {
  it('taps the creature with three stun counters; each untap step removes one instead (Tranquilize)', () => {
    const game = table()
    const bear = game.copy('Grizzly Bears', 'bear', 2)
    game.seats[1].battlefieldCards.push(bear)
    const spell = game.copy('Tranquilize', 'tranquilize', 1)
    game.seats[0].handCards.push(spell)
    expect(castSpell(game.seats, game.state, 1, 'tranquilize', getCardSpellDefinition(spell), { targetCardId: 'bear' },
      getBattlefieldTriggeredAbilities, {}).ok).toBe(true)
    game.resolve()
    expect(bear.rotation).toBe(90)
    expect(getCounterAmount(bear, 'stun')).toBe(3)
    advanceTurnWithCombat(game.seats, game.state)
    expect(bear.rotation).toBe(90)
    expect(getCounterAmount(bear, 'stun')).toBe(2)
  })

  it('sacrifices creatures for charge counters, then itself to draw that many (Culling Dais)', () => {
    const game = table()
    const dais = game.copy('Culling Dais', 'dais', 1)
    game.seats[0].battlefieldCards.push(dais, game.copy('Grizzly Bears', 'bear-1', 1), game.copy('Grizzly Bears', 'bear-2', 1))
    for (const bear of ['bear-1', 'bear-2']) {
      dais.rotation = 0
      const activated: any = activateLandAbility(game.seats, game.state, 1, 'dais', 0, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, [bear])
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
    }
    expect(getCounterAmount(dais, 'charge')).toBe(2)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toEqual(['dais'])
    const drawn: any = activateLandAbility(game.seats, game.state, 1, 'dais', 1)
    expect(drawn.ok, drawn.error).toBe(true)
    game.resolve()
    expect(game.seats[0].battlefieldCards).toHaveLength(0)
    expect(game.seats[0].handCards).toHaveLength(2)
  })

  it('removes a shield counter instead of noncombat damage, then takes the next (Protection Magic)', () => {
    const game = table()
    const bear = game.copy('Grizzly Bears', 'bear', 1)
    game.seats[0].battlefieldCards.push(bear)
    const shield = game.copy('Protection Magic', 'protection', 1)
    game.seats[0].handCards.push(shield)
    expect(castSpell(game.seats, game.state, 1, 'protection', getCardSpellDefinition(shield), { targetCardIds: ['bear'] },
      getBattlefieldTriggeredAbilities, {}).ok).toBe(true)
    game.resolve()
    expect(getCounterAmount(bear, 'shield')).toBe(1)
    for (const id of ['shock-1', 'shock-2']) {
      const shock = game.copy('Shock', id, 2)
      game.seats[1].handCards.push(shock)
      game.state.prioritySeatId = 2
      expect(castSpell(game.seats, game.state, 2, id, getCardSpellDefinition(shock), { targetCardId: 'bear' },
        getBattlefieldTriggeredAbilities, {}).ok).toBe(true)
      game.resolve()
      if (id === 'shock-1') {
        expect(getCounterAmount(bear, 'shield')).toBe(0)
        expect(bear.damageMarked ?? 0).toBe(0)
        expect(game.seats[0].battlefieldCards).toContain(bear)
      }
    }
    expect(game.seats[0].battlefieldCards).not.toContain(bear)
  })

  it('removes one shield counter for all the combat damage dealt to it at once', () => {
    const game = table()
    const attacker = game.copy('Grizzly Bears', 'attacker', 1)
    attacker.shieldCounters = 2
    const lifelinker = game.copy('Vampire Nighthawk', 'nighthawk', 2)
    game.seats[0].battlefieldCards.push(attacker)
    game.seats[1].battlefieldCards.push(lifelinker, game.copy('Grizzly Bears', 'blocker', 2))
    game.state.step = 'combatDamage'
    Object.assign(game.state, { attackers: [{ cardId: 'attacker', defenderSeatId: 2 }],
      blockers: [{ cardId: 'nighthawk', attackerId: 'attacker' }, { cardId: 'blocker', attackerId: 'attacker' }] })
    const dealt: any = resolveCombatDamage(game.seats, game.state)
    expect(dealt.ok, dealt.error).toBe(true)
    expect(getCounterAmount(attacker, 'shield')).toBe(1)
    expect(attacker.damageMarked ?? 0).toBe(0)
    expect(game.seats[0].battlefieldCards).toContain(attacker)
    // The prevented damage was not dealt, so lifelink gains nothing.
    expect(game.seats[1].lifeTotal).toBe(20)
  })

  it('removes three spore counters to make a Saproling (Thallid Shell-Dweller)', () => {
    const game = table()
    const thallid = game.copy('Thallid Shell-Dweller', 'thallid', 1)
    thallid.sporeCounters = 3
    game.seats[0].battlefieldCards.push(thallid)
    expect(activateLandAbility(game.seats, game.state, 1, 'thallid', 0).ok).toBe(true)
    game.resolve()
    expect(getCounterAmount(thallid, 'spore')).toBe(0)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.name)).toContain('Saproling')
  })
})
