// Consolidated test suite (4 original files).
import { beforeAll, describe, expect, it } from 'vitest'
import { adjustPermanentCounter, getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { activateLandAbility } from '../server/rules-engine.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { table as makeTable } from './support/c3-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { targetCardIds } from './support/trigger-targets'

describe("c8c-authored-permanents", () => {
  // C8C: authored definitions for permanents (round 19, pool C8).
  let cards: Map<string, any>
  const NAMES = ['Tomb Tyrant', 'Magus of the Scroll', 'Keen Duelist', 'Conundrum Sphinx', 'Grizzly Bears', 'Hill Giant',
    'Diregraf Ghoul', 'Sol Ring', 'Juggernaut', 'Island', 'Mountain', 'Swamp', 'Lightning Bolt', 'Cyclops Superconductor', 'Murder', 'Master of Ceremonies', 'Black Widow, Super Spy', "Mishra's War Machine"]
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const library = (game: any, seatId: number, ...names: string[]) => {
    game.seats[seatId - 1].mainDeck = names.map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${seatId}-${index}`, ownerSeatId: seatId }))
  }

  describe('C8C permanent spells', () => {
    it('casts each card for its mana cost and resolves it onto the battlefield', () => {
      for (const [name, cost] of [['Tomb Tyrant', { black: 8 }], ['Magus of the Scroll', { red: 8 }],
        ['Keen Duelist', { black: 8 }], ['Conundrum Sphinx', { blue: 7 }], ['Cyclops Superconductor', { blue: 8, red: 8 }], ['Master of Ceremonies', { white: 8 }], ['Black Widow, Super Spy', { black: 8 }], ["Mishra's War Machine", {}]] as const) {
        const game = table()
        expect(game.cast(1, name, 'card')?.ok, name).toBe(true)
        expect(game.seats[0].manaCounters, name).toMatchObject(cost)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
    })
  })

  describe('Tomb Tyrant', () => {
    const zombies = (game: any, count: number) => {
      for (let index = 0; index < count; index += 1) game.put(1, 'Diregraf Ghoul', `dead-${index}`, 'graveyardCards')
    }
    it('gives other Zombies you control +1/+1', () => {
      const game = table()
      game.put(1, 'Tomb Tyrant', 'tyrant')
      game.put(1, 'Diregraf Ghoul', 'zombie')
      game.put(2, 'Diregraf Ghoul', 'theirs')
      const base = game.view(game.onBattlefield(2, 'theirs'))
      expect(game.view(game.onBattlefield(1, 'zombie'))).toMatchObject({ power: base.power + 1, toughness: base.toughness + 1 })
      expect(game.view(game.onBattlefield(1, 'tyrant'))).toMatchObject({ power: 3, toughness: 3 })
    })

    it('sacrifices a creature to return a Zombie creature card at random from your graveyard, with three of them in it', () => {
      const game = table()
      game.put(1, 'Tomb Tyrant', 'tyrant')
      game.put(1, 'Grizzly Bears', 'fodder')
      zombies(game, 3)
      game.put(1, 'Grizzly Bears', 'dead-bear', 'graveyardCards')
      const activated = game.activate('tyrant', { additional: ['fodder'] })
      expect(activated.ok, activated.error).toBe(true)
      expect(game.onBattlefield(1, 'fodder')).toBeUndefined()
      game.resolve()
      const returned = game.seats[0].battlefieldCards.filter((card: any) => card.id.startsWith('dead-'))
      expect(returned).toHaveLength(1)
      expect(returned[0].name).toBe('Diregraf Ghoul')
      expect(game.ids(game.seats[0].graveyardCards).filter((id: string) => id === 'dead-bear')).toHaveLength(1)
      expect(game.seats[0].graveyardCards).toHaveLength(4)
    })

    it('can\'t be activated with only two Zombie creature cards in your graveyard or on an opponent\'s turn', () => {
      const game = table()
      game.put(1, 'Tomb Tyrant', 'tyrant')
      game.put(1, 'Grizzly Bears', 'fodder')
      zombies(game, 2)
      expect(game.activate('tyrant', { additional: ['fodder'] }).ok).toBe(false)
      expect(game.onBattlefield(1, 'fodder')).toBeDefined()
      zombies(game, 3)
      game.state.activeSeatId = 2
      expect(game.activate('tyrant', { additional: ['fodder'] }).ok).toBe(false)
      expect(game.onBattlefield(1, 'fodder')).toBeDefined()
    })
  })

  describe('Magus of the Scroll', () => {
    const activateAt = (game: any, targetSeatId: number) => activateLandAbility(game.seats, game.state, 1, 'magus', 0,
      undefined, undefined, targetSeatId) as any
    it('names a card, reveals a random card from your hand and deals 2 damage to any target if it matches', () => {
      const game = table()
      game.put(1, 'Magus of the Scroll', 'magus')
      game.put(1, 'Lightning Bolt', 'bolt', 'handCards')
      const activated = activateAt(game, 2)
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      game.answer(1, { value: 'Lightning Bolt' })
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.ids(game.seats[0].handCards)).toEqual(['bolt'])
    })

    it('deals no damage when the revealed card has another name, and can target a creature', () => {
      const game = table()
      game.put(1, 'Magus of the Scroll', 'magus')
      game.put(1, 'Sol Ring', 'ring', 'handCards')
      game.put(2, 'Grizzly Bears', 'bear')
      const activated = activateLandAbility(game.seats, game.state, 1, 'magus', 0, 'bear') as any
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      game.answer(1, { value: 'Lightning Bolt' })
      expect(game.onBattlefield(2, 'bear').damageMarked).toBe(0)
      const hit = table()
      hit.put(1, 'Magus of the Scroll', 'magus')
      hit.put(1, 'Sol Ring', 'ring', 'handCards')
      hit.put(2, 'Grizzly Bears', 'bear')
      expect((activateLandAbility(hit.seats, hit.state, 1, 'magus', 0, 'bear') as any).ok).toBe(true)
      hit.resolve()
      hit.answer(1, { value: 'Sol Ring' })
      expect(hit.seats[1].battlefieldCards.find((card: any) => card.id === 'bear')).toBeUndefined()
    })

    it('does nothing with an empty hand and needs {3}', () => {
      const game = table()
      game.put(1, 'Magus of the Scroll', 'magus')
      expect(activateAt(game, 2).ok).toBe(true)
      game.resolve()
      game.answer(1, { value: 'Lightning Bolt' })
      expect(game.seats[1].lifeTotal).toBe(20)
      const broke = table()
      broke.put(1, 'Magus of the Scroll', 'magus')
      broke.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
      expect(activateAt(broke, 2).ok).toBe(false)
    })
  })

  describe('Keen Duelist', () => {
    it('makes you and target opponent each reveal the top card, lose life equal to the other\'s mana value and take your cards', () => {
      const game = table()
      game.put(1, 'Keen Duelist', 'duelist')
      library(game, 1, 'Island', 'Sol Ring')
      library(game, 2, 'Island', 'Juggernaut')
      game.trigger([{ type: 'upkeep-begins', cardId: 'duelist', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      if (game.state.pendingKeywordChoice) game.answer(1, { value: '2' })
      game.resolve()
      // Your top card is Sol Ring (mana value 1), the opponent's Juggernaut (mana value 4).
      expect(game.seats[0].lifeTotal).toBe(16)
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.seats[0].handCards.map((card: any) => card.name)).toEqual(['Sol Ring'])
      expect(game.seats[1].handCards.map((card: any) => card.name)).toEqual(['Juggernaut'])
      expect(game.seats[0].mainDeck).toHaveLength(1)
      expect(game.seats[1].mainDeck).toHaveLength(1)
    })

    it('loses life only for the other player\'s card: a land on top costs nothing', () => {
      const game = table()
      game.put(1, 'Keen Duelist', 'duelist')
      library(game, 1, 'Island', 'Sol Ring')
      library(game, 2, 'Island', 'Island')
      game.trigger([{ type: 'upkeep-begins', cardId: 'duelist', seatId: 1 }])
      if (game.state.pendingKeywordChoice) game.answer(1, { value: '2' })
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.seats[1].lifeTotal).toBe(19)
    })
  })

  describe('Conundrum Sphinx', () => {
    const attack = (game: any) => game.trigger([{ type: 'creature-attacks', cardId: 'sphinx', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])
    it('has each player name a card: a right guess takes the revealed top card, a wrong one puts it on the bottom', () => {
      const game = table()
      game.put(1, 'Conundrum Sphinx', 'sphinx')
      library(game, 1, 'Island', 'Sol Ring', 'Mountain')
      library(game, 2, 'Island', 'Island', 'Swamp')
      attack(game)
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect((game.state.pendingKeywordChoice as any).chooserSeatId).toBe(1)
      game.answer(1, { value: 'Mountain' })
      expect((game.state.pendingKeywordChoice as any).chooserSeatId).toBe(2)
      // BF2: nothing is revealed or moved before every player has named a card.
      expect(game.seats[0].handCards).toHaveLength(0)
      expect(game.seats[0].mainDeck.map((card: any) => card.name)).toEqual(['Island', 'Sol Ring', 'Mountain'])
      game.answer(2, { value: 'Island' })
      expect(game.seats[0].handCards.map((card: any) => card.name)).toEqual(['Mountain'])
      expect(game.seats[0].mainDeck.map((card: any) => card.name)).toEqual(['Island', 'Sol Ring'])
      expect(game.seats[1].handCards).toHaveLength(0)
      expect(game.seats[1].mainDeck.map((card: any) => card.name)).toEqual(['Swamp', 'Island', 'Island'])
    })

    it('puts a wrongly named top card on the bottom of your library', () => {
      const game = table()
      game.put(1, 'Conundrum Sphinx', 'sphinx')
      library(game, 1, 'Island', 'Sol Ring', 'Mountain')
      library(game, 2, 'Island', 'Island', 'Swamp')
      attack(game)
      game.resolve()
      game.answer(1, { value: 'Island' })
      game.answer(2, { value: 'Swamp' })
      expect(game.seats[0].handCards).toHaveLength(0)
      expect(game.seats[0].mainDeck.map((card: any) => card.name)).toEqual(['Mountain', 'Island', 'Sol Ring'])
      expect(game.seats[1].handCards.map((card: any) => card.name)).toEqual(['Swamp'])
    })

    it('does not trigger when another creature attacks', () => {
      const game = table()
      game.put(1, 'Conundrum Sphinx', 'sphinx')
      game.put(1, 'Grizzly Bears', 'bear')
      game.trigger([{ type: 'creature-attacks', cardId: 'bear', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Cyclops Superconductor', () => {
    const kill = (game: any) => {
      expect(game.cast(2, 'Murder', 'murder', { targetCardId: 'cyclops' })?.ok).toBe(true)
      game.resolve()
    }
    it('gives you three energy counters when it enters', () => {
      const game = table()
      game.cast(1, 'Cyclops Superconductor', 'cyclops')
      game.resolve()
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.seats[0].energyCounters).toBe(3)
    })

    it('may pay three energy when it dies to deal damage equal to its power to any target', () => {
      const game = table()
      game.put(1, 'Cyclops Superconductor', 'cyclops')
      game.seats[0].energyCounters = 3
      game.put(2, 'Hill Giant', 'giant')
      kill(game)
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      game.answer(1, { value: 'yes' })
      game.answer(1, { value: '2' })
      game.resolve()
      expect(game.seats[0].energyCounters).toBe(0)
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.onBattlefield(2, 'giant').damageMarked).toBe(0)
    })

    it('can decline, and does nothing with fewer than three energy counters', () => {
      const declined = table()
      declined.put(1, 'Cyclops Superconductor', 'cyclops')
      declined.seats[0].energyCounters = 3
      kill(declined)
      declined.resolve()
      declined.answer(1, { value: 'no' })
      expect(declined.seats[0].energyCounters).toBe(3)
      expect(declined.seats[1].lifeTotal).toBe(20)
      const poor = table()
      poor.put(1, 'Cyclops Superconductor', 'cyclops')
      poor.seats[0].energyCounters = 2
      kill(poor)
      poor.resolve()
      expect(poor.state.pendingKeywordChoice).toBeFalsy()
      expect(poor.seats[0].energyCounters).toBe(2)
    })
  })

  describe('Master of Ceremonies', () => {
    const upkeep = (choice: string) => {
      const game = table()
      game.put(1, 'Master of Ceremonies', 'master')
      game.trigger([{ type: 'upkeep-begins', cardId: 'master', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect((game.state.pendingKeywordChoice as any).chooserSeatId).toBe(2)
      game.answer(2, { value: choice })
      return game
    }
    const named = (game: any, seat: number, name: string) => game.seats[seat].battlefieldCards.filter((card: any) => card.name === name)
    it('gives you and the opponent each a Treasure when they choose money', () => {
      const game = upkeep('money')
      expect(named(game, 0, 'Treasure')).toHaveLength(1)
      expect(named(game, 1, 'Treasure')).toHaveLength(1)
      expect(named(game, 0, 'Citizen')).toHaveLength(0)
      expect(game.seats[0].handCards).toHaveLength(0)
    })

    it('gives you and the opponent each a 1/1 green and white Citizen when they choose friends', () => {
      const game = upkeep('friends')
      expect(named(game, 0, 'Citizen')).toHaveLength(1)
      expect(named(game, 1, 'Citizen')).toHaveLength(1)
      expect(game.view(named(game, 1, 'Citizen')[0])).toMatchObject({ power: 1, toughness: 1 })
      expect(named(game, 0, 'Treasure')).toHaveLength(0)
    })

    it('has you and the opponent each draw a card when they choose secrets, and only the opponent chooses', () => {
      const game = upkeep('secrets')
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(game.seats[1].handCards).toHaveLength(1)
      expect(game.seats[0].battlefieldCards.map((card: any) => card.name)).toEqual(['Master of Ceremonies'])
    })
  })

  describe('Black Widow, Super Spy', () => {
    const hit = (game: any) => game.trigger([{ type: 'damage-dealt', sourceCardId: 'widow', sourceControllerSeatId: 1, targetSeatId: 2,
      amount: 2, combatDamage: true }])
    const setup = () => {
      const game = table()
      game.put(1, 'Black Widow, Super Spy', 'widow')
      library(game, 2, 'Sol Ring', 'Island', 'Mountain')
      library(game, 1, 'Swamp')
      hit(game)
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      return game
    }
    it('makes the damaged player exile cards until a nonland card, then lets you put a +1/+1 counter on her', () => {
      const game = setup()
      expect(game.seats[1].mainDeck).toHaveLength(0)
      expect(game.seats[1].exileCards.map((card: any) => card.name)).toEqual(['Mountain', 'Island', 'Sol Ring'])
      game.answer(1, { value: 'yes' })
      expect(game.view(game.onBattlefield(1, 'widow'))).toMatchObject({ power: 3, toughness: 2 })
      expect(game.seats[1].exileCards.find((card: any) => card.name === 'Sol Ring').landImpulsePermission).toBeUndefined()
      expect(game.seats[0].mainDeck).toHaveLength(1)
    })

    it('lets you cast the exiled nonland card this turn with mana of any type if you decline the counter', () => {
      const game = setup()
      game.answer(1, { value: 'no' })
      const ring = game.seats[1].exileCards.find((card: any) => card.name === 'Sol Ring')
      expect(ring.landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'castNonland', duration: 'endOfCurrentTurn', anyTypeMana: true })
      expect(game.seats[1].exileCards.find((card: any) => card.name === 'Island').landImpulsePermission).toBeUndefined()
      expect(game.view(game.onBattlefield(1, 'widow'))).toMatchObject({ power: 2, toughness: 1 })
    })

    it('does not trigger for damage dealt by another creature', () => {
      const game = table()
      game.put(1, 'Black Widow, Super Spy', 'widow')
      game.put(1, 'Grizzly Bears', 'bear')
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'bear', sourceControllerSeatId: 1, targetSeatId: 2, amount: 2, combatDamage: true }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe("Mishra's War Machine", () => {
    const upkeep = (hand: string[]) => {
      const game = table()
      game.put(1, "Mishra's War Machine", 'machine')
      hand.forEach((name, index) => game.put(1, name, `hand-${index}`, 'handCards'))
      game.trigger([{ type: 'upkeep-begins', cardId: 'machine', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      return game
    }
    it('deals 3 damage to you and taps itself unless you discard a card', () => {
      const game = upkeep(['Grizzly Bears'])
      game.answer(1, { value: 'decline' })
      expect(game.seats[0].lifeTotal).toBe(17)
      expect(game.onBattlefield(1, 'machine').rotation).toBe(90)
      expect(game.seats[0].handCards).toHaveLength(1)
    })

    it('does nothing when you discard a card', () => {
      const game = upkeep(['Grizzly Bears'])
      game.answer(1, { value: 'hand-0' })
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.onBattlefield(1, 'machine').rotation).toBe(0)
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['hand-0'])
    })

    it('deals the damage with an empty hand', () => {
      const game = upkeep([])
      if (game.state.pendingKeywordChoice) game.answer(1, { value: 'decline' })
      expect(game.seats[0].lifeTotal).toBe(17)
      expect(game.onBattlefield(1, 'machine').rotation).toBe(90)
    })
  })
})

describe("c8d-authored-permanents", () => {
  // C8D: authored definitions for permanents (round 19, pool C8).
  let cards: Map<string, any>
  const NAMES = ['Iron Man, Titan of Innovation', 'Grizzly Bears', 'Hill Giant', 'Juggernaut', 'Sol Ring', 'Arcane Signet', 'Mind Stone',
    'Island', 'Swamp', 'Mercurial Spelldancer', 'Zoyowa Lava-Tongue', 'Papalymo Totolymo', 'The Thing', 'Craig Boone, Novac Guard', 'Basalt Golem', 'Puppeteer Clique', "Planeswalker's Mischief", 'Lightning Bolt', 'Demonlord Belzenlok', 'Skyclave Apparition', 'Murder', 'Gilded Lotus', 'Command Tower']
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
  const addToLibrary = (game: any, name: string, id: string) =>
    game.seats[0].mainDeck.push({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1 })

  describe('C8D permanent spells', () => {
    it('casts each card for its mana cost and resolves it onto the battlefield', () => {
      for (const [name, cost] of [['Iron Man, Titan of Innovation', { blue: 8, red: 8 }], ['Mercurial Spelldancer', { blue: 8 }], ['Zoyowa Lava-Tongue', { black: 8, red: 8 }], ['Papalymo Totolymo', { white: 8, black: 8 }], ['The Thing', { green: 8 }], ['Craig Boone, Novac Guard', { red: 8, white: 8 }], ['Basalt Golem', {}], ['Puppeteer Clique', { black: 7 }], ["Planeswalker's Mischief", { blue: 8 }], ['Demonlord Belzenlok', { black: 7 }], ['Skyclave Apparition', { white: 7 }]] as const) {
        const game = table()
        expect(game.cast(1, name, 'card')?.ok, name).toBe(true)
        expect(game.seats[0].manaCounters, name).toMatchObject(cost)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
    })
  })

  describe('Iron Man, Titan of Innovation', () => {
    const attack = (game: any) => game.trigger([{ type: 'creature-attacks', cardId: 'ironman', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])
    it('creates a Treasure when it attacks and may sacrifice a noncreature artifact to search for one costing 1 more', () => {
      const game = table()
      game.put(1, 'Iron Man, Titan of Innovation', 'ironman')
      game.put(1, 'Sol Ring', 'ring')
      game.put(1, 'Juggernaut', 'jug')
      addToLibrary(game, 'Arcane Signet', 'signet')
      addToLibrary(game, 'Mind Stone', 'stone')
      attack(game)
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      const pending: any = game.state.pendingKeywordChoice
      expect(pending.decision.options.map((option: any) => option.id)).not.toContain('jug')
      expect(pending.decision.options.map((option: any) => option.id)).toContain('ring')
      game.answer(1, { values: ['ring'] })
      expect(game.onBattlefield(1, 'ring')).toBeUndefined()
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure')).toHaveLength(1)
      expect(game.seats[0].pendingLandcycling?.candidateCardIds.sort()).toEqual(['signet', 'stone'])
      const found = (resolveLandcycling as any)(game.seats[0], 'signet', undefined, false, game.state, game.seats)
      expect(found.destination).toBe('battlefieldTapped')
      expect(game.onBattlefield(1, 'signet').rotation).toBe(90)
    })

    it('searches for a mana value 1 artifact when the Treasure itself is sacrificed, and can decline', () => {
      const game = table()
      game.put(1, 'Iron Man, Titan of Innovation', 'ironman')
      addToLibrary(game, 'Sol Ring', 'ring')
      addToLibrary(game, 'Mind Stone', 'stone')
      attack(game)
      game.resolve()
      const treasure = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Treasure')
      game.answer(1, { values: [treasure.id] })
      expect(game.seats[0].pendingLandcycling?.candidateCardIds).toEqual(['ring'])

      const declined = table()
      declined.put(1, 'Iron Man, Titan of Innovation', 'ironman')
      addToLibrary(declined, 'Sol Ring', 'ring')
      attack(declined)
      declined.resolve()
      declined.answer(1, { values: [] })
      expect(declined.seats[0].pendingLandcycling).toBeFalsy()
      expect(declined.seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure')).toHaveLength(1)
    })

    it('does not trigger when another creature attacks', () => {
      const game = table()
      game.put(1, 'Iron Man, Titan of Innovation', 'ironman')
      game.put(1, 'Grizzly Bears', 'bear')
      game.trigger([{ type: 'creature-attacks', cardId: 'bear', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Mercurial Spelldancer', () => {
    const hit = (game: any) => game.trigger([{ type: 'damage-dealt', sourceCardId: 'dancer', sourceControllerSeatId: 1, targetSeatId: 2,
      amount: 1, combatDamage: true }])
    it('puts an oil counter on itself whenever you cast a noncreature spell, not a creature spell', () => {
      const game = table()
      game.put(1, 'Mercurial Spelldancer', 'dancer')
      expect(game.cast(1, 'Grizzly Bears', 'bear')?.ok).toBe(true)
      expect(game.state.stack).toHaveLength(1)
      game.state.stack = []
      expect(game.cast(1, 'Sol Ring', 'ring')?.ok).toBe(true)
      expect(game.state.stack).toHaveLength(2)
      game.resolve()
      expect(getCounterAmount(game.onBattlefield(1, 'dancer'), 'oil')).toBe(1)
    })

    it('may remove two oil counters when it deals combat damage to a player to copy your next instant or sorcery', () => {
      const game = table()
      const dancer = game.put(1, 'Mercurial Spelldancer', 'dancer')
      ;(adjustPermanentCounter as any)(dancer, 'oil', 2)
      hit(game)
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      game.answer(1, { value: 'yes' })
      expect(getCounterAmount(dancer, 'oil')).toBe(0)
      expect(game.state.nextInstantSorcerySpellCopyPermissions).toHaveLength(1)
    })

    it('can decline, and does nothing with fewer than two oil counters', () => {
      const declined = table()
      const dancer = declined.put(1, 'Mercurial Spelldancer', 'dancer')
      ;(adjustPermanentCounter as any)(dancer, 'oil', 3)
      hit(declined)
      declined.resolve()
      declined.answer(1, { value: 'no' })
      expect(getCounterAmount(dancer, 'oil')).toBe(3)
      expect(declined.state.nextInstantSorcerySpellCopyPermissions ?? []).toHaveLength(0)
      const poor = table()
      const weak = poor.put(1, 'Mercurial Spelldancer', 'dancer')
      ;(adjustPermanentCounter as any)(weak, 'oil', 1)
      hit(poor)
      poor.resolve()
      expect(poor.state.pendingKeywordChoice).toBeFalsy()
      expect(getCounterAmount(weak, 'oil')).toBe(1)
    })
  })

  describe('Zoyowa Lava-Tongue', () => {
    const endStep = (game: any, descended = true) => {
      if (descended) game.state.descendedTurnBySeatId = { 1: game.state.turnNumber }
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
    }
    it('deals 3 damage to an opponent who does neither', () => {
      const game = table()
      game.put(1, 'Zoyowa Lava-Tongue', 'zoyowa')
      game.put(2, 'Grizzly Bears', 'held', 'handCards')
      endStep(game)
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect((game.state.pendingKeywordChoice as any).chooserSeatId).toBe(2)
      game.answer(2, { value: 'neither' })
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[1].handCards).toHaveLength(1)
    })

    it('lets the opponent discard a card to avoid the damage', () => {
      const game = table()
      game.put(1, 'Zoyowa Lava-Tongue', 'zoyowa')
      game.put(2, 'Grizzly Bears', 'held', 'handCards')
      endStep(game)
      game.resolve()
      game.answer(2, { value: 'discard' })
      settle(game, 2)
      expect(game.seats[1].lifeTotal).toBe(20)
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['held'])
    })

    it('lets the opponent sacrifice a permanent to avoid the damage, and still deals it with nothing to discard', () => {
      const game = table()
      game.put(1, 'Zoyowa Lava-Tongue', 'zoyowa')
      game.put(2, 'Grizzly Bears', 'bear')
      endStep(game)
      game.resolve()
      game.answer(2, { value: 'sacrifice' })
      settle(game, 2)
      expect(game.onBattlefield(2, 'bear')).toBeUndefined()
      expect(game.seats[1].lifeTotal).toBe(20)

      const empty = table()
      empty.put(1, 'Zoyowa Lava-Tongue', 'zoyowa')
      endStep(empty)
      empty.resolve()
      empty.answer(2, { value: 'discard' })
      expect(empty.seats[1].lifeTotal).toBe(17)
    })

    it('does nothing if you did not descend this turn', () => {
      const game = table()
      game.put(1, 'Zoyowa Lava-Tongue', 'zoyowa')
      endStep(game, false)
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Papalymo Totolymo', () => {
    it('deals 1 damage to each opponent and gains you 1 life whenever you cast a noncreature spell, not a creature spell', () => {
      const game = table()
      game.put(1, 'Papalymo Totolymo', 'papalymo')
      expect(game.cast(1, 'Grizzly Bears', 'bear')?.ok).toBe(true)
      expect(game.state.stack).toHaveLength(1)
      game.state.stack = []
      expect(game.cast(1, 'Sol Ring', 'ring')?.ok).toBe(true)
      expect(game.state.stack).toHaveLength(2)
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.seats[0].lifeTotal).toBe(21)
    })

    it('makes each opponent who lost life this turn sacrifice a creature with the greatest power among their creatures', () => {
      const game = table()
      game.put(1, 'Papalymo Totolymo', 'papalymo')
      game.put(2, 'Grizzly Bears', 'bear')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Juggernaut', 'jug')
      game.put(1, 'Grizzly Bears', 'mine')
      game.state.lifeLostBySeatThisTurn = { 2: 2 }
      const activated = game.activate('papalymo')
      expect(activated.ok, activated.error).toBe(true)
      expect(game.onBattlefield(1, 'papalymo')).toBeUndefined()
      game.resolve()
      // Only the Juggernaut has the greatest power, so it is the one sacrificed without a choice.
      expect(game.state.pendingKeywordChoice).toBeFalsy()
      expect(game.onBattlefield(2, 'jug')).toBeUndefined()
      expect(game.onBattlefield(2, 'giant')).toBeDefined()
      expect(game.onBattlefield(1, 'mine')).toBeDefined()
    })

    it('does nothing to an opponent who did not lose life this turn, and offers tied creatures', () => {
      const game = table()
      game.put(1, 'Papalymo Totolymo', 'papalymo')
      game.put(2, 'Grizzly Bears', 'bear')
      expect(game.activate('papalymo').ok).toBe(true)
      game.resolve()
      expect(game.state.pendingKeywordChoice).toBeFalsy()
      expect(game.onBattlefield(2, 'bear')).toBeDefined()

      const tied = table()
      tied.put(1, 'Papalymo Totolymo', 'papalymo')
      tied.put(2, 'Grizzly Bears', 'bear-1')
      tied.put(2, 'Grizzly Bears', 'bear-2')
      tied.state.lifeLostBySeatThisTurn = { 2: 1 }
      tied.activate('papalymo')
      tied.resolve()
      expect((tied.state.pendingKeywordChoice as any).decision.options.map((option: any) => option.id).sort()).toEqual(['bear-1', 'bear-2'])
    })
  })

  describe('The Thing', () => {
    it('gets four +1/+1 counters at the beginning of combat on your turn if you cast a noncreature spell this turn', () => {
      const game = table()
      game.put(1, 'The Thing', 'thing')
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      expect(game.state.stack).toHaveLength(0)
      expect(game.cast(1, 'Sol Ring', 'ring')?.ok).toBe(true)
      game.resolve()
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(getCounterAmount(game.onBattlefield(1, 'thing'), '+1/+1')).toBe(4)
      game.trigger([{ type: 'beginning-of-combat', seatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
    })

    it('may pay {R}{G}{W}{U} when it attacks to double the counters on any number of target permanents you control', () => {
      const game = table()
      const thing = game.put(1, 'The Thing', 'thing')
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      const theirs = game.put(2, 'Grizzly Bears', 'theirs')
      ;(adjustPermanentCounter as any)(thing, '+1/+1', 3)
      ;(adjustPermanentCounter as any)(bear, '+1/+1', 1)
      ;(adjustPermanentCounter as any)(theirs, '+1/+1', 2)
      game.trigger([{ type: 'creature-attacks', cardId: 'thing', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      game.answer(1, { value: 'pay' })
      const pending: any = game.state.pendingKeywordChoice
      expect(pending.decision.options.map((option: any) => option.id).sort()).toEqual(['bear', 'thing'])
      game.answer(1, { values: ['bear', 'thing'] })
      game.resolve()
      expect(getCounterAmount(thing, '+1/+1')).toBe(6)
      expect(getCounterAmount(bear, '+1/+1')).toBe(2)
      expect(getCounterAmount(theirs, '+1/+1')).toBe(2)
      expect(game.seats[0].manaCounters).toMatchObject({ red: 8, green: 8, white: 8, blue: 8 })
    })

    it('does not double anything when you decline to pay', () => {
      const game = table()
      const thing = game.put(1, 'The Thing', 'thing')
      ;(adjustPermanentCounter as any)(thing, '+1/+1', 3)
      game.trigger([{ type: 'creature-attacks', cardId: 'thing', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])
      game.resolve()
      game.answer(1, { value: 'decline' })
      expect(game.state.pendingKeywordChoice).toBeFalsy()
      expect(game.state.stack).toHaveLength(0)
      expect(getCounterAmount(thing, '+1/+1')).toBe(3)
    })
  })

  describe('Craig Boone, Novac Guard', () => {
    const attack = (game: any, ids: string[]) => game.trigger([{ type: 'attackers-declared', seatId: 1, attackerCardIds: ids, defenderSeatId: 2 }])
    const setup = () => {
      const game = table()
      game.put(1, 'Craig Boone, Novac Guard', 'boone')
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(2, 'Hill Giant', 'giant')
      return game
    }
    it('puts two quest counters on itself when you attack with two or more creatures, then damages a target creature', () => {
      const game = setup()
      attack(game, ['boone', 'bear'])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(getCounterAmount(game.onBattlefield(1, 'boone'), 'quest')).toBe(2)
      expect(game.state.pendingKeywordChoice).toBeTruthy()
      game.answer(1, { value: 'giant' })
      game.resolve()
      game.answer(2, { value: 'creature' })
      expect(game.onBattlefield(2, 'giant').damageMarked).toBe(2)
      expect(game.seats[1].lifeTotal).toBe(20)
    })

    it('deals the damage to the creature\'s controller instead when they choose to, and more with more counters', () => {
      const game = setup()
      ;(adjustPermanentCounter as any)(game.onBattlefield(1, 'boone'), 'quest', 2)
      attack(game, ['boone', 'bear'])
      game.resolve()
      game.answer(1, { value: 'giant' })
      game.resolve()
      game.answer(2, { value: 'player' })
      expect(game.seats[1].lifeTotal).toBe(16)
      expect(game.onBattlefield(2, 'giant').damageMarked).toBe(0)
    })

    it('does not trigger when you attack with a single creature or an opponent attacks', () => {
      const game = setup()
      attack(game, ['boone'])
      expect(game.state.stack).toHaveLength(0)
      game.trigger([{ type: 'attackers-declared', seatId: 2, attackerCardIds: ['giant', 'giant-2'], defenderSeatId: 1 }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Basalt Golem', () => {
    const block = (game: any, blocker = 'giant') => game.trigger([{ type: 'creature-blocks-creature', cardId: blocker, targetCardId: 'golem', seatId: 2 }])
    const endOfCombat = (game: any) => { game.trigger([{ type: 'end-of-combat-step', seatId: 1 }]); game.resolve() }
    it('makes the controller of a creature that blocks it sacrifice it at end of combat and create a 0/2 Wall with defender', () => {
      const game = table()
      game.put(1, 'Basalt Golem', 'golem')
      game.put(2, 'Hill Giant', 'giant')
      block(game)
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.onBattlefield(2, 'giant')).toBeDefined()
      endOfCombat(game)
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      const wall = game.seats[1].battlefieldCards.find((card: any) => card.name === 'Wall')
      expect(wall).toBeDefined()
      expect(game.view(wall)).toMatchObject({ power: 0, toughness: 2, typeLine: expect.stringMatching(/Artifact Creature — Wall/) })
      expect(game.view(wall).keywords).toContain('Defender')
      expect(game.seats[0].battlefieldCards.find((card: any) => card.name === 'Wall')).toBeUndefined()
    })

    it('creates no Wall when the blocking creature has left the battlefield by end of combat', () => {
      const game = table()
      game.put(1, 'Basalt Golem', 'golem')
      game.put(2, 'Hill Giant', 'giant')
      block(game)
      game.resolve()
      game.seats[1].battlefieldCards = game.seats[1].battlefieldCards.filter((card: any) => card.id !== 'giant')
      endOfCombat(game)
      expect(game.seats[1].battlefieldCards.find((card: any) => card.name === 'Wall')).toBeUndefined()
    })

    it('can\'t be blocked by artifact creatures: its blocker restriction names artifact creatures only', () => {
      const game = table()
      game.put(1, 'Basalt Golem', 'golem')
      game.put(1, 'Grizzly Bears', 'bear')
      expect(game.view(game.onBattlefield(1, 'golem')).cantBeBlockedByFilters).toEqual([{ types: ['Artifact', 'Creature'] }])
      expect(game.view(game.onBattlefield(1, 'bear')).cantBeBlockedByFilters ?? []).toEqual([])
    })
  })

  describe('Puppeteer Clique', () => {
    it('puts a creature card from an opponent\'s graveyard onto the battlefield under your control with haste, exiled at your next end step', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'dead-giant', 'graveyardCards')
      game.put(2, 'Sol Ring', 'dead-ring', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'my-dead', 'graveyardCards')
      game.cast(1, 'Puppeteer Clique', 'clique')
      game.resolve()
      const choices = (game.state.pendingKeywordChoice as any)?.decision?.options
      if (choices) {
        expect(choices.map((option: any) => option.value ?? option.id)).toEqual(['dead-giant'])
        game.answer(1, { value: 'dead-giant' })
      }
      game.resolve()
      const giant = game.onBattlefield(1, 'dead-giant')
      expect(giant).toBeDefined()
      expect(game.view(giant).keywords).toContain('Haste')
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['my-dead'])
      game.trigger([{ type: 'turn-end-step-begins', seatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
      expect(game.onBattlefield(1, 'dead-giant')).toBeDefined()
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      game.resolve()
      expect(game.onBattlefield(1, 'dead-giant')).toBeUndefined()
      expect(game.seats.flatMap((seat: any) => seat.exileCards).map((card: any) => card.id)).toContain('dead-giant')
    })

    it('does nothing when no opponent has a creature card in their graveyard', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'my-dead', 'graveyardCards')
      game.cast(1, 'Puppeteer Clique', 'clique')
      game.resolve()
      expect(game.state.stack).toHaveLength(0)
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['my-dead'])
    })
  })

  describe("Planeswalker's Mischief", () => {
    const activate = (game: any) => activateLandAbility(game.seats, game.state, 1, 'mischief', 0, undefined, undefined, 2) as any
    const setup = (...hand: string[]) => {
      const game = table()
      game.put(1, "Planeswalker's Mischief", 'mischief')
      hand.forEach((name, index) => game.put(2, name, `held-${index}`, 'handCards'))
      return game
    }
    it('exiles a random instant or sorcery card from the opponent\'s hand, castable for free, and returns it at the next end step', () => {
      const game = setup('Lightning Bolt')
      const activated = activate(game)
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.seats[1].handCards).toHaveLength(0)
      const bolt = game.seats[1].exileCards.find((card: any) => card.id === 'held-0')
      expect(bolt.landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'castNonland', duration: 'game', free: true })
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      game.resolve()
      expect(game.ids(game.seats[1].handCards)).toEqual(['held-0'])
      expect(game.seats[1].exileCards).toHaveLength(0)
    })

    it('does not return a card that was cast, and leaves a card that is not an instant or sorcery in the hand', () => {
      const cast = setup('Lightning Bolt')
      activate(cast)
      cast.resolve()
      cast.seats[1].exileCards = []
      cast.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      expect(cast.seats[1].handCards).toHaveLength(0)

      const bear = setup('Grizzly Bears')
      activate(bear)
      bear.resolve()
      expect(bear.ids(bear.seats[1].handCards)).toEqual(['held-0'])
      expect(bear.seats[1].exileCards).toHaveLength(0)
      bear.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      expect(bear.state.stack).toHaveLength(0)
    })

    it('can only be activated as a sorcery, for {3}{U}, and does nothing against an empty hand', () => {
      const game = setup('Lightning Bolt')
      game.state.step = 'combat'
      expect(activate(game).ok).toBe(false)
      game.state.step = 'precombatMain'
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 }
      expect(activate(game).ok).toBe(false)
      const empty = setup()
      expect(activate(empty).ok).toBe(true)
      empty.resolve()
      expect(empty.seats[1].exileCards).toHaveLength(0)
    })
  })

  describe('Demonlord Belzenlok', () => {
    const library = (game: any, ...names: string[]) => {
      game.seats[0].mainDeck = names.map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${index}`, ownerSeatId: 1 }))
    }
    const enter = (game: any) => {
      game.cast(1, 'Demonlord Belzenlok', 'belzenlok')
      game.resolve()
      game.resolve()
    }
    it('puts the first nonland card into your hand and stops when its mana value is less than 4, taking 1 damage', () => {
      const game = table()
      library(game, 'Hill Giant', 'Sol Ring', 'Island')
      enter(game)
      expect(game.seats[0].handCards.map((card: any) => card.name)).toEqual(['Sol Ring'])
      expect(game.seats[0].exileCards.map((card: any) => card.name)).toEqual(['Island'])
      expect(game.seats[0].mainDeck.map((card: any) => card.name)).toEqual(['Hill Giant'])
      expect(game.seats[0].lifeTotal).toBe(19)
    })

    it('repeats while the card has mana value 4 or greater, taking 1 damage for each card put into your hand', () => {
      const game = table()
      library(game, 'Sol Ring', 'Juggernaut', 'Island', 'Juggernaut')
      enter(game)
      expect(game.seats[0].handCards.map((card: any) => card.name)).toEqual(['Juggernaut', 'Juggernaut', 'Sol Ring'])
      expect(game.seats[0].mainDeck).toHaveLength(0)
      expect(game.seats[0].lifeTotal).toBe(17)
    })

    it('takes no damage when the library has no nonland card', () => {
      const game = table()
      library(game, 'Island', 'Island')
      enter(game)
      expect(game.seats[0].handCards).toHaveLength(0)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('Skyclave Apparition', () => {
    const enter = (game: any) => {
      game.cast(1, 'Skyclave Apparition', 'apparition')
      game.resolve()
    }
    it('exiles a nonland, nontoken permanent you don\'t control with mana value 4 or less, and the owner gets an X/X Illusion when it leaves', () => {
      const game = table()
      game.put(2, 'Juggernaut', 'jug')
      game.put(2, 'Gilded Lotus', 'lotus')
      game.put(2, 'Command Tower', 'tower')
      game.put(2, 'Grizzly Bears', 'token-bear').isToken = true
      game.put(1, 'Sol Ring', 'mine')
      enter(game)
      const options = (game.state.pendingKeywordChoice as any)?.decision?.options
      expect(options.map((option: any) => option.id ?? option.value).sort()).toEqual(['jug'])
      game.answer(1, { values: ['jug'] })
      game.resolve()
      expect(game.onBattlefield(2, 'jug')).toBeUndefined()
      expect(game.ids(game.seats[1].exileCards)).toContain('jug')
      expect(game.seats[1].battlefieldCards.find((card: any) => card.name === 'Illusion')).toBeUndefined()
      expect(game.cast(2, 'Murder', 'murder', { targetCardId: 'apparition' })?.ok).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'apparition')).toBeUndefined()
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      const illusion = game.seats[1].battlefieldCards.find((card: any) => card.name === 'Illusion')
      expect(illusion).toBeDefined()
      expect(game.view(illusion)).toMatchObject({ power: 4, toughness: 4 })
      expect(game.view(illusion).colors).toEqual(['U'])
      expect(game.ids(game.seats[1].exileCards)).toContain('jug')
      expect(game.seats[0].battlefieldCards.find((card: any) => card.name === 'Illusion')).toBeUndefined()
    })

    it('does nothing when there is no legal target, and leaves no token behind when it leaves', () => {
      const game = table()
      game.put(2, 'Gilded Lotus', 'lotus')
      enter(game)
      expect(game.state.pendingKeywordChoice).toBeFalsy()
      if (game.state.stack.length) game.resolve()
      expect(game.state.stack).toHaveLength(0)
      expect(game.onBattlefield(2, 'lotus')).toBeDefined()
      expect(game.cast(2, 'Murder', 'murder', { targetCardId: 'apparition' })?.ok).toBe(true)
      game.resolve()
      expect(game.state.stack).toHaveLength(0)
      expect(game.seats[1].battlefieldCards.find((card: any) => card.name === 'Illusion')).toBeUndefined()
    })
  })
})

