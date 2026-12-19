// Consolidated test suite (5 original files).
import '../server/engine/index.mjs'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadCatalogCards } from '../scripts/load-catalog-cards.mjs'
import { getBattlefieldTriggeredAbilities, getCardLandRulesDefinition, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { declareBlocker } from '../server/combat-rules.mjs'
import { defaultRandomInt, resetRandomIntForTests, setRandomIntForTests } from '../server/engine/random.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { tapBasicLandForMana } from '../server/rules-mana.mjs'
import { withTriggeredManaChoice } from '../server/rules-mana/triggered-mana.mjs'
import { block, finishBlocks, pass, ready } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("o11a-statics-counters-and-spells", () => {
  // O11A: Stormscale Scion, Dire Wolves, Flycatcher Giraffid, Apocalypse Hydra, Sulfurous Blast, Rolling Spoil.
  const NAMES = ['Stormscale Scion', 'Dire Wolves', 'Flycatcher Giraffid', 'Apocalypse Hydra', 'Sulfurous Blast', 'Rolling Spoil',
    'Shivan Dragon', 'Plains', 'Island', 'Forest', 'Grizzly Bears', 'Hill Giant', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const stats = (game: any, id: string) => [game.view(game.find(id)).power, game.view(game.find(id)).toughness]
  const counters = (game: any, id: string, type: string) => getCounterAmount(game.find(id), type)

  describe('O11A Stormscale Scion', () => {
    it('gives other Dragons you control +1/+1, not itself or an opponent\'s Dragons', () => {
      const game = table()
      game.put(1, 'Stormscale Scion', 'scion'); game.put(1, 'Shivan Dragon', 'mine'); game.put(2, 'Shivan Dragon', 'theirs')
      expect(stats(game, 'mine')).toEqual([6, 6])
      expect(stats(game, 'theirs')).toEqual([5, 5])
      expect(stats(game, 'scion')).toEqual([4, 4])
    })
  })

  describe('O11A Dire Wolves', () => {
    it('has banding only while you control a Plains', () => {
      const game = table()
      game.put(1, 'Dire Wolves', 'wolves')
      expect(game.view(game.find('wolves')).keywords ?? []).not.toContain('Banding')
      game.put(2, 'Plains', 'theirPlains')
      expect(game.view(game.find('wolves')).keywords ?? []).not.toContain('Banding')
      game.put(1, 'Plains', 'plains')
      expect(game.view(game.find('wolves')).keywords).toContain('Banding')
    })
  })

  describe('O11A Flycatcher Giraffid', () => {
    it('enters with the chosen counter', () => {
      for (const [answer, other] of [['vigilance', 'reach'], ['reach', 'vigilance']]) {
        const game = table()
        const result = game.castRaw(1, 'Flycatcher Giraffid', 'giraffid', {}, {})
        expect(result.ok, result.error).toBe(true)
        if (game.state.stack.length) game.resolve()
        game.drain([answer])
        expect(counters(game, 'giraffid', answer), answer).toBe(1)
        expect(counters(game, 'giraffid', other), other).toBe(0)
      }
    })
  })

  describe('O11A Apocalypse Hydra', () => {
    it('enters with X counters, and X more when X is 5 or more', () => {
      for (const [x, expected] of [[3, 3], [4, 4], [5, 10]]) {
        const game = table()
        const result = game.castRaw(1, 'Apocalypse Hydra', 'hydra', {}, { xValue: x })
        expect(result.ok, result.error).toBe(true)
        game.resolve()
        expect(stats(game, 'hydra'), String(x)).toEqual([expected, expected])
      }
    })
    it('pings for {1}{R} and a counter, not without a counter', () => {
      const game = table()
      game.put(1, 'Apocalypse Hydra', 'hydra'); game.find('hydra').plusOneCounters = 2
      game.act('hydra', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(game.seats[0].lifeTotal - 1)
      expect(stats(game, 'hydra')).toEqual([1, 1])
      game.find('hydra').plusOneCounters = 0
      expect(game.activate('hydra', { targetSeatId: 2 }).ok).toBe(false)
    })
  })

  describe('O11A Sulfurous Blast', () => {
    it('deals 3 to each creature and player in your main phase, 2 otherwise', () => {
      for (const [step, damage] of [['main', 3], ['combat', 2]] as const) {
        const game = table()
        game.put(1, 'Serra Angel', 'angel'); game.put(2, 'Hill Giant', 'giant')
        if (step === 'combat') game.state.step = 'beginning-of-combat'
        const life = [game.seats[0].lifeTotal, game.seats[1].lifeTotal]
        game.run('Sulfurous Blast')
        expect(game.seats[0].lifeTotal, step).toBe(life[0] - damage)
        expect(game.seats[1].lifeTotal, step).toBe(life[1] - damage)
        // Hill Giant is a 3/3: it dies to 3 damage and survives 2.
        expect(Boolean(game.find('giant')), step).toBe(damage === 2)
        expect(game.zone(2, 'graveyardCards').includes('giant'), step).toBe(damage === 3)
      }
    })
  })

  describe('O11A Rolling Spoil', () => {
    const zeroPool = (extra: Record<string, number>) => ({ white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...extra })
    const cast = (pool: Record<string, number>) => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Island', 'land'); game.put(2, 'Grizzly Bears', 'bears')
      game.mana()
      game.seats[0].manaCounters = zeroPool(pool)
      const result = game.castRaw(1, 'Rolling Spoil', 'spoil', { targetCardId: 'land' }, {})
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain()
      return game
    }
    it('destroys the land and gives all creatures -1/-1 when {B} was spent', () => {
      const game = cast({ green: 2, black: 2 })
      expect(game.zone(2, 'graveyardCards')).toContain('land')
      expect(stats(game, 'giant')).toEqual([2, 2])
      expect(stats(game, 'bears')).toEqual([1, 1])
    })
    it('only destroys the land when {B} was not spent', () => {
      const game = cast({ green: 2, colorless: 2 })
      expect(game.zone(2, 'graveyardCards')).toContain('land')
      expect(stats(game, 'giant')).toEqual([3, 3])
      expect(stats(game, 'bears')).toEqual([2, 2])
    })
    it('cannot target a creature', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears')
      game.mana()
      expect(game.castRaw(1, 'Rolling Spoil', 'spoil', { targetCardId: 'bears' }, {}).ok).toBe(false)
    })
  })
})

describe("o12a-authored", () => {
  // O12A: names with one missing line of round 32 (package O12), one behavior check each plus a "no" case.
  let cards: Map<string, any>
  const NAMES = ["Olivia's Midnight Ambush", 'Mister Hyde, Monster Within', 'Grizzly Bears', 'Serra Angel', 'Midnight Pathlighter', 'Kraken of the Straits', 'Szadek, Lord of Secrets', 'Ensnared by the Mara', "Great Intelligence's Plan", 'Here Comes a New Hero!', 'Surge of Brilliance', 'Tale of Katara and Toph', 'Yisan, the Wanderer Bard', 'Llanowar Elves', 'Systems Override', 'Desertion', 'Ignorant Bliss', 'Discover the Impossible', "Rowan's Grim Search", 'Cruel Alliance', 'Colossal Dreadmaw', 'Illuminate', 'Trace of Abundance', 'Forest', 'Repay in Kind', 'Anticognition', 'Lightning Bolt', 'Stone Haven Outfitter', 'Dawn Evangel', "Pharika's Spawn", 'Earnest Fellowship', 'Cyberman Patrol', 'Ornithopter', 'Sol Ring', 'Mountain', 'Rune of Flight', 'Rune of Mortality', 'Rune of Sustenance', 'Bonesplitter', 'Isamaru, Hound of Konda', 'Hill Giant', 'Island', 'Forest']
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    // loadCommanderCardMap leaves out the catalog's keyword values and costs.
    const catalog = new Map((await loadCatalogCards({ names: NAMES })).map((card: any) => [card.name, card]))
    for (const name of NAMES) {
      const card = catalog.get(name) as any
      if (card) Object.assign(cards.get(name), { keywordValues: card.keywordValues, keywordCosts: card.keywordCosts })
    }
    const teamwork = /^Teamwork (\d+)/m.exec(cards.get('Cruel Alliance').oracle_text ?? '')
    if (teamwork) cards.get('Cruel Alliance').keywordValues = { Teamwork: Number(teamwork[1]) }
  })
  const table = () => familyTable(cards)
  const stats = (game: any, id: string) => { const view = game.view(game.find(id)); return [view.power, view.toughness] }

  describe("O12A Olivia's Midnight Ambush", () => {
    it('gives -2/-2 by day (or when it is neither) and kills a 2/2', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Serra Angel', 'angel')
      game.run("Olivia's Midnight Ambush", { targetCardId: 'angel' })
      expect(stats(game, 'angel')).toEqual([2, 2])
      game.run("Olivia's Midnight Ambush", { targetCardId: 'bears' })
      expect(game.find('bears')).toBeUndefined()
    })
    it("gives -13/-13 instead at night: a 4/4 dies; an illegal target (a land) is refused", () => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel')
      game.put(2, 'Island', 'island')
      game.state.dayNight = 'night'
      expect(game.cast("Olivia's Midnight Ambush", { targetCardId: 'island' }).ok).toBe(false)
      game.run("Olivia's Midnight Ambush", { targetCardId: 'angel' })
      expect(game.find('angel')).toBeUndefined()
      expect(game.zone(2, 'graveyardCards')).toContain('angel')
    })
  })

  describe('O12A Mister Hyde, Monster Within', () => {
    const upkeep = (answers: any[]) => {
      const game = table()
      game.put(1, 'Mister Hyde, Monster Within', 'hyde')
      game.put(1, 'Grizzly Bears', 'bears')
      game.find('bears').counters = { '+1/+1': 1 }
      game.step('untap', 1)
      return game
    }
    it('offers both modes at your upkeep and the first puts a +1/+1 counter on it', () => {
      const game = upkeep([])
      expect(game.offered().length).toBeGreaterThan(1)
      game.drain([game.offered()[0]])
      expect(stats(game, 'hyde')).toEqual([3, 3])
    })
    it('the second mode draws nothing when no creature you control has a counter', () => {
      const game = upkeep([])
      game.find('bears').counters = {}
      const hand = game.zone(1, 'handCards').length
      game.drain([game.offered()[1]])
      expect(game.zone(1, 'handCards').length).toBe(hand)
    })
    it('the second removes a counter from a creature you control and draws', () => {
      const game = upkeep([])
      const hand = game.zone(1, 'handCards').length
      game.drain([game.offered()[1]])
      expect(stats(game, 'bears')).toEqual([2, 2])
      expect(game.zone(1, 'handCards').length).toBe(hand + 1)
    })
  })

  const canBlock = (game: any, blockerId: string, attackerId: string) => (declareBlocker(game.seats, game.state, 2, blockerId, attackerId) as any).ok

  describe('O12A Midnight Pathlighter', () => {
    const setup = () => {
      const game = table()
      game.put(1, 'Midnight Pathlighter', 'light')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Isamaru, Hound of Konda', 'isamaru')
      // A Dungeon card is not in the Commander-legal data: a stand-in permanent with a dungeon's name, type and rooms.
      Object.assign(game.put(1, 'Island', 'dungeon'), { name: 'Lost Mine of Phandelver', type_line: 'Dungeon', oracle_text: 'Cave Entrance — Scry 1.\nGoblin Lair — Create a token.' })
      ready(game, 'bears')
      return game
    }
    it('lets only legendary creatures block your creatures', () => {
      const game = setup()
      game.attack('bears')
      expect(canBlock(game, 'giant', 'bears')).toBe(false)
      expect(canBlock(game, 'isamaru', 'bears')).toBe(true)
    })
    it('ventures into the dungeon once when your creatures deal combat damage to a player', () => {
      const game = setup()
      game.attack('bears')
      finishBlocks(game)
      game.dealCombatDamage()
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.find('dungeon').dungeonRoom).toBe(0)
    })
    it('does not venture when its damage is blocked', () => {
      const game = setup()
      game.attack('bears')
      expect(canBlock(game, 'isamaru', 'bears')).toBe(true)
      finishBlocks(game)
      game.dealCombatDamage()
      game.drain()
      expect(game.find('dungeon').dungeonRoom).toBeUndefined()
    })
  })

  describe('O12A Kraken of the Straits', () => {
    const setup = (islands: number) => {
      const game = table()
      game.put(1, 'Kraken of the Straits', 'kraken')
      for (let index = 0; index < islands; index += 1) game.put(1, 'Island', `i${index}`)
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      ready(game, 'kraken')
      game.attack('kraken')
      return game
    }
    it('stops creatures with power less than your Islands from blocking it', () => {
      const game = setup(3)
      expect(canBlock(game, 'bears', 'kraken')).toBe(false)
      expect(canBlock(game, 'giant', 'kraken')).toBe(true)
    })
    it('lets power-2 creatures block with two Islands', () => {
      const game = setup(2)
      expect(canBlock(game, 'bears', 'kraken')).toBe(true)
    })
  })

  describe('O12A Szadek, Lord of Secrets', () => {
    const setup = () => {
      const game = table()
      game.put(1, 'Szadek, Lord of Secrets', 'szadek')
      game.put(1, 'Grizzly Bears', 'bears')
      ready(game, 'szadek')
      ready(game, 'bears')
      return game
    }
    it('puts counters on it and mills the player instead of dealing combat damage', () => {
      const game = setup()
      for (let index = 0; index < 8; index += 1) game.put(2, 'Island', `l${index}`, 'mainDeck')
      const library = game.seats[1].mainDeck.length
      game.attack('szadek')
      finishBlocks(game)
      game.dealCombatDamage()
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(20)
      expect(stats(game, 'szadek')).toEqual([10, 10])
      expect(game.seats[1].mainDeck.length).toBe(library - 5)
      expect(game.zone(2, 'graveyardCards').length).toBe(5)
    })
    it('does not change the damage of other creatures', () => {
      const game = setup()
      game.attack('bears')
      finishBlocks(game)
      game.dealCombatDamage()
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(stats(game, 'szadek')).toEqual([5, 5])
    })
  })

  describe('O12B Runes (Enchant permanent)', () => {
    const setup = () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Island', 'island')
      game.put(1, 'Bonesplitter', 'sword').attachedToCardId = 'bears'
      game.put(1, 'Bonesplitter', 'spare')
      return game
    }
    const keywords = (game: any, id: string) => game.view(game.find(id)).keywords
    it('Rune of Flight: draws a card and a creature it enchants has flying', () => {
      const game = setup()
      const hand = game.zone(1, 'handCards').length
      game.run('Rune of Flight', { targetCardId: 'giant' })
      expect(game.zone(1, 'handCards').length).toBe(hand + 1)
      expect(keywords(game, 'giant')).toContain('Flying')
      expect(keywords(game, 'bears')).not.toContain('Flying')
    })
    it('Rune of Mortality on an Equipment gives deathtouch to the creature it equips, and only while it is equipped', () => {
      const game = setup()
      game.run('Rune of Mortality', { targetCardId: 'sword' })
      expect(keywords(game, 'bears')).toContain('Deathtouch')
      expect(keywords(game, 'giant')).not.toContain('Deathtouch')
      game.find('sword').attachedToCardId = 'giant'
      expect(keywords(game, 'giant')).toContain('Deathtouch')
      expect(keywords(game, 'bears')).not.toContain('Deathtouch')
      game.find('sword').attachedToCardId = undefined
      expect(keywords(game, 'giant')).not.toContain('Deathtouch')
    })
    it('Rune of Sustenance on a land or an unattached Equipment gives lifelink to nothing', () => {
      for (const target of ['island', 'spare']) {
        const game = setup()
        game.run('Rune of Sustenance', { targetCardId: target })
        expect(game.find(target).name).not.toBeUndefined()
        for (const id of ['bears', 'giant']) expect(keywords(game, id)).not.toContain('Lifelink')
      }
    })
  })

  describe('O12A Earnest Fellowship', () => {
    it('gives each creature protection from each of its colors only', () => {
      const game = table()
      game.put(1, 'Earnest Fellowship', 'fellowship')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Serra Angel', 'angel')
      game.put(1, 'Ornithopter', 'thopter')
      const k = (id: string) => game.view(game.find(id)).keywords
      expect(k('bears')).toContain('Protection from green')
      expect(k('bears')).not.toContain('Protection from white')
      expect(k('angel')).toContain('Protection from white')
      expect(k('thopter').some((keyword: string) => keyword.startsWith('Protection'))).toBe(false)
    })
    it('stops a green creature from being blocked by a green creature but not by a white one', () => {
      const game = table()
      game.put(1, 'Earnest Fellowship', 'fellowship')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Grizzly Bears', 'green')
      game.put(2, 'Serra Angel', 'angel')
      ready(game, 'bears')
      game.attack('bears')
      expect(canBlock(game, 'green', 'bears')).toBe(false)
      expect(canBlock(game, 'angel', 'bears')).toBe(true)
    })
  })

  describe('O12A Cyberman Patrol', () => {
    const setup = () => {
      const game = table()
      game.put(1, 'Cyberman Patrol', 'patrol')
      game.put(1, 'Ornithopter', 'thopter')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      ready(game, 'patrol')
      ready(game, 'thopter')
      ready(game, 'bears')
      return game
    }
    it('makes the defending player lose 3 life when an artifact creature you control becomes blocked', () => {
      const game = setup()
      game.attack('patrol')
      const blocked: any = declareBlocker(game.seats, game.state, 2, 'giant', 'patrol')
      expect(blocked.ok, blocked.error).toBe(true)
      finishBlocks(game)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
    })
    it('does nothing for a creature that is not an artifact or is not blocked', () => {
      const game = setup()
      game.attack('bears')
      expect(canBlock(game, 'giant', 'bears')).toBe(true)
      finishBlocks(game)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(20)
      const second = setup()
      second.attack('patrol')
      finishBlocks(second)
      second.drain()
      expect(second.seats[1].lifeTotal).toBe(20)
    })
  })

  describe("O12A Pharika's Spawn", () => {
    const setup = () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, "Pharika's Spawn", 'theirSpawn')
      return game
    }
    it('escapes with two +1/+1 counters and each opponent sacrifices a non-Gorgon creature', () => {
      const game = setup()
      const spawn = game.put(1, "Pharika's Spawn", 'spawn', 'graveyardCards')
      for (const id of ['g0', 'g1', 'g2']) game.put(1, 'Forest', id, 'graveyardCards')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 1, red: 0, green: 0, colorless: 5 }
      game.state.prioritySeatId = 1
      const choices = { sourceZone: 'escape', escapeCardIds: ['g0', 'g1', 'g2'] } as any
      const cast = castSpell(game.seats, game.state, 1, spawn.id, getCardSpellDefinition(spawn), choices, getBattlefieldTriggeredAbilities, choices) as any
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(stats(game, 'spawn')).toEqual([5, 6])
      expect(game.find('bears')).toBeUndefined()
      expect(game.find('theirSpawn')).toBeDefined()
    })
    it('cast from your hand it has no counters and no one sacrifices', () => {
      const game = setup()
      game.run("Pharika's Spawn")
      expect(stats(game, "Pharika's Spawn-spell")).toEqual([3, 4])
      expect(game.find('bears')).toBeDefined()
    })
  })

  describe('O12A Stone Haven Outfitter', () => {
    const setup = () => {
      const game = table()
      game.put(1, 'Stone Haven Outfitter', 'outfitter')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.put(1, 'Bonesplitter', 'sword').attachedToCardId = 'bears'
      game.put(2, 'Bonesplitter', 'theirSword').attachedToCardId = 'theirs'
      return game
    }
    it('gives +1/+1 to equipped creatures you control only', () => {
      const game = setup()
      expect(stats(game, 'bears')).toEqual([3, 3])
      expect(stats(game, 'giant')).toEqual([3, 3])
      expect(stats(game, 'theirs')).toEqual([2, 2])
      expect(stats(game, 'outfitter')).toEqual([2, 2])
    })
    it('draws a card when an equipped creature you control dies, not an unequipped one or an opponent\'s', () => {
      const game = setup()
      const hand = game.zone(1, 'handCards').length
      game.kill('giant')
      game.drain()
      game.kill('theirs')
      game.drain()
      expect(game.zone(1, 'handCards').length).toBe(hand)
      game.kill('bears')
      game.drain()
      expect(game.zone(1, 'handCards').length).toBe(hand + 1)
    })
  })

  describe('O12A Dawn Evangel', () => {
    const setup = (auraSeat: number) => {
      const game = table()
      game.put(1, 'Dawn Evangel', 'evangel')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Grizzly Bears', 'cousin', 'graveyardCards')
      game.put(1, 'Hill Giant', 'bigGiant', 'graveyardCards')
      game.put(auraSeat, 'Rune of Flight', 'aura').attachedToCardId = 'bears'
      return game
    }
    it('returns a creature card with mana value 2 or less when a creature with an Aura you controlled dies', () => {
      const game = setup(1)
      game.kill('bears')
      expect(game.offered()).not.toContain('bigGiant')
      game.drain()
      expect(game.zone(1, 'handCards').length).toBeGreaterThan(0)
      expect(game.zone(1, 'graveyardCards')).toContain('bigGiant')
      expect(game.zone(1, 'handCards').some((id: string) => ['cousin', 'bears'].includes(id))).toBe(true)
    })
    it('does nothing when the Aura was an opponent\'s or no Aura was attached', () => {
      const game = setup(2)
      const hand = game.zone(1, 'handCards').length
      game.kill('bears')
      game.drain()
      expect(game.zone(1, 'handCards').length).toBe(hand)
      const plain = setup(1)
      plain.find('aura').attachedToCardId = undefined
      plain.kill('bears')
      plain.drain()
      expect(plain.zone(1, 'handCards').length).toBe(hand)
    })
  })

  describe('O12A Anticognition', () => {
    const cast = (game: any, spell: string, id = 'victim') => {
      game.mana()
      const result = game.castRaw(1, spell, id, spell === 'Lightning Bolt' ? { targetSeatId: 2 } : {})
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      return game.state.stack.find((item: any) => item.sourceCardId === id)?.id
    }
    const counter = (game: any, stackId: string) => { game.mana(); return game.castRaw(2, 'Anticognition', 'ac', { targetStackObjectId: stackId, stackObjectId: stackId }) }
    it('counters a creature spell unless its controller pays {2}', () => {
      for (const [answer, resolves] of [['pay', true], ['decline', false]] as const) {
        const game = table()
        const result = counter(game, cast(game, 'Hill Giant'))
        expect(result.ok, result.error).toBe(true)
        game.drain([answer])
        expect(Boolean(game.find('victim')), answer).toBe(resolves)
      }
    })
    it('counters outright (and scries 2) when an opponent has eight or more cards in their graveyard', () => {
      const game = table()
      for (let index = 0; index < 8; index += 1) game.put(1, 'Island', `gy${index}`, 'graveyardCards')
      const result = counter(game, cast(game, 'Hill Giant'))
      expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(game.find('victim')).toBeUndefined()
      expect(game.zone(1, 'graveyardCards')).toContain('victim')
    })
    it('does not target a noncreature spell', () => {
      const game = table()
      expect(counter(game, cast(game, 'Lightning Bolt')).ok).toBe(false)
    })
  })

  describe('O12A Repay in Kind', () => {
    it("makes each player's life total the lowest among all players", () => {
      const game = table()
      game.seats[0].lifeTotal = 30
      game.seats[1].lifeTotal = 7
      game.run('Repay in Kind')
      expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([7, 7])
    })
    it('lowers only: a player already at the lowest total, or everyone equal, is unchanged', () => {
      const game = table()
      game.seats[0].lifeTotal = 3
      game.seats[1].lifeTotal = 25
      game.run('Repay in Kind')
      expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([3, 3])
      const equal = table()
      equal.run('Repay in Kind')
      expect(equal.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 20])
    })
  })

  describe('O12A Trace of Abundance', () => {
    const setup = () => {
      const game = table()
      const land: any = game.put(1, 'Forest', 'forest')
      land.landRulesDefinition = getCardLandRulesDefinition(land)
      game.put(1, 'Trace of Abundance', 'trace').attachedToCardId = 'forest'
      game.put(1, 'Forest', 'plain')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      return game
    }
    it('adds an additional mana of any color when the enchanted land is tapped for mana', () => {
      const game = setup()
      const result: any = withTriggeredManaChoice(game.state, ['red'], () => tapBasicLandForMana(game.seats, game.state, 1, 'forest'))
      expect(result.ok, result.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ green: 1, red: 1 })
    })
    it('gives the enchanted land shroud and no extra mana for another land', () => {
      const game = setup()
      expect(game.view(game.find('forest')).keywords).toContain('Shroud')
      expect(game.view(game.find('plain')).keywords).not.toContain('Shroud')
      const land: any = game.find('plain')
      land.landRulesDefinition = getCardLandRulesDefinition(land)
      const result: any = tapBasicLandForMana(game.seats, game.state, 1, 'plain')
      expect(result.ok, result.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ green: 1, red: 0 })
    })
  })

  describe('O12A Illuminate', () => {
    const run = (optional: string[]) => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel')
      const hand = game.zone(1, 'handCards').length
      game.run('Illuminate', { targetCardId: 'angel' }, { xValue: 3, costs: { optional } })
      return { game, drawn: game.zone(1, 'handCards').length - hand }
    }
    it('deals X damage to the creature and nothing more without kicker', () => {
      const { game, drawn } = run([])
      expect(game.find('angel').damageMarked).toBe(3)
      expect(game.seats[1].lifeTotal).toBe(20)
      expect(drawn).toBe(0)
    })
    it('the {2}{R} kicker deals X damage to its controller; the {3}{U} kicker draws X cards', () => {
      const red = run(['kickerA'])
      expect(red.game.seats[1].lifeTotal).toBe(17)
      expect(red.drawn).toBe(0)
      const blue = run(['kickerB'])
      expect(blue.game.seats[1].lifeTotal).toBe(20)
      expect(blue.drawn).toBe(3)
      const both = run(['kickerA', 'kickerB'])
      expect(both.game.seats[1].lifeTotal).toBe(17)
      expect(both.drawn).toBe(3)
    })
  })

  describe('O12A Cruel Alliance', () => {
    const board = () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Serra Angel', 'angel')
      return game
    }
    it('exiles a creature with mana value 3 or less; a bigger one is refused', () => {
      const game = board()
      expect(game.cast('Cruel Alliance', { targetCardId: 'angel' }).ok).toBe(false)
      game.run('Cruel Alliance', { targetCardId: 'bears' })
      expect(game.zone(2, 'exileCards')).toContain('bears')
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('cast using teamwork it exiles any creature and you gain 3 life', () => {
      const game = board()
      game.put(1, 'Colossal Dreadmaw', 'mate')
      game.run('Cruel Alliance', { secondTargetCardId: 'angel' }, { teamworkCardIds: ['mate'] })
      expect(game.zone(2, 'exileCards')).toContain('angel')
      expect(game.find('mate').rotation).toBe(90)
      expect(game.seats[0].lifeTotal).toBe(23)
      expect(game.find('bears')).toBeDefined()
    })
  })

  describe("O12A Rowan's Grim Search", () => {
    const library = (game: any) => {
      game.seats[0].mainDeck = Array.from({ length: 6 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `l${index}`, ownerSeatId: 1 }))
    }
    it('without bargain it only draws two cards and loses 2 life', () => {
      const game = table()
      library(game)
      game.run("Rowan's Grim Search")
      expect(game.zone(1, 'handCards')).toEqual(['l5', 'l4'])
      expect(game.seats[0].lifeTotal).toBe(18)
      expect(game.zone(1, 'graveyardCards')).toEqual(["Rowan's Grim Search-spell"])
    })
    it('bargained, puts the chosen cards back on top in the order chosen and the rest into the graveyard, then draws two', () => {
      const game = table()
      library(game)
      game.put(1, 'Sol Ring', 'ring')
      game.run("Rowan's Grim Search", {}, { bargainSacrificeCardId: 'ring' }, [['l4', 'l2'], ['l2', 'l4']])
      // The top four were l5, l4, l3, l2: l5 and l3 go to the graveyard, l2 then l4 go back on top and are drawn.
      expect(game.zone(1, 'graveyardCards').filter((id: string) => !id.endsWith('-spell')).sort()).toEqual(['l3', 'l5', 'ring'])
      expect(game.zone(1, 'handCards')).toEqual(['l2', 'l4'])
      expect(game.seats[0].lifeTotal).toBe(18)
    })
    it('can put none back: all four go to the graveyard', () => {
      const game = table()
      library(game)
      game.put(1, 'Sol Ring', 'ring')
      game.run("Rowan's Grim Search", {}, { bargainSacrificeCardId: 'ring' }, [[]])
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['l5', 'l4', 'l3', 'l2']))
      expect(game.zone(1, 'handCards')).toEqual(['l1', 'l0'])
    })
  })

  describe('O12A Discover the Impossible', () => {
    const setup = () => {
      const game = table()
      game.seats[0].mainDeck = []
      for (const [name, id] of [['Island', 'l0'], ['Island', 'l1'], ['Lightning Bolt', 'bolt'], ['Hill Giant', 'giant'], ['Island', 'l2'], ['Island', 'l3']] as const) game.put(1, name, id, 'mainDeck')
      return game
    }
    it('exiles the chosen card of the top five and puts it into your hand when it is not an instant with mana value 2 or less; the rest go to the bottom', () => {
      const game = setup()
      game.run('Discover the Impossible', {}, {}, ['giant'])
      expect(game.zone(1, 'handCards')).toEqual(['giant'])
      expect(game.zone(1, 'exileCards')).not.toContain('giant')
      // The top five were l3, l2, giant, bolt, l1: the four others are at the bottom, so the sixth card (l0) is on top.
      expect(game.seats[0].mainDeck).toHaveLength(5)
      expect(game.seats[0].mainDeck.at(-1).id).toBe('l0')
    })
    it('offers a free cast of an instant with mana value 2 or less, and puts it into your hand when you decline', () => {
      const game = setup()
      const cast = game.cast('Discover the Impossible')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      game.answer(1, { values: ['bolt'], cardIds: ['bolt'] })
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
      game.answer(1, { value: 'decline' })
      game.drain()
      expect(game.zone(1, 'handCards')).toEqual(['bolt'])
      expect(game.zone(1, 'exileCards')).toEqual([])
    })
  })

  describe('O12A Ignorant Bliss', () => {
    it('exiles your hand and returns the same cards at the next end step, then draws a card', () => {
      const game = table()
      for (const id of ['h1', 'h2', 'h3']) game.put(1, 'Grizzly Bears', id, 'handCards')
      game.put(1, 'Island', 'top', 'mainDeck')
      game.run('Ignorant Bliss')
      expect(game.zone(1, 'handCards')).toEqual([])
      expect(game.zone(1, 'exileCards').sort()).toEqual(['h1', 'h2', 'h3'])
      game.runTo('endStep')
      game.drain()
      expect(game.zone(1, 'exileCards')).toEqual([])
      expect(game.zone(1, 'handCards').sort()).toEqual(['h1', 'h2', 'h3', 'top'])
    })
    it('does not touch the graveyard or other players, and an empty hand still draws', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'theirs', 'handCards')
      game.put(1, 'Island', 'top', 'mainDeck')
      game.run('Ignorant Bliss')
      expect(game.zone(2, 'handCards')).toEqual(['theirs'])
      game.runTo('endStep')
      game.drain()
      expect(game.zone(1, 'handCards')).toEqual(['top'])
    })
  })

  describe('O12A Desertion', () => {
    const countered = (spell: string, targets: any = {}) => {
      const game = table()
      game.mana()
      const cast = game.castRaw(1, spell, 'victim', targets)
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      const stackId = game.state.stack.find((item: any) => item.sourceCardId === 'victim')?.id
      game.mana()
      const counter = game.castRaw(2, 'Desertion', 'desertion', { targetStackObjectId: stackId, stackObjectId: stackId })
      expect(counter.ok, counter.error).toBe(true)
      game.drain()
      return game
    }
    it('puts a countered creature spell onto the battlefield under your control', () => {
      const game = countered('Hill Giant')
      expect(game.seatOf('victim')).toBe(2)
      expect(game.zone(1, 'graveyardCards')).not.toContain('victim')
    })
    it('a countered instant goes to its owner\'s graveyard as usual', () => {
      const game = countered('Lightning Bolt', { targetSeatId: 2 })
      expect(game.find('victim')).toBeUndefined()
      expect(game.zone(1, 'graveyardCards')).toContain('victim')
      expect(game.seats[1].lifeTotal).toBe(20)
    })
  })

  describe('O12A Systems Override', () => {
    it('gains control of a creature until end of turn, untaps it and gives it haste', () => {
      const game = table()
      const bears: any = game.put(2, 'Grizzly Bears', 'bears')
      bears.rotation = 90
      game.put(2, 'Island', 'island')
      expect(game.cast('Systems Override', { targetCardId: 'island' }).ok).toBe(false)
      game.run('Systems Override', { targetCardId: 'bears' })
      expect(game.seatOf('bears')).toBe(1)
      expect(game.find('bears').rotation).toBe(0)
      expect(game.view(game.find('bears')).keywords).toContain('Haste')
    })
    it('a Spacecraft gets ten charge counters, removed at the beginning of the next end step', () => {
      const game = table()
      Object.assign(game.put(2, 'Sol Ring', 'ship'), { type_line: 'Artifact — Spacecraft' })
      game.run('Systems Override', { targetCardId: 'ship' })
      expect(getCounterAmount(game.find('ship'), 'charge')).toBe(10)
      game.runTo('endStep')
      game.drain()
      expect(getCounterAmount(game.find('ship'), 'charge')).toBe(0)
    })
    it('an ordinary artifact gets no counters', () => {
      const game = table()
      game.put(2, 'Sol Ring', 'ring')
      game.run('Systems Override', { targetCardId: 'ring' })
      expect(game.seatOf('ring')).toBe(1)
      expect(getCounterAmount(game.find('ring'), 'charge')).toBe(0)
    })
  })

  describe('O12A Yisan, the Wanderer Bard', () => {
    it('puts a verse counter on itself as a cost and fetches a creature with mana value equal to the counters', () => {
      const game = table()
      game.seats[0].mainDeck = []
      for (const [name, id] of [['Hill Giant', 'giant'], ['Grizzly Bears', 'bears'], ['Llanowar Elves', 'elves'], ['Island', 'island']] as const) game.put(1, name, id, 'mainDeck')
      game.put(1, 'Yisan, the Wanderer Bard', 'yisan')
      game.act('yisan', { index: 0 }, ['elves'])
      expect(getCounterAmount(game.find('yisan'), 'verse')).toBe(1)
      expect(game.find('elves')).toBeDefined()
      expect(game.find('bears')).toBeUndefined()
      game.find('yisan').rotation = 0
      game.act('yisan', { index: 0 }, ['bears'])
      expect(getCounterAmount(game.find('yisan'), 'verse')).toBe(2)
      expect(game.find('bears')).toBeDefined()
      expect(game.find('giant')).toBeUndefined()
    })
    it('needs to tap, so it can only be activated once untapped', () => {
      const game = table()
      const yisan: any = game.put(1, 'Yisan, the Wanderer Bard', 'yisan')
      yisan.rotation = 90
      expect(game.activate('yisan', { index: 0 }).ok).toBe(false)
      expect(getCounterAmount(game.find('yisan'), 'verse')).toBe(0)
    })
  })

  describe('O12A Tale of Katara and Toph', () => {
    it('puts a +1/+1 counter on a creature of yours the first time it becomes tapped on your turn', () => {
      const game = table()
      game.put(1, 'Tale of Katara and Toph', 'tale')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      ready(game, 'bears')
      game.attack('bears')
      game.drain()
      expect(stats(game, 'bears')).toEqual([3, 3])
      expect(stats(game, 'giant')).toEqual([3, 3])
    })
    it("grants nothing to an opponent's creature", () => {
      const game = table()
      game.put(1, 'Tale of Katara and Toph', 'tale')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.find('theirs').enteredTurnNumber = 0
      game.attackAs(2, 'theirs')
      game.drain()
      expect(stats(game, 'theirs')).toEqual([2, 2])
    })
  })

  describe('O12A Surge of Brilliance', () => {
    const library = (game: any) => { for (let index = 0; index < 5; index += 1) game.put(1, 'Island', `l${index}`, 'mainDeck') }
    it('draws nothing when every spell you cast this turn came from your hand', () => {
      const game = table()
      library(game)
      game.run('Surge of Brilliance')
      expect(game.zone(1, 'handCards')).toEqual([])
    })
    it("draws a card for each spell you've cast this turn from anywhere other than your hand", () => {
      const game = table()
      library(game)
      game.state.spellsCastThisTurn = [
        { seatId: 1, cardId: 'a', name: 'A', typeLine: 'Instant', colors: [], fromZone: 'exile' },
        { seatId: 1, cardId: 'b', name: 'B', typeLine: 'Sorcery', colors: [], fromZone: 'graveyard' },
        { seatId: 1, cardId: 'c', name: 'C', typeLine: 'Instant', colors: [], fromZone: 'hand', fromHand: true },
        { seatId: 2, cardId: 'd', name: 'D', typeLine: 'Instant', colors: [], fromZone: 'exile' }]
      game.run('Surge of Brilliance')
      expect(game.zone(1, 'handCards')).toHaveLength(2)
    })
  })

  describe('O12A Here Comes a New Hero!', () => {
    const setup = () => {
      const game = table()
      for (let index = 0; index < 6; index += 1) game.put(2, 'Island', `l${index}`, 'mainDeck')
      game.put(2, 'Serra Angel', 'angel')
      game.put(1, 'Grizzly Bears', 'bears')
      return game
    }
    it('target player draws X cards and a token copy of a creature with mana value X or less is created', () => {
      const game = setup()
      game.run('Here Comes a New Hero!', { targetSeatId: 2, secondTargetCardId: 'bears' }, { xValue: 3 })
      expect(game.zone(2, 'handCards')).toHaveLength(3)
      expect(game.tokens(1, 'Grizzly Bears')).toHaveLength(1)
    })
    it('refuses a creature with mana value above X, and the copy is optional', () => {
      const game = setup()
      expect(game.cast('Here Comes a New Hero!', { targetSeatId: 2, secondTargetCardId: 'angel' }, { xValue: 3 }).ok).toBe(false)
      const none = setup()
      for (let index = 0; index < 4; index += 1) none.put(1, 'Island', `m${index}`, 'mainDeck')
      none.run('Here Comes a New Hero!', { targetSeatId: 1 }, { xValue: 2 })
      expect(none.zone(1, 'handCards')).toHaveLength(2)
      expect(none.tokens(1, 'Grizzly Bears')).toHaveLength(0)
    })
  })

  describe("O12A Great Intelligence's Plan", () => {
    const start = () => {
      const game = table()
      for (let index = 0; index < 5; index += 1) game.put(1, 'Island', `m${index}`, 'mainDeck')
      for (let index = 0; index < 4; index += 1) game.put(2, 'Grizzly Bears', `h${index}`, 'handCards')
      const cast = game.cast("Great Intelligence's Plan", { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      return game
    }
    it('draws three; the opponent may choose to discard three cards', () => {
      const game = start()
      expect(game.zone(1, 'handCards')).toHaveLength(3)
      expect(game.state.pendingKeywordChoice?.decision?.chooserSeatId).toBe(2)
      game.answer(2, { value: 'discard' })
      game.drain()
      expect(game.zone(2, 'handCards')).toHaveLength(1)
      expect(game.zone(2, 'graveyardCards')).toHaveLength(3)
    })
    it('or the caster is offered a free cast of a spell from their hand', () => {
      const game = start()
      game.put(1, 'Grizzly Bears', 'mine', 'handCards')
      game.answer(2, { value: 'cast' })
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
      expect(game.state.pendingKeywordChoice?.decision?.chooserSeatId).toBe(1)
      game.answer(1, { value: 'decline' })
      game.drain()
      expect(game.zone(2, 'handCards')).toHaveLength(4)
      expect(game.zone(2, 'graveyardCards')).toHaveLength(0)
    })
  })

  describe('O12A Ensnared by the Mara', () => {
    const start = () => {
      const game = table()
      game.seats[1].mainDeck = []
      // Bottom to top: the top card is the last.
      for (const [name, id] of [['Island', 'bottom'], ['Serra Angel', 'angel'], ['Island', 'land2'], ['Island', 'land1'], ['Grizzly Bears', 'bears']] as const) game.put(2, name, id, 'mainDeck')
      const cast = game.cast('Ensnared by the Mara')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      return game
    }
    it('the opponent may exile the top four cards and take damage equal to their total mana value', () => {
      const game = start()
      game.answer(2, { value: 'damage' })
      game.drain()
      expect(game.zone(2, 'exileCards')).toHaveLength(4)
      expect(game.seats[1].lifeTotal).toBe(20 - (2 + 0 + 0 + 5))
      expect(game.seats[1].mainDeck).toHaveLength(1)
    })
    it('or exile cards until a nonland card, which you may cast for free', () => {
      const game = start()
      game.answer(2, { value: 'exile' })
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
      expect(game.state.pendingKeywordChoice?.decision?.chooserSeatId).toBe(1)
      game.answer(1, { value: 'decline' })
      game.drain()
      expect(game.zone(2, 'exileCards')).toEqual(['bears'])
      expect(game.seats[1].lifeTotal).toBe(20)
    })
  })
})

