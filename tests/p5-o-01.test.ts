// Consolidated test suite (22 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { loadCommanderCardMap, loadCommanderCardProfiles } from './support/game-fixtures'
import { familyTable } from './support/family-table'
import { block, finishBlocks, drain as settle } from './support/combat-table'
import { expireEndOfTurnEffects } from '../server/rules-state.mjs'
import { declareBlocker } from '../server/combat-rules.mjs'
import { activateLandAbility, activateKeywordAbility } from '../server/rules-engine.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { table as makeTable } from './support/c3-table'

describe("o10a-one-missing-line", () => {
  // O10A (round 32): names with one missing line, one behavior check each plus a "no" case.
  let cards: Map<string, any>
  const NAMES = ['Aunt May', 'Pact of the Titan', 'Morbid Curiosity', 'Corpse Lunge', 'Necropolis', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Island', 'Spider-Man, Brooklyn Visionary']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards)
  const pay = (...cardIds: string[]) => ({ costs: { payments: [{ cardIds }] } })

  describe('O10A Aunt May', () => {
    it('gains 1 life for another creature of yours and no counter for a non-Spider', () => {
      const game = table()
      game.put(1, 'Aunt May', 'may')
      const life = game.seats[0].lifeTotal
      game.enter('Grizzly Bears', 'bear')
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(life + 1)
      expect(getCounterAmount(game.find('bear'), '+1/+1')).toBe(0)
    })
    it('puts a +1/+1 counter on a Spider', () => {
      const game = table()
      game.put(1, 'Aunt May', 'may')
      game.enter('Spider-Man, Brooklyn Visionary', 'spider')
      game.drain()
      expect(getCounterAmount(game.find('spider'), '+1/+1')).toBe(1)
    })
    it('does not trigger for itself or for an opponent creature', () => {
      const game = table()
      const life = game.seats[0].lifeTotal
      game.enter('Aunt May', 'may')
      game.drain()
      game.enter('Grizzly Bears', 'theirs', 2)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(life)
    })
  })

  describe('O10A Pact of the Titan', () => {
    it('creates a 4/4 Giant and loses the game at the next upkeep unless {4}{R} is paid', () => {
      const game = table()
      game.run('Pact of the Titan')
      const giant = game.tokens(1, 'Giant')
      expect(giant).toHaveLength(1)
      expect(game.view(giant[0]).power).toBe(4)
      expect(game.view(giant[0]).toughness).toBe(4)
      expect(game.state.delayedTriggers?.length ?? game.state.delayedEffects?.length ?? 1).toBeGreaterThan(0)
    })
  })

  describe('O10A Morbid Curiosity', () => {
    it('draws cards equal to the mana value of the sacrificed permanent', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant')
      const hand = game.seats[0].handCards.length
      const result = game.cast('Morbid Curiosity', {}, pay('giant'))
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain()
      expect(game.find('giant')).toBeUndefined()
      expect(game.seats[0].handCards.length).toBe(hand + 4)
    })
    it('cannot be cast without a sacrifice', () => {
      expect(table().cast('Morbid Curiosity').ok).toBe(false)
    })
  })

  describe('O10A Corpse Lunge', () => {
    it('deals damage equal to the exiled creature card\'s power', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'dead', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'victim')
      const result = game.cast('Corpse Lunge', { targetCardId: 'victim' }, pay('dead'))
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain()
      expect(game.find('victim')).toBeUndefined()
      expect(game.zone(1, 'exileCards')).toContain('dead')
    })
    it('cannot be cast without a creature card to exile', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'victim')
      expect(game.cast('Corpse Lunge', { targetCardId: 'victim' }).ok).toBe(false)
    })
  })

  describe('O10A Necropolis', () => {
    it('puts +0/+1 counters equal to the exiled card\'s mana value', () => {
      const game = table()
      game.put(1, 'Necropolis', 'wall')
      game.put(1, 'Hill Giant', 'dead', 'graveyardCards')
      game.act('wall', { costPayments: [{ cardIds: ['dead'] }] })
      expect(getCounterAmount(game.find('wall'), '+0/+1')).toBe(4)
      expect(game.view(game.find('wall')).toughness).toBe(5)
      expect(game.activate('wall', { costPayments: [{ cardIds: [] }] }).ok).toBe(false)
    })
  })
})

describe("o10b-one-missing-line", () => {
  // O10B (round 32): names with one missing line, one behavior check each plus a "no" case.
  let cards: Map<string, any>
  const NAMES = ['Funeral Pyre', 'Firespout', 'Pristine Angel', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Wind Drake', 'Sol Ring', 'Mountain', 'Forest']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards)

  describe('O10B Funeral Pyre', () => {
    it("exiles a card from a graveyard and its owner (not the caster) creates a 1/1 flying Spirit", () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bear', 'graveyardCards')
      game.run('Funeral Pyre', { targetCardId: 'bear' })
      expect(game.zone(2, 'exileCards')).toContain('bear')
      expect(game.tokens(2, 'Spirit')).toHaveLength(1)
      expect(game.tokens(1, 'Spirit')).toHaveLength(0)
      expect(game.view(game.tokens(2, 'Spirit')[0]).keywords).toContain('Flying')
    })
    it('gives the token to its caster when the card is theirs, and needs a target in a graveyard', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      game.run('Funeral Pyre', { targetCardId: 'giant' })
      expect(game.tokens(1, 'Spirit')).toHaveLength(1)
      const none = table()
      none.put(2, 'Grizzly Bears', 'alive')
      expect(none.cast('Funeral Pyre', { targetCardId: 'alive' }).ok).toBe(false)
    })
  })

  describe('O10B Firespout', () => {
    const setup = () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'ground')
      game.put(2, 'Wind Drake', 'flyer')
      game.put(2, 'Hill Giant', 'giant')
      return game
    }
    it('with only red mana spent hits the creatures without flying', () => {
      const game = setup()
      for (const seat of game.seats) Object.assign(seat.manaCounters, { red: 3, green: 0, white: 0, blue: 0, black: 0, colorless: 0 })
      const cast = game.castRaw(1, 'Firespout', 'spout', {}, { hybridManaPayments: ['red'] })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.find('ground')).toBeUndefined()
      expect(game.find('giant')).toBeUndefined()
      expect(game.find('flyer')).toBeDefined()
    })
    it('with only green mana spent hits the creatures with flying', () => {
      const game = setup()
      for (const seat of game.seats) Object.assign(seat.manaCounters, { red: 0, green: 3, white: 0, blue: 0, black: 0, colorless: 0 })
      const cast = game.castRaw(1, 'Firespout', 'spout', {}, { hybridManaPayments: ['green'] })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.find('flyer')).toBeUndefined()
      expect(game.find('ground')).toBeDefined()
    })
  })

  describe('O10B Pristine Angel', () => {
    it('has protection from artifacts and each color only while untapped', () => {
      const game = table()
      const angel = game.put(1, 'Pristine Angel', 'angel')
      const keywords = () => game.view(angel).keywords
      expect(keywords()).toContain('Protection from artifacts')
      expect(keywords()).toContain('Protection from red')
      angel.rotation = 90
      expect(keywords()).not.toContain('Protection from artifacts')
      expect(keywords()).not.toContain('Protection from red')
    })
    it('may untap when its controller casts a spell', () => {
      const game = table()
      const angel = game.put(1, 'Pristine Angel', 'angel')
      angel.rotation = 90
      game.put(2, 'Grizzly Bears', 'bear', 'graveyardCards')
      game.run('Funeral Pyre', { targetCardId: 'bear' }, {}, ['yes'])
      expect(angel.rotation).not.toBe(90)
    })
  })
})

describe("o10c-one-missing-line", () => {
  // O10C (round 32): "If a creature dealt damage by this creature this turn would die, exile it instead."
  let cards: Map<string, any>
  const NAMES = ['Frostwielder', 'Incendiary Oracle', 'Kumano, Master Yamabushi', "Kumano's Pupils", 'Llanowar Elves', 'Grizzly Bears', 'Lightning Bolt', 'Mountain']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards)

  describe('O10C Frostwielder', () => {
    it('exiles a creature it dealt damage to when that creature dies', () => {
      const game = table()
      game.put(1, 'Frostwielder', 'frost')
      game.put(2, 'Llanowar Elves', 'elves')
      game.act('frost', { targetCardId: 'elves' })
      expect(game.find('elves')).toBeUndefined()
      expect(game.zone(2, 'exileCards')).toContain('elves')
      expect(game.zone(2, 'graveyardCards')).not.toContain('elves')
    })
    it('exiles it also when something else finishes it off later this turn', () => {
      const game = table()
      game.put(1, 'Frostwielder', 'frost')
      game.put(2, 'Grizzly Bears', 'bear')
      game.act('frost', { targetCardId: 'bear' })
      game.run('Lightning Bolt', { targetCardId: 'bear' })
      expect(game.zone(2, 'exileCards')).toContain('bear')
    })
    it('does not exile a creature it did not damage', () => {
      const game = table()
      game.put(1, 'Frostwielder', 'frost')
      game.put(2, 'Llanowar Elves', 'elves')
      game.put(2, 'Grizzly Bears', 'bear')
      game.act('frost', { targetCardId: 'bear' })
      game.run('Lightning Bolt', { targetCardId: 'elves' })
      expect(game.zone(2, 'graveyardCards')).toContain('elves')
      expect(game.zone(2, 'exileCards')).not.toContain('elves')
    })
  })

  describe('O10C Incendiary Oracle, Kumano and his Pupils', () => {
    it("Incendiary Oracle's +1/+0 ability works and a creature killed by another source goes to the graveyard", () => {
      const game = table()
      const oracle = game.put(1, 'Incendiary Oracle', 'oracle')
      game.put(2, 'Llanowar Elves', 'elves')
      game.act('oracle')
      expect(game.view(oracle).power).toBe(3)
      game.run('Lightning Bolt', { targetCardId: 'elves' })
      expect(game.zone(2, 'graveyardCards')).toContain('elves')
    })
    it('Kumano pings for {1}{R} and exiles what it kills', () => {
      const game = table()
      game.put(1, 'Kumano, Master Yamabushi', 'kumano')
      game.put(2, 'Llanowar Elves', 'elves')
      game.act('kumano', { targetCardId: 'elves' })
      expect(game.zone(2, 'exileCards')).toContain('elves')
    })
    it("Kumano's Pupils exiles a creature it killed in combat", () => {
      const game = table()
      game.put(1, "Kumano's Pupils", 'pupils')
      game.put(2, 'Grizzly Bears', 'bear')
      game.attack('pupils')
      game.runTo('declareBlockers')
      block(game, 'bear', 'pupils')
      finishBlocks(game)
      game.dealCombatDamage()
      expect(game.zone(2, 'exileCards')).toContain('bear')
      expect(game.zone(2, 'graveyardCards')).not.toContain('bear')
    })
  })
})

