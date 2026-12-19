import { beforeAll, describe, expect, it } from 'vitest'
import { getCardSpellDefinition, getCardSpellSummary } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { sacrificePermanentForRules } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Casting costs beyond the mana cost (D3a, server/engine/costs.mjs): "As an
// additional cost to cast this spell, ..." and "..., or ...".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Village Rites', 'Bone Shards', 'Lightning Axe', 'Acceptable Losses',
    'Shared Discovery', 'Withering Boon', 'Thrill of Possibility', 'Grizzly Bears', 'Forest', 'Sol Ring',
    'Blasphemous Act', 'Academy Journeymage', 'Prodigal Sorcerer', 'Fireblast', 'Snuff Out', 'Daze',
    'Bringer of the Green Dawn', 'Mountain', 'Swamp', 'Island', 'Snapback', 'Stalwart Valkyrie', 'Counterspell',
    'Into the Roil', 'Krosan Druid'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  seats[0].battlefieldCards.push(copy('Grizzly Bears', 'bear', 1), copy('Sol Ring', 'ring', 1))
  seats[1].battlefieldCards.push(copy('Grizzly Bears', 'their-bear', 2))
  seats[0].mainDeck.push(copy('Forest', 'library-1', 1), copy('Forest', 'library-2', 1), copy('Forest', 'library-3', 1))
  const spell = (name: string) => {
    const card = copy(name, `spell-${name}`, 1)
    seats[0].handCards.push(card)
    return card
  }
  const cast = (card: any, targets: Record<string, unknown>, costs: Record<string, unknown>) =>
    castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), targets, [], { costs })
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  return { seats, state, copy, spell, cast, ids }
}

