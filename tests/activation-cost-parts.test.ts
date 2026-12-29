import { beforeAll, describe, expect, it } from 'vitest'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activationCostCandidates, costPartStep } from '../src/features/spell-cast-choices.ts'
import { loadCommanderCardMap } from './support/game-fixtures'

// Imported activated abilities paying shared cost parts (D3e,
// server/engine/costs.mjs): "Sacrifice a Goblin", "Tap two untapped creatures
// you control", "Exile two cards from your graveyard", "Discard a card at
// random", "Return a Forest you control to its owner's hand".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Siege-Gang Commander', 'Bartolomé del Presidio', 'Tradewind Rider',
    'Grim Lavamancer', 'Amok', 'Fauna Shaman', 'Quirion Ranger', 'Wirewood Symbiote', 'Ghoulsteed',
    'Sandstone Deadfall', 'Aeolipile', 'Grizzly Bears', 'Llanowar Elves', 'Goblin Piker', 'Forest', 'Mountain', 'Sol Ring'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  seats[1].battlefieldCards.push(copy('Grizzly Bears', 'their-bear', 2))
  const put = (zone: 'battlefieldCards' | 'handCards' | 'graveyardCards', name: string, id: string) => {
    const card = copy(name, id)
    seats[0][zone].push(card)
    return card
  }
  const activate = (cardId: string, options: { index?: number, targetCardId?: string, targetSeatId?: number,
    costPayments?: { cardIds: string[] }[] } = {}) => activateLandAbility(seats, state, 1, cardId, options.index ?? 0,
    options.targetCardId, undefined, options.targetSeatId, undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, options.costPayments)
  const resolve = () => {
    const resolved = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  return { seats, state, put, activate, resolve, ids }
}

describe('sacrifice costs of activated abilities', () => {
  it('sacrifices the chosen Goblin, which may be the source itself (Siege-Gang Commander)', () => {
    const game = table()
    game.put('battlefieldCards', 'Siege-Gang Commander', 'siege')
    game.put('battlefieldCards', 'Grizzly Bears', 'bear')
    game.seats[0].manaCounters.red = 2
    game.seats[0].manaCounters.colorless = 2
    expect(game.activate('siege', { targetSeatId: 2 }).ok).toBe(false)
    expect(game.activate('siege', { targetSeatId: 2, costPayments: [{ cardIds: ['bear'] }] }).ok).toBe(false)
    expect(game.activate('siege', { targetSeatId: 2, costPayments: [{ cardIds: ['their-bear'] }] }).ok).toBe(false)
    expect(game.state.stack).toHaveLength(0)
    const activated = game.activate('siege', { targetSeatId: 2, costPayments: [{ cardIds: ['siege'] }] })
    expect(activated.ok, activated.error).toBe(true)
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['siege'])
    expect(game.state.stack.at(-1).paidCosts).toMatchObject([{ kind: 'sacrifice', cards: [{ id: 'siege' }] }])
    game.resolve()
    expect(game.seats[1].lifeTotal).toBe(18)
  })

  it('refuses the source for "another" (Bartolomé del Presidio)', () => {
    const game = table()
    game.put('battlefieldCards', 'Bartolomé del Presidio', 'bartolome')
    game.put('battlefieldCards', 'Sol Ring', 'ring')
    expect(game.activate('bartolome', { costPayments: [{ cardIds: ['bartolome'] }] }).ok).toBe(false)
    const activated = game.activate('bartolome', { costPayments: [{ cardIds: ['ring'] }] })
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    const bartolome = game.seats[0].battlefieldCards.find((card: any) => card.id === 'bartolome')
    expect(bartolome.plusOneCounters ?? bartolome.counters?.['+1/+1']).toBe(1)
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['ring'])
  })

  it('sacrifices the source and the chosen lands together (Sandstone Deadfall)', () => {
    const game = table()
    game.put('battlefieldCards', 'Sandstone Deadfall', 'deadfall')
    game.put('battlefieldCards', 'Forest', 'forest-1')
    game.put('battlefieldCards', 'Mountain', 'mountain-1')
    game.seats[1].battlefieldCards[0].isAttacking = true
    game.state.combat = { attackers: [{ cardId: 'their-bear', seatId: 2, defendingSeatId: 1 }] }
    expect(game.activate('deadfall', { targetCardId: 'their-bear', costPayments: [{ cardIds: ['forest-1'] }] }).ok).toBe(false)
    expect(game.activate('deadfall', { targetCardId: 'their-bear',
      costPayments: [{ cardIds: ['forest-1', 'deadfall'] }] }).ok).toBe(false)
    expect(game.seats[0].battlefieldCards).toHaveLength(3)
  })
})

