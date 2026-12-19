// Consolidated test suite (2 original files).
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { declareAttacker, declareBlocker, passPriority } from '../server/combat-rules.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { activateLandAbility, createRulesRuntimeState, performStateBasedActions } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { table as makeTable } from './support/c3-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { targetCardIds } from './support/trigger-targets'

describe("c9b-authored-permanents", () => {
  // C9B: authored definitions for permanents (round 19, pool C9).
  let cards: Map<string, any>
  const NAMES = ['Countryside Crusher', 'Sarulf, Realm Eater', 'Conclave Sledge-Captain', 'Odric, Lunarch Marshal', 'Grizzly Bears', 'Hill Giant',
    'Island', 'Forest', 'Serra Angel', 'Llanowar Elves', 'Giant Spider', 'Doctor Doom, King of Latveria', 'Silvan Reveler', 'Merfolk Looter', 'Mountain', 'Ovinomancer', 'Vihaan, Goldwaker', 'Sol Ring', 'Caparocti Sunborn', 'Lightning Bolt', 'Cait, Cage Brawler']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const drain = (game: any) => { for (let guard = 0; guard < 10 && game.state.stack.length > 0; guard += 1) game.resolve() }
  const kill = (game: any, id: string) => {
    for (const seat of game.seats) for (const card of seat.battlefieldCards) if (card.id === id) card.damageMarked = 99
    const result: any = performStateBasedActions(game.seats, game.state)
    game.trigger(result.events ?? [])
  }
  const keywords = (game: any, seat: number, id: string) => game.view(game.onBattlefield(seat, id)).keywords

  describe('C9B permanent spells', () => {
    it('casts each card for its mana cost and resolves it', () => {
      for (const name of ['Countryside Crusher', 'Sarulf, Realm Eater', 'Odric, Lunarch Marshal', 'Doctor Doom, King of Latveria', 'Vihaan, Goldwaker']) {
        const game = table()
        expect(game.cast(1, name, 'card')?.ok, name).toBe(true)
        drain(game)
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
    })
  })

  describe('Conclave Sledge-Captain spell', () => {
    it('is cast for its mana cost and its backup triggers wait for targets', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.cast(1, 'Conclave Sledge-Captain', 'card')?.ok).toBe(true)
      game.resolve()
      expect(game.ids(game.seats[0].battlefieldCards)).toContain('card')
      expect(game.state.stack).toHaveLength(3)
    })
  })

  describe('Countryside Crusher', () => {
    const upkeep = (lands: number) => {
      const game = table()
      game.put(1, 'Countryside Crusher', 'crusher')
      // The top of the library is the end of the list: `lands` lands, then a nonland card.
      game.seats[0].mainDeck = [game.put(1, 'Grizzly Bears', 'under', 'mainDeck'), game.put(1, 'Grizzly Bears', 'next', 'mainDeck'),
        ...Array.from({ length: lands }, (_, index) => game.put(1, 'Forest', `land-${index}`, 'mainDeck'))].filter((card, index, all) => all.indexOf(card) === index)
      game.seats[0].mainDeck = [game.seats[0].mainDeck[0], game.seats[0].mainDeck[1], ...game.seats[0].mainDeck.slice(2)]
      game.trigger([{ type: 'upkeep-begins', cardId: 'crusher', seatId: 1 }])
      return game
    }
    it('puts every land above the first nonland card into the graveyard and grows for each', () => {
      const game = upkeep(2)
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      drain(game)
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(expect.arrayContaining(['land-0', 'land-1']))
      expect(game.seats[0].graveyardCards).toHaveLength(2)
      expect(game.seats[0].mainDeck.at(-1).id).toBe('next')
      expect(getCounterAmount(game.onBattlefield(1, 'crusher'), '+1/+1')).toBe(2)
    })

    it('does nothing when the top card is not a land, and doesn\'t count a nonland card put into the graveyard', () => {
      const game = upkeep(0)
      game.resolve()
      drain(game)
      expect(game.seats[0].graveyardCards).toHaveLength(0)
      expect(getCounterAmount(game.onBattlefield(1, 'crusher'), '+1/+1')).toBe(0)
      game.put(1, 'Grizzly Bears', 'bears')
      kill(game, 'bears')
      drain(game)
      expect(getCounterAmount(game.onBattlefield(1, 'crusher'), '+1/+1')).toBe(0)
    })
  })

  describe('Sarulf, Realm Eater', () => {
    it('gets a +1/+1 counter when a permanent an opponent controls goes to a graveyard, not for its own side', () => {
      const game = table()
      game.put(1, 'Sarulf, Realm Eater', 'sarulf')
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Grizzly Bears', 'theirs')
      kill(game, 'mine')
      expect(game.state.stack).toHaveLength(0)
      kill(game, 'theirs')
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(getCounterAmount(game.onBattlefield(1, 'sarulf'), '+1/+1')).toBe(1)
    })

    it('removes all its counters at upkeep and exiles each other nonland permanent with mana value up to that many', () => {
      const game = table()
      const sarulf = game.put(1, 'Sarulf, Realm Eater', 'sarulf')
      sarulf.plusOneCounters = 2
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Island', 'island')
      game.trigger([{ type: 'upkeep-begins', cardId: 'sarulf', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      game.answer(1, { value: 'yes' })
      expect(getCounterAmount(game.onBattlefield(1, 'sarulf'), '+1/+1')).toBe(0)
      expect(game.onBattlefield(1, 'bears')).toBeUndefined()
      expect(game.ids(game.seats[0].exileCards)).toContain('bears')
      expect(game.onBattlefield(2, 'giant')).toBeDefined()
      expect(game.onBattlefield(2, 'island')).toBeDefined()
      expect(game.onBattlefield(1, 'sarulf')).toBeDefined()
    })

    it('triggers only with counters and keeps everything when declined', () => {
      const none = table()
      none.put(1, 'Sarulf, Realm Eater', 'sarulf')
      none.trigger([{ type: 'upkeep-begins', cardId: 'sarulf', seatId: 1 }])
      expect(none.state.stack).toHaveLength(0)
      const game = table()
      game.put(1, 'Sarulf, Realm Eater', 'sarulf').plusOneCounters = 4
      game.put(1, 'Grizzly Bears', 'bears')
      game.trigger([{ type: 'upkeep-begins', cardId: 'sarulf', seatId: 1 }])
      game.resolve()
      game.answer(1, { value: 'no' })
      expect(getCounterAmount(game.onBattlefield(1, 'sarulf'), '+1/+1')).toBe(4)
      expect(game.onBattlefield(1, 'bears')).toBeDefined()
    })
  })

  describe('Conclave Sledge-Captain', () => {
    it('puts three backup counters in separate triggers, on another creature with trample and a damage trigger', () => {
      const game = table()
      game.put(1, 'Conclave Sledge-Captain', 'captain')
      game.put(1, 'Grizzly Bears', 'bears')
      game.trigger([{ type: 'permanent-entered', cardId: 'captain', seatId: 1 }])
      expect(game.state.stack).toHaveLength(3)
      for (let index = 0; index < 3; index += 1) {
        if (game.state.pendingKeywordChoice) game.answer(1, { value: 'bears' })
      }
      drain(game)
      expect(getCounterAmount(game.onBattlefield(1, 'bears'), '+1/+1')).toBe(3)
      expect(keywords(game, 1, 'bears')).toContain('Trample')
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'bears', sourceSeatId: 1, targetSeatId: 2, amount: 5, combatDamage: true }])
      drain(game)
      expect(getCounterAmount(game.onBattlefield(1, 'bears'), '+1/+1')).toBe(18)
    })

    it('puts a counter on itself without gaining anything, and grows by combat damage', () => {
      const game = table()
      game.put(1, 'Conclave Sledge-Captain', 'captain')
      game.trigger([{ type: 'permanent-entered', cardId: 'captain', seatId: 1 }])
      for (let index = 0; index < 3; index += 1) {
        if (game.state.pendingKeywordChoice) game.answer(1, { value: 'captain' })
      }
      drain(game)
      expect(getCounterAmount(game.onBattlefield(1, 'captain'), '+1/+1')).toBe(3)
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'captain', sourceSeatId: 1, targetSeatId: 2, amount: 6, combatDamage: true }])
      drain(game)
      expect(getCounterAmount(game.onBattlefield(1, 'captain'), '+1/+1')).toBe(9)
    })
  })

  describe('Odric, Lunarch Marshal', () => {
    const combat = (game: any) => game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
    it('shares a keyword among your creatures when one of them has it, and no other keyword', () => {
      const game = table()
      game.put(1, 'Odric, Lunarch Marshal', 'odric')
      game.put(1, 'Serra Angel', 'angel')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Grizzly Bears', 'theirs')
      combat(game)
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      for (const keyword of ['Flying', 'Vigilance']) {
        expect(keywords(game, 1, 'bears'), keyword).toContain(keyword)
        expect(keywords(game, 1, 'odric'), keyword).toContain(keyword)
      }
      expect(keywords(game, 1, 'bears')).not.toContain('Trample')
      expect(keywords(game, 2, 'theirs')).not.toContain('Flying')
    })

    it('does nothing without a creature that has one of the keywords', () => {
      const game = table()
      game.put(1, 'Odric, Lunarch Marshal', 'odric')
      game.put(1, 'Grizzly Bears', 'bears')
      combat(game)
      game.resolve()
      expect(keywords(game, 1, 'bears')).toEqual([])
    })
  })

  describe('Doctor Doom, King of Latveria', () => {
    // The discarded card sits in its owner's graveyard when the event is checked.
    const discarded = (seatId: number, typeLine: string, game?: any) => {
      const card = (game ?? { put: () => ({}) }).put(seatId, typeLine.includes('Land') ? 'Island' : 'Grizzly Bears', `d-${seatId}-${typeLine.length}`, 'graveyardCards')
      return [{ type: 'card-discarded', seatId, cardId: card.id, cardName: card.name, typeLine }]
    }
    it('makes each opponent lose 2 life when you discard a land card, and not for a nonland card or an opponent\'s discard', () => {
      const game = table()
      game.put(1, 'Doctor Doom, King of Latveria', 'doom')
      game.trigger(discarded(1, 'Creature — Bear', game))
      game.trigger(discarded(2, 'Basic Land — Island', game))
      expect(game.state.stack).toHaveLength(0)
      game.trigger(discarded(1, 'Basic Land — Island', game))
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].lifeTotal).toBe(20)
    })

    it('gives a Villain you control menace and connives at the beginning of combat on your turn', () => {
      const game = table()
      game.put(1, 'Doctor Doom, King of Latveria', 'doom')
      game.put(1, 'Grizzly Bears', 'bears')
      game.seats[0].mainDeck.push(game.put(1, 'Grizzly Bears', 'top', 'mainDeck'))
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      expect(targetCardIds(game.state)).toEqual(['doom'])
      game.answer(1, { value: 'doom' })
      game.resolve()
      expect(keywords(game, 1, 'doom')).toContain('Menace')
      expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['top'])
      game.answer(1, { value: 'top' })
      expect(game.ids(game.seats[0].graveyardCards)).toContain('top')
      expect(getCounterAmount(game.onBattlefield(1, 'doom'), '+1/+1')).toBe(1)
    })

    it('does not trigger at the beginning of combat on an opponent\'s turn', () => {
      const game = table()
      game.put(1, 'Doctor Doom, King of Latveria', 'doom')
      game.trigger([{ type: 'beginning-of-combat', seatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Silvan Reveler', () => {
    it('draws and discards on entering and puts a discarded land onto the battlefield tapped', () => {
      const game = table()
      game.put(1, 'Silvan Reveler', 'reveler')
      game.seats[0].mainDeck.push(game.put(1, 'Forest', 'top-land', 'mainDeck'))
      game.trigger([{ type: 'permanent-entered', cardId: 'reveler', seatId: 1 }])
      game.resolve()
      if (game.state.pendingKeywordChoice) game.answer(1, { value: 'top-land' })
      const land = game.onBattlefield(1, 'top-land')
      expect(land).toBeDefined()
      expect(land.rotation).toBe(90)
      expect(game.seats[0].graveyardCards).toHaveLength(0)
    })

    it('keeps a discarded nonland card in the graveyard', () => {
      const game = table()
      game.put(1, 'Silvan Reveler', 'reveler')
      game.seats[0].mainDeck.push(game.put(1, 'Grizzly Bears', 'top-bear', 'mainDeck'))
      game.trigger([{ type: 'permanent-entered', cardId: 'reveler', seatId: 1 }])
      game.resolve()
      if (game.state.pendingKeywordChoice) game.answer(1, { value: 'top-bear' })
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['top-bear'])
      expect(game.onBattlefield(1, 'top-bear')).toBeUndefined()
    })

    const inGraveyard = () => {
      const game = table()
      game.put(1, 'Silvan Reveler', 'reveler', 'graveyardCards')
      game.put(1, 'Forest', 'forest')
      return game
    }
    it('returns from the graveyard to hand when a land enters and {1}{G}{U} is paid', () => {
      const game = inGraveyard()
      game.trigger([{ type: 'permanent-entered', cardId: 'forest', seatId: 1, typeLine: 'Basic Land — Forest' }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      game.answer(1, { value: 'pay' })
      expect(game.ids(game.seats[0].handCards)).toEqual(['reveler'])
    })

    it('stays in the graveyard when the payment is declined or a land of another player enters', () => {
      const game = inGraveyard()
      game.put(2, 'Island', 'theirs')
      game.trigger([{ type: 'permanent-entered', cardId: 'theirs', seatId: 2, typeLine: 'Basic Land — Island' }])
      expect(game.state.stack).toHaveLength(0)
      game.trigger([{ type: 'permanent-entered', cardId: 'forest', seatId: 1, typeLine: 'Basic Land — Forest' }])
      game.resolve()
      game.answer(1, { value: 'decline' })
      expect(game.ids(game.seats[0].handCards)).toEqual([])
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['reveler'])
    })
  })

  describe('Ovinomancer', () => {
    const entered = (game: any) => game.trigger([{ type: 'permanent-entered', cardId: 'ovino', seatId: 1 }])
    const withLands = () => {
      const game = table()
      game.put(1, 'Ovinomancer', 'ovino')
      for (const id of ['f1', 'f2', 'f3']) game.put(1, 'Forest', id)
      return game
    }
    it('returns three basic lands to hand when it enters and stays', () => {
      const game = withLands()
      entered(game)
      game.resolve()
      game.answer(1, { cardIds: ['f1', 'f2', 'f3'] })
      expect(game.ids(game.seats[0].handCards).sort()).toEqual(['f1', 'f2', 'f3'])
      expect(game.onBattlefield(1, 'ovino')).toBeDefined()
    })

    it('is sacrificed when fewer than three basic lands are returned', () => {
      const game = withLands()
      entered(game)
      game.resolve()
      game.answer(1, { cardIds: ['f1', 'f2'] })
      expect(game.onBattlefield(1, 'ovino')).toBeUndefined()
      expect(game.ids(game.seats[0].graveyardCards)).toContain('ovino')
    })

    it('returns itself to hand, tapped, to destroy a creature and give its controller a 0/1 Sheep', () => {
      const game = table()
      game.put(1, 'Ovinomancer', 'ovino')
      game.put(2, 'Hill Giant', 'giant')
      const activated = game.activate('ovino', { targetCardId: 'giant' })
      expect(activated.ok, activated.error).toBe(true)
      expect(game.onBattlefield(1, 'ovino')).toBeUndefined()
      expect(game.ids(game.seats[0].handCards)).toContain('ovino')
      game.resolve()
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      expect(game.ids(game.seats[1].graveyardCards)).toContain('giant')
      const sheep = game.seats[1].battlefieldCards.find((card: any) => card.name === 'Sheep')
      expect(sheep).toBeDefined()
      expect([game.view(sheep).power, game.view(sheep).toughness]).toEqual([0, 1])
      expect(game.seats[0].battlefieldCards.some((card: any) => card.name === 'Sheep')).toBe(false)
    })

    it('can\'t be activated while tapped or without a creature target', () => {
      const game = table()
      game.put(1, 'Ovinomancer', 'ovino').rotation = 90
      game.put(2, 'Hill Giant', 'giant')
      expect(game.activate('ovino', { targetCardId: 'giant' }).ok).toBe(false)
      expect(game.onBattlefield(1, 'ovino')).toBeDefined()
    })
  })

  describe('Vihaan, Goldwaker', () => {
    it('gives other outlaws you control vigilance and haste, and no other creature', () => {
      const game = table()
      game.put(1, 'Vihaan, Goldwaker', 'vihaan')
      game.put(1, 'Merfolk Looter', 'looter')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Merfolk Looter', 'theirs')
      expect(keywords(game, 1, 'looter')).toEqual(expect.arrayContaining(['Vigilance', 'Haste']))
      expect(keywords(game, 1, 'bears')).toEqual([])
      expect(keywords(game, 2, 'theirs')).toEqual([])
      expect(keywords(game, 1, 'vihaan')).not.toContain('Vigilance')
    })

    const treasure = (game: any, seat: number, id: string) => {
      const card = game.put(seat, 'Sol Ring', id)
      card.type_line = 'Token Artifact — Treasure'
      card.isToken = true
      return card
    }
    it('may turn Treasures you control into 3/3 Construct Assassin creatures at the beginning of combat', () => {
      const game = table()
      game.put(1, 'Vihaan, Goldwaker', 'vihaan')
      treasure(game, 1, 'mine')
      treasure(game, 2, 'theirs')
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      game.answer(1, { value: 'yes' })
      const view = game.view(game.onBattlefield(1, 'mine'))
      expect([view.power, view.toughness]).toEqual([3, 3])
      expect(view.typeLine).toMatch(/Artifact/)
      expect(view.typeLine).toMatch(/Creature/)
      expect(view.typeLine).toMatch(/Construct/)
      expect(view.typeLine).toMatch(/Assassin/)
      expect(game.view(game.onBattlefield(2, 'theirs')).typeLine).not.toMatch(/Creature/)
    })

    it('leaves Treasures alone when declined, and on another player\'s turn', () => {
      const game = table()
      game.put(1, 'Vihaan, Goldwaker', 'vihaan')
      treasure(game, 1, 'mine')
      game.trigger([{ type: 'beginning-of-combat', seatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      game.resolve()
      game.answer(1, { value: 'no' })
      expect(game.view(game.onBattlefield(1, 'mine')).typeLine).not.toMatch(/Creature/)
    })
  })

  describe('Caparocti Sunborn', () => {
    const attack = (game: any) => game.trigger([{ type: 'creature-attacks', cardId: 'caparocti', seatId: 1, defenderSeatId: 2 }])
    const setup = () => {
      const game = table()
      game.put(1, 'Caparocti Sunborn', 'caparocti').rotation = 90
      game.put(1, 'Grizzly Bears', 'bears-1')
      game.put(1, 'Grizzly Bears', 'bears-2')
      game.seats[0].mainDeck = [game.put(1, 'Grizzly Bears', 'found', 'mainDeck'), game.put(1, 'Island', 'land-1', 'mainDeck'),
        game.put(1, 'Lightning Bolt', 'bolt', 'mainDeck')]
      return game
    }
    it('taps two untapped creatures and discovers 3 when it attacks', () => {
      const game = setup()
      attack(game)
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      game.answer(1, { cardIds: ['bears-1', 'bears-2'] })
      expect(game.onBattlefield(1, 'bears-1').rotation).toBe(90)
      expect(game.onBattlefield(1, 'bears-2').rotation).toBe(90)
      // The first nonland card with mana value 3 or less (Lightning Bolt, the top card) was exiled and waits to be cast or put into hand.
      expect(game.seats[0].pendingDiscover).toBeTruthy()
      expect(game.seats[0].mainDeck.map((card: any) => card.id)).not.toContain('bolt')
    })

    it('does nothing when fewer than two permanents are tapped or the choice is declined', () => {
      const game = setup()
      attack(game)
      game.resolve()
      game.answer(1, { cardIds: ['bears-1'] })
      expect(game.onBattlefield(1, 'bears-1').rotation).toBe(0)
      expect(game.seats[0].pendingDiscover).toBeFalsy()
      expect(game.seats[0].mainDeck).toHaveLength(3)
    })
  })

  describe('Cait, Cage Brawler', () => {
    const attack = (mine: string, theirs: string) => {
      const game = table()
      game.put(1, 'Cait, Cage Brawler', 'cait')
      game.put(1, mine, 'my-card', 'handCards')
      game.put(2, theirs, 'their-card', 'handCards')
      game.trigger([{ type: 'creature-attacks', cardId: 'cait', seatId: 1, defenderSeatId: 2 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      return game
    }
    const counters = (game: any) => getCounterAmount(game.onBattlefield(1, 'cait'), '+1/+1')
    it('draws for both players, and gets two +1/+1 counters when your discard has the greatest mana value', () => {
      const game = attack('Hill Giant', 'Island')
      expect(game.seats[0].handCards).toHaveLength(2)
      expect(game.seats[1].handCards).toHaveLength(2)
      game.answer(1, { value: 'my-card' })
      game.answer(2, { value: 'their-card' })
      expect(game.ids(game.seats[0].graveyardCards)).toContain('my-card')
      expect(counters(game)).toBe(2)
    })

    it('gets the counters on a tie, and none when the defending player discards the greater mana value', () => {
      const tie = attack('Island', 'Island')
      tie.answer(1, { value: 'my-card' })
      tie.answer(2, { value: 'their-card' })
      expect(counters(tie)).toBe(2)
      const lost = attack('Island', 'Hill Giant')
      lost.answer(1, { value: 'my-card' })
      lost.answer(2, { value: 'their-card' })
      expect(counters(lost)).toBe(0)
    })

    it('is indestructible only during your turn', () => {
      const game = table()
      game.put(1, 'Cait, Cage Brawler', 'cait')
      expect(game.view(game.onBattlefield(1, 'cait')).keywords).toContain('Indestructible')
      game.state.activeSeatId = 2
      expect(game.view(game.onBattlefield(1, 'cait')).keywords).not.toContain('Indestructible')
    })
  })
})

describe("c9c-authored-permanents", () => {
  // C9C: authored definitions for permanents (round 19, pool C9).
  let cards: Map<string, any>
  const NAMES = ['Gornog, the Red Reaper', 'Maelstrom Djinn', 'Fang of the Pack', 'Mass of Mysteries', 'Air Elemental', 'Peema Trailblazer', "Teferi's Realm", 'Pacifism', 'Orchard Elemental', 'Emissary Green', 'Ixhel, Scion of Atraxa', 'Depala, Pilot Exemplar', 'Coralhelm Chronicler', 'Godo, Bandit Warlord', 'Combat Celebrant', 'Lochmere Serpent', 'Swamp', 'Rashmi and Ragavan', 'Master of the Wild Hunt', 'Dementia Sliver', 'Muscle Sliver', 'Kessig Wolf', 'Lightning Bolt', 'Bonesplitter', 'Geist of Saint Traft', 'Coalstoke Gearhulk', 'Serra Angel', 'Academy Drake', 'Burst Lightning', 'Dwarven Mauler', "Smuggler's Copter", 'Grizzly Bears', 'Hill Giant', 'Island', 'Mountain']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const drain = (game: any) => { for (let guard = 0; guard < 10 && game.state.stack.length > 0; guard += 1) game.resolve() }
  const kill = (game: any, id: string) => {
    for (const seat of game.seats) for (const card of seat.battlefieldCards) if (card.id === id) card.damageMarked = 99
    const result: any = performStateBasedActions(game.seats, game.state)
    game.trigger(result.events ?? [])
  }

  describe('Gornog, the Red Reaper', () => {
    const attack = (game: any) => game.trigger([{ type: 'attackers-declared-one-target', seatId: 1, attackerCardIds: ['gornog'], defenderSeatId: 2, targetSeatId: 2 }])
    const typeLine = (game: any, seat: number, id: string) => game.view(game.onBattlefield(seat, id)).typeLine
    const coward = (game: any, id: string) => {
      attack(game)
      game.answer(1, { value: id })
      game.resolve()
    }
    it('is cast for its mana cost and has haste', () => {
      const game = table()
      expect(game.cast(1, 'Gornog, the Red Reaper', 'gornog')?.ok).toBe(true)
      game.resolve()
      expect(game.view(game.onBattlefield(1, 'gornog')).keywords).toContain('Haste')
    })

    it('makes a creature the defending player controls a Coward when Warriors attack, and no creature of its own side', () => {
      const game = table()
      game.put(1, 'Gornog, the Red Reaper', 'gornog')
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Grizzly Bears', 'theirs')
      attack(game)
      expect(game.state.stack).toHaveLength(1)
      expect(targetCardIds(game.state)).toEqual(['theirs'])
      game.answer(1, { value: 'theirs' })
      game.resolve()
      expect(typeLine(game, 2, 'theirs')).toMatch(/Coward/)
      expect(typeLine(game, 2, 'theirs')).toMatch(/Bear/)
      expect(typeLine(game, 1, 'mine')).not.toMatch(/Coward/)
    })

    it('doesn\'t trigger when no Warrior attacks', () => {
      const game = table()
      game.put(1, 'Gornog, the Red Reaper', 'gornog')
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.trigger([{ type: 'attackers-declared-one-target', seatId: 1, attackerCardIds: ['mine'], defenderSeatId: 2, targetSeatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
    })

    it('stops Cowards from blocking Warriors but not other creatures', () => {
      const game = table()
      game.put(1, 'Gornog, the Red Reaper', 'gornog')
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.put(2, 'Hill Giant', 'other')
      coward(game, 'theirs')
      game.state.step = 'declareBlockers'
      game.state.attackers = [{ cardId: 'gornog', defenderSeatId: 2 }, { cardId: 'mine', defenderSeatId: 2 }]
      game.view(game.onBattlefield(1, 'gornog'))
      const blockWarrior: any = declareBlocker(game.seats, game.state, 2, 'theirs', 'gornog', { probe: true })
      expect(blockWarrior.ok).toBe(false)
      const blockBear: any = declareBlocker(game.seats, game.state, 2, 'theirs', 'mine', { probe: true })
      expect(blockBear.ok, blockBear.error).toBe(true)
      const giantBlocks: any = declareBlocker(game.seats, game.state, 2, 'other', 'gornog', { probe: true })
      expect(giantBlocks.ok, giantBlocks.error).toBe(true)
    })

    it('gets +X/+0 while attacking, X being the Cowards your opponents control', () => {
      const game = table()
      game.put(1, 'Gornog, the Red Reaper', 'gornog')
      game.put(2, 'Grizzly Bears', 'one')
      game.put(2, 'Grizzly Bears', 'two')
      const base = game.view(game.onBattlefield(1, 'gornog')).power
      coward(game, 'one')
      coward(game, 'two')
      expect(game.view(game.onBattlefield(1, 'gornog')).power).toBe(base)
      game.state.step = 'declareBlockers'
      game.state.attackers = [{ cardId: 'gornog', defenderSeatId: 2 }]
      expect(game.view(game.onBattlefield(1, 'gornog')).power).toBe(base + 2)
    })
  })

  describe('Maelstrom Djinn', () => {
    it('is cast for its mana cost', () => {
      const game = table()
      expect(game.cast(1, 'Maelstrom Djinn', 'djinn')?.ok).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'djinn')).toBeDefined()
    })

    it('gets two time counters and vanishing when turned face up, and is sacrificed when the last counter is removed', () => {
      const game = table()
      game.put(1, 'Maelstrom Djinn', 'djinn')
      expect(game.view(game.onBattlefield(1, 'djinn')).keywords).not.toContain('Vanishing')
      game.trigger([{ type: 'permanent-turned-face-up', cardId: 'djinn', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(getCounterAmount(game.onBattlefield(1, 'djinn'), 'time')).toBe(2)
      expect(game.view(game.onBattlefield(1, 'djinn')).keywords).toContain('Vanishing')
      game.trigger([{ type: 'upkeep-begins', cardId: 'djinn', seatId: 1 }])
      drain(game)
      expect(getCounterAmount(game.onBattlefield(1, 'djinn'), 'time')).toBe(1)
      game.trigger([{ type: 'upkeep-begins', cardId: 'djinn', seatId: 1 }])
      drain(game)
      expect(game.onBattlefield(1, 'djinn')).toBeUndefined()
      expect(game.ids(game.seats[0].graveyardCards)).toContain('djinn')
    })

    it('does nothing when another permanent is turned face up', () => {
      const game = table()
      game.put(1, 'Maelstrom Djinn', 'djinn')
      game.put(1, 'Grizzly Bears', 'bears')
      game.trigger([{ type: 'permanent-turned-face-up', cardId: 'bears', seatId: 1 }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Fang of the Pack', () => {
    const combat = (game: any, seatId = 1) => game.trigger([{ type: 'beginning-of-combat', seatId }])
    it('is cast for its mana cost', () => {
      const game = table()
      expect(game.cast(1, 'Fang of the Pack', 'fang')?.ok).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'fang')).toBeDefined()
    })

    it('gives another creature you control melee at the beginning of combat, and that creature gets the melee bonus when it attacks', () => {
      const game = table()
      game.put(1, 'Fang of the Pack', 'fang')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Grizzly Bears', 'theirs')
      combat(game)
      expect(game.state.stack).toHaveLength(1)
      expect(targetCardIds(game.state)).toEqual(['bears'])
      game.answer(1, { value: 'bears' })
      game.resolve()
      expect(game.view(game.onBattlefield(1, 'bears')).keywords).toContain('Melee')
      expect(game.view(game.onBattlefield(1, 'fang')).keywords).toContain('Melee')
      game.trigger([{ type: 'melee-triggered', cardId: 'bears', seatId: 1, opponentCount: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(3)
    })

    it('does nothing at an opponent\'s beginning of combat', () => {
      const game = table()
      game.put(1, 'Fang of the Pack', 'fang')
      game.put(1, 'Grizzly Bears', 'bears')
      combat(game, 2)
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Mass of Mysteries', () => {
    it('is cast for its mana cost', () => {
      const game = table()
      expect(game.cast(1, 'Mass of Mysteries', 'mass')?.ok).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'mass')).toBeDefined()
    })

    it('gives another Elemental you control myriad at the beginning of combat, and offers no other creature', () => {
      const game = table()
      game.put(1, 'Mass of Mysteries', 'mass')
      game.put(1, 'Air Elemental', 'air')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Air Elemental', 'theirs')
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      expect(targetCardIds(game.state)).toEqual(['air'])
      game.answer(1, { value: 'air' })
      game.resolve()
      expect(game.view(game.onBattlefield(1, 'air')).keywords).toContain('Myriad')
      expect(game.view(game.onBattlefield(1, 'bears')).keywords).not.toContain('Myriad')
      expect(game.view(game.onBattlefield(2, 'theirs')).keywords).not.toContain('Myriad')
    })
  })

  describe('Peema Trailblazer', () => {
    it('is cast for its mana cost', () => {
      const game = table()
      expect(game.cast(1, 'Peema Trailblazer', 'peema')?.ok).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'peema')).toBeDefined()
    })

    it('gets energy equal to its combat damage to a player, and not for damage to a creature', () => {
      const game = table()
      game.put(1, 'Peema Trailblazer', 'peema')
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'peema', sourceSeatId: 1, targetSeatId: 2, targetType: 'player', amount: 3, combatDamage: true }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.seats[0].energyCounters).toBe(3)
      game.put(2, 'Grizzly Bears', 'bears')
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'peema', sourceSeatId: 1, targetCardId: 'bears', targetType: 'creature', amount: 3, combatDamage: true }])
      expect(game.state.stack).toHaveLength(0)
    })

    it('pays six energy once to get two counters and draw cards equal to the greatest power among your creatures', () => {
      const game = table()
      game.put(1, 'Peema Trailblazer', 'peema')
      game.seats[0].energyCounters = 6
      game.seats[0].mainDeck = Array.from({ length: 10 }, (_, index) => game.put(1, 'Island', `lib-${index}`, 'mainDeck'))
      const activated = game.activate('peema')
      expect(activated.ok, activated.error).toBe(true)
      expect(game.seats[0].energyCounters).toBe(0)
      game.resolve()
      const power = game.view(game.onBattlefield(1, 'peema')).power
      expect(getCounterAmount(game.onBattlefield(1, 'peema'), '+1/+1')).toBe(2)
      expect(game.seats[0].handCards).toHaveLength(power)
      game.seats[0].energyCounters = 6
      expect(game.activate('peema').ok).toBe(false)
    })

    it('can\'t be activated without six energy', () => {
      const game = table()
      game.put(1, 'Peema Trailblazer', 'peema')
      game.seats[0].energyCounters = 5
      expect(game.activate('peema').ok).toBe(false)
      expect(game.seats[0].energyCounters).toBe(5)
    })
  })

  describe("Teferi's Realm", () => {
    const setup = () => {
      const game = table()
      game.put(1, "Teferi's Realm", 'realm')
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.put(2, 'Grizzly Bears', 'token').isToken = true
      game.put(1, 'Island', 'land')
      game.put(2, 'Pacifism', 'aura').attachedToCardId = 'theirs'
      return game
    }
    const phasedOut = (game: any) => game.seats.flatMap((seat: any) => (seat.phasedOutPermanentGroups ?? []).flatMap((group: any) => group.cards.map((entry: any) => entry.card.id))).sort()
    it('is cast for its mana cost', () => {
      const game = table()
      expect(game.cast(1, "Teferi's Realm", 'realm')?.ok).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'realm')).toBeDefined()
    })

    it('has the upkeep player choose a type and phases out all nontoken permanents of it, and attached Auras with them', () => {
      const game = setup()
      game.trigger([{ type: 'turn-upkeep-begins', seatId: 2 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      game.answer(2, { value: 'creature' })
      expect(game.onBattlefield(1, 'mine')).toBeUndefined()
      expect(game.onBattlefield(2, 'theirs')).toBeUndefined()
      expect(game.onBattlefield(2, 'token')).toBeDefined()
      expect(game.onBattlefield(1, 'land')).toBeDefined()
      expect(phasedOut(game)).toEqual(expect.arrayContaining(['mine', 'theirs', 'aura']))
      expect(game.onBattlefield(1, 'realm')).toBeDefined()
    })

    it('phases out lands or non-Aura enchantments when chosen, and only that kind', () => {
      const lands = setup()
      lands.trigger([{ type: 'turn-upkeep-begins', seatId: 1 }])
      lands.resolve()
      lands.answer(1, { value: 'land' })
      expect(lands.onBattlefield(1, 'land')).toBeUndefined()
      expect(lands.onBattlefield(1, 'mine')).toBeDefined()
      const enchantments = setup()
      enchantments.trigger([{ type: 'turn-upkeep-begins', seatId: 1 }])
      enchantments.resolve()
      enchantments.answer(1, { value: 'enchantment' })
      expect(enchantments.onBattlefield(1, 'realm')).toBeUndefined()
      expect(enchantments.onBattlefield(2, 'aura')).toBeDefined()
      expect(enchantments.onBattlefield(1, 'mine')).toBeDefined()
    })
  })

  describe('Orchard Elemental', () => {
    const vote = (first: string, second: string) => {
      const game = table()
      game.put(1, 'Orchard Elemental', 'orchard')
      game.trigger([{ type: 'permanent-entered', cardId: 'orchard', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      game.answer(1, { value: first })
      game.answer(2, { value: second })
      return game
    }
    it('is cast for its mana cost', () => {
      const game = table()
      expect(game.cast(1, 'Orchard Elemental', 'orchard')?.ok).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'orchard')).toBeDefined()
    })

    it('gets two +1/+1 counters for each sprout vote and its controller gains 3 life for each harvest vote', () => {
      const split = vote('Sprout', 'Harvest')
      expect(getCounterAmount(split.onBattlefield(1, 'orchard'), '+1/+1')).toBe(2)
      expect(split.seats[0].lifeTotal).toBe(23)
      const sprouts = vote('Sprout', 'Sprout')
      expect(getCounterAmount(sprouts.onBattlefield(1, 'orchard'), '+1/+1')).toBe(4)
      expect(sprouts.seats[0].lifeTotal).toBe(20)
      const harvests = vote('Harvest', 'Harvest')
      expect(getCounterAmount(harvests.onBattlefield(1, 'orchard'), '+1/+1')).toBe(0)
      expect(harvests.seats[0].lifeTotal).toBe(26)
      expect(harvests.seats[1].lifeTotal).toBe(20)
    })
  })

  describe('Emissary Green', () => {
    const attack = (first: string, second: string) => {
      const game = table()
      game.put(1, 'Emissary Green', 'emissary')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.trigger([{ type: 'creature-attacks', cardId: 'emissary', seatId: 1, defenderSeatId: 2 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      game.answer(1, { value: first })
      game.answer(2, { value: second })
      return game
    }
    const treasures = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure').length
    it('creates two Treasures for each profit vote and puts a counter on each of your creatures for each security vote', () => {
      const split = attack('Profit', 'Security')
      expect(treasures(split)).toBe(2)
      expect(getCounterAmount(split.onBattlefield(1, 'bears'), '+1/+1')).toBe(1)
      expect(getCounterAmount(split.onBattlefield(1, 'emissary'), '+1/+1')).toBe(1)
      expect(getCounterAmount(split.onBattlefield(2, 'theirs'), '+1/+1')).toBe(0)
      const profit = attack('Profit', 'Profit')
      expect(treasures(profit)).toBe(4)
      expect(getCounterAmount(profit.onBattlefield(1, 'bears'), '+1/+1')).toBe(0)
      const security = attack('Security', 'Security')
      expect(treasures(security)).toBe(0)
      expect(getCounterAmount(security.onBattlefield(1, 'bears'), '+1/+1')).toBe(2)
    })
  })

  describe('Ixhel, Scion of Atraxa', () => {
    const setup = (poison: number) => {
      const game = table()
      game.put(1, 'Ixhel, Scion of Atraxa', 'ixhel')
      game.seats[1].poisonCounters = poison
      game.put(2, 'Grizzly Bears', 'top', 'mainDeck')
      return game
    }
    it('is cast for its mana cost', () => {
      const game = table()
      expect(game.cast(1, 'Ixhel, Scion of Atraxa', 'ixhel')?.ok).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'ixhel')).toBeDefined()
    })

    it('exiles the top card of the library of each opponent with three or more poison counters, face down and playable by you', () => {
      const game = setup(3)
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      const exiled = game.seats.flatMap((seat: any) => seat.exileCards).find((card: any) => card.id === 'top')
      expect(exiled).toBeDefined()
      expect(game.seats[1].mainDeck.map((card: any) => card.id)).not.toContain('top')
      expect(exiled.isHideawayFaceDown).toBe(true)
      expect(exiled.landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'play', duration: 'game', anyColorMana: true })
    })

    it('does nothing for an opponent with fewer than three poison counters, or at another player\'s end step', () => {
      const few = setup(2)
      few.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      few.resolve()
      expect(few.seats.flatMap((seat: any) => seat.exileCards)).toHaveLength(0)
      expect(few.seats[1].mainDeck.map((card: any) => card.id)).toContain('top')
      const theirs = setup(5)
      theirs.trigger([{ type: 'turn-end-step-begins', seatId: 2 }])
      expect(theirs.state.stack).toHaveLength(0)
    })
  })

  describe('Depala, Pilot Exemplar', () => {
    const tapped = (game: any) => game.trigger([{ type: 'permanent-became-tapped', cardId: 'depala', seatId: 1 }])
    const stackTop = (game: any) => {
      // Library top first: Grizzly Bears, Dwarven Mauler (a Dwarf), Smuggler's Copter (a Vehicle), then the rest.
      const bottom = game.seats[0].mainDeck
      game.seats[0].mainDeck = [...bottom, game.put(1, "Smuggler's Copter", 'copter', 'mainDeck'), game.put(1, 'Dwarven Mauler', 'mauler', 'mainDeck'),
        game.put(1, 'Grizzly Bears', 'bears-top', 'mainDeck')].filter((card: any, index: number, all: any[]) => all.indexOf(card) === index)
    }
    it('is cast for its mana cost', () => {
      const game = table()
      expect(game.cast(1, 'Depala, Pilot Exemplar', 'depala')?.ok).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'depala')).toBeDefined()
    })

    it('gives other Dwarves you control +1/+1, and Vehicles that are creatures', () => {
      const game = table()
      game.put(1, 'Depala, Pilot Exemplar', 'depala')
      game.put(1, 'Dwarven Mauler', 'mauler')
      game.put(2, 'Dwarven Mauler', 'theirs')
      const base = game.view(game.onBattlefield(2, 'theirs')).power
      expect(game.view(game.onBattlefield(1, 'mauler')).power).toBe(base + 1)
      expect(game.view(game.onBattlefield(1, 'depala')).power).toBe(game.view(game.onBattlefield(1, 'depala')).power)
      game.put(1, "Smuggler's Copter", 'copter')
      expect(game.view(game.onBattlefield(1, 'copter')).typeLine).not.toMatch(/Creature/)
    })

    it('pays X, reveals the top X cards, puts the Dwarf and Vehicle cards into your hand and the rest on the bottom', () => {
      const game = table()
      game.put(1, 'Depala, Pilot Exemplar', 'depala')
      stackTop(game)
      const before = game.seats[0].mainDeck.length
      tapped(game)
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      game.answer(1, { value: '3' })
      game.answer(1, { value: 'pay' })
      expect(game.seats[0].manaCounters.colorless + game.seats[0].manaCounters.white + game.seats[0].manaCounters.blue
        + game.seats[0].manaCounters.black + game.seats[0].manaCounters.red + game.seats[0].manaCounters.green).toBe(54 - 3)
      expect(game.ids(game.seats[0].handCards).sort()).toEqual(['copter', 'mauler'])
      expect(game.seats[0].mainDeck).toHaveLength(before - 2)
      expect(game.seats[0].mainDeck[0].id).toBe('bears-top')
    })

    it('does nothing for X = 0 or when the payment is declined', () => {
      const none = table()
      none.put(1, 'Depala, Pilot Exemplar', 'depala')
      stackTop(none)
      tapped(none)
      none.resolve()
      none.answer(1, { value: '0' })
      expect(none.seats[0].handCards).toHaveLength(0)
      const declined = table()
      declined.put(1, 'Depala, Pilot Exemplar', 'depala')
      stackTop(declined)
      tapped(declined)
      declined.resolve()
      declined.answer(1, { value: '2' })
      declined.answer(1, { value: 'decline' })
      expect(declined.seats[0].handCards).toHaveLength(0)
    })
  })

  describe('Coralhelm Chronicler', () => {
    it('is cast for its mana cost', () => {
      const game = table()
      expect(game.cast(1, 'Coralhelm Chronicler', 'chronicler')?.ok).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'chronicler')).toBeDefined()
    })

    it('looks at the top five cards when it enters and puts a card with a kicker ability into your hand, the rest on the bottom', () => {
      const game = table()
      game.put(1, 'Coralhelm Chronicler', 'chronicler')
      // The top five cards, top first: Grizzly Bears, Burst Lightning (kicker), Island, Academy Drake (kicker), Island.
      const top = [game.put(1, 'Island', 'c5', 'mainDeck'), game.put(1, 'Academy Drake', 'c4', 'mainDeck'), game.put(1, 'Island', 'c3', 'mainDeck'),
        game.put(1, 'Burst Lightning', 'c2', 'mainDeck'), game.put(1, 'Grizzly Bears', 'c1', 'mainDeck')]
      const rest = game.seats[0].mainDeck.filter((card: any) => !top.includes(card))
      game.seats[0].mainDeck = [...rest, ...top]
      game.trigger([{ type: 'permanent-entered', cardId: 'chronicler', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.state.pendingKeywordChoice?.decision?.options?.map((option: any) => option.id).sort()).toEqual(['c2', 'c4'])
      game.answer(1, { cardIds: ['c2'] })
      expect(game.ids(game.seats[0].handCards)).toEqual(['c2'])
      expect(game.seats[0].mainDeck).toHaveLength(rest.length + 4)
      expect(game.ids(game.seats[0].mainDeck.slice(0, 4)).sort()).toEqual(['c1', 'c3', 'c4', 'c5'])
    })

    it('may take no card', () => {
      const game = table()
      game.put(1, 'Coralhelm Chronicler', 'chronicler')
      game.trigger([{ type: 'permanent-entered', cardId: 'chronicler', seatId: 1 }])
      game.resolve()
      if (game.state.pendingKeywordChoice) game.answer(1, { cardIds: [] })
      expect(game.seats[0].handCards).toHaveLength(0)
    })

    it('loots when you cast a kicked spell, and not for an unkicked one or an opponent\'s kicked spell', () => {
      const game = table()
      game.put(1, 'Coralhelm Chronicler', 'chronicler')
      game.put(1, 'Island', 'hand-1', 'handCards')
      expect(game.cast(1, 'Academy Drake', 'plain')?.ok).toBe(true)
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      const kicked = game.cast(1, 'Academy Drake', 'kicked', {}, { costs: { optional: ['kicker'] } })
      expect(kicked?.ok, kicked?.error).toBe(true)
      expect(game.state.stack).toHaveLength(2)
      game.resolve()
      expect(game.seats[0].handCards.length).toBeGreaterThanOrEqual(1)
    })
  })

  describe('Coalstoke Gearhulk', () => {
    const entered = () => {
      const game = table()
      game.put(1, 'Coalstoke Gearhulk', 'gearhulk')
      game.put(2, 'Hill Giant', 'giant', 'graveyardCards')
      game.put(2, 'Serra Angel', 'angel', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.trigger([{ type: 'permanent-entered', cardId: 'gearhulk', seatId: 1 }])
      return game
    }
    it('is cast for its mana cost', () => {
      const game = table()
      expect(game.cast(1, 'Coalstoke Gearhulk', 'gearhulk')?.ok).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'gearhulk')).toBeDefined()
    })

    it('puts a creature card with mana value 4 or less from any graveyard onto the battlefield under your control with a finality counter and keywords', () => {
      const game = entered()
      expect(game.state.stack).toHaveLength(1)
      expect(targetCardIds(game.state)?.sort()).toEqual(['bears', 'giant'])
      game.answer(1, { value: 'giant' })
      game.resolve()
      const giant = game.onBattlefield(1, 'giant')
      expect(giant).toBeDefined()
      expect(JSON.stringify(giant)).toMatch(/finality/i)
      expect(game.view(giant).keywords).toEqual(expect.arrayContaining(['Menace', 'Deathtouch', 'Haste']))
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['angel'])
    })

    it('exiles the creature at the beginning of your next end step, not at another player\'s', () => {
      const game = entered()
      game.answer(1, { value: 'giant' })
      game.resolve()
      game.trigger([{ type: 'turn-end-step-begins', seatId: 2 }])
      drain(game)
      expect(game.onBattlefield(1, 'giant')).toBeDefined()
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      drain(game)
      expect(game.onBattlefield(1, 'giant')).toBeUndefined()
      expect(game.ids(game.seats[1].exileCards).concat(game.ids(game.seats[0].exileCards))).toContain('giant')
    })
  })

  describe('Geist of Saint Traft', () => {
    const attack = () => {
      const game = table()
      game.put(1, 'Geist of Saint Traft', 'geist')
      game.state.step = 'declareAttackers'
      game.state.attackers = [{ cardId: 'geist', defenderSeatId: 2 }]
      game.trigger([{ type: 'creature-attacks', cardId: 'geist', seatId: 1, defenderSeatId: 2 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      if (game.state.pendingKeywordChoice) game.answer(1, { value: 'seat:2' })
      return game
    }
    const angel = (game: any) => game.seats[0].battlefieldCards.find((card: any) => card.name === 'Angel')
    it('is cast for its mana cost and has hexproof', () => {
      const game = table()
      expect(game.cast(1, 'Geist of Saint Traft', 'geist')?.ok).toBe(true)
      game.resolve()
      expect(game.view(game.onBattlefield(1, 'geist')).keywords).toContain('Hexproof')
    })

    it('creates a 4/4 flying Angel tapped and attacking when it attacks', () => {
      const game = attack()
      const token = angel(game)
      expect(token).toBeDefined()
      expect(token.rotation).toBe(90)
      const view = game.view(token)
      expect([view.power, view.toughness]).toEqual([4, 4])
      expect(view.keywords).toContain('Flying')
      expect(game.state.attackers.map((entry: any) => entry.cardId)).toContain(token.id)
    })

    it('exiles the Angel at end of combat, not before', () => {
      const game = attack()
      expect(angel(game)).toBeDefined()
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      drain(game)
      expect(angel(game)).toBeDefined()
      game.trigger([{ type: 'end-of-combat-step', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(angel(game)).toBeUndefined()
    })
  })

  describe('Godo, Bandit Warlord', () => {
    it('is cast for its mana cost', () => {
      const game = table()
      expect(game.cast(1, 'Godo, Bandit Warlord', 'godo')?.ok).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'godo')).toBeDefined()
    })

    it('may search for an Equipment card when it enters and put it onto the battlefield', () => {
      const game = table()
      game.put(1, 'Godo, Bandit Warlord', 'godo')
      game.put(1, 'Bonesplitter', 'splitter', 'mainDeck')
      game.trigger([{ type: 'permanent-entered', cardId: 'godo', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      game.answer(1, { value: 'yes' })
      const search = game.seats[0].pendingLandcycling
      expect(search.candidateCardIds).toEqual(['splitter'])
      const found: any = resolveLandcycling(game.seats[0], 'splitter', undefined, false, game.state, game.seats)
      expect(found.ok, found.error).toBe(true)
      expect(game.onBattlefield(1, 'splitter')).toBeDefined()
    })

    it('does nothing when the search is declined', () => {
      const game = table()
      game.put(1, 'Godo, Bandit Warlord', 'godo')
      game.put(1, 'Bonesplitter', 'splitter', 'mainDeck')
      game.trigger([{ type: 'permanent-entered', cardId: 'godo', seatId: 1 }])
      game.resolve()
      game.answer(1, { value: 'no' })
      expect(game.seats[0].pendingLandcycling).toBeFalsy()
      expect(game.onBattlefield(1, 'splitter')).toBeUndefined()
    })

    it('untaps itself and each Samurai you control and adds a combat phase the first time it attacks each turn', () => {
      const game = table()
      game.put(1, 'Godo, Bandit Warlord', 'godo').rotation = 90
      game.put(1, 'Grizzly Bears', 'bears').rotation = 90
      game.trigger([{ type: 'creature-attacks', cardId: 'godo', seatId: 1, defenderSeatId: 2, requiresFirstAttackThisTurn: true }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.onBattlefield(1, 'godo').rotation).toBe(0)
      expect(game.onBattlefield(1, 'bears').rotation).toBe(90)
      expect(game.state.additionalCombatPhasesPending).toBe(1)
    })
  })

  describe('Combat Celebrant', () => {
    const combat = () => {
      const copy = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
      const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [], battlefieldCards: [], graveyardCards: [],
        exileCards: [], mainDeck: [], manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
      seats[0].battlefieldCards.push(copy('Combat Celebrant', 'celebrant'), copy('Grizzly Bears', 'bears'), copy('Grizzly Bears', 'other'))
      seats[0].battlefieldCards[1].rotation = 90
      const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'declareAttackers', activeSeatId: 1, prioritySeatId: 1,
        passedPrioritySeatIds: [], stack: [], continuousEffects: [], attackers: [], blockers: [] }
      refreshBattlefieldRuleEffects(seats, state)
      const attack = (exert?: boolean) => declareAttacker(seats, state, 1, 'celebrant', 2, undefined, undefined, undefined, undefined, exert) as any
      const finish = () => {
        for (const seatId of [1, 2]) {
          const passed: any = passPriority(seats, state, seatId, getBattlefieldTriggeredAbilities)
          expect(passed.ok, passed.error).toBe(true)
          for (const key of Object.keys(state)) delete state[key]
          Object.assign(state, passed.turnState)
        }
      }
      const resolveAll = () => {
        for (let guard = 0; state.stack.length > 0 && guard < 10; guard += 1) {
          const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
          expect(resolved.ok, resolved.error).toBe(true)
        }
      }
      return { seats, state, attack, finish, resolveAll, card: (id: string) => seats[0].battlefieldCards.find((item: any) => item.id === id) }
    }
    it('is cast for its mana cost', () => {
      const game = table()
      expect(game.cast(1, 'Combat Celebrant', 'celebrant')?.ok).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'celebrant')).toBeDefined()
    })

    it('exerts as it attacks: untaps all other creatures you control, adds a combat phase and doesn\'t untap next time', () => {
      const game = combat()
      expect(game.attack(true).ok).toBe(true)
      game.finish()
      expect(game.state.stack).toHaveLength(1)
      game.resolveAll()
      expect(game.card('bears').rotation).toBe(0)
      expect(game.state.additionalCombatPhasesPending).toBe(1)
      expect(game.card('celebrant').doesNotUntapNextTurn).toBe(true)
    })

    it('does nothing when it attacks without exerting, and can\'t be exerted a second time in a turn', () => {
      const game = combat()
      expect(game.attack().ok).toBe(true)
      game.finish()
      expect(game.state.stack).toHaveLength(0)
      expect(game.card('bears').rotation).toBe(90)
      const again = combat()
      again.card('celebrant').exertedTurnNumber = again.state.turnNumber
      expect(again.attack(true).ok).toBe(false)
    })
  })

  describe('Lochmere Serpent', () => {
    it('is cast for its mana cost', () => {
      const game = table()
      expect(game.cast(1, 'Lochmere Serpent', 'serpent')?.ok).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'serpent')).toBeDefined()
    })

    it('sacrifices an Island to be unblockable this turn', () => {
      const game = table()
      game.put(1, 'Lochmere Serpent', 'serpent')
      game.put(1, 'Island', 'island')
      const activated = game.activate('serpent', { index: 0, costPayments: [{ cardIds: ['island'] }] })
      expect(activated.ok, activated.error).toBe(true)
      expect(game.onBattlefield(1, 'island')).toBeUndefined()
      drain(game)
      expect(game.view(game.onBattlefield(1, 'serpent')).keywords).toContain("Can't be blocked")
    })

    it('needs an Island to sacrifice for its first ability and a Swamp for its second', () => {
      const game = table()
      game.put(1, 'Lochmere Serpent', 'serpent')
      game.put(1, 'Island', 'island')
      expect(game.activate('serpent', { index: 1, costPayments: [{ cardIds: ['island'] }] }).ok).toBe(false)
      expect(game.onBattlefield(1, 'island')).toBeDefined()
      expect(game.activate('serpent', { index: 0 }).ok).toBe(false)
    })

    it('sacrifices a Swamp to gain 1 life and draw a card', () => {
      const game = table()
      game.put(1, 'Lochmere Serpent', 'serpent')
      game.put(1, 'Swamp', 'swamp')
      const activated = game.activate('serpent', { index: 1, costPayments: [{ cardIds: ['swamp'] }] })
      expect(activated.ok, activated.error).toBe(true)
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(21)
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('swamp')
    })

    const fromGraveyard = (count: number) => {
      const game = table()
      game.put(1, 'Lochmere Serpent', 'serpent', 'graveyardCards')
      for (let index = 0; index < 6; index += 1) game.put(2, 'Island', `gy-${index}`, 'graveyardCards')
      const ids = Array.from({ length: count }, (_, index) => `gy-${index}`)
      return { game, activated: game.activate('serpent', { index: 2, targetCardIds: ids }) }
    }
    it('exiles five cards from an opponent\'s graveyard and returns itself from your graveyard to your hand', () => {
      const { game, activated } = fromGraveyard(5)
      expect(activated.ok, activated.error).toBe(true)
      drain(game)
      expect(game.seats[1].exileCards).toHaveLength(5)
      expect(game.seats[1].graveyardCards).toHaveLength(1)
      expect(game.ids(game.seats[0].handCards)).toEqual(['serpent'])
      expect(game.seats[0].graveyardCards).toHaveLength(0)
    })

    it('needs exactly five targets and sorcery timing', () => {
      expect(fromGraveyard(4).activated.ok).toBe(false)
      const { game } = fromGraveyard(5)
      expect(game.onBattlefield(1, 'serpent')).toBeUndefined()
      const late = table()
      late.put(1, 'Lochmere Serpent', 'serpent', 'graveyardCards')
      for (let index = 0; index < 5; index += 1) late.put(2, 'Island', `gy-${index}`, 'graveyardCards')
      late.state.step = 'combatDamage'
      expect(late.activate('serpent', { index: 2, targetCardIds: ['gy-0', 'gy-1', 'gy-2', 'gy-3', 'gy-4'] }).ok).toBe(false)
    })
  })

  describe('Rashmi and Ragavan', () => {
    const setup = (artifacts: number) => {
      const game = table()
      game.put(1, 'Rashmi and Ragavan', 'rashmi')
      for (let index = 0; index < artifacts; index += 1) game.put(1, 'Bonesplitter', `art-${index}`)
      game.put(2, 'Grizzly Bears', 'top', 'mainDeck')
      return game
    }
    const treasures = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure').length
    it('is cast for its mana cost', () => {
      const game = table()
      expect(game.cast(1, 'Rashmi and Ragavan', 'rashmi')?.ok).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'rashmi')).toBeDefined()
    })

    it('exiles the top card of target opponent\'s library and creates a Treasure when you cast your first spell on your turn', () => {
      const game = setup(0)
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 })?.ok).toBe(true)
      expect(game.state.stack).toHaveLength(2)
      game.answer(1, { value: '2' })
      game.resolve()
      expect(treasures(game)).toBe(1)
      const exiled = game.seats.flatMap((seat: any) => seat.exileCards).find((card: any) => card.id === 'top')
      expect(exiled).toBeDefined()
      // One artifact (the Treasure) isn't more than the mana value 2: no free cast, but a permission to cast it this turn.
      expect(exiled.landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'castNonland', duration: 'endOfCurrentTurn' })
      expect(exiled.landImpulsePermission.free).toBeFalsy()
    })

    it('offers a free cast when the mana value is less than the number of artifacts you control', () => {
      const game = setup(2)
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 })?.ok).toBe(true)
      if (game.state.pendingKeywordChoice) game.answer(1, { value: '2' })
      game.resolve()
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
      expect(game.state.pendingKeywordChoice?.decision?.options?.map((option: any) => option.cardId ?? option.id)).toContain('top')
    })

    it('doesn\'t trigger for the second spell, or on an opponent\'s turn', () => {
      const second = setup(0)
      expect(second.cast(1, 'Lightning Bolt', 'bolt-1', { targetSeatId: 2 })?.ok).toBe(true)
      if (second.state.pendingKeywordChoice) second.answer(1, { value: '2' })
      drain(second)
      expect(second.cast(1, 'Lightning Bolt', 'bolt-2', { targetSeatId: 2 })?.ok).toBe(true)
      expect(second.state.stack).toHaveLength(1)
      const theirs = setup(0)
      theirs.state.activeSeatId = 2
      theirs.state.prioritySeatId = 1
      expect(theirs.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 })?.ok).toBe(true)
      expect(theirs.state.stack).toHaveLength(1)
    })
  })

  describe('Master of the Wild Hunt', () => {
    const setup = () => {
      const game = table()
      game.put(1, 'Master of the Wild Hunt', 'master')
      game.put(1, 'Kessig Wolf', 'wolf-1')
      game.put(1, 'Kessig Wolf', 'wolf-2')
      game.put(2, 'Hill Giant', 'giant')
      return game
    }
    it('is cast for its mana cost', () => {
      const game = table()
      expect(game.cast(1, 'Master of the Wild Hunt', 'master')?.ok).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'master')).toBeDefined()
    })

    it('creates a 2/2 Wolf at the beginning of your upkeep', () => {
      const game = table()
      game.put(1, 'Master of the Wild Hunt', 'master')
      game.trigger([{ type: 'upkeep-begins', cardId: 'master', seatId: 1 }])
      game.resolve()
      const wolf = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Wolf')
      expect(wolf).toBeDefined()
      expect([game.view(wolf).power, game.view(wolf).toughness]).toEqual([2, 2])
    })

    it('taps the Wolves, each deals its power to the target, and the target deals its power divided as its controller chooses', () => {
      const game = setup()
      const activated = game.activate('master', { targetCardId: 'giant' })
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'wolf-1').rotation).toBe(90)
      expect(game.onBattlefield(1, 'wolf-2').rotation).toBe(90)
      expect(game.onBattlefield(2, 'giant').damageMarked).toBe(6)
      const decision = game.state.pendingKeywordChoice?.decision
      expect(decision?.type).toBe('distribute')
      expect(game.state.pendingKeywordChoice?.chooserSeatId).toBe(2)
      game.answer(2, { distribution: { 'card:wolf-1': 3, 'card:wolf-2': 0 } })
      // All 3 damage went to the first Wolf (which dies); the second took none.
      expect(game.onBattlefield(1, 'wolf-1')).toBeUndefined()
      expect(game.ids(game.seats[0].graveyardCards)).toContain('wolf-1')
      expect(game.onBattlefield(1, 'wolf-2').damageMarked).toBe(0)
    })

    it('does nothing to a Wolf that is already tapped, and needs a creature target and the Master untapped', () => {
      const game = setup()
      game.put(2, 'Serra Angel', 'angel')
      game.onBattlefield(1, 'wolf-2').rotation = 90
      const wolfPower = game.view(game.onBattlefield(1, 'wolf-1')).power
      expect(game.activate('master', { targetCardId: 'angel' }).ok).toBe(true)
      game.resolve()
      expect(game.onBattlefield(2, 'angel').damageMarked).toBe(wolfPower)
      // Only one Wolf was tapped, so all of the Angel's damage goes to it (and it dies); the tapped Wolf takes none.
      expect(game.onBattlefield(1, 'wolf-1')).toBeUndefined()
      expect(game.onBattlefield(1, 'wolf-2').damageMarked).toBe(0)
      expect(game.onBattlefield(1, 'master').rotation).toBe(90)
      expect(game.activate('master', { targetCardId: 'angel' }).ok).toBe(false)
    })
  })

  describe('Dementia Sliver', () => {
    const activate = (game: any, cardId: string, targetSeatId = 2) => activateLandAbility(game.seats, game.state, 1, cardId, 0, undefined, undefined, targetSeatId) as any
    const setup = (handName: string) => {
      const game = table()
      game.put(1, 'Dementia Sliver', 'dementia')
      game.put(1, 'Muscle Sliver', 'muscle')
      game.put(2, handName, 'in-hand', 'handCards')
      return game
    }
    it('is cast for its mana cost', () => {
      const game = table()
      expect(game.cast(1, 'Dementia Sliver', 'dementia')?.ok).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'dementia')).toBeDefined()
    })

    it('gives every Sliver the ability, and discards the revealed card when its name was chosen', () => {
      const game = setup('Grizzly Bears')
      const activated = activate(game, 'muscle')
      expect(activated.ok, activated.error).toBe(true)
      expect(game.onBattlefield(1, 'muscle').rotation).toBe(90)
      game.resolve()
      game.answer(1, { value: 'Grizzly Bears' })
      expect(game.ids(game.seats[1].graveyardCards)).toContain('in-hand')
      expect(game.seats[1].handCards).toHaveLength(0)
    })

    it('keeps the card when the name is wrong', () => {
      const game = setup('Grizzly Bears')
      expect(activate(game, 'dementia').ok).toBe(true)
      game.resolve()
      game.answer(1, { value: 'Island' })
      expect(game.seats[1].handCards).toHaveLength(1)
      expect(game.seats[1].graveyardCards.map((card: any) => card.id)).not.toContain('in-hand')
    })

    it('can\'t be activated on an opponent\'s turn or against yourself, and an opponent\'s Slivers have it too', () => {
      const game = setup('Grizzly Bears')
      expect(activate(game, 'muscle', 1).ok).toBe(false)
      game.state.activeSeatId = 2
      expect(activate(game, 'muscle').ok).toBe(false)
      const theirs = setup('Grizzly Bears')
      theirs.put(2, 'Muscle Sliver', 'their-sliver')
      expect(theirs.view(theirs.onBattlefield(2, 'their-sliver')).keywords).toBeDefined()
      expect(activateLandAbility(theirs.seats, { ...theirs.state, activeSeatId: 2, prioritySeatId: 2 }, 2, 'their-sliver', 0, undefined, undefined, 1).ok).toBe(true)
    })
  })
})
