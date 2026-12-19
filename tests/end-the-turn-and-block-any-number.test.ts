import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceCombatStep, declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ET8: "End the turn." (723.1): every object on the stack is exiled, the
// resolving spell included, and the turn goes on to its cleanup step; and
// "target creature can block any number of creatures this turn" (509.1a).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Time Stop', 'Discontinuity', 'Ultima', "Day's Undoing", 'Valor Made Real',
    'Give No Ground', 'Shock', 'Sol Ring', 'Grizzly Bears', 'Hill Giant', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 10 }, (_, n) => ({ ...structuredClone(cards.get('Forest')), id: `library-${id}-${n}`, ownerSeatId: id })),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], attackers: [], blockers: [] }
  const put = (seatId: number, name: string, id: string) => {
    const permanent = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const cast = (caster: number, name: string, id: string, targets: Record<string, string> = {}) => {
    const spell = copy(name, id, caster)
    seats[caster - 1].handCards.push(spell)
    state.prioritySeatId = caster
    const response: any = castSpell(seats, state, caster, spell.id, getCardSpellDefinition(spell), targets,
      getBattlefieldTriggeredAbilities, {})
    expect(response.ok, response.error).toBe(true)
  }
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  return { seats, state, put, cast, resolve, ids }
}

describe('end the turn', () => {
  it('exiles the spell under it and itself, and goes on to the cleanup step (Time Stop)', () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'bears')
    game.cast(1, 'Shock', 'shock', { targetCardId: 'bears' })
    game.cast(2, 'Time Stop', 'time-stop')
    expect(game.state.stack).toHaveLength(2)
    game.resolve()
    expect(game.state.stack).toHaveLength(0)
    expect(game.ids(game.seats[0].exileCards)).toContain('shock')
    expect(game.ids(game.seats[1].exileCards)).toContain('time-stop')
    expect(game.ids(game.seats[1].graveyardCards)).not.toContain('time-stop')
    expect(game.ids(game.seats[0].battlefieldCards)).toContain('bears')
    expect(game.state.endTurnCleanupPending).toBe(true)
  })

  it('ends the turn for less during your turn (Discontinuity)', () => {
    const game = table()
    game.seats[0].manaCounters = { white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 0 }
    game.cast(1, 'Discontinuity', 'discontinuity')
    game.resolve()
    expect(game.ids(game.seats[0].exileCards)).toContain('discontinuity')
    expect(game.state.endTurnCleanupPending).toBe(true)
  })

  it('destroys all artifacts and creatures, then ends the turn (Ultima)', () => {
    const game = table()
    game.put(1, 'Sol Ring', 'ring')
    game.put(2, 'Grizzly Bears', 'bears')
    game.put(1, 'Forest', 'forest')
    game.cast(1, 'Ultima', 'ultima')
    game.resolve()
    expect(game.ids(game.seats[0].graveyardCards)).toContain('ring')
    expect(game.ids(game.seats[1].graveyardCards)).toContain('bears')
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['forest'])
    expect(game.ids(game.seats[0].exileCards)).toContain('ultima')
    expect(game.state.endTurnCleanupPending).toBe(true)
  })

  it('shuffles hands and graveyards away, draws seven each, and ends your turn (Day\'s Undoing)', () => {
    const game = table()
    game.seats[1].handCards.push({ ...structuredClone(cards.get('Hill Giant')), id: 'their-giant', ownerSeatId: 2 })
    game.seats[1].graveyardCards.push({ ...structuredClone(cards.get('Grizzly Bears')), id: 'their-bears', ownerSeatId: 2 })
    game.cast(1, "Day's Undoing", 'undoing')
    game.resolve()
    expect(game.seats[0].handCards).toHaveLength(7)
    expect(game.seats[1].handCards).toHaveLength(7)
    expect(game.seats[1].graveyardCards).toHaveLength(0)
    expect(game.seats[1].mainDeck).toHaveLength(12 - 7)
    expect(game.ids(game.seats[0].exileCards)).toContain('undoing')
    expect(game.state.endTurnCleanupPending).toBe(true)
  })
})

describe('can block any number of creatures this turn', () => {
  const attackWithThree = (game: ReturnType<typeof table>) => {
    for (const [id, name] of [['bears-1', 'Grizzly Bears'], ['bears-2', 'Grizzly Bears'], ['giant', 'Hill Giant']]) {
      game.put(1, name, id)
    }
    game.state.step = 'declareAttackers'
    game.state.prioritySeatId = 1
    for (const id of ['bears-1', 'bears-2', 'giant']) expect((declareAttacker(game.seats, game.state, 1, id, 2) as any).ok).toBe(true)
    const advanced: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(advanced.ok, advanced.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, advanced.turnState)
    refreshBattlefieldRuleEffects(game.seats, game.state)
  }
  const blocks = (game: ReturnType<typeof table>, blockerId: string) => ['bears-1', 'bears-2', 'giant']
    .filter((attackerId) => (declareBlocker(game.seats, game.state, 2, blockerId, attackerId) as any).ok).length

  it('blocks all three attackers (Valor Made Real), and one without it', () => {
    const game = table()
    game.put(2, 'Grizzly Bears', 'defender')
    game.put(2, 'Grizzly Bears', 'other')
    game.cast(2, 'Valor Made Real', 'valor', { targetCardId: 'defender' })
    game.resolve()
    attackWithThree(game)
    expect(blocks(game, 'defender')).toBe(3)
    expect(blocks(game, 'other')).toBe(1)
  })

  it('gets +2/+6 and blocks any number (Give No Ground)', () => {
    const game = table()
    const defender = game.put(2, 'Grizzly Bears', 'defender')
    game.cast(2, 'Give No Ground', 'give', { targetCardId: 'defender' })
    game.resolve()
    attackWithThree(game)
    expect(blocks(game, 'defender')).toBe(3)
    const derived: any = deriveCardCharacteristics(defender, game.state.continuousEffects, game.seats, game.state)
    expect([derived.power, derived.toughness]).toEqual([4, 8])
  })
})
