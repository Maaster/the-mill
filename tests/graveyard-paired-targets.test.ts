import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, getCardSpellSummary } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// GT1: a card in a graveyard as one of a spell's two targets (Lethal
// Protection, Cruel Revival, Aether Helix), and two optional targets (Retrieve,
// Badlands Revival, Explosive Entry, Hostile Takeover): each is chosen as the
// spell is cast (601.2c), may be left unchosen when it says "up to one", and is
// checked again as the spell resolves (608.2b).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Lethal Protection', 'Cruel Revival', 'Aether Helix', 'Retrieve', 'Badlands Revival',
    'Explosive Entry', 'Hostile Takeover', 'Shreds of Sanity', 'Grizzly Bears', 'Hill Giant', 'Gravedigger', 'Sol Ring',
    'Lightning Bolt', 'Divination', 'Island', 'Forest'])
})

function board() {
  const copy = (cardName: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(cardName)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  seats[0].battlefieldCards.push(copy('Grizzly Bears', 'my-bears', 1))
  seats[1].battlefieldCards.push(copy('Hill Giant', 'giant', 2), copy('Sol Ring', 'ring', 2))
  seats[0].graveyardCards.push(copy('Gravedigger', 'digger', 1), copy('Grizzly Bears', 'dead-bears', 1),
    copy('Sol Ring', 'dead-ring', 1), copy('Lightning Bolt', 'bolt', 1), copy('Divination', 'divination', 1),
    copy('Forest', 'forest', 1))
  seats[1].graveyardCards.push(copy('Grizzly Bears', 'their-bears', 2))
  const cast = (spell: string, targets: Record<string, unknown>) => {
    const card = copy(spell, `${spell}-card`, 1)
    seats[0].handCards.push(card)
    return castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, {}) as any
  }
  const resolve = () => { while (state.stack.length) expect(resolveTopOfStack(seats, state).ok).toBe(true) }
  const zoneOf = (id: string) => {
    for (const seat of seats) {
      for (const zone of ['battlefieldCards', 'graveyardCards', 'handCards', 'exileCards']) {
        if (seat[zone].some((entry: any) => entry.id === id)) return `${seat.id}:${zone}`
      }
    }
    return 'none'
  }
  return { seats, state, copy, cast, resolve, zoneOf }
}

describe('a graveyard card as the second target (GT1)', () => {
  it('destroys the creature and returns the chosen creature card (Lethal Protection)', () => {
    const game = board()
    const cast = game.cast('Lethal Protection', { targetCardId: 'giant', secondTargetCardId: 'dead-bears' })
    expect(cast.ok, cast.error).toBe(true)
    expect(game.state.stack[0].targets).toMatchObject([{ cardId: 'giant' }, { cardId: 'dead-bears', zone: 'graveyard' }])
    game.resolve()
    expect(game.zoneOf('giant')).toBe('2:graveyardCards')
    expect(game.zoneOf('dead-bears')).toBe('1:handCards')
  })

  it('may be cast without the graveyard target, and refuses an illegal one', () => {
    const game = board()
    // Not a creature card; not in your graveyard.
    expect(game.cast('Lethal Protection', { targetCardId: 'giant', secondTargetCardId: 'dead-ring' }).ok).toBe(false)
    expect(game.cast('Lethal Protection', { targetCardId: 'giant', secondTargetCardId: 'their-bears' }).ok).toBe(false)
    const cast = game.cast('Lethal Protection', { targetCardId: 'giant' })
    expect(cast.ok, cast.error).toBe(true)
    expect(game.state.stack[0].targets).toHaveLength(1)
    game.resolve()
    expect(game.zoneOf('giant')).toBe('2:graveyardCards')
    expect(game.zoneOf('dead-bears')).toBe('1:graveyardCards')
  })

  it('still returns the card when the creature is gone, and still destroys when the card is gone (608.2b)', () => {
    const game = board()
    expect(game.cast('Lethal Protection', { targetCardId: 'giant', secondTargetCardId: 'dead-bears' }).ok).toBe(true)
    game.seats[1].handCards.push(game.seats[1].battlefieldCards.shift())
    game.resolve()
    expect(game.zoneOf('dead-bears')).toBe('1:handCards')
    const other = board()
    expect(other.cast('Lethal Protection', { targetCardId: 'giant', secondTargetCardId: 'dead-bears' }).ok).toBe(true)
    other.seats[0].exileCards.push(other.seats[0].graveyardCards.splice(1, 1)[0])
    other.resolve()
    expect(other.zoneOf('giant')).toBe('2:graveyardCards')
    expect(other.zoneOf('dead-bears')).toBe('1:exileCards')
  })

  it('returns only a Zombie card and destroys only a non-Zombie (Cruel Revival)', () => {
    const game = board()
    expect(game.cast('Cruel Revival', { targetCardId: 'giant', secondTargetCardId: 'dead-bears' }).ok).toBe(false)
    const cast = game.cast('Cruel Revival', { targetCardId: 'giant', secondTargetCardId: 'digger' })
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    expect(game.zoneOf('giant')).toBe('2:graveyardCards')
    expect(game.zoneOf('digger')).toBe('1:handCards')
  })

  it('needs both targets when neither is optional (Aether Helix)', () => {
    const game = board()
    expect(game.cast('Aether Helix', { targetCardId: 'ring' }).ok).toBe(false)
    expect(game.cast('Aether Helix', { targetCardId: 'ring', secondTargetCardId: 'bolt' }).ok).toBe(false)
    const cast = game.cast('Aether Helix', { targetCardId: 'ring', secondTargetCardId: 'dead-ring' })
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    expect(game.zoneOf('ring')).toBe('2:handCards')
    expect(game.zoneOf('dead-ring')).toBe('1:handCards')
  })

  it('tells the client to list graveyard cards for the second target', () => {
    const game = board()
    const summary = getCardSpellSummary(game.copy('Lethal Protection', 'lethal', 1), game.seats, game.state, 1)
    expect(summary.pairedTargetRequirements).toEqual([{ requireCreature: true },
      { requireCreature: true, requireController: true, optional: true, graveyard: true }])
  })
})

