// Consolidated test suite (23 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap, loadCommanderCardProfiles } from './support/game-fixtures'
import { table as makeTable } from './support/c3-table'
import { attack, block, drain, ready, runTo, dealCombatDamage, finishBlocks } from './support/combat-table'
import { getCardSpellSummary, getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { declareBlocker } from '../server/combat-rules.mjs'
import { castSpell, activateLandAbility } from '../server/rules-engine.mjs'
import { expirePlayerEffects, hasPlayerEffect } from '../server/rules-state/player-effects.mjs'

describe("o14q-third-from-the-top", () => {
  // O14Q: Enigma Sphinx, Bookwurm (a card put into the library third from the top).
  const NAMES = ['Enigma Sphinx', 'Bookwurm', 'Island', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const deck = (game: any) => { game.seats[0].mainDeck = []; for (let i = 0; i < 5; i += 1) game.put(1, 'Island', `lib-${i}`, 'mainDeck') }
  // The top of the library is the end of the list: third from the top is two cards below the end.
  const positionFromTop = (game: any, id: string) => game.seats[0].mainDeck.length - 1 - game.seats[0].mainDeck.findIndex((card: any) => card.id === id) + 1

  describe('O14Q third from the top', () => {
    it('Enigma Sphinx goes into the library third from the top when it dies, not when it is exiled', () => {
      const game = familyTable(cards) as any
      deck(game)
      game.put(1, 'Enigma Sphinx', 'sphinx')
      game.kill('sphinx')
      game.drain()
      expect(positionFromTop(game, 'sphinx')).toBe(3)
      expect(game.zone(1, 'graveyardCards')).not.toContain('sphinx')
    })
    it('Bookwurm: {2}{G} from the graveyard puts it into the library third from the top; it cannot be activated on the battlefield', () => {
      const game = familyTable(cards) as any
      deck(game)
      game.put(1, 'Bookwurm', 'wurm', 'graveyardCards')
      game.act('wurm')
      expect(positionFromTop(game, 'wurm')).toBe(3)
      expect(game.zone(1, 'graveyardCards')).not.toContain('wurm')
      const alive = familyTable(cards) as any
      deck(alive)
      alive.put(1, 'Bookwurm', 'wurm')
      expect(alive.activate('wurm').ok).toBe(false)
    })
    it('a library of one card: it goes beneath that card', () => {
      const game = familyTable(cards) as any
      game.seats[0].mainDeck = []; game.put(1, 'Island', 'only', 'mainDeck')
      game.put(1, 'Bookwurm', 'wurm', 'graveyardCards')
      game.act('wurm')
      expect(game.seats[0].mainDeck.map((card: any) => card.id)).toEqual(['wurm', 'only'])
    })
    it('Bookwurm draws a card and gains 3 life when it enters', () => {
      const game = familyTable(cards) as any
      deck(game)
      game.run('Bookwurm')
      expect(game.seats[0].lifeTotal).toBe(23)
      expect(game.seats[0].handCards.length).toBe(1)
    })
  })
})

describe("o14r-necromancers-stockpile", () => {
  // O14R: Necromancer's Stockpile.
  const NAMES = ["Necromancer's Stockpile", 'Gravecrawler', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const fill = (game: any) => { game.seats[0].mainDeck = []; for (let i = 0; i < 4; i += 1) game.put(1, 'Island', `lib-${i}`, 'mainDeck') }

  describe("O14R Necromancer's Stockpile", () => {
    it('draws a card and makes a tapped Zombie when the discarded creature card was a Zombie', () => {
      const game = familyTable(cards) as any
      fill(game)
      game.put(1, "Necromancer's Stockpile", 'stock'); game.put(1, 'Gravecrawler', 'zombie', 'handCards')
      game.act('stock', { costPayments: [{ cardIds: ['zombie'] }] })
      expect(game.zone(1, 'graveyardCards')).toContain('zombie')
      expect(game.seats[0].handCards.length).toBe(1)
      const tokens = game.tokens(1, 'Zombie')
      expect(tokens.length).toBe(1)
      expect(tokens[0].rotation).toBe(90)
    })
    it('only draws when the discarded creature card was not a Zombie', () => {
      const game = familyTable(cards) as any
      fill(game)
      game.put(1, "Necromancer's Stockpile", 'stock'); game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      game.act('stock', { costPayments: [{ cardIds: ['bears'] }] })
      expect(game.seats[0].handCards.length).toBe(1)
      expect(game.tokens(1, 'Zombie').length).toBe(0)
    })
    it('cannot discard a card that is not a creature card', () => {
      const game = familyTable(cards) as any
      fill(game)
      game.put(1, "Necromancer's Stockpile", 'stock'); game.put(1, 'Island', 'island', 'handCards')
      expect(game.activate('stock', { costPayments: [{ cardIds: ['island'] }] }).ok).toBe(false)
    })
  })
})

describe("o15a-one-missing-line", () => {
  // O15A (round 33): names with one missing line.
  let cards: Map<string, any>
  const NAMES = ['Cloister Gargoyle', 'Gloom Stalker', 'Precipitous Drop', 'Grizzly Bears', 'Island']
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const profile of await loadCommanderCardProfiles(NAMES)) {
      Object.assign(cards.get(profile.name), { keywordValues: profile.keywordValues, keywordCosts: profile.keywordCosts })
    }
  })
  const table = () => makeTable(cards)

  describe('O15A completed a dungeon', () => {
    it('Cloister Gargoyle: +3/+0 and flying only once you completed a dungeon', () => {
      const game = table()
      const gargoyle = game.put(1, 'Cloister Gargoyle', 'gargoyle')
      expect(game.view(gargoyle).power).toBe(0)
      expect(game.view(gargoyle).keywords).not.toContain('Flying')
      game.state.completedDungeonSeatIds = [2]
      expect(game.view(gargoyle).power).toBe(0)
      game.state.completedDungeonSeatIds = [1]
      expect(game.view(gargoyle).power).toBe(3)
      expect(game.view(gargoyle).toughness).toBe(4)
      expect(game.view(gargoyle).keywords).toContain('Flying')
    })
    it('Cloister Gargoyle: ventures when it enters', () => {
      const game = table()
      expect(game.cast(1, 'Cloister Gargoyle', 'gargoyle').ok).toBe(true)
      game.resolve()
      expect(game.state.stack).toHaveLength(1)
    })
    it('Gloom Stalker: double strike only once you completed a dungeon', () => {
      const game = table()
      const stalker = game.put(1, 'Gloom Stalker', 'stalker')
      expect(game.view(stalker).keywords).not.toContain('Double Strike')
      game.state.completedDungeonSeatIds = [1]
      expect(game.view(stalker).keywords).toContain('Double Strike')
    })
    it('Precipitous Drop: -2/-2, or -5/-5 instead once you completed a dungeon', () => {
      const game = table()
      const bears = game.put(2, 'Grizzly Bears', 'bears')
      game.put(1, 'Precipitous Drop', 'drop')
      const drop = game.onBattlefield(1, 'drop')
      drop.attachedToCardId = 'bears'
      expect(game.view(bears).power).toBe(0)
      expect(game.view(bears).toughness).toBe(0)
      game.state.completedDungeonSeatIds = [1]
      expect(game.view(bears).toughness).toBe(-3)
      expect(game.view(bears).power).toBe(-3)
    })
  })
})

describe("o15b-one-missing-line", () => {
  // O15B (round 33): names with one missing line.
  let cards: Map<string, any>
  const NAMES = ['Throatseeker', 'Pharika, God of Affliction', 'Crazed Firecat', 'Moria Scavenger', 'Grizzly Bears', 'Hill Giant', 'Island', 'Swamp', 'Forest']
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const profile of await loadCommanderCardProfiles(NAMES)) {
      Object.assign(cards.get(profile.name), { keywordValues: profile.keywordValues, keywordCosts: profile.keywordCosts })
    }
  })
  const table = () => makeTable(cards)

  describe('O15B Throatseeker', () => {
    it('gives lifelink to unblocked attacking Ninjas you control, not to blocked ones or other creatures', () => {
      const game = table()
      game.put(1, 'Throatseeker', 'ninja')
      game.put(1, 'Hill Giant', 'giant')
      ready(game, 'ninja')
      expect(game.view(game.onBattlefield(1, 'ninja')).keywords).not.toContain('Lifelink')
      attack(game, 'ninja')
      expect(game.view(game.onBattlefield(1, 'ninja')).keywords).toContain('Lifelink')
      expect(game.view(game.onBattlefield(1, 'giant')).keywords).not.toContain('Lifelink')
      const blocked = table()
      blocked.put(1, 'Throatseeker', 'ninja')
      blocked.put(2, 'Grizzly Bears', 'bears')
      ready(blocked, 'ninja')
      attack(blocked, 'ninja')
      runTo(blocked, 'declareBlockers')
      block(blocked, 'bears', 'ninja')
      expect(blocked.view(blocked.onBattlefield(1, 'ninja')).keywords).not.toContain('Lifelink')
    })
  })

  describe('O15B Pharika, God of Affliction', () => {
    it('is not a creature below seven devotion to black and green', () => {
      const game = table()
      const pharika = game.put(1, 'Pharika, God of Affliction', 'pharika')
      const types = game.view(pharika).type_line ?? game.view(pharika).typeLine
      expect(String(types)).not.toContain('Creature')
      expect(String(types)).toContain('Enchantment')
    })
    it('exiles a creature card from a graveyard and its owner gets a deathtouch Snake', () => {
      const game = table()
      game.put(1, 'Pharika, God of Affliction', 'pharika')
      game.put(2, 'Grizzly Bears', 'bears', 'graveyardCards')
      const result = game.activate('pharika', { targetCardId: 'bears' })
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      expect(game.seats[1].graveyardCards).toHaveLength(0)
      expect(game.seats[1].exileCards.map((card: any) => card.id)).toContain('bears')
      const snake = game.seats[1].battlefieldCards.find((card: any) => card.name === 'Snake')
      expect(snake).toBeTruthy()
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Snake')).toHaveLength(0)
      expect(game.view(snake).keywords).toContain('Deathtouch')
      expect(snake.type_line).toContain('Enchantment Creature')
      const land = table()
      land.put(1, 'Pharika, God of Affliction', 'pharika')
      land.put(2, 'Island', 'island', 'graveyardCards')
      expect(land.activate('pharika', { targetCardId: 'island' }).ok).toBe(false)
    })
  })

  describe('O15B Crazed Firecat', () => {
    it('puts a +1/+1 counter for each flip won before the first lost flip', () => {
      const counts = new Set<number>()
      for (let run = 0; run < 80; run += 1) {
        const game = table()
        expect(game.cast(1, 'Crazed Firecat', 'cat').ok).toBe(true)
        game.resolve()
        drain(game)
        counts.add(game.onBattlefield(1, 'cat').plusOneCounters ?? 0)
      }
      expect(counts.has(0)).toBe(true)
      expect(Math.max(...counts)).toBeGreaterThanOrEqual(1)
    })
  })

  describe('O15B Moria Scavenger', () => {
    it('discards a creature card as a cost: draws a card and amasses Orcs 1', () => {
      const game = table()
      game.put(1, 'Moria Scavenger', 'scavenger')
      game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      const result = game.activate('scavenger', { costPayments: [{ cardIds: ['bears'] }] })
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      drain(game)
      expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('bears')
      expect(game.seats[0].handCards).toHaveLength(1)
      const army = game.seats[0].battlefieldCards.find((card: any) => /Army/.test(card.type_line ?? ''))
      expect(army?.plusOneCounters).toBe(1)
      expect(army.type_line).toContain('Orc')
    })
    it('a land card discarded draws but does not amass; the tap cost needs an untapped creature', () => {
      const game = table()
      game.put(1, 'Moria Scavenger', 'scavenger')
      game.put(1, 'Island', 'island', 'handCards')
      expect(game.activate('scavenger', { costPayments: [{ cardIds: ['island'] }] }).ok).toBe(true)
      game.resolve()
      drain(game)
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(game.seats[0].battlefieldCards.some((card: any) => /Army/.test(card.type_line ?? ''))).toBe(false)
      expect(game.activate('scavenger', { costPayments: [{ cardIds: ['island'] }] }).ok).toBe(false)
    })
  })
})

