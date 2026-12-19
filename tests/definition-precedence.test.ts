import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Cards whose native stored definition replaces an earlier legacy definition of
// the same kind (Q4).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Sustenance', 'Civic Guildmage', 'Disciple of Tevesh Szat', 'Grizzly Bears', 'Forest'])
})

function table(name: string) {
  const copy = (cardName: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(cardName)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const source = copy(name, 'source', 1)
  const bear = copy('Grizzly Bears', 'bear', 1)
  seats[0].battlefieldCards.push(source, bear)
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const resolve = () => {
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const stats = (card: any) => {
    const derived = deriveCardCharacteristics(card, state.continuousEffects ?? [], seats, state)
    return [derived.power, derived.toughness]
  }
  return { seats, state, source, bear, copy, resolve, stats }
}

describe('stored card regressions (Sustenance, Civic Guildmage, Disciple of Tevesh Szat)', () => {
  it('needs a land to sacrifice (Sustenance; the legacy definition had no such cost)', () => {
    const game = table('Sustenance')
    const forest = game.copy('Forest', 'forest', 1)
    game.seats[0].battlefieldCards.push(forest)
    expect(activateLandAbility(game.seats, game.state, 1, 'source', 0, 'bear').ok).toBe(false)
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'source', 0, 'bear', undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, ['forest'])
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['forest'])
    expect(game.seats[0].battlefieldCards).toContain(game.source)
    expect(game.stats(game.bear)).toEqual([3, 3])
  })

  it('has its second ability: put a creature you control on top of its library (Civic Guildmage)', () => {
    const game = table('Civic Guildmage')
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'source', 1, 'bear')
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.seats[0].mainDeck.at(-1)?.id ?? game.seats[0].mainDeck[0]?.id).toBe('bear')
  })

  it('sacrifices itself for -6/-6 (Disciple of Tevesh Szat)', () => {
    const game = table('Disciple of Tevesh Szat')
    const victim = game.copy('Grizzly Bears', 'victim', 2)
    game.seats[1].battlefieldCards.push(victim)
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'source', 1, 'victim')
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.seats[0].battlefieldCards).not.toContain(game.source)
    expect(game.seats[1].battlefieldCards).not.toContain(victim)
  })
})
