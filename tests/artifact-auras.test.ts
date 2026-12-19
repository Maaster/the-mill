import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceTurnWithCombat } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { expireEndOfTurnEffects, performStateBasedActions } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SN5: Auras with "Enchant artifact" and "Enchant artifact or creature": the
// spell targets a permanent of that kind (303.4a), the Aura is legal only on
// one (303.4d), and its statics apply to the enchanted permanent.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Ensoul Artifact', 'Inertia Bubble', 'Akki War Paint', 'Coma Veil', 'Mind Stone',
    'Grizzly Bears', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Island', `library-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], attackers: [], blockers: [] }
  const put = (seatId: number, name: string, id: string) => {
    const permanent = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const resolve = () => {
    for (let guard = 0; state.stack.length > 0; guard += 1) {
      expect(guard).toBeLessThan(8)
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (name: string, id: string, targetCardId: string) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    return castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId }, getBattlefieldTriggeredAbilities) as any
  }
  const characteristics = (card: any) => deriveCardCharacteristics(card, state.continuousEffects, seats, state)
  const nextTurn = () => {
    expireEndOfTurnEffects(state, seats)
    const next: any = advanceTurnWithCombat(seats, state)
    for (const key of Object.keys(state)) delete state[key]
    Object.assign(state, next)
  }
  return { seats, state, put, resolve, cast, characteristics, nextTurn }
}

describe('Auras that enchant artifacts', () => {
  it('casts Ensoul Artifact on an artifact, making it a 5/5 creature, and not on a nonartifact creature', () => {
    const game = table()
    const stone = game.put(1, 'Mind Stone', 'stone')
    game.put(1, 'Grizzly Bears', 'bears')
    const refused = game.cast('Ensoul Artifact', 'ensoul-bears', 'bears')
    expect(refused.ok).toBe(false)
    game.seats[0].handCards = []
    const response = game.cast('Ensoul Artifact', 'ensoul', 'stone')
    expect(response.ok, response.error).toBe(true)
    game.resolve()
    const aura = game.seats[0].battlefieldCards.find((card: any) => card.id === 'ensoul')
    expect(aura.attachedToCardId).toBe('stone')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const derived = game.characteristics(stone)
    expect(derived.typeLine).toMatch(/Artifact Creature/)
    expect(derived).toMatchObject({ power: 5, toughness: 5 })
  })

  it("keeps the enchanted artifact tapped during its controller's untap step (Inertia Bubble)", () => {
    const game = table()
    const stone = game.put(2, 'Mind Stone', 'stone')
    const other = game.put(2, 'Mind Stone', 'other-stone')
    const response = game.cast('Inertia Bubble', 'bubble', 'stone')
    expect(response.ok, response.error).toBe(true)
    game.resolve()
    stone.rotation = 90
    other.rotation = 90
    refreshBattlefieldRuleEffects(game.seats, game.state)
    game.nextTurn()
    expect(game.state.activeSeatId).toBe(2)
    expect(stone.rotation).toBe(90)
    expect(other.rotation).toBe(0)
  })

  it('puts an Enchant artifact Aura on a nonartifact permanent into the graveyard (303.4d)', () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'bears')
    game.seats[0].battlefieldCards.push({ ...structuredClone(cards.get('Inertia Bubble')), id: 'bubble', ownerSeatId: 1, rotation: 0,
      attachedToCardId: 'bears' })
    game.seats[0].battlefieldCards.push({ ...structuredClone(cards.get('Coma Veil')), id: 'veil', ownerSeatId: 1, rotation: 0,
      attachedToCardId: 'bears' })
    performStateBasedActions(game.seats, game.state)
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['bubble'])
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain('veil')
  })

  it('gives +2/+1 only while the enchanted permanent is a creature (Akki War Paint)', () => {
    const game = table()
    const stone = game.put(1, 'Mind Stone', 'stone')
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    expect(game.cast('Akki War Paint', 'paint-stone', 'stone').ok).toBe(true)
    game.resolve()
    expect(game.cast('Akki War Paint', 'paint-bears', 'bears').ok).toBe(true)
    game.resolve()
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(game.characteristics(bears)).toMatchObject({ power: 4, toughness: 3 })
    expect(game.characteristics(stone).typeLine).not.toMatch(/Creature/)
  })
})