describe('two optional targets (GT1)', () => {
  it('returns both chosen cards, then exiles itself (Retrieve)', () => {
    const game = board()
    const cast = game.cast('Retrieve', { targetCardId: 'dead-bears', secondTargetCardId: 'dead-ring' })
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    expect(game.zoneOf('dead-bears')).toBe('1:handCards')
    expect(game.zoneOf('dead-ring')).toBe('1:handCards')
    expect(game.zoneOf('Retrieve-card')).toBe('1:exileCards')
  })

  it('returns only the second, or nothing, and still exiles itself (Retrieve)', () => {
    const game = board()
    // A creature card isn't a noncreature permanent card.
    expect(game.cast('Retrieve', { secondTargetCardId: 'dead-bears' }).ok).toBe(false)
    const cast = game.cast('Retrieve', { secondTargetCardId: 'dead-ring' })
    expect(cast.ok, cast.error).toBe(true)
    expect(game.state.stack[0].targets).toMatchObject([{ cardId: 'dead-ring' }])
    game.resolve()
    expect(game.zoneOf('dead-ring')).toBe('1:handCards')
    expect(game.zoneOf('dead-bears')).toBe('1:graveyardCards')
    const none = board()
    const empty = none.cast('Retrieve', {})
    expect(empty.ok, empty.error).toBe(true)
    expect(none.state.stack[0].targets).toEqual([])
    none.resolve()
    expect(none.zoneOf('Retrieve-card')).toBe('1:exileCards')
  })

  it('puts the creature card onto the battlefield and the permanent card into your hand (Badlands Revival)', () => {
    const game = board()
    const cast = game.cast('Badlands Revival', { targetCardId: 'dead-bears', secondTargetCardId: 'forest' })
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    expect(game.zoneOf('dead-bears')).toBe('1:battlefieldCards')
    expect(game.zoneOf('forest')).toBe('1:handCards')
  })

  it('destroys up to one artifact and counters up to one creature (Explosive Entry)', () => {
    const game = board()
    const cast = game.cast('Explosive Entry', { targetCardId: 'ring' })
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    expect(game.zoneOf('ring')).toBe('2:graveyardCards')
    const counter = board()
    expect(counter.cast('Explosive Entry', { secondTargetCardId: 'my-bears' }).ok).toBe(true)
    counter.resolve()
    expect(counter.zoneOf('ring')).toBe('2:battlefieldCards')
    expect(counter.seats[0].battlefieldCards[0].plusOneCounters).toBe(1)
  })

  it('deals 3 damage to each creature even with no targets (Hostile Takeover)', () => {
    const game = board()
    const cast = game.cast('Hostile Takeover', {})
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    expect(game.zoneOf('my-bears')).toBe('1:graveyardCards')
    expect(game.zoneOf('giant')).toBe('2:graveyardCards')
    // The giant made 4/4 survives; the bears made 1/1 die. "Other": not the same creature.
    const both = board()
    expect(both.cast('Hostile Takeover', { targetCardId: 'giant', secondTargetCardId: 'giant' }).ok).toBe(false)
    expect(both.cast('Hostile Takeover', { targetCardId: 'my-bears', secondTargetCardId: 'giant' }).ok).toBe(true)
    both.resolve()
    expect(both.zoneOf('my-bears')).toBe('1:graveyardCards')
    expect(both.zoneOf('giant')).toBe('2:battlefieldCards')
  })

  it('takes an instant card and a sorcery card as its two targets (Shreds of Sanity)', () => {
    const game = board()
    const cast = game.cast('Shreds of Sanity', { targetCardId: 'bolt', secondTargetCardId: 'divination' })
    expect(cast.ok, cast.error).toBe(true)
    expect(game.cast('Shreds of Sanity', { targetCardId: 'divination' }).ok).toBe(false)
  })

  it('tells the client both targets are optional graveyard targets (Retrieve)', () => {
    const game = board()
    const summary = getCardSpellSummary(game.copy('Retrieve', 'retrieve', 1), game.seats, game.state, 1)
    expect(summary.pairedTargetRequirements.map((target: any) => [target.optional, target.graveyard]))
      .toEqual([[true, true], [true, true]])
  })
})
