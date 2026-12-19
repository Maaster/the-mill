import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SB3: "as long as you control a Liliana planeswalker", "if you control an
// Ajani planeswalker", "activate only if you control an Oko planeswalker"
// (controlled planeswalker subtype condition): a planeswalker of that planeswalker type.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Court Cleric', 'Ajani Goldmane', "Liliana's Triumph", 'Liliana of the Veil',
    'Bramblefort Fink', 'Oko, Thief of Crowns', 'Grizzly Bears', 'Forest'])
})

const MANA = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 }

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0,
    ...(name === 'Ajani Goldmane' || name.startsWith('Liliana of') || name.startsWith('Oko') ? { loyaltyCounters: 3 } : {}) })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Forest', `deck-${id}-${index}`, id)), manaCounters: { ...MANA } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (name: string, id: string, seat = 1) => {
    const card = copy(name, id, seat)
    seats[seat - 1].battlefieldCards.push(card)
    return card
  }
  // Resolve the stack, answering each decision with its first option.
  const resolve = () => {
    for (let guard = 0; guard < 20 && (state.stack.length > 0 || state.pendingKeywordChoice); guard += 1) {
      const pending = state.pendingKeywordChoice
      if (pending) {
        const decision = pending.decision
        const answer = decision?.type === 'chooseObjects'
          ? { cardIds: decision.options.slice(0, decision.min ?? 1).map((option: any) => option.value ?? option.id) }
          : { value: decision.options[0].value }
        const answered: any = resolvePendingKeywordChoice(seats, state, pending.chooserSeatId, answer)
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const stats = (id: string) => {
    refreshBattlefieldRuleEffects(seats, state)
    const card = seats.flatMap((seat) => seat.battlefieldCards).find((entry: any) => entry.id === id)
    const derived: any = deriveCardCharacteristics(card, state.continuousEffects, seats, state)
    return [Number(derived.power), Number(derived.toughness)]
  }
  const ids = (seat: any, zone = 'battlefieldCards') => seat[zone].map((card: any) => card.id)
  return { seats, state, copy, put, resolve, stats, ids }
}

describe('a planeswalker of a planeswalker type you control', () => {
  it('gives Court Cleric +1/+1 only while you control an Ajani planeswalker', () => {
    const game = table()
    game.put('Court Cleric', 'cleric')
    expect(game.stats('cleric')).toEqual([1, 1])
    game.put('Liliana of the Veil', 'liliana')
    expect(game.stats('cleric')).toEqual([1, 1])
    game.put('Ajani Goldmane', 'their-ajani', 2)
    expect(game.stats('cleric')).toEqual([1, 1])
    game.put('Ajani Goldmane', 'ajani')
    expect(game.stats('cleric')).toEqual([2, 2])
  })

  it('makes each opponent also discard with Liliana\'s Triumph only if you control a Liliana planeswalker', () => {
    for (const liliana of [false, true]) {
      const game = table()
      if (liliana) game.put('Liliana of the Veil', 'liliana')
      game.put('Grizzly Bears', 'bears', 2)
      game.seats[1].handCards.push(game.copy('Forest', 'their-card', 2))
      const triumph = game.copy("Liliana's Triumph", 'triumph')
      game.seats[0].handCards.push(triumph)
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const response: any = castSpell(game.seats, game.state, 1, 'triumph', getCardSpellDefinition(triumph), {},
        getBattlefieldTriggeredAbilities, {})
      expect(response.ok, response.error).toBe(true)
      game.resolve()
      expect(game.ids(game.seats[1], 'graveyardCards')).toEqual(liliana ? ['bears', 'their-card'] : ['bears'])
      expect(game.ids(game.seats[1], 'handCards')).toEqual(liliana ? [] : ['their-card'])
    }
  })

  it('activates Bramblefort Fink only while you control an Oko planeswalker', () => {
    const game = table()
    game.put('Bramblefort Fink', 'fink')
    expect(activateLandAbility(game.seats, game.state, 1, 'fink', 0).ok).toBe(false)
    game.put('Oko, Thief of Crowns', 'oko')
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'fink', 0)
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.stats('fink')).toEqual([10, 10])
  })
})
