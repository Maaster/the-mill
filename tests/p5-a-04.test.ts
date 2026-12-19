// Consolidated test suite (26 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { playBasicLand } from '../server/rules-mana.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { browserCast, blinkPermanentForTest } from './support/table-helpers'
import { block, finishBlocks, ready } from './support/combat-table'
import { declareBlocker } from '../server/combat-rules.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { clientCastOptions, clientCastTargets, findCastCard } from '../server/rules-casting/client-cast.mjs'
import { castSpell as __imp_castSpell_1, activateLandAbility } from '../server/rules-engine.mjs'
import { chooseTargetGroup } from './support/target-group-sync'

describe("a16c-additional-landfall", () => {
  const NAMES = ['Ancient Greenwarden', 'Traveling Chocobo', 'Steppe Lynx', 'Forest', 'Soul Warden', 'Storm Crow', 'Grizzly Bears', 'Wind Drake']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const power = (game: any, id: string) => deriveCardCharacteristics(game.find(id), game.state.continuousEffects ?? [], game.seats, game.state).power
  const stackLibrary = (game: any, seat: number, names: [string, string][]) => {
    game.seats[seat - 1].mainDeck = names.map(([name, id]) => game.put(seat, name, id, 'exileCards'))
    game.seats[seat - 1].exileCards = []
  }
  const play = (game: any, cardId: string, sourceZone: string, seatId = 1) => {
    const played: any = playBasicLand(game.seats, game.state, seatId, cardId, { sourceZone } as any)
    expect(played.ok, played.error).toBe(true)
    // As server.mjs queueLandEntryTriggers: the land's entry and land-played events.
    const card = game.find(cardId)
    game.trigger([...(played.events ?? []), { type: 'permanent-entered', cardId, seatId, ownerSeatId: seatId, name: card.name, typeLine: card.type_line, sourceZone },
      { type: 'land-played', cardId, seatId, ownerSeatId: seatId, name: card.name, typeLine: card.type_line, sourceZone }])
    game.drain()
  }

  describe('A16C Ancient Greenwarden', () => {
    it('plays a land from your graveyard; a landfall ability triggers twice (Steppe Lynx: +4/+4)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ancient Greenwarden', 'warden')
      game.put(1, 'Steppe Lynx', 'lynx')
      game.put(1, 'Forest', 'dead-forest', 'graveyardCards')
      play(game, 'dead-forest', 'graveyard')
      expect(game.zone(1, 'battlefieldCards')).toContain('dead-forest')
      expect(power(game, 'lynx')).toBe(4)
    })

    it('a creature entering triggers once; without Greenwarden no graveyard land and one landfall trigger', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ancient Greenwarden', 'warden')
      game.put(1, 'Soul Warden', 'soul')
      game.enter('Grizzly Bears', 'bears')
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(21)

      const without = familyTable(cards) as any
      without.put(1, 'Steppe Lynx', 'lynx')
      without.put(1, 'Forest', 'dead-forest', 'graveyardCards')
      without.put(1, 'Forest', 'hand-forest', 'handCards')
      expect((playBasicLand(without.seats, without.state, 1, 'dead-forest', { sourceZone: 'graveyard' } as any) as any).ok).toBe(false)
      play(without, 'hand-forest', 'hand')
      expect(power(without, 'lynx')).toBe(2)
    })
  })

  describe('A16C Traveling Chocobo', () => {
    it('plays a land from the top of the library (a landfall trigger twice) and casts a Bird spell from there (Soul Warden twice)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Traveling Chocobo', 'chocobo')
      game.put(1, 'Steppe Lynx', 'lynx')
      game.put(1, 'Soul Warden', 'soul')
      stackLibrary(game, 1, [['Grizzly Bears', 'lib-0'], ['Storm Crow', 'crow'], ['Forest', 'top-forest']])
      play(game, 'top-forest', 'libraryTop')
      expect(power(game, 'lynx')).toBe(4)
      game.mana()
      const top = game.seats[0].mainDeck.find((card: any) => card.id === 'crow')
      const cast: any = castSpell(game.seats, game.state, 1, 'crow', getCardSpellDefinition(top), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'libraryTop' } as any)
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('crow')
      expect(game.seats[0].lifeTotal).toBe(22)
    })

    it('not a non-Bird spell from the top; a non-Bird creature entering triggers once; an opponent\'s Bird does not double', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Traveling Chocobo', 'chocobo')
      game.put(1, 'Soul Warden', 'soul')
      stackLibrary(game, 1, [['Forest', 'lib-0'], ['Grizzly Bears', 'bears']])
      const top = game.seats[0].mainDeck.find((card: any) => card.id === 'bears')
      expect((castSpell(game.seats, game.state, 1, 'bears', getCardSpellDefinition(top), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'libraryTop' } as any) as any).ok).toBe(false)
      game.enter('Grizzly Bears', 'other-bears')
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(21)
      game.enter('Wind Drake', 'their-drake', 2)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(22)
    })
  })
})

describe("a16d-mana-value-x-costs", () => {
  const NAMES = ["Nahiri's Sacrifice", 'Kozilek, the Great Distortion', 'Hill Giant', 'Grizzly Bears', 'Serra Angel', 'Ornithopter', 'Island', 'Sol Ring', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const pool = (game: any, seatId = 1) => Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number

  describe("A16D Nahiri's Sacrifice", () => {
    it('sacrifices a creature with mana value 4 (Hill Giant) for X=4 and divides 4 damage among two creatures (browser request)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Serra Angel', 'angel')
      game.put(1, "Nahiri's Sacrifice", 'nahiri', 'handCards')
      game.mana()
      const before = pool(game)
      const cast = browserCast(game, 1, 'nahiri', 'hand', { xValue: 4, targetCardIds: ['bears', 'angel'], divisions: [2, 2], costs: { payments: [{ cardIds: ['giant'] }] } })
      expect(cast.ok, cast.error).toBe(true)
      expect(before - pool(game)).toBe(2)
      expect(game.zone(1, 'graveyardCards')).toContain('giant')
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('bears')
      expect(game.find('angel').damageMarked).toBe(2)
    })

    it('an artifact pays too (Sol Ring: X=1); not a permanent with another mana value; not a land', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sol Ring', 'ring')
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(1, 'Island', 'island')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(1, "Nahiri's Sacrifice", 'nahiri', 'handCards')
      expect(browserCast(game, 1, 'nahiri', 'hand', { xValue: 3, targetCardIds: ['bears'], divisions: [3], costs: { payments: [{ cardIds: ['mine'] }] } }).ok).toBe(false)
      expect(browserCast(game, 1, 'nahiri', 'hand', { xValue: 0, targetCardIds: ['bears'], divisions: [0], costs: { payments: [{ cardIds: ['island'] }] } }).ok).toBe(false)
      expect(game.zone(1, 'battlefieldCards')).toEqual(expect.arrayContaining(['mine', 'island', 'ring']))
      const cast = browserCast(game, 1, 'nahiri', 'hand', { xValue: 1, targetCardIds: ['bears'], divisions: [1], costs: { payments: [{ cardIds: ['ring'] }] } })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('ring')
      expect(game.find('bears').damageMarked).toBe(1)
    })
  })

  describe('A16D Kozilek, the Great Distortion', () => {
    const library = (game: any, n: number) => { for (let i = 0; i < n; i += 1) game.put(1, 'Island', `lib-${i}`, 'mainDeck') }
    it('when cast with three other cards in hand, draws four (to seven); with seven, draws none', () => {
      const game = familyTable(cards) as any
      library(game, 10)
      for (const id of ['h1', 'h2', 'h3']) game.put(1, 'Island', id, 'handCards')
      game.put(1, 'Kozilek, the Great Distortion', 'kozilek', 'handCards')
      game.mana()
      const before = pool(game)
      const cast = browserCast(game, 1, 'kozilek', 'hand')
      expect(cast.ok, cast.error).toBe(true)
      expect(before - pool(game)).toBe(10)
      if (cast.events) game.trigger(cast.events)
      game.drain()
      expect(game.seats[0].handCards.length).toBe(7)
      expect(game.zone(1, 'battlefieldCards')).toContain('kozilek')

      const full = familyTable(cards) as any
      library(full, 10)
      for (let i = 0; i < 7; i += 1) full.put(1, 'Island', `h${i}`, 'handCards')
      full.put(1, 'Kozilek, the Great Distortion', 'kozilek', 'handCards')
      const fullCast = browserCast(full, 1, 'kozilek', 'hand')
      expect(fullCast.ok, fullCast.error).toBe(true)
      if (fullCast.events) full.trigger(fullCast.events)
      full.drain()
      expect(full.seats[0].handCards.length).toBe(7)
    })

    it('discard a card with mana value X: counters target spell with mana value X; not a card or spell of another mana value', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Kozilek, the Great Distortion', 'kozilek')
      game.put(1, 'Hill Giant', 'hand-giant', 'handCards')
      game.put(1, 'Grizzly Bears', 'hand-bears', 'handCards')
      game.put(1, 'Sol Ring', 'hand-ring', 'handCards')
      // The opponent's Lightning Bolt (mana value 1) at you.
      const cast = game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2)
      expect(cast.ok, cast.error).toBe(true)
      const stackId = game.state.stack.at(-1).id
      game.state.prioritySeatId = 1
      // A card with mana value 2 doesn't pay X=1; X=2 doesn't target a mana value 1 spell; no mana is paid.
      expect(game.activate('kozilek', { xValue: 1, targetStackObjectId: stackId, costPayments: [{ cardIds: ['hand-bears'] }] }).ok).toBe(false)
      expect(game.activate('kozilek', { xValue: 2, targetStackObjectId: stackId, costPayments: [{ cardIds: ['hand-bears'] }] }).ok).toBe(false)
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['hand-giant', 'hand-bears', 'hand-ring']))
      for (const seat of game.seats) for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = 0
      const counter = game.activate('kozilek', { xValue: 1, targetStackObjectId: stackId, costPayments: [{ cardIds: ['hand-ring'] }] })
      expect(counter.ok, counter.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('hand-ring')
      expect(game.zone(2, 'graveyardCards')).toContain('Lightning Bolt-spell')
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.state.stack.length).toBe(0)
    })
  })
})

