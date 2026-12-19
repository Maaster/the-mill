// Consolidated test suite (1 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { findBattlefieldCard } from '../server/rules-characteristics.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { destroyCreatureForRules } from '../server/rules-state/rules-destruction.mjs'
import { activateLandAbility } from '../server/rules-engine.mjs'
import { sacrificePermanentForRules } from '../server/rules-state.mjs'
import { attack, block, dealCombatDamage, pass, ready, runTo } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("v3a-first-names", () => {
  // V3A: Wild Unraveling, Rune of Might, Reborn Hero, Vadrik, Brimstone Vandal, Sunrise Cavalier, Celestus Sanctifier, Obsessive Astronomer, Kumano's Blessing, Anzrag, the Quake-Mole, Nemesis of Mortals, Alexi, Zephyr Mage, Arbiter of Knollridge, Shaman of Forgotten Ways, Treetop Sentries, Ulamog's Reclaimer.
  const NAMES = ['Wild Unraveling', 'Rune of Might', 'Reborn Hero', 'Dream Prowler', 'Yuan-Ti Malison', 'Bring the Ending', 'Bramble Sovereign', 'Storm Entity', 'Effortless Master', 'Rise and Shine', 'Sol Ring', 'Palisade Giant', 'Neverending Torment', 'Myojin of Roaring Blades', "Brigid's Command", 'Goldmeadow Harrier', 'Insist', 'Counterspell', 'Zombie Scavengers', 'Bedrock Tortoise', 'Temporal Extortion', 'Sorcerous Squall', 'Fiery Encore', 'High Seas', 'Detention Sphere', 'Bleeding Effect', 'Wind Drake', 'Craw Wurm', "Death's Approach", 'Serra Angel', 'Arachnoform', 'Shadow in the Warp', 'Serum-Core Chimera', 'Chandra, Torch of Defiance', 'Desert Were-Worm', 'Mountain', 'Endless Foot Assault', "Uro, Titan of Nature's Wrath", 'Silver Surfer, Cosmic Voyager', 'Collective Voyage', 'Forest', 'Vadrik, Astral Archmage', 'Brimstone Vandal', 'Sunrise Cavalier', 'Celestus Sanctifier', 'Obsessive Astronomer', 'Divination', "Kumano's Blessing", 'Prodigal Sorcerer', 'Anzrag, the Quake-Mole', 'Nemesis of Mortals', 'Alexi, Zephyr Mage', 'Arbiter of Knollridge', 'Shaman of Forgotten Ways', 'Treetop Sentries', "Ulamog's Reclaimer", 'Bonesplitter', 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant', 'Island', 'Zombify']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const bolt = (game: any) => {
    const cast = game.castRaw(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 }); expect(cast.ok, cast.error).toBe(true)
    game.state.prioritySeatId = 1
    return game.state.stack.find((item: any) => item.sourceCardId === 'bolt').id
  }
  const unravel = (game: any, stackId: string, costs: any) =>
    game.castRaw(1, 'Wild Unraveling', 'unravel', { targetStackObjectId: stackId, stackObjectId: stackId }, costs ? { costs } : undefined)

  describe('V3A Wild Unraveling', () => {
    it('counters the target spell after blighting 2 (two -1/-1 counters on one creature)', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant')
      const life = game.seats[0].lifeTotal
      const stackId = bolt(game)
      const result = unravel(game, stackId, { additionalChoice: 0, payments: [{ cardIds: ['giant'] }] }); expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(getCounterAmount(game.find('giant'), '-1/-1')).toBe(2)
      expect(game.seats[0].lifeTotal).toBe(life)
      expect(game.zone(2, 'graveyardCards')).toContain('bolt')
    })
    it('counters the target spell after paying {1} more, with no counters', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant')
      const result = unravel(game, bolt(game), { additionalChoice: 1 }); expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(getCounterAmount(game.find('giant'), '-1/-1')).toBe(0)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('cannot be cast without choosing the cost, or by blighting with no creature', () => {
      const game = table()
      const stackId = bolt(game)
      expect(unravel(game, stackId, undefined).ok).toBe(false)
      expect(unravel(game, stackId, { additionalChoice: 0 }).ok).toBe(false)
    })
  })

  const keywords = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? [])
  describe('V3A Rune of Might', () => {
    it('draws on entering and gives +1/+1 and trample to an enchanted creature', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      const hand = game.zone(1, 'handCards').length
      game.run('Rune of Might', { targetCardId: 'bears' })
      expect(game.zone(1, 'handCards').length).toBe(hand + 1)
      expect(game.view(game.find('bears'))).toMatchObject({ power: 3, toughness: 3 })
      expect(keywords(game, 'bears')).toContain('Trample')
    })
    it('on an Equipment, only the equipped creature gets +1/+1 and trample', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Bonesplitter', 'bone')
      game.run('Rune of Might', { targetCardId: 'bone' })
      expect(game.view(game.find('bears'))).toMatchObject({ power: 2, toughness: 2 })
      expect(keywords(game, 'bears')).not.toContain('Trample')
      game.find('bone').attachedToCardId = 'bears'
      expect(game.view(game.find('bears')).toughness).toBe(3)
      expect(keywords(game, 'bears')).toContain('Trample')
    })
  })

  describe('V3A Reborn Hero', () => {
    const fill = (game: any, n: number) => { for (let i = 0; i < n; i++) game.put(1, 'Island', `gy${i}`, 'graveyardCards') }
    it('with seven cards in your graveyard, dying lets you pay {W}{W} to return it to the battlefield', () => {
      const game = table()
      game.put(1, 'Reborn Hero', 'hero'); fill(game, 7)
      game.kill('hero'); game.drain(['pay'])
      expect(game.onBattlefield(1, 'hero')).toBeTruthy()
      expect(game.zone(1, 'graveyardCards')).not.toContain('hero')
    })
    it('the threshold is not an intervening if: once triggered with seven cards it still returns if the graveyard shrinks before it resolves', () => {
      const game = table()
      game.put(1, 'Reborn Hero', 'hero'); fill(game, 7)
      game.kill('hero')
      expect(game.state.stack.length).toBeGreaterThan(0)
      const seat = game.seats[0]
      seat.graveyardCards = seat.graveyardCards.filter((c: any) => c.id === 'hero' || c.id === 'gy0' || c.id === 'gy1')
      game.drain(['pay'])
      expect(game.onBattlefield(1, 'hero')).toBeTruthy()
    })
    it('stays in the graveyard when the payment is declined, or with fewer than seven cards', () => {
      const declined = table()
      declined.put(1, 'Reborn Hero', 'hero'); fill(declined, 7)
      declined.kill('hero'); declined.drain(['decline'])
      expect(declined.onBattlefield(1, 'hero')).toBeUndefined()
      const few = table()
      few.put(1, 'Reborn Hero', 'hero'); fill(few, 6)
      few.kill('hero'); few.drain([])
      expect(few.onBattlefield(1, 'hero')).toBeUndefined()
      expect(few.zone(1, 'graveyardCards')).toContain('hero')
    })
  })

  describe("V3A Ulamog's Reclaimer", () => {
    it('puts an opponent-owned exiled card into its graveyard, then returns the target instant or sorcery card to your hand', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'exiled', 'exileCards'); game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards')
      game.run("Ulamog's Reclaimer", {}, {}, ['bolt', ['exiled']])
      expect(game.zone(2, 'graveyardCards')).toContain('exiled')
      expect(game.zone(1, 'handCards')).toContain('bolt')
      expect(game.zone(1, 'graveyardCards')).not.toContain('bolt')
    })
    it('returns nothing when you decline to put a card from exile into a graveyard', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'exiled', 'exileCards'); game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards')
      game.run("Ulamog's Reclaimer", {}, {}, ['bolt', []])
      expect(game.zone(2, 'exileCards')).toContain('exiled')
      expect(game.zone(1, 'graveyardCards')).toContain('bolt')
    })
    it('cannot target a creature card or an opponent\'s graveyard card', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards'); game.put(2, 'Lightning Bolt', 'theirs', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'exiled', 'exileCards')
      game.run("Ulamog's Reclaimer", {}, {}, [])
      expect(game.zone(2, 'exileCards')).toContain('exiled')
      expect(game.zone(1, 'handCards')).not.toContain('bears')
      expect(game.zone(2, 'graveyardCards')).toContain('theirs')
    })
  })

  describe('V3A Treetop Sentries', () => {
    it('foraging by exiling three cards from your graveyard draws a card', () => {
      const game = table()
      for (const id of ['g1', 'g2', 'g3', 'g4']) game.put(1, 'Island', id, 'graveyardCards')
      const library = game.seats[0].mainDeck.length
      game.run('Treetop Sentries', {}, {}, ['yes', ['g1', 'g2', 'g3']])
      expect(game.zone(1, 'exileCards').sort()).toEqual(['g1', 'g2', 'g3'])
      expect(library - game.seats[0].mainDeck.length).toBe(1)
    })
    it('foraging by sacrificing a Food draws a card; declining or being unable draws nothing', () => {
      const food = table()
      const token = food.put(1, 'Bonesplitter', 'food'); token.type_line = 'Token Artifact — Food'; token.isToken = true
      const library = food.seats[0].mainDeck.length
      food.run('Treetop Sentries', {}, {}, ['yes'])
      expect(food.zone(1, 'battlefieldCards')).not.toContain('food')
      expect(library - food.seats[0].mainDeck.length).toBe(1)
      const declined = table()
      for (const id of ['g1', 'g2', 'g3']) declined.put(1, 'Island', id, 'graveyardCards')
      const before = declined.seats[0].mainDeck.length
      declined.run('Treetop Sentries', {}, {}, ['no'])
      expect(declined.zone(1, 'exileCards')).toEqual([])
      const unable = table()
      for (const id of ['g1', 'g2']) unable.put(1, 'Island', id, 'graveyardCards')
      unable.run('Treetop Sentries')
      expect(declined.seats[0].mainDeck.length).toBe(before)
      expect(unable.zone(1, 'handCards').length).toBe(declined.zone(1, 'handCards').length)
    })
  })

  describe('V3A Arbiter of Knollridge', () => {
    it("makes each player's life total the highest among all players, in both directions", () => {
      const game = table()
      game.seats[0].lifeTotal = 12; game.seats[1].lifeTotal = 31
      game.run('Arbiter of Knollridge')
      expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([31, 31])
      const other = table()
      other.seats[0].lifeTotal = 25; other.seats[1].lifeTotal = 5
      other.run('Arbiter of Knollridge')
      expect(other.seats.map((seat: any) => seat.lifeTotal)).toEqual([25, 25])
    })
  })

  describe('V3A Shaman of Forgotten Ways', () => {
    it('formidable: each life total becomes the number of creatures that player controls, only with total power 8 or greater', () => {
      const game = table()
      game.put(1, 'Hill Giant', 's1'); game.put(1, 'Hill Giant', 's2'); game.put(1, 'Hill Giant', 's3'); game.put(1, 'Shaman of Forgotten Ways', 'shaman'); game.put(2, 'Grizzly Bears', 'b1')
      game.seats[0].manaCounters.green = 20
      game.act('shaman', { index: 1 }); game.drain()
      expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([4, 1])
      expect(game.find('shaman').rotation).toBe(90)
    })
    it('formidable cannot be activated with total power under 8', () => {
      const game = table()
      game.put(1, 'Hill Giant', 's1'); game.put(1, 'Shaman of Forgotten Ways', 'shaman')
      const result = game.activate('shaman', { index: 1 })
      expect(result.ok).toBe(false)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('{T}: adds two mana of any colors, spendable on creature spells only', () => {
      const game = table()
      game.put(1, 'Shaman of Forgotten Ways', 'shaman')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const result = game.activate('shaman', { index: 0, colors: ['green', 'red'] }); expect(result.ok, result.error).toBe(true)
      if (game.state.stack.length) game.resolve()
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const pool = game.seats[0].restrictedManaCounters['creature']
      expect([pool.green, pool.red]).toEqual([1, 1])
      expect(game.castRaw(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }).ok).toBe(false)
      expect(game.castRaw(1, 'Grizzly Bears', 'bears', {}).ok).toBe(true)
    })
  })

  describe('V3A Alexi, Zephyr Mage', () => {
    it('returns X target creatures to their owners\' hands, discarding two cards and tapping', () => {
      const game = table()
      game.put(1, 'Alexi, Zephyr Mage', 'alexi'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears'); game.put(1, 'Island', 'h1', 'handCards'); game.put(1, 'Island', 'h2', 'handCards')
      const result = game.activate('alexi', { xValue: 2, targetCardIds: ['giant', 'bears'], costPayments: [{ cardIds: ['h1', 'h2'] }] }); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.zone(2, 'handCards')).toEqual(expect.arrayContaining(['giant', 'bears']))
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['h1', 'h2']))
      expect(game.find('alexi').rotation).toBe(90)
    })
    it('needs exactly X targets and two cards to discard', () => {
      const game = table()
      game.put(1, 'Alexi, Zephyr Mage', 'alexi'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears'); game.put(1, 'Island', 'h1', 'handCards')
      expect(game.activate('alexi', { xValue: 2, targetCardIds: ['giant'], costPayments: [{ cardIds: ['h1'] }] }).ok).toBe(false)
      expect(game.activate('alexi', { xValue: 1, targetCardIds: ['giant'], costPayments: [{ cardIds: ['h1'] }] }).ok).toBe(false)
      expect(game.zone(2, 'battlefieldCards')).toEqual(expect.arrayContaining(['giant', 'bears']))
    })
  })

  describe('V3A Nemesis of Mortals', () => {
    const pool = (game: any, generic: number) => { game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 2, colorless: generic } }
    it('costs {1} less to cast for each creature card in your graveyard (not other cards)', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'c1', 'graveyardCards'); game.put(1, 'Hill Giant', 'c2', 'graveyardCards'); game.put(1, 'Island', 'i1', 'graveyardCards'); game.put(2, 'Hill Giant', 'theirs', 'graveyardCards')
      pool(game, 1)
      expect(game.castRaw(1, 'Nemesis of Mortals', 'n1', {}).ok).toBe(false)
      pool(game, 2)
      const cast = game.castRaw(1, 'Nemesis of Mortals', 'n2', {}); expect(cast.ok, cast.error).toBe(true)
    })
    it('Monstrosity 5 costs {1} less for each creature card in your graveyard and works once', () => {
      const game = table()
      game.put(1, 'Nemesis of Mortals', 'nem'); game.put(1, 'Grizzly Bears', 'c1', 'graveyardCards'); game.put(1, 'Hill Giant', 'c2', 'graveyardCards')
      pool(game, 4)
      expect((activateLandAbility(game.seats, game.state, 1, 'nem', 0) as any).ok).toBe(false)
      pool(game, 5)
      const done = activateLandAbility(game.seats, game.state, 1, 'nem', 0) as any; expect(done.ok, done.error).toBe(true)
      game.drain()
      expect(game.find('nem').plusOneCounters).toBe(5)
    })
  })

  describe('V3A Anzrag, the Quake-Mole', () => {
    it('when blocked, untaps each creature you control and adds one combat phase; an unblocked Anzrag does not', () => {
      const game = table()
      game.put(1, 'Anzrag, the Quake-Mole', 'anzrag'); const mate = game.put(1, 'Grizzly Bears', 'mate'); game.put(2, 'Hill Giant', 'giant')
      ready(game, 'anzrag'); attack(game, 'anzrag'); game.drain()
      mate.rotation = 90
      runTo(game, 'declareBlockers'); block(game, 'giant', 'anzrag'); pass(game, 1); pass(game, 2); game.drain()
      expect(mate.rotation).toBe(0)
      expect(game.state.additionalCombatPhasesPending).toBe(1)
      const open = table()
      open.put(1, 'Anzrag, the Quake-Mole', 'anzrag')
      ready(open, 'anzrag'); attack(open, 'anzrag'); open.drain(); runTo(open, 'declareBlockers'); pass(open, 1); pass(open, 2); open.drain()
      expect(open.state.additionalCombatPhasesPending ?? 0).toBe(0)
    })
    it('{3}{R}{R}{G}{G}: must be blocked this turn if able', () => {
      const game = table()
      game.put(1, 'Anzrag, the Quake-Mole', 'anzrag')
      expect(JSON.stringify(game.view(game.find('anzrag')).keywords)).not.toContain('Must be blocked')
      game.act('anzrag', { index: 0 })
      expect(JSON.stringify(game.view(game.find('anzrag')).keywords)).toContain('Must be blocked')
    })
  })

  describe("V3A Kumano's Blessing", () => {
    it('exiles a creature dealt damage by the enchanted creature this turn when it would die, even if something else kills it', () => {
      const game = table()
      game.put(1, 'Prodigal Sorcerer', 'mine'); game.put(2, 'Grizzly Bears', 'bear'); game.put(2, 'Grizzly Bears', 'other')
      game.run("Kumano's Blessing", { targetCardId: 'mine' })
      game.act('mine', { targetCardId: 'bear' })
      game.run('Lightning Bolt', { targetCardId: 'bear' })
      expect(game.zone(2, 'exileCards')).toContain('bear')
      expect(game.zone(2, 'graveyardCards')).not.toContain('bear')
      game.run('Lightning Bolt', { targetCardId: 'other' })
      expect(game.zone(2, 'graveyardCards')).toContain('other')
    })
    it('does nothing for damage dealt by a creature that is not enchanted', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'mine'); game.put(1, 'Prodigal Sorcerer', 'bare'); game.put(2, 'Grizzly Bears', 'bear')
      game.run("Kumano's Blessing", { targetCardId: 'mine' })
      game.act('bare', { targetCardId: 'bear' })
      game.run('Lightning Bolt', { targetCardId: 'bear' })
      expect(game.zone(2, 'graveyardCards')).toContain('bear')
    })
  })

  describe('V3A day and night names', () => {
    const nightFall = (game: any) => { game.state.dayNight = 'day'; game.trigger([{ type: 'day-night-changed', previousDayNight: 'day', dayNight: 'night' }]) }
    const cast = (game: any, name: string, answers: any[] = []) => { game.run(name, {}, {}, answers); return game }
    it('each of them makes it day as it enters when it is neither', () => {
      for (const name of ['Vadrik, Astral Archmage', 'Brimstone Vandal', 'Sunrise Cavalier', 'Celestus Sanctifier', 'Obsessive Astronomer']) {
        const game = table(); game.run(name)
        expect(game.state.dayNight, name).toBe('day')
      }
    })
    it('Vadrik gets a +1/+1 counter when day becomes night, and spells cost {X} less, X its power', () => {
      const game = table()
      game.run('Vadrik, Astral Archmage'); game.mana()
      const vadrik = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Vadrik, Astral Archmage')
      expect(game.view(vadrik).power).toBe(1)
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 }
      expect(game.castRaw(1, 'Divination', 'div1', {}).ok).toBe(false)
      game.state.dayNight = 'night'; game.trigger([{ type: 'day-night-changed', previousDayNight: 'day', dayNight: 'night' }]); game.drain()
      expect(game.view(vadrik).power).toBe(2)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 }
      expect(game.castRaw(1, 'Divination', 'div2', {}).ok).toBe(false)
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 }
      const spell = game.castRaw(1, 'Divination', 'div3', {}); expect(spell.ok, spell.error).toBe(true)
    })
    it('Brimstone Vandal deals 1 damage to each opponent when the day changes, and nothing for the first day', () => {
      const game = table(); cast(game, 'Brimstone Vandal')
      expect(game.seats[1].lifeTotal).toBe(20)
      nightFall(game); game.drain()
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('Sunrise Cavalier puts a +1/+1 counter on target creature you control', () => {
      const game = table(); game.put(1, 'Grizzly Bears', 'bears'); cast(game, 'Sunrise Cavalier')
      nightFall(game); game.drain(['bears'])
      expect(game.view(game.find('bears')).power).toBe(3)
    })
    it('Celestus Sanctifier puts one of the top two cards into your graveyard', () => {
      const game = table(); cast(game, 'Celestus Sanctifier')
      game.seats[0].mainDeck = []; for (const id of ['t1', 't2', 't3']) game.put(1, 'Island', id, 'mainDeck')
      nightFall(game); game.drain(['t2'])
      expect(game.zone(1, 'graveyardCards')).toEqual(['t2'])
      expect(game.zone(1, 'mainDeck')).toEqual(['t1', 't3'])
    })
    it('Obsessive Astronomer discards up to two cards, then draws that many', () => {
      const game = table(); cast(game, 'Obsessive Astronomer')
      game.put(1, 'Island', 'h1', 'handCards'); game.put(1, 'Island', 'h2', 'handCards')
      const before = game.seats[0].handCards.length
      nightFall(game); game.drain(['2', 'h1', 'h2'])
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['h1', 'h2']))
      expect(game.seats[0].handCards.length).toBe(before)
      const none = table(); cast(none, 'Obsessive Astronomer'); none.put(1, 'Island', 'h1', 'handCards')
      nightFall(none); none.drain(['0'])
      expect(none.zone(1, 'graveyardCards')).toEqual([])
    })
  })

  describe('V3A Collective Voyage', () => {
    const filled = () => {
      const game = table()
      for (const seat of game.seats) for (let index = 0; index < 6; index += 1) game.put(seat.id, 'Forest', `f${seat.id}-${index}`, 'mainDeck')
      return game
    }
    it('every player searches for up to X basic lands, X the total paid by all players, onto the battlefield tapped', () => {
      const game = filled()
      game.run('Collective Voyage', {}, {}, ['2', 'pay', '1', 'pay', ['f1-0', 'f1-1', 'f1-2'], ['f2-0', 'f2-1', 'f2-2']])
      expect(game.zone(1, 'battlefieldCards')).toEqual(expect.arrayContaining(['f1-0', 'f1-1', 'f1-2']))
      expect(game.zone(2, 'battlefieldCards')).toEqual(expect.arrayContaining(['f2-0', 'f2-1', 'f2-2']))
      expect(game.find('f2-1').rotation).toBe(90)
      expect(game.zone(1, 'battlefieldCards')).not.toContain('f1-3')
    })
    it('nobody paying finds nothing', () => {
      const game = filled()
      game.run('Collective Voyage', {}, {}, ['0', '0'])
      expect(game.zone(1, 'battlefieldCards')).toEqual([])
      expect(game.zone(2, 'battlefieldCards')).toEqual([])
    })
  })

  describe('V3A Silver Surfer, Cosmic Voyager', () => {
    it('exiles any number of other permanents you control and returns them at the next end step, lands tapped', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Island', 'island'); game.put(1, 'Bonesplitter', 'bone'); game.put(2, 'Hill Giant', 'giant')
      game.run('Silver Surfer, Cosmic Voyager', {}, {}, [['bears', 'island']])
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['bears', 'island']))
      expect(game.zone(1, 'battlefieldCards')).toEqual(expect.arrayContaining(['bone']))
      expect(game.zone(2, 'battlefieldCards')).toContain('giant')
      game.trigger([{ type: 'end-step-begins', cardId: 'bears', seatId: 1 }, { type: 'end-step-begins', cardId: 'island', seatId: 1 }]); game.drain()
      expect(game.zone(1, 'battlefieldCards')).toEqual(expect.arrayContaining(['bears', 'island']))
      expect(game.find('island').rotation).toBe(90)
      expect(game.find('bears').rotation ?? 0).toBe(0)
    })
    it('can target no permanents, and never itself', () => {
      const game = table()
      game.run('Silver Surfer, Cosmic Voyager', {}, {}, [])
      expect(game.zone(1, 'exileCards')).toEqual([])
      expect(game.seats[0].battlefieldCards.some((card: any) => card.name === 'Silver Surfer, Cosmic Voyager')).toBe(true)
    })
  })

  describe("V3A Uro, Titan of Nature's Wrath", () => {
    const URO = "Uro, Titan of Nature's Wrath"
    const escape = (game: any, mana: any) => {
      const card = game.put(1, URO, 'uro', 'graveyardCards')
      const fodder = ['f1', 'f2', 'f3', 'f4', 'f5']
      for (const id of fodder) game.put(1, 'Island', id, 'graveyardCards')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana }
      return castSpell(game.seats, game.state, 1, 'uro', getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'escape', escapeCardIds: fodder }) as any
    }
    it('cast from the hand: it gains 3 life, draws, may put a land onto the battlefield, then is sacrificed', () => {
      const game = table()
      game.put(1, 'Island', 'land', 'handCards')
      game.run(URO, {}, {}, ['land'])
      expect(game.seats[0].lifeTotal).toBe(23)
      expect(game.zone(1, 'battlefieldCards')).toContain('land')
      expect(game.seats[0].battlefieldCards.some((card: any) => card.name === URO)).toBe(false)
      expect(game.zone(1, 'graveyardCards').length).toBe(1)
    })
    it('escape costs {G}{G}{U}{U} and five other cards: with it, Uro stays on the battlefield', () => {
      const lacking = table()
      expect(escape(lacking, { green: 2, blue: 1 }).ok).toBe(false)
      const game = table()
      const result = escape(game, { green: 2, blue: 2 }); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain([])
      expect(game.seats[0].battlefieldCards.some((card: any) => card.name === URO || card.id === 'uro')).toBe(true)
      expect(game.zone(1, 'exileCards')).toHaveLength(5)
      expect(game.seats[0].lifeTotal).toBe(23)
    })
    it('attacking gains 3 life and draws a card again', () => {
      const game = table()
      const result = escape(game, { green: 2, blue: 2 }); game.trigger(result.events ?? []); game.drain([])
      ready(game, 'uro'); attack(game, 'uro'); game.drain([])
      expect(game.seats[0].lifeTotal).toBe(26)
    })
  })

  describe('V3A Endless Foot Assault', () => {
    const castSquad = (game: any, mana: any, squadCount: number) => {
      const card = game.put(1, 'Endless Foot Assault', 'efa', 'handCards')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana }
      return castSpell(game.seats, game.state, 1, 'efa', getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { squadCount }) as any
    }
    it('pays {1}{W} for each squad payment and makes that many token copies; each copy attacks with Ninjas too', () => {
      const game = table()
      const result = castSquad(game, { white: 4, colorless: 4 }, 1); expect(result.ok, result.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).reduce((total: number, value: any) => total + value, 0)).toBe(3)
      game.trigger(result.events ?? []); game.drain([])
      const copies = game.seats[0].battlefieldCards.filter((card: any) => card.isToken && card.name === 'Endless Foot Assault')
      expect(copies).toHaveLength(1)
      game.put(1, 'Grizzly Bears', 'bears')
      ready(game, 'bears'); attack(game, 'bears'); game.drain([])
      const ninjas = game.seats[0].battlefieldCards.filter((card: any) => card.isToken && card.name === 'Ninja')
      expect(ninjas).toHaveLength(2)
      expect(ninjas.every((card: any) => card.rotation === 90 && card.colors?.includes('B'))).toBe(true)
      expect(game.state.attackers).toContainEqual(expect.objectContaining({ cardId: ninjas[0].id, defenderSeatId: 2 }))
    })
    it('cannot pay for squad without the extra mana', () => {
      const game = table()
      expect(castSquad(game, { white: 1, colorless: 2 }, 1).ok).toBe(false)
    })
  })

  describe('V3A Desert Were-Worm', () => {
    const army = (mountains: number, giants: number) => {
      const game = table()
      game.put(1, 'Desert Were-Worm', 'worm')
      for (let i = 0; i < mountains; i += 1) game.put(1, 'Mountain', `m${i}`)
      for (let i = 0; i < giants; i += 1) game.put(1, 'Hill Giant', `g${i}`)
      return game
    }
    it('gets +2/+0 for each Mountain you control', () => {
      const game = army(3, 0)
      expect(game.view(game.find('worm')).power).toBe(6)
    })
    it('attacking with total power 12 or greater untaps the attackers and adds a combat phase, once each turn', () => {
      const game = army(3, 2)
      for (const id of ['worm', 'g0', 'g1']) ready(game, id)
      attack(game, 'worm', 'g0', 'g1'); game.drain([])
      expect(game.state.additionalCombatPhasesPending).toBe(1)
      for (const id of ['worm', 'g0', 'g1']) expect(game.find(id).rotation ?? 0).toBe(0)
    })
    it('RV36S: no intervening if: an attacker removed in response, the trigger still untaps the rest and adds the combat', () => {
      const game = army(3, 2)
      for (const id of ['worm', 'g0', 'g1']) ready(game, id)
      attack(game, 'worm', 'g0', 'g1')
      expect(game.state.stack.length).toBeGreaterThan(0)
      game.kill('g1')
      game.drain([])
      expect(game.state.additionalCombatPhasesPending).toBe(1)
      for (const id of ['worm', 'g0']) expect(game.find(id).rotation ?? 0).toBe(0)
    })
    it('does nothing with total power under 12', () => {
      const game = army(3, 1)
      for (const id of ['worm', 'g0']) ready(game, id)
      attack(game, 'worm', 'g0'); game.drain([])
      expect(game.state.additionalCombatPhasesPending ?? 0).toBe(0)
    })
  })

  describe('V3A Serum-Core Chimera', () => {
    const oil = (game: any) => game.find('chimera').oilCounters ?? 0
    it('gets an oil counter for each noncreature spell you cast, not for a creature spell', () => {
      const game = table()
      game.put(1, 'Serum-Core Chimera', 'chimera')
      game.run('Lightning Bolt', { targetSeatId: 2 })
      expect(oil(game)).toBe(1)
      game.run('Grizzly Bears')
      expect(oil(game)).toBe(1)
    })
    it('removing three oil counters draws a card; discarding a nonland card deals 3 damage to the target creature or planeswalker', () => {
      const game = table()
      game.put(1, 'Serum-Core Chimera', 'chimera'); game.find('chimera').oilCounters = 3
      game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      const hand = game.seats[0].handCards.length
      game.act('chimera', {}, ['bears', 'giant'])
      expect(oil(game)).toBe(0)
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      expect(game.seats[0].handCards.length).toBe(hand + 1 - 1)
    })
    it('does nothing more when you decline to discard, and cannot be activated with two oil counters', () => {
      const game = table()
      game.put(1, 'Serum-Core Chimera', 'chimera'); game.find('chimera').oilCounters = 2
      expect(game.activate('chimera', {}).ok).toBe(false)
      game.find('chimera').oilCounters = 3
      game.state.step = 'declareAttackers'
      expect(game.activate('chimera', {}).ok).toBe(false)
      game.state.step = 'precombatMain'
      game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      game.act('chimera', {}, ['decline'])
      expect(game.find('giant')).toBeTruthy()
      expect(game.zone(1, 'graveyardCards')).not.toContain('bears')
    })
  })

  describe('V3A Shadow in the Warp', () => {
    const pool = (game: any, generic: number, seat = 0) => { game.seats[seat].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: generic } }
    it('the first creature spell you cast each turn costs {2} less; the second does not', () => {
      const game = table()
      game.put(1, 'Shadow in the Warp', 'warp')
      pool(game, 0)
      expect(game.castRaw(1, 'Hill Giant', 'g1', {}).ok).toBe(false)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 1 }
      const first = game.castRaw(1, 'Hill Giant', 'g2', {}); expect(first.ok, first.error).toBe(true)
      game.drain([])
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 1 }
      expect(game.castRaw(1, 'Hill Giant', 'g3', {}).ok).toBe(false)
    })
    it('an opponent\'s first noncreature spell each turn takes 2 damage; the second and your own do not', () => {
      const game = table()
      game.put(1, 'Shadow in the Warp', 'warp'); game.mana()
      game.state.prioritySeatId = 2
      const bolt = game.castRaw(2, 'Lightning Bolt', 'b1', { targetSeatId: 1 }); expect(bolt.ok, bolt.error).toBe(true)
      game.trigger(bolt.events ?? []); game.drain([])
      expect(game.seats[1].lifeTotal).toBe(18)
      game.mana(); game.state.prioritySeatId = 2
      const second = game.castRaw(2, 'Lightning Bolt', 'b2', { targetSeatId: 1 }); game.trigger(second.events ?? []); game.drain([])
      expect(game.seats[1].lifeTotal).toBe(18)
      const mine = table()
      mine.put(1, 'Shadow in the Warp', 'warp')
      mine.run('Lightning Bolt', { targetSeatId: 2 })
      expect(mine.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('V3A Arachnoform', () => {
    it('gives the enchanted creature +2/+2, reach and every creature type, and leaves other creatures alone', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant')
      game.run('Arachnoform', { targetCardId: 'bears' })
      expect(game.view(game.find('bears'))).toMatchObject({ power: 4, toughness: 4, allCreatureTypes: true })
      expect(keywords(game, 'bears')).toContain('Reach')
      expect(game.view(game.find('giant'))).toMatchObject({ power: 3, toughness: 3, allCreatureTypes: false })
      expect(keywords(game, 'giant')).not.toContain('Reach')
    })
    it('cannot enchant a noncreature permanent', () => {
      const game = table()
      game.put(1, 'Island', 'island')
      expect(game.cast('Arachnoform', { targetCardId: 'island' }).ok).toBe(false)
    })
  })

  describe("V3A Death's Approach", () => {
    it("gives the enchanted creature -X/-X, X the creature cards in its controller's graveyard (not yours, not other cards)", () => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel')
      game.put(2, 'Grizzly Bears', 'c1', 'graveyardCards'); game.put(2, 'Hill Giant', 'c2', 'graveyardCards'); game.put(2, 'Island', 'i1', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'mine', 'graveyardCards')
      game.run("Death's Approach", { targetCardId: 'angel' })
      expect(game.view(game.find('angel'))).toMatchObject({ power: 2, toughness: 2 })
      game.put(2, 'Grizzly Bears', 'c3', 'graveyardCards')
      expect(game.view(game.find('angel'))).toMatchObject({ power: 1, toughness: 1 })
    })
    it('reads the new controller when the creature changes control', () => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel'); game.put(1, 'Grizzly Bears', 'mine', 'graveyardCards')
      game.run("Death's Approach", { targetCardId: 'angel' })
      expect(game.view(game.find('angel')).power).toBe(4)
      const [angel] = game.seats[1].battlefieldCards.splice(game.seats[1].battlefieldCards.findIndex((card: any) => card.id === 'angel'), 1)
      game.seats[0].battlefieldCards.push(angel)
      expect(game.view(game.find('angel')).power).toBe(3)
    })
  })

  describe('V3A Bleeding Effect', () => {
    it('at the beginning of combat on your turn, your creatures gain the keywords the creature cards in your graveyard have', () => {
      const game = table()
      game.put(1, 'Bleeding Effect', 'effect'); game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Wind Drake', 'drake', 'graveyardCards'); game.put(1, 'Serra Angel', 'angel', 'graveyardCards')
      runTo(game, 'beginCombat'); game.drain([])
      const granted = keywords(game, 'bears')
      expect(granted).toContain('Flying'); expect(granted).toContain('Vigilance')
      expect(granted).not.toContain('Trample')
      expect(keywords(game, 'effect')).toBeDefined()
    })
    it('a keyword on a creature card that is not in your graveyard (or an opponent\'s) grants nothing', () => {
      const game = table()
      game.put(1, 'Bleeding Effect', 'effect'); game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Wind Drake', 'theirs', 'graveyardCards'); game.put(1, 'Island', 'land', 'graveyardCards'); game.put(1, 'Serra Angel', 'angel')
      runTo(game, 'beginCombat'); game.drain([])
      expect(keywords(game, 'bears')).not.toContain('Flying')
    })
  })

  describe('V3A Detention Sphere', () => {
    it('exiles the target and every permanent with the same name, and returns them when it leaves', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'b1'); game.put(1, 'Grizzly Bears', 'b2'); game.put(2, 'Hill Giant', 'giant')
      game.run('Detention Sphere', {}, {}, ['b1', 'yes'])
      expect(game.zone(2, 'exileCards')).toContain('b1'); expect(game.zone(1, 'exileCards')).toContain('b2')
      expect(game.zone(2, 'battlefieldCards')).toContain('giant')
      const sphere = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Detention Sphere')
      const sacrificed: any = sacrificePermanentForRules(game.seats, game.state, sphere.id)
      game.trigger([sacrificed.event]); game.drain([])
      expect(game.zone(2, 'battlefieldCards')).toEqual(expect.arrayContaining(['b1', 'giant']))
      expect(game.zone(1, 'battlefieldCards')).toContain('b2')
      expect(game.zone(2, 'exileCards')).not.toContain('b1')
    })
    it('does nothing when you decline, and cannot target a land', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'b1'); game.put(2, 'Island', 'island')
      game.run('Detention Sphere', {}, {}, ['b1', 'no'])
      expect(game.zone(2, 'battlefieldCards')).toContain('b1')
      const lands = table()
      lands.put(2, 'Island', 'island')
      lands.run('Detention Sphere', {}, {}, [])
      expect(lands.zone(2, 'battlefieldCards')).toContain('island')
      const named = table()
      named.put(2, 'Detention Sphere', 'theirs')
      named.run('Detention Sphere', {}, {}, [])
      expect(named.zone(2, 'battlefieldCards')).toContain('theirs')
    })
  })

  describe('V3A High Seas', () => {
    const pool = (game: any, mana: any) => { game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana } }
    it('red creature spells and green creature spells cost {1} more, for every player; other spells do not', () => {
      const game = table()
      game.put(2, 'High Seas', 'seas')
      pool(game, { green: 1, colorless: 1 })
      expect(game.castRaw(1, 'Grizzly Bears', 'b1', {}).ok).toBe(false)
      pool(game, { green: 1, colorless: 2 })
      expect(game.castRaw(1, 'Grizzly Bears', 'b2', {}).ok).toBe(true)
      pool(game, { red: 1, colorless: 3 })
      expect(game.castRaw(1, 'Hill Giant', 'h1', {}).ok).toBe(false)
      pool(game, { red: 1 })
      expect(game.castRaw(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }).ok).toBe(true)
    })
    it('does not tax a creature spell of another color', () => {
      const game = table()
      game.put(1, 'High Seas', 'seas')
      pool(game, { blue: 1, colorless: 3 })
      expect(game.castRaw(1, 'Wind Drake', 'w1', {}).ok).toBe(true)
    })
  })

  describe('V3A Fiery Encore', () => {
    it('discards a nonland card, draws, and deals damage equal to its mana value to the target creature', () => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel'); game.put(1, 'Hill Giant', 'giant', 'handCards')
      const hand = game.seats[0].handCards.length
      game.run('Fiery Encore', {}, {}, ['giant', 'angel'])
      expect(game.zone(1, 'graveyardCards')).toContain('giant')
      expect(game.zone(2, 'graveyardCards')).toContain('angel')
      expect(game.seats[0].handCards.length).toBe(hand)
    })
    it('discarding a land deals no damage', () => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel'); game.put(1, 'Island', 'land', 'handCards')
      game.run('Fiery Encore', {}, {}, ['land'])
      expect(game.find('angel').damageMarked).toBe(0)
    })
    it('storm copies it for each spell cast before it this turn', () => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel')
      game.run('Lightning Bolt', { targetSeatId: 2 })
      const cast = game.cast('Fiery Encore'); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      expect(game.state.stack.filter((item: any) => item.kind === 'spell' || item.isCopy).length).toBeGreaterThanOrEqual(1)
      expect(game.state.stack.length).toBe(2)
    })
  })

  describe('V3A Sorcerous Squall', () => {
    it('delve pays for generic mana; the opponent mills nine and you may cast an instant or sorcery from their graveyard for free, exiled afterwards', () => {
      const game = table()
      for (let i = 0; i < 30; i += 1) game.put(2, 'Island', `lib${i}`, 'mainDeck')
      game.put(2, 'Lightning Bolt', 'bolt', 'graveyardCards')
      const fodder = ['d1', 'd2', 'd3', 'd4', 'd5', 'd6']
      for (const id of fodder) game.put(1, 'Island', id, 'graveyardCards')
      game.seats[0].manaCounters = { white: 0, blue: 3, black: 0, red: 0, green: 0, colorless: 0 }
      const cast = game.castRaw(1, 'Sorcerous Squall', 'squall', { targetSeatId: 2 }, { delveCardIds: fodder }); expect(cast.ok, cast.error).toBe(true)
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(fodder))
      game.trigger(cast.events ?? [])
      for (let guard = 0; guard < 10 && !game.state.pendingKeywordChoice && game.state.stack.length; guard += 1) game.resolve()
      const offer = game.state.pendingKeywordChoice
      expect(offer?.decision?.type).toBe('castOffer')
      expect(offer.decision.options.map((option: any) => option.id)).toEqual(['bolt'])
      expect(offer.decision.options[0]).toMatchObject({ free: true, exileOnResolve: true, seatId: 2 })
      expect(game.seats[1].graveyardCards.length).toBeGreaterThanOrEqual(9)
    })
    it('cannot be cast without enough mana or delved cards', () => {
      const game = table()
      game.seats[0].manaCounters = { white: 0, blue: 3, black: 0, red: 0, green: 0, colorless: 0 }
      expect(game.castRaw(1, 'Sorcerous Squall', 'squall', { targetSeatId: 2 }).ok).toBe(false)
    })
  })

  describe('V3A Temporal Extortion', () => {
    const cast = (game: any) => { const result = game.cast('Temporal Extortion'); expect(result.ok, result.error).toBe(true); return result }
    it('any player may pay half their life, rounded up, to counter it', () => {
      const game = table()
      game.seats[1].lifeTotal = 15
      const result = cast(game); game.trigger(result.events ?? []); game.drain(['no', 'yes'])
      expect(game.seats[1].lifeTotal).toBe(7)
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.state.stack.length).toBe(0)
      expect(game.state.extraTurnSeatIds ?? []).toEqual([])
    })
    it('you may pay too; nobody paying leaves the spell, which takes an extra turn', () => {
      const own = table()
      const result = cast(own); own.trigger(result.events ?? []); own.drain(['yes'])
      expect(own.seats[0].lifeTotal).toBe(10)
      const none = table()
      const second = cast(none); none.trigger(second.events ?? []); none.drain(['no', 'no'])
      expect(none.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 20])
      expect(none.state.extraTurnSeatIds).toEqual([1])
    })
  })

  describe('V3A Bedrock Tortoise', () => {
    it('your creatures have hexproof during your turn only', () => {
      const game = table()
      game.put(1, 'Bedrock Tortoise', 'tortoise'); game.put(1, 'Grizzly Bears', 'bears')
      game.state.activeSeatId = 1
      expect(keywords(game, 'bears')).toContain('Hexproof')
      game.state.activeSeatId = 2
      expect(keywords(game, 'bears')).not.toContain('Hexproof')
      game.put(2, 'Hill Giant', 'theirs'); game.state.activeSeatId = 1
      expect(keywords(game, 'theirs')).not.toContain('Hexproof')
    })
    it('a creature with toughness greater than its power assigns combat damage equal to its toughness', () => {
      const game = table()
      game.put(1, 'Bedrock Tortoise', 'tortoise'); game.put(2, 'Serra Angel', 'angel')
      ready(game, 'tortoise'); attack(game, 'tortoise'); game.drain([])
      runTo(game, 'declareBlockers'); block(game, 'angel', 'tortoise'); pass(game, 1); pass(game, 2); game.drain([])
      dealCombatDamage(game); game.drain([])
      expect(game.zone(2, 'graveyardCards')).toContain('angel')
    })
  })

  describe('V3A Zombie Scavengers', () => {
    it('exiles the top creature card of your graveyard as the cost, and regenerates', () => {
      const game = table()
      game.put(1, 'Zombie Scavengers', 'zombie')
      game.put(1, 'Island', 'land', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards'); game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      game.act('zombie', { costPayments: [{ cardIds: ['giant'] }] })
      expect(game.zone(1, 'exileCards')).toEqual(['giant'])
      const events: any[] = []
      destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, 'zombie'), {}, events)
      expect(game.zone(1, 'battlefieldCards')).toContain('zombie')
      expect(game.find('zombie').rotation).toBe(90)
    })
    it('cannot be activated without a creature card in your graveyard, and does not regenerate unactivated', () => {
      const game = table()
      game.put(1, 'Zombie Scavengers', 'zombie'); game.put(1, 'Island', 'land', 'graveyardCards')
      expect(game.activate('zombie', {}).ok).toBe(false)
      const events: any[] = []
      destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, 'zombie'), {}, events)
      expect(game.zone(1, 'battlefieldCards')).not.toContain('zombie')
    })
  })

  describe('V3A Insist', () => {
    // Seat 1 casts `name`, seat 2 counters it with Counterspell; true when the spell resolved onto the battlefield anyway.
    const counterAttempt = (game: any, name: string, targets: any = {}) => {
      const cast = game.castRaw(1, name, `${name}-victim`, targets); expect(cast.ok, cast.error).toBe(true)
      const stackId = game.state.stack.find((item: any) => item.sourceCardId === `${name}-victim`)?.id
      game.state.prioritySeatId = 2; game.mana()
      const counter = game.castRaw(2, 'Counterspell', `counter-${name}`, { targetStackObjectId: stackId, stackObjectId: stackId }); expect(counter.ok, counter.error).toBe(true)
      game.drain()
      return game.zone(1, 'battlefieldCards').includes(`${name}-victim`)
    }
    it('draws a card, and the next creature spell can\'t be countered, while a noncreature spell cast first can be', () => {
      const game = table()
      const hand = game.seats[0].handCards.length
      game.run('Insist')
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      expect(counterAttempt(game, 'Lightning Bolt', { targetSeatId: 2 })).toBe(false)
      expect(game.zone(1, 'graveyardCards')).toContain('Lightning Bolt-victim')
      game.mana()
      expect(counterAttempt(game, 'Grizzly Bears')).toBe(true)
      game.mana()
      expect(counterAttempt(game, 'Hill Giant')).toBe(false)
    })
  })

  describe("V3A Brigid's Command", () => {
    const command = (game: any, modeIndexes: number[], modeTargets: any) => game.run("Brigid's Command", {}, { modeIndexes, modeTargets })
    it('copies a Kithkin you control and gives a target player a Kithkin token (modes 1 and 2)', () => {
      const game = table()
      game.put(1, 'Goldmeadow Harrier', 'kith')
      command(game, [0, 1], { 0: { targetCardId: 'kith' }, 1: { targetSeatId: 2 } })
      expect(game.tokens(1, 'Goldmeadow Harrier')).toHaveLength(1)
      expect(game.tokens(2, 'Kithkin')).toHaveLength(1)
      expect(game.view(game.tokens(2, 'Kithkin')[0])).toMatchObject({ power: 1, toughness: 1 })
    })
    it('gives +3/+3 and fights an opponent\'s creature (modes 3 and 4)', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'theirs')
      command(game, [2, 3], { 2: { targetCardId: 'mine' }, 3: { targetCardId: 'mine', secondTargetCardId: 'theirs' } })
      expect(game.view(game.find('mine'))).toMatchObject({ power: 5, toughness: 5 })
      expect(game.zone(2, 'graveyardCards')).toContain('theirs')
      expect(game.find('mine').damageMarked).toBe(3)
    })
    it('needs exactly two modes, and a Kithkin for the copy mode', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine')
      expect(game.cast("Brigid's Command", {}, { modeIndexes: [2], modeTargets: { 2: { targetCardId: 'mine' } } }).ok).toBe(false)
      expect(game.cast("Brigid's Command", {}, { modeIndexes: [0, 2], modeTargets: { 0: { targetCardId: 'mine' }, 2: { targetCardId: 'mine' } } }).ok).toBe(false)
    })
  })

  describe('V3A Myojin of Roaring Blades', () => {
    it('enters with an indestructible counter when cast from the hand, and not otherwise', () => {
      const game = table()
      game.run('Myojin of Roaring Blades')
      const cast = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Myojin of Roaring Blades')
      expect(cast.counters?.indestructible ?? cast.indestructibleCounters).toBe(1)
      const put = table()
      const card = put.put(1, 'Myojin of Roaring Blades', 'myojin')
      expect(card.counters?.indestructible ?? card.indestructibleCounters ?? 0).toBe(0)
    })
    it('RV36S: the indestructible counter keeps it alive through lethal damage; without the counter it dies', () => {
      const withCounter = table()
      withCounter.run('Myojin of Roaring Blades') // cast from the hand: it enters with the indestructible counter
      withCounter.run('Lightning Bolt', { targetCardId: 'Myojin of Roaring Blades-spell' }); withCounter.run('Lightning Bolt', { targetCardId: 'Myojin of Roaring Blades-spell' })
      expect(withCounter.find('Myojin of Roaring Blades-spell')).toBeTruthy()
      expect(withCounter.find('Myojin of Roaring Blades-spell').damageMarked).toBeGreaterThanOrEqual(withCounter.view(withCounter.find('Myojin of Roaring Blades-spell')).toughness)
      const without = table()
      without.put(1, 'Myojin of Roaring Blades', 'myojin')
      without.run('Lightning Bolt', { targetCardId: 'myojin' }); without.run('Lightning Bolt', { targetCardId: 'myojin' })
      expect(without.find('myojin')).toBeUndefined()
    })
    it('removes the counter: 7 damage to each of up to three targets, once', () => {
      const game = table()
      const myojin = game.put(1, 'Myojin of Roaring Blades', 'myojin'); myojin.counters = { indestructible: 1 }
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Serra Angel', 'angel')
      game.act('myojin', { targetCardIds: ['giant', 'angel'] })
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['giant', 'angel']))
      expect(game.activate('myojin', {}).ok).toBe(false)
    })
  })

  describe('V3A Neverending Torment', () => {
    it('exiles X cards from the target player\'s library, X the cards in your hand, and you can\'t cast spells afterwards (epic)', () => {
      const game = table()
      game.seats[1].mainDeck = []; for (let i = 0; i < 10; i += 1) game.put(2, 'Island', `l${i}`, 'mainDeck')
      for (let i = 0; i < 3; i += 1) game.put(1, 'Island', `h${i}`, 'handCards')
      game.run('Neverending Torment', { targetSeatId: 2 }, {}, [['l0', 'l1', 'l2']])
      expect(game.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['l0', 'l1', 'l2']))
      expect(game.zone(2, 'mainDeck')).toHaveLength(7)
      expect(game.castRaw(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }).ok).toBe(false)
    })
    it('exiles nothing with an empty hand', () => {
      const game = table()
      game.seats[1].mainDeck = []; for (let i = 0; i < 4; i += 1) game.put(2, 'Island', `l${i}`, 'mainDeck')
      game.seats[0].handCards = []
      game.run('Neverending Torment', { targetSeatId: 2 }, {}, [])
      expect(game.zone(2, 'exileCards')).toEqual([])
    })
  })

  describe('RV36S Neverending Torment epic copy', () => {
    it('lets its controller choose a new target for the epic copy at the next upkeep', () => {
      const game = table()
      game.seats[1].mainDeck = []; for (let i = 0; i < 6; i += 1) game.put(2, 'Island', `l${i}`, 'mainDeck')
      game.seats[0].mainDeck = []; for (let i = 0; i < 6; i += 1) game.put(1, 'Island', `m${i}`, 'mainDeck')
      for (let i = 0; i < 2; i += 1) game.put(1, 'Island', `h${i}`, 'handCards')
      game.run('Neverending Torment', { targetSeatId: 2 }, {}, [['l0', 'l1']])
      expect(game.state.epicSpells).toHaveLength(1)
      game.step('untap')
      const copy = game.state.stack.find((item: any) => item.epicCopy)
      expect(copy).toBeDefined()
      game.resolve()
      expect(game.choice(), 'the copy waits for a new-target choice').toBeTruthy()
      expect(game.choice().chooserSeatId).toBe(1)
      expect(game.offered()).toEqual(['keep', '1'])
      game.drain(['1', ['m0', 'm1']])
      // The copy exiles from the new target's library (seat 1), not seat 2's.
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['m0', 'm1']))
    })
  })

  describe('V3A Palisade Giant', () => {
    it('redirects damage dealt to you and to your other permanents to it, and leaves opponents\' permanents alone', () => {
      const game = table()
      game.put(1, 'Palisade Giant', 'giant'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'theirs')
      game.run('Lightning Bolt', { targetSeatId: 1 })
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.find('giant').damageMarked).toBe(3)
      game.run('Lightning Bolt', { targetCardId: 'bears' })
      expect(game.find('bears').damageMarked).toBe(0)
      expect(game.find('giant').damageMarked).toBe(6)
      game.run('Lightning Bolt', { targetCardId: 'theirs' })
      expect(game.zone(2, 'graveyardCards')).toContain('theirs')
      expect(game.find('giant').damageMarked).toBe(6)
    })
    it('damage to itself is dealt to itself, and to the opponent is not redirected', () => {
      const game = table()
      game.put(1, 'Palisade Giant', 'giant')
      game.run('Lightning Bolt', { targetCardId: 'giant' })
      expect(game.find('giant').damageMarked).toBe(3)
      game.run('Lightning Bolt', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(17)
    })
  })

  describe('V3A Rise and Shine', () => {
    it('turns a noncreature artifact you control into a 4/4 artifact creature', () => {
      const game = table()
      game.put(1, 'Sol Ring', 'ring')
      game.run('Rise and Shine', { targetCardId: 'ring' })
      expect(game.view(game.find('ring'))).toMatchObject({ power: 4, toughness: 4 })
      expect(game.view(game.find('ring')).typeLine).toMatch(/Artifact Creature/)
    })
    it('overload ({4}{U}{U}) animates each noncreature artifact you control, not another player\'s or a creature', () => {
      const game = table()
      game.put(1, 'Sol Ring', 'ring1'); game.put(1, 'Sol Ring', 'ring2'); game.put(2, 'Sol Ring', 'theirs')
      game.run('Rise and Shine', {}, { overload: true })
      expect(game.view(game.find('ring1'))).toMatchObject({ power: 4, toughness: 4 })
      expect(game.view(game.find('ring2'))).toMatchObject({ power: 4, toughness: 4 })
      expect(game.view(game.find('theirs')).typeLine).not.toMatch(/Creature/)
    })
    it('overload costs {4}{U}{U}', () => {
      const game = table()
      game.put(1, 'Sol Ring', 'ring')
      game.seats[0].manaCounters = { white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 3 }
      expect(game.castRaw(1, 'Rise and Shine', 'r1', {}, { overload: true }).ok).toBe(false)
      game.seats[0].manaCounters = { white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 4 }
      const cast = game.castRaw(1, 'Rise and Shine', 'r2', {}, { overload: true }); expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((amount) => amount === 0)).toBe(true)
    })
    it('cannot target a creature or an artifact an opponent controls', () => {
      const game = table()
      game.put(2, 'Sol Ring', 'theirs')
      expect(game.cast('Rise and Shine', { targetCardId: 'theirs' }).ok).toBe(false)
    })
  })

  describe('V3A Storm Entity and Effortless Master', () => {
    const counters = (game: any, name: string) => game.view(game.seats[0].battlefieldCards.find((card: any) => card.name === name))
    it('Storm Entity enters with a +1/+1 counter for each other spell cast this turn (any player)', () => {
      const game = table()
      game.run('Lightning Bolt', { targetSeatId: 2 })
      game.run('Grizzly Bears')
      game.run('Storm Entity')
      expect(counters(game, 'Storm Entity')).toMatchObject({ power: 3, toughness: 3 })
      const alone = table(); alone.run('Storm Entity')
      expect(counters(alone, 'Storm Entity')).toMatchObject({ power: 1, toughness: 1 })
      // Cast after two other spells: two counters (the cast itself is not counted).
      const cast = table()
      cast.run('Lightning Bolt', { targetSeatId: 2 }); cast.run('Grizzly Bears')
      cast.run('Storm Entity')
      expect(counters(cast, 'Storm Entity')).toMatchObject({ power: 3, toughness: 3 })
      // Reanimated by a spell after one other spell: the Bolt and the reanimation spell are two other spells, so two counters.
      const reanimated = table()
      reanimated.put(1, 'Storm Entity', 'se', 'graveyardCards')
      reanimated.run('Lightning Bolt', { targetSeatId: 2 })
      reanimated.run('Zombify', { targetCardId: 'se' })
      expect(counters(reanimated, 'Storm Entity')).toMatchObject({ power: 3, toughness: 3 })
    })
    it('Effortless Master enters with two +1/+1 counters only if you have cast two or more spells this turn', () => {
      const first = table(); first.run('Effortless Master')
      expect(counters(first, 'Effortless Master')).toMatchObject({ power: 4, toughness: 3 })
      const second = table(); second.run('Lightning Bolt', { targetSeatId: 2 }); second.run('Effortless Master')
      expect(counters(second, 'Effortless Master')).toMatchObject({ power: 6, toughness: 5 })
    })
  })

  describe('V3A Bramble Sovereign', () => {
    it('pay {1}{G} when another nontoken creature enters: its controller (you or an opponent) creates a token copy', () => {
      const game = table()
      game.put(1, 'Bramble Sovereign', 'sov')
      game.put(2, 'Hill Giant', 'theirs')
      game.trigger([{ type: 'permanent-entered', cardId: 'theirs', seatId: 2, ownerSeatId: 2, cardName: 'Hill Giant', name: 'Hill Giant', typeLine: 'Creature — Giant', sourceZone: 'hand' }]); game.drain(['pay'])
      expect(game.tokens(2, 'Hill Giant')).toHaveLength(1)
      expect(game.tokens(1, 'Hill Giant')).toHaveLength(0)
      game.put(1, 'Grizzly Bears', 'mine')
      game.trigger([{ type: 'permanent-entered', cardId: 'mine', seatId: 1, ownerSeatId: 1, cardName: 'Grizzly Bears', name: 'Grizzly Bears', typeLine: 'Creature — Bear', sourceZone: 'hand' }]); game.drain(['pay'])
      expect(game.tokens(1, 'Grizzly Bears')).toHaveLength(1)
    })
    it('does nothing when you decline, for the Sovereign itself, or for a token', () => {
      const game = table()
      game.put(1, 'Bramble Sovereign', 'sov'); game.put(2, 'Hill Giant', 'theirs')
      game.trigger([{ type: 'permanent-entered', cardId: 'theirs', seatId: 2, ownerSeatId: 2, cardName: 'Hill Giant', name: 'Hill Giant', typeLine: 'Creature — Giant', sourceZone: 'hand' }]); game.drain(['decline'])
      expect(game.tokens(2, 'Hill Giant')).toHaveLength(0)
      game.trigger([{ type: 'permanent-entered', cardId: 'sov', seatId: 1, ownerSeatId: 1, cardName: 'Bramble Sovereign', name: 'Bramble Sovereign', typeLine: 'Creature — Dryad', sourceZone: 'hand' }]); game.drain([])
      expect(game.tokens(1, 'Bramble Sovereign')).toHaveLength(0)
    })
  })

  describe('V3A Bring the Ending', () => {
    const cast = (game: any, answers: any[]) => {
      const victim = game.castRaw(2, 'Lightning Bolt', 'victim', { targetSeatId: 1 }); expect(victim.ok, victim.error).toBe(true)
      const stackId = game.state.stack.find((item: any) => item.sourceCardId === 'victim')?.id
      game.state.prioritySeatId = 1; game.mana()
      const ending = game.castRaw(1, 'Bring the Ending', 'ending', { targetStackObjectId: stackId, stackObjectId: stackId }); expect(ending.ok, ending.error).toBe(true)
      game.trigger(ending.events ?? []); game.drain(answers)
      return game.seats[0].lifeTotal === 17
    }
    it('counters the spell unless its controller pays {2}', () => {
      expect(cast(table(), ['pay'])).toBe(true)
      expect(cast(table(), ['decline'])).toBe(false)
    })
    it('corrupted: counters it with no chance to pay when its controller has three or more poison counters', () => {
      const game = table(); game.seats[1].poisonCounters = 3
      expect(cast(game, [])).toBe(false)
      const two = table(); two.seats[1].poisonCounters = 2
      expect(cast(two, ['pay'])).toBe(true)
    })
  })

  describe('V3A Dream Prowler and Yuan-Ti Malison', () => {
    it('is unblockable while it attacks alone, but can be blocked when another creature attacks too', () => {
      const alone = table()
      alone.put(1, 'Dream Prowler', 'prowler'); alone.put(2, 'Hill Giant', 'giant')
      ready(alone, 'prowler'); attack(alone, 'prowler'); alone.drain([]); runTo(alone, 'declareBlockers')
      expect(JSON.stringify(alone.view(alone.find('prowler')).keywords)).toContain("Can't be blocked")
      const pair = table()
      pair.put(1, 'Dream Prowler', 'prowler'); pair.put(1, 'Grizzly Bears', 'bears'); pair.put(2, 'Hill Giant', 'giant')
      ready(pair, 'prowler'); ready(pair, 'bears'); attack(pair, 'prowler', 'bears'); pair.drain([]); runTo(pair, 'declareBlockers')
      expect(JSON.stringify(pair.view(pair.find('prowler')).keywords)).not.toContain("Can't be blocked")
      const idle = table(); idle.put(1, 'Dream Prowler', 'prowler')
      expect(JSON.stringify(idle.view(idle.find('prowler')).keywords)).not.toContain("Can't be blocked")
    })
    it('Yuan-Ti Malison has the same restriction and ventures into the dungeon when it deals combat damage to a player', () => {
      const game = table()
      game.put(1, 'Yuan-Ti Malison', 'snake')
      game.seats[0].battlefieldCards.push({ id: 'dungeon', name: 'Lost Mine of Phandelver', type_line: 'Dungeon', ownerSeatId: 1, rotation: 0,
        oracle_text: 'Cave Entrance — Scry 1.\nGoblin Lair — Create a token.\nDark Pool — Each opponent loses 1 life and you gain 1 life.',
        mana_cost: '', cmc: 0, colors: [], keywords: [], card_faces: [], tokens: [], x: 0, y: 0 })
      game.seats[0].mainDeck = Array.from({ length: 6 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${index}`, ownerSeatId: 1 }))
      ready(game, 'snake'); attack(game, 'snake'); game.drain([]); runTo(game, 'declareBlockers')
      expect(JSON.stringify(game.view(game.find('snake')).keywords)).toContain("Can't be blocked")
      dealCombatDamage(game)
      for (let guard = 0; guard < 6 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
        if (game.state.pendingKeywordChoice) game.answer(game.state.pendingKeywordChoice.chooserSeatId, { value: game.state.pendingKeywordChoice.decision?.options?.[0]?.value ?? 'yes' })
        else game.resolve()
      }
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.find('dungeon').dungeonRoom).toBe(0)
    })
  })
})
