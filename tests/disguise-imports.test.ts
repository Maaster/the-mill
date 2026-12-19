import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { activateKeywordAbility, castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics, getKeywordValue } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardProfiles } from './support/game-fixtures'

// KT8: "Disguise {cost}" on imported creatures (702.168a): cast face down for
// {3} as a 2/2 with ward {2} and no other abilities, turned face up for its
// disguise cost (the catalog's keyword cost, which the app's catalog carries).
let cards: Map<string, any>

beforeAll(async () => {
  const profiles = await loadCommanderCardProfiles(['Hunted Bonebrute', 'Greenbelt Radical', 'Grizzly Bears'])
  cards = new Map(profiles.map((profile: any) => [profile.name, profile]))
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolveAll = () => {
    for (let guard = 0; state.stack.length > 0; guard += 1) {
      expect(guard).toBeLessThan(10)
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const castFaceDown = (name: string, id: string) => {
    const card = copy(name, id)
    seats[0].handCards.push(card)
    expect(getCardSpellDefinition(card)).toMatchObject({ disguiseCost: expect.any(Object) })
    seats[0].manaCounters.colorless += 3
    const cast: any = castSpell(seats, state, 1, id, getCardSpellDefinition(card) as any, {}, getBattlefieldTriggeredAbilities,
      { disguise: true })
    expect(cast.ok, cast.error).toBe(true)
    expect(seats[0].manaCounters.colorless).toBe(0)
    resolveAll()
    return seats[0].battlefieldCards.find((permanent: any) => permanent.id === id)
  }
  const characteristics = (card: any) => deriveCardCharacteristics(card, state.continuousEffects, seats, state)
  return { seats, state, copy, castFaceDown, characteristics, resolveAll }
}

describe('imported Disguise', () => {
  it('is a 2/2 with ward {2} and no enters trigger face down, and turns face up for {1}{B} (Hunted Bonebrute)', () => {
    const game = table()
    const bonebrute = game.castFaceDown('Hunted Bonebrute', 'bonebrute')
    expect(bonebrute.isDisguisedFaceDown).toBe(true)
    const faceDown: any = game.characteristics(bonebrute)
    expect([faceDown.power, faceDown.toughness]).toEqual([2, 2])
    expect(faceDown.keywords).toContain('Ward')
    expect(getKeywordValue(bonebrute, 'Ward')).toBe(2)
    // Face down it has no "When this creature enters" ability: the opponent gets no Dogs.
    expect(game.seats[1].battlefieldCards).toHaveLength(0)
    // {1}{B} to turn it face up; {1} alone isn't enough.
    game.seats[0].manaCounters.colorless = 2
    expect(activateKeywordAbility(game.seats, game.state, 1, 'bonebrute', 'disguise').ok).toBe(false)
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 1, red: 0, green: 0, colorless: 1 }
    const turned: any = activateKeywordAbility(game.seats, game.state, 1, 'bonebrute', 'disguise')
    expect(turned.ok, turned.error).toBe(true)
    expect(bonebrute.isDisguisedFaceDown).toBeFalsy()
    const faceUp: any = game.characteristics(bonebrute)
    expect([faceUp.power, faceUp.toughness]).toEqual([Number(cards.get('Hunted Bonebrute').power),
      Number(cards.get('Hunted Bonebrute').toughness)])
    expect(faceUp.keywords).toContain('Menace')
    // Turning face up isn't entering: still no Dogs.
    game.resolveAll()
    expect(game.seats[1].battlefieldCards).toHaveLength(0)
  })

  it('turns face up for {5}{G}{G} and its turned-face-up trigger resolves (Greenbelt Radical)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'))
    const radical = game.castFaceDown('Greenbelt Radical', 'radical')
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 2, colorless: 5 }
    const turned: any = activateKeywordAbility(game.seats, game.state, 1, 'radical', 'disguise', undefined,
      getBattlefieldTriggeredAbilities)
    expect(turned.ok, turned.error).toBe(true)
    expect(radical.isDisguisedFaceDown).toBeFalsy()
    expect(game.state.stack).toHaveLength(1)
    game.resolveAll()
    const bears = game.seats[0].battlefieldCards.find((card: any) => card.id === 'bears')
    expect(bears.plusOneCounters).toBe(1)
    expect(game.characteristics(bears).keywords).toContain('Trample')
    expect(radical.plusOneCounters).toBe(1)
  })
})
