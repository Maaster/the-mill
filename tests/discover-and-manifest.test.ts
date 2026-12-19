import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// LR3: discover N and discover X (701.57), and manifesting the top cards of a
// library (701.40a).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Primordial Gnawer', 'Dinosaur Egg', 'Murder', 'Fierce Invocation', 'Reality Shift',
    'Ethereal Ambush', 'Grizzly Bears', 'Hill Giant', 'Forest'])
})

function table(library: string[], theirLibrary: string[] = []) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    // The last card is the top of the library.
    mainDeck: (id === 1 ? library : theirLibrary).map((name, index) => copy(name, `library-${id}-${index}`, id)).reverse(),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const cast = (name: string, targets: any = {}, choices: any = {}) => {
    const spell = copy(name, `spell-${name}`)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities, choices)
    expect(response.ok, response.error).toBe(true)
    resolve()
  }
  const put = (name: string, id: string, seatIndex = 0) => {
    const card = copy(name, id, seatIndex + 1)
    seats[seatIndex].battlefieldCards.push(card)
    return card
  }
  const answer = (value: string) => {
    const response: any = resolvePendingKeywordChoice(seats, state, 1, { value })
    expect(response.ok, response.error).toBe(true)
  }
  const faceDown = (seatIndex = 0) => seats[seatIndex].battlefieldCards.filter((card: any) => card.isManifestedFaceDown)
  const characteristics = (card: any) => deriveCardCharacteristics(card, state.continuousEffects, seats, state)
  return { seats, state, copy, put, cast, resolve, answer, faceDown, characteristics }
}

describe('discover', () => {
  it('exiles until a nonland card with mana value 3 or less, the rest to the bottom (Primordial Gnawer)', () => {
    const game = table(['Forest', 'Hill Giant', 'Grizzly Bears', 'Forest'])
    game.put('Primordial Gnawer', 'gnawer')
    game.cast('Murder', { targetCardId: 'gnawer' })
    expect(game.state.stack).toHaveLength(1)
    game.resolve()
    expect(game.seats[0].pendingDiscover?.card.id).toBe('library-1-2')
    // The Forest and Hill Giant above it went to the bottom; the last Forest is on top.
    expect(game.seats[0].mainDeck.map((card: any) => card.id).sort()).toEqual(['library-1-0', 'library-1-1', 'library-1-3'])
    expect(game.seats[0].mainDeck.at(-1).id).toBe('library-1-3')
  })

  it("discovers X for the creature's toughness as it last existed (Dinosaur Egg)", () => {
    const run = (counters: number) => {
      const game = table(['Hill Giant', 'Grizzly Bears'])
      const egg = game.put('Dinosaur Egg', 'egg')
      if (counters) egg.plusOneCounters = counters
      game.cast('Murder', { targetCardId: 'egg' })
      game.resolve()
      game.answer('yes')
      return game.seats[0].pendingDiscover?.card.name
    }
    // 0/3: Hill Giant (mana value 4) is passed over; with a +1/+1 counter, toughness 4 finds it.
    expect(run(0)).toBe('Grizzly Bears')
    expect(run(1)).toBe('Hill Giant')
  })
})

describe('manifest', () => {
  it('manifests the top card, then puts two +1/+1 counters on it (Fierce Invocation)', () => {
    const game = table(['Hill Giant', 'Forest'])
    game.cast('Fierce Invocation')
    const [manifested] = game.faceDown()
    expect(manifested.id).toBe('library-1-0')
    const result = game.characteristics(manifested)
    expect([result.power, result.toughness]).toEqual([4, 4])
    expect(game.seats[0].mainDeck.map((card: any) => card.id)).toEqual(['library-1-1'])
  })

  it('manifests the top two cards (Ethereal Ambush)', () => {
    const game = table(['Forest', 'Hill Giant', 'Grizzly Bears'])
    game.cast('Ethereal Ambush')
    expect(game.faceDown().map((card: any) => card.id)).toEqual(['library-1-0', 'library-1-1'])
    expect(game.faceDown().every((card: any) => {
      const result = game.characteristics(card)
      return result.power === 2 && result.toughness === 2
    })).toBe(true)
  })

  it("has the exiled creature's controller manifest from their own library (Reality Shift)", () => {
    const game = table(['Forest'], ['Hill Giant', 'Grizzly Bears'])
    game.put('Grizzly Bears', 'theirs', 1)
    game.cast('Reality Shift', { targetCardId: 'theirs' })
    expect(game.seats[1].exileCards.map((card: any) => card.id)).toEqual(['theirs'])
    expect(game.faceDown(1).map((card: any) => card.id)).toEqual(['library-2-0'])
    expect(game.faceDown(0)).toEqual([])
  })
})