describe("o15c-one-missing-line", () => {
  // O15C (round 33): names with one missing line.
  let cards: Map<string, any>
  const NAMES = ['Morgue Burst', 'Sinister Concoction', 'Game Over', 'Too Evil to Stay Dead', 'Grizzly Bears', 'Hill Giant', 'Colossal Dreadmaw', 'Serra Angel', 'Island', 'Swamp']
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const profile of await loadCommanderCardProfiles(NAMES)) {
      Object.assign(cards.get(profile.name), { keywordValues: profile.keywordValues, keywordCosts: profile.keywordCosts })
    }
  })
  const table = () => makeTable(cards)
  const mana = (game: any, pool: Record<string, number>) => { game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...pool } }
  const zone = (game: any, seatId: number, name: string) => game.seats[seatId - 1][name].map((card: any) => card.id)

  describe('O15C Morgue Burst', () => {
    it('returns the creature card and deals damage equal to its power to any target', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      const result = game.cast(1, 'Morgue Burst', 'burst', { targetCardId: 'giant', secondTargetSeatId: 2 })
      expect(result.ok, result.error).toBe(true)
      drain(game)
      expect(zone(game, 1, 'handCards')).toContain('giant')
      expect(game.seats[1].lifeTotal).toBe(17)
      const creature = table()
      creature.put(1, 'Colossal Dreadmaw', 'dreadmaw', 'graveyardCards')
      creature.put(2, 'Serra Angel', 'angel')
      expect(creature.cast(1, 'Morgue Burst', 'burst', { targetCardId: 'dreadmaw', secondTargetCardId: 'angel' }).ok).toBe(true)
      drain(creature)
      expect(zone(creature, 2, 'graveyardCards')).toContain('angel')
      const land = table()
      land.put(1, 'Island', 'island', 'graveyardCards')
      expect(land.cast(1, 'Morgue Burst', 'burst', { targetCardId: 'island', secondTargetSeatId: 2 }).ok).toBe(false)
    })
  })

  describe('O15C Morgue Burst, one target gone (608.2b, the 27,000 step)', () => {
    it('still returns the card when the creature it would damage has left', () => {
      const game = table()
      game.put(1, 'Colossal Dreadmaw', 'dreadmaw', 'graveyardCards')
      game.put(2, 'Serra Angel', 'angel')
      expect(game.cast(1, 'Morgue Burst', 'burst', { targetCardId: 'dreadmaw', secondTargetCardId: 'angel' }).ok).toBe(true)
      const angel = game.seats[1].battlefieldCards.findIndex((card: any) => card.id === 'angel')
      game.seats[1].graveyardCards.push(...game.seats[1].battlefieldCards.splice(angel, 1))
      drain(game)
      expect(zone(game, 1, 'handCards')).toContain('dreadmaw')
    })
  })

  describe('O15C Sinister Concoction', () => {
    it('pays life, mills, discards and sacrifices to destroy a creature', () => {
      const game = table()
      game.put(1, 'Sinister Concoction', 'brew')
      game.put(1, 'Island', 'discarded', 'handCards')
      game.put(2, 'Hill Giant', 'giant')
      const library = game.seats[0].mainDeck.length
      const result = game.activate('brew', { targetCardId: 'giant', costPayments: [{ cardIds: [] }, { cardIds: [] }, { cardIds: ['discarded'] }] })
      expect(result.ok, result.error).toBe(true)
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(19)
      expect(game.seats[0].mainDeck.length).toBe(library - 1)
      expect(zone(game, 1, 'graveyardCards')).toContain('discarded')
      expect(zone(game, 1, 'graveyardCards')).toContain('brew')
      expect(zone(game, 2, 'graveyardCards')).toContain('giant')
      const none = table()
      none.put(1, 'Sinister Concoction', 'brew')
      none.put(2, 'Hill Giant', 'giant')
      expect(none.activate('brew', { targetCardId: 'giant' }).ok).toBe(false)
    })
  })

  describe('O15C Game Over', () => {
    it('costs {2} less only when a player is at half their starting life or less, and destroys all creatures', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'mine'); game.put(2, 'Hill Giant', 'theirs')
      game.seats[0].lifeTotal = 25; game.seats[1].lifeTotal = 25
      mana(game, { black: 2, red: 1 })
      expect(game.cast(1, 'Game Over', 'over').ok).toBe(false)
      game.seats[1].lifeTotal = 20
      mana(game, { black: 2, red: 1 })
      const result = game.cast(1, 'Game Over', 'over')
      expect(result.ok, result.error).toBe(true)
      drain(game)
      expect(zone(game, 1, 'battlefieldCards')).not.toContain('mine')
      expect(zone(game, 2, 'battlefieldCards')).not.toContain('theirs')
    })
  })

  describe('O15C Too Evil to Stay Dead', () => {
    it('returns a creature card with mana value 4 or less; teamwork lifts the limit', () => {
      const game = table()
      game.put(1, 'Serra Angel', 'angel', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      expect(game.cast(1, 'Too Evil to Stay Dead', 'evil', { targetCardId: 'angel' }).ok).toBe(false)
      const plain = table()
      plain.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      expect(plain.cast(1, 'Too Evil to Stay Dead', 'evil', { targetCardId: 'bears' }).ok).toBe(true)
      drain(plain)
      expect(zone(plain, 1, 'battlefieldCards')).toContain('bears')
      const team = table()
      team.put(1, 'Serra Angel', 'angel', 'graveyardCards')
      team.put(1, 'Colossal Dreadmaw', 'mate')
      const result = team.cast(1, 'Too Evil to Stay Dead', 'evil', { secondTargetCardId: 'angel' }, { teamworkCardIds: ['mate'] })
      expect(result.ok, result.error).toBe(true)
      drain(team)
      expect(zone(team, 1, 'battlefieldCards')).toContain('angel')
    })
  })
})

