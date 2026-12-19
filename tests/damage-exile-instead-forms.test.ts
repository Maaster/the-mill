import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { sacrificePermanentForRules } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TX2: "If a creature dealt damage this way would die this turn, exile it
// instead" on any-target damage (Pillar of Flame), "That creature loses
// indestructible ... If that creature would die this turn, exile it instead"
// (Smite the Deathless) and a pump (Ob Nixilis's Cruelty).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Pillar of Flame', 'Smite the Deathless', "Ob Nixilis's Cruelty",
    'Grizzly Bears', 'Hill Giant', 'Ajani Goldmane', 'Emmara Tandris', 'Darksteel Myr'])
})

// Seat 1 casts `spell` at seat 2's `target` (or at seat 2 itself).
function cast(spell: string, target: string | null, { setup = (_seats: any[]) => {}, costs = {} as any } = {}) {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  if (target) seats[1].battlefieldCards.push(copy(target, 'target', 2))
  setup(seats)
  refreshBattlefieldRuleEffects(seats, state)
  const card = copy(spell, 'spell', 1)
  seats[0].handCards.push(card)
  const result: any = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card),
    target ? { targetCardId: 'target' } : { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { costs })
  expect(result.ok, result.error).toBe(true)
  while (state.stack.length) {
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const zone = () => seats[1].exileCards.some((entry: any) => entry.id === 'target') ? 'exile'
    : seats[1].graveyardCards.some((entry: any) => entry.id === 'target') ? 'graveyard'
      : seats[1].battlefieldCards.some((entry: any) => entry.id === 'target') ? 'battlefield' : 'gone'
  return { seats, state, zone }
}

describe('exiled instead of dying: any-target damage and pumps', () => {
  it('exiles a creature its damage kills, and damages a player (Pillar of Flame)', () => {
    expect(cast('Pillar of Flame', 'Grizzly Bears').zone()).toBe('exile')
    expect(cast('Pillar of Flame', null).seats[1].lifeTotal).toBe(18)
  })

  it('applies only when the creature was dealt damage this way (Pillar of Flame, damage prevented)', () => {
    // Emmara Tandris prevents all damage to creature tokens its controller controls.
    const protectedToken = (seats: any[]) => {
      seats[1].battlefieldCards[0].isToken = true
      seats[1].battlefieldCards.push({ ...structuredClone(cards.get('Emmara Tandris')), id: 'emmara', ownerSeatId: 2,
        rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    }
    const pillar = cast('Pillar of Flame', 'Hill Giant', { setup: protectedToken })
    const giant = pillar.seats[1].battlefieldCards.find((card: any) => card.id === 'target')
    expect(giant.damageMarked ?? 0).toBe(0)
    expect(giant.exileIfWouldDieUntilTurn).toBeUndefined()
    // Dealt damage, the creature is exiled when it dies later that turn.
    const dealt = cast('Pillar of Flame', 'Hill Giant')
    expect(dealt.zone()).toBe('battlefield')
    sacrificePermanentForRules(dealt.seats, dealt.state, 'target')
    expect(dealt.zone()).toBe('exile')
  })

  it('does not exile a planeswalker its damage kills (Pillar of Flame)', () => {
    const walker = cast('Pillar of Flame', 'Ajani Goldmane', { setup: (seats) => { seats[1].battlefieldCards[0].numberCounter = 2 } })
    expect(walker.zone()).toBe('graveyard')
  })

  it('exiles an indestructible creature its damage kills (Smite the Deathless)', () => {
    // Darksteel Myr: 0/1 indestructible artifact creature.
    expect(cast('Smite the Deathless', 'Darksteel Myr').zone()).toBe('exile')
  })

  it('exiles the creature its -5/-5 kills (Ob Nixilis\'s Cruelty)', () => {
    expect(cast("Ob Nixilis's Cruelty", 'Hill Giant').zone()).toBe('exile')
  })
})