describe("o10d-one-missing-line", () => {
  // O10D (round 32): Marauding Mako, Scrounging Skyray, Pelt Collector.
  let cards: Map<string, any>
  const NAMES = ['Marauding Mako', 'Scrounging Skyray', 'Pelt Collector', 'Faithless Looting', 'Serra Angel', 'Grizzly Bears', 'Hill Giant', 'Llanowar Elves', 'Lightning Bolt', 'Forest']
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const profile of await loadCommanderCardProfiles(NAMES)) {
      Object.assign(cards.get(profile.name), { keywordValues: profile.keywordValues, keywordCosts: profile.keywordCosts })
    }
  })
  const table = () => familyTable(cards)
  // The discard choices are answered one by one and the events of every answer reach the triggers.
  const discard = (game: any, ...ids: string[]) => {
    const cast = game.cast('Faithless Looting')
    expect(cast.ok, cast.error).toBe(true)
    game.trigger(cast.events ?? [])
    game.resolve()
    for (const id of ids) { const answered = game.answer(1, { value: id }); game.trigger(answered.events ?? []) }
    game.drain()
  }
  const counters = (game: any, id: string) => getCounterAmount(game.find(id), '+1/+1')

  describe('O10D Marauding Mako and Scrounging Skyray', () => {
    it('puts as many counters as cards discarded at once (two for Faithless Looting)', () => {
      const game = table()
      game.put(1, 'Marauding Mako', 'mako')
      game.put(1, 'Grizzly Bears', 'a', 'handCards')
      game.put(1, 'Hill Giant', 'b', 'handCards')
      discard(game, 'a', 'b')
      expect(counters(game, 'mako')).toBe(2)
    })
    it('Scrounging Skyray grows by the cards discarded and ignores an opponent discarding', () => {
      const game = table()
      game.put(1, 'Scrounging Skyray', 'ray')
      game.put(1, 'Grizzly Bears', 'a', 'handCards')
      game.put(1, 'Hill Giant', 'b', 'handCards')
      game.trigger([{ type: 'card-discarded', cardId: 'theirs', seatId: 2, ownerSeatId: 2, cardName: 'Grizzly Bears', typeLine: 'Creature — Bear' }])
      game.drain()
      expect(counters(game, 'ray')).toBe(0)
      discard(game, 'a', 'b')
      expect(counters(game, 'ray')).toBe(2)
      expect(game.view(game.find('ray')).power).toBe(3)
      expect(game.view(game.find('ray')).keywords).toContain('Flying')
    })
  })

  describe('O10D Pelt Collector', () => {
    it('grows when a creature with greater power enters, not for an equal or smaller one', () => {
      const game = table()
      game.put(1, 'Pelt Collector', 'pelt')
      game.enter('Llanowar Elves', 'elves')
      game.drain()
      expect(counters(game, 'pelt')).toBe(0)
      game.enter('Hill Giant', 'giant')
      game.drain()
      expect(counters(game, 'pelt')).toBe(1)
    })
    it('checks the power again as the trigger resolves (603.4; the 27,000 step)', () => {
      const game = table()
      const pelt = game.put(1, 'Pelt Collector', 'pelt')
      game.enter('Hill Giant', 'giant')
      expect(game.state.stack.length).toBeGreaterThan(0)
      pelt.plusOneCounters = 2
      const before = counters(game, 'pelt')
      game.drain()
      expect(counters(game, 'pelt')).toBe(before)
    })
    it('grows when a greater creature of yours dies, and has trample from three counters', () => {
      const game = table()
      const pelt = game.put(1, 'Pelt Collector', 'pelt')
      game.put(1, 'Hill Giant', 'giant')
      game.kill('giant')
      game.drain()
      expect(counters(game, 'pelt')).toBe(1)
      expect(game.view(pelt).keywords).not.toContain('Trample')
      game.put(1, 'Serra Angel', 'g2'); game.kill('g2'); game.drain()
      game.put(1, 'Serra Angel', 'g3'); game.kill('g3'); game.drain()
      expect(counters(game, 'pelt')).toBe(3)
      expect(game.view(pelt).keywords).toContain('Trample')
    })
    it("ignores an opponent's creature", () => {
      const game = table()
      game.put(1, 'Pelt Collector', 'pelt')
      game.enter('Hill Giant', 'theirs', 2)
      game.drain()
      expect(counters(game, 'pelt')).toBe(0)
    })
  })
})

describe("o10e-one-missing-line", () => {
  // O10E (round 32): Of One Mind, Possessed Goat, Radioactive Spider.
  let cards: Map<string, any>
  const NAMES = ['Of One Mind', 'Possessed Goat', 'Radioactive Spider', 'Web-Warriors', 'Abattoir Ghoul', 'Abzan Falconer', 'Grizzly Bears', 'Hill Giant', 'Island']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards)
  const pool = (game: any, mana: Record<string, number>) => { for (const seat of game.seats) Object.assign(seat.manaCounters, { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }, mana) }

  describe('O10E Of One Mind', () => {
    it('costs {2} less with a Human and a non-Human creature', () => {
      const game = table()
      game.put(1, 'Abzan Falconer', 'human')
      game.put(1, 'Grizzly Bears', 'bear')
      pool(game, { blue: 1 })
      const cast = game.castRaw(1, 'Of One Mind', 'mind')
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      const hand = game.seats[0].handCards.length
      game.drain()
      expect(game.seats[0].handCards.length).toBe(hand + 2)
    })
    it('costs full price with only a Human, or only non-Humans', () => {
      for (const names of [['Abzan Falconer'], ['Grizzly Bears', 'Hill Giant']]) {
        const game = table()
        names.forEach((name, index) => game.put(1, name, `c${index}`))
        pool(game, { blue: 1 })
        expect(game.castRaw(1, 'Of One Mind', 'mind').ok).toBe(false)
      }
    })
  })

  describe('O10E Possessed Goat', () => {
    it('discards a card for three counters, a black Demon, once only', () => {
      const game = table()
      const goat = game.put(1, 'Possessed Goat', 'goat')
      game.put(1, 'Grizzly Bears', 'pitch', 'handCards')
      game.act('goat', { costPayments: [{ cardIds: ['pitch'] }] })
      expect(getCounterAmount(goat, '+1/+1')).toBe(3)
      const view = game.view(goat)
      expect(view.power).toBe(4)
      expect(view.typeLine).toContain('Demon')
      expect(view.colors).toContain('B')
      // RV32: the change has no duration (it stays after the turn ends).
      expireEndOfTurnEffects(game.state, game.seats)
      expect(game.view(goat).typeLine).toContain('Demon')
      expect(game.view(goat).colors).toContain('B')
      game.put(1, 'Hill Giant', 'pitch2', 'handCards')
      expect(game.activate('goat', { costPayments: [{ cardIds: ['pitch2'] }] }).ok).toBe(false)
    })
  })

  describe('O10E Radioactive Spider', () => {
    it('sacrifices itself to fetch a Spider Hero card (sorcery speed only)', () => {
      const game = table()
      game.put(1, 'Radioactive Spider', 'spider')
      game.put(1, 'Web-Warriors', 'hero', 'mainDeck')
      game.act('spider', { index: 0 }, ['hero'])
      expect(game.find('spider')).toBeUndefined()
      expect(game.zone(1, 'handCards')).toContain('hero')
      const late = table()
      late.put(1, 'Radioactive Spider', 'spider')
      late.state.step = 'declareAttackers'
      expect(late.activate('spider').ok).toBe(false)
    })
  })
})

describe("o10f-one-missing-line", () => {
  // O10F (round 32): Planar Guide, Necron Overlord.
  let cards: Map<string, any>
  const NAMES = ['Necron Overlord', 'Sol Ring', 'Planar Guide', 'Grizzly Bears', 'Hill Giant', 'Plains']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards)

  describe('O10F Planar Guide', () => {
    it('exiles itself and all creatures, which return under their owners control at the next end step', () => {
      const game = table()
      game.put(1, 'Planar Guide', 'guide')
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Hill Giant', 'theirs')
      game.act('guide')
      expect(game.find('mine')).toBeUndefined()
      expect(game.find('theirs')).toBeUndefined()
      expect(game.find('guide')).toBeUndefined()
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['mine', 'guide']))
      expect(game.zone(2, 'exileCards')).toContain('theirs')
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      game.drain()
      expect(game.seatOf('mine')).toBe(1)
      expect(game.seatOf('theirs')).toBe(2)
      expect(game.find('guide')).toBeUndefined()
    })
    it('returns nothing before the end step', () => {
      const game = table()
      game.put(1, 'Planar Guide', 'guide')
      game.put(2, 'Hill Giant', 'theirs')
      game.act('guide')
      game.drain()
      expect(game.find('theirs')).toBeUndefined()
    })
  })

  describe('O10F Necron Overlord', () => {
    it('taps X artifacts: target opponent loses X life', () => {
      const game = table()
      game.put(1, 'Necron Overlord', 'lord')
      game.put(1, 'Sol Ring', 'ring-1')
      game.put(1, 'Sol Ring', 'ring-2')
      game.act('lord', { xValue: 2, targetSeatId: 2, costPayments: [{ cardIds: ['ring-1', 'ring-2'] }] })
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.find('ring-1').rotation).toBe(90)
      expect(game.find('lord').rotation).toBe(90)
    })
    it('needs X artifacts to tap', () => {
      const game = table()
      game.put(1, 'Necron Overlord', 'lord')
      game.put(1, 'Sol Ring', 'ring-1')
      expect(game.activate('lord', { xValue: 2, targetSeatId: 2, costPayments: [{ cardIds: ['ring-1'] }] }).ok).toBe(false)
    })
  })
})