describe("o16g-frenetic-sliver", () => {
  // O16G Frenetic Sliver: the coin (node:crypto randomInt) is fixed per test.
  const coin = { next: 1 }
  beforeAll(() => {
    setRandomIntForTests((...args: any[]) => (args.length === 1 && args[0] === 2 ? coin.next : (defaultRandomInt as any)(...args)))
  })


  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Frenetic Sliver', 'Grizzly Bears', 'Metallic Sliver']) })
  beforeEach(() => { coin.next = 1 })
  const table = () => familyTable(cards) as any

  describe('O16G Frenetic Sliver', () => {
    it('exiles a Sliver on a won flip and returns it at the beginning of the next end step', () => {
      const game = table()
      game.put(1, 'Frenetic Sliver', 'frenetic'); game.put(1, 'Metallic Sliver', 'metallic')
      const result = game.activate('metallic')
      expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'exileCards')).toContain('metallic')
      game.runTo('endStep')
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('metallic')
    })
    it('sacrifices a Sliver on a lost flip, whoever controls it, and gives nothing to other creatures', () => {
      coin.next = 0
      const game = table()
      game.put(1, 'Frenetic Sliver', 'frenetic'); game.put(2, 'Metallic Sliver', 'theirs'); game.put(1, 'Grizzly Bears', 'bears')
      expect(game.activate('bears').ok).toBe(false)
      game.state.prioritySeatId = 2
      const result = game.activate('theirs', { seatId: 2 })
      game.drain()
      expect(result.ok, result.error).toBe(true)
      expect(game.zone(2, 'graveyardCards')).toContain('theirs')
    })
  })
  afterAll(() => { resetRandomIntForTests() })
})

