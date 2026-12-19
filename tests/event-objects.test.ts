import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Objects and players of the trigger event in a follow-up step (R5): the
// entering creature, the creature that dealt damage, the permanent dealt
// damage and its controller, and "that player sacrifices".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Ogre Battledriver', 'Necropolis Regent', 'Rakish Heir', 'Rite of Passage',
    'Bellowing Fiend', 'Flayed Nim', 'Demon of Loathing', 'Grizzly Bears', 'Vampire Nighthawk', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'combatDamage',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const put = (seatId: number, name: string, id: string) => {
    const card = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(card)
    return card
  }
  const fire = (events: any[]) => {
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    while (state.stack.length && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  // A combat damage event as combat damage reports it.
  const combatDamage = (sourceCardId: string, sourceSeatId: number, target: { seatId?: number, cardId?: string, controller?: number },
    amount: number) => ({ type: 'damage-dealt', sourceCardId, sourceControllerSeatId: sourceSeatId, amount, combatDamage: true,
    sourceIsCreature: true, ...(target.cardId
      ? { targetCardId: target.cardId, targetIsCreature: true, targetControllerSeatId: target.controller }
      : { targetSeatId: target.seatId, targetIsCreature: false }) })
  const lives = () => seats.map((seat: any) => seat.lifeTotal)
  return { seats, state, put, fire, combatDamage, lives }
}

describe('objects and players of the trigger event', () => {
  it('the creature that entered gets +2/+0 and haste (Ogre Battledriver)', () => {
    const game = table()
    game.put(1, 'Ogre Battledriver', 'ogre')
    game.state.step = 'precombatMain'
    const card = { ...structuredClone(cards.get('Grizzly Bears')), id: 'bear', ownerSeatId: 1, rotation: 0, damageMarked: 0 }
    game.seats[0].handCards.push(card)
    const definitions = () => getBattlefieldTriggeredAbilities(game.seats, [], game.state)
    expect(castSpell(game.seats, game.state, 1, 'bear', getCardSpellDefinition(card), {}, definitions(), {}).ok).toBe(true)
    while (game.state.stack.length) expect(resolveTopOfStack(game.seats, game.state, definitions()).ok).toBe(true)
    const bear = game.seats[0].battlefieldCards.find((entry: any) => entry.id === 'bear')
    const view = deriveCardCharacteristics(bear, game.state.continuousEffects ?? [], game.seats, game.state)
    expect(view.power).toBe(4)
    expect(view.keywords).toContain('Haste')
    // The Ogre itself is unchanged.
    expect(deriveCardCharacteristics(game.seats[0].battlefieldCards[0], game.state.continuousEffects ?? [], game.seats, game.state)
      .keywords).not.toContain('Haste')
  })

  it('the creature that dealt combat damage gets that many +1/+1 counters (Necropolis Regent)', () => {
    const game = table()
    game.put(1, 'Necropolis Regent', 'regent')
    const nighthawk = game.put(1, 'Vampire Nighthawk', 'nighthawk')
    game.fire([game.combatDamage('nighthawk', 1, { seatId: 2 }, 2)])
    expect(nighthawk.plusOneCounters).toBe(2)
  })

  it('the Vampire that dealt combat damage gets a +1/+1 counter (Rakish Heir)', () => {
    const game = table()
    game.put(1, 'Rakish Heir', 'heir')
    const nighthawk = game.put(1, 'Vampire Nighthawk', 'nighthawk')
    const bear = game.put(1, 'Grizzly Bears', 'bear')
    game.fire([game.combatDamage('nighthawk', 1, { seatId: 2 }, 2), game.combatDamage('bear', 1, { seatId: 2 }, 2)])
    expect(nighthawk.plusOneCounters).toBe(1)
    expect(bear.plusOneCounters ?? 0).toBe(0)
  })

  it('the creature you control that was dealt damage gets a +1/+1 counter (Rite of Passage)', () => {
    const game = table()
    game.put(1, 'Rite of Passage', 'rite')
    const bear = game.put(1, 'Grizzly Bears', 'bear')
    game.fire([{ type: 'damage-dealt', sourceCardId: 'shock', sourceControllerSeatId: 2, amount: 1, targetCardId: 'bear',
      targetIsCreature: true, targetControllerSeatId: 1, sourceIsCreature: false }])
    expect(bear.plusOneCounters).toBe(1)
  })

  it("deals 3 damage to the damaged creature's controller and 3 to you (Bellowing Fiend)", () => {
    const game = table()
    game.put(1, 'Bellowing Fiend', 'fiend')
    game.put(3, 'Grizzly Bears', 'bear')
    game.fire([game.combatDamage('fiend', 1, { cardId: 'bear', controller: 3 }, 3)])
    expect(game.lives()).toEqual([17, 20, 17])
  })

  it("the damaged creature's controller loses that much life (Flayed Nim)", () => {
    const game = table()
    game.put(1, 'Flayed Nim', 'nim')
    game.put(2, 'Grizzly Bears', 'bear')
    game.fire([game.combatDamage('nim', 1, { cardId: 'bear', controller: 2 }, 2)])
    expect(game.lives()).toEqual([20, 18, 20])
  })

  it('the player it dealt combat damage to sacrifices a creature of their choice (Demon of Loathing)', () => {
    const game = table()
    game.put(1, 'Demon of Loathing', 'demon')
    game.put(2, 'Grizzly Bears', 'bear')
    game.put(2, 'Vampire Nighthawk', 'nighthawk')
    game.fire([game.combatDamage('demon', 1, { seatId: 2 }, 7)])
    expect(game.state.pendingKeywordChoice?.chooserSeatId).toBe(2)
    expect(resolvePendingKeywordChoice(game.seats, game.state, 2, { cardIds: ['bear'] }).ok).toBe(true)
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['bear'])
    expect(game.seats[1].battlefieldCards.map((card: any) => card.id)).toEqual(['nighthawk'])
  })
})