describe("a16e-hinata", () => {
  const NAMES = ['Hinata, Dawn-Crowned', 'Phyrexian Purge', 'Shock', 'Grizzly Bears', 'Hill Giant', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const pool = (game: any, seatId = 1) => Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
  const paid = (game: any, seatId: number, id: string, extra: any) => {
    game.mana()
    game.state.activeSeatId = seatId
    const before = pool(game, seatId)
    const cast = browserCast(game, seatId, id, 'hand', extra)
    expect(cast.ok, cast.error).toBe(true)
    return before - pool(game, seatId)
  }

  describe('A16E Hinata, Dawn-Crowned', () => {
    it('your Phyrexian Purge with two targets costs {B}{R}, with one target {1}{B}{R}; your Shock {R} (generic only)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hinata, Dawn-Crowned', 'hinata')
      for (const id of ['a', 'b', 'c']) game.put(2, 'Grizzly Bears', id)
      game.put(1, 'Phyrexian Purge', 'purge', 'handCards')
      expect(paid(game, 1, 'purge', { targetCardIds: ['a', 'b'] })).toBe(2)
      game.drain()
      game.put(1, 'Phyrexian Purge', 'purge2', 'handCards')
      expect(paid(game, 1, 'purge2', { targetCardIds: ['c'] })).toBe(3)
      game.drain()
      game.put(1, 'Shock', 'shock', 'handCards')
      expect(paid(game, 1, 'shock', { targetSeatId: 2 })).toBe(1)
    })

    it("an opponent's Shock costs {1}{R}, their Purge with two targets {4}{B}{R}; a spell without targets is unchanged; without Hinata no change", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hinata, Dawn-Crowned', 'hinata')
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Serra Angel', 'angel')
      game.put(2, 'Shock', 'shock', 'handCards')
      expect(paid(game, 2, 'shock', { targetCardId: 'giant' })).toBe(2)
      game.drain()
      game.put(2, 'Phyrexian Purge', 'purge', 'handCards')
      expect(paid(game, 2, 'purge', { targetCardIds: ['giant', 'angel'] })).toBe(6)
      game.drain()
      game.put(2, 'Grizzly Bears', 'bears', 'handCards')
      expect(paid(game, 2, 'bears', {})).toBe(2)

      const plain = familyTable(cards) as any
      plain.put(1, 'Hill Giant', 'giant')
      plain.put(2, 'Shock', 'shock', 'handCards')
      expect(paid(plain, 2, 'shock', { targetCardId: 'giant' })).toBe(1)
    })
  })
})

describe("a16f-cavalry-master", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Cavalry Master', "Suq'Ata Lancer", 'Hill Giant', 'Grizzly Bears', 'Craw Wurm']) })
  const size = (game: any, id: string) => { const view = game.view(game.find(id)); return [view.power, view.toughness] }

  describe('A16F Cavalry Master', () => {
    it("Suq'Ata Lancer has two instances of flanking: its blocker gets -2/-2; the Master's own blocker -1/-1", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Cavalry Master', 'master'); game.put(1, "Suq'Ata Lancer", 'lancer')
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Craw Wurm', 'wurm')
      game.attack('lancer', 'master'); game.runTo('declareBlockers')
      block(game, 'giant', 'lancer'); block(game, 'wurm', 'master'); finishBlocks(game); game.drain()
      expect(size(game, 'giant')).toEqual([1, 1])
      expect(size(game, 'wurm')).toEqual([5, 3])
    })

    it('two Masters: each has two instances and the Lancer three; a creature without flanking gets none; an opponent\'s flanker gets none', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Cavalry Master', 'm1'); game.put(1, 'Cavalry Master', 'm2'); game.put(1, "Suq'Ata Lancer", 'lancer'); game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Craw Wurm', 'w1'); game.put(2, 'Craw Wurm', 'w2'); game.put(2, "Suq'Ata Lancer", 'their-lancer')
      expect(game.view(game.find('bears')).keywords).not.toContain('Flanking')
      game.attack('lancer', 'm1'); game.runTo('declareBlockers')
      block(game, 'w1', 'lancer'); block(game, 'w2', 'm1'); finishBlocks(game); game.drain()
      expect(size(game, 'w1')).toEqual([3, 1])
      expect(size(game, 'w2')).toEqual([4, 2])

      const other = familyTable(cards) as any
      other.put(1, 'Cavalry Master', 'master'); other.put(2, "Suq'Ata Lancer", 'their-lancer'); other.put(1, 'Craw Wurm', 'my-wurm')
      other.attackAs(2, 'their-lancer'); other.runTo('declareBlockers')
      block(other, 'my-wurm', 'their-lancer', 1); finishBlocks(other); other.drain()
      expect(size(other, 'my-wurm')).toEqual([5, 3])
    })
  })
})

describe("a16g-masked-gorgon", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Masked Gorgon', 'Grizzly Bears', 'Savannah Lions', 'Hill Giant', 'Island']) })

  describe('A16G Masked Gorgon', () => {
    it('a green and a white blocker take no damage from the Gorgon (protection from Gorgons); a red blocker dies', () => {
      for (const [name, id, survives] of [['Grizzly Bears', 'bears', true], ['Savannah Lions', 'lions', true], ['Hill Giant', 'giant', false]] as const) {
        const game = familyTable(cards) as any
        game.put(1, 'Masked Gorgon', 'gorgon')
        game.put(2, name, id)
        expect(game.view(game.find(id)).keywords.includes('Protection from Gorgons')).toBe(survives)
        game.attack('gorgon'); game.runTo('declareBlockers')
        block(game, id, 'gorgon')
        game.dealCombatDamage()
        expect(Boolean(game.find(id))).toBe(survives)
      }
    })

    it('with seven cards in your graveyard it has protection from green and white (no green blocker); with six it does not', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Masked Gorgon', 'gorgon')
      for (let i = 0; i < 7; i += 1) game.put(1, 'Island', `gy-${i}`, 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'bears')
      expect(game.view(game.find('gorgon')).keywords).toEqual(expect.arrayContaining(['Protection from green', 'Protection from white']))
      game.attack('gorgon'); game.runTo('declareBlockers')
      expect((declareBlocker(game.seats, game.state, 2, 'bears', 'gorgon') as any).ok).toBe(false)

      const six = familyTable(cards) as any
      six.put(1, 'Masked Gorgon', 'gorgon')
      for (let i = 0; i < 6; i += 1) six.put(1, 'Island', `gy-${i}`, 'graveyardCards')
      six.put(2, 'Grizzly Bears', 'bears')
      expect(six.view(six.find('gorgon')).keywords).not.toContain('Protection from green')
      six.attack('gorgon'); six.runTo('declareBlockers')
      block(six, 'bears', 'gorgon')
    })
  })
})

describe("a16h-gloom", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Gloom', 'Savannah Lions', 'Grizzly Bears', 'Circle of Protection: Red', 'Serra Angel']) })
  const pool = (game: any, seatId = 1) => Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number

  describe('A16H Gloom', () => {
    it('Savannah Lions costs {3}{W} (for either player); Grizzly Bears is unchanged', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Gloom', 'gloom')
      for (const [name, id, cost] of [['Savannah Lions', 'lions', 4], ['Grizzly Bears', 'bears', 2]] as const) {
        game.put(1, name, id, 'handCards')
        game.mana()
        const before = pool(game)
        const cast = browserCast(game, 1, id, 'hand')
        expect(cast.ok, cast.error).toBe(true)
        expect(before - pool(game)).toBe(cost)
        game.drain()
      }
      // With only {W}{1}{1} available the Lions can't be cast.
      game.put(1, 'Savannah Lions', 'lions2', 'handCards')
      for (const color of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[color] = 0
      game.seats[0].manaCounters.white = 3
      game.state.prioritySeatId = 1
      expect(browserCast(game, 1, 'lions2', 'hand').ok).toBe(false)
    })

    it("Circle of Protection: Red's {1} ability costs {4}; without Gloom {1}", () => {
      const game = familyTable(cards) as any
      game.put(2, 'Gloom', 'gloom')
      game.put(1, 'Circle of Protection: Red', 'cop')
      game.mana()
      const before = pool(game)
      const activated = game.activate('cop')
      expect(activated.ok, activated.error).toBe(true)
      expect(20 * 6 - pool(game)).toBe(4)
      expect(before).toBe(120)

      const plain = familyTable(cards) as any
      plain.put(1, 'Circle of Protection: Red', 'cop')
      const done = plain.activate('cop')
      expect(done.ok, done.error).toBe(true)
      expect(120 - pool(plain)).toBe(1)
    })
  })
})

describe("a16i-faiths-shield", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(["Faith's Shield", 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Dark Ritual', 'Doom Blade']) })
  const pool = (game: any, seatId = 1) => Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
  const shield = (game: any, targetCardId: string) => {
    game.put(1, "Faith's Shield", 'shield', 'handCards')
    game.mana()
    const before = pool(game)
    const cast = browserCast(game, 1, 'shield', 'hand', { targetCardId })
    expect(cast.ok, cast.error).toBe(true)
    expect(before - pool(game)).toBe(1)
    game.drain(['R'])
  }

  describe("A16I Faith's Shield", () => {
    it('{W}: the target gains protection from red (no Bolt at it); another permanent and you do not', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      shield(game, 'bears')
      expect(game.cast('Lightning Bolt', { targetCardId: 'bears' }, {}, 2).ok).toBe(false)
      game.state.stack = []
      expect(game.cast('Lightning Bolt', { targetCardId: 'giant' }, {}, 2).ok).toBe(true)
      game.state.stack = []
      expect(game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2).ok).toBe(true)
      game.state.stack = []
      // Only the chosen color: a black spell still targets it.
      expect(game.cast('Doom Blade', { targetCardId: 'bears' }, {}, 2).ok).toBe(true)
    })

    it('Fateful hour (5 life): you and each permanent you control gain protection from red; at 6 life only the target', () => {
      const game = familyTable(cards) as any
      game.seats[0].lifeTotal = 5
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      shield(game, 'bears')
      expect(game.cast('Lightning Bolt', { targetCardId: 'giant' }, {}, 2).ok).toBe(false)
      game.state.stack = []
      expect(game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2).ok).toBe(false)
      game.state.stack = []
      expect(game.cast('Lightning Bolt', { targetCardId: 'bears' }, {}, 2).ok).toBe(false)
      game.state.stack = []

      const six = familyTable(cards) as any
      six.seats[0].lifeTotal = 6
      six.put(1, 'Grizzly Bears', 'bears')
      six.put(1, 'Hill Giant', 'giant')
      shield(six, 'bears')
      expect(six.cast('Lightning Bolt', { targetCardId: 'giant' }, {}, 2).ok).toBe(true)
      six.state.stack = []
      expect(six.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2).ok).toBe(true)
    })

    it('not a target you do not control', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'their-bears')
      game.put(1, "Faith's Shield", 'shield', 'handCards')
      expect(browserCast(game, 1, 'shield', 'hand', { targetCardId: 'their-bears' }).ok).toBe(false)
    })
  })
})

