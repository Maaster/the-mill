import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { dealDamageForRules } from '../server/rules-state/rules-damage.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { destroyPermanentForRules } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SN2: the Zendikons (an Aura that makes the enchanted land a creature and
// returns it to hand when it dies), damage dealt by the enchanted creature
// (Muzzle) and "Attach this Aura to target creature" (Stasis Cell).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Guardian Zendikon', 'Muzzle', 'Stasis Cell', 'Plains', 'Grizzly Bears', 'Hill Giant'])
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
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const characteristics = (card: any) => deriveCardCharacteristics(card, state.continuousEffects, seats, state)
  return { seats, state, copy, resolve, characteristics }
}

describe('Auras on lands and attached sources', () => {
  it('makes the enchanted land a 2/6 Wall and returns it to hand when it dies (Guardian Zendikon)', () => {
    const game = table()
    const plains = game.copy('Plains', 'plains')
    game.seats[0].battlefieldCards.push(plains, { ...game.copy('Guardian Zendikon', 'zendikon'), attachedToCardId: 'plains' })
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const derived = game.characteristics(plains)
    expect(derived).toMatchObject({ power: 2, toughness: 6, colors: ['W'] })
    expect(derived.typeLine).toMatch(/Land Creature/)
    expect(derived.typeLine).toMatch(/Wall/)
    expect(derived.keywords).toContain('Defender')
    const destroyed: any = destroyPermanentForRules(game.seats, game.state, 'plains')
    expect(destroyed?.destination).toBe('graveyard')
    const events = [destroyed.event]
    queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
    game.resolve()
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['plains'])
  })

  it('prevents all damage the enchanted creature would deal (Muzzle)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Hill Giant', 'giant', 2), game.copy('Grizzly Bears', 'free', 2))
    game.seats[0].battlefieldCards.push({ ...game.copy('Muzzle', 'muzzle'), attachedToCardId: 'giant' })
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const hit = (sourceCardId: string) => dealDamageForRules(game.seats, game.state, { sourceCardId, controllerSeatId: 2 },
      { sourceCardId, targetSeatId: 1 }, [], () => 3)
    hit('giant')
    expect(game.seats[0].lifeTotal).toBe(20)
    hit('free')
    expect(game.seats[0].lifeTotal).toBe(17)
  })

  it('moves the Aura to the target creature (Stasis Cell)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'first', 2), game.copy('Hill Giant', 'second', 2))
    game.seats[0].battlefieldCards.push({ ...game.copy('Stasis Cell', 'cell'), attachedToCardId: 'first' })
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'cell', 0, 'second')
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.seats[0].battlefieldCards.find((card: any) => card.id === 'cell').attachedToCardId).toBe('second')
    expect(game.seats[0].manaCounters).toMatchObject({ blue: 8, colorless: 6 })
  })
})