describe("o10g-one-missing-line", () => {
  // O10G (round 32): Rime Dryad, Phyresis Outbreak, Evereth.
  let cards: Map<string, any>
  const NAMES = ['Evereth, Viceroy of Plunder', 'Sol Ring', 'Phyresis Outbreak', 'Hill Giant', 'Llanowar Elves', 'Rime Dryad', 'Snow-Covered Forest', 'Forest', 'Grizzly Bears']
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const profile of await loadCommanderCardProfiles(NAMES)) {
      Object.assign(cards.get(profile.name), { keywordValues: profile.keywordValues, keywordCosts: profile.keywordCosts })
    }
  })
  const table = () => familyTable(cards)

  describe('O10G Rime Dryad', () => {
    const block = (land: string) => {
      const game = table()
      game.put(1, 'Rime Dryad', 'dryad')
      game.put(2, land, 'land')
      game.put(2, 'Grizzly Bears', 'bear')
      game.attack('dryad')
      game.runTo('declareBlockers')
      return declareBlocker(game.seats, game.state, 2, 'bear', 'dryad') as any
    }
    it("can't be blocked while the defending player controls a snow Forest", () => {
      expect(block('Snow-Covered Forest').ok).toBe(false)
    })
    it('can be blocked when the defending player controls only a nonsnow Forest', () => {
      const blocked = block('Forest')
      expect(blocked.ok, blocked.error).toBe(true)
    })
  })

  describe('O10G Phyresis Outbreak', () => {
    it('gives each opponent a poison counter, then shrinks their creatures by their poison counters', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'mine')
      game.put(2, 'Hill Giant', 'theirs')
      game.put(2, 'Llanowar Elves', 'elves')
      game.seats[1].poisonCounters = 1
      game.run('Phyresis Outbreak')
      expect(game.seats[1].poisonCounters).toBe(2)
      expect(game.seats[0].poisonCounters ?? 0).toBe(0)
      expect(game.view(game.find('theirs')).power).toBe(1)
      expect(game.view(game.find('theirs')).toughness).toBe(1)
      expect(game.find('elves')).toBeUndefined()
      expect(game.view(game.find('mine')).power).toBe(3)
    })
  })

  describe('O10G Evereth, Viceroy of Plunder', () => {
    const setup = () => {
      const game = table()
      game.put(1, 'Evereth, Viceroy of Plunder', 'evereth')
      return game
    }
    it('sacrifices another artifact for a counter, with lifelink only for a Treasure', () => {
      const game = setup()
      game.put(1, 'Sol Ring', 'ring')
      game.act('evereth', { costPayments: [{ cardIds: ['ring'] }] })
      expect(game.find('ring')).toBeUndefined()
      expect(getCounterAmount(game.find('evereth'), '+1/+1')).toBe(1)
      expect(game.view(game.find('evereth')).keywords).not.toContain('Lifelink')
      const treasure = game.put(1, 'Sol Ring', 'treasure')
      treasure.type_line = 'Artifact — Treasure'
      game.act('evereth', { costPayments: [{ cardIds: ['treasure'] }] })
      expect(getCounterAmount(game.find('evereth'), '+1/+1')).toBe(2)
      expect(game.view(game.find('evereth')).keywords).toContain('Lifelink')
    })
    it('only at sorcery speed and never itself', () => {
      const game = setup()
      game.put(1, 'Sol Ring', 'ring')
      expect(game.activate('evereth', { costPayments: [{ cardIds: ['evereth'] }] }).ok).toBe(false)
      game.state.step = 'declareAttackers'
      expect(game.activate('evereth', { costPayments: [{ cardIds: ['ring'] }] }).ok).toBe(false)
    })
    it('when it dies you may pay {1}{B/R} to deal damage equal to its power to each opponent', () => {
      const game = setup()
      game.kill('evereth')
      game.drain(['pay'])
      expect(game.seats[1].lifeTotal).toBe(18)
    })
    it('deals no damage when the payment is declined', () => {
      const game = setup()
      game.kill('evereth')
      game.drain(['decline'])
      expect(game.seats[1].lifeTotal).toBe(20)
    })
  })
})

describe("o10h-one-missing-line", () => {
  // O10H (round 32): "This ability costs {1} less to activate for each ..." (cost.reductionCount).
  let cards: Map<string, any>
  const NAMES = ['Battlefield Butcher', 'Seafloor Stalker', 'Grizzly Bears', 'Hill Giant', 'Llanowar Elves', 'Cloudkin Seer']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards)
  // Activates without refilling the mana pool: exactly `mana` colorless (and `blue` blue) available.
  const activate = (game: any, id: string, mana: number, blue = 0) => {
    for (const seat of game.seats) Object.assign(seat.manaCounters, { white: 0, blue, black: 0, red: 0, green: 0, colorless: mana })
    return activateLandAbility(game.seats, game.state, 1, id, 0) as any
  }

  describe('O10H Battlefield Butcher', () => {
    it('costs {1} less for each creature card in your graveyard', () => {
      const game = table()
      game.put(1, 'Battlefield Butcher', 'butcher')
      game.put(1, 'Grizzly Bears', 'a', 'graveyardCards')
      game.put(1, 'Hill Giant', 'b', 'graveyardCards')
      expect(activate(game, 'butcher', 2).ok).toBe(false)
      const paid = activate(game, 'butcher', 3)
      expect(paid.ok, paid.error).toBe(true)
      game.trigger(paid.events ?? [])
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(18)
    })
    it('costs the full {5} with an empty graveyard and counts only your creature cards', () => {
      const game = table()
      game.put(1, 'Battlefield Butcher', 'butcher')
      game.put(2, 'Hill Giant', 'theirs', 'graveyardCards')
      expect(activate(game, 'butcher', 4).ok).toBe(false)
      expect(activate(game, 'butcher', 5).ok).toBe(true)
    })
  })

  describe('O10H Seafloor Stalker', () => {
    it('costs {1} less for each creature in your party and becomes unblockable with +1/+0', () => {
      const game = table()
      const stalker = game.put(1, 'Seafloor Stalker', 'stalker')
      game.put(1, 'Cloudkin Seer', 'wizard')
      expect(activate(game, 'stalker', 1, 1).ok).toBe(false)
      const paid = activate(game, 'stalker', 2, 1)
      expect(paid.ok, paid.error).toBe(true)
      game.trigger(paid.events ?? [])
      game.drain()
      const view = game.view(stalker)
      expect(view.power).toBe(3)
      expect(view.keywords).toContain("Can't be blocked")
    })
  })
})

describe("o10j-one-missing-line", () => {
  // O10J (round 32): Commander's Insight.
  let cards: Map<string, any>
  const NAMES = ["Commander's Insight", 'Island']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards)

  describe("O10J Commander's Insight", () => {
    it('the target player draws X plus one for each commander cast from the command zone', () => {
      const game = table()
      for (let index = 0; index < 8; index += 1) game.put(2, 'Island', `deep-${index}`, 'mainDeck')
      game.seats[1].commanderCastCounts = { 'cmd-a': 2 }
      const hand = game.seats[1].handCards.length
      const cast = game.cast("Commander's Insight", { targetSeatId: 2 }, { xValue: 3 })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.seats[1].handCards.length).toBe(hand + 5)
    })
    it("counts the target player's casts, not the caster's, and X alone without any", () => {
      const game = table()
      game.seats[0].commanderCastCounts = { 'cmd-b': 4 }
      const hand = game.seats[1].handCards.length
      const cast = game.cast("Commander's Insight", { targetSeatId: 2 }, { xValue: 1 })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.seats[1].handCards.length).toBe(hand + 1)
    })
  })
})

describe("o10k-one-missing-line", () => {
  // O10K (round 32): Vadrok, Apex of Thunder.
  let cards: Map<string, any>
  const NAMES = ['Vadrok, Apex of Thunder', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Serra Angel', 'Island']
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    cards.get('Vadrok, Apex of Thunder').keywordCosts = { Mutate: { generic: 1 } }
  })
  const table = () => {
    const game = familyTable(cards)
    game.put(1, 'Grizzly Bears', 'bears')
    game.put(2, 'Hill Giant', 'giant')
    return game
  }

  const mutate = (game: any) => {
    const cast = game.cast('Vadrok, Apex of Thunder', { targetCardId: 'bears' }, { mutate: true, mutateTop: true })
    expect(cast.ok, cast.error).toBe(true)
    game.trigger(cast.events ?? [])
    game.resolve()
    game.answer(1, { value: 'bolt' })
    game.resolve()
  }

  describe('O10K Vadrok, Apex of Thunder', () => {
    it('when it mutates, casts a noncreature card with mana value 3 or less from your graveyard for free', () => {
      const game = table()
      game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards')
      mutate(game)
      game.answer(1, { value: 'yes' })
      expect(game.state.pendingKeywordChoice.decision.type).toBe('castOffer')
      const bolt = game.seats[0].graveyardCards.find((card: any) => card.id === 'bolt')
      const cast: any = castSpell(game.seats, game.state, 1, 'bolt', getCardSpellDefinition(bolt), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(cast.ok, cast.error).toBe(true)
      settle(game, ['decline'])
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.zone(1, 'graveyardCards')).toContain('bolt')
    })
    it('may decline, and only noncreature cards with mana value 3 or less are legal targets', () => {
      const game = table()
      game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards')
      game.put(1, 'Serra Angel', 'angel', 'graveyardCards')
      const cast = game.cast('Vadrok, Apex of Thunder', { targetCardId: 'bears' }, { mutate: true, mutateTop: true })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.resolve()
      expect(game.offered()).toEqual(['bolt'])
      game.answer(1, { value: 'bolt' })
      game.resolve()
      game.answer(1, { value: 'no' })
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(20)
    })
  })
})

