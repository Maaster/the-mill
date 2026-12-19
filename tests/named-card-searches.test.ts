import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TZ1: "search your library for a card named <name>" (Avarax, Squadron Hawk)
// and "you may search your library and/or graveyard for a card named <name>,
// reveal it, and put it into your hand. If you search your library this way,
// shuffle" (Vraska's Scorn, Ashiok's Forerunner).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Avarax', 'Squadron Hawk', "Vraska's Scorn", 'Vraska, Scheming Gorgon',
    "Ashiok's Forerunner", 'Ashiok, Sculptor of Fears', 'Grizzly Bears', 'Forest'])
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
  const answer = (choice: any) => {
    const answered: any = resolvePendingKeywordChoice(seats, state, 1, choice)
    expect(answered.ok, answered.error).toBe(true)
    resolve()
  }
  const enter = (name: string, id: string) => {
    const source = copy(name, id)
    seats[0].battlefieldCards.push(source)
    const event = { type: 'permanent-entered', cardId: source.id, seatId: 1 }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
    resolve()
  }
  const cast = (name: string, id: string, targets: any = {}) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    resolve()
  }
  const find = (cardId: string | null, decline = false) => {
    const found: any = resolveLandcycling(seats[0], cardId, Math.random, decline, state, seats)
    expect(found.ok, found.error).toBe(true)
    resolve()
  }
  const ids = (zone: string, seat = 0) => seats[seat][zone].map((card: any) => card.id)
  return { seats, state, copy, enter, cast, answer, find, ids }
}

describe('searches for a card named ...', () => {
  it('finds only a card with that name in the library (Avarax)', () => {
    const game = table()
    game.seats[0].mainDeck.push(game.copy('Grizzly Bears', 'bears'), game.copy('Avarax', 'avarax-2'))
    game.enter('Avarax', 'avarax')
    game.answer({ value: 'yes' })
    expect(game.seats[0].pendingLandcycling?.candidateCardIds).toEqual(['avarax-2'])
    game.find('avarax-2')
    expect(game.ids('handCards')).toEqual(['avarax-2'])
    expect(game.ids('mainDeck')).toEqual(['bears'])
  })

  it('finds up to three cards with that name (Squadron Hawk)', () => {
    const game = table()
    game.seats[0].mainDeck.push(game.copy('Squadron Hawk', 'hawk-2'), game.copy('Forest', 'forest'),
      game.copy('Squadron Hawk', 'hawk-3'))
    game.enter('Squadron Hawk', 'hawk')
    game.answer({ value: 'yes' })
    expect([...game.seats[0].pendingLandcycling.candidateCardIds].sort()).toEqual(['hawk-2', 'hawk-3'])
    game.find('hawk-2')
    game.find('hawk-3')
    expect([...game.ids('handCards')].sort()).toEqual(['hawk-2', 'hawk-3'])
    expect(game.ids('mainDeck')).toEqual(['forest'])
  })
})

describe('searches of your library and/or graveyard for a card named ...', () => {
  it('takes the card from the graveyard without searching or shuffling the library (Vraska\'s Scorn)', () => {
    const game = table()
    game.seats[0].graveyardCards.push(game.copy('Vraska, Scheming Gorgon', 'vraska-gy'), game.copy('Grizzly Bears', 'bears-gy'))
    game.seats[0].mainDeck.push(...['a', 'b', 'c', 'd', 'e', 'f'].map((id) => game.copy('Forest', id)),
      game.copy('Vraska, Scheming Gorgon', 'vraska-lib'))
    game.cast("Vraska's Scorn", 'scorn', { targetSeatId: 2 })
    expect(game.seats[1].lifeTotal).toBe(16)
    const decision = game.state.pendingKeywordChoice?.decision
    expect(decision).toMatchObject({ type: 'chooseObjects', min: 0, max: 1 })
    expect(JSON.stringify(decision)).toContain('vraska-gy')
    expect(JSON.stringify(decision)).not.toContain('bears-gy')
    game.answer({ cardIds: ['vraska-gy'] })
    // Searching the library too would only shuffle it: decline.
    game.answer({ value: 'no' })
    expect(game.ids('handCards')).toEqual(['vraska-gy'])
    expect(game.ids('graveyardCards')).toEqual(['bears-gy', 'scorn'])
    expect(game.ids('mainDeck')).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'vraska-lib'])
    expect(game.seats[0].pendingLandcycling ?? null).toBeNull()
  })

  it('searches the library when no card is taken from the graveyard', () => {
    const game = table()
    game.seats[0].mainDeck.push(game.copy('Forest', 'forest'), game.copy('Vraska, Scheming Gorgon', 'vraska-lib'))
    game.cast("Vraska's Scorn", 'scorn', { targetSeatId: 2 })
    if (game.state.pendingKeywordChoice) game.answer({ cardIds: [] })
    expect(game.seats[0].pendingLandcycling?.candidateCardIds).toEqual(['vraska-lib'])
    game.find('vraska-lib')
    expect(game.ids('handCards')).toEqual(['vraska-lib'])
    expect(game.ids('mainDeck')).toEqual(['forest'])
  })

  it('may search neither zone (Ashiok\'s Forerunner)', () => {
    const game = table()
    game.seats[0].graveyardCards.push(game.copy('Ashiok, Sculptor of Fears', 'ashiok-gy'))
    game.seats[0].mainDeck.push(game.copy('Ashiok, Sculptor of Fears', 'ashiok-lib'))
    game.enter("Ashiok's Forerunner", 'forerunner')
    game.answer({ value: 'yes' })
    game.answer({ cardIds: [] })
    expect(game.seats[0].pendingLandcycling?.optionalSearch).toBe(true)
    game.find(null, true)
    expect(game.ids('handCards')).toEqual([])
    expect(game.ids('graveyardCards')).toEqual(['ashiok-gy'])
    expect(game.ids('mainDeck')).toEqual(['ashiok-lib'])
    expect(game.state.stack).toHaveLength(0)
  })
})