describe("a16j-archon-of-coronation", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Archon of Coronation', 'Lightning Bolt', 'Hill Giant', 'Vampire Nighthawk', 'Sign in Blood']) })

  describe('A16J Archon of Coronation', () => {
    it('enters: you are the monarch; Lightning Bolt to you causes no life loss; life loss that is not damage still happens', () => {
      const game = familyTable(cards) as any
      game.enter('Archon of Coronation', 'archon')
      game.drain()
      expect(game.state.monarchSeatId).toBe(1)
      game.run('Lightning Bolt', { targetSeatId: 1 }, {}, [])
      expect(game.seats[0].lifeTotal).toBe(20)
      // "Target player draws two cards and loses 2 life" isn't damage.
      for (let i = 0; i < 3; i += 1) game.put(1, 'Hill Giant', `lib-${i}`, 'mainDeck')
      game.run('Sign in Blood', { targetSeatId: 1 })
      expect(game.seats[0].lifeTotal).toBe(18)
    })

    it("combat damage to you: no life lost, the attacker's controller becomes the monarch (lifelink still gains), then damage hurts again", () => {
      const game = familyTable(cards) as any
      game.enter('Archon of Coronation', 'archon')
      game.drain()
      game.put(2, 'Vampire Nighthawk', 'hawk')
      game.attackAs(2, 'hawk')
      game.dealCombatDamage()
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.seats[1].lifeTotal).toBe(22)
      expect(game.state.monarchSeatId).toBe(2)
      game.drain()
      game.state.stack = []
      const bolt = game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2)
      expect(bolt.ok, bolt.error).toBe(true)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(17)
    })

    it('without being the monarch (put onto the battlefield without its trigger) damage causes life loss', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Archon of Coronation', 'archon')
      game.run('Lightning Bolt', { targetSeatId: 1 })
      expect(game.seats[0].lifeTotal).toBe(17)
    })
  })
})

describe("a16k-haakon", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Haakon, Stromgald Scourge', 'White Knight', 'Black Knight', 'Grizzly Bears', 'Lightning Bolt']) })
  const pool = (game: any, seatId = 1) => Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number

  describe('A16K Haakon, Stromgald Scourge', () => {
    it('not from your hand or exile; from your graveyard for {1}{B}{B} (browser request)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Haakon, Stromgald Scourge', 'haakon', 'handCards')
      expect(browserCast(game, 1, 'haakon', 'hand').ok).toBe(false)
      game.seats[0].handCards = []
      game.put(1, 'Haakon, Stromgald Scourge', 'haakon-x', 'exileCards')
      expect(browserCast(game, 1, 'haakon-x', 'exile').ok).toBe(false)
      game.put(1, 'Haakon, Stromgald Scourge', 'haakon-g', 'graveyardCards')
      game.mana()
      const before = pool(game)
      const cast = browserCast(game, 1, 'haakon-g', 'graveyard')
      expect(cast.ok, cast.error).toBe(true)
      expect(before - pool(game)).toBe(3)
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('haakon-g')
    })

    it('on the battlefield: two Knight spells from your graveyard (not a non-Knight); when it dies you lose 2 life', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Haakon, Stromgald Scourge', 'haakon')
      game.put(1, 'White Knight', 'wk', 'graveyardCards')
      game.put(1, 'Black Knight', 'bk', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      expect(browserCast(game, 1, 'bears', 'graveyardPermission').ok).toBe(false)
      for (const id of ['wk', 'bk']) {
        const cast = browserCast(game, 1, id, 'graveyardPermission')
        expect(cast.ok, cast.error).toBe(true)
        game.drain()
      }
      expect(game.zone(1, 'battlefieldCards')).toEqual(expect.arrayContaining(['wk', 'bk']))
      game.run('Lightning Bolt', { targetCardId: 'haakon' })
      expect(game.zone(1, 'graveyardCards')).toContain('haakon')
      expect(game.seats[0].lifeTotal).toBe(18)
      game.put(1, 'White Knight', 'wk2', 'graveyardCards')
      expect(browserCast(game, 1, 'wk2', 'graveyardPermission').ok).toBe(false)
    })
  })
})

describe("a16l-renegade-krasis", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Renegade Krasis', 'Grizzly Bears', 'Craw Wurm', 'Hill Giant', 'Elvish Mystic']) })
  const plus = (game: any, id: string) => getCounterAmount(game.find(id), '+1/+1')

  describe('A16L Renegade Krasis', () => {
    it('a larger creature enters: it evolves, and two other creatures with +1/+1 counters get one more (not one without, not an opponent\'s)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Renegade Krasis', 'krasis')
      for (const id of ['a', 'b']) { game.put(1, 'Grizzly Bears', id); game.find(id).plusOneCounters = 1 }
      game.put(1, 'Grizzly Bears', 'plain')
      game.put(2, 'Grizzly Bears', 'theirs'); game.find('theirs').plusOneCounters = 1
      game.run('Craw Wurm')
      expect(plus(game, 'krasis')).toBe(1)
      expect(plus(game, 'a')).toBe(2)
      expect(plus(game, 'b')).toBe(2)
      expect(plus(game, 'plain')).toBe(0)
      expect(plus(game, 'theirs')).toBe(1)
    })

    it('a smaller creature does not evolve it (no counters); a flickered Krasis (new object) evolves again from 3/2', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Renegade Krasis', 'krasis')
      game.put(1, 'Grizzly Bears', 'a'); game.find('a').plusOneCounters = 1
      game.run('Elvish Mystic')
      expect(plus(game, 'krasis')).toBe(0)
      expect(plus(game, 'a')).toBe(1)
      game.run('Hill Giant')
      expect(plus(game, 'krasis')).toBe(1)
      expect(plus(game, 'a')).toBe(2)
      blinkPermanentForTest(game, 'krasis')
      game.drain()
      expect(plus(game, 'krasis')).toBe(0)
      game.run('Craw Wurm')
      expect(plus(game, 'krasis')).toBe(1)
      expect(plus(game, 'a')).toBe(3)
    })
  })
})

describe("a16m-level-up", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Level Up', 'Grizzly Bears', 'Island']) })
  const plus = (game: any, id: string) => getCounterAmount(game.find(id), '+1/+1')
  const setup = () => {
    const game = familyTable(cards) as any
    game.put(1, 'Grizzly Bears', 'bears')
    for (let i = 0; i < 4; i += 1) game.put(1, 'Island', `lib-${i}`, 'mainDeck')
    game.put(1, 'Level Up', 'level', 'handCards')
    const cast = browserCast(game, 1, 'level', 'hand', { targetCardId: 'bears' })
    expect(cast.ok, cast.error).toBe(true)
    game.drain()
    return game
  }

  describe('A16M Level Up', () => {
    it('enters: one counter; attacks: doubled to two (power 4, no card)', () => {
      const game = setup()
      expect(plus(game, 'bears')).toBe(1)
      const hand = game.seats[0].handCards.length
      game.attack('bears')
      game.drain()
      expect(plus(game, 'bears')).toBe(2)
      expect(game.seats[0].handCards.length).toBe(hand)
    })

    it('with four counters an attack doubles them to eight (10/10) and draws a card', () => {
      const game = setup()
      game.find('bears').plusOneCounters = 4
      const hand = game.seats[0].handCards.length
      game.attack('bears')
      game.drain()
      expect(plus(game, 'bears')).toBe(8)
      expect(game.view(game.find('bears')).power).toBe(10)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })
  })
})

describe("a16n-witness-the-future", () => {
  const castSpell = __imp_castSpell_1
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Witness the Future', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest']) })
  const pool = (game: any, seatId = 1) => Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
  const setup = () => {
    const game = familyTable(cards) as any
    for (let i = 0; i < 6; i += 1) game.put(1, 'Island', `lib-${i}`, 'mainDeck')
    game.put(1, 'Forest', 'top-forest', 'mainDeck')
    for (const id of ['g1', 'g2', 'g3', 'g4', 'g5']) game.put(2, 'Grizzly Bears', id, 'graveyardCards')
    game.put(1, 'Hill Giant', 'mine', 'graveyardCards')
    game.put(1, 'Witness the Future', 'witness', 'handCards')
    return game
  }

  describe('A16N Witness the Future', () => {
    it('the browser asks for the player, then up to four cards of their graveyard; four are shuffled in; one of your top four into your hand', () => {
      const game = setup()
      game.state.prioritySeatId = 1
      const seat = game.seats[0]
      const first: any = castSpell(game.seats, game.state, 1, 'witness', getCardSpellDefinition(findCastCard(game.seats, game.state, seat, 'hand', 'witness')),
        clientCastTargets({ cardId: 'witness', askTargetGroups: true }), getBattlefieldTriggeredAbilities, { ...clientCastOptions({ cardId: 'witness', askTargetGroups: true }), sourceZone: 'hand' } as any)
      expect(first.targetGroupChoice).toBeTruthy()
      game.mana()
      const theirLibrary = game.seats[1].mainDeck.length
      const myLibrary = game.seats[0].mainDeck.length
      const before = pool(game)
      const cast = browserCast(game, 1, 'witness', 'hand', { targetGroups: [{ seatId: 2 }, { cardIds: ['g1', 'g2', 'g3', 'g4'] }] })
      expect(cast.ok, cast.error).toBe(true)
      expect(before - pool(game)).toBe(3)
      game.drain(['top-forest'])
      expect(game.zone(2, 'graveyardCards')).toEqual(['g5'])
      expect(game.seats[1].mainDeck.length).toBe(theirLibrary + 4)
      expect(game.zone(1, 'handCards')).toEqual(['top-forest'])
      expect(game.seats[0].mainDeck.length).toBe(myLibrary - 1)
      // The other three looked-at cards went to the bottom (the first entries of the library).
      expect(game.seats[0].mainDeck.slice(-3).map((card: any) => card.id)).not.toContain('top-forest')
    })

    it('zero cards may be chosen; not a card from another player\'s graveyard; not five cards', () => {
      const game = setup()
      expect(browserCast(game, 1, 'witness', 'hand', { targetGroups: [{ seatId: 2 }, { cardIds: ['mine'] }] }).ok).toBe(false)
      game.state.stack = []
      expect(browserCast(game, 1, 'witness', 'hand', { targetGroups: [{ seatId: 2 }, { cardIds: ['g1', 'g2', 'g3', 'g4', 'g5'] }] }).ok).toBe(false)
      game.state.stack = []
      const cast = browserCast(game, 1, 'witness', 'hand', { targetGroups: [{ seatId: 1 }, { cardIds: [] }] })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.seats[0].handCards.length).toBe(1)
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['mine']))
    })
  })
})