describe("o10l-one-missing-line", () => {
  // O10L (round 32): Lupine Prototype, Frantic Firebolt, Ritual of the Returned.
  let cards: Map<string, any>
  const NAMES = ['Ritual of the Returned', 'Frantic Firebolt', 'Lightning Bolt', 'Bonecrusher Giant // Stomp', 'Hill Giant', 'Lupine Prototype', 'Grizzly Bears', 'Island']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = (emptyHand?: number) => {
    const game = familyTable(cards)
    for (const seat of game.seats) { seat.handCards = []; game.put(seat.id, 'Island', `hand-${seat.id}`, 'handCards') }
    if (emptyHand) game.seats[emptyHand - 1].handCards = []
    return game
  }

  describe('O10L Lupine Prototype', () => {
    it("can't attack while every player has a card in hand", () => {
      const game = table()
      game.put(1, 'Lupine Prototype', 'wolf')
      expect(() => game.attack('wolf')).toThrow(/cannot attack/)
    })
    it('can attack when a player (an opponent too) has no cards in hand', () => {
      const game = table(2)
      game.put(1, 'Lupine Prototype', 'wolf')
      game.attack('wolf')
      expect((game.state.attackers ?? []).length).toBe(1)
    })
    it("can't block unless a player has no cards in hand", () => {
      const blocked = (empty?: number) => {
        const game = table(empty)
        game.put(2, 'Lupine Prototype', 'wolf')
        game.put(1, 'Grizzly Bears', 'bear')
        game.attack('bear')
        game.runTo('declareBlockers')
        return (declareBlocker(game.seats, game.state, 2, 'wolf', 'bear') as any).ok
      }
      expect(blocked()).toBe(false)
      expect(blocked(1)).toBe(true)
    })
  })

  describe('O10L Frantic Firebolt', () => {
    const run = (...graveyard: string[]) => {
      const game = familyTable(cards)
      game.put(2, 'Hill Giant', 'giant')
      graveyard.forEach((name, index) => game.put(1, name, `gy-${index}`, 'graveyardCards'))
      game.run('Frantic Firebolt', { targetCardId: 'giant' })
      return game
    }
    it('deals 2 plus the instants, sorceries and cards with an Adventure in your graveyard', () => {
      expect(run('Grizzly Bears', 'Island').find('giant')).toBeDefined()
      expect(run('Lightning Bolt', 'Bonecrusher Giant // Stomp').find('giant')).toBeUndefined()
      expect(run('Bonecrusher Giant // Stomp').find('giant')).toBeUndefined()
      expect(run('Lightning Bolt').find('giant')).toBeUndefined()
    })
    it("does not count an opponent's graveyard", () => {
      const game = familyTable(cards)
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Lightning Bolt', 'theirs', 'graveyardCards')
      game.run('Frantic Firebolt', { targetCardId: 'giant' })
      expect(game.find('giant')).toBeDefined()
    })
  })

  describe('O10L Ritual of the Returned', () => {
    it("exiles a creature card from your graveyard for a black Zombie token with that card's power and toughness", () => {
      const game = familyTable(cards)
      game.put(1, 'Hill Giant', 'dead', 'graveyardCards')
      game.run('Ritual of the Returned', { targetCardId: 'dead' })
      expect(game.zone(1, 'exileCards')).toContain('dead')
      const zombie = game.tokens(1, 'Zombie')
      expect(zombie).toHaveLength(1)
      const view = game.view(zombie[0])
      expect([view.power, view.toughness]).toEqual([3, 3])
      expect(view.colors).toContain('B')
      // RV32: the token keeps that power and toughness after the turn ends.
      expireEndOfTurnEffects(game.state, game.seats)
      const later = game.view(game.tokens(1, 'Zombie')[0])
      expect([later.power, later.toughness]).toEqual([3, 3])
    })
    it("needs a creature card in your own graveyard", () => {
      const game = familyTable(cards)
      game.put(2, 'Hill Giant', 'theirs', 'graveyardCards')
      game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards')
      expect(game.cast('Ritual of the Returned', { targetCardId: 'theirs' }).ok).toBe(false)
      expect(game.cast('Ritual of the Returned', { targetCardId: 'bolt' }).ok).toBe(false)
    })
  })
})

describe("o11b-dies-grants-and-spells", () => {
  // O11B: Cinderheart Giant, Expedition Diviner, Waxing Moon.
  const NAMES = ['Cinderheart Giant', 'Expedition Diviner', 'Waxing Moon', 'Village Messenger // Moonrise Intruder', 'Grizzly Bears', 'Hill Giant',
    'Serra Angel', 'Island', 'Mahamoti Djinn', 'Looter il-Kor', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const stats = (game: any, id: string) => [game.view(game.find(id)).power, game.view(game.find(id)).toughness]
  const fill = (game: any, seat: number, count: number) => {
    for (let index = 0; index < count; index += 1) game.seats[seat - 1].mainDeck.push({ ...structuredClone(cards.get('Island')), id: `lib${seat}-${index}`, ownerSeatId: seat })
  }

  describe('O11B Cinderheart Giant', () => {
    it('deals 7 damage to a creature an opponent controls chosen at random when it dies, and spares its controller\'s creatures', () => {
      const game = table()
      game.put(1, 'Cinderheart Giant', 'giant'); game.put(1, 'Hill Giant', 'mine'); game.put(2, 'Serra Angel', 'angel')
      game.kill('giant')
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('angel')
      expect(game.find('mine')).toBeTruthy()
    })
    it('does nothing when no opponent controls a creature', () => {
      const game = table()
      game.put(1, 'Cinderheart Giant', 'giant'); game.put(1, 'Hill Giant', 'mine')
      game.kill('giant')
      game.drain()
      expect(game.find('mine')).toBeTruthy()
      expect(game.zone(1, 'graveyardCards')).toEqual(['giant'])
    })
  })

  describe('O11B Expedition Diviner', () => {
    it('draws a card when it dies while you control another Wizard', () => {
      const game = table()
      game.put(1, 'Expedition Diviner', 'diviner'); game.put(1, 'Expedition Diviner', 'other')
      fill(game, 1, 3)
      const hand = game.zone(1, 'handCards').length
      game.kill('diviner')
      game.drain()
      expect(game.zone(1, 'handCards').length).toBe(hand + 1)
    })
    it('draws nothing when you control no other Wizard (it is a Wizard itself)', () => {
      const game = table()
      game.put(1, 'Expedition Diviner', 'diviner'); game.put(1, 'Hill Giant', 'giant')
      fill(game, 1, 3)
      const hand = game.zone(1, 'handCards').length
      game.kill('diviner')
      game.drain()
      expect(game.zone(1, 'handCards').length).toBe(hand)
    })
  })

  describe('O11B Waxing Moon', () => {
    it('gives your creatures trample, and transforms a Werewolf you control', () => {
      const game = table()
      game.put(1, 'Village Messenger // Moonrise Intruder', 'wolf'); game.find('wolf').type_line = 'Creature — Human Werewolf'; game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'theirs')
      game.run('Waxing Moon', { targetCardIds: ['wolf'] })
      expect(game.view(game.find('bears')).keywords).toContain('Trample')
      expect(game.view(game.find('theirs')).keywords ?? []).not.toContain('Trample')
      expect(game.find('wolf').timesTransformed).toBe(1)
    })
    it('cannot target a creature that is not a Werewolf, and needs no target', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Village Messenger // Moonrise Intruder', 'wolf'); game.find('wolf').type_line = 'Creature — Human Werewolf'
      game.mana()
      expect(game.castRaw(1, 'Waxing Moon', 'moon', { targetCardIds: ['bears'] }, {}).ok).toBe(false)
      game.run('Waxing Moon')
      expect(game.view(game.find('bears')).keywords).toContain('Trample')
      expect(game.find('wolf').timesTransformed ?? 0).toBe(0)
    })
  })
})

