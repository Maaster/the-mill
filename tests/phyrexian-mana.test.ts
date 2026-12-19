import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, deriveCardCharacteristics } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// KC1: Phyrexian mana symbols ({G/P}, 107.4f) in imported cards' mana costs
// and activation costs: each is paid with one mana of its color or 2 life.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Dismember', 'Mutagenic Growth', 'Vault Skirge', 'Immolating Souleater',
    'Mite Overseer', 'Grizzly Bears'])
})

function table(mana: Record<string, number>) {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...(id === 1 ? mana : {}) } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seatIndex: number, name: string, id: string) => {
    const card = copy(name, id, seatIndex + 1)
    seats[seatIndex].battlefieldCards.push(card)
    return card
  }
  const cast = (name: string, targets: Record<string, unknown> = {}, choices: Record<string, unknown> = {}) => {
    const spell = copy(name, `spell-${name}`, 1)
    seats[0].handCards.push(spell)
    return castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities, choices)
  }
  const activate = (cardId: string, hybridManaPayments: string[]) => {
    const args: any[] = new Array(25).fill(undefined)
    args[13] = hybridManaPayments
    return activateLandAbility(seats, state, 1, cardId, 0, ...args)
  }
  const resolve = () => {
    const resolved = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const power = (card: any) => deriveCardCharacteristics(card, state.continuousEffects, seats, state).power
  return { seats, state, put, cast, activate, resolve, power }
}

describe('Phyrexian mana in an imported spell\'s mana cost', () => {
  it('pays both {B/P} with 4 life (Dismember)', () => {
    const game = table({ colorless: 1 })
    game.put(1, 'Grizzly Bears', 'bear')
    // Without the life payment, {B}{B} is missing.
    expect(game.cast('Dismember', { targetCardId: 'bear' }).ok).toBe(false)
    const cast = game.cast('Dismember', { targetCardId: 'bear' }, { phyrexianLifePayments: { black: 2 } })
    expect(cast.ok, cast.error).toBe(true)
    expect(game.seats[0].lifeTotal).toBe(16)
    expect(game.seats[0].manaCounters.colorless).toBe(0)
    game.resolve()
    // -5/-5 leaves the 2/2 with 0 toughness: it dies.
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['bear'])
  })

  it('pays {G/P} with green mana instead (Mutagenic Growth)', () => {
    const game = table({ green: 1 })
    const bear = game.put(0, 'Grizzly Bears', 'bear')
    const cast = game.cast('Mutagenic Growth', { targetCardId: 'bear' })
    expect(cast.ok, cast.error).toBe(true)
    expect(game.seats[0].lifeTotal).toBe(20)
    expect(game.seats[0].manaCounters.green).toBe(0)
    game.resolve()
    expect(game.power(bear)).toBe(4)
  })

  it('casts a creature paying {B/P} with 2 life (Vault Skirge)', () => {
    const game = table({ colorless: 1 })
    // Only Phyrexian symbols may be paid with life: two black are too many.
    expect(game.cast('Vault Skirge', {}, { phyrexianLifePayments: { black: 2 } }).ok).toBe(false)
    const cast = game.cast('Vault Skirge', {}, { phyrexianLifePayments: { black: 1 } })
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    expect(game.seats[0].lifeTotal).toBe(18)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.name)).toEqual(['Vault Skirge'])
  })
})

describe('Phyrexian mana in an imported activation cost', () => {
  it('pays {R/P} with red mana or 2 life, never another color (Immolating Souleater)', () => {
    const game = table({ red: 1, blue: 1 })
    const souleater = game.put(0, 'Immolating Souleater', 'souleater')
    expect(game.activate('souleater', ['blue']).ok).toBe(false)
    const first = game.activate('souleater', ['red'])
    expect(first.ok, first.error).toBe(true)
    game.resolve()
    const second = game.activate('souleater', ['life'])
    expect(second.ok, second.error).toBe(true)
    game.resolve()
    expect(game.seats[0].manaCounters).toMatchObject({ red: 0, blue: 1 })
    expect(game.seats[0].lifeTotal).toBe(18)
    expect(game.power(souleater)).toBe(3)
  })

  it('pays {3}{W/P} with three mana and 2 life (Mite Overseer)', () => {
    const game = table({ colorless: 3 })
    game.put(0, 'Mite Overseer', 'overseer')
    const activated = game.activate('overseer', ['life'])
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.seats[0].lifeTotal).toBe(18)
    const mite = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Phyrexian Mite')
    expect(mite).toBeDefined()
  })
})