describe("a16o-cybernetica-datasmith", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Cybernetica Datasmith', 'Island', 'Grizzly Bears']) })
  const pool = (game: any, seatId = 1) => Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number

  // The client's activation (tests/r45-target-group-activations.test.ts): each offered target group answered in turn; `seatsInOrder` names
  // the player picked in each group.
  function clientActivate(g: any, cardId: string, seatsInOrder: number[]) {
    const asked: any[] = []
    const targetGroups: any[] = []
    for (let guard = 0; guard < 8; guard += 1) {
      g.state.prioritySeatId = 1
      const response = activateLandAbility(g.seats, g.state, 1, cardId, 0, ...Array.from({ length: 25 }, () => undefined), targetGroups, true) as any
      if (!response.targetGroupChoice) return { response, asked }
      const choice = response.targetGroupChoice
      asked.push(choice)
      const wanted = seatsInOrder[asked.length - 1]
      const value = chooseTargetGroup(choice, 'the ability', (seatId) => `Player ${seatId}`, () =>
        String((choice.candidates ?? []).findIndex((option: any) => option.seatId === wanted) + 1))
      if (value === 'cancelled' || value === 'invalid') return { response: { ok: false, error: value }, asked }
      targetGroups.push(value)
    }
    throw new Error('The activation never finished.')
  }

  describe('A16O Cybernetica Datasmith', () => {
    it('{U}, {T}: you draw a card and the opponent creates a 4/4 Robot that can\'t block (and the other way round)', () => {
      for (const [drawer, maker] of [[1, 2], [2, 1]]) {
        const game = familyTable(cards) as any
        game.put(1, 'Cybernetica Datasmith', 'smith')
        for (const seat of [1, 2]) game.put(seat, 'Island', `lib-${seat}`, 'mainDeck')
        game.mana()
        const before = pool(game)
        const hands = [game.seats[0].handCards.length, game.seats[1].handCards.length]
        const { response, asked } = clientActivate(game, 'smith', [drawer, maker])
        expect(response.ok, response.error).toBe(true)
        expect(asked).toHaveLength(2)
        expect(before - pool(game)).toBe(1)
        expect(game.find('smith').rotation).toBe(90)
        game.drain()
        expect(game.seats[drawer - 1].handCards.length).toBe(hands[drawer - 1] + 1)
        const robots = game.tokens(maker, 'Robot')
        expect(robots).toHaveLength(1)
        expect(game.view(robots[0]).power).toBe(4)
        expect(game.view(robots[0]).keywords).toContain("Can't block")
      }
    })

    it('the same player is not both targets; a Robot attacking deals no damage to the blocking Datasmith (protection from Robots)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Cybernetica Datasmith', 'smith')
      game.put(1, 'Island', 'lib', 'mainDeck')
      const { response } = clientActivate(game, 'smith', [1, 1])
      expect(response.ok).toBe(false)
      expect(game.find('smith').rotation ?? 0).toBe(0)

      const combat = familyTable(cards) as any
      combat.put(1, 'Cybernetica Datasmith', 'smith')
      combat.put(1, 'Island', 'lib', 'mainDeck')
      expect(clientActivate(combat, 'smith', [1, 2]).response.ok).toBe(true)
      combat.drain()
      const robot = combat.tokens(2, 'Robot')[0]
      robot.enteredTurnNumber = 0
      combat.state.cardsEnteredOrChangedControlThisTurn = (combat.state.cardsEnteredOrChangedControlThisTurn ?? []).filter((entry: string) => entry !== robot.id)
      combat.find('smith').rotation = 0
      combat.attackAs(2, robot.id)
      combat.runTo('declareBlockers')
      block(combat, 'smith', robot.id, 1)
      combat.dealCombatDamage()
      expect(combat.find('smith')).toBeTruthy()
      expect(combat.find('smith').damageMarked ?? 0).toBe(0)
    })

    it("the Robot token can't block", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Cybernetica Datasmith', 'smith')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Island', 'lib', 'mainDeck')
      expect(clientActivate(game, 'smith', [1, 2]).response.ok).toBe(true)
      game.drain()
      const robot = game.tokens(2, 'Robot')[0]
      game.attack('bears')
      game.runTo('declareBlockers')
      expect((declareBlocker(game.seats, game.state, 2, robot.id, 'bears') as any).ok).toBe(false)
    })
  })
})

describe("a1a-additive-pieces", () => {
  // A1A (round 33): names whose piece (`cost.reductionCount`) already existed: Pteramander, Qiqirn Merchant, Quest for the Necropolis.
  let cards: Map<string, any>
  const NAMES = ['Pteramander', 'Qiqirn Merchant', 'Quest for the Necropolis', 'Grizzly Bears', 'Lightning Bolt', 'Divination', 'Forest', 'Plains', 'Cloudkin Seer']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards)
  const activate = (game: any, id: string, pool: Record<string, number>, index = 0, targetCardId?: string) => {
    for (const seat of game.seats) Object.assign(seat.manaCounters, { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }, pool)
    return activateLandAbility(game.seats, game.state, 1, id, index, targetCardId) as any
  }

  describe('A1A Pteramander', () => {
    it('costs {1} less for each instant and sorcery card in your graveyard and adapts 4', () => {
      const game = table()
      const ptera = game.put(1, 'Pteramander', 'ptera')
      game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards')
      game.put(1, 'Divination', 'div', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      expect(activate(game, 'ptera', { blue: 1, colorless: 4 }).ok).toBe(false)
      const paid = activate(game, 'ptera', { blue: 1, colorless: 5 })
      expect(paid.ok, paid.error).toBe(true)
      game.trigger(paid.events ?? [])
      game.drain()
      expect(game.view(ptera).power).toBe(5)
    })
    it('does not adapt again with +1/+1 counters on it', () => {
      const game = table()
      const ptera = game.put(1, 'Pteramander', 'ptera')
      const first = activate(game, 'ptera', { blue: 1, colorless: 7 })
      game.trigger(first.events ?? []); game.drain()
      const second = activate(game, 'ptera', { blue: 1, colorless: 7 })
      game.trigger(second.events ?? []); game.drain()
      expect(game.view(ptera).power).toBe(5)
    })
  })

  describe('A1A Qiqirn Merchant', () => {
    it('loots for {1}, {T}', () => {
      const game = table()
      game.put(1, 'Qiqirn Merchant', 'merchant')
      game.put(1, 'Grizzly Bears', 'top', 'mainDeck')
      game.put(1, 'Plains', 'hand1', 'handCards')
      const paid = activate(game, 'merchant', { colorless: 1 }, 0)
      expect(paid.ok, paid.error).toBe(true)
      game.trigger(paid.events ?? []); game.drain()
      expect(game.seats[0].handCards.length).toBe(1)
    })
    it('draws three, costing {1} less for each Town you control, and sacrifices it', () => {
      const game = table()
      game.put(1, 'Qiqirn Merchant', 'merchant')
      for (let i = 0; i < 4; i += 1) game.put(1, 'Grizzly Bears', `d${i}`, 'mainDeck')
      expect(activate(game, 'merchant', { colorless: 6 }, 1).ok).toBe(false)
      const paid = activate(game, 'merchant', { colorless: 7 }, 1)
      expect(paid.ok, paid.error).toBe(true)
      game.trigger(paid.events ?? []); game.drain()
      expect(game.seats[0].handCards.length).toBe(3)
      expect(game.seats[0].battlefieldCards.some((card: any) => card.id === 'merchant')).toBe(false)
    })
  })

  describe('A1A Quest for the Necropolis', () => {
    it('counts only lands entering under your control (an opponent\'s land adds no counter)', () => {
      const game = table()
      game.put(1, 'Quest for the Necropolis', 'quest')
      game.put(2, 'Grizzly Bears', 'dead', 'graveyardCards')
      game.enter('Forest', 'f1', 1); game.drain()
      game.enter('Forest', 'theirs', 2); game.drain()
      expect(activate(game, 'quest', { black: 1, colorless: 3 }, 0, 'dead').ok).toBe(false)
      expect(activate(game, 'quest', { black: 1, colorless: 4 }, 0, 'dead').ok).toBe(true)
    })
    it('returns a creature card from any graveyard for {5}{B} less a mana per quest counter, at sorcery speed', () => {
      const game = table()
      game.put(1, 'Quest for the Necropolis', 'quest')
      game.put(2, 'Grizzly Bears', 'dead', 'graveyardCards')
      game.enter('Forest', 'f1', 1); game.drain()
      game.enter('Forest', 'f2', 1); game.drain()
      expect(activate(game, 'quest', { black: 1, colorless: 2 }, 0, 'dead').ok).toBe(false)
      const paid = activate(game, 'quest', { black: 1, colorless: 3 }, 0, 'dead')
      expect(paid.ok, paid.error).toBe(true)
      game.trigger(paid.events ?? []); game.drain()
      expect(game.seats[0].battlefieldCards.some((card: any) => card.id === 'dead')).toBe(true)
      expect(game.seats[0].battlefieldCards.some((card: any) => card.id === 'quest')).toBe(false)
    })
    it('cannot target a noncreature card', () => {
      const game = table()
      game.put(1, 'Quest for the Necropolis', 'quest')
      game.put(2, 'Lightning Bolt', 'bolt', 'graveyardCards')
      expect(activate(game, 'quest', { black: 1, colorless: 5 }, 0, 'bolt').ok).toBe(false)
    })
  })
})

