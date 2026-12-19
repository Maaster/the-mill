import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CR1: a step repeated for each object ("for each land", "each creature",
// "for each permanent destroyed this way") with "its controller" / "that
// player" in it, and more steps repeated for each player ("each player draws a
// card for each ...", "each player creates a token for each ...").
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Rampage of the Clans', 'Rakdos Charm', 'Stench of Evil', 'Cleansing',
    'Waiting in the Weeds', "Nature's Resurgence", 'Stern Judge', 'Stampede Surfer', 'Sol Ring', 'Pacifism',
    'Grizzly Bears', 'Hill Giant', 'Plains', 'Forest', 'Swamp', 'Island'])
})

function table(players = 2) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = Array.from({ length: players }, (_, index) => index + 1).map((id) => ({ id, resumeToken: `seat-${id}`,
    lifeTotal: 20, occupied: true, handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seatId: number, name: string, id: string) => {
    const permanent = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const cast = (name: string, options: Record<string, unknown> = {}) => {
    const spell = copy(name, 'spell', 1)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {}, [], options)
    expect(response.ok, response.error).toBe(true)
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const answer = (seatId: number, choice: Record<string, unknown>) => {
    expect(state.pendingKeywordChoice?.decision?.chooserSeatId).toBe(seatId)
    const response: any = resolvePendingKeywordChoice(seats, state, seatId, choice)
    expect(response.ok, response.error).toBe(true)
  }
  const tokens = (seatId: number) => seats[seatId - 1].battlefieldCards.filter((card: any) => card.isToken).map((card: any) => card.name)
  const ids = (seatId: number) => seats[seatId - 1].battlefieldCards.map((card: any) => card.id)
  return { seats, state, put, cast, answer, tokens, ids }
}

describe('a step repeated for each object', () => {
  it("gives each destroyed permanent's controller a Centaur (Rampage of the Clans)", () => {
    const game = table()
    game.put(1, 'Sol Ring', 'ring')
    game.put(2, 'Sol Ring', 'their-ring')
    game.put(2, 'Pacifism', 'their-pacifism')
    game.put(2, 'Grizzly Bears', 'bears')
    game.cast('Rampage of the Clans')
    expect(game.ids(1)).not.toContain('ring')
    expect(game.ids(2)).toEqual(expect.arrayContaining(['bears']))
    expect(game.tokens(1)).toEqual(['Centaur'])
    expect(game.tokens(2)).toEqual(['Centaur', 'Centaur'])
  })

  it('has each creature deal 1 damage to its controller (Rakdos Charm)', () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'bears')
    game.put(2, 'Grizzly Bears', 'their-bears')
    game.put(2, 'Hill Giant', 'giant')
    game.cast('Rakdos Charm', { modeIndexes: [2], modeTargets: {} })
    expect(game.seats.map((seat) => seat.lifeTotal)).toEqual([19, 18])
  })

  it("deals 1 damage to each destroyed Plains' controller unless they pay {2} (Stench of Evil)", () => {
    const game = table()
    game.put(1, 'Plains', 'plains')
    game.put(2, 'Plains', 'their-plains-1')
    game.put(2, 'Plains', 'their-plains-2')
    game.put(2, 'Forest', 'forest')
    game.cast('Stench of Evil')
    // Each land's controller in turn: you decline, the opponent pays for one land only.
    game.answer(1, { value: 'decline' })
    game.answer(2, { value: 'pay' })
    game.answer(2, { value: 'decline' })
    expect(game.ids(2)).toEqual(['forest'])
    expect(game.seats.map((seat) => seat.lifeTotal)).toEqual([19, 19])
  })

  it('destroys each land unless a player pays 1 life, asking in turn order (Cleansing)', () => {
    const game = table()
    game.put(1, 'Plains', 'plains')
    game.put(2, 'Forest', 'forest')
    game.cast('Cleansing')
    // The Plains: you decline, the opponent pays. The Forest: you pay; the opponent isn't asked.
    game.answer(1, { value: 'no' })
    game.answer(2, { value: 'yes' })
    game.answer(1, { value: 'yes' })
    expect(game.state.pendingKeywordChoice).toBeFalsy()
    expect(game.ids(1)).toEqual(['plains'])
    expect(game.ids(2)).toEqual(['forest'])
    expect(game.seats.map((seat) => seat.lifeTotal)).toEqual([19, 19])

    const unpaid = table()
    unpaid.put(2, 'Forest', 'forest')
    unpaid.cast('Cleansing')
    unpaid.answer(1, { value: 'no' })
    unpaid.answer(2, { value: 'no' })
    expect(unpaid.ids(2)).toEqual([])
  })
})

describe('more steps repeated for each player', () => {
  it('creates Cats for each untapped Forest each player controls (Waiting in the Weeds)', () => {
    const game = table()
    game.put(1, 'Forest', 'forest-1')
    game.put(2, 'Forest', 'their-forest-1')
    game.put(2, 'Forest', 'their-forest-2').rotation = 90
    game.put(2, 'Forest', 'their-forest-3')
    game.cast('Waiting in the Weeds')
    expect(game.tokens(1)).toEqual(['Cat'])
    expect(game.tokens(2)).toEqual(['Cat', 'Cat'])
  })

  it("draws for each creature card in each player's own graveyard (Nature's Resurgence)", () => {
    const game = table()
    const dead = (seatId: number, name: string, id: string) => game.seats[seatId - 1].graveyardCards.push({
      ...structuredClone(cards.get(name)), id, ownerSeatId: seatId })
    dead(1, 'Grizzly Bears', 'dead-1')
    dead(2, 'Grizzly Bears', 'dead-2')
    dead(2, 'Hill Giant', 'dead-3')
    dead(2, 'Forest', 'dead-land')
    game.cast("Nature's Resurgence")
    expect(game.seats.map((seat) => seat.handCards.length)).toEqual([1, 2])
  })

  it('makes each player lose 1 life for each Swamp they control (Stern Judge)', () => {
    const game = table()
    game.put(1, 'Stern Judge', 'judge')
    game.put(1, 'Swamp', 'swamp')
    game.put(2, 'Swamp', 'their-swamp-1')
    game.put(2, 'Swamp', 'their-swamp-2')
    const response: any = activateLandAbility(game.seats, game.state, 1, 'judge', 0)
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats.map((seat) => seat.lifeTotal)).toEqual([19, 18])
  })

  it('creates a Boar tapped and attacking each opponent (Stampede Surfer)', () => {
    const game = table(3)
    game.state.step = 'declareAttackers'
    game.put(1, 'Stampede Surfer', 'surfer')
    const events = [{ type: 'creature-attacks', cardId: 'surfer', seatId: 1, defenderSeatId: 2 }]
    expect(queueTriggeredAbilities(game.seats, game.state, events,
      getBattlefieldTriggeredAbilities(game.seats, events, game.state))).toBe(1)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    const boars = game.seats[0].battlefieldCards.filter((card: any) => card.isToken)
    expect(boars.map((card: any) => card.name)).toEqual(['Boar', 'Boar'])
    expect(boars.every((card: any) => card.rotation === 90)).toBe(true)
    expect(game.state.attackers.filter((attack: any) => boars.some((boar: any) => boar.id === attack.cardId))
      .map((attack: any) => attack.defenderSeatId).sort()).toEqual([2, 3])
  })
})
