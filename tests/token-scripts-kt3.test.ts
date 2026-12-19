import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { activateLandAbility, createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// KT3: imported effects creating the firebending Soldier, the landfall Bird,
// Heartwood and Gold tokens, enchantment creature tokens, and creature tokens
// with "can't block", a landwalk keyword or two keywords in either order.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Fire Nation Attacks', 'Gysahl Greens', 'Hungering Puppetbeast', 'Gild',
    'Rise of Eagles', 'Heroes of the Revel', 'Coral Barrier', 'Grizzly Bears', 'Forest'])
})

const withColor = (color: string): any[] => [...Array(11).fill(undefined), color]

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (name: string, targets: Record<string, unknown> = {}) => {
    const card = copy(name, `spell-${name}`)
    seats[0].handCards.push(card)
    const response: any = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    resolve()
  }
  const trigger = (events: any[]) => {
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    resolve()
  }
  const enter = (name: string, id: string) => {
    seats[0].battlefieldCards.push(copy(name, id))
    trigger([{ type: 'permanent-entered', cardId: id, seatId: 1 }])
  }
  const tokens = (tokenName: string) => seats[0].battlefieldCards.filter((card: any) => card.isToken && card.name === tokenName)
  const characteristics = (card: any) => deriveCardCharacteristics(card, state.continuousEffects ?? [], seats, state)
  return { seats, state, copy, cast, trigger, enter, tokens, characteristics, resolve }
}

describe('token scripts (KT3)', () => {
  it('creates 2/2 red Soldiers with firebending 1 (Fire Nation Attacks)', () => {
    const game = table()
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 4 }
    game.cast('Fire Nation Attacks')
    const soldiers = game.tokens('Soldier')
    expect(soldiers).toHaveLength(2)
    expect(soldiers[0]).toMatchObject({ power: 2, toughness: 2, colors: ['R'], keywordValues: { Firebending: 1 } })
    expect(game.characteristics(soldiers[0]).keywords).toContain('Firebending')
  })

  it('creates a Bird that gets +1/+0 whenever a land you control enters (Gysahl Greens)', () => {
    const game = table()
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 1 }
    game.cast('Gysahl Greens')
    const [bird] = game.tokens('Bird')
    expect(Number(game.characteristics(bird).power)).toBe(2)
    game.enter('Forest', 'forest')
    expect(Number(game.characteristics(bird).power)).toBe(3)
    expect(Number(game.characteristics(bird).toughness)).toBe(2)
  })

  it('creates a Heartwood that taps for {R} or {G} (Hungering Puppetbeast)', () => {
    const game = table()
    game.enter('Hungering Puppetbeast', 'puppetbeast')
    const [heartwood] = game.tokens('Heartwood')
    expect(heartwood).toMatchObject({ type_line: 'Token Artifact — Heartwood' })
    expect(game.characteristics(heartwood).colors).toEqual(['R', 'G'])
    expect((activateLandAbility(game.seats, game.state, 1, heartwood.id, 0, ...withColor('blue')) as any).ok).toBe(false)
    const added: any = activateLandAbility(game.seats, game.state, 1, heartwood.id, 0, ...withColor('green'))
    expect(added.ok, added.error).toBe(true)
    game.resolve()
    expect(game.seats[0].manaCounters.green).toBe(1)
    expect(heartwood.rotation).toBe(90)
  })

  it('creates a Gold token that is sacrificed for one mana of any color (Gild)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2))
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 1, red: 0, green: 0, colorless: 3 }
    game.cast('Gild', { targetCardId: 'bears' })
    expect(game.seats[1].exileCards.map((card: any) => card.id)).toContain('bears')
    const [gold] = game.tokens('Gold')
    const added: any = activateLandAbility(game.seats, game.state, 1, gold.id, 0, ...withColor('blue'))
    expect(added.ok, added.error).toBe(true)
    game.resolve()
    expect(game.seats[0].manaCounters.blue).toBe(1)
    expect(game.tokens('Gold')).toHaveLength(0)
  })

  it('creates enchantment creature tokens (Rise of Eagles)', () => {
    const game = table()
    game.seats[0].manaCounters = { white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 4 }
    game.cast('Rise of Eagles')
    const birds = game.tokens('Bird')
    expect(birds).toHaveLength(2)
    const derived = game.characteristics(birds[0])
    expect(derived.typeLine).toMatch(/^(?:Token )?Enchantment Creature — Bird$/)
    expect(derived.keywords).toContain('Flying')
  })

  it("creates a Satyr that can't block and a Squid with islandwalk (Heroes of the Revel, Coral Barrier)", () => {
    const game = table()
    game.enter('Heroes of the Revel', 'heroes')
    game.enter('Coral Barrier', 'barrier')
    expect(game.characteristics(game.tokens('Satyr')[0]).keywords).toContain("Can't block")
    expect(game.characteristics(game.tokens('Squid')[0]).keywords).toContain('Islandwalk')
  })
})