describe("o17m-planar-chaos", () => {
  // O17M: Planar Chaos. The coins (node:crypto randomInt) are fixed per test, in the order they are flipped (1 wins, 0 loses).
  const coins = { queue: [] as number[] }
  beforeAll(() => {
    setRandomIntForTests((...args: any[]) => {
      if (args.length === 1 && args[0] === 2 && coins.queue.length > 0) return coins.queue.shift()
      return (defaultRandomInt as any)(...args)
    })
  })


  const NAMES = ['Planar Chaos', 'Lightning Bolt', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  beforeEach(() => { coins.queue = [] })

  describe('O17M Planar Chaos', () => {
    it('counters a spell when its caster loses the flip, whoever casts it', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Planar Chaos', 'chaos')
      coins.queue = [0]
      const bolt = game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2)
      expect(bolt.ok, bolt.error).toBe(true)
      game.trigger(bolt.events ?? [])
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.zone(2, 'graveyardCards')).toContain('Lightning Bolt-spell')
    })
    it('lets the spell resolve when its caster wins the flip', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Planar Chaos', 'chaos')
      coins.queue = [1]
      const bolt = game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2)
      game.trigger(bolt.events ?? [])
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(17)
    })
    it('your upkeep: sacrifices itself when you lose the flip, keeps itself when you win', () => {
      const lose = familyTable(cards) as any
      lose.put(1, 'Planar Chaos', 'chaos')
      coins.queue = [0]
      lose.trigger([{ type: 'upkeep-begins', seatId: 1, cardId: 'chaos' }])
      lose.drain()
      expect(lose.zone(1, 'graveyardCards')).toContain('chaos')
      const win = familyTable(cards) as any
      win.put(1, 'Planar Chaos', 'chaos')
      coins.queue = [1]
      win.trigger([{ type: 'upkeep-begins', seatId: 1, cardId: 'chaos' }])
      win.drain()
      expect(win.zone(1, 'battlefieldCards')).toContain('chaos')
    })
  })
  afterAll(() => { resetRandomIntForTests() })
})