describe('additional costs to cast a spell', () => {
  it('sacrifices the chosen creature, and refuses a missing or wrong choice (Village Rites)', () => {
    const game = table()
    const rites = game.spell('Village Rites')
    game.seats[0].manaCounters.black = 1
    expect(game.cast(rites, {}, {}).ok).toBe(false)
    expect(game.cast(rites, {}, { payments: [{ cardIds: ['ring'] }] }).ok).toBe(false)
    expect(game.cast(rites, {}, { payments: [{ cardIds: ['their-bear'] }] }).ok).toBe(false)
    const cast = game.cast(rites, {}, { payments: [{ cardIds: ['bear'] }] })
    expect(cast.ok, cast.error).toBe(true)
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['ring'])
    expect(game.ids(game.seats[0].graveyardCards)).toContain('bear')
    expect(game.state.stack.at(-1).paidCosts).toMatchObject([{ kind: 'sacrifice', cards: [{ id: 'bear', name: 'Grizzly Bears' }] }])
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[0].handCards).toHaveLength(2)
  })

  it('pays the chosen one of "sacrifice a creature or discard a card" (Bone Shards)', () => {
    const game = table()
    game.seats[0].handCards.push(game.copy('Forest', 'hand-forest', 1))
    const shards = game.spell('Bone Shards')
    game.seats[0].manaCounters.black = 1
    expect(game.cast(shards, { targetCardId: 'their-bear' }, { payments: [{ cardIds: ['hand-forest'] }] }).ok).toBe(false)
    const cast = game.cast(shards, { targetCardId: 'their-bear' }, { additionalChoice: 1, payments: [{ cardIds: ['hand-forest'] }] })
    expect(cast.ok, cast.error).toBe(true)
    expect(game.ids(game.seats[0].graveyardCards)).toContain('hand-forest')
    expect(game.ids(game.seats[0].battlefieldCards)).toContain('bear')
  })

  it('adds the chosen mana to the cost (Lightning Axe, "discard a card or pay {5}")', () => {
    const game = table()
    const axe = game.spell('Lightning Axe')
    game.seats[0].manaCounters.red = 1
    expect(game.cast(axe, { targetCardId: 'their-bear' }, { additionalChoice: 1 }).ok).toBe(false)
    game.seats[0].manaCounters.colorless = 5
    const cast = game.cast(axe, { targetCardId: 'their-bear' }, { additionalChoice: 1 })
    expect(cast.ok, cast.error).toBe(true)
    expect(game.seats[0].manaCounters).toMatchObject({ red: 0, colorless: 0 })
  })

  it('discards a card at random, never the spell itself (Acceptable Losses)', () => {
    const game = table()
    game.seats[0].handCards.push(game.copy('Forest', 'hand-forest', 1))
    const losses = game.spell('Acceptable Losses')
    game.seats[0].manaCounters.red = 1
    game.seats[0].manaCounters.colorless = 3
    const cast = game.cast(losses, { targetCardId: 'their-bear' }, {})
    expect(cast.ok, cast.error).toBe(true)
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['hand-forest'])
  })

  it('taps untapped creatures you control (Shared Discovery)', () => {
    const game = table()
    for (const id of ['b2', 'b3', 'b4']) game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', id, 1))
    const discovery = game.spell('Shared Discovery')
    game.seats[0].manaCounters.blue = 1
    expect(game.cast(discovery, {}, { payments: [{ cardIds: ['bear', 'b2', 'b3', 'ring'] }] }).ok).toBe(false)
    const cast = game.cast(discovery, {}, { payments: [{ cardIds: ['bear', 'b2', 'b3', 'b4'] }] })
    expect(cast.ok, cast.error).toBe(true)
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.rotation === 90).map((card: any) => card.id).sort())
      .toEqual(['b2', 'b3', 'b4', 'bear'])
  })

  it('pays life only up to the life total (Withering Boon)', () => {
    const game = table()
    game.state.stack = [{ id: 'creature-spell', kind: 'spell', controllerSeatId: 2, ownerSeatId: 2, sourceCardId: 'x',
      cardSnapshot: { id: 'x', name: 'Bear', type_line: 'Creature — Bear', colors: ['G'], keywords: [] }, instructions: [], targets: [] }]
    const boon = game.spell('Withering Boon')
    game.seats[0].manaCounters.black = 1
    game.seats[0].manaCounters.colorless = 1
    game.seats[0].lifeTotal = 2
    expect(game.cast(boon, { stackObjectId: 'creature-spell' }, {}).ok).toBe(false)
    game.seats[0].lifeTotal = 3
    const cast = game.cast(boon, { stackObjectId: 'creature-spell' }, {})
    expect(cast.ok, cast.error).toBe(true)
    expect(game.seats[0].lifeTotal).toBe(0)
  })

  it('never lets the spell pay its own cost (Thrill of Possibility)', () => {
    const game = table()
    const thrill = game.spell('Thrill of Possibility')
    game.seats[0].manaCounters.red = 1
    game.seats[0].manaCounters.colorless = 1
    expect(game.cast(thrill, {}, { payments: [{ cardIds: [thrill.id] }] }).ok).toBe(false)
  })

  it('describes the costs for the cast dialog', () => {
    const summary = getCardSpellSummary(table().copy('Bone Shards', 'shards', 1))
    expect(summary.additionalCostChoices).toEqual([
      [{ kind: 'sacrifice', count: 1, zone: 'battlefield', label: 'Sacrifice a creature', filter: { types: ['Creature'] } }],
      [{ kind: 'discard', count: 1, zone: 'hand', label: 'Discard a card' }],
    ])
  })
})