describe("c8e-authored-permanents", () => {
  // C8E: authored definitions for permanents (round 19, pool C8).
  let cards: Map<string, any>
  const NAMES = ['Black Bolt, Inhuman King', 'Nightshade Assassin', 'Queen Kayla bin-Kroog', 'Giant Slug', 'Eumidian Wastewaker', 'Obeka, Brute Chronologist', 'Blightwing Bandit', 'Grizzly Bears', 'Hill Giant', 'Juggernaut', 'Sol Ring', 'Lightning Bolt',
    'Murder', 'Coalition Relic', 'Island', 'Swamp', 'Command Tower']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)

  describe('C8E permanent spells', () => {
    it('casts each card for its mana cost and resolves it onto the battlefield', () => {
      for (const [name, cost] of [['Black Bolt, Inhuman King', { white: 8, blue: 8 }], ['Nightshade Assassin', { black: 7 }], ['Queen Kayla bin-Kroog', { red: 8, white: 8 }], ['Giant Slug', { black: 8 }], ['Eumidian Wastewaker', { black: 7 }], ['Obeka, Brute Chronologist', { blue: 8, black: 8, red: 8 }], ['Blightwing Bandit', { black: 8 }]] as const) {
        const game = table()
        expect(game.cast(1, name, 'card')?.ok, name).toBe(true)
        expect(game.seats[0].manaCounters, name).toMatchObject(cost)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
    })
  })

  describe('Black Bolt, Inhuman King', () => {
    it('gets +2/+2 until end of turn whenever you cast a noncreature spell, not a creature spell', () => {
      const game = table()
      game.put(1, 'Black Bolt, Inhuman King', 'bolt')
      const base = game.view(game.onBattlefield(1, 'bolt'))
      expect(game.cast(1, 'Grizzly Bears', 'bear')?.ok).toBe(true)
      expect(game.state.stack).toHaveLength(1)
      game.state.stack = []
      expect(game.cast(1, 'Sol Ring', 'ring')?.ok).toBe(true)
      game.resolve()
      const view = game.view(game.onBattlefield(1, 'bolt'))
      expect(view).toMatchObject({ power: base.power + 2, toughness: base.toughness + 2 })
    })

    it('destroys a nonland permanent controlled by the opponent who targeted it', () => {
      const game = table()
      game.put(1, 'Black Bolt, Inhuman King', 'bolt')
      game.put(1, 'Sol Ring', 'mine')
      game.put(2, 'Juggernaut', 'theirs')
      game.put(2, 'Command Tower', 'tower')
      expect(game.cast(2, 'Lightning Bolt', 'zap', { targetCardId: 'bolt' })?.ok).toBe(true)
      expect(game.state.stack.length).toBe(2)
      const view = (game.state.pendingKeywordChoice as any)?.decision?.options
      if (view) {
        expect(view.map((option: any) => option.id ?? option.value).sort()).toEqual(['theirs'])
        game.answer(1, { value: 'theirs' })
      }
      game.resolve()
      expect(game.onBattlefield(2, 'theirs')).toBeUndefined()
      expect(game.onBattlefield(1, 'mine')).toBeDefined()
      expect(game.onBattlefield(2, 'tower')).toBeDefined()
    })

    it('does not trigger when you target it yourself', () => {
      const game = table()
      game.put(1, 'Black Bolt, Inhuman King', 'bolt')
      game.put(2, 'Juggernaut', 'theirs')
      expect(game.cast(1, 'Lightning Bolt', 'zap', { targetCardId: 'bolt' })?.ok).toBe(true)
      // Only the noncreature-spell pump triggers (and the spell itself is on the stack).
      expect(game.state.stack).toHaveLength(2)
      expect(game.state.pendingKeywordChoice).toBeFalsy()
      game.resolve()
      game.resolve()
      expect(game.onBattlefield(2, 'theirs')).toBeDefined()
    })
  })

  describe('Nightshade Assassin', () => {
    const setup = (blackCards: number) => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      for (let index = 0; index < blackCards; index += 1) game.put(1, 'Murder', `murder-${index}`, 'handCards')
      game.put(1, 'Hill Giant', 'red-card', 'handCards')
      game.cast(1, 'Nightshade Assassin', 'assassin')
      game.resolve()
      return game
    }
    it('reveals X black cards from your hand to give target creature -X/-X until end of turn', () => {
      const game = setup(3)
      const targetChoice = (game.state.pendingKeywordChoice as any)?.decision
      if (targetChoice) game.answer(1, targetChoice.type === 'chooseObjects' ? { values: ['giant'] } : { value: 'giant' })
      game.resolve()
      const reveal: any = (game.state.pendingKeywordChoice as any).decision
      expect(reveal.type).toBe('chooseObjects')
      expect(reveal.options.map((option: any) => option.id).sort()).toEqual(['murder-0', 'murder-1', 'murder-2'])
      game.answer(1, { values: ['murder-0', 'murder-1'] })
      expect(game.view(game.onBattlefield(2, 'giant'))).toMatchObject({ power: 1, toughness: 1 })
      expect(game.seats[0].handCards).toHaveLength(4)
    })

    it('kills a creature when X is at least its toughness, and does nothing when no card is revealed', () => {
      const game = setup(3)
      const targetChoice = (game.state.pendingKeywordChoice as any)?.decision
      if (targetChoice) game.answer(1, targetChoice.type === 'chooseObjects' ? { values: ['giant'] } : { value: 'giant' })
      game.resolve()
      game.answer(1, { values: ['murder-0', 'murder-1', 'murder-2'] })
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()

      const none = setup(2)
      const choice = (none.state.pendingKeywordChoice as any)?.decision
      if (choice) none.answer(1, choice.type === 'chooseObjects' ? { values: ['giant'] } : { value: 'giant' })
      none.resolve()
      none.answer(1, { values: [] })
      expect(none.view(none.onBattlefield(2, 'giant'))).toMatchObject({ power: 3, toughness: 3 })
    })
  })

  describe('Queen Kayla bin-Kroog', () => {
    const settle = (game: any) => {
      for (let guard = 0; guard < 10 && game.state.pendingKeywordChoice; guard++) {
        const decision = (game.state.pendingKeywordChoice as any).decision
        game.answer(1, decision.type === 'chooseObjects' ? { values: decision.options.slice(0, 1).map((option: any) => option.id) } : { value: decision.options[0].value })
      }
    }
    it('discards your hand, draws that many cards and returns one artifact or creature card of each mana value 1, 2 and 3', () => {
      const game = table()
      game.put(1, 'Queen Kayla bin-Kroog', 'kayla')
      game.put(1, 'Sol Ring', 'ring', 'handCards')
      game.put(1, 'Grizzly Bears', 'bear', 'handCards')
      game.put(1, 'Coalition Relic', 'sphere', 'handCards')
      game.put(1, 'Hill Giant', 'giant', 'handCards')
      game.put(1, 'Murder', 'murder', 'handCards')
      for (const id of ['extra-1', 'extra-2']) game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Island')), id, ownerSeatId: 1 })
      const activated = game.activate('kayla')
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      settle(game)
      expect(game.seats[0].handCards).toHaveLength(5)
      expect(game.seats[0].handCards.every((card: any) => card.name === 'Island')).toBe(true)
      expect(['ring', 'bear', 'sphere', 'giant'].map((id) => Boolean(game.onBattlefield(1, id)))).toEqual([true, true, true, false])
      expect(game.ids(game.seats[0].graveyardCards).sort()).toEqual(['giant', 'murder'])
      expect(game.seats[0].mainDeck).toHaveLength(1)
    })

    it('returns only one card per mana value and none that were not discarded this way', () => {
      const game = table()
      game.put(1, 'Queen Kayla bin-Kroog', 'kayla')
      game.put(1, 'Grizzly Bears', 'bear-1', 'handCards')
      game.put(1, 'Grizzly Bears', 'bear-2', 'handCards')
      game.put(1, 'Sol Ring', 'old-ring', 'graveyardCards')
      expect(game.activate('kayla').ok).toBe(true)
      game.resolve()
      settle(game)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Grizzly Bears')).toHaveLength(1)
      expect(game.onBattlefield(1, 'old-ring')).toBeUndefined()
      expect(game.seats[0].handCards).toHaveLength(2)
      expect(game.ids(game.seats[0].graveyardCards).sort()).toEqual(['bear-1', 'bear-2', 'old-ring'].filter((id) => !game.onBattlefield(1, id)).sort())
    })

    it('can only be activated as a sorcery', () => {
      const game = table()
      game.put(1, 'Queen Kayla bin-Kroog', 'kayla')
      game.state.step = 'combat'
      expect(game.activate('kayla').ok).toBe(false)
    })
  })

  describe('Giant Slug', () => {
    it('lets you choose a basic land type at your next upkeep and gives it that landwalk until end of that turn', () => {
      const game = table()
      game.put(1, 'Giant Slug', 'slug')
      const activated = game.activate('slug')
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.state.pendingKeywordChoice).toBeFalsy()
      expect(game.view(game.onBattlefield(1, 'slug')).keywords).not.toContain('Swampwalk')
      game.trigger([{ type: 'turn-upkeep-begins', seatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
      game.trigger([{ type: 'turn-upkeep-begins', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      const decision = (game.state.pendingKeywordChoice as any).decision
      expect(decision.options.map((option: any) => option.value)).toEqual(['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'])
      game.answer(1, { value: 'Swamp' })
      const keywords = game.view(game.onBattlefield(1, 'slug')).keywords
      expect(keywords).toContain('Swampwalk')
      expect(keywords).not.toContain('Islandwalk')
    })

    it('needs {5}, and does nothing again at the following upkeep', () => {
      const broke = table()
      broke.put(1, 'Giant Slug', 'slug')
      broke.seats[0].manaCounters = { white: 0, blue: 0, black: 2, red: 0, green: 0, colorless: 2 }
      expect(broke.activate('slug').ok).toBe(false)
      const game = table()
      game.put(1, 'Giant Slug', 'slug')
      game.activate('slug')
      game.resolve()
      game.trigger([{ type: 'turn-upkeep-begins', seatId: 1 }])
      game.resolve()
      game.answer(1, { value: 'Forest' })
      game.trigger([{ type: 'turn-upkeep-begins', seatId: 1 }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Eumidian Wastewaker', () => {
    const attack = (game: any) => {
      game.trigger([{ type: 'creature-attacks', cardId: 'ww', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
    }
    const answerFor = (game: any, seatId: number, option: string, pick?: string) => {
      const pending: any = game.state.pendingKeywordChoice
      expect(pending.chooserSeatId).toBe(seatId)
      game.answer(seatId, { value: option })
      if (game.state.pendingKeywordChoice && (game.state.pendingKeywordChoice as any).chooserSeatId === seatId) {
        const decision = (game.state.pendingKeywordChoice as any).decision
        if (decision.type === 'chooseObjects') game.answer(seatId, { values: [pick ?? decision.options[0].id] })
        else game.answer(seatId, { value: pick ?? decision.options[0].value })
      }
    }
    it('has you and the defending player each discard a card or sacrifice a permanent and draws a card for each land put into a graveyard', () => {
      const game = table()
      game.put(1, 'Eumidian Wastewaker', 'ww')
      game.put(1, 'Island', 'my-land', 'handCards')
      game.put(1, 'Swamp', 'sac-land')
      game.put(2, 'Hill Giant', 'their-giant')
      game.put(2, 'Grizzly Bears', 'their-card', 'handCards')
      attack(game)
      answerFor(game, 1, 'discard')
      answerFor(game, 2, 'sacrifice', 'their-giant')
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['my-land'])
      expect(game.onBattlefield(2, 'their-giant')).toBeUndefined()
      expect(game.seats[1].handCards).toHaveLength(1)
      expect(game.seats[0].handCards).toHaveLength(1)
    })

    it('counts a sacrificed land and a discarded land, drawing two cards', () => {
      const game = table()
      game.put(1, 'Eumidian Wastewaker', 'ww')
      game.put(1, 'Swamp', 'my-swamp')
      game.put(2, 'Island', 'their-land', 'handCards')
      attack(game)
      answerFor(game, 1, 'sacrifice', 'my-swamp')
      answerFor(game, 2, 'discard')
      expect(game.seats[0].handCards).toHaveLength(2)
      expect(game.onBattlefield(1, 'my-swamp')).toBeUndefined()
    })

    it('makes a player who picks an option they can\'t do take the other one', () => {
      const game = table()
      game.put(1, 'Eumidian Wastewaker', 'ww')
      game.put(1, 'Grizzly Bears', 'mine', 'handCards')
      game.put(2, 'Hill Giant', 'their-giant')
      attack(game)
      answerFor(game, 1, 'discard')
      answerFor(game, 2, 'discard')
      expect(game.onBattlefield(2, 'their-giant')).toBeUndefined()
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['mine'])
      expect(game.seats[0].handCards).toHaveLength(0)
    })

    it('does not trigger when another creature attacks', () => {
      const game = table()
      game.put(1, 'Eumidian Wastewaker', 'ww')
      game.put(1, 'Grizzly Bears', 'bear')
      game.trigger([{ type: 'creature-attacks', cardId: 'bear', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Obeka, Brute Chronologist', () => {
    it('lets the player whose turn it is end the turn: you on your turn', () => {
      const game = table()
      game.put(1, 'Obeka, Brute Chronologist', 'obeka')
      const activated = game.activate('obeka')
      expect(activated.ok, activated.error).toBe(true)
      expect(game.onBattlefield(1, 'obeka').rotation).toBe(90)
      game.resolve()
      const pending: any = game.state.pendingKeywordChoice
      expect(pending.chooserSeatId).toBe(1)
      game.answer(1, { value: 'yes' })
      expect(game.state.step).toBe('endStep')
      expect(game.state.endTurnCleanupPending).toBe(true)
    })

    it('asks the opponent on their turn, and nobody else, and ends nothing if they decline', () => {
      const game = table()
      game.put(1, 'Obeka, Brute Chronologist', 'obeka')
      game.state.activeSeatId = 2
      expect(game.activate('obeka').ok).toBe(true)
      game.resolve()
      const pending: any = game.state.pendingKeywordChoice
      expect(pending.chooserSeatId).toBe(2)
      game.answer(2, { value: 'no' })
      expect(game.state.step).toBe('precombatMain')
      expect(game.state.endTurnCleanupPending).toBeFalsy()
      expect(game.state.pendingKeywordChoice).toBeFalsy()
    })

    it('can\'t be activated while tapped', () => {
      const game = table()
      const obeka = game.put(1, 'Obeka, Brute Chronologist', 'obeka')
      obeka.rotation = 90
      expect(game.activate('obeka').ok).toBe(false)
    })
  })

  describe('Blightwing Bandit', () => {
    const setup = () => {
      const game = table()
      game.put(1, 'Blightwing Bandit', 'bandit')
      game.state.activeSeatId = 2
      game.seats[1].mainDeck = ['Island', 'Sol Ring'].map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${index}`, ownerSeatId: 2 }))
      return game
    }
    it('exiles the top card of the active opponent\'s library face down when you cast your first spell on their turn', () => {
      const game = setup()
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 })?.ok).toBe(true)
      expect(game.state.stack).toHaveLength(2)
      game.resolve()
      // The engine keeps a card exiled for its controller to play in the controller's exile zone (exileTopForPlay).
      const exiled = game.seats.flatMap((seat: any) => seat.exileCards).find((card: any) => card.id === 'lib-1')
      expect(exiled).toBeDefined()
      expect(exiled.ownerSeatId).toBe(2)
      expect(game.seats[1].mainDeck.map((card: any) => card.id)).toEqual(['lib-0'])
      expect(exiled.landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'play', duration: 'game', anyTypeMana: true })
    })

    it('only triggers for the first spell, on an opponent\'s turn', () => {
      const game = setup()
      game.cast(1, 'Lightning Bolt', 'bolt-1', { targetSeatId: 2 })
      game.state.stack = []
      game.cast(1, 'Lightning Bolt', 'bolt-2', { targetSeatId: 2 })
      expect(game.state.stack).toHaveLength(1)
      const own = setup()
      own.state.activeSeatId = 1
      own.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 })
      expect(own.state.stack).toHaveLength(1)
      const theirs = setup()
      theirs.cast(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 })
      expect(theirs.state.stack).toHaveLength(1)
    })
  })
})

describe("c9a-authored-permanents", () => {
  // C9A: authored definitions for permanents (round 19, pool C9).
  let cards: Map<string, any>
  const NAMES = ['Absolving Lammasu', 'Chrome Host Seedshark', 'Thalakos Deceiver', 'Deekah, Fractal Theorist', 'Paralyze',
    'Greven, Predator Captain', 'Grizzly Bears', 'Hill Giant', 'Shock', 'Giant Growth', 'Island', 'Mountain', 'Divination', 'Lightning Bolt', 'Fanatic of Rhonas', 'Minsc, Beloved Ranger', 'Octopus Umbra',
    'Orochi Soul-Reaver', 'Fathom Fleet Swordjack', 'Bonesplitter', 'Serra Angel']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const run = (game: any, id: string, options: any = {}) => {
    const activated = game.activate(id, options)
    if (activated.ok && game.state.stack.length) game.resolve()
    return activated
  }
  const drain = (game: any) => { for (let guard = 0; guard < 10 && game.state.stack.length > 0; guard += 1) game.resolve() }

  describe('C9A permanent spells', () => {
    it('casts each card for its mana cost and resolves it', () => {
      for (const name of ['Absolving Lammasu', 'Chrome Host Seedshark', 'Thalakos Deceiver', 'Deekah, Fractal Theorist', 'Greven, Predator Captain', 'Fanatic of Rhonas', 'Minsc, Beloved Ranger', 'Orochi Soul-Reaver',
        'Fathom Fleet Swordjack']) {
        const game = table()
        expect(game.cast(1, name, 'card')?.ok, name).toBe(true)
        drain(game)
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
      const game = table()
      game.put(1, 'Grizzly Bears', 'bear')
      expect(game.cast(1, 'Paralyze', 'card', { targetCardId: 'bear' })?.ok).toBe(true)
      drain(game)
      expect(game.onBattlefield(1, 'card')?.attachedToCardId).toBe('bear')
    })
  })

  describe('Absolving Lammasu', () => {
    it('ends suspicion of every suspected creature when it enters', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Hill Giant', 'theirs')
      game.state.continuousEffects.push({ targetCardId: 'mine', duration: 'permanent', layer: 'ability', designation: 'suspected',
        operation: { type: 'addKeywords', keywords: ['Menace', "Can't block"] }, id: 'e1', timestamp: 1 })
      game.state.continuousEffects.push({ targetCardId: 'theirs', duration: 'permanent', layer: 'ability', designation: 'suspected',
        operation: { type: 'addKeywords', keywords: ['Menace', "Can't block"] }, id: 'e2', timestamp: 2 })
      expect(game.view(game.onBattlefield(1, 'mine')).keywords).toContain("Can't block")
      expect(game.cast(1, 'Absolving Lammasu', 'lammasu')?.ok).toBe(true)
      drain(game)
      expect(game.view(game.onBattlefield(1, 'mine')).keywords).not.toContain("Can't block")
      expect(game.view(game.onBattlefield(2, 'theirs')).keywords).not.toContain("Can't block")
    })

    it('gains 3 life and suspects an opponent\'s creature when it dies, and offers no own creature', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Hill Giant', 'theirs')
      const lammasu = game.put(1, 'Absolving Lammasu', 'lammasu')
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => card.id !== 'lammasu')
      game.seats[0].graveyardCards.push(lammasu)
      game.trigger([{ type: 'creature-died', cardId: 'lammasu', seatId: 1, ownerSeatId: 1, fromZone: 'battlefield' }])
      expect(game.state.stack).toHaveLength(1)
      game.answer(1, { value: 'theirs' })
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(23)
      expect(game.view(game.onBattlefield(2, 'theirs')).keywords).toContain("Can't block")
      expect(game.view(game.onBattlefield(1, 'mine')).keywords).not.toContain("Can't block")
    })
  })

  describe('Chrome Host Seedshark', () => {
    it('incubates for the mana value of each noncreature spell you cast, not for a creature spell', () => {
      const game = table()
      game.put(1, 'Chrome Host Seedshark', 'shark')
      expect(game.cast(1, 'Divination', 'div')?.ok).toBe(true)
      expect(game.state.stack).toHaveLength(2)
      game.resolve()
      const incubator = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Incubator')
      expect(incubator).toBeDefined()
      expect(getCounterAmount(incubator, '+1/+1')).toBe(3)
      drain(game)
      const before = game.seats[0].battlefieldCards.length
      expect(game.cast(1, 'Grizzly Bears', 'bear')?.ok).toBe(true)
      drain(game)
      expect(game.seats[0].battlefieldCards.length).toBe(before + 1)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Incubator')).toHaveLength(1)
    })
  })

  describe('Thalakos Deceiver', () => {
    const unblocked = (game: any) => game.trigger([{ type: 'attacker-unblocked', cardId: 'deceiver', seatId: 1 }])
    it('sacrifices itself to gain control of the target creature when unblocked', () => {
      const game = table()
      game.put(1, 'Thalakos Deceiver', 'deceiver')
      game.put(2, 'Hill Giant', 'giant')
      unblocked(game)
      expect(game.state.stack).toHaveLength(1)
      game.answer(1, { value: 'giant' })
      game.resolve()
      game.answer(1, { value: 'yes' })
      expect(game.onBattlefield(1, 'deceiver')).toBeUndefined()
      expect(game.ids(game.seats[0].graveyardCards)).toContain('deceiver')
      expect(game.onBattlefield(1, 'giant')).toBeDefined()
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
    })

    it('keeps everything as it is when declined', () => {
      const game = table()
      game.put(1, 'Thalakos Deceiver', 'deceiver')
      game.put(2, 'Hill Giant', 'giant')
      unblocked(game)
      game.answer(1, { value: 'giant' })
      game.resolve()
      game.answer(1, { value: 'no' })
      expect(game.onBattlefield(1, 'deceiver')).toBeDefined()
      expect(game.onBattlefield(2, 'giant')).toBeDefined()
    })
  })

  describe('Deekah, Fractal Theorist', () => {
    it('creates a Fractal with counters equal to the instant or sorcery\'s mana value, ignoring creature spells', () => {
      const game = table()
      game.put(1, 'Deekah, Fractal Theorist', 'deekah')
      expect(game.cast(1, 'Divination', 'div')?.ok).toBe(true)
      expect(game.state.stack).toHaveLength(2)
      game.resolve()
      const fractal = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Fractal')
      expect(fractal).toBeDefined()
      expect(getCounterAmount(fractal, '+1/+1')).toBe(3)
      expect([game.view(fractal).power, game.view(fractal).toughness]).toEqual([3, 3])
      drain(game)
      expect(game.cast(1, 'Grizzly Bears', 'bear')?.ok).toBe(true)
      drain(game)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Fractal')).toHaveLength(1)
    })

    it('makes only a creature token unblockable for {3}{U}', () => {
      const game = table()
      game.put(1, 'Deekah, Fractal Theorist', 'deekah')
      game.put(1, 'Grizzly Bears', 'bear')
      const token = game.put(1, 'Grizzly Bears', 'token')
      token.isToken = true
      const activated = game.activate('deekah', { targetCardId: 'token' })
      expect(activated.ok, activated.error).toBe(true)
      drain(game)
      expect(game.view(game.onBattlefield(1, 'token')).keywords).toContain("Can't be blocked")
      expect(game.activate('deekah', { targetCardId: 'bear' }).ok).toBe(false)
    })
  })

  describe('Paralyze', () => {
    it('taps the enchanted creature, keeps it tapped, and lets its controller pay {4} to untap it', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast(1, 'Paralyze', 'para', { targetCardId: 'giant' })?.ok).toBe(true)
      drain(game)
      expect(game.onBattlefield(2, 'giant').rotation).toBe(90)
      game.trigger([{ type: 'turn-upkeep-begins', seatId: 2 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      game.answer(2, { value: 'pay' })
      expect(game.onBattlefield(2, 'giant').rotation).toBe(0)
    })

    it('leaves the creature tapped when the payment is declined or at another player\'s upkeep', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast(1, 'Paralyze', 'para', { targetCardId: 'giant' })?.ok).toBe(true)
      drain(game)
      game.trigger([{ type: 'turn-upkeep-begins', seatId: 1 }])
      expect(game.state.stack).toHaveLength(0)
      game.trigger([{ type: 'turn-upkeep-begins', seatId: 2 }])
      game.resolve()
      game.answer(2, { value: 'decline' })
      expect(game.onBattlefield(2, 'giant').rotation).toBe(90)
    })
  })

  describe('Greven, Predator Captain', () => {
    it('gets +X/+0 for the life lost this turn', () => {
      const game = table()
      game.put(1, 'Greven, Predator Captain', 'greven')
      const base = game.view(game.onBattlefield(1, 'greven')).power
      game.state.lifeLostBySeatThisTurn = { 1: 3 }
      game.state.lifeLostTotalThisTurn = 3
      expect(game.view(game.onBattlefield(1, 'greven')).power).toBe(base + 3)
    })

    it('sacrifices another creature on attack to draw its power and lose its toughness in life', () => {
      const game = table()
      game.put(1, 'Greven, Predator Captain', 'greven')
      game.put(1, 'Hill Giant', 'giant')
      game.trigger([{ type: 'creature-attacks', cardId: 'greven', seatId: 1, defenderSeatId: 2 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      game.answer(1, { value: 'giant' })
      drain(game)
      expect(game.onBattlefield(1, 'giant')).toBeUndefined()
      expect(game.seats[0].handCards).toHaveLength(3)
      expect(game.seats[0].lifeTotal).toBe(17)
    })

    it('does nothing when no creature is sacrificed', () => {
      const game = table()
      game.put(1, 'Greven, Predator Captain', 'greven')
      game.put(1, 'Hill Giant', 'giant')
      game.trigger([{ type: 'creature-attacks', cardId: 'greven', seatId: 1, defenderSeatId: 2 }])
      game.resolve()
      game.answer(1, { cardIds: [] })
      drain(game)
      expect(game.onBattlefield(1, 'giant')).toBeDefined()
      expect(game.seats[0].handCards).toHaveLength(0)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('Fanatic of Rhonas', () => {
    it('taps for {G}', () => {
      const game = table()
      game.put(1, 'Fanatic of Rhonas', 'fanatic')
      game.seats[0].manaCounters.green = 0
      expect(run(game, 'fanatic', { index: 0 }).ok).toBe(true)
      expect(game.seats[0].manaCounters.green).toBe(1)
    })

    it('taps for {G}{G}{G}{G} only with a creature of power 4 or greater', () => {
      const without = table()
      without.put(1, 'Fanatic of Rhonas', 'fanatic')
      without.put(1, 'Grizzly Bears', 'bears')
      without.seats[0].manaCounters.green = 0
      expect(run(without, 'fanatic', { index: 1 }).ok).toBe(false)
      expect(without.onBattlefield(1, 'fanatic').rotation).toBe(0)
      const game = table()
      game.put(1, 'Fanatic of Rhonas', 'fanatic')
      game.put(1, 'Serra Angel', 'angel')
      game.seats[0].manaCounters.green = 0
      const activated = run(game, 'fanatic', { index: 1 })
      expect(activated.ok, activated.error).toBe(true)
      expect(game.seats[0].manaCounters.green).toBe(4)
      expect(game.onBattlefield(1, 'fanatic').rotation).toBe(90)
    })
  })

  describe('Minsc, Beloved Ranger', () => {
    const activate = (game: any, targetCardId: string, xValue: number) => activateLandAbility(game.seats, game.state, 1, 'minsc', 0, targetCardId,
      xValue) as any
    it('creates Boo when it enters', () => {
      const game = table()
      game.put(1, 'Minsc, Beloved Ranger', 'minsc')
      game.trigger([{ type: 'permanent-entered', cardId: 'minsc', seatId: 1 }])
      drain(game)
      const boo = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Boo')
      expect(boo).toBeDefined()
      const view = game.view(boo)
      expect([view.power, view.toughness]).toEqual([1, 1])
      expect(view.keywords).toEqual(expect.arrayContaining(['Trample', 'Haste']))
      expect(view.typeLine).toMatch(/Legendary Creature — Hamster/)
    })

    it('makes a creature you control an X/X Giant until end of turn, at sorcery speed only', () => {
      const game = table()
      game.put(1, 'Minsc, Beloved Ranger', 'minsc')
      game.put(1, 'Grizzly Bears', 'bears')
      const result = activate(game, 'bears', 5)
      expect(result.ok, result.error).toBe(true)
      drain(game)
      const view = game.view(game.onBattlefield(1, 'bears'))
      expect([view.power, view.toughness]).toEqual([5, 5])
      expect(view.typeLine).toMatch(/Giant/)
      expect(view.typeLine).toMatch(/Bear/)
      game.state.step = 'combatDamage'
      expect(activate(game, 'bears', 2).ok).toBe(false)
    })

    it('can\'t target an opponent\'s creature', () => {
      const game = table()
      game.put(1, 'Minsc, Beloved Ranger', 'minsc')
      game.put(2, 'Grizzly Bears', 'theirs')
      expect(activate(game, 'theirs', 3).ok).toBe(false)
    })
  })

  describe('Octopus Umbra', () => {
    it('gives base 8/8 and a granted attack trigger that may tap a creature with power 8 or less', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast(1, 'Octopus Umbra', 'umbra', { targetCardId: 'bear' })?.ok).toBe(true)
      drain(game)
      const view = game.view(game.onBattlefield(1, 'bear'))
      expect([view.power, view.toughness]).toEqual([8, 8])
      game.trigger([{ type: 'creature-attacks', cardId: 'bear', seatId: 1, defenderSeatId: 2 }])
      expect(game.state.stack).toHaveLength(1)
      game.answer(1, { value: 'giant' })
      game.resolve()
      game.answer(1, { value: 'yes' })
      expect(game.onBattlefield(2, 'giant').rotation).toBe(90)
    })

    it('does not offer a creature with power greater than 8 and may be declined', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(2, 'Hill Giant', 'giant')
      const huge = game.put(2, 'Hill Giant', 'huge')
      huge.plusOneCounters = 6
      expect(game.view(huge).power).toBe(9)
      game.put(1, 'Octopus Umbra', 'umbra').attachedToCardId = 'bear'
      game.trigger([{ type: 'creature-attacks', cardId: 'bear', seatId: 1, defenderSeatId: 2 }])
      expect(game.state.stack).toHaveLength(1)
      expect(targetCardIds(game.state)?.sort()).toEqual(['bear', 'giant'])
      game.answer(1, { value: 'giant' })
      game.resolve()
      game.answer(1, { value: 'no' })
      expect(game.onBattlefield(2, 'giant').rotation).toBe(0)
    })
  })

  describe('Orochi Soul-Reaver', () => {
    it('creates a Treasure and manifests the top card of the damaged player\'s library', () => {
      const game = table()
      game.put(1, 'Orochi Soul-Reaver', 'orochi')
      game.put(1, 'Grizzly Bears', 'bear')
      const library = game.seats[1].mainDeck.length
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'bear', sourceSeatId: 1, targetSeatId: 2, amount: 2, combatDamage: true }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.seats[0].battlefieldCards.some((card: any) => card.name === 'Treasure')).toBe(true)
      expect(game.seats[1].mainDeck.length).toBe(library - 1)
      expect(game.seats[1].battlefieldCards).toHaveLength(1)
      expect(game.seats[1].battlefieldCards[0].isManifestedFaceDown).toBeTruthy()
    })
  })

  describe('Fathom Fleet Swordjack', () => {
    it('deals damage equal to the number of artifacts you control to the player it attacks', () => {
      const game = table()
      game.put(1, 'Fathom Fleet Swordjack', 'jack')
      game.put(1, 'Bonesplitter', 'a')
      game.put(1, 'Bonesplitter', 'b')
      game.trigger([{ type: 'creature-attacks', cardId: 'jack', seatId: 1, defenderSeatId: 2, attackTargetSeatId: 2 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(18)
    })
  })
})