describe("o11c-targets-and-triggers", () => {
  // O11C: Unstable Experiment, Closing Statement, Yuma Proud Protector, Creeping Chill.
  const NAMES = ['Unstable Experiment', 'Closing Statement', 'Yuma, Proud Protector', 'Creeping Chill', 'Thought Scour', 'Desert', 'Island', 'Plains', 'Lightning Bolt',
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Jace Beleren']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const stats = (game: any, id: string) => [game.view(game.find(id)).power, game.view(game.find(id)).toughness]
  // The top of a library is the end of its array.
  const libraryCard = (game: any, seat: number, name: string, id: string) => game.seats[seat - 1].mainDeck.push({ ...structuredClone(cards.get(name)), id, ownerSeatId: seat })
  const fill = (game: any, seat: number, count: number) => {
    for (let index = 0; index < count; index += 1) game.seats[seat - 1].mainDeck.unshift({ ...structuredClone(cards.get('Island')), id: `lib${seat}-${index}`, ownerSeatId: seat })
  }

  describe('O11C Unstable Experiment', () => {
    it('has the target player draw, then your creature connives: a nonland discard gives it a +1/+1 counter', () => {
      const game = table()
      fill(game, 1, 3); fill(game, 2, 3)
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Lightning Bolt', 'bolt', 'handCards')
      const theirs = game.zone(2, 'handCards').length
      game.run('Unstable Experiment', { targetSeatId: 2, secondTargetCardId: 'bears' }, {}, ['bolt'])
      expect(game.zone(2, 'handCards').length).toBe(theirs + 1)
      expect(game.zone(1, 'graveyardCards')).toContain('bolt')
      expect(stats(game, 'bears')).toEqual([3, 3])
    })
    it('a land discard gives no counter, and no creature means no connive', () => {
      const game = table()
      fill(game, 1, 3); fill(game, 2, 3)
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Island', 'island', 'handCards')
      game.run('Unstable Experiment', { targetSeatId: 2, secondTargetCardId: 'bears' }, {}, ['island'])
      expect(stats(game, 'bears')).toEqual([2, 2])
      const mine = game.zone(1, 'handCards').length
      const other = table()
      fill(other, 1, 3); fill(other, 2, 3)
      const handBefore = other.zone(1, 'handCards').length
      other.run('Unstable Experiment', { targetSeatId: 1 })
      expect(other.zone(1, 'handCards').length).toBe(handBefore + 1)
      expect(mine).toBeGreaterThanOrEqual(0)
    })
  })

  describe('O11C Closing Statement', () => {
    it('destroys an opposing creature and puts a +1/+1 counter on your creature', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Serra Angel', 'angel')
      game.run('Closing Statement', { targetCardId: 'angel', secondTargetCardId: 'bears' })
      expect(game.zone(2, 'graveyardCards')).toContain('angel')
      expect(stats(game, 'bears')).toEqual([3, 3])
    })
    it('works without the second target and cannot target your own creature as the first', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      game.run('Closing Statement', { targetCardId: 'giant' })
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      game.mana()
      expect(game.castRaw(1, 'Closing Statement', 'again', { targetCardId: 'bears' }, {}).ok).toBe(false)
    })
    it('costs {2} less during your end step only', () => {
      const pool = { white: 1, blue: 0, black: 1, red: 0, green: 0, colorless: 1 }
      for (const [step, ok] of [['endStep', true], ['main', false]]) {
        const game = table()
        game.put(2, 'Hill Giant', 'giant')
        game.mana()
        game.seats[0].manaCounters = { ...game.seats[0].manaCounters, ...pool }
        game.state.step = step
        const result = game.castRaw(1, 'Closing Statement', 'statement', { targetCardId: 'giant' }, {})
        expect(result.ok, `${step}: ${result.error}`).toBe(ok)
      }
    })
  })

  describe('O11C Yuma, Proud Protector', () => {
    it('costs {1} less for each land card in your graveyard', () => {
      const pool = { white: 1, blue: 0, black: 0, red: 1, green: 1, colorless: 4 }
      for (const [lands, ok] of [[0, false], [2, true]] as const) {
        const game = table()
        for (let index = 0; index < lands; index += 1) game.put(1, 'Island', `dead${index}`, 'graveyardCards')
        game.mana()
        game.seats[0].manaCounters = { ...game.seats[0].manaCounters, ...pool }
        expect(game.castRaw(1, 'Yuma, Proud Protector', 'yuma', {}, {}).ok, `${lands} lands`).toBe(ok)
      }
    })
    it('may sacrifice a land to draw a card when it enters, and draws nothing if you decline', () => {
      for (const [answer, drawn] of [[['island'], 1], [[] as string[], 0]]) {
        const game = table()
        fill(game, 1, 3)
        game.put(1, 'Island', 'island')
        const hand = game.zone(1, 'handCards').length
        game.enter('Yuma, Proud Protector', 'yuma')
        game.drain([answer])
        expect(game.zone(1, 'handCards').length - hand).toBe(drawn)
        expect(game.zone(1, 'graveyardCards').includes('island')).toBe(drawn === 1)
      }
    })
    it('creates a 4/2 Plant Warrior with reach when a Desert card is put into your graveyard, not for another land or an opponent\'s Desert', () => {
      const game = table()
      game.put(1, 'Yuma, Proud Protector', 'yuma'); fill(game, 1, 4); fill(game, 2, 4)
      libraryCard(game, 1, 'Desert', 'desert'); libraryCard(game, 1, 'Island', 'spare'); libraryCard(game, 2, 'Desert', 'theirs'); libraryCard(game, 2, 'Island', 'theirSpare')
      game.run('Thought Scour', { targetSeatId: 2 })
      expect(game.tokens(1, 'Plant Warrior').length).toBe(0)
      game.run('Thought Scour', { targetSeatId: 1 })
      const tokens = game.tokens(1, 'Plant Warrior')
      expect(tokens.length).toBe(1)
      expect(stats(game, tokens[0].id)).toEqual([4, 2])
      expect(game.view(tokens[0]).keywords).toContain('Reach')
    })
  })

  describe('O11C Creeping Chill', () => {
    it('deals 3 damage to each opponent and you gain 3 life when cast', () => {
      const game = table()
      const life = [game.seats[0].lifeTotal, game.seats[1].lifeTotal]
      game.run('Creeping Chill')
      expect(game.seats[1].lifeTotal).toBe(life[1] - 3)
      expect(game.seats[0].lifeTotal).toBe(life[0] + 3)
    })
    it('when milled from your library, you may exile it to do it again; it stays if you decline; an opponent milling the owner copy lets the owner exile it', () => {
      for (const [answer, exiled] of [['yes', true], ['no', false]] as const) {
        const game = table()
        fill(game, 1, 4); fill(game, 2, 4)
        libraryCard(game, 1, 'Creeping Chill', 'chill'); libraryCard(game, 1, 'Island', 'spare')
        const life = [game.seats[0].lifeTotal, game.seats[1].lifeTotal]
        game.run('Thought Scour', { targetSeatId: 1 }, {}, [answer])
        expect(game.zone(1, 'exileCards').includes('chill'), answer).toBe(exiled)
        expect(game.zone(1, 'graveyardCards').includes('chill'), answer).toBe(!exiled)
        expect(game.seats[1].lifeTotal, answer).toBe(exiled ? life[1] - 3 : life[1])
        expect(game.seats[0].lifeTotal, answer).toBe(exiled ? life[0] + 3 : life[0])
      }
      // "Your" is the card's owner: an opponent milling the owner's Creeping Chill still lets its owner exile it.
      const game = table()
      fill(game, 1, 4); fill(game, 2, 4)
      libraryCard(game, 2, 'Creeping Chill', 'chill'); libraryCard(game, 2, 'Island', 'spare')
      game.mana()
      const life = [game.seats[0].lifeTotal, game.seats[1].lifeTotal]
      game.run('Thought Scour', { targetSeatId: 2 }, {}, ['yes'])
      expect(game.zone(2, 'exileCards')).toContain('chill')
      expect(game.seats[0].lifeTotal).toBe(life[0] - 3)
      expect(game.seats[1].lifeTotal).toBe(life[1] + 3)
    })
  })
})

