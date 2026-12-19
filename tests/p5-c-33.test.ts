// Consolidated test suite (5 original files).
import { beforeAll, describe, expect, it } from 'vitest'
import { declareAttacker } from '../server/combat-rules.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { activateLandAbility } from '../server/rules-engine.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { table as makeTable } from './support/c3-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { targetCardIds } from './support/trigger-targets'

describe("c5d-authored-permanents", () => {
  // C5D: authored permanents (round 18, last batch).
  let cards: Map<string, any>
  const NAMES = ['Ronom Serpent', 'Kari Zev, Skyship Raider', 'Dropkick Bomber', 'Atsushi, the Blazing Sky', 'Mirror Mockery',
    'Stoneforge Mystic', 'Magus of the Order', 'Dancing from Dark to Dawn', 'Cantankerous Keepers', 'Time Elemental', 'Farmer Cotton', 'Olivia, Mobilized for War',
    'Grizzly Bears', 'Hill Giant', 'Goblin Piker', 'Llanowar Elves', 'Bonesplitter', 'Pacifism', 'Snow-Covered Forest', 'Island',
    'Forest', 'Mountain', 'Swamp', 'Plains', 'Serra Angel', 'Llanowar Elves']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const tapped = (card: any) => (card.rotation ?? 0) !== 0

  describe('C5D permanent spells', () => {
    it('casts each card for its mana cost', () => {
      for (const [name, cost] of [['Ronom Serpent', { blue: 8 }], ['Kari Zev, Skyship Raider', { red: 8 }], ['Dropkick Bomber', { red: 8 }],
        ['Atsushi, the Blazing Sky', { red: 7 }], ['Mirror Mockery', { blue: 8 }], ['Stoneforge Mystic', { white: 8 }],
        ['Magus of the Order', { green: 7 }], ['Dancing from Dark to Dawn', { green: 7 }], ['Time Elemental', { blue: 8 }]] as const) {
        const game = table()
        const cast = game.cast(1, name, 'card', name === 'Mirror Mockery' ? { targetCardId: 'bears' } : {})
        if (name === 'Mirror Mockery') {
          game.put(2, 'Grizzly Bears', 'bears')
          expect(game.cast(1, name, 'card2', { targetCardId: 'bears' })?.ok, name).toBe(true)
          continue
        }
        expect(cast?.ok, name).toBe(true)
        expect(game.seats[0].manaCounters, name).toMatchObject(cost)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
    })

    it('Cantankerous Keepers costs {1} less for each Elf you control', () => {
      const game = table()
      game.put(1, 'Llanowar Elves', 'elf-one')
      game.put(1, 'Llanowar Elves', 'elf-two')
      const total = () => Object.values(game.seats[0].manaCounters).reduce((sum: number, amount: any) => sum + amount, 0) as number
      const before = total()
      expect(game.cast(1, 'Cantankerous Keepers', 'keepers')?.ok).toBe(true)
      expect(before - total()).toBe(4)
      const plain = table()
      const plainBefore = Object.values(plain.seats[0].manaCounters).reduce((sum: number, amount: any) => sum + amount, 0) as number
      expect(plain.cast(1, 'Cantankerous Keepers', 'keepers')?.ok).toBe(true)
      expect(plainBefore - (Object.values(plain.seats[0].manaCounters).reduce((sum: number, amount: any) => sum + amount, 0) as number)).toBe(6)
    })
  })

  describe('Ronom Serpent', () => {
    const attack = (game: any) => {
      game.state.step = 'declareAttackers'
      game.view(game.onBattlefield(1, 'serpent'))
      return declareAttacker(game.seats, game.state, 1, 'serpent', 2) as any
    }

    it("can't attack unless the defending player controls a snow land", () => {
      const game = table()
      game.put(1, 'Ronom Serpent', 'serpent')
      game.put(1, 'Snow-Covered Forest', 'mine')
      game.put(2, 'Forest', 'plain-forest')
      expect(attack(game).ok).toBe(false)
      game.put(2, 'Snow-Covered Forest', 'snow')
      expect(attack(game).ok).toBe(true)
    })

    it('is sacrificed when you control no snow lands, and not otherwise', () => {
      const game = table()
      game.put(1, 'Ronom Serpent', 'serpent')
      game.put(1, 'Snow-Covered Forest', 'snow')
      game.trigger([])
      expect(game.state.stack).toHaveLength(0)
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => card.id !== 'snow')
      game.trigger([])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.onBattlefield(1, 'serpent')).toBeUndefined()
    })
  })

  describe('Kari Zev, Skyship Raider', () => {
    it('creates a tapped Ragavan when it attacks, exiled at end of combat', () => {
      const game = table()
      game.put(1, 'Kari Zev, Skyship Raider', 'kari')
      game.trigger([{ type: 'creature-attacks', cardId: 'kari', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      if (game.state.pendingKeywordChoice) game.answer(1, { value: game.state.pendingKeywordChoice.decision.options[0].id ?? game.state.pendingKeywordChoice.decision.options[0].value })
      const ragavan = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Ragavan')
      expect(ragavan).toBeDefined()
      expect(tapped(ragavan)).toBe(true)
      expect([game.view(ragavan).power, game.view(ragavan).toughness]).toEqual([2, 1])
      expect(game.view(ragavan).typeLine).toMatch(/Legendary Creature — Monkey/)
      game.trigger([{ type: 'end-of-combat-step', seatId: 1 }])
      game.resolve()
      expect(game.seats[0].battlefieldCards.find((card: any) => card.name === 'Ragavan')).toBeUndefined()
      expect(game.onBattlefield(1, 'kari')).toBeDefined()
    })

    it('does nothing when another creature attacks', () => {
      const game = table()
      game.put(1, 'Kari Zev, Skyship Raider', 'kari')
      game.put(1, 'Grizzly Bears', 'bears')
      game.trigger([{ type: 'creature-attacks', cardId: 'bears', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Dropkick Bomber', () => {
    it('gives other Goblins you control +1/+1, but not itself or an opponent\'s Goblins', () => {
      const game = table()
      game.put(1, 'Goblin Piker', 'mine')
      game.put(2, 'Goblin Piker', 'theirs')
      const base = game.view(game.onBattlefield(1, 'mine')).power
      game.put(1, 'Dropkick Bomber', 'bomber')
      expect(game.view(game.onBattlefield(1, 'mine')).power).toBe(base + 1)
      expect(game.view(game.onBattlefield(2, 'theirs')).power).toBe(base)
      expect(game.view(game.onBattlefield(1, 'bomber')).power).toBe(2)
    })

    it('gives another target Goblin flying and a sacrifice trigger until end of turn', () => {
      const game = table()
      game.put(1, 'Dropkick Bomber', 'bomber')
      game.put(1, 'Goblin Piker', 'goblin')
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.activate('bomber', { targetCardId: 'bomber' }).ok).toBe(false)
      expect(game.activate('bomber', { targetCardId: 'bears' }).ok).toBe(false)
      const result = game.activate('bomber', { targetCardId: 'goblin' })
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      expect(game.view(game.onBattlefield(1, 'goblin')).keywords).toContain('Flying')
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'goblin', targetSeatId: 2, amount: 2, combatDamage: true, sourceControllerSeatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.onBattlefield(1, 'goblin')).toBeUndefined()
      expect(game.onBattlefield(1, 'bears')).toBeDefined()
    })
  })

  describe('Atsushi, the Blazing Sky', () => {
    const dies = (game: any) => {
      const card = game.put(1, 'Atsushi, the Blazing Sky', 'atsushi', 'graveyardCards')
      game.trigger([{ type: 'creature-died', cardId: 'atsushi', seatId: 1, ownerSeatId: 1, cardSnapshot: structuredClone(card), leftBattlefield: true }])
    }

    it('creates three Treasure tokens when you choose the second mode', () => {
      const game = table()
      dies(game)
      expect(game.state.stack).toHaveLength(1)
      const pending = game.state.pendingKeywordChoice
      expect(pending?.decision?.options ?? pending).toBeTruthy()
      const options = pending?.decision?.options ?? []
      game.answer(1, { value: options[1]?.id ?? options[1]?.value })
      if (game.state.stack.length > 0) game.resolve()
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure')).toHaveLength(3)
    })

    it('exiles the top two cards to play when you choose the first mode', () => {
      const game = table()
      dies(game)
      const options = game.state.pendingKeywordChoice?.decision?.options ?? []
      game.answer(1, { value: options[0]?.id ?? options[0]?.value })
      if (game.state.stack.length > 0) game.resolve()
      expect(game.seats[0].exileCards).toHaveLength(2)
      expect(game.seats[0].mainDeck).toHaveLength(2)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure')).toHaveLength(0)
    })
  })

  describe('Mirror Mockery', () => {
    it('may create a copy of the enchanted creature when it attacks, exiled at end of combat', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Mirror Mockery', 'mockery').attachedToCardId = 'giant'
      game.trigger([{ type: 'creature-attacks', cardId: 'giant', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      game.answer(1, { value: 'yes' })
      const copy = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Hill Giant' && card.id !== 'giant')
      expect(copy).toBeDefined()
      expect(copy.isToken).toBe(true)
      game.trigger([{ type: 'end-of-combat-step', seatId: 1 }])
      game.resolve()
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Hill Giant')).toHaveLength(1)
    })

    it('creates nothing when declined or when another creature attacks', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Mirror Mockery', 'mockery').attachedToCardId = 'giant'
      game.trigger([{ type: 'creature-attacks', cardId: 'bears', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
      game.trigger([{ type: 'creature-attacks', cardId: 'giant', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])
      game.resolve()
      game.answer(1, { value: 'no' })
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Hill Giant')).toHaveLength(1)
    })
  })

  describe('Stoneforge Mystic', () => {
    it('searches for an Equipment card when it enters', () => {
      const game = table()
      game.put(1, 'Stoneforge Mystic', 'mystic')
      game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Bonesplitter')), id: 'sword', ownerSeatId: 1 })
      game.trigger([{ type: 'permanent-entered', cardId: 'mystic', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.seats[0].pendingLandcycling?.candidateCardIds).toEqual(['sword'])
      expect((resolveLandcycling as any)(game.seats[0], 'sword', undefined, false, game.state, game.seats).destination).toBe('hand')
      expect(game.ids(game.seats[0].handCards)).toEqual(['sword'])
    })

    it('puts an Equipment card from your hand onto the battlefield for {1}{W}', () => {
      const game = table()
      game.put(1, 'Stoneforge Mystic', 'mystic')
      game.put(1, 'Bonesplitter', 'sword', 'handCards')
      game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      const result = game.activate('mystic')
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      const options = game.state.pendingKeywordChoice?.decision?.options ?? []
      expect(options.map((option: any) => option.id ?? option.value)).toEqual(expect.arrayContaining(['sword']))
      expect(options.map((option: any) => option.id ?? option.value)).not.toContain('bears')
      game.answer(1, { value: 'sword' })
      expect(game.onBattlefield(1, 'sword')).toBeDefined()
      expect(game.ids(game.seats[0].handCards)).toEqual(['bears'])
      expect(tapped(game.onBattlefield(1, 'mystic'))).toBe(true)
    })
  })

  describe('Magus of the Order', () => {
    it('sacrifices itself and another green creature to put a green creature from your library onto the battlefield', () => {
      const game = table()
      game.put(1, 'Magus of the Order', 'magus')
      game.put(1, 'Grizzly Bears', 'bears')
      game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Llanowar Elves')), id: 'elves', ownerSeatId: 1 })
      const result = game.activate('magus', { costPayments: [{ cardIds: ['bears'] }] })
      expect(result.ok, result.error).toBe(true)
      expect(game.onBattlefield(1, 'magus')).toBeUndefined()
      expect(game.onBattlefield(1, 'bears')).toBeUndefined()
      game.resolve()
      expect(game.seats[0].pendingLandcycling?.candidateCardIds).toEqual(['elves'])
      expect((resolveLandcycling as any)(game.seats[0], 'elves', undefined, false, game.state, game.seats).destination).toBe('battlefield')
      expect(game.onBattlefield(1, 'elves')).toBeDefined()
    })

    it("needs another green creature to sacrifice", () => {
      const game = table()
      game.put(1, 'Magus of the Order', 'magus')
      game.put(1, 'Serra Angel', 'angel')
      expect(game.activate('magus', { costPayments: [{ cardIds: ['angel'] }] }).ok).toBe(false)
      expect(game.activate('magus', { costPayments: [{ cardIds: ['magus'] }] }).ok).toBe(false)
      expect(game.onBattlefield(1, 'magus')).toBeDefined()
      expect(game.onBattlefield(1, 'angel')).toBeDefined()
    })
  })

  describe('Dancing from Dark to Dawn', () => {
    it("puts counters equal to a creature spell's mana value on a creature you control", () => {
      const game = table()
      game.put(1, 'Dancing from Dark to Dawn', 'dancing')
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.cast(1, 'Hill Giant', 'giant')?.ok).toBe(true)
      const pending = game.state.pendingKeywordChoice
      if (pending) game.answer(1, { value: 'bears' })
      while (game.state.stack.length > 0) game.resolve()
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(6)
      expect(game.onBattlefield(1, 'giant')).toBeDefined()
    })

    it('creates a 2/2 Bear when a land you control enters, but not for an opponent\'s land', () => {
      const game = table()
      game.put(1, 'Dancing from Dark to Dawn', 'dancing')
      game.put(1, 'Forest', 'mine')
      game.put(2, 'Forest', 'theirs')
      game.trigger([{ type: 'permanent-entered', cardId: 'theirs', seatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
      game.trigger([{ type: 'permanent-entered', cardId: 'mine', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      const bear = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Bear')
      expect(bear).toBeDefined()
      expect([game.view(bear).power, game.view(bear).toughness]).toEqual([2, 2])
    })
  })

  describe('Cantankerous Keepers', () => {
    it('mills four cards and puts the Elf cards among them into your hand', () => {
      const game = table()
      game.put(1, 'Cantankerous Keepers', 'keepers')
      game.seats[0].mainDeck = ['Llanowar Elves', 'Island', 'Llanowar Elves', 'Island'].map((name, index) =>
        ({ ...structuredClone(cards.get(name)), id: `top-${index}`, ownerSeatId: 1 }))
      game.trigger([{ type: 'permanent-entered', cardId: 'keepers', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.seats[0].handCards.map((card: any) => card.name)).toEqual(['Llanowar Elves', 'Llanowar Elves'])
      expect(game.seats[0].graveyardCards.map((card: any) => card.name)).toEqual(['Island', 'Island'])
      expect(game.seats[0].mainDeck).toHaveLength(0)
    })
  })

  describe('Time Elemental', () => {
    it('is sacrificed at end of combat after attacking, dealing 5 damage to you', () => {
      const game = table()
      game.put(1, 'Time Elemental', 'elemental')
      game.trigger([{ type: 'creature-attacks', cardId: 'elemental', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.onBattlefield(1, 'elemental')).toBeDefined()
      game.trigger([{ type: 'end-of-combat-step', seatId: 1 }])
      game.resolve()
      expect(game.onBattlefield(1, 'elemental')).toBeUndefined()
      expect(game.seats[0].lifeTotal).toBe(15)
      expect(game.seats[1].lifeTotal).toBe(20)
    })

    it('does the same when it blocks, and not when another creature attacks', () => {
      const game = table()
      game.put(1, 'Time Elemental', 'elemental')
      game.put(1, 'Grizzly Bears', 'bears')
      game.trigger([{ type: 'creature-attacks', cardId: 'bears', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
      game.trigger([{ type: 'creature-blocks', cardId: 'elemental', seatId: 1, targetCardId: 'x' }])
      expect(game.state.stack).toHaveLength(1)
    })

    it("returns a permanent that isn't enchanted for {2}{U}{U}, {T}", () => {
      const game = table()
      game.put(1, 'Time Elemental', 'elemental')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Pacifism', 'aura').attachedToCardId = 'giant'
      expect(game.activate('elemental', { targetCardId: 'giant' }).ok).toBe(false)
      const result = game.activate('elemental', { targetCardId: 'bears' })
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      expect(game.ids(game.seats[1].handCards)).toEqual(['bears'])
      expect(game.onBattlefield(2, 'giant')).toBeDefined()
      expect(tapped(game.onBattlefield(1, 'elemental'))).toBe(true)
    })
  })

  describe('Farmer Cotton', () => {
    it('creates X Halfling tokens and X Food tokens for X = 3', () => {
      const game = table()
      const cast = game.cast(1, 'Farmer Cotton', 'cotton', {}, { xValue: 3 })
      expect(cast?.ok, cast?.error).toBe(true)
      game.resolve()
      while (game.state.stack.length > 0) game.resolve()
      const names = game.seats[0].battlefieldCards.map((card: any) => card.name)
      expect(names.filter((name: string) => name === 'Halfling')).toHaveLength(3)
      expect(names.filter((name: string) => name === 'Food')).toHaveLength(3)
      const halfling = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Halfling')
      expect([game.view(halfling).power, game.view(halfling).toughness, game.view(halfling).colors]).toEqual([1, 1, ['W']])
    })

    it('creates nothing for X = 0', () => {
      const game = table()
      expect(game.cast(1, 'Farmer Cotton', 'cotton', {}, { xValue: 0 })?.ok).toBe(true)
      game.resolve()
      while (game.state.stack.length > 0) game.resolve()
      expect(game.seats[0].battlefieldCards.map((card: any) => card.name)).toEqual(['Farmer Cotton'])
    })
  })

  describe('Olivia, Mobilized for War', () => {
    it('adds a counter, haste and the Vampire type to an entering creature when you discard a card', () => {
      const game = table()
      game.put(1, 'Olivia, Mobilized for War', 'olivia')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Island', 'discard', 'handCards')
      game.trigger([{ type: 'permanent-entered', cardId: 'bears', seatId: 1, typeLine: 'Creature — Bear' }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      game.answer(1, { value: 'discard' })
      const view = game.view(game.onBattlefield(1, 'bears'))
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['discard'])
      expect(view.power).toBe(3)
      expect(view.keywords).toContain('Haste')
      expect(view.typeLine).toMatch(/Bear/)
      expect(view.typeLine).toMatch(/Vampire/)
    })

    it('does nothing when you decline to discard, or for Olivia herself or an opponent\'s creature', () => {
      const game = table()
      game.put(1, 'Olivia, Mobilized for War', 'olivia')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'theirs')
      game.put(1, 'Island', 'discard', 'handCards')
      game.trigger([{ type: 'permanent-entered', cardId: 'olivia', seatId: 1, typeLine: 'Legendary Creature — Vampire Knight' }])
      game.trigger([{ type: 'permanent-entered', cardId: 'theirs', seatId: 2, typeLine: 'Creature — Giant' }])
      expect(game.state.stack).toHaveLength(0)
      game.trigger([{ type: 'permanent-entered', cardId: 'bears', seatId: 1, typeLine: 'Creature — Bear' }])
      game.resolve()
      game.answer(1, { value: 'decline' })
      expect(game.ids(game.seats[0].handCards)).toEqual(['discard'])
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(2)
    })
  })
})

describe("c6a-authored-permanents", () => {
  // C6A: authored definitions for permanents (round 18, pool C6).
  let cards: Map<string, any>
  const NAMES = ['Weldfast Engineer', 'Goblin Cadets', 'Splinter, Aging Champion', 'Ascendant Dustspeaker', 'Mijae Djinn',
    'Slaughter Specialist', 'Hopeless Nightmare', 'Corpse Augur', 'Harried Dronesmith', 'Living Twister',
    'Grizzly Bears', 'Hill Giant', 'Juggernaut', 'Mountain', 'Forest', 'Island', 'Murder', 'Plains']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)

  describe('C6A permanent spells', () => {
    it('casts each card for its mana cost and resolves it onto the battlefield', () => {
      for (const [name, cost] of [['Weldfast Engineer', { black: 8, red: 8 }], ['Goblin Cadets', { red: 8 }],
        ['Splinter, Aging Champion', { white: 8 }], ['Ascendant Dustspeaker', { white: 8 }], ['Mijae Djinn', { red: 6 }],
        ['Slaughter Specialist', { black: 8 }], ['Hopeless Nightmare', { black: 8 }], ['Corpse Augur', { black: 8 }],
        ['Harried Dronesmith', { red: 8 }], ['Living Twister', { red: 7, green: 8 }]] as const) {
        const game = table()
        expect(game.cast(1, name, 'card')?.ok, name).toBe(true)
        expect(game.seats[0].manaCounters, name).toMatchObject(cost)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
    })
  })

  describe('Weldfast Engineer', () => {
    it('gives target artifact creature you control +2/+0 at the beginning of combat on your turn', () => {
      const game = table()
      game.put(1, 'Weldfast Engineer', 'engineer')
      game.put(1, 'Juggernaut', 'artifact')
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(2, 'Juggernaut', 'theirs')
      const before = game.view(game.onBattlefield(1, 'artifact')).power
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      expect(targetCardIds(game.state)?.sort()).toEqual(['artifact'])
      game.answer(1, { value: 'artifact' })
      game.resolve()
      expect(game.view(game.onBattlefield(1, 'artifact')).power).toBe(before + 2)
      expect(game.view(game.onBattlefield(2, 'theirs')).power).toBe(before)
      expect(game.view(game.onBattlefield(1, 'bear')).power).toBe(2)
    })

    it('does not trigger at the beginning of combat on an opponent\'s turn', () => {
      const game = table()
      game.put(1, 'Weldfast Engineer', 'engineer')
      game.put(1, 'Juggernaut', 'artifact')
      game.trigger([{ type: 'beginning-of-combat', seatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Goblin Cadets', () => {
    it.each([['blocks', 'creature-blocks'], ['becomes blocked', 'creature-becomes-blocked']])(
      'gives control to the target opponent when it %s', (_label, type) => {
        const game = table()
        game.put(1, 'Goblin Cadets', 'cadets')
        game.put(1, 'Grizzly Bears', 'bear')
        game.trigger([{ type, cardId: 'cadets', seatId: 1, defenderSeatId: 2, targetSeatId: 2, blockerCount: 1, blockerCardIds: ['x'],
          combatCreatureCardIds: ['x'] }])
        expect(game.state.stack).toHaveLength(1)
        if (game.state.pendingKeywordChoice) game.answer(1, { value: '2' })
        game.resolve()
        expect(game.onBattlefield(1, 'cadets')).toBeUndefined()
        expect(game.onBattlefield(2, 'cadets')).toBeDefined()
        expect(game.onBattlefield(1, 'bear')).toBeDefined()
      })

    it('does not trigger when another creature blocks', () => {
      const game = table()
      game.put(1, 'Goblin Cadets', 'cadets')
      game.put(1, 'Grizzly Bears', 'bear')
      game.trigger([{ type: 'creature-blocks', cardId: 'bear', seatId: 1, combatCreatureCardIds: [] }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Splinter, Aging Champion', () => {
    it('destroys up to one target tapped creature when it enters', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'tapped').rotation = 90
      game.put(2, 'Grizzly Bears', 'untapped')
      game.cast(1, 'Splinter, Aging Champion', 'splinter')
      game.resolve()
      expect(game.state.stack).toHaveLength(1)
      expect(targetCardIds(game.state)).toEqual(['tapped'])
      game.answer(1, { value: 'tapped' })
      game.resolve()
      expect(game.onBattlefield(2, 'tapped')).toBeUndefined()
      expect(game.onBattlefield(2, 'untapped')).toBeDefined()
    })

    it('makes you and the target opponent each draw a card when it leaves the battlefield', () => {
      const game = table()
      game.put(1, 'Splinter, Aging Champion', 'splinter')
      game.cast(1, 'Murder', 'murder', { targetCardId: 'splinter' })
      game.resolve()
      expect(game.state.stack).toHaveLength(1)
      if (game.state.pendingKeywordChoice) game.answer(1, { value: '2' })
      game.resolve()
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(game.seats[1].handCards).toHaveLength(1)
    })
  })

  describe('Ascendant Dustspeaker', () => {
    it('puts a +1/+1 counter on another target creature you control when it enters', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(2, 'Hill Giant', 'theirs')
      game.cast(1, 'Ascendant Dustspeaker', 'speaker')
      game.resolve()
      expect(targetCardIds(game.state)).toEqual(['bear'])
      game.answer(1, { value: 'bear' })
      game.resolve()
      expect(game.view(game.onBattlefield(1, 'bear')).power).toBe(3)
      expect(game.view(game.onBattlefield(2, 'theirs')).power).toBe(3)
      expect(game.view(game.onBattlefield(1, 'speaker')).power).toBe(3)
    })

    it('exiles up to one target card from a graveyard at the beginning of combat on your turn only', () => {
      const game = table()
      game.put(1, 'Ascendant Dustspeaker', 'speaker')
      game.put(2, 'Grizzly Bears', 'dead', 'graveyardCards')
      game.trigger([{ type: 'beginning-of-combat', seatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      expect(targetCardIds(game.state)).toEqual(['dead'])
      game.answer(1, { value: 'dead' })
      game.resolve()
      expect(game.ids(game.seats[1].graveyardCards)).toEqual([])
      expect(game.ids(game.seats[1].exileCards)).toEqual(['dead'])
    })
  })

  describe('Mijae Djinn', () => {
    it('on a lost flip is removed from combat and tapped; on a won flip nothing happens', () => {
      const seen = new Set<string>()
      for (let attempt = 0; attempt < 80 && seen.size < 2; attempt += 1) {
        const game = table()
        game.put(1, 'Mijae Djinn', 'djinn')
        game.trigger([{ type: 'creature-attacks', cardId: 'djinn', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])
        expect(game.state.stack).toHaveLength(1)
        game.resolve()
        const tapped = game.onBattlefield(1, 'djinn').rotation === 90
        seen.add(tapped ? 'lost' : 'won')
      }
      expect([...seen].sort()).toEqual(['lost', 'won'])
    })

    it('does not trigger when another creature attacks', () => {
      const game = table()
      game.put(1, 'Mijae Djinn', 'djinn')
      game.put(1, 'Grizzly Bears', 'bear')
      game.trigger([{ type: 'creature-attacks', cardId: 'bear', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Slaughter Specialist', () => {
    it('has each opponent create a 1/1 white Human token when it enters', () => {
      const game = table()
      game.cast(1, 'Slaughter Specialist', 'specialist')
      game.resolve()
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      const humans = (seat: number) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.name === 'Human')
      expect(humans(2)).toHaveLength(1)
      expect(humans(1)).toHaveLength(0)
      const view = game.view(humans(2)[0])
      expect([view.power, view.toughness, view.colors]).toEqual([1, 1, ['W']])
    })

    it('gets a +1/+1 counter whenever a creature an opponent controls dies, not for its own side', () => {
      const game = table()
      game.put(1, 'Slaughter Specialist', 'specialist')
      const base = game.view(game.onBattlefield(1, 'specialist'))
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.cast(1, 'Murder', 'murder-1', { targetCardId: 'mine' })
      game.resolve()
      expect(game.state.stack).toHaveLength(0)
      game.cast(1, 'Murder', 'murder-2', { targetCardId: 'theirs' })
      game.resolve()
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      const view = game.view(game.onBattlefield(1, 'specialist'))
      expect([view.power, view.toughness]).toEqual([base.power + 1, base.toughness + 1])
    })
  })

  describe('Hopeless Nightmare', () => {
    it('makes each opponent discard a card and lose 2 life when it enters', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'held', 'handCards')
      game.cast(1, 'Hopeless Nightmare', 'nightmare')
      game.resolve()
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      if (game.state.pendingKeywordChoice) game.answer(2, { value: 'held' })
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.ids(game.seats[1].handCards)).toEqual([])
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['held'])
      expect(game.seats[0].lifeTotal).toBe(20)
    })

    it('can be sacrificed for {2}{B}, which scries 2 as it goes to the graveyard, and not without the mana', () => {
      const game = table()
      game.put(1, 'Hopeless Nightmare', 'nightmare')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 2, red: 0, green: 0, colorless: 0 }
      expect(game.activate('nightmare').ok).toBe(false)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 3, red: 0, green: 0, colorless: 0 }
      const activated = game.activate('nightmare')
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'nightmare')).toBeUndefined()
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['nightmare'])
      expect(game.state.stack.length + (game.state.pendingKeywordChoice ? 1 : 0)).toBeGreaterThan(0)
    })
  })

  describe('Corpse Augur', () => {
    it('draws X cards and loses X life for the creature cards in the target player\'s graveyard', () => {
      const game = table()
      game.put(1, 'Corpse Augur', 'augur')
      game.put(2, 'Grizzly Bears', 'dead-1', 'graveyardCards')
      game.put(2, 'Hill Giant', 'dead-2', 'graveyardCards')
      game.put(2, 'Murder', 'spell', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'own', 'graveyardCards')
      game.cast(1, 'Murder', 'murder', { targetCardId: 'augur' })
      game.resolve()
      expect(game.state.stack).toHaveLength(1)
      if (game.state.pendingKeywordChoice) game.answer(1, { value: '2' })
      game.resolve()
      expect(game.seats[0].handCards).toHaveLength(2)
      expect(game.seats[0].lifeTotal).toBe(18)
    })

    it('draws nothing and loses nothing when the target player has no creature cards', () => {
      const game = table()
      game.put(1, 'Corpse Augur', 'augur')
      game.put(2, 'Murder', 'spell', 'graveyardCards')
      game.cast(1, 'Murder', 'murder', { targetCardId: 'augur' })
      game.resolve()
      if (game.state.pendingKeywordChoice) game.answer(1, { value: '2' })
      game.resolve()
      expect(game.seats[0].handCards).toHaveLength(0)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('Harried Dronesmith', () => {
    it('creates a hasty Thopter at the beginning of combat on your turn that is sacrificed at the end step', () => {
      const game = table()
      game.put(1, 'Harried Dronesmith', 'smith')
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      const thopter = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Thopter')
      expect(thopter).toBeDefined()
      const view = game.view(thopter)
      expect([view.power, view.toughness, view.colors, view.keywords.sort()]).toEqual([1, 1, [], ['Flying', 'Haste']])
      expect(thopter.type_line).toBe('Artifact Creature — Thopter')
      // The token is sacrificed at the beginning of the next end step, this turn's.
      expect(thopter.sacrificeAtNextEndStepTurnNumber).toBe(game.state.turnNumber)
    })

    it('does not trigger at the beginning of combat on an opponent\'s turn', () => {
      const game = table()
      game.put(1, 'Harried Dronesmith', 'smith')
      game.trigger([{ type: 'beginning-of-combat', seatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Living Twister', () => {
    it('deals 2 damage to any target for {1}{R} and a discarded land card', () => {
      const game = table()
      game.put(1, 'Living Twister', 'twister')
      game.put(1, 'Mountain', 'land-card', 'handCards')
      game.put(2, 'Hill Giant', 'giant')
      const activated = game.activate('twister', { targetCardId: 'giant', costPayments: [{ cardIds: ['land-card'] }] })
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.onBattlefield(2, 'giant').damageMarked).toBe(2)
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['land-card'])
    })

    it('cannot discard a nonland card for the first ability', () => {
      const game = table()
      game.put(1, 'Living Twister', 'twister')
      game.put(1, 'Grizzly Bears', 'bear-card', 'handCards')
      game.put(2, 'Hill Giant', 'giant')
      expect(game.activate('twister', { targetCardId: 'giant', costPayments: [{ cardIds: ['bear-card'] }] }).ok).toBe(false)
      expect(game.onBattlefield(2, 'giant').damageMarked).toBe(0)
    })

    it('returns a tapped land you control to its owner\'s hand for {G}', () => {
      const game = table()
      game.put(1, 'Living Twister', 'twister')
      game.put(1, 'Forest', 'tapped-land').rotation = 90
      game.put(1, 'Island', 'untapped-land')
      game.put(2, 'Forest', 'their-tapped').rotation = 90
      const activated = game.activate('twister', { index: 1 })
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      if (game.state.pendingKeywordChoice) game.answer(1, { value: 'tapped-land' })
      expect(game.ids(game.seats[0].handCards)).toEqual(['tapped-land'])
      expect(game.onBattlefield(1, 'untapped-land')).toBeDefined()
      expect(game.onBattlefield(2, 'their-tapped')).toBeDefined()
    })
  })
})

describe("c6d-authored-permanents", () => {
  // C6D: authored definitions for permanents (round 18, pool C6).
  let cards: Map<string, any>
  const NAMES = ['Afiya Grove', 'Angus Mackenzie', "Eshki, Temur's Roar", 'Sulfuric Vortex', 'Farmstead', 'Custody Battle', 'Grizzly Bears', 'Hill Giant',
    'Mountain', 'Plains', 'Island', 'Shock', 'Giant Growth', 'Juggernaut', 'Serra Angel', 'Craw Wurm', 'Colossal Dreadmaw', 'Revitalize', 'Afiya Grove']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)

  describe('C6D permanent spells', () => {
    it('casts each card and resolves it onto the battlefield', () => {
      for (const name of ['Angus Mackenzie', "Eshki, Temur's Roar", 'Sulfuric Vortex']) {
        const game = table()
        expect(game.cast(1, name, 'card')?.ok, name).toBe(true)
        while (game.state.stack.length > 0) game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
      for (const [name, targetId] of [['Farmstead', 'land'], ['Custody Battle', 'bear']] as const) {
        const game = table()
        game.put(1, 'Mountain', 'land')
        game.put(1, 'Grizzly Bears', 'bear')
        expect(game.cast(1, name, 'card', { targetCardId: targetId })?.ok, name).toBe(true)
        game.resolve()
        expect(game.onBattlefield(1, 'card')?.attachedToCardId, name).toBe(targetId)
      }
    })
  })

  describe('Angus Mackenzie', () => {
    it('prevents all combat damage this turn for {G}{W}{U} and {T} before the combat damage step', () => {
      const game = table()
      game.put(1, 'Angus Mackenzie', 'angus')
      const activated = game.activate('angus')
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.state.replacementEffects).toHaveLength(1)
      expect(game.state.replacementEffects[0]).toMatchObject({ eventType: 'damage', duration: 'untilEndOfTurn' })
      expect(game.onBattlefield(1, 'angus').rotation).toBe(90)
    })

    it('cannot be activated in the combat damage step or after combat', () => {
      for (const step of ['combatDamage', 'endOfCombat', 'postcombatMain', 'endStep']) {
        const game = table()
        game.put(1, 'Angus Mackenzie', 'angus')
        game.state.step = step
        expect(game.activate('angus').ok, step).toBe(false)
      }
    })

    it('can be activated in the declare blockers step', () => {
      const game = table()
      game.put(1, 'Angus Mackenzie', 'angus')
      game.state.step = 'declareBlockers'
      expect(game.activate('angus').ok).toBe(true)
    })
  })

  describe("Eshki, Temur's Roar", () => {
    // Cast a creature spell: Eshki's trigger goes on the stack above it.
    const castCreature = (game: any, seatId: number, name: string, id: string) => {
      const result = game.cast(seatId, name, id)
      expect(result?.ok, name).toBe(true)
    }

    it('gets a +1/+1 counter for any creature spell you cast, and draws only for a spell with power 4 or greater', () => {
      const game = table()
      game.put(1, "Eshki, Temur's Roar", 'eshki')
      castCreature(game, 1, 'Grizzly Bears', 'small')
      expect(game.state.stack).toHaveLength(2)
      game.resolve()
      expect(getCounterAmount(game.onBattlefield(1, 'eshki'), '+1/+1')).toBe(1)
      expect(game.seats[0].handCards).toHaveLength(0)
      game.resolve()
      castCreature(game, 1, 'Serra Angel', 'big')
      expect(game.state.stack).toHaveLength(2)
      game.resolve()
      expect(getCounterAmount(game.onBattlefield(1, 'eshki'), '+1/+1')).toBe(2)
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(game.seats[1].lifeTotal).toBe(20)
    })

    it('deals damage equal to its power to each opponent for a spell with power 6 or greater', () => {
      const game = table()
      game.put(1, "Eshki, Temur's Roar", 'eshki')
      castCreature(game, 1, 'Colossal Dreadmaw', 'dreadmaw')
      expect(game.state.stack).toHaveLength(2)
      game.resolve()
      expect(getCounterAmount(game.onBattlefield(1, 'eshki'), '+1/+1')).toBe(1)
      expect(game.seats[0].handCards).toHaveLength(1)
      const power = game.view(game.onBattlefield(1, 'eshki')).power
      expect(game.seats[1].lifeTotal).toBe(20 - power)
    })

    it('ignores a noncreature spell and an opponent\'s creature spell', () => {
      const game = table()
      game.put(1, "Eshki, Temur's Roar", 'eshki')
      game.trigger([{ type: 'spell-cast', cardId: 'growth', seatId: 1, typeLine: 'Instant' }])
      expect(game.state.stack).toHaveLength(0)
      game.trigger([{ type: 'spell-cast', cardId: 'theirs', seatId: 2, typeLine: 'Creature — Bear' }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Sulfuric Vortex', () => {
    const upkeep = (seatId: number) => [{ type: 'turn-upkeep-begins', seatId }]
    it("deals 2 damage to each player at the beginning of that player's upkeep", () => {
      const game = table()
      game.put(1, 'Sulfuric Vortex', 'vortex')
      game.state.activeSeatId = 2
      game.trigger(upkeep(2))
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].lifeTotal).toBe(20)
      game.state.activeSeatId = 1
      game.trigger(upkeep(1))
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(18)
    })

    it('makes a player who would gain life gain none, whoever controls the source', () => {
      const game = table()
      game.put(2, 'Sulfuric Vortex', 'vortex')
      game.view(game.onBattlefield(2, 'vortex')) // refreshes the battlefield's replacement effects
      game.seats[0].lifeTotal = 10
      expect(game.cast(1, 'Revitalize', 'revitalize')?.ok).toBe(true)
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(10)
      expect(game.seats[0].handCards).toHaveLength(1)
    })

    it('does not stop life gain when it is not on the battlefield', () => {
      const game = table()
      game.seats[0].lifeTotal = 10
      expect(game.cast(1, 'Revitalize', 'revitalize')?.ok).toBe(true)
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(13)
    })
  })

  describe('Farmstead', () => {
    const setup = () => {
      const game = table()
      game.put(1, 'Plains', 'land')
      game.put(1, 'Plains', 'other-land')
      game.put(1, 'Farmstead', 'farmstead').attachedToCardId = 'land'
      game.seats[0].manaCounters = { white: 2, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      game.seats[0].lifeTotal = 10
      return game
    }
    it('lets you pay {W}{W} at your upkeep to gain 1 life', () => {
      const game = setup()
      game.trigger([{ type: 'upkeep-begins', cardId: 'land', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      game.answer(1, { value: 'pay' })
      expect(game.seats[0].lifeTotal).toBe(11)
      expect(game.seats[0].manaCounters.white).toBe(0)
    })

    it('gains nothing and spends nothing when you decline', () => {
      const game = setup()
      game.trigger([{ type: 'upkeep-begins', cardId: 'land', seatId: 1 }])
      game.resolve()
      game.answer(1, { value: 'decline' })
      expect(game.seats[0].lifeTotal).toBe(10)
      expect(game.seats[0].manaCounters.white).toBe(2)
    })

    it('does not trigger for a land that is not enchanted', () => {
      const game = setup()
      game.trigger([{ type: 'upkeep-begins', cardId: 'other-land', seatId: 1 }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Custody Battle', () => {
    const setup = (lands: number) => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant')
      for (let index = 0; index < lands; index += 1) game.put(1, 'Mountain', `land-${index}`)
      game.put(1, 'Custody Battle', 'battle').attachedToCardId = 'giant'
      game.trigger([{ type: 'upkeep-begins', cardId: 'giant', seatId: 1 }])
      return game
    }
    it('gives the creature to the target opponent when you decline to sacrifice a land', () => {
      const game = setup(2)
      expect(game.state.stack.length + (game.state.pendingKeywordChoice ? 1 : 0)).toBeGreaterThan(0)
      if (game.state.pendingKeywordChoice?.decision?.type === 'chooseOption') game.answer(1, { value: '2' })
      game.resolve()
      game.answer(1, { cardIds: [] })
      expect(game.onBattlefield(1, 'giant')).toBeUndefined()
      expect(game.onBattlefield(2, 'giant')).toBeDefined()
      expect(game.ids(game.seats[0].battlefieldCards).filter((id: string) => id.startsWith('land-'))).toHaveLength(2)
    })

    it('keeps the creature when you sacrifice a land', () => {
      const game = setup(2)
      if (game.state.pendingKeywordChoice?.decision?.type === 'chooseOption') game.answer(1, { value: '2' })
      game.resolve()
      game.answer(1, { cardIds: ['land-0'] })
      expect(game.onBattlefield(1, 'giant')).toBeDefined()
      expect(game.onBattlefield(1, 'land-0')).toBeUndefined()
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
    })

    it('gives the creature away when you control no land to sacrifice', () => {
      const game = setup(0)
      if (game.state.pendingKeywordChoice?.decision?.type === 'chooseOption') game.answer(1, { value: '2' })
      game.resolve()
      expect(game.onBattlefield(2, 'giant')).toBeDefined()
    })
  })

  describe('Afiya Grove', () => {
    const upkeep = [{ type: 'upkeep-begins', cardId: 'grove', seatId: 1 }]
    it('enters with three +1/+1 counters', () => {
      const game = table()
      game.cast(1, 'Afiya Grove', 'grove')
      game.resolve()
      expect(getCounterAmount(game.onBattlefield(1, 'grove'), '+1/+1')).toBe(3)
    })

    it('moves a +1/+1 counter onto target creature at your upkeep', () => {
      const game = table()
      game.put(1, 'Afiya Grove', 'grove').counters = { '+1/+1': 3 }
      game.put(1, 'Grizzly Bears', 'bear')
      game.trigger(upkeep)
      expect(game.state.stack).toHaveLength(1)
      if (game.state.pendingKeywordChoice) game.answer(1, { value: 'bear' })
      game.resolve()
      expect(getCounterAmount(game.onBattlefield(1, 'grove'), '+1/+1')).toBe(2)
      expect(getCounterAmount(game.onBattlefield(1, 'bear'), '+1/+1')).toBe(1)
    })

    it('is sacrificed by its state trigger when it has no +1/+1 counters, and not before', () => {
      const game = table()
      game.put(1, 'Afiya Grove', 'grove').counters = { '+1/+1': 1 }
      game.trigger([])
      expect(game.state.stack).toHaveLength(0)
      delete game.onBattlefield(1, 'grove').counters
      game.trigger([])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.onBattlefield(1, 'grove')).toBeUndefined()
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['grove'])
    })
  })
})

describe("c8a-authored-permanents", () => {
  // C8A: authored definitions for permanents (round 19, pool C8).
  let cards: Map<string, any>
  const NAMES = ['Dawn of the Dead', 'Lulu, Loyal Hollyphant', 'Schema Thief', 'MacCready, Lamplight Mayor', "Greed's Gambit",
    'Grizzly Bears', 'Hill Giant', 'Juggernaut', 'Mountain', 'Island', 'Swamp', 'Plains', 'Sol Ring', 'Disenchant', 'Mindwhip Sliver', 'Fandaniel, Telophoroi Ascian', 'Muscle Sliver', 'Lightning Bolt', 'Ponder']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  // Answer every pending effect decision with its first options (all of the required ones for a multiple choice).
  const settle = (game: any, seatId = 1) => {
    for (let guard = 0; guard < 20 && game.state.pendingKeywordChoice; guard++) {
      const decision = game.state.pendingKeywordChoice.decision
      const options: any[] = decision?.options ?? []
      if (decision?.type === 'chooseObjects') {
        game.answer(seatId, { values: options.slice(0, Math.min(decision.max ?? 1, options.length)).map((option) => option.id) })
      } else game.answer(seatId, { value: options[0]?.id ?? options[0]?.value ?? 'yes' })
    }
  }

  describe('C8A permanent spells', () => {
    it('casts each card for its mana cost and resolves it onto the battlefield', () => {
      for (const [name, cost] of [['Dawn of the Dead', { black: 6 }], ['Lulu, Loyal Hollyphant', { white: 8 }],
        ['Schema Thief', { blue: 8 }], ['MacCready, Lamplight Mayor', { white: 8, black: 8 }], ["Greed's Gambit", { black: 8 }],
        ['Mindwhip Sliver', { black: 8 }], ['Fandaniel, Telophoroi Ascian', { black: 8 }]] as const) {
        const game = table()
        expect(game.cast(1, name, 'card')?.ok, name).toBe(true)
        expect(game.seats[0].manaCounters, name).toMatchObject(cost)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
    })
  })

  describe('Dawn of the Dead', () => {
    it('loses 1 life at your upkeep and may return a creature card with haste, exiled at the next end step', () => {
      const game = table()
      game.put(1, 'Dawn of the Dead', 'dawn')
      game.put(1, 'Grizzly Bears', 'bear', 'graveyardCards')
      game.put(1, 'Plains', 'land', 'graveyardCards')
      game.trigger([{ type: 'upkeep-begins', cardId: 'dawn', seatId: 1 }])
      expect(game.state.stack).toHaveLength(2)
      if (game.state.pendingKeywordChoice) game.answer(1, { value: 'bear' })
      for (let guard = 0; guard < 4 && (game.state.stack.length || game.state.pendingKeywordChoice); guard++) {
        if (game.state.pendingKeywordChoice) {
          const pending: any = game.state.pendingKeywordChoice
          const options: any[] = pending.decision?.options ?? []
          const pick = options.find((option) => option.value === 'bear') ?? options.find((option) => option.value === 'yes') ?? options[0]
          game.answer(1, { value: pick?.value ?? 'yes' })
        } else game.resolve()
      }
      expect(game.seats[0].lifeTotal).toBe(19)
      expect(game.onBattlefield(1, 'bear')).toBeDefined()
      expect(game.view(game.onBattlefield(1, 'bear')).keywords).toContain('Haste')
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['land'])
      expect(game.onBattlefield(1, 'bear').exileAtNextEndStepTurnNumber).toBe(game.state.turnNumber)
    })

    it('only loses life when there is no creature card in your graveyard to return', () => {
      const game = table()
      game.put(1, 'Dawn of the Dead', 'dawn')
      game.put(1, 'Plains', 'land', 'graveyardCards')
      game.trigger([{ type: 'upkeep-begins', cardId: 'dawn', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(19)
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['land'])
    })
  })

  describe('Lulu, Loyal Hollyphant', () => {
    const endStep = (game: any, left: boolean) => {
      if (left) game.state.permanentLeftBattlefieldTurnBySeatId = { 1: game.state.turnNumber }
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
    }
    it('puts a +1/+1 counter on each tapped creature you control, then untaps them, if a permanent left', () => {
      const game = table()
      game.put(1, 'Lulu, Loyal Hollyphant', 'lulu')
      game.put(1, 'Grizzly Bears', 'tapped').rotation = 90
      game.put(1, 'Grizzly Bears', 'untapped')
      game.put(2, 'Grizzly Bears', 'theirs').rotation = 90
      endStep(game, true)
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.view(game.onBattlefield(1, 'tapped')).power).toBe(3)
      expect(game.onBattlefield(1, 'tapped').rotation).toBe(0)
      expect(game.view(game.onBattlefield(1, 'untapped')).power).toBe(2)
      expect(game.view(game.onBattlefield(2, 'theirs')).power).toBe(2)
      expect(game.onBattlefield(2, 'theirs').rotation).toBe(90)
    })

    it('does nothing when no permanent you controlled left the battlefield this turn', () => {
      const game = table()
      game.put(1, 'Lulu, Loyal Hollyphant', 'lulu')
      game.put(1, 'Grizzly Bears', 'tapped').rotation = 90
      endStep(game, false)
      expect(game.state.stack).toHaveLength(0)
      expect(game.onBattlefield(1, 'tapped').rotation).toBe(90)
    })
  })

  describe('Schema Thief', () => {
    const combatDamage = (targetSeatId: number) => ({ type: 'damage-dealt', sourceCardId: 'thief', sourceControllerSeatId: 1,
      targetSeatId, amount: 2, combatDamage: true })
    it('copies target artifact the damaged player controls', () => {
      const game = table()
      game.put(1, 'Schema Thief', 'thief')
      game.put(1, 'Juggernaut', 'mine')
      game.put(2, 'Juggernaut', 'theirs')
      game.trigger([combatDamage(2)])
      expect(game.state.stack).toHaveLength(1)
      expect(targetCardIds(game.state)?.sort()).toEqual(['theirs'])
      game.answer(1, { value: 'theirs' })
      game.resolve()
      const juggernauts = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Juggernaut')
      expect(juggernauts).toHaveLength(2)
      expect(juggernauts.filter((card: any) => card.isToken)).toHaveLength(1)
    })

    it('has no target when the damaged player controls no artifact', () => {
      const game = table()
      game.put(1, 'Schema Thief', 'thief')
      game.put(1, 'Juggernaut', 'mine')
      game.put(2, 'Grizzly Bears', 'bear')
      game.trigger([combatDamage(2)])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('MacCready, Lamplight Mayor', () => {
    it('gives a creature you control with power 2 or less skulk until end of turn when it attacks', () => {
      const game = table()
      game.put(1, 'MacCready, Lamplight Mayor', 'mac')
      game.put(1, 'Grizzly Bears', 'bear')
      game.trigger([{ type: 'creature-attacks', cardId: 'bear', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.view(game.onBattlefield(1, 'bear')).keywords).toContain('Skulk')
    })

    it('does not give skulk to a creature with power 3 or more', () => {
      const game = table()
      game.put(1, 'MacCready, Lamplight Mayor', 'mac')
      game.put(1, 'Hill Giant', 'giant')
      game.trigger([{ type: 'creature-attacks', cardId: 'giant', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
    })

    it('makes the controller of an attacking creature with power 4 or greater lose 2 life and you gain 2', () => {
      const game = table()
      game.put(1, 'MacCready, Lamplight Mayor', 'mac')
      const big = game.put(2, 'Grizzly Bears', 'big')
      big.power = 4
      big.toughness = 4
      game.trigger([{ type: 'creature-attacks', cardId: 'big', seatId: 2, attackerSeatId: 2, defenderSeatId: 1, targetSeatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].lifeTotal).toBe(22)
    })

    it('ignores a creature with power 3 attacking you', () => {
      const game = table()
      game.put(1, 'MacCready, Lamplight Mayor', 'mac')
      game.put(2, 'Hill Giant', 'giant')
      game.trigger([{ type: 'creature-attacks', cardId: 'giant', seatId: 2, attackerSeatId: 2, defenderSeatId: 1, targetSeatId: 1 }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe("Greed's Gambit", () => {
    it('draws three, gains 6 and makes three flying Bats when it enters', () => {
      const game = table()
      game.cast(1, "Greed's Gambit", 'gambit')
      game.resolve()
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.seats[0].handCards).toHaveLength(3)
      expect(game.seats[0].lifeTotal).toBe(26)
      const bats = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Bat')
      expect(bats).toHaveLength(3)
      expect(game.view(bats[0])).toMatchObject({ power: 2, toughness: 1 })
    })

    it('discards, loses 2 life and sacrifices a creature at your end step', () => {
      const game = table()
      game.put(1, "Greed's Gambit", 'gambit')
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(1, 'Plains', 'hand', 'handCards')
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      settle(game)
      expect(game.seats[0].lifeTotal).toBe(18)
      expect(game.seats[0].handCards).toHaveLength(0)
      expect(game.onBattlefield(1, 'bear')).toBeUndefined()
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(expect.arrayContaining(['hand', 'bear']))
    })

    it('makes you discard up to three cards, lose 6 life and sacrifice up to three creatures when it leaves', () => {
      const game = table()
      game.put(1, "Greed's Gambit", 'gambit')
      game.put(1, 'Grizzly Bears', 'bear-1')
      game.put(1, 'Grizzly Bears', 'bear-2')
      game.put(1, 'Grizzly Bears', 'bear-3')
      game.put(1, 'Hill Giant', 'giant')
      for (const id of ['h1', 'h2', 'h3', 'h4']) game.put(1, 'Plains', id, 'handCards')
      expect(game.cast(2, 'Disenchant', 'disenchant', { targetCardId: 'gambit' })?.ok).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'gambit')).toBeUndefined()
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      settle(game)
      expect(game.seats[0].lifeTotal).toBe(14)
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.id.startsWith('bear') || card.id === 'giant')).toHaveLength(1)
    })

    it('does not trigger at an opponent\'s end step', () => {
      const game = table()
      game.put(1, "Greed's Gambit", 'gambit')
      game.trigger([{ type: 'turn-end-step-begins', seatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Mindwhip Sliver', () => {
    const activateOn = (game: any, cardId: string, seatId: number) => activateLandAbility(game.seats, game.state, 1, cardId, 0,
      undefined, undefined, seatId) as any
    it('lets every Sliver be sacrificed for {2} to make a player discard a card at random, as a sorcery', () => {
      const game = table()
      game.put(1, 'Mindwhip Sliver', 'mindwhip')
      game.put(1, 'Muscle Sliver', 'muscle')
      game.put(2, 'Plains', 'held-1', 'handCards')
      game.put(2, 'Plains', 'held-2', 'handCards')
      const activated = activateOn(game, 'muscle', 2)
      expect(activated.ok, activated.error).toBe(true)
      expect(game.onBattlefield(1, 'muscle')).toBeUndefined()
      game.resolve()
      expect(game.seats[1].handCards).toHaveLength(1)
      expect(game.seats[1].graveyardCards).toHaveLength(1)
      expect(game.seats[0].manaCounters.colorless + game.seats[0].manaCounters.white).toBeLessThan(18)
    })

    it('cannot be activated outside your main phase with an empty stack, or by a non-Sliver', () => {
      const game = table()
      game.put(1, 'Mindwhip Sliver', 'mindwhip')
      game.put(1, 'Grizzly Bears', 'bear')
      expect(activateOn(game, 'bear', 2).ok).toBe(false)
      game.state.step = 'combat'
      expect(activateOn(game, 'mindwhip', 2).ok).toBe(false)
      expect(game.onBattlefield(1, 'mindwhip')).toBeDefined()
    })
  })

  describe('Fandaniel, Telophoroi Ascian', () => {
    it('surveils 1 whenever you cast an instant or sorcery spell, but not a creature spell', () => {
      const game = table()
      game.put(1, 'Fandaniel, Telophoroi Ascian', 'fandaniel')
      expect(game.cast(1, 'Grizzly Bears', 'bear')?.ok).toBe(true)
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.state.pendingKeywordChoice).toBeFalsy()
      game.state.stack = []
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 })?.ok).toBe(true)
      expect(game.state.stack).toHaveLength(2)
    })

    it('has each opponent sacrifice a nontoken creature or lose 2 life per instant and sorcery card in your graveyard', () => {
      const game = table()
      game.put(1, 'Fandaniel, Telophoroi Ascian', 'fandaniel')
      game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards')
      game.put(1, 'Ponder', 'ponder', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'dead', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.state.pendingKeywordChoice).toBeTruthy()
      game.answer(2, { values: [] })
      expect(game.seats[1].lifeTotal).toBe(16)
      expect(game.onBattlefield(2, 'theirs')).toBeDefined()
    })

    it('lets the opponent sacrifice a nontoken creature to avoid the life loss, and never offers a token', () => {
      const game = table()
      game.put(1, 'Fandaniel, Telophoroi Ascian', 'fandaniel')
      game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'theirs')
      const token = game.put(2, 'Grizzly Bears', 'token')
      token.isToken = true
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      game.resolve()
      const options: any[] = (game.state.pendingKeywordChoice as any).decision.options
      expect(options.map((option) => option.id)).toEqual(['theirs'])
      game.answer(2, { values: ['theirs'] })
      expect(game.seats[1].lifeTotal).toBe(20)
      expect(game.onBattlefield(2, 'theirs')).toBeUndefined()
      expect(game.onBattlefield(2, 'token')).toBeDefined()
    })
  })
})

describe("c8b-authored-permanents", () => {
  // C8B: authored definitions for permanents (round 19, pool C8).
  let cards: Map<string, any>
  const NAMES = ['Pyreswipe Hawk', 'Omega, Heartless Evolution', 'Monstrous Vortex', 'Teysa, Opulent Oligarch',
    'Quest for the Holy Relic', 'Grizzly Bears', 'Hill Giant', 'Juggernaut', 'Sol Ring', 'Command Tower', 'Forest', 'Mountain',
    'Skullclamp', 'Thran Dynamo', 'Island', 'Galadriel of Lothlórien', 'Archghoul of Thraben', 'Diregraf Ghoul', 'Murder']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const settle = (game: any, seatId = 1) => {
    for (let guard = 0; guard < 20 && game.state.pendingKeywordChoice; guard++) {
      const decision = game.state.pendingKeywordChoice.decision
      const options: any[] = decision?.options ?? []
      if (decision?.type === 'chooseObjects') {
        game.answer(seatId, { values: options.slice(0, Math.min(decision.max ?? 1, options.length)).map((option) => option.id) })
      } else game.answer(seatId, { value: options[0]?.id ?? options[0]?.value ?? 'yes' })
    }
  }

  describe('C8B permanent spells', () => {
    it('casts each card for its mana cost and resolves it onto the battlefield', () => {
      for (const [name, cost] of [['Pyreswipe Hawk', { red: 7 }], ['Omega, Heartless Evolution', { green: 8, blue: 8 }],
        ['Monstrous Vortex', { green: 8 }], ['Teysa, Opulent Oligarch', { white: 8, black: 8 }],
        ['Quest for the Holy Relic', { white: 8 }], ['Galadriel of Lothlórien', { green: 8, blue: 8 }], ['Archghoul of Thraben', { black: 8 }]] as const) {
        const game = table()
        expect(game.cast(1, name, 'card')?.ok, name).toBe(true)
        expect(game.seats[0].manaCounters, name).toMatchObject(cost)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
    })
  })

  describe('Pyreswipe Hawk', () => {
    it('gets +X/+0 when it attacks, X the greatest mana value among artifacts you control', () => {
      const game = table()
      game.put(1, 'Pyreswipe Hawk', 'hawk')
      game.put(1, 'Sol Ring', 'ring')
      game.put(1, 'Juggernaut', 'jug')
      game.put(2, 'Thran Dynamo', 'theirs')
      const base = game.view(game.onBattlefield(1, 'hawk')).power
      game.trigger([{ type: 'creature-attacks', cardId: 'hawk', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.view(game.onBattlefield(1, 'hawk')).power).toBe(base + 4)
    })

    it('ignores another creature attacking', () => {
      const game = table()
      game.put(1, 'Pyreswipe Hawk', 'hawk')
      game.put(1, 'Grizzly Bears', 'bear')
      game.trigger([{ type: 'creature-attacks', cardId: 'bear', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
    })

    it('gains control of up to one target artifact when you expend 6, and can decline the target', () => {
      const game = table()
      game.put(1, 'Pyreswipe Hawk', 'hawk')
      game.put(2, 'Juggernaut', 'theirs')
      game.put(2, 'Grizzly Bears', 'bear')
      game.trigger([{ type: 'mana-expended', seatId: 1, amount: 6 }])
      expect(game.state.stack).toHaveLength(1)
      expect(targetCardIds(game.state)?.sort()).toEqual(['theirs'])
      game.answer(1, { value: 'theirs' })
      game.resolve()
      expect(game.onBattlefield(1, 'theirs')).toBeDefined()
      expect(game.onBattlefield(2, 'theirs')).toBeUndefined()
      game.trigger([{ type: 'mana-expended', seatId: 2, amount: 6 }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Omega, Heartless Evolution', () => {
    it('taps up to one nonland permanent of each opponent, stuns it and gains life for each nonbasic land you control', () => {
      const game = table()
      game.put(1, 'Command Tower', 'tower-1')
      game.put(1, 'Command Tower', 'tower-2')
      game.put(1, 'Forest', 'forest')
      game.put(2, 'Grizzly Bears', 'bear')
      game.put(2, 'Mountain', 'mountain')
      game.cast(1, 'Omega, Heartless Evolution', 'omega')
      game.resolve()
      expect(game.state.stack).toHaveLength(1)
      expect(targetCardIds(game.state)?.sort()).toEqual(['bear'])
      game.answer(1, { values: ['bear'] })
      game.resolve()
      const bear = game.onBattlefield(2, 'bear')
      expect(bear.rotation).toBe(90)
      expect(getCounterAmount(bear, 'stun')).toBe(2)
      expect(game.seats[0].lifeTotal).toBe(22)
      expect(game.onBattlefield(2, 'mountain').rotation).toBe(0)
    })

    it('gains no life and stuns nothing without nonbasic lands, and never targets a land', () => {
      const game = table()
      game.put(1, 'Forest', 'forest')
      game.put(2, 'Mountain', 'mountain')
      game.put(2, 'Grizzly Bears', 'bear')
      game.cast(1, 'Omega, Heartless Evolution', 'omega')
      game.resolve()
      expect(targetCardIds(game.state)).toEqual(['bear'])
      game.answer(1, { values: ['bear'] })
      game.resolve()
      expect(game.onBattlefield(2, 'bear').rotation).toBe(90)
      expect(getCounterAmount(game.onBattlefield(2, 'bear'), 'stun')).toBe(0)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('Monstrous Vortex', () => {
    it('discovers X, X the mana value of a creature spell with power 5 or greater you cast', () => {
      const game = table()
      game.put(1, 'Monstrous Vortex', 'vortex')
      game.seats[0].mainDeck.push(structuredClone({ ...cards.get('Sol Ring'), id: 'found', ownerSeatId: 1 }))
      expect(game.cast(1, 'Juggernaut', 'jug')?.ok).toBe(true)
      expect(game.state.stack).toHaveLength(2)
      game.resolve()
      // The trigger resolved first (it is above the spell): discover 4 found Sol Ring (mana value 1).
      expect(game.state.stack).toHaveLength(1)
      expect(game.seats[0].pendingDiscover).toMatchObject({ manaValue: 4, card: { id: 'found' } })
    })

    it('does not trigger for a creature spell with power 4 or less, or an opponent\'s spell', () => {
      const game = table()
      game.put(1, 'Monstrous Vortex', 'vortex')
      expect(game.cast(1, 'Grizzly Bears', 'bear')?.ok).toBe(true)
      expect(game.state.stack).toHaveLength(1)
      const other = table()
      other.state.activeSeatId = 2
      other.put(1, 'Monstrous Vortex', 'vortex')
      expect(other.cast(2, 'Juggernaut', 'jug')?.ok).toBe(true)
      expect(other.state.stack).toHaveLength(1)
    })
  })

  describe('Teysa, Opulent Oligarch', () => {
    const clues = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Clue')
    it('investigates at your end step for each opponent who lost life this turn', () => {
      const game = table()
      game.put(1, 'Teysa, Opulent Oligarch', 'teysa')
      game.state.lifeLostBySeatThisTurn = { 2: 3 }
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(clues(game)).toHaveLength(1)
    })

    it('does not investigate when no opponent lost life, even if you did', () => {
      const game = table()
      game.put(1, 'Teysa, Opulent Oligarch', 'teysa')
      game.state.lifeLostBySeatThisTurn = { 1: 4 }
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      game.resolve()
      expect(clues(game)).toHaveLength(0)
    })

    it('makes a 1/1 flying Spirit when a Clue you control is sacrificed, only once each turn', () => {
      const game = table()
      game.put(1, 'Teysa, Opulent Oligarch', 'teysa')
      game.state.lifeLostBySeatThisTurn = { 2: 1 }
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      game.resolve()
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      game.resolve()
      const [first, second] = clues(game)
      expect(second).toBeDefined()
      for (const clue of [first, second]) {
        const activated = game.activate(clue.id)
        expect(activated.ok, activated.error).toBe(true)
        game.resolve()
        game.state.stack.length && game.resolve()
      }
      const spirits = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Spirit')
      expect(spirits).toHaveLength(1)
      expect(game.view(spirits[0])).toMatchObject({ power: 1, toughness: 1 })
      expect(game.view(spirits[0]).keywords).toContain('Flying')
    })

    it('ignores a Clue an opponent controls going to the graveyard', () => {
      const game = table()
      game.put(1, 'Teysa, Opulent Oligarch', 'teysa')
      game.put(2, 'Grizzly Bears', 'bear')
      game.trigger([{ type: 'permanent-left-battlefield', cardId: 'x', seatId: 2, destination: 'graveyard', typeLine: 'Token Artifact — Clue' }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Quest for the Holy Relic', () => {
    it('may put a quest counter on itself whenever you cast a creature spell, not for other spells', () => {
      const game = table()
      game.put(1, 'Quest for the Holy Relic', 'quest')
      expect(game.cast(1, 'Grizzly Bears', 'bear')?.ok).toBe(true)
      expect(game.state.stack).toHaveLength(2)
      game.resolve()
      if (game.state.pendingKeywordChoice) game.answer(1, { value: 'yes' })
      expect(getCounterAmount(game.onBattlefield(1, 'quest'), 'quest')).toBe(1)
      const declined = table()
      declined.put(1, 'Quest for the Holy Relic', 'quest')
      declined.cast(1, 'Grizzly Bears', 'bear')
      declined.resolve()
      if (declined.state.pendingKeywordChoice) declined.answer(1, { value: 'no' })
      expect(getCounterAmount(declined.onBattlefield(1, 'quest'), 'quest')).toBe(0)
      const noncreature = table()
      noncreature.put(1, 'Quest for the Holy Relic', 'quest')
      noncreature.cast(1, 'Sol Ring', 'ring')
      expect(noncreature.state.stack).toHaveLength(1)
    })

    it('needs five quest counters, then searches for an Equipment, puts it onto the battlefield attached to a creature you control', () => {
      const game = table()
      const quest = game.put(1, 'Quest for the Holy Relic', 'quest')
      game.put(1, 'Grizzly Bears', 'bear')
      game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Skullclamp')), id: 'clamp', ownerSeatId: 1 })
      ;(quest as any).questCounters = 4
      expect(game.activate('quest').ok).toBe(false)
      expect(game.onBattlefield(1, 'quest')).toBeDefined()
      ;(quest as any).questCounters = 5
      const activated = game.activate('quest')
      expect(activated.ok, activated.error).toBe(true)
      expect(game.onBattlefield(1, 'quest')).toBeUndefined()
      game.resolve()
      expect(game.seats[0].pendingLandcycling?.candidateCardIds).toEqual(['clamp'])
      const found = (resolveLandcycling as any)(game.seats[0], 'clamp', undefined, false, game.state, game.seats)
      expect(found.destination).toBe('battlefield')
      game.resolve()
      expect(game.state.pendingKeywordChoice).toBeFalsy()
      expect(game.onBattlefield(1, 'clamp')).toBeDefined()
      expect(game.view(game.onBattlefield(1, 'bear'))).toMatchObject({ power: 3, toughness: 1 })
    })

    it('leaves the Equipment unattached when you control no creature', () => {
      const game = table()
      const quest = game.put(1, 'Quest for the Holy Relic', 'quest')
      game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Skullclamp')), id: 'clamp', ownerSeatId: 1 })
      ;(quest as any).questCounters = 5
      expect(game.activate('quest').ok).toBe(true)
      game.resolve()
      ;(resolveLandcycling as any)(game.seats[0], 'clamp', undefined, false, game.state, game.seats)
      game.resolve()
      expect(game.state.pendingKeywordChoice).toBeFalsy()
      expect(game.onBattlefield(1, 'clamp')).toBeDefined()
    })
  })

  describe('Galadriel of Lothlórien', () => {
    it('scries 3 when the Ring tempts you and you chose another creature as your Ring-bearer, not Galadriel herself', () => {
      const game = table()
      game.put(1, 'Galadriel of Lothlórien', 'galadriel')
      game.put(1, 'Grizzly Bears', 'bear')
      game.trigger([{ type: 'ring-tempted', seatId: 1, cardId: 'galadriel', level: 1 }])
      expect(game.state.stack).toHaveLength(0)
      game.trigger([{ type: 'ring-tempted', seatId: 1, cardId: 'bear', level: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.seats[0].pendingInspection).toBe('scry')
      expect(game.seats[0].pendingInspectionCount).toBe(3)
    })

    it('may reveal the top card when you scry and puts a land onto the battlefield tapped, a nonland stays on top', () => {
      const game = table()
      game.put(1, 'Galadriel of Lothlórien', 'galadriel')
      game.trigger([{ type: 'scry-completed', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      settle(game)
      const land = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Island')
      expect(land).toBeDefined()
      expect(land.rotation).toBe(90)
      expect(game.seats[0].mainDeck).toHaveLength(3)

      const second = table()
      second.put(1, 'Galadriel of Lothlórien', 'galadriel')
      second.seats[0].mainDeck.push({ ...structuredClone(cards.get('Sol Ring')), id: 'ring', ownerSeatId: 1 })
      second.trigger([{ type: 'scry-completed', seatId: 1 }])
      second.resolve()
      settle(second)
      expect(second.seats[0].mainDeck[second.seats[0].mainDeck.length - 1].id).toBe('ring')
      expect(second.seats[0].battlefieldCards.map((card: any) => card.name)).toEqual(['Galadriel of Lothlórien'])
    })

    it('can decline to reveal', () => {
      const game = table()
      game.put(1, 'Galadriel of Lothlórien', 'galadriel')
      game.trigger([{ type: 'scry-completed', seatId: 1 }])
      game.resolve()
      game.answer(1, { value: 'no' })
      expect(game.seats[0].battlefieldCards.map((card: any) => card.name)).toEqual(['Galadriel of Lothlórien'])
    })
  })

  describe('Archghoul of Thraben', () => {
    const kill = (game: any, id: string) => {
      expect(game.cast(2, 'Murder', `murder-${id}`, { targetCardId: id })?.ok).toBe(true)
      game.resolve()
    }
    it('lets you take a Zombie card from the top of your library when another Zombie you control dies', () => {
      const game = table()
      game.put(1, 'Archghoul of Thraben', 'ghoul')
      game.put(1, 'Diregraf Ghoul', 'zombie')
      game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Diregraf Ghoul')), id: 'top-zombie', ownerSeatId: 1 })
      kill(game, 'zombie')
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      settle(game)
      expect(game.ids(game.seats[0].handCards)).toEqual(['top-zombie'])
      expect(game.seats[0].mainDeck).toHaveLength(4)
    })

    it('may put a card that is not taken (a non-Zombie) into your graveyard, or leave it on top', () => {
      const game = table()
      game.put(1, 'Archghoul of Thraben', 'ghoul')
      game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Sol Ring')), id: 'ring', ownerSeatId: 1 })
      kill(game, 'ghoul')
      game.resolve()
      expect(game.ids(game.seats[0].handCards)).toEqual([])
      game.answer(1, { value: 'yes' })
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(expect.arrayContaining(['ring']))

      const keep = table()
      keep.put(1, 'Archghoul of Thraben', 'ghoul')
      keep.seats[0].mainDeck.push({ ...structuredClone(cards.get('Sol Ring')), id: 'ring', ownerSeatId: 1 })
      kill(keep, 'ghoul')
      keep.resolve()
      keep.answer(1, { value: 'no' })
      expect(keep.seats[0].mainDeck[keep.seats[0].mainDeck.length - 1].id).toBe('ring')
    })

    it('does not trigger for a creature that is not a Zombie or one an opponent controls', () => {
      const game = table()
      game.put(1, 'Archghoul of Thraben', 'ghoul')
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(2, 'Diregraf Ghoul', 'theirs')
      kill(game, 'bear')
      expect(game.state.stack).toHaveLength(0)
      kill(game, 'theirs')
      expect(game.state.stack).toHaveLength(0)
    })
  })
})