describe("a1b-counter-kinds", () => {
  // A1B (round 33): counters of the kinds -0/-2 and +1/+0 (Spirit Shackle, Greater Werewolf, Balduvian Hydra, Dwarven Armorer).
  let cards: Map<string, any>
  const NAMES = ['Spirit Shackle', 'Greater Werewolf', 'Balduvian Hydra', 'Dwarven Armorer', 'Grizzly Bears', 'Wall of Stone', 'Pillarfield Ox', 'Hill Giant', 'Lightning Bolt', 'Plains']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards)

  describe('A1B Spirit Shackle', () => {
    it('puts a -0/-2 counter on the enchanted creature each time it becomes tapped', () => {
      const game = table()
      const ox = game.put(1, 'Pillarfield Ox', 'ox')
      game.put(1, 'Spirit Shackle', 'shackle')
      game.put(1, 'Grizzly Bears', 'bears')
      const shackle = game.onBattlefield(1, 'shackle'); shackle.attachedToCardId = 'ox'
      game.trigger([{ type: 'permanent-became-tapped', cardId: 'ox', seatId: 1 }]); game.drain()
      expect(game.view(ox).toughness).toBe(2)
      game.trigger([{ type: 'permanent-became-tapped', cardId: 'ox', seatId: 1 }]); game.drain()
      expect(game.view(ox).toughness).toBe(0)
      expect(game.view(ox).power).toBe(2)
    })
    it('does nothing when another creature becomes tapped', () => {
      const game = table()
      const ox = game.put(1, 'Pillarfield Ox', 'ox')
      game.put(1, 'Spirit Shackle', 'shackle'); game.onBattlefield(1, 'shackle').attachedToCardId = 'ox'
      game.put(1, 'Grizzly Bears', 'bears')
      game.trigger([{ type: 'permanent-became-tapped', cardId: 'bears', seatId: 1 }]); game.drain()
      expect(game.view(ox).toughness).toBe(4)
    })
  })

  describe('A1B Greater Werewolf', () => {
    it('puts a -0/-2 counter on the creature blocking it at end of combat and not on others', () => {
      const game = table()
      game.put(1, 'Greater Werewolf', 'wolf')
      game.put(2, 'Wall of Stone', 'ox')
      game.put(2, 'Grizzly Bears', 'bystander')
      game.attack('wolf')
      game.runTo('declareBlockers')
      block(game, 'ox', 'wolf')
      finishBlocks(game)
      game.dealCombatDamage()
      game.runTo('endOfCombat')
      game.drain()
      expect(game.view(game.find('ox')).toughness).toBe(6)
      expect(game.view(game.find('bystander')).toughness).toBe(2)
    })
    it('puts no counter when it is not blocked', () => {
      const game = table()
      game.put(1, 'Greater Werewolf', 'wolf')
      game.put(2, 'Wall of Stone', 'ox')
      game.attack('wolf')
      game.runTo('declareBlockers')
      finishBlocks(game)
      game.dealCombatDamage()
      game.runTo('endOfCombat')
      game.drain()
      expect(game.view(game.find('ox')).toughness).toBe(8)
    })
  })

  describe('A1B Dwarven Armorer', () => {
    it('discards a card and puts the chosen +1/+0 or +0/+1 counter on target creature', () => {
      const game = table()
      game.put(1, 'Dwarven Armorer', 'armorer')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Plains', 'pl', 'handCards')
      game.act('armorer', { targetCardId: 'bears', costPayments: [{ cardIds: ['pl'] }] }, ['+1/+0'])
      expect(game.view(bears).power).toBe(3)
      expect(game.view(bears).toughness).toBe(2)
      expect(game.zone(1, 'graveyardCards')).toContain('pl')
    })
    it('can put the +0/+1 counter instead and needs a card to discard', () => {
      const game = table()
      game.put(1, 'Dwarven Armorer', 'armorer')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      expect(game.activate('armorer', { targetCardId: 'bears', costPayments: [{ cardIds: [] }] }).ok).toBe(false)
      game.put(1, 'Plains', 'pl', 'handCards')
      game.act('armorer', { targetCardId: 'bears', costPayments: [{ cardIds: ['pl'] }] }, ['+0/+1'])
      expect(game.view(bears).power).toBe(2)
      expect(game.view(bears).toughness).toBe(3)
    })
  })

  describe('A1B Balduvian Hydra', () => {
    it('enters with X +1/+0 counters; removing one prevents the next 1 damage to it', () => {
      const game = table()
      const result: any = game.cast('Balduvian Hydra', {}, { xValue: 2 })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      const hydra = game.find('Balduvian Hydra-spell')
      expect(game.view(hydra).power).toBe(2)
      game.act(hydra.id)
      expect(game.view(hydra).power).toBe(1)
    })
    it('grows for {R}{R}{R} only during your upkeep', () => {
      const game = table()
      const hydra = game.put(1, 'Balduvian Hydra', 'hydra')
      game.mana()
      const refused = activateLandAbility(game.seats, game.state, 1, 'hydra', 1) as any
      expect(refused.ok).toBe(false)
      game.state.step = 'upkeep'; game.state.activeSeatId = 1
      game.mana()
      const ok = activateLandAbility(game.seats, game.state, 1, 'hydra', 1) as any
      expect(ok.ok, ok.error).toBe(true)
      game.trigger(ok.events ?? []); game.drain()
      expect(game.view(hydra).power).toBe(1)
    })
  })
})

describe("a1c-granted-keywords", () => {
  // A1C (round 33): keywords granted by abilities: Reckless Pyrosurfer (battle cry), Skyhunter Strike Force (lieutenant melee), Endling.
  let cards: Map<string, any>
  const NAMES = ['Reckless Pyrosurfer', 'Skyhunter Strike Force', 'Endling', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Mountain', 'Agility', "Teferi's Curse"]
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards)

  describe('A1C Reckless Pyrosurfer', () => {
    it('gains battle cry when a land enters under your control: other attackers get +1/+0', () => {
      const game = table()
      game.put(1, 'Reckless Pyrosurfer', 'surfer')
      game.put(1, 'Grizzly Bears', 'bears')
      game.enter('Mountain', 'land1', 1); game.drain()
      expect(JSON.stringify(game.view(game.find('surfer')).keywords)).toMatch(/Battle cry/i)
      game.attack('surfer', 'bears')
      game.drain()
      expect(game.view(game.find('bears')).power).toBe(3)
    })
    it('has no battle cry without a land entering, and an opponent\'s land does not give it', () => {
      const game = table()
      game.put(1, 'Reckless Pyrosurfer', 'surfer')
      game.put(1, 'Grizzly Bears', 'bears')
      game.enter('Mountain', 'theirs', 2); game.drain()
      expect(JSON.stringify(game.view(game.find('surfer')).keywords)).not.toMatch(/Battle cry/i)
      game.attack('surfer', 'bears')
      game.drain()
      expect(game.view(game.find('bears')).power).toBe(2)
    })
  })

  describe('A1C Skyhunter Strike Force', () => {
    it('gives other creatures you control melee only while you control your commander', () => {
      const game = table()
      game.put(1, 'Skyhunter Strike Force', 'hunter')
      game.put(1, 'Grizzly Bears', 'bears')
      expect(JSON.stringify(game.view(game.find('bears')).keywords ?? [])).not.toMatch(/Melee/i)
      game.seats[0].commanderCard = game.put(1, 'Hill Giant', 'commander')
      expect(JSON.stringify(game.view(game.find('bears')).keywords ?? [])).toMatch(/Melee/i)
      expect(JSON.stringify(game.view(game.find('hunter')).keywords ?? [])).toMatch(/Melee/i)
      expect(JSON.stringify(game.view(game.find('commander')).keywords ?? [])).toMatch(/Melee/i)
    })
    it('melee: +1/+1 for each opponent attacked', () => {
      const game = table()
      game.put(1, 'Skyhunter Strike Force', 'hunter')
      game.attack('hunter'); game.drain()
      expect(game.view(game.find('hunter')).power).toBe(3)
    })
  })

  describe('A1C Endling', () => {
    it('gains menace, deathtouch and undying until end of turn for {B} each; undying returns it with a +1/+1 counter', () => {
      const game = table()
      const endling = game.put(1, 'Endling', 'endling')
      game.act('endling', { index: 0 }); game.act('endling', { index: 1 }); game.act('endling', { index: 2 })
      expect(JSON.stringify(game.view(endling).keywords)).toMatch(/Menace/)
      expect(JSON.stringify(game.view(endling).keywords)).toMatch(/Deathtouch/)
      expect(JSON.stringify(game.view(endling).keywords)).toMatch(/Undying/)
      game.kill('endling')
      game.drain()
      const back = game.find('endling')
      expect(back).toBeTruthy()
      expect(game.view(back).power).toBe(4)
    })
    it('without undying it dies and stays in the graveyard, and {1} gives +1/-1 or -1/+1', () => {
      const game = table()
      const endling = game.put(1, 'Endling', 'endling')
      game.act('endling', { index: 3 }, ['up'])
      expect(game.view(endling).power).toBe(4)
      expect(game.view(endling).toughness).toBe(2)
      game.act('endling', { index: 3 }, ['down'])
      expect(game.view(endling).power).toBe(3)
      expect(game.view(endling).toughness).toBe(3)
      game.kill('endling')
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('endling')
    })
  })

  describe('A1R Agility', () => {
    it('gives the enchanted creature +1/+1 and flanking: a blocker without flanking gets -1/-1', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Agility', 'aura'); game.onBattlefield(1, 'aura').attachedToCardId = 'bears'
      game.put(2, 'Hill Giant', 'giant')
      expect(game.view(game.find('bears')).power).toBe(3)
      expect(JSON.stringify(game.view(game.find('bears')).keywords)).toMatch(/Flanking/)
      game.attack('bears'); game.runTo('declareBlockers')
      block(game, 'giant', 'bears'); finishBlocks(game); game.drain()
      expect(game.view(game.find('giant')).power).toBe(2)
      expect(game.view(game.find('giant')).toughness).toBe(2)
    })
    it('does nothing to a creature without the Aura', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      game.attack('bears'); game.runTo('declareBlockers')
      block(game, 'giant', 'bears'); finishBlocks(game); game.drain()
      expect(game.view(game.find('giant')).power).toBe(3)
    })
  })

  describe("A1R Teferi's Curse", () => {
    it('gives the enchanted permanent phasing: it phases out in its controller\'s untap step, with the Aura', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, "Teferi's Curse", 'curse'); game.onBattlefield(1, 'curse').attachedToCardId = 'bears'
      game.put(2, 'Hill Giant', 'giant')
      expect(JSON.stringify(game.view(game.find('bears')).keywords)).toMatch(/Phasing/)
      game.runTo('upkeep'); game.runTo('endStep'); game.runTo('upkeep')
      expect(game.state.activeSeatId).toBe(1)
      expect(game.seats[0].battlefieldCards.some((card: any) => card.id === 'bears')).toBe(false)
      expect(game.seats[0].battlefieldCards.some((card: any) => card.id === 'curse')).toBe(false)
      expect(game.seats[1].battlefieldCards.some((card: any) => card.id === 'giant')).toBe(true)
    })
    it('does not phase out a permanent without the Aura', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, "Teferi's Curse", 'curse')
      game.view(game.find('bears'))
      game.runTo('upkeep'); game.runTo('endStep'); game.runTo('upkeep')
      expect(game.seats[0].battlefieldCards.some((card: any) => card.id === 'bears')).toBe(true)
    })
  })
})