describe('tap costs of activated abilities', () => {
  it('taps two other untapped creatures, never the source tapped by {T} (Tradewind Rider)', () => {
    const game = table()
    game.put('battlefieldCards', 'Tradewind Rider', 'rider')
    game.put('battlefieldCards', 'Grizzly Bears', 'bear')
    const elf = game.put('battlefieldCards', 'Llanowar Elves', 'elf')
    elf.enteredTurnNumber = 2
    expect(game.activate('rider', { targetCardId: 'their-bear', costPayments: [{ cardIds: ['rider', 'bear'] }] }).ok).toBe(false)
    // Tapping a creature for a cost other than {T} ignores summoning sickness (302.6).
    const activated = game.activate('rider', { targetCardId: 'their-bear', costPayments: [{ cardIds: ['bear', 'elf'] }] })
    expect(activated.ok, activated.error).toBe(true)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.rotation)).toEqual([90, 90, 90])
    game.resolve()
    expect(game.ids(game.seats[1].handCards)).toEqual(['their-bear'])
  })
})

describe('graveyard, hand and return costs of activated abilities', () => {
  it('exiles the chosen cards from the graveyard (Grim Lavamancer)', () => {
    const game = table()
    game.put('battlefieldCards', 'Grim Lavamancer', 'lavamancer')
    game.put('graveyardCards', 'Forest', 'gy-1')
    game.put('graveyardCards', 'Mountain', 'gy-2')
    game.seats[0].manaCounters.red = 1
    expect(game.activate('lavamancer', { targetSeatId: 2, costPayments: [{ cardIds: ['gy-1'] }] }).ok).toBe(false)
    const activated = game.activate('lavamancer', { targetSeatId: 2, costPayments: [{ cardIds: ['gy-1', 'gy-2'] }] })
    expect(activated.ok, activated.error).toBe(true)
    expect(game.ids(game.seats[0].exileCards)).toEqual(['gy-1', 'gy-2'])
    game.resolve()
    expect(game.seats[1].lifeTotal).toBe(18)
  })

  it('discards a card at random, and refuses with an empty hand (Amok)', () => {
    const game = table()
    game.put('battlefieldCards', 'Amok', 'amok')
    game.seats[0].manaCounters.colorless = 2
    expect(game.activate('amok', { targetCardId: 'their-bear' }).ok).toBe(false)
    game.put('handCards', 'Forest', 'hand-forest')
    const activated = game.activate('amok', { targetCardId: 'their-bear' })
    expect(activated.ok, activated.error).toBe(true)
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['hand-forest'])
  })

  it('discards the chosen card of the required type (Fauna Shaman)', () => {
    const game = table()
    game.put('battlefieldCards', 'Fauna Shaman', 'shaman')
    game.put('handCards', 'Forest', 'hand-forest')
    game.put('handCards', 'Grizzly Bears', 'hand-bear')
    game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Goblin Piker')), id: 'library-goblin', ownerSeatId: 1 })
    game.seats[0].manaCounters.green = 1
    expect(game.activate('shaman', { costPayments: [{ cardIds: ['hand-forest'] }] }).ok).toBe(false)
    const activated = game.activate('shaman', { costPayments: [{ cardIds: ['hand-bear'] }] })
    expect(activated.ok, activated.error).toBe(true)
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['hand-bear'])
    expect(game.ids(game.seats[0].handCards)).toEqual(['hand-forest'])
  })

  it('returns the chosen Forest to its owner\'s hand (Quirion Ranger)', () => {
    const game = table()
    game.put('battlefieldCards', 'Quirion Ranger', 'ranger')
    game.put('battlefieldCards', 'Mountain', 'mountain')
    game.put('battlefieldCards', 'Forest', 'forest')
    const bear = game.put('battlefieldCards', 'Grizzly Bears', 'bear')
    bear.rotation = 90
    expect(game.activate('ranger', { targetCardId: 'bear', costPayments: [{ cardIds: ['mountain'] }] }).ok).toBe(false)
    const activated = game.activate('ranger', { targetCardId: 'bear', costPayments: [{ cardIds: ['forest'] }] })
    expect(activated.ok, activated.error).toBe(true)
    expect(game.ids(game.seats[0].handCards)).toEqual(['forest'])
    game.resolve()
    expect(bear.rotation).toBe(0)
  })

  it('returns an Elf, not the Insect source (Wirewood Symbiote)', () => {
    const game = table()
    game.put('battlefieldCards', 'Wirewood Symbiote', 'symbiote')
    game.put('battlefieldCards', 'Llanowar Elves', 'elf')
    expect(game.activate('symbiote', { targetCardId: 'their-bear', costPayments: [{ cardIds: ['symbiote'] }] }).ok).toBe(false)
    const activated = game.activate('symbiote', { targetCardId: 'their-bear', costPayments: [{ cardIds: ['elf'] }] })
    expect(activated.ok, activated.error).toBe(true)
    expect(game.ids(game.seats[0].handCards)).toEqual(['elf'])
  })

  it('discards cards from the hand to activate from the graveyard (Ghoulsteed)', () => {
    const game = table()
    game.put('graveyardCards', 'Ghoulsteed', 'ghoulsteed')
    game.put('handCards', 'Forest', 'hand-1')
    game.put('handCards', 'Mountain', 'hand-2')
    game.seats[0].manaCounters.black = 1
    game.seats[0].manaCounters.colorless = 2
    const activated = game.activate('ghoulsteed', { costPayments: [{ cardIds: ['hand-1', 'hand-2'] }] })
    expect(activated.ok, activated.error).toBe(true)
    expect(game.ids(game.seats[0].handCards)).toEqual([])
    game.resolve()
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['ghoulsteed'])
    expect(game.seats[0].battlefieldCards[0].rotation).toBe(90)
  })
})

