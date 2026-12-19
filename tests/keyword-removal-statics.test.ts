import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceCombatStep, declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// MZ4: "all creatures lose flying", "enchanted creature loses flying",
// "creatures your opponents control lose flying and can't have or gain
// flying", and "can block any number of creatures".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Gravity Sphere', 'Grounded', 'Archetype of Imagination', 'Palace Guard',
    'Wind Drake', 'Grizzly Bears', 'Hill Giant'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], attackers: [], blockers: [] }
  const put = (seatId: number, name: string, id: string) => {
    const permanent = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const keywords = (card: any) => {
    refreshBattlefieldRuleEffects(seats, state)
    return deriveCardCharacteristics(card, state.continuousEffects, seats, state).keywords
      .map((keyword: string) => keyword.toLowerCase())
  }
  return { seats, state, put, keywords }
}

describe('statics that remove keywords', () => {
  it('takes flying from every creature (Gravity Sphere)', () => {
    const game = table()
    const drake = game.put(2, 'Wind Drake', 'drake')
    expect(game.keywords(drake)).toContain('flying')
    game.put(1, 'Gravity Sphere', 'sphere')
    expect(game.keywords(drake)).not.toContain('flying')
  })

  it('takes flying from the enchanted creature only (Grounded)', () => {
    const game = table()
    const drake = game.put(2, 'Wind Drake', 'drake')
    const other = game.put(2, 'Wind Drake', 'other')
    const aura = game.put(1, 'Grounded', 'grounded')
    aura.attachedToCardId = 'drake'
    expect(game.keywords(drake)).not.toContain('flying')
    expect(game.keywords(other)).toContain('flying')
  })

  it('keeps opponents\' creatures from having or gaining flying (Archetype of Imagination)', () => {
    const game = table()
    const drake = game.put(2, 'Wind Drake', 'drake')
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    game.put(1, 'Archetype of Imagination', 'archetype')
    expect(game.keywords(bears)).toContain('flying')
    // A later "gains flying until end of turn" doesn't give it back.
    game.state.continuousEffects.push({ id: 'pump', sourceCardId: 'elsewhere', controllerSeatId: 2, layer: 'ability',
      targetCardId: 'drake', duration: 'untilEndOfTurn', timestamp: 999999, operation: { type: 'addKeyword', keyword: 'Flying' } })
    expect(game.keywords(drake)).not.toContain('flying')
    // The same effect gives flying when no Archetype is around.
    const control = table()
    const bears2 = control.put(2, 'Grizzly Bears', 'bears2')
    control.state.continuousEffects.push({ id: 'pump', sourceCardId: 'elsewhere', controllerSeatId: 2, layer: 'ability',
      targetCardId: 'bears2', duration: 'untilEndOfTurn', timestamp: 999999, operation: { type: 'addKeyword', keyword: 'Flying' } })
    expect(control.keywords(bears2)).toContain('flying')
  })
})

describe('a creature that can block any number of creatures', () => {
  it('blocks all three attackers (Palace Guard)', () => {
    const game = table()
    for (const id of ['b1', 'b2']) game.put(1, 'Grizzly Bears', id)
    game.put(1, 'Hill Giant', 'giant')
    game.put(2, 'Palace Guard', 'guard')
    game.put(2, 'Grizzly Bears', 'plain-blocker')
    game.state.step = 'declareAttackers'
    for (const id of ['b1', 'b2', 'giant']) expect((declareAttacker(game.seats, game.state, 1, id, 2) as any).ok).toBe(true)
    const advanced: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(advanced.ok, advanced.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, advanced.turnState)
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const blocks = (blockerId: string) => ['b1', 'b2', 'giant']
      .filter((attackerId) => (declareBlocker(game.seats, game.state, 2, blockerId, attackerId) as any).ok).length
    expect(blocks('guard')).toBe(3)
    expect(blocks('plain-blocker')).toBe(1)
  })
})