describe("a1d-same-name-searches", () => {
  // A1D (round 33): `bindCardName`: Quash, Test of Talents, The End, Extirpate, Surgical Extraction.
  let cards: Map<string, any>
  const NAMES = ['Quash', 'Test of Talents', 'The End', 'Extirpate', 'Surgical Extraction', 'Divination', 'Grizzly Bears', 'Hill Giant', 'Forest', 'Lightning Bolt', 'Island']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards)
  const names = (game: any, seat: number, zone: 'handCards' | 'graveyardCards' | 'exileCards' | 'mainDeck') => game.seats[seat - 1][zone].map((card: any) => card.id)
  // Seat 2 casts a spell (it has priority for the cast); seat 1 gets priority back to answer.
  function opponentCasts(game: any, name: string, id: string) {
    game.state.prioritySeatId = 2; game.state.activeSeatId = 2
    const cast = game.castRaw(2, name, id, {})
    game.state.prioritySeatId = 1
    return cast
  }
  // Seat 2 holds a Divination (or two) in each zone and casts one; seat 1 answers.
  function withCopies(game: any, name: string) {
    game.put(2, name, 'gy', 'graveyardCards'); game.put(2, name, 'hand', 'handCards'); game.put(2, name, 'lib', 'mainDeck')
    game.put(2, 'Grizzly Bears', 'other-hand', 'handCards'); game.put(2, 'Grizzly Bears', 'other-gy', 'graveyardCards')
    game.put(1, name, 'mine', 'graveyardCards')
  }

  describe('A1D Quash', () => {
    it('counters the spell and exiles every card with its name from its controller\'s graveyard, hand and library', () => {
      const game = table()
      withCopies(game, 'Divination')
      expect(opponentCasts(game, 'Divination', 'div-spell').ok).toBe(true)
      const cast = game.cast('Quash', { stackObjectId: game.state.stack[0].id })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(names(game, 2, 'exileCards').sort()).toEqual(['div-spell', 'gy', 'hand', 'lib'].sort())
      expect(names(game, 2, 'graveyardCards')).toEqual(['other-gy'])
      expect(names(game, 2, 'handCards')).toContain('other-hand')
      expect(names(game, 1, 'graveyardCards')).toContain('mine')
    })
    it('cannot target a creature spell', () => {
      const game = table()
      expect(opponentCasts(game, 'Hill Giant', 'giant-spell').ok).toBe(true)
      expect(game.cast('Quash', { stackObjectId: game.state.stack[0].id }).ok).toBe(false)
    })
  })

  describe('A1D Test of Talents', () => {
    it('exiles the named cards and draws a card for each one exiled from the hand', () => {
      const game = table()
      withCopies(game, 'Divination')
      game.put(2, 'Island', 'draw1', 'mainDeck'); game.put(2, 'Island', 'draw2', 'mainDeck')
      const before = game.seats[1].handCards.length
      expect(opponentCasts(game, 'Divination', 'div-spell').ok).toBe(true)
      const cast = game.cast('Test of Talents', { stackObjectId: game.state.stack[0].id })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(names(game, 2, 'exileCards')).toEqual(expect.arrayContaining(['gy', 'hand', 'lib']))
      expect(game.seats[1].handCards.length).toBe(before)
      expect(names(game, 2, 'handCards')).toContain('other-hand')
      expect(names(game, 2, 'handCards')).not.toContain('hand')
    })
  })

  describe('A1D The End', () => {
    it('exiles the creature, then every card with its name from its controller\'s zones, and they draw for the hand cards', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'target')
      withCopies(game, 'Grizzly Bears')
      game.put(2, 'Island', 'draw1', 'mainDeck'); game.put(2, 'Island', 'draw2', 'mainDeck')
      const handBefore = game.seats[1].handCards.length
      const result = game.run('The End', { targetCardId: 'target' })
      expect(result.ok, result.error).toBe(true)
      expect(names(game, 2, 'exileCards')).toEqual(expect.arrayContaining(['target', 'gy', 'hand', 'lib', 'other-hand', 'other-gy']))
      expect(game.seats[1].handCards.length).toBe(handBefore)
      expect(names(game, 2, 'handCards')).not.toContain('hand')
      expect(names(game, 1, 'graveyardCards')).toContain('mine')
    })
    it('costs {2} less at 5 life or less', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'target')
      game.seats[0].lifeTotal = 5
      for (const seat of game.seats) Object.assign(seat.manaCounters, { white: 0, blue: 0, black: 2, red: 0, green: 0, colorless: 0 })
      expect(game.castRaw(1, 'The End', 'end-spell', { targetCardId: 'target' }).ok).toBe(true)
      const high = table()
      high.put(2, 'Grizzly Bears', 'target')
      for (const seat of high.seats) Object.assign(seat.manaCounters, { white: 0, blue: 0, black: 2, red: 0, green: 0, colorless: 0 })
      expect(high.castRaw(1, 'The End', 'end-spell', { targetCardId: 'target' }).ok).toBe(false)
    })
  })

  describe('A1D Extirpate and Surgical Extraction', () => {
    it('Extirpate exiles all cards with the targeted graveyard card\'s name from its owner\'s zones', () => {
      const game = table()
      withCopies(game, 'Hill Giant')
      const result = game.run('Extirpate', { targetCardId: 'gy' })
      expect(result.ok, result.error).toBe(true)
      expect(names(game, 2, 'exileCards').sort()).toEqual(['gy', 'hand', 'lib'])
      expect(names(game, 1, 'graveyardCards')).toContain('mine')
      expect(names(game, 2, 'handCards')).toContain('other-hand')
    })
    it('cannot target a basic land card', () => {
      const game = table()
      game.put(2, 'Forest', 'forest-gy', 'graveyardCards')
      expect(game.cast('Extirpate', { targetCardId: 'forest-gy' }).ok).toBe(false)
      expect(game.cast('Surgical Extraction', { targetCardId: 'forest-gy' }).ok).toBe(false)
    })
    it('Surgical Extraction does the same for {B} or 2 life', () => {
      const game = table()
      withCopies(game, 'Lightning Bolt')
      const result = game.run('Surgical Extraction', { targetCardId: 'gy' })
      expect(result.ok, result.error).toBe(true)
      expect(names(game, 2, 'exileCards').sort()).toEqual(['gy', 'hand', 'lib'])
    })
  })
})

describe("a1f-cost-reduced-abilities", () => {
  // A1F (round 33): Baru, Wurmspeaker, Starport Security (cost.reductionCount), The Duke, Rebel Sentry (removeCounter 'any').
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Baru, Wurmspeaker', 'Starport Security', 'The Duke, Rebel Sentry', 'Grizzly Bears', 'Hill Giant', 'Pelakka Wurm', 'Plains']) })
  const table = () => familyTable(cards)
  const activate = (game: any, id: string, pool: Record<string, number>, targetCardId?: string) => {
    for (const seat of game.seats) Object.assign(seat.manaCounters, { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }, pool)
    return activateLandAbility(game.seats, game.state, 1, id, 0, targetCardId) as any
  }

  describe('A1F Baru, Wurmspeaker', () => {
    it('gives Wurms +2/+2 and trample and makes a 4/4 Wurm, costing {X} less for the greatest Wurm power', () => {
      const game = table()
      game.put(1, 'Baru, Wurmspeaker', 'baru'); ready(game, 'baru')
      game.put(1, 'Pelakka Wurm', 'wurm')
      expect(game.view(game.find('wurm')).power).toBe(9)
      expect(game.view(game.find('wurm')).keywords).toContain('Trample')
      // the greatest Wurm power is 9: {7}{G} costs {G} only
      expect(activate(game, 'baru', { colorless: 0, green: 0 }).ok).toBe(false)
      const paid = activate(game, 'baru', { green: 1 })
      expect(paid.ok, paid.error).toBe(true)
      game.trigger(paid.events ?? []); game.drain()
      const token = game.seats[0].battlefieldCards.find((card: any) => card.isToken && card.name === 'Wurm')
      expect(token).toBeTruthy()
      expect(game.view(token).power).toBe(6)
    })
    it('costs the full {7}{G} without another Wurm and does not buff other creatures', () => {
      const game = table()
      game.put(1, 'Baru, Wurmspeaker', 'baru'); ready(game, 'baru')
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.view(game.find('bears')).power).toBe(2)
      expect(activate(game, 'baru', { green: 1, colorless: 6 }).ok).toBe(false)
      expect(activate(game, 'baru', { green: 1, colorless: 7 }).ok).toBe(true)
    })
  })

  describe('A1F Starport Security', () => {
    it('taps another target creature, costing {2} less while you control a creature with a +1/+1 counter', () => {
      const game = table()
      game.put(1, 'Starport Security', 'port'); ready(game, 'port')
      game.put(2, 'Hill Giant', 'giant')
      expect(activate(game, 'port', { white: 1, colorless: 2 }, 'giant').ok).toBe(false)
      game.find('port').plusOneCounters = 1
      const paid = activate(game, 'port', { white: 1, colorless: 1 }, 'giant')
      expect(paid.ok, paid.error).toBe(true)
      game.trigger(paid.events ?? []); game.drain()
      expect(game.find('giant').rotation).toBe(90)
    })
    it('cannot tap itself', () => {
      const game = table()
      game.put(1, 'Starport Security', 'port'); ready(game, 'port')
      expect(activate(game, 'port', { white: 1, colorless: 3 }, 'port').ok).toBe(false)
    })
  })

  describe('A1F The Duke, Rebel Sentry', () => {
    it('enters with a counter, removes a counter, and gives another creature a counter and hexproof', () => {
      const game = table()
      const result = game.run('The Duke, Rebel Sentry', {})
      expect(result.ok, result.error).toBe(true)
      const duke = game.find('The Duke, Rebel Sentry-spell')
      expect(game.view(duke).power).toBe(1)
      expect(game.view(duke).toughness).toBe(2)
      game.put(1, 'Grizzly Bears', 'bears')
      ready(game, duke.id)
      game.act(duke.id, { targetCardId: 'bears' })
      expect(game.view(game.find('bears')).power).toBe(3)
      expect(game.view(duke).power).toBe(0)
      expect(game.view(duke).toughness).toBe(1)
      expect(JSON.stringify(game.view(game.find('bears')).keywords)).toMatch(/Hexproof/)
    })
    it('cannot target itself and needs a counter to remove', () => {
      const game = table()
      const duke = game.put(1, 'The Duke, Rebel Sentry', 'duke'); ready(game, 'duke')
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.activate('duke', { targetCardId: 'duke' }).ok).toBe(false)
      expect(game.activate('duke', { targetCardId: 'bears' }).ok).toBe(false)
      expect(duke).toBeTruthy()
    })
  })
})

