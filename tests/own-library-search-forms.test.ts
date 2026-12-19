import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TZ2: library search types for your own library: printed power ("a creature
// card with power 2 or less", Imperial Recruiter), a noncreature subtype ("an
// Aura card", Totem-Guide Hartebeest; "a Forest card", Wood Elves), a keyword
// ("a card with flashback or disturb", Phantom Carriage) and "a nonlegendary
// card" (Unmarked Grave).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Imperial Recruiter', 'Totem-Guide Hartebeest', 'Wood Elves', 'Phantom Carriage',
    'Unmarked Grave', 'Grizzly Bears', 'Hill Giant', 'Pacifism', 'Forest', 'Plains', 'Think Twice', 'Isamaru, Hound of Konda'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length > 0 && !state.pendingKeywordChoice && !seats[0].pendingLandcycling) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const enter = (name: string, id: string, deck: string[][]) => {
    seats[0].mainDeck.push(...deck.map(([card, cardId]) => copy(card, cardId)))
    const source = copy(name, id)
    seats[0].battlefieldCards.push(source)
    const event = { type: 'permanent-entered', cardId: source.id, seatId: 1 }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
    resolve()
    if (state.pendingKeywordChoice) {
      const answered: any = resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' })
      expect(answered.ok, answered.error).toBe(true)
      resolve()
    }
  }
  const candidates = () => [...(seats[0].pendingLandcycling?.candidateCardIds ?? [])].sort()
  const find = (cardId: string) => {
    const found: any = resolveLandcycling(seats[0], cardId, Math.random, false, state, seats)
    expect(found.ok, found.error).toBe(true)
    resolve()
  }
  const ids = (zone: string) => seats[0][zone].map((card: any) => card.id)
  return { seats, state, copy, enter, candidates, find, ids, resolve }
}

describe('searches of your own library by a quality', () => {
  it('finds only a creature card with power 2 or less (Imperial Recruiter)', () => {
    const game = table()
    game.enter('Imperial Recruiter', 'recruiter', [['Grizzly Bears', 'bears'], ['Hill Giant', 'giant'], ['Forest', 'forest']])
    expect(game.candidates()).toEqual(['bears'])
    game.find('bears')
    expect(game.ids('handCards')).toEqual(['bears'])
  })

  it('finds only an Aura card (Totem-Guide Hartebeest)', () => {
    const game = table()
    game.enter('Totem-Guide Hartebeest', 'hartebeest', [['Pacifism', 'pacifism'], ['Grizzly Bears', 'bears']])
    expect(game.candidates()).toEqual(['pacifism'])
    game.find('pacifism')
    expect(game.ids('handCards')).toEqual(['pacifism'])
  })

  it('puts a Forest card onto the battlefield (Wood Elves)', () => {
    const game = table()
    game.enter('Wood Elves', 'elves', [['Plains', 'plains'], ['Forest', 'forest']])
    expect(game.candidates()).toEqual(['forest'])
    game.find('forest')
    expect(game.ids('battlefieldCards')).toEqual(['elves', 'forest'])
  })

  it('puts a card with flashback into your graveyard (Phantom Carriage)', () => {
    const game = table()
    game.enter('Phantom Carriage', 'carriage', [['Think Twice', 'think'], ['Grizzly Bears', 'bears']])
    expect(game.candidates()).toEqual(['think'])
    game.find('think')
    expect(game.ids('graveyardCards')).toEqual(['think'])
  })

  it('finds only a nonlegendary card (Unmarked Grave)', () => {
    const game = table()
    game.seats[0].mainDeck.push(game.copy('Isamaru, Hound of Konda', 'isamaru'), game.copy('Grizzly Bears', 'bears'))
    const spell = game.copy('Unmarked Grave', 'grave')
    game.seats[0].handCards.push(spell)
    const cast: any = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    expect(game.candidates()).toEqual(['bears'])
    game.find('bears')
    expect(game.ids('graveyardCards')).toEqual(expect.arrayContaining(['bears', 'grave']))
  })
})