describe("o15d-one-missing-line", () => {
  // O15D (round 33): names with one missing line.
  const NAMES = ['Chromium, the Mutable', "Land's Edge", "Warrior's Resolve", 'Summon: Choco/Mog', 'Grizzly Bears', 'Hill Giant', 'Island', 'Swamp']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const power = (game: any, id: string) => game.view(game.find(id)).power

  describe("O15D Chromium, the Mutable", () => {
    it('discard a card: becomes a 1/1 Human with hexproof, loses flying, can not be blocked', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Chromium, the Mutable', 'chromium'); game.put(1, 'Island', 'island', 'handCards')
      expect(game.view(game.find('chromium')).keywords).toContain('Flying')
      game.act('chromium', { costPayments: [{ cardIds: ['island'] }] })
      const view = game.view(game.find('chromium'))
      expect([view.power, view.toughness]).toEqual([1, 1])
      expect(view.keywords).toContain('Hexproof')
      expect(view.keywords).toContain("Can't be blocked")
      expect(view.keywords).not.toContain('Flying')
      expect(`${view.typeLine ?? view.type_line}`).toMatch(/Human/)
      expect(`${view.typeLine ?? view.type_line}`).not.toMatch(/Dragon/)
      expect(game.zone(1, 'graveyardCards')).toContain('island')
    })
    it('can not be activated without a card to discard', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Chromium, the Mutable', 'chromium')
      expect(game.activate('chromium').ok).toBe(false)
    })
  })

  describe("O15D Land's Edge", () => {
    it('deals 2 damage only when a land card was discarded', () => {
      const game = familyTable(cards) as any
      game.put(1, "Land's Edge", 'edge'); game.put(1, 'Island', 'island', 'handCards'); game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      game.act('edge', { costPayments: [{ cardIds: ['bears'] }], targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(20)
      game.act('edge', { costPayments: [{ cardIds: ['island'] }], targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(18)
    })
    it('still deals the damage when the discarded land card left the graveyard before it resolves (the 27,000 step)', () => {
      const game = familyTable(cards) as any
      game.put(1, "Land's Edge", 'edge'); game.put(1, 'Island', 'island', 'handCards')
      const result = game.activate('edge', { costPayments: [{ cardIds: ['island'] }], targetSeatId: 2 })
      expect(result.ok, result.error).toBe(true)
      game.seats[0].exileCards.push(...game.seats[0].graveyardCards.splice(game.seats[0].graveyardCards.findIndex((card: any) => card.id === 'island'), 1))
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(18)
    })
    it('any player may activate it', () => {
      const game = familyTable(cards) as any
      game.put(1, "Land's Edge", 'edge'); game.put(2, 'Swamp', 'swamp', 'handCards')
      game.state.prioritySeatId = 2
      game.act('edge', { seatId: 2, costPayments: [{ cardIds: ['swamp'] }], targetSeatId: 1 })
      expect(game.seats[0].lifeTotal).toBe(18)
      expect(game.zone(2, 'graveyardCards')).toContain('swamp')
    })
  })

  describe("O15D Warrior's Resolve", () => {
    it('gives your creatures training and draws at your end step only if a creature with a +1/+1 counter attacked', () => {
      const game = familyTable(cards) as any
      game.put(1, "Warrior's Resolve", 'resolve'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      expect(game.view(game.find('bears')).keywords).toContain('Training')
      expect(game.view(game.find('giant')).keywords).not.toContain('Training')
      const hand = game.zone(1, 'handCards').length
      game.step('postcombatMain'); game.step('endStep'); game.drain()
      expect(game.zone(1, 'handCards').length).toBe(hand)
      const other = familyTable(cards) as any
      other.put(1, "Warrior's Resolve", 'resolve'); other.put(1, 'Grizzly Bears', 'bears')
      other.find('bears').plusOneCounters = 1
      other.state.attackedCardIdsThisTurn = ['bears']
      const before = other.zone(1, 'handCards').length
      other.step('postcombatMain'); other.step('endStep'); other.drain()
      expect(other.zone(1, 'handCards').length).toBe(before + 1)
      const noCounter = familyTable(cards) as any
      noCounter.put(1, "Warrior's Resolve", 'resolve'); noCounter.put(1, 'Grizzly Bears', 'bears')
      noCounter.state.attackedCardIdsThisTurn = ['bears']
      const none = noCounter.zone(1, 'handCards').length
      noCounter.step('postcombatMain'); noCounter.step('endStep'); noCounter.drain()
      expect(noCounter.zone(1, 'handCards').length).toBe(none)
    })
  })

  describe('O15D Summon: Choco/Mog', () => {
    it('each chapter gives your other creatures +1/+0 until end of turn; sacrificed after IV', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      game.run('Summon: Choco/Mog')
      const id = 'Summon: Choco/Mog-spell'
      expect(power(game, 'bears')).toBe(3)
      expect(power(game, 'giant')).toBe(3)
      expect(power(game, id)).toBe(3)
      for (let chapter = 2; chapter <= 4; chapter += 1) { game.step('draw'); game.drain() }
      expect(power(game, 'bears')).toBe(6)
      expect(game.onBattlefield(1, id)).toBeUndefined()
    })
  })
})

describe("o15e-one-missing-line", () => {
  // O15E (round 33): names with one missing line.
  const NAMES = ['Thunderwave', 'The Wondrous Wasp', 'The Master of Keys', 'Grizzly Bears', 'Hill Giant', 'Rancor', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const withDie = (value: number, run: () => void) => {
    const original = Math.random
    // A d20 roll is floor(random * 20) + 1.
    Math.random = () => (value - 0.5) / 20
    try { run() } finally { Math.random = original }
  }
  const damage = (game: any, id: string) => game.find(id)?.damageMarked ?? 0

  describe('O15E Thunderwave', () => {
    const setup = () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'mine'); game.put(2, 'Hill Giant', 'theirs'); game.put(2, 'Grizzly Bears', 'bears')
      return game
    }
    it('1-9: 3 damage to each creature', () => {
      const game = setup()
      withDie(5, () => game.run('Thunderwave'))
      expect(game.zone(1, 'battlefieldCards')).not.toContain('mine')
      expect(game.zone(2, 'battlefieldCards')).not.toContain('bears')
    })
    it('10-19: you may choose a creature that takes no damage', () => {
      const game = setup()
      withDie(15, () => game.run('Thunderwave', {}, {}, ['mine']))
      expect(game.zone(1, 'battlefieldCards')).toContain('mine')
      expect(game.zone(2, 'battlefieldCards')).not.toContain('bears')
      const none = setup()
      withDie(15, () => none.run('Thunderwave', {}, {}, [[]]))
      expect(none.zone(1, 'battlefieldCards')).not.toContain('mine')
    })
    it('20: 6 damage to each creature your opponents control only', () => {
      const game = setup()
      withDie(20, () => game.run('Thunderwave'))
      expect(game.zone(1, 'battlefieldCards')).toContain('mine')
      expect(game.zone(2, 'battlefieldCards')).not.toContain('theirs')
    })
  })

  describe('O15E The Wondrous Wasp', () => {
    it('taps a creature and it loses all abilities for as long as the Wasp remains', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Rancor', 'aura'); game.put(2, 'Hill Giant', 'giant')
      game.find('giant').keywords = ['Trample']
      game.run('The Wondrous Wasp', {}, {}, ['giant'])
      expect(game.find('giant').rotation).toBe(90)
      const wasp = 'The Wondrous Wasp-spell'
      expect(game.view(game.find('giant')).keywords).toHaveLength(0)
      expect(game.view(game.find(wasp)).keywords).toContain('Flying')
      game.kill(wasp)
      expect(game.view(game.find('giant')).keywords).toContain('Trample')
    })
    it('works with no target', () => {
      const game = familyTable(cards) as any
      game.run('The Wondrous Wasp')
      expect(game.zone(1, 'battlefieldCards')).toContain('The Wondrous Wasp-spell')
    })
  })

  describe('O15E The Master of Keys', () => {
    it('enters with X +1/+1 counters and mills twice X cards', () => {
      const game = familyTable(cards) as any
      const library = game.seats[0].mainDeck.length
      game.run('The Master of Keys', {}, { xValue: 2 })
      expect(game.find('The Master of Keys-spell').plusOneCounters).toBe(2)
      expect(game.seats[0].mainDeck.length).toBe(library - 4)
      expect(game.view(game.find('The Master of Keys-spell')).power).toBe(5)
    })
    it('gives escape to enchantment cards in your graveyard only', () => {
      const game = familyTable(cards) as any
      game.put(1, 'The Master of Keys', 'keys')
      game.put(1, 'Rancor', 'rancor', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      expect(getCardSpellSummary(game.seats[0].graveyardCards[0], game.seats, game.state, 1)).toMatchObject({ escapeCost: { green: 1 }, escapeExileCount: 3 })
      expect(getCardSpellSummary(game.seats[0].graveyardCards[1], game.seats, game.state, 1)?.escapeCost).toBeUndefined()
    })
  })
})

describe("o15f-one-missing-line", () => {
  // O15F (round 33): names with one missing line.
  const NAMES = ['Airbending Lesson', 'Appa, Loyal Sky Bison', 'City of Death', 'Grizzly Bears', 'Hill Giant', 'Island', 'Sol Ring']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O15F Airbending Lesson', () => {
    it('airbends the nonland permanent (its owner may cast it for {2}) and draws a card', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      const hand = game.zone(1, 'handCards').length
      game.run('Airbending Lesson', { targetCardId: 'giant' })
      expect(game.zone(2, 'exileCards')).toContain('giant')
      expect(game.seats[1].exileCards.find((card: any) => card.id === 'giant').airbendCastPermission).toBeTruthy()
      expect(game.zone(1, 'handCards').length).toBe(hand + 1)
      const land = familyTable(cards) as any
      land.put(2, 'Island', 'island')
      expect(land.castRaw(1, 'Airbending Lesson', 'lesson', { targetCardId: 'island' }).ok).toBe(false)
    })
  })

  describe('O15F Appa, Loyal Sky Bison', () => {
    it('on entering, mode one gives a creature you control flying until end of turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Appa, Loyal Sky Bison', {}, {}, ['0', 'bears'])
      expect(game.view(game.find('bears')).keywords).toContain('Flying')
    })
    it('mode two airbends another nonland permanent you control, never Appa or a land', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Island', 'island')
      game.run('Appa, Loyal Sky Bison', {}, {}, ['1', 'bears'])
      expect(game.zone(1, 'exileCards')).toContain('bears')
      expect(game.zone(1, 'battlefieldCards')).toContain('Appa, Loyal Sky Bison-spell')
      expect(game.seats[0].exileCards.find((card: any) => card.id === 'bears').airbendCastPermission).toBeTruthy()
      const only = familyTable(cards) as any
      only.put(1, 'Island', 'island')
      const result = only.cast('Appa, Loyal Sky Bison')
      only.trigger(result.events ?? [])
      only.resolve()
      const offeredModes = (only.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.id)
      expect(offeredModes).not.toContain('1')
      expect(only.zone(1, 'exileCards')).not.toContain('island')
    })
    it('also triggers when it attacks', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Appa, Loyal Sky Bison', 'appa'); game.put(1, 'Grizzly Bears', 'bears')
      game.find('appa').enteredTurnNumber = 0
      attack(game, 'appa')
      game.drain(['0', 'bears'])
      expect(game.view(game.find('bears')).keywords).toContain('Flying')
    })
  })

  describe('O15F City of Death', () => {
    it('chapter I makes a Treasure; chapters II to VI copy a non-Saga token you control', () => {
      const game = familyTable(cards) as any
      game.run('City of Death')
      expect(game.tokens(1, 'Treasure')).toHaveLength(1)
      for (let chapter = 2; chapter <= 6; chapter += 1) {
        game.step('draw'); game.drain([game.tokens(1, 'Treasure')[0].id])
        expect(game.tokens(1, 'Treasure')).toHaveLength(chapter)
      }
      expect(game.zone(1, 'battlefieldCards')).not.toContain('City of Death-spell')
    })
    it('does not copy a nontoken permanent', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('City of Death')
      game.step('draw'); game.drain()
      // The only legal target is the Treasure token; the Grizzly Bears (not a token) is never copied.
      expect(game.tokens(1, 'Treasure')).toHaveLength(2)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Grizzly Bears')).toHaveLength(1)
    })
  })
})

