import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack, resolveWardPayment } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SC5: "<permanents> you control have ward {N}" from a static: each grant is
// its own ward ability, triggering when an opponent's spell targets it.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Elder Owyn Lyons', 'Coppercoat Vanguard', 'Sol Ring', 'Shatter', 'Lightning Bolt',
    'Grizzly Bears', 'Thraben Inspector', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 2, prioritySeatId: 2, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  // Seat 2 casts a spell at one of seat 1's permanents.
  const castAt = (name: string, targetCardId: string) => {
    refreshBattlefieldRuleEffects(seats, state)
    const spell = copy(name, 'spell', 2)
    seats[1].handCards.push(spell)
    const cast: any = castSpell(seats, state, 2, spell.id, getCardSpellDefinition(spell), { targetCardId },
      getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
  }
  const wardTriggers = () => state.stack.filter((entry: any) => /ward/i.test(String(entry.label ?? '')))
  return { seats, state, copy, castAt, wardTriggers }
}

describe('granted ward', () => {
  it("gives artifacts you control ward {1}, countering an unpaid spell (Elder Owyn Lyons)", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Elder Owyn Lyons', 'owyn', 1), game.copy('Sol Ring', 'ring', 1))
    game.seats[1].manaCounters.red = 2
    game.castAt('Shatter', 'ring')
    expect(game.wardTriggers()).toHaveLength(1)
    // The ward trigger resolves: Shatter's caster is asked to pay {1}, declines, and Shatter is countered.
    const resolved: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
    expect(game.state.pendingWardPayment).toMatchObject({ payerSeatId: 2, amount: 1 })
    expect(resolveWardPayment(game.seats, game.state, 2, false)).toMatchObject({ ok: true, paid: false })
    expect(game.state.stack).toHaveLength(0)
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toContain('spell')
    expect(game.seats[0].battlefieldCards.some((card: any) => card.id === 'ring')).toBe(true)
  })

  it('triggers once for each ward granted (two Coppercoat Vanguards), and not for other creatures', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Coppercoat Vanguard', 'vanguard-1', 1),
      game.copy('Coppercoat Vanguard', 'vanguard-2', 1), game.copy('Thraben Inspector', 'human', 1))
    game.seats[1].manaCounters.red = 1
    game.castAt('Lightning Bolt', 'human')
    expect(game.wardTriggers()).toHaveLength(2)
    // Each Vanguard grants only the other Humans: one ward on a Vanguard.
    const other = table()
    other.seats[0].battlefieldCards.push(other.copy('Coppercoat Vanguard', 'vanguard-1', 1),
      other.copy('Coppercoat Vanguard', 'vanguard-2', 1))
    other.seats[1].manaCounters.red = 1
    other.castAt('Lightning Bolt', 'vanguard-1')
    expect(other.wardTriggers()).toHaveLength(1)
    // A non-Human gets none.
    const bears = table()
    bears.seats[0].battlefieldCards.push(bears.copy('Coppercoat Vanguard', 'vanguard-1', 1), bears.copy('Grizzly Bears', 'bears', 1))
    bears.seats[1].manaCounters.red = 1
    bears.castAt('Lightning Bolt', 'bears')
    expect(bears.wardTriggers()).toHaveLength(0)
  })
})