describe('"any target" activated abilities aimed at a player', () => {
  it('damages the chosen player (Aeolipile, already full)', () => {
    const game = table()
    game.put('battlefieldCards', 'Aeolipile', 'aeolipile')
    game.seats[0].manaCounters.colorless = 1
    const activated = game.activate('aeolipile', { targetSeatId: 2 })
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.seats[1].lifeTotal).toBe(18)
  })
})

describe('activation cost choices (client)', () => {
  const goblin = { kind: 'sacrifice', label: 'Sacrifice a Goblin you control', count: 1, zone: 'battlefield' as const,
    filter: { creatureType: 'Goblin' } }
  const zone = [{ id: 'siege', name: 'Siege-Gang Commander', type_line: 'Creature — Goblin' },
    { id: 'bear', name: 'Grizzly Bears', type_line: 'Creature — Bear' },
    { id: 'token', name: 'Goblin', type_line: 'Creature — Goblin', isToken: true }]

  it('offers the source unless another cost takes it, and leaves out cards already chosen', () => {
    const source = { id: 'siege', zone: 'battlefield' as const }
    expect(activationCostCandidates(goblin, zone, source).map((card) => card.id)).toEqual(['siege', 'token'])
    expect(activationCostCandidates(goblin, zone, { ...source, leavesByOtherCost: true }).map((card) => card.id)).toEqual(['token'])
    expect(activationCostCandidates(goblin, zone, source, new Set(['token'])).map((card) => card.id)).toEqual(['siege'])
    expect(activationCostCandidates({ ...goblin, filter: { creatureType: 'Goblin', another: true } }, zone, source)
      .map((card) => card.id)).toEqual(['token'])
    expect(activationCostCandidates({ ...goblin, kind: 'tapUntapped' }, zone, { ...source, tapCost: true })
      .map((card) => card.id)).toEqual(['token'])
  })

  it('asks for exactly the count of the part from the candidates', () => {
    expect(costPartStep(goblin, zone.slice(0, 2))).toEqual({
      kind: 'many',
      eyebrow: 'DECISION',
      question: 'Sacrifice a Goblin you control: choose 1.',
      options: ['Siege-Gang Commander', 'Grizzly Bears'],
      min: 1,
      max: 1,
    })
  })
})
