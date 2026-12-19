import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// B2A: counts of cards in graveyards, libraries, exile and several zones at
// once (zone-count quantities), checked by number.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Kindle', 'Lucid Dreams', 'Body of Research', 'Beacon Bolt', "Ghoulcaller's Harvest",
    'Moon-Vigil Adherents', 'Grizzly Bears', 'Island', 'Lightning Bolt', 'Divination', 'Sol Ring', 'Llanowar Elves',
    'Rancor', 'Craw Wurm'])
})

function table(pool: Record<string, number> = {}) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4, 5, 6, 7, 8].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  seats[0].manaCounters = { ...seats[0].manaCounters, ...pool }
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (zone: string, seatIndex: number, ...names: string[]) => names.forEach((name, index) =>
    seats[seatIndex][zone].push(copy(name, `${zone}-${seatIndex}-${index}`, seatIndex + 1)))
  const cast = (name: string, id: string, targets: any = {}) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities) as any
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
  }
  return { seats, state, copy, put, cast }
}

describe('zone counts', () => {
  it('deals 2 plus the cards named Kindle in all graveyards (Kindle)', () => {
    const game = table({ red: 1, colorless: 1 })
    game.put('graveyardCards', 0, 'Kindle', 'Lightning Bolt')
    game.put('graveyardCards', 1, 'Kindle', 'Kindle', 'Island')
    game.cast('Kindle', 'kindle', { targetSeatId: 2 })
    expect(game.seats[1].lifeTotal).toBe(15)
  })

  it('draws one card per card type among cards in your graveyard (Lucid Dreams)', () => {
    const game = table({ blue: 2, colorless: 3 })
    // Land, instant, sorcery and artifact; two instants count once; the
    // opponent's creature card doesn't count.
    game.put('graveyardCards', 0, 'Island', 'Lightning Bolt', 'Kindle', 'Divination', 'Sol Ring')
    game.put('graveyardCards', 1, 'Grizzly Bears')
    game.cast('Lucid Dreams', 'dreams')
    expect(game.seats[0].handCards).toHaveLength(4)
  })

  it('puts a +1/+1 counter on the Fractal for each card in your library (Body of Research)', () => {
    const game = table({ green: 3, blue: 3 })
    game.cast('Body of Research', 'research')
    const fractal = game.seats[0].battlefieldCards.find((entry: any) => entry.name === 'Fractal')
    expect(getCounterAmount(fractal, '+1/+1')).toBe(8)
  })

  it('counts instant and sorcery cards you own in exile and in your graveyard (Beacon Bolt)', () => {
    const game = table({ blue: 1, red: 1, colorless: 1 })
    game.put('graveyardCards', 0, 'Lightning Bolt', 'Grizzly Bears')
    game.put('exileCards', 0, 'Divination', 'Kindle', 'Island')
    // An opponent's instant in exile is not yours.
    game.put('exileCards', 1, 'Lightning Bolt')
    const target = game.copy('Craw Wurm', 'wurm', 2)
    game.seats[1].battlefieldCards.push(target)
    game.cast('Beacon Bolt', 'beacon', { targetCardId: 'wurm' })
    expect(game.seats[1].battlefieldCards.find((entry: any) => entry.id === 'wurm')?.damageMarked).toBe(3)
  })

  it('creates half the creature cards in your graveyard, rounded up, in tokens (Ghoulcaller\'s Harvest)', () => {
    const game = table({ black: 1, green: 1 })
    game.put('graveyardCards', 0, 'Grizzly Bears', 'Grizzly Bears', 'Llanowar Elves', 'Island')
    game.cast("Ghoulcaller's Harvest", 'harvest')
    expect(game.seats[0].battlefieldCards.filter((entry: any) => entry.name === 'Zombie')).toHaveLength(2)
  })

  it('gets +1/+1 for each creature you control and each creature card in your graveyard (Moon-Vigil Adherents)', () => {
    const game = table()
    const adherents = game.copy('Moon-Vigil Adherents', 'adherents')
    game.seats[0].battlefieldCards.push(adherents, game.copy('Grizzly Bears', 'bears'), game.copy('Rancor', 'rancor'))
    game.put('graveyardCards', 0, 'Llanowar Elves', 'Island')
    game.put('graveyardCards', 1, 'Grizzly Bears')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const derived = deriveCardCharacteristics(adherents, game.state.continuousEffects, game.seats, game.state)
    // Two creatures on the battlefield (itself and the Bears) and one creature card in your graveyard.
    expect([derived.power, derived.toughness]).toEqual([3, 3])
  })
})