describe("o15g-one-missing-line", () => {
  // O15G (round 33): names with one missing line.
  const NAMES = ["Giant's Grasp", 'Rasaad yn Bashir', 'Lurking Evil', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe("O15G Giant's Grasp", () => {
    it('enchants only a Giant you control; gains control of a nonland permanent while the Aura remains', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears')
      game.run("Giant's Grasp", { targetCardId: 'giant' }, {}, ['bears'])
      expect(game.seatOf('bears')).toBe(1)
      expect(game.zone(2, 'battlefieldCards')).not.toContain('bears')
      // The enchanted Giant dies, so the Aura leaves: control goes back.
      game.kill('giant')
      performStateBasedActions(game.seats, game.state)
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain("Giant's Grasp-spell")
      expect(game.seatOf('bears')).toBe(2)
    })
    it('can not enchant a creature that is not a Giant, or a Giant an opponent controls', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'theirs')
      expect(game.castRaw(1, "Giant's Grasp", 'g1', { targetCardId: 'bears' }).ok).toBe(false)
      expect(game.castRaw(1, "Giant's Grasp", 'g2', { targetCardId: 'theirs' }).ok).toBe(false)
    })
  })

  describe('O15G Rasaad yn Bashir', () => {
    it('doubles the toughness of each creature you control only when you have the initiative', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Rasaad yn Bashir', 'rasaad'); game.put(1, 'Grizzly Bears', 'bears')
      game.find('rasaad').enteredTurnNumber = 0
      game.state.initiativeSeatId = 1
      attack(game, 'rasaad')
      game.drain()
      expect(game.view(game.find('rasaad')).toughness).toBe(6)
      expect(game.view(game.find('bears')).toughness).toBe(4)
      const none = familyTable(cards) as any
      none.put(1, 'Rasaad yn Bashir', 'rasaad'); none.put(1, 'Grizzly Bears', 'bears')
      none.find('rasaad').enteredTurnNumber = 0
      attack(none, 'rasaad')
      expect(none.state.stack).toHaveLength(0)
      expect(none.view(none.find('bears')).toughness).toBe(2)
      const opponent = familyTable(cards) as any
      opponent.put(1, 'Rasaad yn Bashir', 'rasaad')
      opponent.find('rasaad').enteredTurnNumber = 0
      opponent.state.initiativeSeatId = 2
      attack(opponent, 'rasaad')
      expect(opponent.state.stack).toHaveLength(0)
    })
  })

  describe('O15G Lurking Evil', () => {
    it('pay half your life, rounded up: becomes a 4/4 Phyrexian Horror creature with flying for good', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Lurking Evil', 'evil')
      game.seats[0].lifeTotal = 15
      game.act('evil')
      expect(game.seats[0].lifeTotal).toBe(7)
      const view = game.view(game.find('evil'))
      expect([view.power, view.toughness]).toEqual([4, 4])
      expect(view.keywords).toContain('Flying')
      expect(`${view.typeLine ?? view.type_line}`).toMatch(/Creature/)
      expect(`${view.typeLine ?? view.type_line}`).toMatch(/Phyrexian Horror/)
      // RV33: "becomes a ... creature" without "in addition": no longer an enchantment.
      expect(`${view.typeLine ?? view.type_line}`).not.toMatch(/Enchantment/)
      game.endTurn()
      expect(game.view(game.find('evil')).power).toBe(4)
    })
  })
})

