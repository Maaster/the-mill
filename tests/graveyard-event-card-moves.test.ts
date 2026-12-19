import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// GY2: steps that move a card out of a graveyard: "return that card to the
// battlefield under your control" or "to its owner's hand", "exile it" (the
// card a trigger's event put there), and "put a land card from your graveyard
// on top of your library".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['False Demise', 'Squee\'s Embrace', 'Patron of the Vein', 'Glowspore Shaman',
    'Grizzly Bears', 'Hill Giant', 'Vampire Nighthawk', 'Murder', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 5 }, (_, index) => copy('Grizzly Bears', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const answers: any[] = []
  const resolveAll = () => {
    while (state.stack.length > 0 || state.pendingKeywordChoice) {
      if (state.pendingKeywordChoice) {
        const answer = answers.shift()
        expect(answer, JSON.stringify(state.pendingKeywordChoice.decision)).toBeDefined()
        const answered: any = resolvePendingKeywordChoice(seats, state, 1, answer)
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
      const events = [...(resolved.events ?? []), ...(performStateBasedActions(seats, state)?.events ?? [])]
      queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    }
  }
  const cast = (name: string, targets: Record<string, unknown> = {}) => {
    const spell = copy(name, `spell-${name}`)
    seats[0].handCards.push(spell)
    const response = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets)
    expect(response.ok, response.error).toBe(true)
    resolveAll()
  }
  const trigger = (event: any) => {
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
    resolveAll()
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id).sort()
  return { seats, state, copy, cast, trigger, answers, ids }
}

describe('moving the event\'s card out of a graveyard', () => {
  it('returns the enchanted creature to the battlefield under your control when it dies (False Demise)', () => {
    const game = table()
    // Your False Demise on an opponent's Hill Giant.
    game.seats[1].battlefieldCards.push(game.copy('Hill Giant', 'giant', 2))
    game.seats[0].battlefieldCards.push({ ...game.copy('False Demise', 'demise'), attachedToCardId: 'giant' })
    game.cast('Murder', { targetCardId: 'giant' })
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['giant'])
    expect(game.seats[1].graveyardCards).toHaveLength(0)
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['demise', 'spell-Murder'])
  })

  it('returns the enchanted creature to its owner\'s hand when it dies (Squee\'s Embrace)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Hill Giant', 'giant', 2))
    game.seats[0].battlefieldCards.push({ ...game.copy('Squee\'s Embrace', 'embrace'), attachedToCardId: 'giant' })
    game.cast('Murder', { targetCardId: 'giant' })
    expect(game.ids(game.seats[1].handCards)).toEqual(['giant'])
    expect(game.seats[1].graveyardCards).toHaveLength(0)
  })

  it('exiles an opponent\'s creature that dies, not yours, and grows your Vampires (Patron of the Vein)', () => {
    const game = table()
    const vampire = game.copy('Vampire Nighthawk', 'nighthawk')
    game.seats[0].battlefieldCards.push(game.copy('Patron of the Vein', 'patron'), vampire, game.copy('Grizzly Bears', 'bear'))
    game.seats[1].battlefieldCards.push(game.copy('Hill Giant', 'giant', 2))
    game.cast('Murder', { targetCardId: 'giant' })
    expect(game.ids(game.seats[1].exileCards)).toEqual(['giant'])
    expect(game.seats[1].graveyardCards).toHaveLength(0)
    expect(vampire.plusOneCounters).toBe(1)
    game.cast('Murder', { targetCardId: 'bear' })
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('bear')
    expect(vampire.plusOneCounters).toBe(1)
  })

  it('puts a land card you choose from your graveyard on top of your library (Glowspore Shaman)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Glowspore Shaman', 'shaman'))
    game.seats[0].graveyardCards.push(game.copy('Forest', 'forest'))
    // You choose the Forest; the milled Grizzly Bears stay in the graveyard.
    game.answers.push({ cardIds: ['forest'] })
    game.trigger({ type: 'permanent-entered', cardId: 'shaman', seatId: 1 })
    expect(game.seats[0].mainDeck.at(-1).id).toBe('forest')
    expect(game.seats[0].graveyardCards.map((card: any) => card.name)).toEqual(['Grizzly Bears', 'Grizzly Bears', 'Grizzly Bears'])
  })
})