describe("a1g-granted-keyword-numbers", () => {
  // A1G (round 33): numeric keywords granted by a static ability: Frenzy Sliver, Lymph Sliver, Virulent Sliver.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Frenzy Sliver', 'Lymph Sliver', 'Virulent Sliver', 'Metallic Sliver', 'Muscle Sliver', 'Grizzly Bears', 'Hill Giant', 'Shock', 'Karumonix, the Rat King', 'Bog Rats']) })
  const table = () => familyTable(cards)

  describe('A1G Frenzy Sliver', () => {
    it('gives every Sliver frenzy 1: an unblocked Sliver gets +1/+0', () => {
      const game = table()
      game.put(1, 'Frenzy Sliver', 'frenzy'); const metallic = game.put(1, 'Metallic Sliver', 'metal')
      ready(game, 'metal')
      expect(game.view(metallic).power).toBe(1)
      game.attack('metal'); game.runTo('declareBlockers'); finishBlocks(game); game.drain()
      expect(game.view(game.find('metal')).power).toBe(2)
    })
    it("gives Frenzy Sliver itself frenzy 1, and 2 with two of them: the catalog number isn't added to the grant (RV33)", () => {
      const one = table()
      one.put(1, "Frenzy Sliver", "frenzy"); ready(one, "frenzy")
      one.attack("frenzy"); one.runTo("declareBlockers"); finishBlocks(one); one.drain()
      expect(one.view(one.find("frenzy")).power).toBe(2)
      const two = table()
      two.put(1, "Frenzy Sliver", "frenzy"); two.put(1, "Frenzy Sliver", "frenzy2"); ready(two, "frenzy")
      two.attack("frenzy"); two.runTo("declareBlockers"); finishBlocks(two); two.drain()
      expect(two.view(two.find("frenzy")).power).toBe(3)
    })
    it('does nothing for a non-Sliver and for a blocked Sliver', () => {
      const game = table()
      game.put(1, 'Frenzy Sliver', 'frenzy'); game.put(1, 'Metallic Sliver', 'metal'); ready(game, 'metal')
      game.put(1, 'Grizzly Bears', 'bears'); ready(game, 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.attack('metal', 'bears'); game.runTo('declareBlockers')
      block(game, 'giant', 'metal')
      finishBlocks(game); game.drain()
      expect(game.view(game.find('bears')).power).toBe(2)
      expect(game.view(game.find('metal')).power).toBe(1)
    })
  })

  describe('A1G Lymph Sliver', () => {
    it('gives every Sliver absorb 1: 1 of the damage to a Sliver is prevented', () => {
      const game = table()
      game.put(1, 'Lymph Sliver', 'lymph'); game.put(1, 'Muscle Sliver', 'muscle')
      game.run('Shock', { targetCardId: 'muscle' })
      expect(game.find('muscle')).toBeTruthy()
      const without = table()
      without.put(1, 'Muscle Sliver', 'muscle')
      without.run('Shock', { targetCardId: 'muscle' })
      expect(without.find('muscle')).toBeUndefined()
    })
  })

  describe('A1G Virulent Sliver', () => {
    it('gives every Sliver poisonous 1: combat damage to a player gives a poison counter', () => {
      const game = table()
      game.put(1, 'Virulent Sliver', 'virulent'); game.put(1, 'Muscle Sliver', 'muscle'); ready(game, 'muscle')
      game.attack('muscle'); game.runTo('declareBlockers'); finishBlocks(game)
      game.dealCombatDamage(); game.drain()
      expect(game.seats[1].poisonCounters ?? 0).toBe(1)
    })
    it('gives no poison counter for a non-Sliver', () => {
      const game = table()
      game.put(1, 'Virulent Sliver', 'virulent'); game.put(1, 'Grizzly Bears', 'bears'); ready(game, 'bears')
      game.attack('bears'); game.runTo('declareBlockers'); finishBlocks(game)
      game.dealCombatDamage(); game.drain()
      expect(game.seats[1].poisonCounters ?? 0).toBe(0)
    })
  })

  describe('A1G Karumonix, the Rat King', () => {
    it('gives other Rats you control toxic 1 and itself keeps toxic 1', () => {
      const game = table()
      game.put(1, 'Karumonix, the Rat King', 'karu'); game.put(1, 'Bog Rats', 'rats'); game.put(1, 'Grizzly Bears', 'bears')
      ready(game, 'rats'); ready(game, 'bears')
      game.attack('rats', 'bears'); game.runTo('declareBlockers'); finishBlocks(game)
      game.dealCombatDamage(); game.drain()
      expect(game.seats[1].poisonCounters ?? 0).toBe(1)
      const other = table()
      other.put(2, 'Karumonix, the Rat King', 'karu'); other.put(1, 'Bog Rats', 'rats'); ready(other, 'rats')
      other.attack('rats'); other.runTo('declareBlockers'); finishBlocks(other)
      other.dealCombatDamage(); other.drain()
      expect(other.seats[1].poisonCounters ?? 0).toBe(0)
    })
    it('looks at the top five, puts the Rat cards you choose into hand and the rest on the bottom', () => {
      const game = table()
      const ids = ['lib-1', 'lib-2', 'lib-3', 'lib-4', 'lib-5']
      game.seats[0].mainDeck = []
      for (const [index, id] of ids.entries()) game.put(1, index % 2 === 0 ? 'Bog Rats' : 'Grizzly Bears', id, 'mainDeck')
      game.put(1, 'Grizzly Bears', 'deep', 'mainDeck')
      // the top card of the library is the last card of `mainDeck`; 'deep' is the top: make it a sixth card by moving it to the bottom
      game.seats[0].mainDeck.unshift(game.seats[0].mainDeck.pop())
      const before = game.seats[0].handCards.length
      game.run('Karumonix, the Rat King', {}, {}, [['lib-1', 'lib-3']])
      expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(expect.arrayContaining(['lib-1', 'lib-3']))
      expect(game.seats[0].handCards.length).toBe(before + 2)
      expect(game.seats[0].handCards.some((card: any) => card.id === 'lib-2')).toBe(false)
      expect(game.seats[0].mainDeck.length).toBe(4)
    })
  })
})

describe("a1h-attack-tokens", () => {
  // A1H (round 33): Soaring Lightbringer.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Soaring Lightbringer', 'Grizzly Bears', 'Hill Giant']) })
  const table = () => familyTable(cards)

  describe('A1H Soaring Lightbringer', () => {
    it('makes a 1/1 Glimmer enchantment creature tapped and attacking the attacked player', () => {
      const game = table()
      game.put(1, 'Soaring Lightbringer', 'bird'); game.put(1, 'Grizzly Bears', 'bears'); ready(game, 'bears')
      game.attack('bears'); game.drain()
      const glimmer = game.seats[0].battlefieldCards.find((card: any) => card.isToken && card.name === 'Glimmer')
      expect(glimmer).toBeTruthy()
      expect(glimmer.rotation).toBe(90)
      expect(game.view(glimmer).typeLine).toMatch(/Enchantment Creature/)
      expect(game.state.attackers.some((attack: any) => attack.cardId === glimmer.id && attack.defenderSeatId === 2)).toBe(true)
      // other enchantment creatures you control have flying; Bears don't
      expect(game.view(glimmer).keywords).toContain('Flying')
      expect(game.view(game.find('bears')).keywords ?? []).not.toContain('Flying')
    })
    it('makes no token when you do not attack', () => {
      const game = table()
      game.put(1, 'Soaring Lightbringer', 'bird')
      game.drain()
      expect(game.seats[0].battlefieldCards.some((card: any) => card.name === 'Glimmer')).toBe(false)
    })
  })
})

describe("a1i-conditional-removal", () => {
  // A1I (round 33): Fatal Push (revolt) and Kaervek's Purge (X-limited target, damage to its controller).
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Fatal Push', "Kaervek's Purge", 'Llanowar Elves', 'Hill Giant', 'Serra Angel']) })
  const table = () => familyTable(cards)
  const revolt = (game: any) => { game.state.permanentLeftBattlefieldTurnBySeatId = { ...(game.state.permanentLeftBattlefieldTurnBySeatId ?? {}), 1: game.state.turnNumber } }

  describe('A1I Fatal Push', () => {
    it('destroys a creature with mana value 2 or less', () => {
      const game = table()
      game.put(2, 'Llanowar Elves', 'elves')
      game.run('Fatal Push', { targetCardId: 'elves' })
      expect(game.zone(2, 'graveyardCards')).toContain('elves')
    })
    it('leaves a mana value 4 creature without revolt and destroys it with revolt', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      game.run('Fatal Push', { targetCardId: 'giant' })
      expect(game.find('giant')).toBeTruthy()
      const second = table()
      second.put(2, 'Hill Giant', 'giant'); revolt(second)
      second.run('Fatal Push', { targetCardId: 'giant' })
      expect(second.zone(2, 'graveyardCards')).toContain('giant')
    })
    it('never destroys a mana value 5 creature, even with revolt', () => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel'); revolt(game)
      game.run('Fatal Push', { targetCardId: 'angel' })
      expect(game.find('angel')).toBeTruthy()
    })
  })

  describe("A1I Kaervek's Purge", () => {
    it('destroys a creature with mana value X and deals damage equal to its power to its controller', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      const life = game.seats[1].lifeTotal
      const cast = game.cast("Kaervek's Purge", { targetCardId: 'giant' }, { xValue: 4 })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      expect(game.seats[1].lifeTotal).toBe(life - 3)
    })
    it('cannot target a creature with another mana value', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast("Kaervek's Purge", { targetCardId: 'giant' }, { xValue: 3 }).ok).toBe(false)
    })
  })
})