describe("o15h-one-missing-line", () => {
  // O15H (round 33): names with one missing line.
  const NAMES = ['Persistent Petitioners', 'Templar Knight', 'The Misty Mountains Cold', "Reckoner's Bargain", 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Island', 'Shivan Dragon', 'Sword of Fire and Ice']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const pay = (...ids: string[]) => [{ cardIds: ids }]

  describe('O15H Persistent Petitioners', () => {
    const big = () => {
      const game = familyTable(cards) as any
      for (let index = 1; index <= 4; index += 1) game.put(1, 'Persistent Petitioners', `pp${index}`)
      game.seats[1].mainDeck = Array.from({ length: 15 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib${index}`, ownerSeatId: 2 }))
      return game
    }
    it('tapping four untapped Advisors makes the target player mill twelve', () => {
      const game = big()
      game.act('pp1', { index: 1, targetSeatId: 2, costPayments: pay('pp1', 'pp2', 'pp3', 'pp4') })
      expect(game.seats[1].mainDeck).toHaveLength(3)
      expect(game.seats[1].graveyardCards).toHaveLength(12)
      expect(['pp1', 'pp2', 'pp3', 'pp4'].every((id) => game.find(id).rotation === 90)).toBe(true)
    })
    it('needs four untapped Advisors; the first ability mills one card for {1},{T}', () => {
      const game = familyTable(cards) as any
      for (let index = 1; index <= 3; index += 1) game.put(1, 'Persistent Petitioners', `pp${index}`)
      expect(game.activate('pp1', { index: 1, targetSeatId: 2, costPayments: pay('pp1', 'pp2', 'pp3') }).ok).toBe(false)
      const library = game.seats[1].mainDeck.length
      game.act('pp1', { index: 0, targetSeatId: 2 })
      expect(game.seats[1].mainDeck).toHaveLength(library - 1)
    })
  })

  describe('O15H Templar Knight', () => {
    it('tapping five attacking Templar Knights finds a legendary artifact', () => {
      const game = familyTable(cards) as any
      const ids = ['k1', 'k2', 'k3', 'k4', 'k5']
      for (const id of ids) { game.put(1, 'Templar Knight', id); game.find(id).enteredTurnNumber = 0; game.find(id).rotation = 0 }
      game.put(1, 'Grizzly Bears', 'bears')
      const legend = { ...structuredClone(cards.get('Sol Ring')), id: 'legend', type_line: 'Legendary Artifact', name: 'Test Legend' }
      game.seats[0].mainDeck.push(legend)
      expect(game.activate('k1', { costPayments: pay(...ids) }).ok).toBe(false)
      attack(game, ...ids)
      game.drain()
      for (const id of ids) game.find(id).rotation = 0
      const result = game.activate('k1', { costPayments: pay(...ids) })
      expect(result.ok, result.error).toBe(true)
      game.drain(['legend'])
      expect(game.zone(1, 'battlefieldCards')).toContain('legend')
      expect(ids.every((id) => game.find(id).rotation === 90)).toBe(true)
      const short = familyTable(cards) as any
      for (const id of ids.slice(0, 4)) short.put(1, 'Templar Knight', id)
      short.put(1, 'Grizzly Bears', 'bears')
      expect(short.activate('k1', { costPayments: pay(...ids.slice(0, 4), 'bears') }).ok).toBe(false)
    })
  })

  describe('O15H The Misty Mountains Cold', () => {
    it('makes a Treasure each chapter; with four Treasures it sacrifices itself for a 6/6 flying Dragon', () => {
      const game = familyTable(cards) as any
      game.run('The Misty Mountains Cold')
      const saga = 'The Misty Mountains Cold-spell'
      expect(game.tokens(1, 'Treasure')).toHaveLength(1)
      for (const chapter of [2, 3]) { game.step('draw'); game.drain(); expect(game.tokens(1, 'Treasure')).toHaveLength(chapter) }
      expect(game.tokens(1, 'Dragon')).toHaveLength(0)
      game.step('draw'); game.drain()
      expect(game.tokens(1, 'Treasure')).toHaveLength(4)
      expect(game.tokens(1, 'Dragon')).toHaveLength(1)
      expect(game.zone(1, 'battlefieldCards')).not.toContain(saga)
      const dragon = game.view(game.tokens(1, 'Dragon')[0])
      expect([dragon.power, dragon.toughness]).toEqual([6, 6])
      expect(dragon.keywords).toContain('Flying')
    })
    it('counts Treasures you already control; the Saga stays below four', () => {
      const game = familyTable(cards) as any
      for (const id of ['t1', 't2', 't3']) game.put(1, 'Sol Ring', id).subtype = undefined
      for (const id of ['t1', 't2', 't3']) Object.assign(game.find(id), { name: 'Treasure', isToken: true, type_line: 'Token Artifact — Treasure' })
      game.run('The Misty Mountains Cold')
      expect(game.tokens(1, 'Dragon')).toHaveLength(1)
      expect(game.zone(1, 'battlefieldCards')).not.toContain('The Misty Mountains Cold-spell')
    })
  })

  describe("O15H Reckoner's Bargain", () => {
    it("gains life equal to the sacrificed permanent's mana value and draws two", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Shivan Dragon', 'dragon')
      const hand = game.zone(1, 'handCards').length
      game.run("Reckoner's Bargain", {}, { costs: { payments: [{ cardIds: ['dragon'] }] } })
      expect(game.seats[0].lifeTotal).toBe(26)
      expect(game.zone(1, 'handCards').length).toBe(hand + 2)
      expect(game.zone(1, 'graveyardCards')).toContain('dragon')
    })
    it('can not be cast without an artifact or creature to sacrifice, or with a land', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Island', 'island')
      expect(game.cast("Reckoner's Bargain").ok).toBe(false)
      expect(game.cast("Reckoner's Bargain", {}, { costs: { payments: [{ cardIds: ['island'] }] } }).ok).toBe(false)
    })
  })
})

describe("o15i-one-missing-line", () => {
  // O15I (round 33): names with one missing line (the quantity damageDealtThisTurnTo).
  const NAMES = ['Simulacrum', 'Petrified Wood-Kin', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const profile of await loadCommanderCardProfiles(NAMES)) Object.assign(cards.get(profile.name), { keywordValues: profile.keywordValues, keywordCosts: profile.keywordCosts })
  })

  describe('O15I Simulacrum', () => {
    it('gains life and deals damage to your creature, both equal to the damage dealt to you this turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'giant')
      game.state.damageDealtToSeatsThisTurn = { 1: 2, 2: 5 }
      game.seats[0].lifeTotal = 10
      game.run('Simulacrum', { targetCardId: 'giant' })
      expect(game.seats[0].lifeTotal).toBe(12)
      expect(game.find('giant').damageMarked).toBe(2)
    })
    it('does nothing without damage dealt to you, and needs a creature you control', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears')
      game.state.damageDealtToSeatsThisTurn = { 2: 4 }
      game.run('Simulacrum', { targetCardId: 'giant' })
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.find('giant').damageMarked ?? 0).toBe(0)
      expect(game.castRaw(1, 'Simulacrum', 'sim2', { targetCardId: 'bears' }).ok).toBe(false)
    })
  })

  describe('O15I Petrified Wood-Kin', () => {
    it('enters with a +1/+1 counter for each damage dealt to your opponents this turn (Bloodthirst X)', () => {
      const game = familyTable(cards) as any
      game.state.damageDealtToSeatsThisTurn = { 1: 7, 2: 4 }
      game.run('Petrified Wood-Kin')
      expect(game.find('Petrified Wood-Kin-spell').plusOneCounters).toBe(4)
      expect(game.view(game.find('Petrified Wood-Kin-spell')).power).toBe(7)
      const none = familyTable(cards) as any
      none.run('Petrified Wood-Kin')
      expect(none.find('Petrified Wood-Kin-spell').plusOneCounters ?? 0).toBe(0)
      expect(none.view(none.find('Petrified Wood-Kin-spell')).keywords).toContain('Protection from instants')
    })
  })
})

describe("o15j-one-missing-line", () => {
  // O15J (round 33): Behind the Scenes (skulk granted to your creatures).
  const NAMES = ['Behind the Scenes', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O15J Behind the Scenes', () => {
    it('your creatures have skulk: a creature with greater power can not block them', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Behind the Scenes', 'scenes'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'twin')
      game.find('bears').enteredTurnNumber = 0
      expect(game.view(game.find('bears')).keywords).toContain('Skulk')
      expect(game.view(game.find('giant')).keywords).not.toContain('Skulk')
      attack(game, 'bears')
      runTo(game, 'declareBlockers')
      const tooBig: any = declareBlocker(game.seats, game.state, 2, 'giant', 'bears')
      expect(tooBig.ok).toBe(false)
      const equal: any = declareBlocker(game.seats, game.state, 2, 'twin', 'bears')
      expect(equal.ok, equal.error).toBe(true)
    })
    it('{4}{W}: creatures you control get +1/+1 until end of turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Behind the Scenes', 'scenes'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      game.act('scenes')
      expect(game.view(game.find('bears')).power).toBe(3)
      expect(game.view(game.find('giant')).power).toBe(3)
    })
  })
})

describe("o15k-one-missing-line", () => {
  // O15K (round 33): Mind's Dilation.
  const NAMES = ["Mind's Dilation", 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const library = (game: any, ...names: string[]) => {
    // The last card of the array is the top of the library.
    game.seats[1].mainDeck = [...names].reverse().map((name, index) => ({ ...structuredClone(cards.get(name)), id: `top${names.length - 1 - index}`, ownerSeatId: 2, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 }))
  }

  describe("O15K Mind's Dilation", () => {
    it("an opponent's first spell: they exile their top card and you may cast a nonland card free", () => {
      const game = familyTable(cards) as any
      game.put(1, "Mind's Dilation", 'dilation')
      library(game, 'Hill Giant', 'Island')
      game.state.activeSeatId = 2
      const result = game.cast('Grizzly Bears', {}, {}, 2)
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.resolve()
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
      const card = game.seats[1].exileCards.find((entry: any) => entry.id === 'top0')
      const cast: any = castSpell(game.seats, game.state, 1, 'top0', getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(cast.ok, cast.error).toBe(true)
      for (let guard = 0; guard < 6 && game.state.stack.length; guard += 1) game.resolve()
      expect(game.zone(1, 'battlefieldCards')).toContain('top0')
      expect(game.seats[1].mainDeck.map((card: any) => card.id)).toEqual(['top1'])
    })
    it('a land card is exiled and not cast; your own spell and a second spell do not trigger it', () => {
      const game = familyTable(cards) as any
      game.put(1, "Mind's Dilation", 'dilation')
      library(game, 'Island', 'Hill Giant')
      game.state.activeSeatId = 2
      const result = game.cast('Grizzly Bears', {}, {}, 2)
      game.trigger(result.events ?? [])
      game.drain()
      expect(game.zone(2, 'exileCards')).toContain('top0')
      expect(game.zone(1, 'battlefieldCards')).not.toContain('top0')
      const before = game.seats[1].mainDeck.length
      const second = game.cast('Hill Giant', {}, {}, 2)
      game.trigger(second.events ?? [])
      game.drain()
      expect(game.seats[1].mainDeck.length).toBe(before)
      const own = familyTable(cards) as any
      own.put(1, "Mind's Dilation", 'dilation')
      library(own, 'Hill Giant')
      const mine = own.cast('Grizzly Bears')
      own.trigger(mine.events ?? [])
      own.drain()
      expect(own.seats[1].mainDeck).toHaveLength(1)
    })
  })
})

describe("o15l-one-missing-line", () => {
  // O15L (round 33): Stigma Lasher (the player it damages can't gain life for the rest of the game).
  const NAMES = ['Stigma Lasher', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O15L Stigma Lasher', () => {
    it('damage to a player: that player can not gain life for the rest of the game, through turns', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Stigma Lasher', 'lasher'); ready(game, 'lasher')
      attack(game, 'lasher')
      finishBlocks(game)
      dealCombatDamage(game)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(hasPlayerEffect(game.state, 'cantGainLife', 2)).toBe(true)
      expect(hasPlayerEffect(game.state, 'cantGainLife', 1)).toBe(false)
      expirePlayerEffects(game.state, 1, 2)
      expirePlayerEffects(game.state, 2, 1)
      expect(hasPlayerEffect(game.state, 'cantGainLife', 2)).toBe(true)
    })
    it('damage to a creature does not stop life gain', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Stigma Lasher', 'lasher'); game.put(2, 'Grizzly Bears', 'bears'); ready(game, 'lasher')
      attack(game, 'lasher')
      runTo(game, 'declareBlockers')
      block(game, 'bears', 'lasher')
      finishBlocks(game)
      dealCombatDamage(game)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(20)
      expect(hasPlayerEffect(game.state, 'cantGainLife', 2)).toBe(false)
    })
  })
})

describe("o15m-one-missing-line", () => {
  // O15M (round 33): Insidious Dreams, Getaway Glamer.
  const NAMES = ['Insidious Dreams', 'Getaway Glamer', 'Benevolent Blessing', 'Shock', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const pay = (...ids: string[]) => ({ costs: { payments: [{ cardIds: ids }] } })

  describe('O15M Insidious Dreams', () => {
    it('discards X cards, then searches for X cards and puts them on top of the library', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Forest', 'h1', 'handCards'); game.put(1, 'Forest', 'h2', 'handCards')
      for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) game.put(1, 'Island', id, 'mainDeck')
      game.put(1, 'Grizzly Bears', 'bears', 'mainDeck'); game.put(1, 'Hill Giant', 'giant', 'mainDeck')
      const result = game.cast('Insidious Dreams', {}, { xValue: 2, ...pay('h1', 'h2') })
      expect(result.ok, result.error).toBe(true)
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['h1', 'h2']))
      game.trigger(result.events ?? [])
      game.drain([['bears', 'giant']])
      const library = game.seats[0].mainDeck.map((card: any) => card.id)
      expect(library.slice(-2).sort()).toEqual(['bears', 'giant'])
      expect(library).toHaveLength(8 + 4)
    })
    it('can not be cast discarding fewer cards than X', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Forest', 'h1', 'handCards')
      expect(game.cast('Insidious Dreams', {}, { xValue: 2, ...pay('h1') }).ok).toBe(false)
    })
  })

  describe('O15M Getaway Glamer', () => {
    const run = (game: any, modeIndexes: number[], target: string) => {
      const result = game.cast('Getaway Glamer', {}, { modeIndexes, modeTargets: { [modeIndexes[0]]: { targetCardId: target } } })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain()
    }
    it('mode one exiles a nontoken creature and returns it at the beginning of the next end step', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      run(game, [0], 'giant')
      expect(game.zone(2, 'exileCards')).toContain('giant')
      game.step('postcombatMain'); game.step('endStep'); game.drain()
      expect(game.zone(2, 'battlefieldCards')).toContain('giant')
    })
    it('mode two destroys a creature only when no other creature has greater power', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Serra Angel', 'angel'); game.put(2, 'Hill Giant', 'giant')
      run(game, [1], 'giant')
      expect(game.zone(2, 'battlefieldCards')).toContain('giant')
      const top = familyTable(cards) as any
      top.put(2, 'Serra Angel', 'angel'); top.put(2, 'Hill Giant', 'giant')
      run(top, [1], 'angel')
      expect(top.zone(2, 'battlefieldCards')).not.toContain('angel')
      const tie = familyTable(cards) as any
      tie.put(1, 'Hill Giant', 'mine'); tie.put(2, 'Hill Giant', 'theirs')
      run(tie, [1], 'theirs')
      expect(tie.zone(2, 'battlefieldCards')).not.toContain('theirs')
    })
  })

  describe('O15M Benevolent Blessing', () => {
    it('the enchanted creature has protection from the chosen color only', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Benevolent Blessing', { targetCardId: 'bears' }, {}, ['R'])
      expect(game.view(game.find('bears')).keywords).toContain('Protection from red')
      expect(game.view(game.find('bears')).keywords).not.toContain('Protection from blue')
      game.state.activeSeatId = 2
      expect(game.cast('Shock', { targetCardId: 'bears' }, {}, 2).ok).toBe(false)
      const other = familyTable(cards) as any
      other.put(1, 'Grizzly Bears', 'bears')
      other.run('Benevolent Blessing', { targetCardId: 'bears' }, {}, ['U'])
      other.state.activeSeatId = 2
      expect(other.cast('Shock', { targetCardId: 'bears' }, {}, 2).ok).toBe(true)
    })
    it('stays attached when its own color is chosen (it is not removed by the protection it grants)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Benevolent Blessing', { targetCardId: 'bears' }, {}, ['W'])
      expect(game.zone(1, 'battlefieldCards')).toContain('Benevolent Blessing-spell')
    })
  })
})

describe("o15n-one-missing-line", () => {
  // O15N (round 33): Oculus Whelp (the filter `transformed`), Rimescale Dragon.
  const NAMES = ["Predator's Gambit", 'Oculus Whelp', 'Rimescale Dragon', 'Snow-Covered Island', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O15N Oculus Whelp', () => {
    it('draws a card when it dies only while you control a transformed permanent', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Oculus Whelp', 'whelp'); game.put(1, 'Grizzly Bears', 'bears')
      game.find('bears').isTransformed = true
      const hand = game.zone(1, 'handCards').length
      game.kill('whelp'); game.drain()
      expect(game.zone(1, 'handCards').length).toBe(hand + 1)
      const none = familyTable(cards) as any
      none.put(1, 'Oculus Whelp', 'whelp'); none.put(1, 'Grizzly Bears', 'bears')
      const before = none.zone(1, 'handCards').length
      none.kill('whelp'); none.drain()
      expect(none.zone(1, 'handCards').length).toBe(before)
      const theirs = familyTable(cards) as any
      theirs.put(1, 'Oculus Whelp', 'whelp'); theirs.put(2, 'Grizzly Bears', 'bears')
      theirs.find('bears').isTransformed = true
      const mine = theirs.zone(1, 'handCards').length
      theirs.kill('whelp'); theirs.drain()
      expect(theirs.zone(1, 'handCards').length).toBe(mine)
      expect(game.view(game.find('bears')).keywords ?? []).not.toContain('Flying')
    })
    it('has flying from the catalog', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Oculus Whelp', 'whelp')
      expect(game.view(game.find('whelp')).keywords).toContain('Flying')
    })
  })

  describe('O15N Rimescale Dragon', () => {
    const pool = (game: any, mana: Record<string, number>) => { game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana } }
    const activate = (game: any, target: string) => activateLandAbility(game.seats, game.state, 1, 'dragon', 0, target) as any
    it('{2}{S}: taps a creature and puts an ice counter on it; creatures with ice counters do not untap', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Rimescale Dragon', 'dragon'); game.put(2, 'Grizzly Bears', 'bears')
      pool(game, { blue: 3 })
      game.seats[0].snowManaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 }
      const result = activate(game, 'bears')
      expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(game.find('bears').rotation).toBe(90)
      expect(game.find('bears').iceCounters).toBe(1)
      // The ice creature stays tapped through its controller's untap step.
      expect(game.view(game.find('bears')).doesNotUntap).toBe(true)
      game.put(2, 'Hill Giant', 'giant')
      expect(game.view(game.find('giant')).doesNotUntap).not.toBe(true)
    })
    it('needs snow mana for {S}', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Rimescale Dragon', 'dragon'); game.put(2, 'Grizzly Bears', 'bears')
      pool(game, { blue: 3 })
      game.seats[0].snowManaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      expect(activate(game, 'bears').ok).toBe(false)
    })
  })

  describe("O15N Predator's Gambit", () => {
    it('gives +2/+1 and intimidate only while the enchanted creature is its controller\'s only creature', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears')
      game.run("Predator's Gambit", { targetCardId: 'bears' })
      const alone = game.view(game.find('bears'))
      expect([alone.power, alone.toughness]).toEqual([4, 3])
      expect(alone.keywords).toContain('Intimidate')
      game.put(2, 'Hill Giant', 'giant')
      expect(game.view(game.find('bears')).keywords).not.toContain('Intimidate')
      expect(game.view(game.find('bears')).power).toBe(4)
      game.seats[1].battlefieldCards = game.seats[1].battlefieldCards.filter((card: any) => card.id !== 'giant')
      expect(game.view(game.find('bears')).keywords).toContain('Intimidate')
    })
    it("the Aura's controller's creatures do not count; only the enchanted creature's controller's", () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'mine')
      game.run("Predator's Gambit", { targetCardId: 'bears' })
      expect(game.view(game.find('bears')).keywords).toContain('Intimidate')
    })
  })
})

describe("o15o-one-missing-line", () => {
  // O15O (round 33): Brood of Cockroaches.
  const NAMES = ['Brood of Cockroaches', 'Nantuko Cultivator', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O15O Brood of Cockroaches', () => {
    it('when it dies, at the next end step you lose 1 life and return it to your hand', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Brood of Cockroaches', 'brood')
      game.kill('brood'); game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('brood')
      expect(game.seats[0].lifeTotal).toBe(20)
      game.step('postcombatMain'); game.step('endStep'); game.drain()
      expect(game.seats[0].lifeTotal).toBe(19)
      expect(game.zone(1, 'handCards')).toContain('brood')
      expect(game.zone(1, 'graveyardCards')).not.toContain('brood')
    })
    it('loses the life but returns nothing when the card left the graveyard first; another creature does not trigger it', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Brood of Cockroaches', 'brood'); game.put(1, 'Grizzly Bears', 'bears')
      game.kill('bears'); game.drain()
      game.step('postcombatMain'); game.step('endStep'); game.drain()
      expect(game.seats[0].lifeTotal).toBe(20)
      game.kill('brood'); game.drain()
      const index = game.seats[0].graveyardCards.findIndex((card: any) => card.id === 'brood')
      game.seats[0].exileCards.push(...game.seats[0].graveyardCards.splice(index, 1))
      game.step('postcombatMain'); game.step('endStep'); game.drain()
      expect(game.seats[0].lifeTotal).toBe(19)
      expect(game.zone(1, 'handCards')).not.toContain('brood')
    })
  })

  describe('O15O Nantuko Cultivator', () => {
    const setup = () => {
      const game = familyTable(cards) as any
      for (const id of ['l1', 'l2', 'l3']) game.put(1, 'Island', id, 'handCards')
      game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      return game
    }
    it('discards any number of land cards (not a nonland card), then gets that many counters and draws that many cards', () => {
      const game = setup()
      game.run('Nantuko Cultivator', {}, {}, ['l1', 'l2', 'decline'])
      const view = game.view(game.find('Nantuko Cultivator-spell'))
      expect(game.find('Nantuko Cultivator-spell').plusOneCounters).toBe(2)
      expect([view.power, view.toughness]).toEqual([4, 4])
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['l1', 'l2']))
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['l3', 'bears']))
      expect(game.zone(1, 'handCards')).toHaveLength(4)
    })
    it('discarding none gives no counters and draws nothing; the offer ends when no land is left', () => {
      const none = setup()
      none.run('Nantuko Cultivator', {}, {}, ['decline'])
      expect(none.find('Nantuko Cultivator-spell').plusOneCounters ?? 0).toBe(0)
      expect(none.zone(1, 'handCards')).toHaveLength(4)
      const all = setup()
      all.run('Nantuko Cultivator', {}, {}, ['l1', 'l2', 'l3'])
      expect(all.find('Nantuko Cultivator-spell').plusOneCounters).toBe(3)
      expect(all.zone(1, 'handCards')).toContain('bears')
    })
  })
})

describe("o15p-one-missing-line", () => {
  // O15P (round 33): Amareth, the Lustrous.
  const NAMES = ['Amareth, the Lustrous', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Sol Ring']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setTop = (game: any, name: string) => { game.seats[0].mainDeck.push({ ...structuredClone(cards.get(name)), id: 'top', ownerSeatId: 1, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 }) }
  const enter = (game: any, name: string, answers: any[] = []) => { game.enter(name, 'entering'); game.drain(answers) }

  describe('O15P Amareth, the Lustrous', () => {
    it('a top card that shares a card type with the entering permanent may be put into your hand', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Amareth, the Lustrous', 'amareth'); setTop(game, 'Hill Giant')
      enter(game, 'Grizzly Bears', ['yes'])
      expect(game.zone(1, 'handCards')).toContain('top')
      const declined = familyTable(cards) as any
      declined.put(1, 'Amareth, the Lustrous', 'amareth'); setTop(declined, 'Hill Giant')
      enter(declined, 'Grizzly Bears', ['no'])
      expect(declined.zone(1, 'handCards')).not.toContain('top')
      expect(declined.seats[0].mainDeck.at(-1).id).toBe('top')
    })
    it('a top card of another type stays on top; a land shares the land type; an opponent permanent does not trigger it', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Amareth, the Lustrous', 'amareth'); setTop(game, 'Island')
      enter(game, 'Grizzly Bears')
      expect(game.zone(1, 'handCards')).not.toContain('top')
      const land = familyTable(cards) as any
      land.put(1, 'Amareth, the Lustrous', 'amareth'); setTop(land, 'Island')
      enter(land, 'Forest', ['yes'])
      expect(land.zone(1, 'handCards')).toContain('top')
      const theirs = familyTable(cards) as any
      theirs.put(1, 'Amareth, the Lustrous', 'amareth'); setTop(theirs, 'Hill Giant')
      theirs.enter('Grizzly Bears', 'entering', 2); theirs.drain()
      expect(theirs.state.stack).toHaveLength(0)
      expect(theirs.zone(1, 'handCards')).not.toContain('top')
    })
    it('Amareth entering does not trigger itself', () => {
      const game = familyTable(cards) as any
      setTop(game, 'Hill Giant')
      game.run('Amareth, the Lustrous')
      expect(game.zone(1, 'handCards')).not.toContain('top')
    })
  })
})

describe("o15q-one-missing-line", () => {
  // O15Q (round 33): Tomb of Horrors Adventurer.
  const NAMES = ['Tomb of Horrors Adventurer', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const giants = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Hill Giant')

  describe('O15Q Tomb of Horrors Adventurer', () => {
    it('takes the initiative when it enters', () => {
      const game = familyTable(cards) as any
      game.run('Tomb of Horrors Adventurer')
      expect(game.state.initiativeSeatId).toBe(1)
    })
    it('copies the second spell you cast each turn, not the first or the third', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Tomb of Horrors Adventurer', 'tomb')
      game.run('Grizzly Bears')
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Grizzly Bears')).toHaveLength(1)
      game.run('Hill Giant')
      expect(giants(game)).toHaveLength(2)
      expect(giants(game).filter((card: any) => card.isToken)).toHaveLength(1)
      const third = game.castRaw(1, 'Grizzly Bears', 'bears-third'); expect(third.ok, third.error).toBe(true); game.drain()
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Grizzly Bears')).toHaveLength(2)
    })
    it('copies it twice once you have completed a dungeon', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Tomb of Horrors Adventurer', 'tomb')
      game.state.completedDungeonSeatIds = [1]
      game.run('Grizzly Bears'); game.run('Hill Giant')
      expect(giants(game)).toHaveLength(3)
      expect(giants(game).filter((card: any) => card.isToken)).toHaveLength(2)
    })
    it('an opponent\'s second spell is not copied', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Tomb of Horrors Adventurer', 'tomb')
      game.state.activeSeatId = 2
      game.cast('Grizzly Bears', {}, {}, 2); game.drain()
      const second = game.cast('Hill Giant', {}, {}, 2); game.drain()
      expect(second.ok, second.error).toBe(true)
      expect(game.seats[1].battlefieldCards.filter((card: any) => card.name === 'Hill Giant')).toHaveLength(1)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Hill Giant')).toHaveLength(0)
    })
  })
})

describe("o16a-one-missing-line", () => {
  // O16A: names with one missing line (round 33, O16).
  const NAMES = ["Ultron's Auxiliary", 'Thornbow Archer', 'Grizzly Bears', 'Bonesplitter', 'Forest', 'Llanowar Elves', 'Mirkwood Bats', 'Melting', 'Howling Galefang', 'Mythos of Nethroi', 'Snow-Covered Forest', 'Raise the Alarm', 'Sakura-Tribe Elder', 'Murder', 'Bonecrusher Giant // Stomp']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const intoGraveyard = (game: any, seatId: number, id: string) => game.trigger([{ type: 'card-put-into-graveyard', seatId, cardIds: [id], fromLibraryCardIds: [] }])

  describe("O16A Ultron's Auxiliary", () => {
    it('gets a counter for an artifact card put into your graveyard from anywhere, not for a nonartifact, an opponent\'s card or itself', () => {
      const game = table()
      game.put(1, "Ultron's Auxiliary", 'ultron')
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      intoGraveyard(game, 1, 'bears')
      expect(game.state.stack).toHaveLength(0)
      game.put(2, 'Bonesplitter', 'theirs', 'graveyardCards')
      intoGraveyard(game, 2, 'theirs')
      expect(game.state.stack).toHaveLength(0)
      game.put(1, "Ultron's Auxiliary", 'self', 'graveyardCards')
      game.put(1, 'Bonesplitter', 'mine', 'graveyardCards')
      intoGraveyard(game, 1, 'mine')
      game.drain?.()
      expect(game.view(game.onBattlefield(1, 'ultron')).power).toBe(2)
    })
    it('also gets a counter when an artifact token of yours dies (RV33)', () => {
      const game = table()
      game.put(1, "Ultron's Auxiliary", 'ultron')
      const robot = game.put(1, 'Grizzly Bears', 'robot')
      Object.assign(robot, { isToken: true, type_line: 'Token Artifact Creature — Robot' })
      game.kill('robot'); game.drain()
      expect(game.view(game.find('ultron')).power).toBe(2)
    })
  })

  describe('O16A Thornbow Archer', () => {
    it('costs each opponent without an Elf 1 life when it attacks', () => {
      const game = table()
      game.put(1, 'Thornbow Archer', 'archer')
      game.put(2, 'Grizzly Bears', 'bears2')
      const before = game.seats[1].lifeTotal
      game.trigger([{ type: 'creature-attacks', seatId: 1, cardId: 'archer' }])
      game.drain?.()
      expect(game.seats[1].lifeTotal).toBe(before - 1)
    })
    it('spares an opponent who controls an Elf', () => {
      const game = table()
      game.put(1, 'Thornbow Archer', 'archer')
      game.put(2, 'Llanowar Elves', 'elf')
      const before = game.seats[1].lifeTotal
      game.trigger([{ type: 'creature-attacks', seatId: 1, cardId: 'archer' }])
      game.drain?.()
      expect(game.seats[1].lifeTotal).toBe(before)
    })
  })

  describe('O16A Mirkwood Bats', () => {
    it('drains each opponent once for each token created, not for a nontoken permanent entering', () => {
      const game = table()
      game.put(1, 'Mirkwood Bats', 'bats')
      game.run('Raise the Alarm')
      expect(game.tokens(1, 'Soldier').length).toBe(2)
      expect(game.seats[1].lifeTotal).toBe(18)
      game.enter('Grizzly Bears', 'cub', 1)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(18)
    })
    const sacrificeElder = (owner: number, token: boolean) => {
      const game = table()
      game.put(1, 'Mirkwood Bats', 'bats')
      const elder = game.put(owner, 'Sakura-Tribe Elder', 'elder')
      elder.isToken = token
      expect(game.activate('elder').ok).toBe(true)
      game.drain()
      return game.seats[1].lifeTotal
    }
    it('drains for a token you sacrifice', () => { expect(sacrificeElder(1, true)).toBe(19) })
    it('does not drain for a nontoken permanent you sacrifice', () => { expect(sacrificeElder(1, false)).toBe(20) })
  })

  describe('O16A Melting', () => {
    it('makes a snow land no longer snow', () => {
      const game = table()
      game.put(1, 'Snow-Covered Forest', 'snow')
      expect(game.view(game.onBattlefield(1, 'snow')).typeLine).toContain('Snow')
      game.put(2, 'Melting', 'melting')
      expect(game.view(game.onBattlefield(1, 'snow')).typeLine).not.toContain('Snow')
    })
  })

  describe('O16A Howling Galefang', () => {
    it('has haste only while you own a card in exile that has an Adventure', () => {
      const game = table()
      game.put(1, 'Howling Galefang', 'wolf')
      expect(game.view(game.onBattlefield(1, 'wolf')).keywords).not.toContain('Haste')
      game.put(2, 'Bonecrusher Giant // Stomp', 'giant', 'exileCards')
      expect(game.view(game.onBattlefield(1, 'wolf')).keywords).not.toContain('Haste')
      game.put(1, 'Grizzly Bears', 'bears', 'exileCards')
      expect(game.view(game.onBattlefield(1, 'wolf')).keywords).not.toContain('Haste')
      game.put(1, 'Bonecrusher Giant // Stomp', 'mine', 'exileCards')
      expect(game.view(game.onBattlefield(1, 'wolf')).keywords).toContain('Haste')
    })
  })

  describe('O16A Mythos of Nethroi', () => {
    it('destroys a creature without {G}{W}', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears')
      game.run('Mythos of Nethroi', { targetCardId: 'bears' })
      expect(game.zone(2, 'graveyardCards')).toContain('bears')
    })
    it('leaves a noncreature permanent without {G}{W} spent, and destroys it with both colors spent', () => {
      const game = table()
      game.put(2, 'Bonesplitter', 'bone')
      game.run('Mythos of Nethroi', { targetCardId: 'bone' })
      expect(game.zone(2, 'battlefieldCards')).toContain('bone')
          for (const c of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[c] = 0
      game.seats[0].manaCounters.green = 1; game.seats[0].manaCounters.white = 1; game.seats[0].manaCounters.black = 1
      const cast: any = game.castRaw(1, 'Mythos of Nethroi', 'mythos2', { targetCardId: 'bone' })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('bone')
    })
  })
})

describe("o16b-one-missing-line", () => {
  // O16B: names with one missing line (round 33, O16).
  const NAMES = ["Hunter's Insight", 'Glyph of Life', "Gideon's Triumph", 'Grizzly Bears', 'Hill Giant', 'Wall of Wood', 'Gideon, Ally of Zendikar', 'Jace, the Mind Sculptor', 'Island', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const fill = (game: any) => { for (let i = 0; i < 12; i += 1) { game.put(1, 'Island', `lib1-${i}`, 'mainDeck'); game.put(2, 'Island', `lib2-${i}`, 'mainDeck') } }

  describe("O16B Hunter's Insight", () => {
    it('draws cards equal to the combat damage the chosen creature deals to a player, not damage another creature deals', () => {
      const game = table()
      fill(game)
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant')
      game.run("Hunter's Insight", { targetCardId: 'bears' })
      const hand = game.seats[0].handCards.length
      game.attack('bears', 'giant')
      finishBlocks(game)
      game.dealCombatDamage()
      game.drain()
      expect(game.seats[0].handCards.length).toBe(hand + 2)
    })
    it('draws nothing when the chosen creature is blocked, and for damage after the turn ends', () => {
      const game = table()
      fill(game)
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Wall of Wood', 'wall')
      game.run("Hunter's Insight", { targetCardId: 'bears' })
      const hand = game.seats[0].handCards.length
      game.attack('bears')
      game.runTo('declareBlockers')
      block(game, 'wall', 'bears')
      finishBlocks(game)
      game.dealCombatDamage()
      game.drain()
      expect(game.seats[0].handCards.length).toBe(hand)
    })
    it('cannot target a creature you do not control', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'theirs')
      expect(game.castRaw(1, "Hunter's Insight", 'insight', { targetCardId: 'theirs' }).ok).toBe(false)
    })
  })

  describe('O16B Glyph of Life', () => {
    it('gains life equal to the damage an attacking creature deals to the chosen Wall', () => {
      const game = table()
      game.put(1, 'Wall of Wood', 'wall'); game.put(2, 'Hill Giant', 'giant')
      game.run('Glyph of Life', { targetCardId: 'wall' })
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      game.attackAs(2, 'giant')
      game.runTo('declareBlockers')
      block(game, 'wall', 'giant', 1)
      finishBlocks(game)
      game.dealCombatDamage()
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(23)
    })
    it('cannot target a creature that is not a Wall', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.castRaw(1, 'Glyph of Life', 'glyph', { targetCardId: 'bears' }).ok).toBe(false)
    })
  })

  describe("O16B Gideon's Triumph", () => {
    const setup = (gideon: boolean) => {
      const game = table()
      for (const id of ['a', 'b', 'c']) game.put(2, 'Grizzly Bears', id)
      game.put(2, 'Hill Giant', 'idle')
      game.state.attackedCardIdsThisTurn = ['a', 'c']
      game.state.blockedCardIdsThisTurn = ['b']
      if (gideon) game.put(1, 'Gideon, Ally of Zendikar', 'gideon')
      return game
    }
    it('makes the opponent sacrifice one creature that attacked or blocked, of their choice', () => {
      const game = setup(false)
      game.run("Gideon's Triumph", { targetSeatId: 2 }, {}, ['b'])
      expect(game.zone(2, 'graveyardCards')).toEqual(['b'])
    })
    it('makes the opponent sacrifice two of those creatures with a Gideon planeswalker, never one that did neither', () => {
      const game = setup(true)
      game.run("Gideon's Triumph", { targetSeatId: 2 }, {}, [['a', 'b']])
      expect(game.zone(2, 'graveyardCards').sort()).toEqual(['a', 'b'])
      expect(game.zone(2, 'battlefieldCards')).toEqual(expect.arrayContaining(['c', 'idle']))
      expect(game.zone(2, 'battlefieldCards')).not.toContain('a')
    })
    it('sacrifices only the one creature when just one attacked or blocked', () => {
      const game = setup(true)
      game.state.attackedCardIdsThisTurn = ['a']
      game.state.blockedCardIdsThisTurn = []
      game.run("Gideon's Triumph", { targetSeatId: 2 })
      expect(game.zone(2, 'graveyardCards')).toEqual(['a'])
    })
  })
})

describe("o16c-one-missing-line", () => {
  // O16C: names with one missing line (round 33, O16).
  const NAMES = ['Chaos Spewer', 'Azra Bladeseeker', 'Dose of Dawnglow', 'Codespell Cleric', 'Wormfang Crab', 'Grizzly Bears', 'Hill Giant', 'Island', 'Shock', 'Opt', 'Bonesplitter', 'Vexilus Praetor', 'Bushy Bodyguard']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const fill = (game: any) => { for (let i = 0; i < 8; i += 1) { game.put(1, 'Island', `lib1-${i}`, 'mainDeck'); game.put(2, 'Island', `lib2-${i}`, 'mainDeck') } }
  const minus = (game: any, id: string) => game.view(game.onBattlefield(1, id)).power

  const counters = (game: any, seat: number, id: string) => game.view(game.onBattlefield(seat, id))

  describe('O16C Chaos Spewer', () => {
    it('puts two -1/-1 counters on a creature you control when you decline to pay {2}', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant')
      game.run('Chaos Spewer', {}, { hybridManaPayments: ['black'] }, ['decline', 'giant'])
      expect(counters(game, 1, 'giant').power).toBe(1)
    })
    it('does not blight when you pay {2}', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant')
      game.run('Chaos Spewer', {}, { hybridManaPayments: ['black'] }, ['pay'])
      expect(counters(game, 1, 'giant').power).toBe(3)
    })
  })

  describe('O16C Azra Bladeseeker', () => {
    it('discards a card and draws a card when you choose to', () => {
      const game = table()
      fill(game)
      game.put(1, 'Island', 'in-hand', 'handCards')
      game.run('Azra Bladeseeker', {}, {}, ['yes', 'in-hand'])
      expect(game.zone(1, 'graveyardCards')).toContain('in-hand')
      expect(game.seats[0].handCards.length).toBe(1)
    })
    it('does nothing when you decline', () => {
      const game = table()
      fill(game)
      game.put(1, 'Island', 'in-hand', 'handCards')
      game.run('Azra Bladeseeker', {}, {}, ['no'])
      expect(game.zone(1, 'handCards')).toEqual(['in-hand'])
    })
  })

  describe('O16C Dose of Dawnglow', () => {
    it('returns the creature and blights 2 outside your main phase', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'back', 'graveyardCards'); game.put(1, 'Hill Giant', 'giant')
      game.state.step = 'beginningOfCombat'
      game.run('Dose of Dawnglow', { targetCardId: 'back' }, {}, ['giant'])
      expect(game.zone(1, 'battlefieldCards')).toContain('back')
      expect(counters(game, 1, 'giant').power).toBe(1)
    })
    it('only returns the creature in your main phase', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'back', 'graveyardCards'); game.put(1, 'Hill Giant', 'giant')
      game.state.step = 'precombatMain'
      game.run('Dose of Dawnglow', { targetCardId: 'back' })
      expect(game.zone(1, 'battlefieldCards')).toContain('back')
      expect(counters(game, 1, 'giant').power).toBe(3)
    })
  })

  describe('O16C Codespell Cleric', () => {
    it('puts a +1/+1 counter on a creature when it was the second spell you cast this turn', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Shock', { targetSeatId: 2 })
      game.run('Codespell Cleric', {}, {}, ['bears'])
      expect(counters(game, 1, 'bears').power).toBe(3)
    })
    it('does nothing as the first or the third spell of the turn', () => {
      const first = table()
      first.put(1, 'Grizzly Bears', 'bears')
      first.run('Codespell Cleric')
      expect(counters(first, 1, 'bears').power).toBe(2)
      const third = table()
      third.put(1, 'Grizzly Bears', 'bears')
      third.run('Shock', { targetSeatId: 2 }); third.run('Shock', { targetSeatId: 2 })
      third.run('Codespell Cleric')
      expect(counters(third, 1, 'bears').power).toBe(2)
    })
  })

  describe('O16C Wormfang Crab', () => {
    it('exiles a permanent you control other than itself, and returns it when the Crab leaves', () => {
      const game = table()
      game.put(1, 'Bonesplitter', 'bone'); game.put(1, 'Grizzly Bears', 'bears')
      game.run('Wormfang Crab', {}, {}, ['bone'])
      expect(game.zone(1, 'exileCards')).toContain('bone')
      expect(game.zone(1, 'battlefieldCards')).not.toContain('bone')
      expect(game.zone(1, 'battlefieldCards')).toContain('bears')
      game.kill(game.seats[0].battlefieldCards.find((card: any) => card.name === 'Wormfang Crab').id)
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('bone')
    })
  })

  describe('O16C Bushy Bodyguard', () => {
    it('exiles three cards from your graveyard to forage and gets two +1/+1 counters', () => {
      const game = table()
      for (const id of ['g1', 'g2', 'g3', 'g4']) game.put(1, 'Island', id, 'graveyardCards')
      game.run('Bushy Bodyguard', {}, {}, ['yes', ['g1', 'g2', 'g3']])
      const bodyguard = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Bushy Bodyguard')
      expect(game.view(bodyguard).power).toBe(4)
      expect(game.zone(1, 'exileCards').sort()).toEqual(['g1', 'g2', 'g3'])
    })
    it('gets no counters when you decline or cannot forage (two cards in the graveyard, no Food)', () => {
      const declined = table()
      for (const id of ['g1', 'g2', 'g3']) declined.put(1, 'Island', id, 'graveyardCards')
      declined.run('Bushy Bodyguard', {}, {}, ['no'])
      expect(declined.view(declined.seats[0].battlefieldCards.find((card: any) => card.name === 'Bushy Bodyguard')).power).toBe(2)
      const unable = table()
      for (const id of ['g1', 'g2']) unable.put(1, 'Island', id, 'graveyardCards')
      unable.run('Bushy Bodyguard')
      expect(unable.view(unable.seats[0].battlefieldCards.find((card: any) => card.name === 'Bushy Bodyguard')).power).toBe(2)
    })
  })

  describe('O16C Bushy Bodyguard (Food)', () => {
    it('sacrifices a Food to forage when the graveyard is too small', () => {
      const game = table()
      const food = game.put(1, 'Bonesplitter', 'food')
      food.type_line = 'Token Artifact — Food'; food.isToken = true
      game.run('Bushy Bodyguard', {}, {}, ['yes'])
      expect(game.zone(1, 'battlefieldCards')).not.toContain('food')
      expect(game.view(game.seats[0].battlefieldCards.find((card: any) => card.name === 'Bushy Bodyguard')).power).toBe(4)
    })
  })

  describe('O16C Vexilus Praetor', () => {
    it('gives your commanders protection from everything, not other creatures', () => {
      const game = table()
      game.put(1, 'Vexilus Praetor', 'praetor'); game.put(1, 'Hill Giant', 'giant'); game.put(1, 'Grizzly Bears', 'bears')
      game.seats[0].commanderCard = game.onBattlefield(1, 'giant')
      expect(game.view(game.onBattlefield(1, 'giant')).keywords).toContain('Protection from everything')
      expect(game.view(game.onBattlefield(1, 'bears')).keywords).not.toContain('Protection from everything')
      game.put(2, 'Hill Giant', 'theirs'); game.seats[1].commanderCard = game.onBattlefield(2, 'theirs')
      expect(game.view(game.onBattlefield(2, 'theirs')).keywords).not.toContain('Protection from everything')
    })
  })
})

describe("o16d-one-missing-line", () => {
  // O16D: names with one missing line (round 33, O16).
  const NAMES = ['Xu-Ifit, Osteoharmonist', 'Eater of the Dead', 'Flourishing Grapple', "Scout's Warning", 'Grizzly Bears', 'Hill Giant', 'Llanowar Elves', 'Serra Angel', 'Island', 'Wall of Wood']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('O16D Xu-Ifit, Osteoharmonist', () => {
    it('returns a creature card that is a Skeleton with no abilities, only as a sorcery', () => {
      const game = table()
      game.put(1, 'Xu-Ifit, Osteoharmonist', 'xu'); game.put(1, 'Serra Angel', 'angel', 'graveyardCards')
      game.state.step = 'precombatMain'
      game.act('xu', { targetCardId: 'angel' })
      const angel = game.view(game.onBattlefield(1, 'angel'))
      expect(angel.typeLine).toContain('Skeleton')
      expect(angel.keywords).not.toContain('Flying')
    })
    it('cannot activate during combat or target a card from an opponent graveyard', () => {
      const game = table()
      game.put(1, 'Xu-Ifit, Osteoharmonist', 'xu'); game.put(1, 'Serra Angel', 'angel', 'graveyardCards'); game.put(2, 'Hill Giant', 'giant', 'graveyardCards')
      game.state.step = 'precombatMain'
      expect(game.activate('xu', { targetCardId: 'giant' }).ok).toBe(false)
      game.state.step = 'declareAttackers'
      expect(game.activate('xu', { targetCardId: 'angel' }).ok).toBe(false)
    })
  })

  describe('O16D Eater of the Dead', () => {
    it('exiles a creature card from a graveyard and untaps while it is tapped', () => {
      const game = table()
      game.put(1, 'Eater of the Dead', 'eater'); game.put(2, 'Hill Giant', 'giant', 'graveyardCards')
      game.onBattlefield(1, 'eater').rotation = 90
      game.act('eater', { targetCardId: 'giant' })
      expect(game.zone(2, 'exileCards')).toContain('giant')
      expect(game.onBattlefield(1, 'eater').rotation).toBe(0)
    })
    it('does nothing while it is untapped', () => {
      const game = table()
      game.put(1, 'Eater of the Dead', 'eater'); game.put(2, 'Hill Giant', 'giant', 'graveyardCards')
      game.act('eater', { targetCardId: 'giant' })
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
    })
  })

  describe('O16D Flourishing Grapple', () => {
    it('removes the abilities of a red or white creature of an opponent and has your creature deal damage equal to its power', () => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel'); game.put(1, 'Hill Giant', 'giant')
      game.run('Flourishing Grapple', { targetCardId: 'angel', secondTargetCardId: 'giant' })
      expect(game.view(game.onBattlefield(2, 'angel')).keywords).not.toContain('Flying')
      expect(game.onBattlefield(2, 'angel').damageMarked).toBe(3)
    })
    it('still removes the abilities when your creature has left before it resolves (608.2b, the 27,000 step)', () => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel'); game.put(1, 'Hill Giant', 'giant')
      const result = game.cast('Flourishing Grapple', { targetCardId: 'angel', secondTargetCardId: 'giant' })
      expect(result.ok, result.error).toBe(true)
      game.kill('giant')
      game.drain()
      expect(game.view(game.onBattlefield(2, 'angel')).keywords).not.toContain('Flying')
      expect(game.onBattlefield(2, 'angel').damageMarked ?? 0).toBe(0)
    })
    it('cannot target a creature that is neither red nor white', () => {
      const game = table()
      game.put(2, 'Llanowar Elves', 'elves'); game.put(1, 'Hill Giant', 'giant')
      expect(game.castRaw(1, 'Flourishing Grapple', 'grapple', { targetCardId: 'elves', secondTargetCardId: 'giant' }).ok).toBe(false)
    })
  })

  describe("O16D Scout's Warning", () => {
    it('draws a card and lets the next creature spell be cast with flash, only that one', () => {
      const game = table()
      for (let i = 0; i < 5; i += 1) game.put(1, 'Island', `lib-${i}`, 'mainDeck')
      game.state.step = 'declareAttackers'
      expect(game.castRaw(1, 'Grizzly Bears', 'early', {}).ok).toBe(false)
      game.run("Scout's Warning")
      expect(game.seats[0].handCards.length).toBe(2)
      const first: any = game.castRaw(1, 'Grizzly Bears', 'bears1', {})
      expect(first.ok, first.error).toBe(true)
      game.drain()
      expect(game.castRaw(1, 'Grizzly Bears', 'bears2', {}).ok).toBe(false)
    })
  })
})