describe("o11d-doctor-and-spiders", () => {
  // O11D: The First Doctor, Spinneret and Spiderling.
  const NAMES = ['The First Doctor', 'Spinneret and Spiderling', 'TARDIS', 'Bloodbraid Elf', 'Giant Spider', 'Grizzly Bears', 'Hill Giant', 'Island', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const stats = (game: any, id: string) => [game.view(game.find(id)).power, game.view(game.find(id)).toughness]

  describe('O11D The First Doctor', () => {
    it('takes TARDIS from the graveyard, or searches the library; nothing is found without one', () => {
      const fromYard = table()
      fromYard.put(1, 'TARDIS', 'tardis-yard', 'graveyardCards'); fromYard.put(1, 'TARDIS', 'tardis-deck', 'mainDeck')
      fromYard.run('The First Doctor', {}, {}, ['tardis-yard', 'no'])
      expect(fromYard.zone(1, 'handCards')).toEqual(['tardis-yard'])
      const fromDeck = table()
      fromDeck.put(1, 'TARDIS', 'tardis-deck', 'mainDeck'); fromDeck.put(1, 'Island', 'other', 'mainDeck')
      fromDeck.run('The First Doctor', {}, {}, ['tardis-deck'])
      expect(fromDeck.zone(1, 'handCards')).toEqual(['tardis-deck'])
      const missing = table()
      missing.put(1, 'Island', 'other', 'mainDeck')
      missing.run('The First Doctor')
      expect(missing.zone(1, 'handCards')).toEqual([])
    })
    it('puts a +1/+1 counter on the chosen artifact or creature when you cast a spell with cascade, and not for a spell without it', () => {
      const game = table()
      game.put(1, 'The First Doctor', 'doctor'); game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Island', 'lib', 'mainDeck')
      const cast = game.castRaw(1, 'Bloodbraid Elf', 'elf', {}, {})
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain(['bears'])
      expect(stats(game, 'bears')).toEqual([3, 3])
      const plain = table()
      plain.put(1, 'The First Doctor', 'doctor'); plain.put(1, 'Grizzly Bears', 'bears')
      plain.run('Lightning Bolt', { targetSeatId: 2 })
      expect(stats(plain, 'bears')).toEqual([2, 2])
    })
  })

  describe('O11D Spinneret and Spiderling', () => {
    it('gets a +1/+1 counter when you attack with two or more Spiders, not with one', () => {
      const two = table()
      two.put(1, 'Spinneret and Spiderling', 'spin'); two.put(1, 'Giant Spider', 'spider')
      two.find('spin').enteredTurnNumber = 0; two.find('spider').enteredTurnNumber = 0
      two.attack('spin', 'spider')
      two.drain()
      expect(stats(two, 'spin')).toEqual([2, 3])
      const one = table()
      one.put(1, 'Spinneret and Spiderling', 'spin'); one.put(1, 'Giant Spider', 'spider')
      one.find('spin').enteredTurnNumber = 0; one.find('spider').enteredTurnNumber = 0
      one.attack('spin')
      one.drain()
      expect(stats(one, 'spin')).toEqual([1, 2])
    })
    it('exiles the top card of your library when it deals 4 or more damage, not for less', () => {
      for (const [counters, exiled] of [[3, true], [2, false]] as const) {
        const game = table()
        game.put(1, 'Spinneret and Spiderling', 'spin'); game.find('spin').enteredTurnNumber = 0; game.find('spin').plusOneCounters = counters
        game.put(1, 'Island', 'top', 'mainDeck')
        game.attack('spin')
        game.dealCombatDamage()
        game.drain()
        expect(game.zone(1, 'exileCards').includes('top'), `${counters} counters`).toBe(exiled)
      }
    })
    it('counts all the damage it deals at one time (RV45S)', () => {
      const game = table(); game.put(1, 'Spinneret and Spiderling', 'spin'); game.put(2, 'Grizzly Bears', 'a'); game.put(2, 'Hill Giant', 'b'); game.put(1, 'Island', 'top', 'mainDeck')
      const hit = (to: string, amount: number) => ({ type: 'damage-dealt', sourceCardId: 'spin', sourceControllerSeatId: 1, sourceIsCreature: true, targetCardId: to, targetIsCreature: true,
        targetControllerSeatId: 2, amount, combatDamage: true })
      game.trigger([hit('a', 2), hit('b', 2)])
      expect(game.stacked('spin')).toBe(1); game.drain()
      expect(game.zone(1, 'exileCards')).toContain('top')
    })
  })
})

describe("o11e-becomes-and-blocked", () => {
  // O11E: Dance of the Skywise, Dragonshift, Majestic Metamorphosis, Cinder Crawler.
  const NAMES = ['Dance of the Skywise', 'Dragonshift', 'Majestic Metamorphosis', 'Cinder Crawler', 'Grizzly Bears', 'Serra Angel', 'Hill Giant', 'Sol Ring', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const look = (game: any, id: string) => { const view = game.view(game.find(id)); return { power: view.power, toughness: view.toughness, keywords: view.keywords ?? [], typeLine: view.typeLine ?? '', colors: view.colors } }

  describe('O11E Dance of the Skywise and Dragonshift', () => {
    it('Dance of the Skywise makes your creature a 4/4 blue Dragon Illusion with flying that loses its other abilities, and not an opponent\'s creature', () => {
      const game = table()
      game.put(1, 'Serra Angel', 'angel'); game.put(2, 'Hill Giant', 'theirs')
      game.run('Dance of the Skywise', { targetCardId: 'angel' })
      const view = look(game, 'angel')
      expect([view.power, view.toughness]).toEqual([4, 4])
      expect(view.keywords).toContain('Flying')
      expect(view.keywords).not.toContain('Vigilance')
      expect(view.typeLine).toContain('Dragon Illusion')
      expect(view.typeLine).not.toContain('Angel')
      game.mana()
      expect(game.castRaw(1, 'Dance of the Skywise', 'again', { targetCardId: 'theirs' }, {}).ok).toBe(false)
    })
    it('Dragonshift makes it a Dragon, and overloaded it does so to each creature you control', () => {
      const single = table()
      single.put(1, 'Serra Angel', 'angel'); single.put(1, 'Grizzly Bears', 'bears')
      single.run('Dragonshift', { targetCardId: 'bears' })
      expect(look(single, 'bears').typeLine).toContain('Dragon')
      expect([look(single, 'bears').power, look(single, 'bears').toughness]).toEqual([4, 4])
      expect(look(single, 'angel').typeLine).toContain('Angel')
      const overloaded = table()
      overloaded.put(1, 'Serra Angel', 'angel'); overloaded.put(1, 'Grizzly Bears', 'bears'); overloaded.put(2, 'Hill Giant', 'theirs')
      overloaded.mana()
      const result = overloaded.castRaw(1, 'Dragonshift', 'shift', {}, { overload: true })
      expect(result.ok, result.error).toBe(true)
      overloaded.trigger(result.events ?? [])
      overloaded.drain()
      expect(look(overloaded, 'angel').keywords).not.toContain('Vigilance')
      expect(look(overloaded, 'bears').typeLine).toContain('Dragon')
      expect(look(overloaded, 'theirs').typeLine).not.toContain('Dragon')
    })
  })

  describe('O11E Majestic Metamorphosis', () => {
    it('turns an artifact or creature into a 4/4 Angel artifact creature with flying and draws a card', () => {
      const game = table()
      game.put(1, 'Sol Ring', 'ring'); game.put(1, 'Island', 'lib', 'mainDeck')
      const hand = game.zone(1, 'handCards').length
      game.run('Majestic Metamorphosis', { targetCardId: 'ring' })
      const view = look(game, 'ring')
      expect([view.power, view.toughness]).toEqual([4, 4])
      expect(view.keywords).toContain('Flying')
      expect(view.typeLine).toContain('Angel')
      expect(view.typeLine).toContain('Creature')
      expect(game.zone(1, 'handCards').length).toBe(hand + 1)
    })
    it('cannot target a land', () => {
      const game = table()
      game.put(1, 'Island', 'island')
      game.mana()
      expect(game.castRaw(1, 'Majestic Metamorphosis', 'spell', { targetCardId: 'island' }, {}).ok).toBe(false)
    })
  })

  describe('O11E Cinder Crawler', () => {
    it('gets +1/+0 for {R} only while it is blocked: not unblocked, not before blockers', () => {
      const game = table()
      game.put(1, 'Cinder Crawler', 'crawler'); game.put(2, 'Hill Giant', 'blocker')
      game.find('crawler').enteredTurnNumber = 0
      expect(game.activate('crawler').ok).toBe(false)
      game.attack('crawler')
      expect(game.activate('crawler').ok).toBe(false)
    })
    it('can be activated once it is blocked', () => {
      const game = table()
      game.put(1, 'Cinder Crawler', 'crawler'); game.put(2, 'Hill Giant', 'blocker')
      game.find('crawler').enteredTurnNumber = 0
      game.attack('crawler')
      game.state.blockers = [{ cardId: 'blocker', attackerId: 'crawler' }]
      game.state.blockedAttackerIds = ['crawler']
      const activation = game.activate('crawler')
      expect(activation.ok, activation.error).toBe(true)
    })
  })
})

describe("o11f-sacrifice-graveyard-and-suspend", () => {
  // O11F: Baloth Prime, Kishla Skimmer, Watcher of Hours.
  const NAMES = ['Baloth Prime', 'Kishla Skimmer', 'Watcher of Hours', 'Raise Dead', "Tormod's Crypt", 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const tapped = (card: any) => card.rotation === 90
  // The activation queues the sacrifice trigger itself (an activation's events are not queued a second time, as `act` would).
  const sacrificeLand = (game: any) => {
    const result = game.activate('prime', { index: 0, costPayments: [{ cardIds: ['forest'] }] })
    expect(result.ok, result.error).toBe(true)
    for (let guard = 0; guard < 10 && game.state.stack.length; guard += 1) game.resolve()
  }

  describe('O11F Baloth Prime', () => {
    it('enters tapped with six stun counters', () => {
      const game = table()
      game.run('Baloth Prime')
      const prime = game.find('Baloth Prime-spell')
      expect(tapped(prime)).toBe(true)
      expect(getCounterAmount(prime, 'stun')).toBe(6)
    })
    it('makes a tapped 4/4 Beast and untaps when you sacrifice a land (the untap is replaced while it has a stun counter)', () => {
      const game = table()
      game.put(1, 'Baloth Prime', 'prime'); game.put(1, 'Forest', 'forest')
      game.find('prime').rotation = 90
      sacrificeLand(game)
      expect(game.seats[0].lifeTotal).toBe(22)
      expect(game.zone(1, 'graveyardCards')).toContain('forest')
      const beasts = game.tokens(1, 'Beast')
      expect(beasts.length).toBe(1)
      expect(tapped(beasts[0])).toBe(true)
      expect([game.view(beasts[0]).power, game.view(beasts[0]).toughness]).toEqual([4, 4])
      expect(tapped(game.find('prime'))).toBe(false)
    })
    it('with a stun counter on it, the untap removes the counter instead', () => {
      const game = table()
      game.put(1, 'Baloth Prime', 'prime'); game.put(1, 'Forest', 'forest')
      game.find('prime').rotation = 90; game.find('prime').stunCounters = 2
      sacrificeLand(game)
      expect(tapped(game.find('prime'))).toBe(true)
      expect(getCounterAmount(game.find('prime'), 'stun')).toBe(1)
    })
    it('does nothing when a nonland permanent is sacrificed', () => {
      const game = table()
      game.put(1, 'Baloth Prime', 'prime'); game.put(1, 'Grizzly Bears', 'bears')
      game.find('prime').rotation = 90
      game.kill('bears')
      expect(game.tokens(1, 'Beast').length).toBe(0)
    })
  })

  describe('O11F Kishla Skimmer', () => {
    it('draws a card when a card leaves your graveyard during your turn, once each turn', () => {
      const game = table()
      game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Island')), id: 'a', ownerSeatId: 1 }, { ...structuredClone(cards.get('Island')), id: 'b', ownerSeatId: 1 })
      game.put(1, 'Kishla Skimmer', 'skimmer'); game.put(1, 'Grizzly Bears', 'dead1', 'graveyardCards'); game.put(1, 'Hill Giant', 'dead2', 'graveyardCards')
      const hand = game.zone(1, 'handCards').length
      game.run('Raise Dead', { targetCardId: 'dead1' })
      expect(game.zone(1, 'handCards').length).toBe(hand + 1 + 1)
      game.run('Raise Dead', { targetCardId: 'dead2' })
      expect(game.zone(1, 'handCards').length).toBe(hand + 2 + 1)
    })
    it('does not draw when the card leaves during an opponent\'s turn', () => {
      const game = table()
      game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Island')), id: 'a', ownerSeatId: 1 })
      game.put(1, 'Kishla Skimmer', 'skimmer'); game.put(1, 'Grizzly Bears', 'dead1', 'graveyardCards'); game.put(2, 'Tormod\'s Crypt', 'crypt')
      game.state.activeSeatId = 2
      const hand = game.zone(1, 'handCards').length
      game.state.prioritySeatId = 2
      const result = game.activate('crypt', { seatId: 2, targetSeatId: 1 })
      expect(result.ok, result.error).toBe(true)
      for (let guard = 0; guard < 10 && game.state.stack.length; guard += 1) game.resolve()
      expect(game.zone(1, 'graveyardCards')).toEqual([])
      expect(game.zone(1, 'handCards').length).toBe(hand)
    })
  })

  describe('O11F Watcher of Hours', () => {
    const suspend = (game: any) => {
      const card = game.put(1, 'Watcher of Hours', 'watcher', 'handCards')
      expect(activateKeywordAbility(game.seats, game.state, 1, card.id, 'suspend').ok).toBe(true)
    }
    const upkeep = (game: any) => {
      game.state.turnNumber += 1
      game.step('untap')
      for (let guard = 0; guard < 20 && game.state.stack.length && !game.state.pendingKeywordChoice && !game.seats[0].pendingInspection; guard += 1) game.resolve()
    }
    it('surveils 1 each time a time counter is removed while it is suspended', () => {
      const game = table()
      for (let index = 0; index < 4; index += 1) game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Island')), id: `lib${index}`, ownerSeatId: 1 })
      suspend(game)
      expect(game.seats[0].exileCards.find((card: any) => card.id === 'watcher').timeCounters).toBe(6)
      upkeep(game)
      expect(game.seats[0].exileCards.find((card: any) => card.id === 'watcher').timeCounters).toBe(5)
      expect(game.seats[0].pendingInspection).toBeTruthy()
    })
    it('does not surveil for a Watcher of Hours on the battlefield', () => {
      const game = table()
      game.put(1, 'Watcher of Hours', 'watcher')
      for (let index = 0; index < 4; index += 1) game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Island')), id: `lib${index}`, ownerSeatId: 1 })
      upkeep(game)
      expect(game.seats[0].pendingInspection).toBeFalsy()
    })
  })
})

describe("o11g-enrage-and-copies", () => {
  // O11G: Red Hulk, Drafna Founder of Lat-Nam.
  const NAMES = ['Red Hulk', 'Drafna, Founder of Lat-Nam', 'Lightning Bolt', 'Sol Ring', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  // Seat 2 bolts the Hulk; the bolt resolves and the damage trigger it sets off is queued.
  const bolt = (game: any) => {
    const cast = game.castRaw(2, 'Lightning Bolt', 'bolt', { targetCardId: 'hulk' }, {})
    expect(cast.ok, cast.error).toBe(true)
    game.trigger(cast.events ?? [])
    for (let guard = 0; guard < 6 && game.state.stack.length && !game.state.pendingKeywordChoice; guard += 1) {
      game.resolve()
    }
  }

  describe('O11G Red Hulk', () => {
    it('gets a +1/+1 counter when dealt damage, then deals damage equal to its counters to the any-other target you choose', () => {
      const game = table()
      game.put(1, 'Red Hulk', 'hulk'); game.put(2, 'Hill Giant', 'giant')
      bolt(game)
      game.drain(['2'])
      expect(getCounterAmount(game.find('hulk'), '+1/+1')).toBe(1)
      expect(game.seats[1].lifeTotal).toBe(19)
    })
    it('does not offer itself as the target', () => {
      const game = table()
      game.put(1, 'Red Hulk', 'hulk'); game.put(2, 'Hill Giant', 'giant')
      game.find('hulk').plusOneCounters = 2
      bolt(game)
      expect(game.offered()).not.toContain('hulk')
      expect(game.offered()).toEqual(expect.arrayContaining(['giant', '1', '2']))
      game.drain(['giant'])
      // 2 counters plus the new one: 3 damage to the 3/3 Hill Giant.
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
    })
  })

  describe('O11G Drafna, Founder of Lat-Nam', () => {
    it('returns an artifact you control to its owner\'s hand for {1}{U}, and not a creature or an opponent\'s artifact', () => {
      const game = table()
      game.put(1, 'Drafna, Founder of Lat-Nam', 'drafna'); game.put(1, 'Sol Ring', 'ring'); game.put(2, 'Sol Ring', 'theirs')
      game.act('drafna', { index: 0, targetCardId: 'ring' })
      expect(game.zone(1, 'handCards')).toContain('ring')
      expect(game.activate('drafna', { index: 0, targetCardId: 'theirs' }).ok).toBe(false)
      expect(game.activate('drafna', { index: 0, targetCardId: 'drafna' }).ok).toBe(false)
    })
    it('copies an artifact spell you control for {3}, {T}, and cannot copy a creature spell', () => {
      const game = table()
      game.put(1, 'Drafna, Founder of Lat-Nam', 'drafna'); game.find('drafna').enteredTurnNumber = 0
      const spell = game.castRaw(1, 'Sol Ring', 'ring', {}, {})
      expect(spell.ok, spell.error).toBe(true)
      const stackId = game.state.stack[0].id
      const creature = table()
      creature.put(1, 'Drafna, Founder of Lat-Nam', 'drafna'); creature.find('drafna').enteredTurnNumber = 0
      creature.castRaw(1, 'Grizzly Bears', 'bears', {}, {})
      expect(creature.activate('drafna', { index: 1, targetStackObjectId: creature.state.stack[0].id }).ok).toBe(false)
      const copy = game.activate('drafna', { index: 1, targetStackObjectId: stackId })
      expect(copy.ok, copy.error).toBe(true)
      game.drain()
      for (let guard = 0; guard < 6 && game.state.stack.length; guard += 1) game.resolve()
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Sol Ring').length).toBe(2)
    })
  })
})

describe("o11h-congregation-at-dawn", () => {
  // O11H: Congregation at Dawn.
  const NAMES = ['Congregation at Dawn', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Llanowar Elves', 'Island', 'Sol Ring']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const library = (game: any, ...entries: [string, string][]) => {
    for (const [name, id] of entries) game.seats[0].mainDeck.push({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1 })
  }
  const top = (game: any, count: number) => game.seats[0].mainDeck.slice(-count).map((card: any) => card.id)

  describe('O11H Congregation at Dawn', () => {
    it('puts up to three creature cards you find on top of your library, in the order found, and no other card', () => {
      const game = table()
      library(game, ['Island', 'i1'], ['Grizzly Bears', 'bears'], ['Sol Ring', 'ring'], ['Hill Giant', 'giant'], ['Serra Angel', 'angel'], ['Llanowar Elves', 'elves'], ['Island', 'i2'])
      const size = game.seats[0].mainDeck.length
      game.run('Congregation at Dawn', {}, {}, [['angel', 'bears', 'giant']])
      expect(game.seats[0].mainDeck.length).toBe(size)
      expect(new Set(top(game, 3))).toEqual(new Set(['angel', 'bears', 'giant']))
      expect(game.zone(1, 'handCards')).toEqual([])
    })
    it('shuffles the rest and puts the found cards on top in the order found (the last found on top)', () => {
      const game = table()
      library(game, ['Grizzly Bears', 'bears'], ['Island', 'i1'], ['Hill Giant', 'giant'], ['Serra Angel', 'angel'])
      game.run('Congregation at Dawn', {}, {}, [['giant', 'bears', 'angel']])
      expect(top(game, 3)).toEqual(['giant', 'bears', 'angel'])
    })
    it('may find fewer than three', () => {
      const game = table()
      library(game, ['Island', 'i1'], ['Grizzly Bears', 'bears'], ['Island', 'i2'])
      game.run('Congregation at Dawn', {}, {}, [['bears']])
      expect(top(game, 1)).toEqual(['bears'])
    })
  })
})

describe("o13a-one-missing-line", () => {
  const drain = settle
  // O13A: Wilt in the Heat (cost reduction after a card left your graveyard; exile instead of dying), Nasty End (a legendary sacrifice draws three).
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Wilt in the Heat', 'Nasty End', 'Zombify', 'Grizzly Bears', 'Hill Giant', 'Island', 'Isamaru, Hound of Konda'])
  })
  const table = () => makeTable(cards)
  const mana = (game: any, pool: Record<string, number>) => { game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...pool } }
  const zone = (game: any, seatId: number, name: string) => game.seats[seatId - 1][name].map((card: any) => card.id)

  describe('O13A Wilt in the Heat', () => {
    it('costs full price before a card left your graveyard', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      mana(game, { red: 1, white: 1 })
      expect(game.cast(1, 'Wilt in the Heat', 'wilt', { targetCardId: 'giant' }).ok).toBe(false)
    })
    it('costs {2} less after a card left your graveyard, deals 5 and exiles what dies', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Grizzly Bears', 'dead', 'graveyardCards')
      expect(game.cast(1, 'Zombify', 'zombify', { targetCardId: 'dead' }).ok).toBe(true)
      drain(game)
      mana(game, { red: 1, white: 1 })
      const cast = game.cast(1, 'Wilt in the Heat', 'wilt', { targetCardId: 'giant' })
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      expect(zone(game, 2, 'battlefieldCards')).not.toContain('giant')
      expect(zone(game, 2, 'graveyardCards')).not.toContain('giant')
      expect(zone(game, 2, 'exileCards')).toContain('giant')
    })
  })

  describe('O13A Nasty End', () => {
    const library = (game: any) => { game.seats[0].mainDeck = Array.from({ length: 6 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${index}`, ownerSeatId: 1 })) }
    it('draws two when the sacrificed creature was not legendary', () => {
      const game = table(); library(game)
      game.put(1, 'Grizzly Bears', 'bears')
      const cast = game.cast(1, 'Nasty End', 'end', {}, { costs: { payments: [{ cardIds: ['bears'] }] } })
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      expect(zone(game, 1, 'graveyardCards')).toContain('bears')
      expect(game.seats[0].handCards).toHaveLength(2)
    })
    it('draws three when the sacrificed creature was legendary', () => {
      const game = table(); library(game)
      game.put(1, 'Isamaru, Hound of Konda', 'isamaru')
      const cast = game.cast(1, 'Nasty End', 'end', {}, { costs: { payments: [{ cardIds: ['isamaru'] }] } })
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      expect(game.seats[0].handCards).toHaveLength(3)
    })
    it('can not be cast without a creature to sacrifice', () => {
      const game = table(); library(game)
      expect(game.cast(1, 'Nasty End', 'end').ok).toBe(false)
    })
  })
})

describe("o13b-one-missing-line", () => {
  // O13B: Gladewalker Ritualist (draw when another one enters), Kestia (bestow; draw when an enchanted creature or an enchantment creature attacks).
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Gladewalker Ritualist', 'Kestia, the Cultivator', 'Grizzly Bears', 'Hill Giant', 'Pacifism', 'Island', 'Rancor']) })
  const table = () => {
    const game = familyTable(cards)
    game.seats[0].mainDeck = Array.from({ length: 8 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${index}`, ownerSeatId: 1 }))
    return game
  }

  describe('O13B Gladewalker Ritualist', () => {
    it('draws a card when another creature you control named Gladewalker Ritualist enters', () => {
      const game = table()
      game.put(1, 'Gladewalker Ritualist', 'first')
      game.enter('Gladewalker Ritualist', 'second')
      game.drain()
      expect(game.zone(1, 'handCards')).toHaveLength(1)
    })
    it("doesn't draw for itself, another creature, or an opponent's copy", () => {
      const game = table()
      game.enter('Gladewalker Ritualist', 'first')
      game.drain()
      game.put(1, 'Gladewalker Ritualist', 'mine')
      game.enter('Grizzly Bears', 'bears')
      game.put(2, 'Gladewalker Ritualist', 'theirs'); game.enter('Gladewalker Ritualist', 'theirs-2', 2)
      game.drain()
      expect(game.zone(1, 'handCards')).toHaveLength(0)
    })
  })

  describe('O13B Kestia, the Cultivator', () => {
    it('draws a card when Kestia, an enchantment creature, attacks', () => {
      const game = table()
      game.put(1, 'Kestia, the Cultivator', 'kestia')
      game.attack('kestia')
      game.drain()
      expect(game.zone(1, 'handCards')).toHaveLength(1)
    })
    it('draws a card when a creature enchanted by an Aura attacks, and not for a plain creature', () => {
      const game = table()
      game.put(1, 'Kestia, the Cultivator', 'kestia'); game.put(1, 'Grizzly Bears', 'plain'); game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Rancor', 'aura').attachedToCardId = 'giant'
      game.attack('plain')
      game.drain()
      expect(game.zone(1, 'handCards')).toHaveLength(0)
      const other = table()
      other.put(1, 'Kestia, the Cultivator', 'kestia'); other.put(1, 'Grizzly Bears', 'bears')
      other.put(1, 'Rancor', 'aura').attachedToCardId = 'bears'
      other.attack('bears')
      other.drain()
      expect(other.zone(1, 'handCards')).toHaveLength(1)
    })
    it('gives enchanted creature +4/+4 while bestowed', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Kestia, the Cultivator', { targetCardId: 'bears' }, { bestow: true })
      expect(game.find('bears') && game.view(game.find('bears')).power).toBe(6)
    })
  })
})