describe("o20h-fickle-efreet", () => {
  // O20H: Fickle Efreet. The coin (node:crypto randomInt) is fixed per test: 1 wins the flip, 0 loses it.
  const coin = { next: 1 }
  beforeAll(() => {
    setRandomIntForTests((...args: any[]) => (args.length === 1 && args[0] === 2 ? coin.next : (defaultRandomInt as any)(...args)))
  })


  const NAMES = ['Fickle Efreet', 'Grizzly Bears', 'Llanowar Elves', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  beforeEach(() => { coin.next = 1 })

  const attackThroughCombat = () => {
    const game = familyTable(cards) as any
    game.put(1, 'Fickle Efreet', 'efreet'); ready(game, 'efreet')
    game.attack('efreet'); game.drain()
    expect(game.state.delayedTriggers?.length).toBe(1)
    game.dealCombatDamage(); game.drain()
    game.runTo('endOfCombat'); game.drain()
    return game
  }

  describe('O20H Fickle Efreet', () => {
    it('an opponent gains control of it when you lose the flip at end of combat', () => {
      coin.next = 0
      const game = attackThroughCombat()
      expect(game.seatOf('efreet')).toBe(2)
    })
    it('you keep it when you win the flip', () => {
      coin.next = 1
      const game = attackThroughCombat()
      expect(game.seatOf('efreet')).toBe(1)
    })
    it('also schedules a flip when it blocks, and the opponent takes it when you lose', () => {
      coin.next = 0
      const game = familyTable(cards) as any
      game.put(1, 'Fickle Efreet', 'efreet')
      game.state.activeSeatId = 2
      game.put(2, 'Llanowar Elves', 'attacker'); game.onBattlefield(2, 'attacker').enteredTurnNumber = 0
      game.attackAs(2, 'attacker'); game.drain()
      game.runTo('declareBlockers')
      block(game, 'efreet', 'attacker', 1)
      pass(game, 2); pass(game, 1); game.drain()
      expect(game.state.delayedTriggers?.length).toBe(1)
      game.dealCombatDamage(); game.drain(); game.runTo('endOfCombat'); game.drain()
      expect(game.seatOf('efreet')).toBe(2)
    })
  })
  afterAll(() => { resetRandomIntForTests() })
})