describe('"this spell costs {N} less to cast ..."', () => {
  it('costs {1} less for each creature on the battlefield (Blasphemous Act)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'b2', 2))
    // Three creatures: {8}{R} becomes {5}{R}.
    const act = game.spell('Blasphemous Act')
    game.seats[0].manaCounters.red = 1
    game.seats[0].manaCounters.colorless = 4
    expect(game.cast(act, {}, {}).ok).toBe(false)
    game.seats[0].manaCounters.colorless = 5
    const cast = game.cast(act, {}, {})
    expect(cast.ok, cast.error).toBe(true)
    expect(game.seats[0].manaCounters).toMatchObject({ red: 0, colorless: 0 })
  })

  it('costs {1} less only while you control a Wizard (Academy Journeymage)', () => {
    const game = table()
    const journeymage = game.spell('Academy Journeymage')
    game.seats[0].manaCounters.blue = 1
    game.seats[0].manaCounters.colorless = 3
    expect(game.cast(journeymage, {}, {}).ok).toBe(false)
    game.seats[0].battlefieldCards.push(game.copy('Prodigal Sorcerer', 'wizard', 1))
    const cast = game.cast(journeymage, {}, {})
    expect(cast.ok, cast.error).toBe(true)
    expect(game.seats[0].manaCounters).toMatchObject({ blue: 0, colorless: 0 })
  })
})

describe("you may pay ... rather than pay this spell's mana cost", () => {
  it('sacrifices two Mountains instead of paying mana (Fireblast)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Mountain', 'm1', 1), game.copy('Mountain', 'm2', 1))
    const fireblast = game.spell('Fireblast')
    expect(game.cast(fireblast, { targetSeatId: 2 }, { alternative: 0, payments: [{ cardIds: ['m1', 'bear'] }] }).ok).toBe(false)
    const cast = game.cast(fireblast, { targetSeatId: 2 }, { alternative: 0, payments: [{ cardIds: ['m1', 'm2'] }] })
    expect(cast.ok, cast.error).toBe(true)
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(expect.arrayContaining(['m1', 'm2']))
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[1].lifeTotal).toBe(16)
  })

  it('offers the alternative only while its condition holds (Snuff Out)', () => {
    const game = table()
    const snuff = game.spell('Snuff Out')
    expect(game.cast(snuff, { targetCardId: 'their-bear' }, { alternative: 0 })).toMatchObject({ ok: false,
      error: 'That alternative cost is not available.' })
    game.seats[0].battlefieldCards.push(game.copy('Swamp', 'swamp', 1))
    const cast = game.cast(snuff, { targetCardId: 'their-bear' }, { alternative: 0 })
    expect(cast.ok, cast.error).toBe(true)
    expect(game.seats[0].lifeTotal).toBe(16)
  })

  it("returns an Island to its owner's hand instead of paying mana (Daze)", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Island', 'island', 1))
    game.state.stack = [{ id: 'their-spell', kind: 'spell', controllerSeatId: 2, ownerSeatId: 2, sourceCardId: 'x',
      cardSnapshot: { id: 'x', name: 'Bear', type_line: 'Creature — Bear', colors: ['G'], keywords: [] }, instructions: [], targets: [] }]
    const daze = game.spell('Daze')
    const cast = game.cast(daze, { stackObjectId: 'their-spell' }, { alternative: 0, payments: [{ cardIds: ['island'] }] })
    expect(cast.ok, cast.error).toBe(true)
    expect(game.ids(game.seats[0].handCards)).toContain('island')
  })

  it('pays {W}{U}{B}{R}{G} instead of its mana cost (Bringer of the Green Dawn)', () => {
    const game = table()
    const bringer = game.spell('Bringer of the Green Dawn')
    Object.assign(game.seats[0].manaCounters, { white: 1, blue: 1, black: 1, red: 1, green: 1 })
    const cast = game.cast(bringer, {}, { alternative: 0 })
    expect(cast.ok, cast.error).toBe(true)
    expect(game.seats[0].manaCounters).toMatchObject({ white: 0, blue: 0, black: 0, red: 0, green: 0 })
  })
})

