import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { castSpell, createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// MY3: pump durations: "for as long as this creature remains tapped" (611.2b),
// an indefinite "It gains indestructible." (611.2a), and "until your next
// turn" on group modification steps.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Everglove Courier', 'Fated Return', 'Mouth of the Storm', 'Flowstone Sculpture',
    'Llanowar Elves', 'Grizzly Bears', 'Hill Giant', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 4 }, (_, index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (name: string, id: string, seatId = 1) => {
    const permanent = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const stats = (card: any) => {
    refreshBattlefieldRuleEffects(seats, state)
    const derived = deriveCardCharacteristics(card, state.continuousEffects, seats, state)
    return { power: derived.power, toughness: derived.toughness, keywords: derived.keywords.map((keyword: string) => keyword.toLowerCase()) }
  }
  return { seats, state, copy, put, resolve, stats }
}

describe('pump durations', () => {
  it('pumps the target Elf for as long as the Courier remains tapped (Everglove Courier)', () => {
    const game = table()
    const courier = game.put('Everglove Courier', 'courier')
    const elves = game.put('Llanowar Elves', 'elves')
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'courier', 0, 'elves')
    expect(activated.ok, activated.error).toBe(true)
    expect(courier.rotation).toBe(90)
    game.resolve()
    expect(game.stats(elves)).toMatchObject({ power: 3, toughness: 3 })
    expect(game.stats(elves).keywords).toContain('trample')
    // A new turn doesn't end it; the Courier untapping does.
    game.state.turnNumber = 3
    expect(game.stats(elves)).toMatchObject({ power: 3, toughness: 3 })
    courier.rotation = 0
    expect(game.stats(elves)).toMatchObject({ power: 1, toughness: 1 })
    expect(game.stats(elves).keywords).not.toContain('trample')
  })

  it('does nothing when the Courier is untapped as the ability resolves (611.2b)', () => {
    const game = table()
    const courier = game.put('Everglove Courier', 'courier')
    const elves = game.put('Llanowar Elves', 'elves')
    expect((activateLandAbility(game.seats, game.state, 1, 'courier', 0, 'elves') as any).ok).toBe(true)
    courier.rotation = 0
    game.resolve()
    courier.rotation = 90
    expect(game.stats(elves)).toMatchObject({ power: 1, toughness: 1 })
  })

  it('returns a creature card that gains indestructible indefinitely (Fated Return)', () => {
    const game = table()
    game.seats[1].graveyardCards.push(game.copy('Hill Giant', 'giant', 2))
    const spell = game.copy('Fated Return', 'fated')
    game.seats[0].handCards.push(spell)
    const response: any = castSpell(game.seats, game.state, 1, 'fated', getCardSpellDefinition(spell), { targetCardId: 'giant' },
      getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    game.resolve()
    while (game.state.pendingKeywordChoice) {
      const answered: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { values: [] })
      if (!answered.ok) break
    }
    const giant = game.seats[0].battlefieldCards.find((card: any) => card.id === 'giant')
    expect(giant).toBeTruthy()
    game.state.turnNumber = 5
    expect(game.stats(giant).keywords).toContain('indestructible')
  })

  it('gives opponents\' creatures -3/-0 until your next turn (Mouth of the Storm)', () => {
    const game = table()
    game.put('Mouth of the Storm', 'mouth')
    const bears = game.put('Grizzly Bears', 'bears', 2)
    const giant = game.put('Hill Giant', 'giant')
    const event = { type: 'permanent-entered', cardId: 'mouth', seatId: 1 }
    expect(queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))).toBe(1)
    game.resolve()
    expect(game.stats(bears)).toMatchObject({ power: -1, toughness: 2 })
    expect(game.stats(giant)).toMatchObject({ power: 3, toughness: 3 })
    // It lasts through the end of this turn (into the opponent's turn).
    game.state.turnNumber = 3
    game.state.activeSeatId = 2
    expect(game.stats(bears)).toMatchObject({ power: -1, toughness: 2 })
  })
})