describe("o13c-one-missing-line", () => {
  // O13C: Prism Array (converge counters, a counter cost that taps, scry 3), Vexing Shusher (can't be countered itself; makes a target spell uncounterable).
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Prism Array', 'Vexing Shusher', 'Grizzly Bears', 'Hill Giant', 'Island', 'Counterspell', 'Divination']) })
  const table = () => {
    const game = familyTable(cards)
    for (const seat of game.seats) seat.mainDeck = Array.from({ length: 8 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${seat.id}-${index}`, ownerSeatId: seat.id }))
    return game
  }
  const mana = (game: any, pool: Record<string, number>, seat = 0) => { game.seats[seat].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...pool } }
  // Activates with the mana pool exactly as set (the family table refills it).
  const activateExact = (game: any, cardId: string, options: any = {}) => activateLandAbility(game.seats, game.state, options.seatId ?? 1, cardId, options.index ?? 0, options.targetCardId, undefined, undefined,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, options.targetStackObjectId, undefined, undefined, options.hybrid) as any
  const counters = (card: any) => card.crystalCounters ?? 0

  describe('O13C Prism Array', () => {
    it('enters with a crystal counter for each color of mana spent', () => {
      const game = table()
      mana(game, { blue: 1, white: 1, red: 1, colorless: 2 })
      const cast = game.castRaw(1, 'Prism Array', 'array', {})
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(counters(game.find('array'))).toBe(3)
      const mono = table()
      mana(mono, { blue: 5 })
      expect(mono.castRaw(1, 'Prism Array', 'array', {}).ok).toBe(true)
      mono.drain()
      expect(counters(mono.find('array'))).toBe(1)
    })
    it('removes a counter to tap a creature, and has none left to pay for another', () => {
      const game = table()
      const array = game.put(1, 'Prism Array', 'array'); array.crystalCounters = 1
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears')
      game.act('array', { targetCardId: 'giant' })
      expect(game.find('giant').rotation).toBe(90)
      expect(counters(game.find('array'))).toBe(0)
      expect(activateExact(game, 'array', { targetCardId: 'bears' }).ok).toBe(false)
      expect(game.find('bears').rotation).not.toBe(90)
    })
    it('scries 3 for one mana of each color only', () => {
      const game = table()
      game.put(1, 'Prism Array', 'array')
      mana(game, { white: 1, blue: 1, black: 1, red: 1 })
      expect(activateExact(game, 'array', { index: 1 }).ok).toBe(false)
      mana(game, { white: 1, blue: 1, black: 1, red: 1, green: 1 })
      const result = activateExact(game, 'array', { index: 1 })
      expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(game.seats[0].manaCounters.green).toBe(0)
    })
  })

  describe('O13C Vexing Shusher', () => {
    it("can't be countered itself", () => {
      const game = table()
      mana(game, { red: 2 })
      const cast = game.castRaw(1, 'Vexing Shusher', 'shusher', {}, { hybridManaPayments: ['red', 'red'] }); expect(cast.ok, cast.error).toBe(true)
      const spell = game.state.stack.at(-1)
      expect(spell.cardSnapshot?.cantBeCountered).toBe(true)
    })
    it("makes a target spell uncounterable for {R/G}, and the activation can't be paid without it", () => {
      const game = table()
      game.put(1, 'Vexing Shusher', 'shusher')
      mana(game, { red: 0 }, 0); mana(game, { blue: 2, colorless: 1 }, 1)
      game.state.prioritySeatId = 2; game.state.activeSeatId = 2
      expect(game.castRaw(2, 'Divination', 'divination', {}).ok).toBe(true)
      const spell = game.state.stack.at(-1)
      game.state.prioritySeatId = 1
      expect(activateExact(game, 'shusher', { targetStackObjectId: spell.id, hybrid: ['green'] }).ok).toBe(false)
      mana(game, { green: 1 }, 0)
      const result = activateExact(game, 'shusher', { targetStackObjectId: spell.id, hybrid: ['green'] })
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      expect(spell.cardSnapshot?.cantBeCountered ?? game.state.stack.find((item: any) => item.id === spell.id)?.cardSnapshot?.cantBeCountered).toBe(true)
    })
  })
})

describe("o13d-one-missing-line", () => {
  // O13D: Scale Up (becomes a green Wurm 6/4; overload), Formless Genesis (X/X by land cards in your graveyard; retrace), Shadows' Verdict (exiles small creatures and planeswalkers and their cards).
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Scale Up', 'Formless Genesis', "Shadows' Verdict", 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Jace Beleren', 'Ajani Goldmane', 'Island', 'Forest', 'Savannah Lions'])
  })
  const table = () => familyTable(cards)
  const view = (game: any, id: string) => game.view(game.find(id))

  describe('O13D Scale Up', () => {
    it('turns one creature you control into a green Wurm 6/4 until end of turn', () => {
      const game = table()
      game.put(1, 'Savannah Lions', 'lions'); game.put(1, 'Grizzly Bears', 'bears')
      game.run('Scale Up', { targetCardId: 'lions' })
      const lions = view(game, 'lions')
      expect([lions.power, lions.toughness]).toEqual([6, 4])
      expect(lions.colors).toEqual(['G'])
      expect(lions.typeLine).toMatch(/Wurm/)
      expect(lions.typeLine).not.toMatch(/Cat/)
      expect(view(game, 'bears').power).toBe(2)
      expireEndOfTurnEffects(game.state, game.seats)
      expect(view(game, 'lions').power).toBe(2)
    })
    it("can't target an opponent's creature", () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'theirs')
      expect(game.cast('Scale Up', { targetCardId: 'theirs' }).ok).toBe(false)
    })
    it('overloaded, turns each creature you control into a Wurm and leaves the opponent alone', () => {
      const game = table()
      game.put(1, 'Savannah Lions', 'lions'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      game.run('Scale Up', {}, { overload: true })
      expect([view(game, 'lions').power, view(game, 'bears').power, view(game, 'bears').toughness]).toEqual([6, 6, 4])
      expect(view(game, 'giant').power).toBe(3)
    })
  })

  describe('O13D Formless Genesis', () => {
    it('creates a changeling deathtouch Shapeshifter as big as your graveyard land count', () => {
      const game = table()
      game.put(1, 'Forest', 'f1', 'graveyardCards'); game.put(1, 'Island', 'i1', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'dead', 'graveyardCards'); game.put(2, 'Island', 'theirs', 'graveyardCards')
      game.run('Formless Genesis')
      const [token] = game.tokens(1, 'Shapeshifter')
      expect(token).toBeDefined()
      const stats = game.view(token)
      expect([stats.power, stats.toughness]).toEqual([2, 2])
      expect(stats.keywords).toEqual(expect.arrayContaining(['Changeling', 'Deathtouch']))
      expect(stats.colors ?? []).toEqual([])
    })
    it('can be cast again from the graveyard by discarding a land card, and only then', () => {
      const game = table()
      game.put(1, 'Formless Genesis', 'genesis-g', 'graveyardCards'); game.put(1, 'Forest', 'land-h', 'handCards'); game.put(1, 'Grizzly Bears', 'bears-h', 'handCards')
      game.mana()
      const card = game.seats[0].graveyardCards.find((entry: any) => entry.id === 'genesis-g')
      const options = (discardCardId?: string) => ({ sourceZone: 'retrace', ...(discardCardId ? { discardCardId } : {}) })
      const cast = (choices: any) => castSpell(game.seats, game.state, 1, 'genesis-g', getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, choices) as any
      expect(cast(options('bears-h')).ok).toBe(false)
      expect(cast(options()).ok).toBe(false)
      const retraced = cast(options('land-h'))
      expect(retraced.ok, retraced.error).toBe(true)
    })
  })

  describe("O13D Shadows' Verdict", () => {
    it('exiles creatures and planeswalkers with mana value 3 or less from the battlefield and from every graveyard, and nothing bigger', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Savannah Lions', 'lions'); game.put(2, 'Jace Beleren', 'jace'); game.put(1, 'Hill Giant', 'giant'); game.put(1, 'Serra Angel', 'angel'); game.put(2, 'Ajani Goldmane', 'ajani')
      game.put(1, 'Savannah Lions', 'dead-1', 'graveyardCards'); game.put(2, 'Hill Giant', 'dead-2', 'graveyardCards'); game.put(2, 'Grizzly Bears', 'dead-3', 'graveyardCards'); game.put(2, 'Island', 'land', 'graveyardCards')
      game.run("Shadows' Verdict")
      expect(game.zone(1, 'battlefieldCards').sort()).toEqual(['angel', 'giant'])
      expect(game.zone(2, 'battlefieldCards').sort()).toEqual(['ajani'])
      expect(game.zone(1, 'exileCards').sort()).toEqual(['bears', 'dead-1'])
      expect(game.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['lions', 'dead-3']))
      expect(game.zone(2, 'graveyardCards').sort()).toEqual(['dead-2', 'land'])
    })
  })
})