describe('alternative costs that exile cards', () => {
  it('exiles another blue card from your hand (Snapback)', () => {
    const game = table()
    game.seats[0].handCards.push(game.copy('Counterspell', 'blue-card', 1), game.copy('Forest', 'green-card', 1))
    const snapback = game.spell('Snapback')
    expect(game.cast(snapback, { targetCardId: 'their-bear' }, { alternative: 0, payments: [{ cardIds: ['green-card'] }] }).ok).toBe(false)
    expect(game.cast(snapback, { targetCardId: 'their-bear' }, { alternative: 0, payments: [{ cardIds: [snapback.id] }] }).ok).toBe(false)
    const cast = game.cast(snapback, { targetCardId: 'their-bear' }, { alternative: 0, payments: [{ cardIds: ['blue-card'] }] })
    expect(cast.ok, cast.error).toBe(true)
    expect(game.ids(game.seats[0].exileCards)).toEqual(['blue-card'])
  })

  it('pays mana and exiles a creature card from your graveyard (Stalwart Valkyrie)', () => {
    const game = table()
    game.seats[0].graveyardCards.push(game.copy('Grizzly Bears', 'dead-bear', 1), game.copy('Forest', 'dead-forest', 1))
    const valkyrie = game.spell('Stalwart Valkyrie')
    Object.assign(game.seats[0].manaCounters, { white: 1, colorless: 1 })
    expect(game.cast(valkyrie, {}, { alternative: 0, payments: [{ cardIds: ['dead-forest'] }] }).ok).toBe(false)
    const cast = game.cast(valkyrie, {}, { alternative: 0, payments: [{ cardIds: ['dead-bear'] }] })
    expect(cast.ok, cast.error).toBe(true)
    expect(game.ids(game.seats[0].exileCards)).toEqual(['dead-bear'])
    expect(game.seats[0].manaCounters).toMatchObject({ white: 0, colorless: 0 })
  })
})

describe('optional costs: kicker', () => {
  it('draws a card only when kicked (Into the Roil)', () => {
    for (const kicked of [false, true]) {
      const game = table()
      const roil = game.spell('Into the Roil')
      Object.assign(game.seats[0].manaCounters, { blue: 2, colorless: 3 })
      const cast = game.cast(roil, { targetCardId: 'their-bear' }, { optional: kicked ? ['kicker'] : [] })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject(kicked ? { blue: 0, colorless: 1 } : { blue: 1, colorless: 2 })
      expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
      expect(game.seats[0].handCards).toHaveLength(kicked ? 1 : 0)
    }
  })

  it('refuses an optional cost the spell does not have', () => {
    const game = table()
    const roil = game.spell('Into the Roil')
    Object.assign(game.seats[0].manaCounters, { blue: 2, colorless: 3 })
    expect(game.cast(roil, { targetCardId: 'their-bear' }, { optional: ['buyback'] }).ok).toBe(false)
  })

  it('triggers "if it was kicked" only for a kicked permanent, and forgets it when it leaves (Krosan Druid)', () => {
    const enterTriggers = (game: ReturnType<typeof table>) => {
      const event = { type: 'permanent-entered', cardId: 'spell-Krosan Druid', seatId: 1 }
      queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))
    }
    for (const kicked of [false, true]) {
      const game = table()
      const druid = game.spell('Krosan Druid')
      Object.assign(game.seats[0].manaCounters, { green: 2, colorless: 7 })
      const cast = game.cast(druid, {}, { optional: kicked ? ['kicker'] : [] })
      expect(cast.ok, cast.error).toBe(true)
      expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
      game.state.stack = []
      enterTriggers(game)
      expect(game.state.stack).toHaveLength(kicked ? 1 : 0)
      if (kicked) {
        expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
        expect(game.seats[0].lifeTotal).toBe(30)
        const permanent = game.seats[0].battlefieldCards.find((card: any) => card.id === 'spell-Krosan Druid')
        sacrificePermanentForRules(game.seats, game.state, permanent.id)
        expect(game.seats[0].graveyardCards.find((card: any) => card.id === permanent.id).paidOptionalCosts).toBeUndefined()
      }
    }
  })
})
