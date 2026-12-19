import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceCombatStep, declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CB2: "can block an additional creature each combat" (a static) and "...
// this turn" (an activated ability or a spell): each such effect lets the
// creature block one more attacker (509.1a), and they add up.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Foriysian Brigade', 'High Ground', 'Mounted Archers', 'Act of Heroism',
    'Grizzly Bears', 'Hill Giant'])
})

// Seat 1 attacks with three creatures; seat 2 blocks.
function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  seats[0].battlefieldCards.push(copy('Grizzly Bears', 'bears-1', 1), copy('Grizzly Bears', 'bears-2', 1),
    copy('Hill Giant', 'giant', 1))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'declareAttackers',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], attackers: [], blockers: [] }
  const put = (name: string, id: string) => {
    const permanent = copy(name, id, 2)
    seats[1].battlefieldCards.push(permanent)
    return permanent
  }
  const resolveAll = () => {
    for (let guard = 0; state.stack.length > 0; guard += 1) {
      expect(guard).toBeLessThan(10)
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  // Seat 2 acts on its own creatures during seat 1's declare attackers step.
  const activate = (cardId: string, abilityIndex: number) => {
    state.prioritySeatId = 2
    const activated: any = activateLandAbility(seats, state, 2, cardId, abilityIndex)
    expect(activated.ok, activated.error).toBe(true)
    resolveAll()
  }
  const attackWithAll = () => {
    for (const id of ['bears-1', 'bears-2', 'giant']) {
      const declared: any = declareAttacker(seats, state, 1, id, 2)
      expect(declared.ok, declared.error).toBe(true)
    }
    // The declare blockers step's state replaces this one in place.
    const advanced: any = advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities)
    expect(advanced.ok, advanced.error).toBe(true)
    for (const key of Object.keys(state)) delete state[key]
    Object.assign(state, advanced.turnState)
    expect(state.step).toBe('declareBlockers')
    refreshBattlefieldRuleEffects(seats, state)
  }
  // How many of the three attackers the blocker is allowed to block.
  const blocks = (blockerId: string) => ['bears-1', 'bears-2', 'giant']
    .filter((attackerId) => (declareBlocker(seats, state, 2, blockerId, attackerId) as any).ok).length
  return { seats, state, put, activate, attackWithAll, blocks, resolveAll }
}

describe('a creature that can block additional creatures', () => {
  it('blocks two attackers each combat (Foriysian Brigade)', () => {
    const game = table()
    game.put('Foriysian Brigade', 'brigade')
    game.attackWithAll()
    expect(game.blocks('brigade')).toBe(2)
  })

  it('gives each creature you control one more block, adding up with its own (High Ground)', () => {
    const game = table()
    game.put('High Ground', 'high-ground')
    game.put('Grizzly Bears', 'defender')
    game.put('Foriysian Brigade', 'brigade')
    game.attackWithAll()
    expect(game.blocks('defender')).toBe(2)
    expect(game.blocks('brigade')).toBe(3)
  })

  it('blocks one more attacker for each activation this turn (Mounted Archers)', () => {
    const game = table()
    game.put('Mounted Archers', 'archers')
    game.activate('archers', 0)
    game.activate('archers', 0)
    game.attackWithAll()
    expect(game.blocks('archers')).toBe(3)
  })

  it('blocks only one attacker without it (Mounted Archers)', () => {
    const game = table()
    game.put('Mounted Archers', 'archers')
    game.attackWithAll()
    expect(game.blocks('archers')).toBe(1)
  })

  it('untaps the target, which gets +2/+2 and can block an additional creature (Act of Heroism)', () => {
    const game = table()
    const bears = game.put('Grizzly Bears', 'defender')
    bears.rotation = 90
    const spell = { ...structuredClone(cards.get('Act of Heroism')), id: 'act', ownerSeatId: 2, rotation: 0 }
    game.seats[1].handCards.push(spell)
    game.state.prioritySeatId = 2
    const cast: any = castSpell(game.seats, game.state, 2, spell.id, getCardSpellDefinition(spell), { targetCardId: 'defender' },
      getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
    game.resolveAll()
    expect(bears.rotation).toBe(0)
    const derived: any = deriveCardCharacteristics(bears, game.state.continuousEffects, game.seats, game.state)
    expect([derived.power, derived.toughness]).toEqual([4, 4])
    game.attackWithAll()
    expect(game.blocks('defender')).toBe(2)
  })
})
