import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// DX3: "the damage can't be prevented" on one damage (Pinpoint Avalanche,
// Urza's Rage kicked), and protection from a color granted by a static
// ability (Absolute Law: "All creatures have protection from red").
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Pinpoint Avalanche', "Urza's Rage", 'Healing Salve', 'Absolute Law', 'Hill Giant',
    'Shock', 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 20 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seatId: number, name: string, id: string) => {
    const card = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(card)
    refreshBattlefieldRuleEffects(seats, state)
    return card
  }
  const cast = (name: string, targets: Record<string, unknown>, options: Record<string, unknown> = {}) => {
    const spell = copy(name, `${name}-${seats[0].handCards.length}`, 1)
    seats[0].handCards.push(spell)
    return castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities, options) as any
  }
  const resolve = () => {
    for (let guard = 0; guard < 10 && (state.stack.length || state.pendingKeywordChoice); guard += 1) {
      if (state.pendingKeywordChoice) {
        const options = (state.pendingKeywordChoice.decision?.options ?? []).map((option: any) => String(option.value ?? option.id))
        const answered: any = resolvePendingKeywordChoice(seats, state, state.pendingKeywordChoice.chooserSeatId, { value: options[0] })
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id).sort()
  return { seats, state, put, cast, resolve, ids }
}

describe('damage that can\'t be prevented (DX3)', () => {
  it('ignores a prevention shield (Pinpoint Avalanche after Healing Salve)', () => {
    const game = table()
    game.put(2, 'Hill Giant', 'giant')
    const salve = game.cast('Healing Salve', { targetCardId: 'giant' }, { modeIndexes: [1] })
    expect(salve.ok, salve.error).toBe(true)
    game.resolve()
    const avalanche = game.cast('Pinpoint Avalanche', { targetCardId: 'giant' })
    expect(avalanche.ok, avalanche.error).toBe(true)
    game.resolve()
    // 4 damage to the 3/3 Hill Giant, none of it prevented.
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['giant'])
  })

  it('leaves damage without the wording preventable (Shock after Healing Salve)', () => {
    const game = table()
    game.put(2, 'Grizzly Bears', 'bears')
    expect(game.cast('Healing Salve', { targetCardId: 'bears' }, { modeIndexes: [1] }).ok).toBe(true)
    game.resolve()
    expect(game.cast('Shock', { targetCardId: 'bears' }).ok).toBe(true)
    game.resolve()
    // The shield prevents Shock's 2 damage to the 2/2 Bears.
    expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['bears'])
  })
})

describe('protection from a color granted by a static ability (DX3)', () => {
  it('gives every creature protection from red (Absolute Law)', () => {
    const game = table()
    game.put(2, 'Grizzly Bears', 'bears')
    expect(game.cast('Shock', { targetCardId: 'bears' }).ok).toBe(true)
    game.put(1, 'Absolute Law', 'law')
    // Shock's only target is now illegal: protection from red (702.16b).
    game.resolve()
    expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['bears'])
    expect(game.cast('Shock', { targetCardId: 'bears' }).ok).toBe(false)
  })
})