describe("a1j-optional-discards", () => {
  // A1J (round 33): Hypothesizzle.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Hypothesizzle', 'Grizzly Bears', 'Hill Giant', 'Forest', 'Island']) })
  const table = () => {
    const game = familyTable(cards)
    for (const seat of game.seats) seat.mainDeck = Array.from({ length: 6 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${seat.id}-${index}`, ownerSeatId: seat.id }))
    return game
  }

  describe('A1J Hypothesizzle', () => {
    it('draws two, and discarding a nonland card deals 4 damage to the target creature', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      const before = game.seats[0].handCards.length
      const result = game.run('Hypothesizzle', {}, {}, ['bears', 'giant'])
      expect(result.ok, result.error).toBe(true)
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      expect(game.seats[0].handCards.length).toBe(before + 2 - 1)
    })
    it('deals no damage when you decline to discard or hold only lands', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      game.run('Hypothesizzle', {}, {}, ['decline'])
      expect(game.find('giant')).toBeTruthy()
      expect(game.zone(1, 'graveyardCards')).not.toContain('bears')
      const lands = table()
      lands.put(2, 'Hill Giant', 'giant'); lands.seats[0].handCards = []
      lands.run('Hypothesizzle', {}, {}, [])
      expect(lands.find('giant')).toBeTruthy()
    })
  })
})

describe("a1k-mind-roots", () => {
  // A1K (round 33): Mind Roots.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Mind Roots', 'Grizzly Bears', 'Hill Giant', 'Forest']) })
  const table = () => familyTable(cards)

  describe('A1K Mind Roots', () => {
    it('discards two cards and puts one discarded land onto the battlefield tapped under your control', () => {
      const game = table()
      game.put(2, 'Forest', 'forest', 'handCards'); game.put(2, 'Grizzly Bears', 'bears', 'handCards')
      game.seats[1].handCards = game.seats[1].handCards.filter((card: any) => ['forest', 'bears'].includes(card.id))
      const result = game.run('Mind Roots', { targetSeatId: 2 }, {}, ['forest', 'bears', ['forest']])
      expect(result.ok, result.error).toBe(true)
      const forest = game.seats[0].battlefieldCards.find((card: any) => card.id === 'forest')
      expect(forest).toBeTruthy()
      expect(forest.rotation).toBe(90)
      expect(game.zone(2, 'graveyardCards')).toContain('bears')
      expect(game.zone(2, 'graveyardCards')).not.toContain('forest')
    })
    it('puts nothing onto the battlefield when no land was discarded, even if one is already in the graveyard', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant', 'handCards'); game.put(2, 'Grizzly Bears', 'bears', 'handCards')
      game.seats[1].handCards = game.seats[1].handCards.filter((card: any) => ['giant', 'bears'].includes(card.id))
      game.put(2, 'Forest', 'old-forest', 'graveyardCards')
      game.run('Mind Roots', { targetSeatId: 2 }, {}, ['giant', 'bears'])
      expect(game.seats[0].battlefieldCards.some((card: any) => card.id === 'old-forest')).toBe(false)
      expect(game.zone(2, 'graveyardCards')).toContain('old-forest')
    })
  })
})

describe("a1l-creature-type-choices", () => {
  // A1L (round 33): "choose a creature type other than Wall": Imagecrafter, Mistform Mutant, Standardize, Mistform Warchief.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Imagecrafter', 'Mistform Mutant', 'Standardize', 'Mistform Warchief', 'Grizzly Bears', 'Hill Giant', 'Giant Growth']) })
  const table = () => familyTable(cards)
  const types = (game: any, id: string) => game.view(game.find(id)).typeLine

  describe('A1L Imagecrafter and Mistform Mutant', () => {
    it('Imagecrafter makes a target creature the chosen type until end of turn', () => {
      const game = table()
      game.put(1, 'Imagecrafter', 'crafter'); ready(game, 'crafter'); game.put(2, 'Grizzly Bears', 'bears')
      game.act('crafter', { targetCardId: 'bears' }, ['Goblin'])
      expect(types(game, 'bears')).toMatch(/Goblin/)
      expect(types(game, 'bears')).not.toMatch(/Bear/)
    })
    it('refuses Wall as the chosen type', () => {
      const game = table()
      game.put(1, 'Imagecrafter', 'crafter'); ready(game, 'crafter'); game.put(2, 'Grizzly Bears', 'bears')
      const result = game.activate('crafter', { targetCardId: 'bears' })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.resolve()
      const choice = game.state.pendingKeywordChoice
      expect(choice?.decision?.excludeCreatureTypes ?? choice?.excludeCreatureTypes).toEqual(['Wall'])
      expect(() => game.answer(choice.chooserSeatId, { value: 'wall' })).toThrow(/other than Wall/)
      expect(types(game, 'bears')).toMatch(/Bear/)
    })
    it('Mistform Mutant does the same for {1}{U}', () => {
      const game = table()
      game.put(1, 'Mistform Mutant', 'mutant'); game.put(2, 'Hill Giant', 'giant')
      game.act('mutant', { targetCardId: 'giant' }, ['Elf'])
      expect(types(game, 'giant')).toMatch(/Elf/)
      expect(types(game, 'giant')).not.toMatch(/Giant/)
    })
  })

  describe('A1L Standardize', () => {
    it('makes each creature the chosen type until end of turn', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      game.run('Standardize', {}, {}, ['Elf'])
      expect(types(game, 'bears')).toMatch(/Elf/)
      expect(types(game, 'giant')).toMatch(/Elf/)
      expect(types(game, 'giant')).not.toMatch(/Giant/)
    })
  })

  describe('A1L Mistform Warchief', () => {
    it('becomes the chosen type for {T}', () => {
      const game = table()
      game.put(1, 'Mistform Warchief', 'chief'); ready(game, 'chief')
      game.act('chief', { index: 0 }, ['Elf'])
      expect(types(game, 'chief')).toMatch(/Elf/)
    })
    it('makes creature spells that share a creature type with it cost {1} less, and no others', () => {
      const pool = (game: any, mana: Record<string, number>) => { for (const seat of game.seats) Object.assign(seat.manaCounters, { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }, mana) }
      const game = table()
      game.put(1, 'Mistform Warchief', 'chief')
      pool(game, { blue: 2, colorless: 3 })
      const cast = game.castRaw(1, 'Mistform Mutant', 'mutant-spell', {}); expect(cast.ok, cast.error).toBe(true)
      const full = table()
      full.put(1, 'Mistform Warchief', 'chief')
      pool(full, { blue: 2, colorless: 2 })
      expect(full.castRaw(1, 'Mistform Mutant', 'mutant-spell', {}).ok).toBe(false)
      const other = table()
      other.put(1, 'Mistform Warchief', 'chief')
      pool(other, { green: 1 })
      expect(other.castRaw(1, 'Grizzly Bears', 'bears-spell', {}).ok).toBe(false)
    })
  })
})

describe("a1m-linked-player-triggers", () => {
  // A1M (round 33): an enter trigger's target player remembered for the leave trigger: Soul Scourge, Laquatus's Champion.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Soul Scourge', "Laquatus's Champion"]) })
  const table = () => familyTable(cards)

  describe('A1M Soul Scourge and Laquatus\'s Champion', () => {
    it('Soul Scourge: the target player loses 3 life, and gains 3 when it leaves the battlefield', () => {
      const game = table()
      const life = game.seats[1].lifeTotal
      const result = game.run('Soul Scourge', {}, {}, ['2'])
      expect(result.ok, result.error).toBe(true)
      expect(game.seats[1].lifeTotal).toBe(life - 3)
      game.kill('Soul Scourge-spell'); game.drain()
      expect(game.seats[1].lifeTotal).toBe(life)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it("Laquatus's Champion: the same player gets the 6 life back, even when it targeted you", () => {
      const game = table()
      const own = game.seats[0].lifeTotal
      const result = game.run("Laquatus's Champion", {}, {}, ['1'])
      expect(result.ok, result.error).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(own - 6)
      game.kill("Laquatus's Champion-spell"); game.drain()
      expect(game.seats[0].lifeTotal).toBe(own)
      expect(game.seats[1].lifeTotal).toBe(20)
    })
    it('gains nothing for a player who was never targeted', () => {
      const game = table()
      game.put(1, 'Soul Scourge', 'scourge')
      game.kill('scourge'); game.drain()
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.seats[1].lifeTotal).toBe(20)
    })
  })
})

describe("a1n-neighbour-spells", () => {
  // A1N (round 33): Seed Spark, Sizzling Barrage, To the Slaughter.
  let cards: Map<string, any>
  const NAMES = ['Seed Spark', 'Sizzling Barrage', 'To the Slaughter', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Pacifism', 'Jace Beleren', 'Lightning Bolt', 'Forest', 'Divination', 'Llanowar Elves']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards)
  const pool = (game: any, mana: Record<string, number>) => { for (const seat of game.seats) Object.assign(seat.manaCounters, { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }, mana) }
  const saprolings = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.isToken && card.name === 'Saproling').length

  describe('A1N Seed Spark', () => {
    it('destroys an artifact; with {G} spent it also makes two Saprolings', () => {
      const game = table()
      game.put(2, 'Sol Ring', 'ring'); pool(game, { white: 1, green: 3 })
      const cast = game.castRaw(1, 'Seed Spark', 'spark', { targetCardId: 'ring' }); expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('ring')
      expect(saprolings(game)).toBe(2)
    })
    it('makes no Saprolings when {G} was not spent', () => {
      const game = table()
      game.put(2, 'Pacifism', 'pacifism'); pool(game, { white: 4 })
      const cast = game.castRaw(1, 'Seed Spark', 'spark', { targetCardId: 'pacifism' }); expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('pacifism')
      expect(saprolings(game)).toBe(0)
    })
  })

  describe('A1N Sizzling Barrage', () => {
    it('deals 4 damage to a creature that blocked this turn, and cannot target one that did not', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'attacker'); game.put(2, 'Hill Giant', 'blocker'); game.put(2, 'Grizzly Bears', 'idle')
      game.attack('attacker'); game.runTo('declareBlockers'); block(game, 'blocker', 'attacker'); finishBlocks(game)
      expect(game.cast('Sizzling Barrage', { targetCardId: 'idle' }).ok).toBe(false)
      const cast = game.cast('Sizzling Barrage', { targetCardId: 'blocker' }); expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.zone(2, 'graveyardCards')).toContain('blocker')
    })
  })

  describe('A1N To the Slaughter', () => {
    it('the target player chooses a creature or planeswalker to sacrifice', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Jace Beleren', 'jace')
      game.run('To the Slaughter', { targetSeatId: 2 }, {}, ['jace'])
      expect(game.zone(2, 'graveyardCards')).toContain('jace')
      expect(game.find('bears')).toBeTruthy()
    })
    it('with delirium the player sacrifices a creature and a planeswalker', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Jace Beleren', 'jace')
      for (const [name, id] of [['Sol Ring', 'g1'], ['Lightning Bolt', 'g2'], ['Divination', 'g3'], ['Forest', 'g4'], ['Grizzly Bears', 'g5']]) game.put(1, name, id, 'graveyardCards')
      game.run('To the Slaughter', { targetSeatId: 2 }, {}, [])
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['bears', 'jace']))
    })
  })
})
