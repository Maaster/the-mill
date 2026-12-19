import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CR3: "repeat this process" (a count, the player's choice, or a condition),
// and "discard all the cards in your hand, then draw that many cards".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Ad Nauseam', 'Full Flowering', 'Zimone and Dina', 'Tolarian Winds', 'Heartwarming Redemption',
    'Awaken the Erstwhile', 'Robber Fly', 'Grizzly Bears', 'Hill Giant', 'Llanowar Elves', 'Forest', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 6 }, (_, index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seatId: number, name: string, id: string) => {
    const permanent = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const hand = (seatId: number, ...names: string[]) => names.forEach((name, index) =>
    seats[seatId - 1].handCards.push(copy(name, `hand-${seatId}-${index}`, seatId)))
  const cast = (name: string, options: Record<string, unknown> = {}) => {
    const spell = copy(name, 'spell', 1)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {}, [], options)
    expect(response.ok, response.error).toBe(true)
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const answer = (seatId: number, choice: Record<string, unknown>) => {
    expect(state.pendingKeywordChoice?.decision?.chooserSeatId).toBe(seatId)
    const response: any = resolvePendingKeywordChoice(seats, state, seatId, choice)
    expect(response.ok, response.error).toBe(true)
  }
  const tokens = (seatId: number) => seats[seatId - 1].battlefieldCards.filter((card: any) => card.isToken).map((card: any) => card.name)
  return { seats, state, copy, put, hand, cast, answer, tokens }
}

describe('repeat this process', () => {
  it('reveals and loses life until you stop (Ad Nauseam)', () => {
    const game = table()
    // The top of the library is the end of the list: Hill Giant (4), then Grizzly Bears (2), then Islands.
    game.seats[0].mainDeck.push(game.copy('Grizzly Bears', 'bears', 1), game.copy('Hill Giant', 'giant', 1))
    game.cast('Ad Nauseam')
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['giant'])
    expect(game.seats[0].lifeTotal).toBe(16)
    game.answer(1, { value: 'yes' })
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['giant', 'bears'])
    expect(game.seats[0].lifeTotal).toBe(14)
    game.answer(1, { value: 'yes' })
    expect(game.seats[0].handCards).toHaveLength(3)
    expect(game.seats[0].lifeTotal).toBe(14)
    game.answer(1, { value: 'no' })
    expect(game.state.pendingKeywordChoice).toBeFalsy()
    expect(game.seats[0].handCards).toHaveLength(3)
  })

  it('populates X times (Full Flowering)', () => {
    const game = table()
    const elf = game.put(1, 'Llanowar Elves', 'elf-token')
    elf.isToken = true
    game.cast('Full Flowering', { xValue: 2 })
    // The second time there are two tokens to copy: you choose.
    game.answer(1, { cardIds: ['elf-token'] })
    expect(game.tokens(1)).toHaveLength(3)
  })

  it('repeats once only with eight or more lands (Zimone and Dina)', () => {
    const activate = (lands: number) => {
      const game = table()
      game.put(1, 'Zimone and Dina', 'zimone')
      game.put(1, 'Grizzly Bears', 'bears')
      for (let index = 0; index < lands; index += 1) game.put(1, 'Forest', `forest-${index}`)
      const response: any = activateLandAbility(game.seats, game.state, 1, 'zimone', 0,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, ['bears'])
      expect(response.ok, response.error).toBe(true)
      expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
      return game
    }
    // The drawn cards are Islands; put none onto the battlefield.
    const decline = (game: ReturnType<typeof table>) => game.answer(1, { value: game.state.pendingKeywordChoice.decision.options.at(-1).value })
    const few = activate(7)
    decline(few)
    expect(few.state.pendingKeywordChoice).toBeFalsy()
    expect(few.seats[0].handCards).toHaveLength(1)
    const many = activate(8)
    decline(many)
    decline(many)
    expect(many.state.pendingKeywordChoice).toBeFalsy()
    expect(many.seats[0].handCards).toHaveLength(2)
  })
})

describe('discard all the cards in your hand, then draw that many', () => {
  it('draws as many as were discarded (Tolarian Winds)', () => {
    const game = table()
    game.hand(1, 'Grizzly Bears', 'Hill Giant', 'Forest')
    game.cast('Tolarian Winds')
    expect(game.seats[0].graveyardCards.map((card: any) => card.name).sort()).toEqual(['Forest', 'Grizzly Bears', 'Hill Giant', 'Tolarian Winds'])
    expect(game.seats[0].handCards.map((card: any) => card.name)).toEqual(['Island', 'Island', 'Island'])
  })

  it('draws that many plus one, then gains life for the hand (Heartwarming Redemption)', () => {
    const game = table()
    game.hand(1, 'Grizzly Bears', 'Hill Giant')
    game.cast('Heartwarming Redemption')
    expect(game.seats[0].handCards).toHaveLength(3)
    expect(game.seats[0].lifeTotal).toBe(23)
  })

  it('has each player create a Zombie for each card they discarded (Awaken the Erstwhile)', () => {
    const game = table()
    game.hand(1, 'Grizzly Bears')
    game.hand(2, 'Hill Giant', 'Forest', 'Island')
    game.cast('Awaken the Erstwhile')
    expect(game.tokens(1)).toEqual(['Zombie'])
    expect(game.tokens(2)).toEqual(['Zombie', 'Zombie', 'Zombie'])
    expect(game.seats.map((seat) => seat.handCards.length)).toEqual([0, 0])
  })

  it('has the defending player discard their hand and draw that many (Robber Fly)', () => {
    const game = table()
    game.state.step = 'declareBlockers'
    game.put(1, 'Robber Fly', 'fly')
    game.hand(2, 'Hill Giant', 'Forest')
    const events = [{ type: 'creature-becomes-blocked', cardId: 'fly', seatId: 1, defenderSeatId: 2 }]
    const triggers = getBattlefieldTriggeredAbilities(game.seats, events, game.state)
    expect(queueTriggeredAbilities(game.seats, game.state, events, triggers)).toBe(1)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[1].graveyardCards.map((card: any) => card.name).sort()).toEqual(['Forest', 'Hill Giant'])
    expect(game.seats[1].handCards.map((card: any) => card.name)).toEqual(['Island', 'Island'])
  })
})
