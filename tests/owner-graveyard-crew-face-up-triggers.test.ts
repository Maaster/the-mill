import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { activateKeywordAbility, castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { destroyPermanentForRules } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TT2: "is put into your graveyard from the battlefield" (Zodiac Dragon), "a
// creature is put into an opponent's graveyard from the battlefield" (Grim
// Feast), "a permanent you control is turned face up" (Sumala Sentry, Mastery
// of the Unseen) and "whenever this creature crews a Vehicle" (Veteran Motorist).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Zodiac Dragon', 'Grim Feast', 'Sumala Sentry', 'Mastery of the Unseen',
    'Veteran Motorist', 'Luxurious Locomotive', 'Liege of the Axe', 'Hill Giant', 'Grizzly Bears', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2].map((index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const trigger = (events: any[]) => queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
  const destroy = (cardId: string) => {
    const destroyed: any = destroyPermanentForRules(seats, state, cardId)
    expect(destroyed?.event).toBeTruthy()
    return trigger([destroyed.event])
  }
  const resolveAll = () => {
    for (let guard = 0; state.stack.length > 0 && !state.pendingKeywordChoice; guard += 1) {
      expect(guard).toBeLessThan(10)
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const answer = (seatId: number, value: string) => {
    const answered: any = resolvePendingKeywordChoice(seats, state, seatId, { value })
    expect(answered.ok, answered.error).toBe(true)
  }
  return { seats, state, copy, trigger, destroy, resolveAll, answer }
}

describe('put into your (an opponent\'s) graveyard from the battlefield', () => {
  it('may return itself to your hand when it is put into your graveyard (Zodiac Dragon)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Zodiac Dragon', 'dragon', 1))
    expect(game.destroy('dragon')).toBe(1)
    game.resolveAll()
    game.answer(1, 'yes')
    game.resolveAll()
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['dragon'])
  })

  it("doesn't trigger when it dies under an opponent's control: it goes to its owner's graveyard (Zodiac Dragon)", () => {
    const game = table()
    // Seat 1 owns it; seat 2 controls it.
    game.seats[1].battlefieldCards.push(game.copy('Zodiac Dragon', 'dragon', 1))
    expect(game.destroy('dragon')).toBe(0)
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['dragon'])
  })

  it("gains life equal to the toughness of a creature put into an opponent's graveyard, not yours (Grim Feast)", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grim Feast', 'feast', 1))
    game.seats[1].battlefieldCards.push(game.copy('Hill Giant', 'giant', 2))
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 1))
    expect(game.destroy('bears')).toBe(0)
    expect(game.destroy('giant')).toBe(1)
    game.resolveAll()
    expect(game.seats[0].lifeTotal).toBe(23)
  })
})

describe('a permanent you control is turned face up', () => {
  const castFaceDown = (game: ReturnType<typeof table>, id: string) => {
    const card = game.copy('Liege of the Axe', id, 1)
    game.seats[0].handCards.push(card)
    game.seats[0].manaCounters.colorless = 3
    const cast: any = castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(card) as any, {},
      getBattlefieldTriggeredAbilities, { morph: true })
    expect(cast.ok, cast.error).toBe(true)
    game.resolveAll()
  }
  const turnFaceUp = (game: ReturnType<typeof table>, id: string) => {
    game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 1 }
    const turned: any = activateKeywordAbility(game.seats, game.state, 1, id, 'morph', undefined, getBattlefieldTriggeredAbilities)
    expect(turned.ok, turned.error).toBe(true)
  }

  it('puts a +1/+1 counter on it and on this creature (Sumala Sentry)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Sumala Sentry', 'sentry', 1))
    castFaceDown(game, 'liege')
    turnFaceUp(game, 'liege')
    game.resolveAll()
    const counters = (id: string) => game.seats[0].battlefieldCards.find((card: any) => card.id === id)?.plusOneCounters ?? 0
    expect([counters('liege'), counters('sentry')]).toEqual([1, 1])
    // An opponent's permanent turned face up doesn't trigger it.
    expect(game.trigger([{ type: 'permanent-turned-face-up', cardId: 'other', seatId: 2 }])).toBe(0)
  })

  it('gains 1 life for each creature you control (Mastery of the Unseen)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Mastery of the Unseen', 'mastery', 1),
      game.copy('Grizzly Bears', 'bears', 1))
    castFaceDown(game, 'liege')
    turnFaceUp(game, 'liege')
    game.resolveAll()
    expect(game.seats[0].lifeTotal).toBe(22)
  })
})

describe('whenever this creature crews a Vehicle', () => {
  it('gives the Vehicle it crewed +1/+1 until end of turn (Veteran Motorist)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Veteran Motorist', 'motorist', 1),
      game.copy('Luxurious Locomotive', 'locomotive', 1), game.copy('Luxurious Locomotive', 'other-vehicle', 1),
      game.copy('Grizzly Bears', 'bears', 1))
    const crew = (vehicleId: string, crewId: string) => {
      const crewed: any = activateKeywordAbility(game.seats, game.state, 1, vehicleId, 'crew', undefined, [], [crewId])
      expect(crewed.ok, crewed.error).toBe(true)
      const resolved: any = resolveTopOfStack(game.seats, game.state)
      expect(resolved.ok, resolved.error).toBe(true)
      return game.trigger(resolved.events ?? [])
    }
    // Crewed by another creature: no trigger.
    expect(crew('other-vehicle', 'bears')).toBe(0)
    expect(crew('locomotive', 'motorist')).toBe(1)
    game.resolveAll()
    const stats = (id: string) => {
      const card = game.seats[0].battlefieldCards.find((item: any) => item.id === id)
      const derived: any = deriveCardCharacteristics(card, game.state.continuousEffects, game.seats, game.state)
      return [derived.power, derived.toughness]
    }
    const printed = [Number(cards.get('Luxurious Locomotive').power), Number(cards.get('Luxurious Locomotive').toughness)]
    expect(stats('locomotive')).toEqual([printed[0] + 1, printed[1] + 1])
    expect(stats('other-vehicle')).toEqual(printed)
  })
})
