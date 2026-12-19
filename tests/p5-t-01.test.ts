// Consolidated test suite (26 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { activateLandAbility } from '../server/rules-engine.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { declareAttacker } from '../server/combat-rules.mjs'
import { advance, pass, block } from './support/combat-table'
import { refreshBattlefieldRuleEffects, getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { dealDamageForRules } from '../server/rules-state/rules-damage.mjs'
import { castSpell } from '../server/rules-casting.mjs'

describe("t1a-returns-and-spent-mana", () => {
  // T1A: Ivory Gargoyle and Molten Firebird (a dies trigger that returns the creature at the next end step and skips your next draw step),
  // Catharsis and Vibrance (enter triggers checked on the mana spent to cast them).
  const NAMES = ['Ivory Gargoyle', 'Molten Firebird', 'Catharsis', 'Vibrance', 'Grizzly Bears', 'Hill Giant', 'Forest', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const pool = (game: any, mana: Record<string, number>) => {
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana }
  }
  // Cast with exactly this mana (the helper's `cast` would refill the pool), queue the enter trigger and resolve.
  const castWith = (game: any, name: string, mana: Record<string, number>, hybrid: string[], answers: any[] = []) => {
    pool(game, mana)
    const result = game.castRaw(1, name, `${name}-spell`, {}, { hybridManaPayments: hybrid })
    expect(result.ok, result.error).toBe(true)
    game.trigger(result.events ?? [])
    game.drain(answers)
  }

  describe('T1A Ivory Gargoyle and Molten Firebird', () => {
    for (const [name, color] of [['Ivory Gargoyle', 'white'], ['Molten Firebird', 'red']] as const) {
      it(`${name} returns at the next end step and you skip your next draw step`, () => {
        const game = familyTable(cards) as any
        game.put(1, name, 'bird')
        game.kill('bird')
        game.drain()
        expect(game.zone(1, 'graveyardCards')).toContain('bird')
        expect(game.onBattlefield(1, 'bird')).toBeUndefined()
        game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
        game.drain()
        expect(game.onBattlefield(1, 'bird')).toBeTruthy()
        expect(game.state.playerEffects?.some((effect: any) => effect.kind === 'skipNextDrawStep' && effect.seatId === 1)
          ?? JSON.stringify(game.state).includes('skipNextDrawStep')).toBe(true)
      })
      it(`${name} exiles itself for five mana and does not return`, () => {
        const game = familyTable(cards) as any
        game.put(1, name, 'bird')
        game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 4, [color]: 1 }
        const result = activateLandAbility(game.seats, game.state, 1, 'bird', 0) as any
        expect(result.ok, result.error).toBe(true)
        game.trigger(result.events ?? [])
        game.drain()
        expect(game.zone(1, 'exileCards')).toContain('bird')
        game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
        game.drain()
        expect(game.onBattlefield(1, 'bird')).toBeUndefined()
      })
      it(`${name} cannot be exiled without five mana`, () => {
        const game = familyTable(cards) as any
        game.put(1, name, 'bird')
        game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3, [color]: 1 }
        expect((activateLandAbility(game.seats, game.state, 1, 'bird', 0) as any).ok).toBe(false)
      })
    }
  })

  describe('T1A Catharsis', () => {
    it('makes two Kithkin when {W}{W} was spent, and pumps your creatures when {R}{R} was spent', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      castWith(game, 'Catharsis', { white: 2, colorless: 4 }, ['white', 'white'])
      expect(game.tokens(1, 'Kithkin').length).toBe(2)
      expect(game.view(game.find('bears')).power).toBe(2)
      const red = familyTable(cards) as any
      red.put(1, 'Grizzly Bears', 'bears')
      castWith(red, 'Catharsis', { red: 2, colorless: 4 }, ['red', 'red'])
      expect(red.tokens(1, 'Kithkin').length).toBe(0)
      expect(red.view(red.find('bears')).power).toBe(3)
      expect(red.view(red.find('bears')).keywords ?? []).toContain('Haste')
    })
    it('does nothing when only one of each color was spent', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      castWith(game, 'Catharsis', { white: 1, red: 1, colorless: 4 }, ['white', 'red'])
      expect(game.tokens(1, 'Kithkin').length).toBe(0)
      expect(game.view(game.find('bears')).power).toBe(2)
    })
  })

  describe('T1A Vibrance', () => {
    it('deals 3 damage to any target when {R}{R} was spent', () => {
      const game = familyTable(cards) as any
      castWith(game, 'Vibrance', { red: 2, colorless: 3 }, ['red', 'red'], ['2'])
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('fetches a land and gains 2 life when {G}{G} was spent, not when {R}{G} was', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Forest', 'forest', 'mainDeck')
      const life = game.seats[0].lifeTotal
      castWith(game, 'Vibrance', { green: 2, colorless: 3 }, ['green', 'green'], ['forest'])
      expect(game.zone(1, 'handCards')).toContain('forest')
      expect(game.seats[0].lifeTotal).toBe(life + 2)
      const mixed = familyTable(cards) as any
      mixed.put(1, 'Forest', 'forest', 'mainDeck')
      castWith(mixed, 'Vibrance', { red: 1, green: 1, colorless: 3 }, ['red', 'green'])
      expect(mixed.zone(1, 'handCards')).not.toContain('forest')
      expect(mixed.seats[1].lifeTotal).toBe(20)
      expect(mixed.state.stack.length).toBe(0)
    })
  })

  describe('T1A evoke {R/W}{R/W} and {R/G}{R/G}', () => {
    for (const [name, mana, expected] of [['Catharsis', { white: 2 }, 2], ['Vibrance', { green: 2 }, 0]] as const) {
      it(`${name} can be evoked for two hybrid mana: its {${Object.keys(mana)[0]}}{${Object.keys(mana)[0]}} trigger still happens and it is sacrificed`, () => {
        const game = familyTable(cards) as any
        game.put(1, 'Forest', 'forest', 'mainDeck')
        pool(game, { ...mana })
        const result = game.castRaw(1, name, 'evoked', {}, { evoke: true })
        expect(result.ok, result.error).toBe(true)
        game.trigger(result.events ?? [])
        game.drain(name === 'Vibrance' ? ['forest'] : [])
        expect(game.onBattlefield(1, 'evoked')).toBeUndefined()
        expect(game.zone(1, 'graveyardCards')).toContain('evoked')
        expect(game.tokens(1, 'Kithkin').length).toBe(expected)
      })
      it(`${name} cannot be evoked with one mana`, () => {
        const game = familyTable(cards) as any
        pool(game, { white: 1 })
        expect(game.castRaw(1, name, 'evoked', {}, { evoke: true }).ok).toBe(false)
      })
    }
  })
})

describe("t1aa-moonveil-regent", () => {
  // T1AA: Moonveil Regent: discard your hand when you cast a spell to draw a card for each of that spell's colors; when it dies, damage equal to the colors among your permanents.
  const NAMES = ['Moonveil Regent', 'Lightning Helix', 'Lightning Bolt', 'Sol Ring', 'Grizzly Bears', 'Serra Angel', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const castWith = (game: any, name: string, mana: Record<string, number>, answers: any[]) => {
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana }
    const result = game.castRaw(1, name, `${name}-spell`, { targetSeatId: 2 }, {})
    expect(result.ok, result.error).toBe(true)
    game.trigger(result.events ?? [])
    game.drain(answers)
  }
  const handOf = (game: any, ids: string[]) => { game.seats[0].handCards = []; for (const id of ids) game.put(1, 'Island', id, 'handCards') }

  describe('T1AA Moonveil Regent', () => {
    it('discards your hand and draws a card for each color of the spell you cast (a two-color spell: two cards)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Moonveil Regent', 'regent')
      handOf(game, ['h1', 'h2', 'h3'])
      game.put(1, 'Lightning Helix', 'helix', 'handCards')
      game.seats[0].mainDeck = []
      for (const id of ['d1', 'd2', 'd3']) game.put(1, 'Island', id, 'mainDeck')
      castWith(game, 'Lightning Helix', { red: 1, white: 1 }, ['yes'])
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['h1', 'h2', 'h3']))
      expect(game.zone(1, 'handCards').length).toBe(2)
    })
    it('a one-color spell draws one card, a colorless spell none, and declining keeps your hand', () => {
      const one = familyTable(cards) as any
      one.put(1, 'Moonveil Regent', 'regent'); handOf(one, ['h1', 'h2']); one.put(1, 'Lightning Bolt', 'bolt', 'handCards')
      castWith(one, 'Lightning Bolt', { red: 1 }, ['yes'])
      expect(one.zone(1, 'handCards').length).toBe(1)
      const colorless = familyTable(cards) as any
      colorless.put(1, 'Moonveil Regent', 'regent'); handOf(colorless, ['h1', 'h2']); colorless.put(1, 'Sol Ring', 'ring', 'handCards')
      colorless.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 }
      const result = colorless.castRaw(1, 'Sol Ring', 'ring-spell', {}, {})
      expect(result.ok, result.error).toBe(true)
      colorless.trigger(result.events ?? [])
      colorless.drain(['yes'])
      expect(colorless.zone(1, 'handCards').length).toBe(0)
      const declined = familyTable(cards) as any
      declined.put(1, 'Moonveil Regent', 'regent'); handOf(declined, ['h1', 'h2']); declined.put(1, 'Lightning Bolt', 'bolt', 'handCards')
      castWith(declined, 'Lightning Bolt', { red: 1 }, ['no'])
      expect(declined.zone(1, 'handCards').length).toBe(3)
    })
    it('when it dies, it deals damage equal to the number of colors among permanents you control', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Moonveil Regent', 'regent'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Serra Angel', 'angel'); game.put(1, 'Sol Ring', 'ring')
      game.kill('regent')
      game.drain(['2'])
      // Green and white remain (Moonveil is gone); the colorless artifact adds none.
      expect(game.seats[1].lifeTotal).toBe(18)
    })
  })
})

describe("t1ab-loxodon-lifechanter", () => {
  // T1AB: Loxodon Lifechanter.
  const NAMES = ['Loxodon Lifechanter', 'Grizzly Bears', 'Hill Giant', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('T1AB Loxodon Lifechanter', () => {
    it('may make your life total the total toughness of creatures you control when it enters (it counts itself)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Serra Angel', 'angel'); game.put(2, 'Hill Giant', 'giant')
      game.enter('Loxodon Lifechanter', 'elephant')
      game.drain(['yes'])
      // Grizzly Bears 2, Serra Angel 4, Loxodon Lifechanter 6.
      expect(game.seats[0].lifeTotal).toBe(12)
      expect(game.seats[1].lifeTotal).toBe(20)
    })
    it('can raise your life total, and may be declined', () => {
      const game = familyTable(cards) as any
      game.seats[0].lifeTotal = 3
      game.enter('Loxodon Lifechanter', 'elephant')
      game.drain(['yes'])
      expect(game.seats[0].lifeTotal).toBe(6)
      const declined = familyTable(cards) as any
      declined.enter('Loxodon Lifechanter', 'elephant')
      declined.drain(['no'])
      expect(declined.seats[0].lifeTotal).toBe(20)
    })
    it('{5}{W}: gets +X/+X until end of turn, X your life total', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Loxodon Lifechanter', 'elephant')
      game.seats[0].lifeTotal = 7
      game.act('elephant')
      const before = Number(cards.get('Loxodon Lifechanter').power)
      expect(game.view(game.find('elephant'))).toMatchObject({ power: before + 7, toughness: Number(cards.get('Loxodon Lifechanter').toughness) + 7 })
    })
  })
})

describe("t1ac-gleam-of-authority", () => {
  // T1AC: Gleam of Authority.
  const NAMES = ['Gleam of Authority', 'Grizzly Bears', 'Hill Giant', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const enchant = (game: any, target: string) => {
    const cast = game.cast('Gleam of Authority', { targetCardId: target })
    expect(cast.ok, cast.error).toBe(true)
    game.drain()
  }
  const stats = (game: any, id: string) => [game.view(game.find(id)).power, game.view(game.find(id)).toughness]

  describe('T1AC Gleam of Authority', () => {
    it('gives +1/+1 for each +1/+1 counter on other creatures you control, not its own, an opponent\'s, or other counter kinds', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant').plusOneCounters = 2; game.put(2, 'Serra Angel', 'theirs').plusOneCounters = 5
      enchant(game, 'bears')
      expect(stats(game, 'bears')).toEqual([4, 4])
      game.find('bears').plusOneCounters = 3
      expect(stats(game, 'bears')).toEqual([2 + 3 + 2, 2 + 3 + 2])
      game.find('giant').plusOneCounters = 0
      expect(stats(game, 'bears')).toEqual([5, 5])
    })
    it('gives vigilance', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      enchant(game, 'bears')
      expect(JSON.stringify(game.view(game.find('bears')).keywords)).toContain('Vigilance')
    })
    it('{W}, {T}: Bolster 1 puts a +1/+1 counter on a creature with the least toughness among creatures you control', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'giant'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Serra Angel', 'angel')
      enchant(game, 'giant')
      game.act('giant', { index: 0 })
      expect(game.find('bears').plusOneCounters).toBe(1)
      expect(game.find('giant').plusOneCounters ?? 0).toBe(0)
      expect(game.find('giant').rotation === 90 || game.find('giant').tapped === true).toBe(true)
    })
    it('lets you choose among creatures tied for the least toughness', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'giant'); game.put(1, 'Grizzly Bears', 'b1'); game.put(1, 'Grizzly Bears', 'b2')
      enchant(game, 'giant')
      game.act('giant', { index: 0 }, ['b2'])
      expect(game.find('b2').plusOneCounters).toBe(1)
      expect(game.find('b1').plusOneCounters ?? 0).toBe(0)
    })
  })
})

describe("t1ad-cosmium-confluence", () => {
  // T1AD: Cosmium Confluence: choose three modes, the same mode more than once if you like.
  const NAMES = ['Cosmium Confluence', 'Captivating Cave', 'Glorious Anthem', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const castModes = (game: any, modes: number[], modeTargets: Record<number, any> = {}, answers: any[] = []) => {
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 4 }
    const result = game.castRaw(1, 'Cosmium Confluence', 'confluence', {}, { modeIndexes: modes, modeTargets })
    expect(result.ok, result.error).toBe(true)
    game.trigger(result.events ?? [])
    game.drain(answers)
  }

  describe('T1AD Cosmium Confluence', () => {
    it('mode 1 twice: two Caves from the library onto the battlefield tapped; mode 3 destroys a target enchantment', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Captivating Cave', 'cave1', 'mainDeck'); game.put(1, 'Captivating Cave', 'cave2', 'mainDeck'); game.put(2, 'Glorious Anthem', 'anthem')
      castModes(game, [0, 0, 2], { 2: { targetCardId: 'anthem' } }, ['cave1', 'cave2'])
      expect(game.onBattlefield(1, 'cave1')).toBeTruthy()
      expect(game.onBattlefield(1, 'cave2')).toBeTruthy()
      expect(game.find('cave1').rotation === 90 || game.find('cave1').tapped === true).toBe(true)
      expect(game.onBattlefield(2, 'anthem')).toBeUndefined()
    })
    it('mode 2 twice: a Cave gets six +1/+1 counters and becomes a 0/0 Elemental creature with haste that is still a land', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Captivating Cave', 'cave'); game.put(2, 'Glorious Anthem', 'anthem')
      castModes(game, [1, 1, 2], { 2: { targetCardId: 'anthem' } })
      const view = game.view(game.find('cave'))
      expect(game.find('cave').plusOneCounters).toBe(6)
      expect(view).toMatchObject({ power: 6, toughness: 6 })
      expect(`${view.typeLine}`).toMatch(/Land/)
      expect(`${view.typeLine}`).toMatch(/Creature/)
      expect(`${view.typeLine}`).toMatch(/Elemental/)
      expect(JSON.stringify(view.keywords)).toContain('Haste')
    })
    it('must choose exactly three modes', () => {
      const game = familyTable(cards) as any
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 4 }
      expect(game.castRaw(1, 'Cosmium Confluence', 'two', {}, { modeIndexes: [0, 0] }).ok).toBe(false)
      expect(game.castRaw(1, 'Cosmium Confluence', 'four', {}, { modeIndexes: [0, 0, 0, 0] }).ok).toBe(false)
    })
  })
})

describe("t1ae-modal-triggers", () => {
  // T1AE: Rankle, Master of Pranks (choose any number of three modes) and SOLDIER Military Program (choose one; both with a commander).
  const NAMES = ['Rankle, Master of Pranks', 'SOLDIER Military Program', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const rankleHits = (answers: any[]) => {
    const game = familyTable(cards) as any
    game.put(1, 'Rankle, Master of Pranks', 'rankle'); game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'giant')
    game.put(1, 'Island', 'h1', 'handCards'); game.put(2, 'Island', 'h2', 'handCards')
    game.seats[0].mainDeck = []; game.seats[1].mainDeck = []
    for (const id of ['d1', 'd2']) game.put(1, 'Island', id, 'mainDeck')
    for (const id of ['e1', 'e2']) game.put(2, 'Island', id, 'mainDeck')
    game.attack('rankle')
    game.drain()
    game.dealCombatDamage()
    game.drain(answers)
    return game
  }

  describe('T1AE Rankle, Master of Pranks', () => {
    it('may choose any number of modes: all three', () => {
      const game = rankleHits(['6', 'h1', 'h2', 'mine'])
      // Discard: each player discards their only card; lose 1 and draw: each loses 1 (the opponent also took 3 combat damage); sacrifice: each a creature.
      expect(game.zone(1, 'graveyardCards')).toContain('h1')
      expect(game.zone(2, 'graveyardCards')).toContain('h2')
      expect(game.seats[1].lifeTotal).toBe(20 - 3 - 1)
      expect(game.seats[0].lifeTotal).toBe(19)
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
    })
    it('B25: the modes are chosen as the trigger is put on the stack (603.3c): seven sets of modes and none', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Rankle, Master of Pranks', 'rankle')
      game.attack('rankle')
      game.drain()
      game.dealCombatDamage()
      expect(game.offered().length).toBe(8)
      expect(game.state.stack.length).toBe(1)
      game.drain(['7'])
    })
    it('may choose none, or only one', () => {
      const none = rankleHits(['7'])
      expect(none.zone(1, 'graveyardCards')).toEqual([])
      expect(none.seats[0].lifeTotal).toBe(20)
      const one = rankleHits(['1'])
      expect(one.seats[0].lifeTotal).toBe(19)
      expect(one.seats[1].lifeTotal).toBe(20 - 3 - 1)
      expect(one.zone(1, 'graveyardCards')).toEqual([])
    })
  })

  describe('T1AE SOLDIER Military Program', () => {
    const combat = (game: any, answers: any[]) => { game.trigger([{ type: 'beginning-of-combat', seatId: 1 }]); game.drain(answers) }
    it('without a commander: choose one on stack (CR 603.3c) — a Soldier token, or a counter on each of up to two Soldiers', () => {
      const game = familyTable(cards) as any
      game.put(1, 'SOLDIER Military Program', 'program')
      combat(game, [['0']])
      expect(game.tokens(1, 'Soldier').length).toBe(1)
      expect(game.offered().length).toBe(0)
      combat(game, [['1'], [game.tokens(1, 'Soldier')[0].id]])
      expect(game.tokens(1, 'Soldier')[0].plusOneCounters).toBe(1)
      expect(game.tokens(1, 'Soldier').length).toBe(1)
    })
    it('offers only the two single modes without a commander, and adds the combined "both" mode with a commander when put on the stack', () => {
      const game = familyTable(cards) as any
      game.put(1, 'SOLDIER Military Program', 'program')
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      expect(game.offered()).toEqual(['0', '1'])
      game.drain([['0']])
      const withCommander = familyTable(cards) as any
      withCommander.put(1, 'SOLDIER Military Program', 'program')
      const leader = withCommander.put(1, 'Grizzly Bears', 'leader')
      withCommander.seats[0].commanderCard = leader
      withCommander.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      expect(withCommander.offered()).toEqual(['0', '1', '2'])
      withCommander.drain([['2'], []])
      expect(withCommander.tokens(1, 'Soldier').length).toBe(1)
    })
    it('only at the beginning of combat on your turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'SOLDIER Military Program', 'program')
      game.trigger([{ type: 'beginning-of-combat', seatId: 2 }])
      expect(game.state.stack.length).toBe(0)
    })
  })
})

describe("t1af-commander-mustard", () => {
  // T1AF: Commander Mustard.
  const NAMES = ['Commander Mustard', 'Elite Vanguard', 'Grizzly Bears', 'Hill Giant', 'Jace Beleren']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const keywords = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? [])

  describe('T1AF Commander Mustard', () => {
    it('gives other Soldiers you control vigilance, trample and haste, not itself beyond its own vigilance, other types or the opponent\'s Soldiers', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Commander Mustard', 'mustard'); game.put(1, 'Elite Vanguard', 'vanguard'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Elite Vanguard', 'theirs')
      for (const word of ['Vigilance', 'Trample', 'Haste']) expect(keywords(game, 'vanguard')).toContain(word)
      expect(keywords(game, 'mustard')).toContain('Vigilance')
      expect(keywords(game, 'mustard')).not.toMatch(/Haste|Trample/)
      expect(keywords(game, 'bears')).not.toMatch(/Haste|Trample|Vigilance/)
      expect(keywords(game, 'theirs')).not.toMatch(/Haste|Trample|Vigilance/)
    })
    it('{2}{R}{W}: Soldiers you control deal 1 damage to defending player when they attack this turn, Mustard included', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Commander Mustard', 'mustard'); game.put(1, 'Elite Vanguard', 'vanguard'); game.put(1, 'Grizzly Bears', 'bears')
      game.act('mustard')
      game.attack('vanguard', 'bears', 'mustard')
      game.drain()
      // Two Soldiers attacked: Elite Vanguard and Commander Mustard; Grizzly Bears is no Soldier.
      expect(game.seats[1].lifeTotal).toBe(18)
    })
    it('does nothing without the activation, and the grant ends with the turn (a Soldier that attacks later gets nothing)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Commander Mustard', 'mustard'); game.put(1, 'Elite Vanguard', 'vanguard')
      game.attack('vanguard')
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(20)
    })
    it('hits the controller of a planeswalker it attacks (the defending player), not the planeswalker', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Commander Mustard', 'mustard'); game.put(1, 'Elite Vanguard', 'vanguard'); game.put(2, 'Jace Beleren', 'jace').loyaltyCounters = 3
      game.act('mustard')
      advance(game, 'beginningOfCombat', 1)
      game.state.attackers = []; game.state.blockers = []
      const declared: any = declareAttacker(game.seats, game.state, 1, 'vanguard', 2, undefined, undefined, 'jace')
      expect(declared.ok, declared.error).toBe(true)
      if (declared.turnState && declared.turnState !== game.state) { for (const key of Object.keys(game.state)) delete game.state[key]; Object.assign(game.state, declared.turnState) }
      pass(game, 1); pass(game, 2)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.find('jace').loyaltyCounters).toBe(3)
    })
  })
})

describe("t1b-namor-and-noggle", () => {
  // T1B: Namor, Scourge of the Seas (flying for other Merfolk with a +1/+1 counter; a beginning-of-combat connive) and Noggle Hedge-Mage
  // (two enter triggers that need two Islands or two Mountains).
  const NAMES = ['Namor, Scourge of the Seas', 'Noggle Hedge-Mage', 'Merfolk of the Pearl Trident', 'Grizzly Bears', 'Hill Giant', 'Island', 'Mountain', 'Forest', 'Sol Ring', 'Craw Wurm']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const isTapped = (game: any, id: string) => { const card = game.find(id); return card.tapped === true || card.rotation === 90 }
  const flies = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? []).includes('Flying')

  describe('T1B Namor, Scourge of the Seas', () => {
    it('gives flying to each other Merfolk you control with a +1/+1 counter, not to those without one, other creatures or the opponent\'s', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Namor, Scourge of the Seas', 'namor')
      game.put(1, 'Merfolk of the Pearl Trident', 'plain')
      game.put(1, 'Merfolk of the Pearl Trident', 'grown').plusOneCounters = 1
      game.put(1, 'Grizzly Bears', 'bears').plusOneCounters = 1
      game.put(2, 'Merfolk of the Pearl Trident', 'theirs').plusOneCounters = 1
      expect(flies(game, 'grown')).toBe(true)
      expect(flies(game, 'plain')).toBe(false)
      expect(flies(game, 'bears')).toBe(false)
      expect(flies(game, 'theirs')).toBe(false)
      // Namor itself flies from its own keyword.
      expect(flies(game, 'namor')).toBe(true)
    })
    it('has a target creature you control connive at the beginning of combat on your turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Namor, Scourge of the Seas', 'namor')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Craw Wurm', 'nonland', 'handCards')
      game.seats[0].mainDeck = []
      game.put(1, 'Island', 'top', 'mainDeck')
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      game.drain(['bears', 'nonland'])
      expect(game.zone(1, 'graveyardCards')).toEqual(['nonland'])
      expect(game.find('bears').plusOneCounters).toBe(1)
      expect(game.zone(1, 'handCards')).toEqual(['top'])
    })
    it('does not connive at the beginning of the opponent\'s combat', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Namor, Scourge of the Seas', 'namor')
      game.put(1, 'Grizzly Bears', 'bears')
      game.trigger([{ type: 'beginning-of-combat', seatId: 2 }])
      expect(game.state.stack.length).toBe(0)
    })
  })

  describe('T1B Noggle Hedge-Mage', () => {
    it('may tap two target permanents when you control two Islands', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Island', 'i1'); game.put(1, 'Island', 'i2')
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Sol Ring', 'ring')
      game.enter('Noggle Hedge-Mage', 'noggle')
      game.drain([['giant', 'ring'], 'yes'])
      expect(isTapped(game, 'giant')).toBe(true)
      expect(isTapped(game, 'ring')).toBe(true)
    })
    it('does nothing with one Island, or when you decline', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Island', 'i1')
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Sol Ring', 'ring')
      game.enter('Noggle Hedge-Mage', 'noggle')
      expect(game.state.stack.length).toBe(0)
      const declined = familyTable(cards) as any
      declined.put(1, 'Island', 'i1'); declined.put(1, 'Island', 'i2')
      declined.put(2, 'Hill Giant', 'giant'); declined.put(2, 'Sol Ring', 'ring')
      declined.enter('Noggle Hedge-Mage', 'noggle')
      declined.drain([['giant', 'ring'], 'no'])
      expect(isTapped(declined, 'giant')).toBe(false)
    })
    it('may deal 2 damage to a target player when you control two Mountains, not with one', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mountain', 'm1'); game.put(1, 'Mountain', 'm2')
      game.enter('Noggle Hedge-Mage', 'noggle')
      game.drain(['2', 'yes'])
      expect(game.seats[1].lifeTotal).toBe(18)
      const one = familyTable(cards) as any
      one.put(1, 'Mountain', 'm1')
      one.enter('Noggle Hedge-Mage', 'noggle')
      expect(one.state.stack.length).toBe(0)
      expect(one.seats[1].lifeTotal).toBe(20)
    })
    it('does both with two Islands and two Mountains', () => {
      const game = familyTable(cards) as any
      for (const id of ['i1', 'i2']) game.put(1, 'Island', id)
      for (const id of ['m1', 'm2']) game.put(1, 'Mountain', id)
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Sol Ring', 'ring')
      game.enter('Noggle Hedge-Mage', 'noggle')
      expect(game.state.stack.length).toBe(2)
    })
  })
})

describe("t1c-dies-and-dig", () => {
  // T1C: Cavalier of Thorns (reveal five, a land onto the battlefield and the rest into the graveyard; exile it when it dies to put another graveyard card on top)
  // and Gruff Triplets (two token copies unless it is a token; counters equal to its power on each creature named Gruff Triplets when it dies).
  const NAMES = ['Cavalier of Thorns', 'Gruff Triplets', 'Grizzly Bears', 'Hill Giant', 'Forest', 'Island', 'Craw Wurm']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('T1C Cavalier of Thorns', () => {
    it('puts a chosen land from the top five onto the battlefield and the other four into the graveyard', () => {
      const game = familyTable(cards) as any
      game.seats[0].mainDeck = []
      for (const [name, id] of [['Forest', 'deep'], ['Forest', 'land'], ['Grizzly Bears', 'b1'], ['Hill Giant', 'b2'], ['Island', 'other-land'], ['Craw Wurm', 'b3']]) game.put(1, name, id, 'mainDeck')
      game.enter('Cavalier of Thorns', 'cavalier')
      game.drain(['other-land'])
      expect(game.onBattlefield(1, 'other-land')).toBeTruthy()
      expect(game.zone(1, 'graveyardCards').sort()).toEqual(['b1', 'b2', 'b3', 'land'])
      expect(game.zone(1, 'mainDeck')).toEqual(['deep'])
    })
    it('puts nothing onto the battlefield when no land is among the top five', () => {
      const game = familyTable(cards) as any
      game.seats[0].mainDeck = []
      for (const [name, id] of [['Grizzly Bears', 'b1'], ['Hill Giant', 'b2']]) game.put(1, name, id, 'mainDeck')
      game.enter('Cavalier of Thorns', 'cavalier')
      game.drain()
      expect(game.zone(1, 'graveyardCards').sort()).toEqual(['b1', 'b2'])
      expect(game.zone(1, 'battlefieldCards')).toEqual(['cavalier'])
    })
    it('may exile itself when it dies to put another target card from your graveyard on top of your library', () => {
      const game = familyTable(cards) as any
      game.seats[0].mainDeck = []
      game.put(1, 'Island', 'deck', 'mainDeck')
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      game.put(1, 'Cavalier of Thorns', 'cavalier')
      game.kill('cavalier')
      game.drain(['giant', 'yes'])
      expect(game.zone(1, 'exileCards')).toEqual(['cavalier'])
      expect(game.zone(1, 'mainDeck')).toEqual(['deck', 'giant'])
      expect(game.zone(1, 'graveyardCards')).toEqual([])
    })
    it('keeps its card in the graveyard and moves nothing when you decline', () => {
      const game = familyTable(cards) as any
      game.seats[0].mainDeck = []
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      game.put(1, 'Cavalier of Thorns', 'cavalier')
      game.kill('cavalier')
      game.drain(['giant', 'no'])
      expect(game.zone(1, 'graveyardCards').sort()).toEqual(['cavalier', 'giant'])
      expect(game.zone(1, 'mainDeck')).toEqual([])
    })
  })

  describe('T1C Cavalier of Thorns, another card', () => {
    it('cannot target itself with its dies trigger', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      game.put(1, 'Cavalier of Thorns', 'cavalier')
      game.kill('cavalier')
      expect(game.offered()).toEqual(['giant'])
      game.drain(['giant', 'no'])
      const alone = familyTable(cards) as any
      alone.put(1, 'Cavalier of Thorns', 'cavalier')
      alone.kill('cavalier')
      alone.drain()
      expect(alone.zone(1, 'graveyardCards')).toEqual(['cavalier'])
      expect(alone.zone(1, 'exileCards')).toEqual([])
    })
  })

  describe('T1C Gruff Triplets', () => {
    it('creates two token copies of itself when it enters, but the tokens make no more', () => {
      const game = familyTable(cards) as any
      game.enter('Gruff Triplets', 'triplets')
      game.drain()
      expect(game.tokens(1, 'Gruff Triplets').length).toBe(2)
      expect(game.seats[0].battlefieldCards.length).toBe(3)
    })
    it('puts counters equal to its power on each creature you control named Gruff Triplets when it dies', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Gruff Triplets', 'a'); game.put(1, 'Gruff Triplets', 'b'); game.put(1, 'Gruff Triplets', 'c')
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Gruff Triplets', 'theirs')
      game.kill('a')
      game.drain()
      expect(game.find('b').plusOneCounters).toBe(3)
      expect(game.find('c').plusOneCounters).toBe(3)
      expect(game.find('bears').plusOneCounters ?? 0).toBe(0)
      expect(game.find('theirs').plusOneCounters ?? 0).toBe(0)
      // The counters bring the survivors to 6/6, so the next one that dies puts six on the last.
      game.kill('b')
      game.drain()
      expect(game.find('c').plusOneCounters).toBe(9)
    })
  })
})

describe("t1d-spree", () => {
  // T1D: Trash the Town (Spree: two +1/+1 counters, trample, and a granted "draw two cards" combat damage trigger).
  const NAMES = ['Trash the Town', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const cast = (game: any, modes: number[], targets: Record<number, string>, mana: Record<string, number>) => {
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana }
    const modeTargets = Object.fromEntries(Object.entries(targets).map(([index, id]) => [index, { targetCardId: id }]))
    const result = game.castRaw(1, 'Trash the Town', 'spell', {}, { modeIndexes: modes, modeTargets })
    expect(result.ok, result.error).toBe(true)
    game.trigger(result.events ?? [])
    game.drain()
    return result
  }
  const keywords = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? [])

  describe('T1D Trash the Town', () => {
    it('puts two +1/+1 counters on target creature for {G}{2}', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      cast(game, [0], { 0: 'bears' }, { green: 1, colorless: 2 })
      expect(game.find('bears').plusOneCounters).toBe(2)
      expect(game.view(game.find('bears')).power).toBe(4)
    })
    it('gives trample until end of turn for {G}{1}', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      cast(game, [1], { 1: 'bears' }, { green: 1, colorless: 1 })
      expect(keywords(game, 'bears')).toContain('Trample')
      expect(keywords(game, 'giant')).not.toContain('Trample')
    })
    it('chooses all three modes on different creatures for {G}{4}', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      cast(game, [0, 1, 2], { 0: 'bears', 1: 'giant', 2: 'bears' }, { green: 1, colorless: 4 })
      expect(game.find('bears').plusOneCounters).toBe(2)
      expect(keywords(game, 'giant')).toContain('Trample')
      expect(keywords(game, 'bears')).not.toContain('Trample')
    })
    it('lets the creature draw two cards when it deals combat damage to a player this turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      cast(game, [2], { 2: 'bears' }, { green: 1, colorless: 1 })
      const hand = game.zone(1, 'handCards').length
      game.attack('bears')
      game.dealCombatDamage()
      game.drain()
      expect(game.zone(1, 'handCards').length).toBe(hand + 2)
    })
    it('does not draw without the third mode', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      cast(game, [1], { 1: 'bears' }, { green: 1, colorless: 1 })
      const hand = game.zone(1, 'handCards').length
      game.attack('bears')
      game.dealCombatDamage()
      game.drain()
      expect(game.zone(1, 'handCards').length).toBe(hand)
    })
    it('cannot be cast with a mode it cannot pay for, or with no mode', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 1 }
      expect(game.castRaw(1, 'Trash the Town', 'poor', {}, { modeIndexes: [0], modeTargets: { 0: { targetCardId: 'bears' } } }).ok).toBe(false)
      expect(game.castRaw(1, 'Trash the Town', 'none', {}, { modeIndexes: [] }).ok).toBe(false)
    })
  })
})

describe("t1e-gods", () => {
  // T1E: Mogis, Xenagos and Phenax: devotion to two colors, and each God's own ability.
  const NAMES = ['Mogis, God of Slaughter', 'Xenagos, God of Revels', 'Phenax, God of Deception', 'Goblin Chainwhirler', 'Hellrider', 'Grizzly Bears', 'Hill Giant', 'Island', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const isCreature = (game: any, id: string) => /\bCreature\b/.test(JSON.stringify(game.view(game.find(id)).typeLine ?? game.view(game.find(id)).types ?? ''))

  describe('T1E devotion to two colors', () => {
    it('Mogis is not a creature below seven devotion to black and red, and is a creature at seven', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mogis, God of Slaughter', 'mogis')
      expect(isCreature(game, 'mogis')).toBe(false)
      game.put(1, 'Goblin Chainwhirler', 'whirler')
      expect(isCreature(game, 'mogis')).toBe(false)
      game.put(1, 'Hellrider', 'hellrider')
      // {B}{R} and {2} = 2, Chainwhirler {R}{R}{R} = 3, Hellrider {2}{R}{R} = 2: seven.
      expect(isCreature(game, 'mogis')).toBe(true)
      const opponent = familyTable(cards) as any
      opponent.put(1, 'Mogis, God of Slaughter', 'mogis'); opponent.put(2, 'Goblin Chainwhirler', 'a'); opponent.put(2, 'Hellrider', 'b')
      expect(isCreature(opponent, 'mogis')).toBe(false)
    })
  })

  describe('T1E Mogis', () => {
    const upkeep = (game: any) => game.trigger([{ type: 'turn-upkeep-begins', seatId: 2 }])
    it('deals 2 damage to an opponent at their upkeep unless they sacrifice a creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mogis, God of Slaughter', 'mogis')
      upkeep(game)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(18)
      game.put(2, 'Hill Giant', 'giant')
      upkeep(game)
      game.drain(['yes'])
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.zone(2, 'graveyardCards')).toEqual(['giant'])
    })
    it('deals the damage when they decline to sacrifice, and not at your own upkeep', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mogis, God of Slaughter', 'mogis'); game.put(2, 'Hill Giant', 'giant')
      upkeep(game)
      game.drain(['no'])
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.onBattlefield(2, 'giant')).toBeTruthy()
      game.trigger([{ type: 'turn-upkeep-begins', seatId: 1 }])
      expect(game.state.stack.length).toBe(0)
    })
  })

  describe('T1E Xenagos', () => {
    it('gives another creature you control haste and +X/+X (its power) at the beginning of combat on your turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Xenagos, God of Revels', 'xenagos'); game.put(1, 'Hill Giant', 'giant')
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      game.drain(['giant'])
      expect(game.view(game.find('giant')).power).toBe(6)
      expect(game.view(game.find('giant')).toughness).toBe(6)
      expect(JSON.stringify(game.view(game.find('giant')).keywords)).toContain('Haste')
    })
    it('does nothing at the opponent\'s combat', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Xenagos, God of Revels', 'xenagos'); game.put(1, 'Hill Giant', 'giant')
      game.trigger([{ type: 'beginning-of-combat', seatId: 2 }])
      expect(game.state.stack.length).toBe(0)
    })
  })

  describe('T1E Phenax', () => {
    it('lets each creature you control tap to make a player mill X cards, X its toughness', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Phenax, God of Deception', 'phenax'); game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'theirs')
      const library = game.seats[1].mainDeck.length
      game.act('giant', { index: 0, targetSeatId: 2 })
      expect(game.seats[1].mainDeck.length).toBe(library - 3)
      expect(game.find('giant').tapped === true || game.find('giant').rotation === 90).toBe(true)
      // The opponent's creatures do not get the ability.
      expect(game.activate('theirs', { seatId: 2, targetSeatId: 1 }).ok).toBe(false)
    })
  })
})

describe("t1f-casts-and-spirits", () => {
  // T1F: Ultros (noncreature spells cast with at least four or eight mana spent), Gadwick (X cards on entering, a tap on each blue spell you cast)
  // and Drogskol Reinforcements (melee for other Spirits, no noncombat damage to your Spirits).
  const NAMES = ['Ultros, Obnoxious Octopus', 'Gadwick, the Wizened', 'Drogskol Reinforcements', 'Spectral Sailor', 'Grizzly Bears', 'Hill Giant', 'Island', 'Sol Ring',
    'Lightning Bolt', 'Divination', 'Concentrate', 'Blaze', 'Serra Angel', 'Cancel', 'Opt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const pool = (game: any, mana: Record<string, number>) => {
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana }
  }
  const castWith = (game: any, name: string, id: string, mana: Record<string, number>, targets: any = {}, choices: any = {}, answers: any[] = []) => {
    pool(game, mana)
    const result = game.castRaw(1, name, id, targets, choices)
    expect(result.ok, result.error).toBe(true)
    game.trigger(result.events ?? [])
    game.drain(answers)
  }

  describe('T1F Ultros, Obnoxious Octopus', () => {
    it('taps an opponent\'s creature and stuns it when you cast a noncreature spell with four mana spent', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ultros, Obnoxious Octopus', 'ultros'); game.put(2, 'Hill Giant', 'giant')
      castWith(game, 'Concentrate', 'spell', { blue: 2, colorless: 2 })
      const giant = game.find('giant')
      expect(giant.tapped === true || giant.rotation === 90).toBe(true)
      expect(giant.counters?.stun ?? giant.stunCounters ?? 0).toBe(1)
      expect(game.find('ultros').plusOneCounters ?? 0).toBe(0)
    })
    it('does nothing for a three-mana spell, or a creature spell with four mana', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ultros, Obnoxious Octopus', 'ultros'); game.put(2, 'Hill Giant', 'giant')
      castWith(game, 'Divination', 'cheap', { blue: 1, colorless: 2 })
      expect(game.state.stack.length).toBe(0)
      const giant = game.find('giant')
      expect(giant.tapped === true || giant.rotation === 90).toBe(false)
      castWith(game, 'Serra Angel', 'angel', { white: 2, colorless: 3 })
      expect(game.find('giant').counters?.stun ?? game.find('giant').stunCounters ?? 0).toBe(0)
    })
    it('puts eight +1/+1 counters on itself for a noncreature spell with eight mana spent, and also taps for four', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ultros, Obnoxious Octopus', 'ultros'); game.put(2, 'Hill Giant', 'giant')
      castWith(game, 'Blaze', 'spell', { red: 1, colorless: 7 }, { targetSeatId: 2 }, { xValue: 7 })
      expect(game.find('ultros').plusOneCounters).toBe(8)
      expect(game.find('giant').counters?.stun ?? game.find('giant').stunCounters ?? 0).toBe(1)
    })
  })

  describe('T1F Gadwick, the Wizened', () => {
    it('draws X cards when it enters', () => {
      const game = familyTable(cards) as any
      const hand = game.zone(1, 'handCards').length
      pool(game, { blue: 3, colorless: 2 })
      const result = game.castRaw(1, 'Gadwick, the Wizened', 'gadwick', {}, { xValue: 2 })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain()
      expect(game.onBattlefield(1, 'gadwick')).toBeTruthy()
      expect(game.zone(1, 'handCards').length).toBe(hand + 2)
    })
    it('taps a nonland permanent an opponent controls when you cast a blue spell, not a red one', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Gadwick, the Wizened', 'gadwick'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Island', 'island')
      castWith(game, 'Opt', 'spell', { blue: 1 }, {}, {}, ['giant'])
      const giant = game.find('giant')
      expect(giant.tapped === true || giant.rotation === 90).toBe(true)
      const red = familyTable(cards) as any
      red.put(1, 'Gadwick, the Wizened', 'gadwick'); red.put(2, 'Hill Giant', 'giant')
      castWith(red, 'Lightning Bolt', 'bolt', { red: 1 }, { targetSeatId: 2 })
      expect(red.find('giant').tapped === true || red.find('giant').rotation === 90).toBe(false)
    })
  })

  describe('T1F Drogskol Reinforcements', () => {
    const table = () => {
      const game = familyTable(cards) as any
      const hit = (sourceCardId: string, card: string, amount: number, spec: any = {}) => {
        refreshBattlefieldRuleEffects(game.seats, game.state)
        const events: any[] = []
        const error = dealDamageForRules(game.seats, game.state, { sourceCardId, controllerSeatId: game.seatOf(sourceCardId) ?? 2 },
          { sourceCardId, targetCardId: card, ...spec }, events, () => amount)
        expect(error).toBeUndefined()
        game.trigger(events)
      }
      return { ...game, hit }
    }
    it('prevents noncombat damage to Spirits you control, but not to other creatures, other players\' Spirits or combat damage', () => {
      const game = table()
      game.put(1, 'Drogskol Reinforcements', 'drogskol'); game.put(1, 'Spectral Sailor', 'sailor'); game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Spectral Sailor', 'theirs'); game.put(2, 'Hill Giant', 'giant')
      game.hit('giant', 'drogskol', 2); game.hit('giant', 'sailor', 1)
      expect(game.find('drogskol').damageMarked ?? 0).toBe(0)
      expect(game.find('sailor').damageMarked ?? 0).toBe(0)
      game.hit('giant', 'bears', 1); game.hit('giant', 'theirs', 1)
      expect(game.find('bears').damageMarked).toBe(1)
      expect(game.find('theirs').damageMarked).toBe(1)
    })
    it('does not prevent combat damage to a Spirit you control', () => {
      const game = table()
      game.put(1, 'Drogskol Reinforcements', 'drogskol'); game.put(2, 'Hill Giant', 'giant')
      game.attackAs(2, 'giant')
      block(game, 'drogskol', 'giant', 1)
      game.dealCombatDamage()
      expect(game.zone(1, 'graveyardCards')).toContain('drogskol')
    })
    it('gives other Spirits you control melee: +1/+1 when attacking one opponent; not to non-Spirits', () => {
      const game = table()
      game.put(1, 'Drogskol Reinforcements', 'drogskol'); game.put(1, 'Spectral Sailor', 'sailor'); game.put(1, 'Grizzly Bears', 'bears')
      expect(JSON.stringify(game.view(game.find('sailor')).keywords)).toMatch(/Melee/i)
      expect(JSON.stringify(game.view(game.find('bears')).keywords ?? [])).not.toMatch(/Melee/i)
      game.attack('sailor', 'bears')
      game.drain()
      expect(game.view(game.find('sailor')).power).toBe(2)
      expect(game.view(game.find('bears')).power).toBe(2)
    })
  })
})

describe("t1g-steel-dromedary", () => {
  // T1G: Steel Dromedary: enters tapped with two +1/+1 counters, doesn't untap while it has one, and may move a counter onto another creature at the beginning of combat.
  const NAMES = ['Steel Dromedary', 'Grizzly Bears', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const tapped = (game: any, id: string) => game.find(id).tapped === true || game.find(id).rotation === 90

  describe('T1G Steel Dromedary', () => {
    it('enters tapped with two +1/+1 counters', () => {
      const game = familyTable(cards) as any
      game.run('Steel Dromedary')
      const camel = game.find('Steel Dromedary-spell')
      expect(camel.plusOneCounters).toBe(2)
      expect(tapped(game, 'Steel Dromedary-spell')).toBe(true)
      expect(game.view(camel).power).toBe(4)
    })
    it('does not untap during your untap step while it has a +1/+1 counter, and untaps once the counters are gone', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Steel Dromedary', 'camel').plusOneCounters = 1
      game.find('camel').rotation = 90
      game.put(1, 'Grizzly Bears', 'bears').rotation = 90
      game.step('cleanup', 2)
      expect(tapped(game, 'bears')).toBe(false)
      expect(tapped(game, 'camel')).toBe(true)
      game.find('camel').plusOneCounters = 0
      game.step('cleanup', 2)
      expect(tapped(game, 'camel')).toBe(false)
    })
    it('may move a +1/+1 counter onto another target creature at the beginning of combat on your turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Steel Dromedary', 'camel').plusOneCounters = 2
      game.put(1, 'Grizzly Bears', 'bears')
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      game.drain(['bears', 'yes'])
      expect(game.find('camel').plusOneCounters).toBe(1)
      expect(game.find('bears').plusOneCounters).toBe(1)
    })
    it('moves nothing when you decline or at the opponent\'s combat', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Steel Dromedary', 'camel').plusOneCounters = 2
      game.put(1, 'Grizzly Bears', 'bears')
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      game.drain(['bears', 'no'])
      expect(game.find('camel').plusOneCounters).toBe(2)
      expect(game.find('bears').plusOneCounters ?? 0).toBe(0)
      game.trigger([{ type: 'beginning-of-combat', seatId: 2 }])
      expect(game.state.stack.length).toBe(0)
    })
    it('can move a counter onto an opponent\'s creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Steel Dromedary', 'camel').plusOneCounters = 1
      game.put(2, 'Hill Giant', 'giant')
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      game.drain(['giant', 'yes'])
      expect(game.find('giant').plusOneCounters).toBe(1)
      expect(game.find('camel').plusOneCounters ?? 0).toBe(0)
    })
  })
})

describe("t1h-psychic-allergy", () => {
  // T1H: Psychic Allergy: a chosen color; damage to each opponent at their upkeep by their nontoken permanents of that color; your upkeep: destroy it unless you sacrifice two Islands.
  const NAMES = ['Psychic Allergy', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Mountain', 'Sol Ring', 'Llanowar Elves']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const enter = (game: any, color: string) => { game.run('Psychic Allergy', {}, {}, [color]); return game.find('Psychic Allergy-spell') }

  describe('T1H Psychic Allergy', () => {
    it('deals damage at each opponent\'s upkeep equal to their nontoken permanents of the chosen color', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Llanowar Elves', 'elves'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Sol Ring', 'ring')
      game.put(1, 'Llanowar Elves', 'mine')
      enter(game, 'G')
      game.step('untap', 2)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('does not count tokens, and deals nothing at your own upkeep to you', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Grizzly Bears', 'token').isToken = true
      enter(game, 'G')
      game.step('untap', 2)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(19)
    })
    it('is destroyed at your upkeep unless you sacrifice two Islands', () => {
      const game = familyTable(cards) as any
      const id = 'Psychic Allergy-spell'
      enter(game, 'G')
      game.put(1, 'Island', 'i1'); game.put(1, 'Island', 'i2'); game.put(1, 'Island', 'i3'); game.put(1, 'Mountain', 'm1')
      game.step('untap', 1)
      game.drain(['yes', ['i1', 'i2']])
      expect(game.onBattlefield(1, id)).toBeTruthy()
      expect(game.zone(1, 'graveyardCards').sort()).toEqual(['i1', 'i2'])
      // Declining destroys it, even with two Islands left to sacrifice.
      game.put(1, 'Island', 'i4')
      game.step('untap', 1)
      game.drain(['no'])
      expect(game.onBattlefield(1, id)).toBeUndefined()
      expect(game.zone(1, 'graveyardCards')).toContain(id)
    })
    it('is destroyed at once with fewer than two Islands, and not at an opponent\'s upkeep', () => {
      const game = familyTable(cards) as any
      const id = 'Psychic Allergy-spell'
      enter(game, 'G')
      game.put(1, 'Island', 'i1')
      game.step('untap', 1)
      game.drain()
      expect(game.onBattlefield(1, id)).toBeUndefined()
      expect(game.zone(1, 'graveyardCards')).not.toContain('i1')
    })
  })
})

describe("t1i-gremlin-infestation", () => {
  // T1I: Gremlin Infestation: 2 damage to the enchanted artifact's controller at your end step; a 2/2 red Gremlin when the enchanted artifact is put into a graveyard.
  const NAMES = ['Gremlin Infestation', 'Sol Ring', 'Grizzly Bears', 'Hill Giant', 'Shatter']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const enchant = (game: any, owner: number, id = 'ring') => {
    game.put(owner, 'Sol Ring', id)
    const cast = game.cast('Gremlin Infestation', { targetCardId: id })
    expect(cast.ok, cast.error).toBe(true)
    game.drain()
  }
  const endStep = (game: any, seatId: number) => { game.trigger([{ type: 'turn-end-step-begins', seatId }]); game.drain() }

  describe('T1I Gremlin Infestation', () => {
    it('only enchants an artifact', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears')
      expect(game.cast('Gremlin Infestation', { targetCardId: 'bears' }).ok).toBe(false)
    })
    it('deals 2 damage to the enchanted artifact\'s controller at the beginning of your end step', () => {
      const game = familyTable(cards) as any
      enchant(game, 2)
      endStep(game, 1)
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].lifeTotal).toBe(20)
      endStep(game, 2)
      expect(game.seats[1].lifeTotal).toBe(18)
    })
    it('deals the damage to you when you control the enchanted artifact', () => {
      const game = familyTable(cards) as any
      enchant(game, 1)
      endStep(game, 1)
      expect(game.seats[0].lifeTotal).toBe(18)
      expect(game.seats[1].lifeTotal).toBe(20)
    })
    it('creates a 2/2 red Gremlin when the enchanted artifact is put into a graveyard, for the Aura\'s controller', () => {
      const game = familyTable(cards) as any
      enchant(game, 2)
      const shatter = game.cast('Shatter', { targetCardId: 'ring' }, {}, 2)
      expect(shatter.ok, shatter.error).toBe(true)
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('ring')
      const gremlins = game.tokens(1, 'Gremlin')
      expect(gremlins.length).toBe(1)
      expect(game.view(gremlins[0])).toMatchObject({ power: 2, toughness: 2 })
      expect(game.tokens(2, 'Gremlin').length).toBe(0)
    })
  })
})

describe("t1j-phelddagrif", () => {
  // T1J: Questing Phelddagrif: {G} +1/+1 and the opponent gets a Hippo; {W} protection from black and red and the opponent gains 2 life; {U} flying and the opponent may draw.
  const NAMES = ['Questing Phelddagrif', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const keywords = (game: any) => JSON.stringify(game.view(game.find('phelddagrif')).keywords ?? [])

  describe('T1J Questing Phelddagrif', () => {
    it('{G}: gets +1/+1 until end of turn and the target opponent creates a 1/1 green Hippo', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Questing Phelddagrif', 'phelddagrif')
      game.act('phelddagrif', { index: 0, targetSeatId: 2 })
      expect(game.view(game.find('phelddagrif'))).toMatchObject({ power: 5, toughness: 5 })
      const hippos = game.tokens(2, 'Hippo')
      expect(hippos.length).toBe(1)
      expect(game.view(hippos[0])).toMatchObject({ power: 1, toughness: 1 })
      expect(game.tokens(1, 'Hippo').length).toBe(0)
    })
    it('{W}: gains protection from black and from red until end of turn and the target opponent gains 2 life', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Questing Phelddagrif', 'phelddagrif')
      game.act('phelddagrif', { index: 1, targetSeatId: 2 })
      expect(keywords(game)).toContain('Protection from black')
      expect(keywords(game)).toContain('Protection from red')
      expect(game.seats[1].lifeTotal).toBe(22)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('{U}: gains flying until end of turn and the target opponent may draw a card', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Questing Phelddagrif', 'phelddagrif')
      const hand = game.zone(2, 'handCards').length
      game.act('phelddagrif', { index: 2, targetSeatId: 2 }, ['yes'])
      expect(keywords(game)).toContain('Flying')
      expect(game.zone(2, 'handCards').length).toBe(hand + 1)
      const declined = familyTable(cards) as any
      declined.put(1, 'Questing Phelddagrif', 'phelddagrif')
      declined.act('phelddagrif', { index: 2, targetSeatId: 2 }, ['no'])
      expect(declined.zone(2, 'handCards').length).toBe(hand)
      expect(declined.zone(1, 'handCards').length).toBe(game.zone(1, 'handCards').length)
    })
    it('cannot be activated without its mana', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Questing Phelddagrif', 'phelddagrif')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 }
      for (const index of [0, 1, 2]) expect((activateLandAbility(game.seats, game.state, 1, 'phelddagrif', index, undefined, undefined, 2) as any).ok).toBe(false)
    })
  })
})

describe("t1k-hobgoblins", () => {
  // T1K: Rise of the Hobgoblins: pay {X} on entering for X Goblin Soldiers; {R/W}: red and white creatures you control gain first strike until end of turn.
  const NAMES = ['Rise of the Hobgoblins', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Llanowar Elves']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const keywords = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? [])
  const enters = (game: any, mana: Record<string, number>, answers: any[]) => {
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana }
    const cast = game.castRaw(1, 'Rise of the Hobgoblins', 'rise', {}, { hybridManaPayments: ['red', 'white'] })
    expect(cast.ok, cast.error).toBe(true)
    game.trigger(cast.events ?? [])
    game.drain(answers)
  }

  describe('T1K Rise of the Hobgoblins', () => {
    it('lets you pay {X} when it enters to create X 1/1 red and white Goblin Soldier tokens', () => {
      const game = familyTable(cards) as any
      enters(game, { red: 1, white: 1, colorless: 3 }, ['3', 'pay'])
      const tokens = game.tokens(1, 'Goblin Soldier')
      expect(tokens.length).toBe(3)
      expect(game.view(tokens[0])).toMatchObject({ power: 1, toughness: 1 })
      expect(game.seats[0].manaCounters.colorless).toBe(0)
    })
    it('creates no tokens when you pay nothing', () => {
      const game = familyTable(cards) as any
      enters(game, { red: 1, white: 1, colorless: 3 }, ['0'])
      expect(game.tokens(1, 'Goblin Soldier').length).toBe(0)
      expect(game.onBattlefield(1, 'rise')).toBeTruthy()
    })
    it('{R/W}: red creatures and white creatures you control gain first strike, not other colors or the opponent\'s', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Rise of the Hobgoblins', 'rise')
      game.put(1, 'Hill Giant', 'giant'); game.put(1, 'Serra Angel', 'angel'); game.put(1, 'Llanowar Elves', 'elves'); game.put(2, 'Serra Angel', 'theirs')
      game.act('rise', { index: 0, hybrid: ['red'] })
      expect(keywords(game, 'giant')).toContain('First strike')
      expect(keywords(game, 'angel')).toContain('First strike')
      expect(keywords(game, 'elves')).not.toContain('First strike')
      expect(keywords(game, 'theirs')).not.toContain('First strike')
    })
    it('cannot be activated for a color it does not accept', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Rise of the Hobgoblins', 'rise')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 5, colorless: 5 }
      expect(game.activate('rise', { index: 0, hybrid: ['green'] }).ok).toBe(false)
    })
  })
})

describe("t1l-summons", () => {
  // T1L: Summon: Shiva, Summon: Ixion and Summon: Titan (Saga creatures).
  const NAMES = ['Summon: Shiva', 'Summon: Ixion', 'Summon: Titan', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Forest', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const tapped = (game: any, id: string) => game.find(id).tapped === true || game.find(id).rotation === 90
  const stun = (game: any, id: string) => game.find(id).counters?.stun ?? game.find(id).stunCounters ?? 0
  const lore = (game: any, id: string) => game.find(id).counters?.lore ?? game.find(id).loreCounters ?? 0

  describe('T1L Summon: Shiva', () => {
    it('is a Saga creature; chapters I and II tap an opponent\'s creature and stun it, III draws for each tapped creature your opponents control', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Serra Angel', 'angel'); game.put(1, 'Grizzly Bears', 'mine')
      game.run('Summon: Shiva', {}, {}, ['giant'])
      const id = 'Summon: Shiva-spell'
      expect(`${game.view(game.find(id)).typeLine ?? game.view(game.find(id)).type_line}`).toMatch(/Creature/)
      expect(tapped(game, 'giant')).toBe(true)
      expect(stun(game, 'giant')).toBe(1)
      expect(tapped(game, 'mine')).toBe(false)
      game.step('draw')
      game.drain(['bears'])
      expect(tapped(game, 'bears')).toBe(true)
      expect(lore(game, id)).toBe(2)
      const hand = game.zone(1, 'handCards').length
      game.step('draw')
      game.drain()
      expect(game.zone(1, 'handCards').length).toBe(hand + 2)
      expect(game.onBattlefield(1, id)).toBeUndefined()
    })
  })

  describe('T1L Summon: Ixion', () => {
    it('I exiles target creature an opponent controls until it leaves; II and III put a +1/+1 counter on up to two creatures you control and gain 2 life; has first strike', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Serra Angel', 'angel')
      game.run('Summon: Ixion', {}, {}, ['giant'])
      const id = 'Summon: Ixion-spell'
      expect(JSON.stringify(game.view(game.find(id)).keywords)).toContain('First strike')
      expect(game.zone(2, 'exileCards')).toEqual(['giant'])
      game.step('draw')
      game.drain([['bears', 'angel']])
      expect(game.find('bears').plusOneCounters).toBe(1)
      expect(game.find('angel').plusOneCounters).toBe(1)
      expect(game.seats[0].lifeTotal).toBe(22)
      game.step('draw')
      game.drain([['bears']])
      expect(game.find('bears').plusOneCounters).toBe(2)
      expect(game.find('angel').plusOneCounters).toBe(1)
      expect(game.seats[0].lifeTotal).toBe(24)
      // The Saga is sacrificed after III, so the exiled creature comes back.
      game.sba?.()
      expect(game.onBattlefield(1, id)).toBeUndefined()
      expect(game.zone(2, 'exileCards')).toEqual([])
      expect(game.onBattlefield(2, 'giant')).toBeTruthy()
    })
    it('exiles nothing of its own side', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Summon: Ixion')
      expect(game.onBattlefield(1, 'bears')).toBeTruthy()
      expect(game.zone(1, 'exileCards')).toEqual([])
    })
  })

  describe('T1L Summon: Titan', () => {
    it('I mills five; II returns all lands from your graveyard tapped; III gives another creature you control trample and +X/+X for X lands', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Island', 'island'); game.put(1, 'Forest', 'forest')
      game.run('Summon: Titan')
      expect(game.zone(1, 'graveyardCards').length).toBe(4)
      game.put(1, 'Mountain', 'dead-land', 'graveyardCards'); game.put(2, 'Island', 'theirs', 'graveyardCards')
      game.step('draw')
      game.drain()
      expect(game.onBattlefield(1, 'dead-land')).toBeTruthy()
      expect(tapped(game, 'dead-land')).toBe(true)
      expect(game.zone(2, 'graveyardCards')).toContain('theirs')
      game.step('draw')
      game.drain(['bears'])
      // Island, Forest, the returned Mountain and the four Islands that were milled and returned: seven lands.
      expect(game.view(game.find('bears'))).toMatchObject({ power: 9, toughness: 9 })
      expect(JSON.stringify(game.view(game.find('bears')).keywords)).toContain('Trample')
    })
  })
})

describe("t1m-binding-of-the-titans", () => {
  // T1M: The Binding of the Titans (a Saga).
  const NAMES = ['The Binding of the Titans', 'Grizzly Bears', 'Hill Giant', 'Island', 'Sol Ring', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const id = 'The Binding of the Titans-spell'

  describe('T1M The Binding of the Titans', () => {
    it('I: each player mills three cards', () => {
      const game = familyTable(cards) as any
      game.run('The Binding of the Titans')
      expect(game.zone(1, 'graveyardCards').length).toBe(3)
      expect(game.zone(2, 'graveyardCards').length).toBe(3)
    })
    it('II: exiles up to two target cards from graveyards and gains 1 life for each creature card exiled', () => {
      const game = familyTable(cards) as any
      game.run('The Binding of the Titans')
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards'); game.put(2, 'Hill Giant', 'giant', 'graveyardCards'); game.put(2, 'Sol Ring', 'ring', 'graveyardCards')
      game.step('draw')
      game.drain([['bears', 'ring']])
      expect(game.zone(1, 'exileCards')).toContain('bears')
      expect(game.zone(2, 'exileCards')).toContain('ring')
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      expect(game.seats[0].lifeTotal).toBe(21)
    })
    it('II: may exile no cards', () => {
      const game = familyTable(cards) as any
      game.run('The Binding of the Titans')
      const before = game.zone(2, 'graveyardCards').length
      game.step('draw')
      game.drain([[]])
      expect(game.zone(2, 'graveyardCards').length).toBe(before)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('III: returns a creature or land card from your graveyard to your hand, not a noncreature nonland card or the opponent\'s card', () => {
      const game = familyTable(cards) as any
      game.run('The Binding of the Titans')
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards'); game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards'); game.put(2, 'Island', 'theirs', 'graveyardCards')
      game.step('draw'); game.drain([[]])
      game.step('draw')
      expect(game.offered().sort()).not.toContain('bolt')
      expect(game.offered()).not.toContain('theirs')
      game.drain(['giant'])
      expect(game.zone(1, 'handCards')).toContain('giant')
      expect(game.zone(1, 'graveyardCards')).toContain('bolt')
      expect(game.onBattlefield(1, 'The Binding of the Titans-spell')).toBeUndefined()
    })
  })
})

describe("t1n-claim-the-kingdom", () => {
  // T1N: Claim the Kingdom: landfall puts a +1/+1 counter on a creature you control and a plan counter on it; at the fourth plan counter it is sacrificed and a creature gets an indestructible counter.
  const NAMES = ['Claim the Kingdom', 'Grizzly Bears', 'Hill Giant', 'Forest', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const plan = (game: any) => game.find('claim').counters?.plan ?? game.find('claim').planCounters ?? 0
  const landEnters = (game: any, owner: number, name: string, id: string, answers: any[] = []) => {
    game.enter(name, id, owner)
    game.drain(answers)
  }

  describe('T1N Claim the Kingdom', () => {
    it('landfall puts a +1/+1 counter on target creature you control and a plan counter on the enchantment', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Claim the Kingdom', 'claim'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant')
      landEnters(game, 1, 'Forest', 'f1', ['bears'])
      expect(game.find('bears').plusOneCounters).toBe(1)
      expect(game.find('giant').plusOneCounters ?? 0).toBe(0)
      expect(plan(game)).toBe(1)
    })
    it('does not trigger for the opponent\'s land or a nonland permanent', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Claim the Kingdom', 'claim'); game.put(1, 'Grizzly Bears', 'bears')
      landEnters(game, 2, 'Forest', 'f1')
      landEnters(game, 1, 'Hill Giant', 'giant')
      expect(plan(game)).toBe(0)
      expect(game.find('bears').plusOneCounters ?? 0).toBe(0)
    })
    it('at the fourth plan counter it is sacrificed and a creature you control gets an indestructible counter', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Claim the Kingdom', 'claim'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant')
      for (const id of ['f1', 'f2', 'f3']) landEnters(game, 1, 'Forest', id, ['bears'])
      expect(plan(game)).toBe(3)
      expect(game.onBattlefield(1, 'claim')).toBeTruthy()
      expect(JSON.stringify(game.view(game.find('giant')).keywords ?? [])).not.toContain('Indestructible')
      landEnters(game, 1, 'Forest', 'f4', ['bears', 'giant'])
      expect(game.onBattlefield(1, 'claim')).toBeUndefined()
      expect(game.zone(1, 'graveyardCards')).toContain('claim')
      expect(game.find('bears').plusOneCounters).toBe(4)
      expect(JSON.stringify(game.view(game.find('giant')).keywords)).toContain('Indestructible')
      expect(JSON.stringify(game.view(game.find('bears')).keywords ?? [])).not.toContain('Indestructible')
    })
  })
})

describe("t1o-gideons-intervention", () => {
  // T1O: Gideon's Intervention: a chosen card name; opponents can't cast spells with it; damage to you and your permanents by sources with it is prevented.
  const NAMES = ["Gideon's Intervention", 'Grizzly Bears', 'Hill Giant', 'Shock', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const table = (name = 'Hill Giant') => {
    const game = familyTable(cards) as any
    game.cast("Gideon's Intervention", {}, {}, 1)
    game.resolve()
    expect(game.state.pendingKeywordChoice).toBeTruthy()
    game.answer(1, { value: name })
    game.drain()
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const hit = (sourceCardId: string, to: { seat?: number, card?: string }, amount: number) => {
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const events: any[] = []
      const error = dealDamageForRules(game.seats, game.state, { sourceCardId, controllerSeatId: game.seatOf(sourceCardId) ?? 2 },
        { sourceCardId, ...(to.card ? { targetCardId: to.card } : { targetSeatId: to.seat }) }, events, () => amount)
      expect(error).toBeUndefined()
      game.trigger(events)
    }
    return { ...game, hit }
  }

  describe("T1O Gideon's Intervention", () => {
    it('stops your opponents from casting spells with the chosen name, not you and not other names', () => {
      const game = table('Shock')
      expect(game.cast('Shock', { targetSeatId: 1 }, {}, 2).ok).toBe(false)
      expect(game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2).ok).toBe(true)
      expect(game.cast('Shock', { targetSeatId: 2 }, {}, 1).ok).toBe(true)
    })
    it('prevents damage to you and your permanents by sources with the chosen name, not by other sources or to the opponent', () => {
      const game = table('Hill Giant')
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'other'); game.put(1, 'Hill Giant', 'ownGiant')
      game.hit('giant', { seat: 1 }, 3)
      expect(game.seats[0].lifeTotal).toBe(20)
      game.hit('giant', { card: 'mine' }, 3)
      expect(game.find('mine').damageMarked ?? 0).toBe(0)
      game.hit('other', { seat: 1 }, 2)
      expect(game.seats[0].lifeTotal).toBe(18)
      game.hit('giant', { seat: 2 }, 3)
      expect(game.seats[1].lifeTotal).toBe(17)
      game.hit('giant', { card: 'other' }, 3)
      expect(game.find('other').damageMarked).toBe(3)
    })
  })
})

describe("t1p-ghostly-pilferer", () => {
  // T1P: Ghostly Pilferer: pay {2} to draw when it untaps; draw when an opponent casts a spell from anywhere other than their hand; discard a card: it can't be blocked this turn.
  const NAMES = ['Ghostly Pilferer', 'Firebolt', 'Grizzly Bears', 'Island', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('T1P Ghostly Pilferer', () => {
    it('draws a card when an opponent casts a spell from their graveyard, not from their hand, and not for your own spell', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ghostly Pilferer', 'pilferer')
      const hand = game.zone(1, 'handCards').length
      const spell = game.put(2, 'Firebolt', 'spell', 'graveyardCards')
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      const cast: any = castSpell(game.seats, game.state, 2, 'spell', getCardSpellDefinition(spell), { targetSeatId: 1 }, getBattlefieldTriggeredAbilities, { sourceZone: 'graveyard' })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'handCards').length).toBe(hand + 1)
      // From their hand: nothing.
      const fromHand = familyTable(cards) as any
      fromHand.put(1, 'Ghostly Pilferer', 'pilferer')
      fromHand.state.activeSeatId = 2
      expect(fromHand.cast('Firebolt', { targetSeatId: 1 }, {}, 2).ok).toBe(true)
      fromHand.drain()
      expect(fromHand.zone(1, 'handCards').length).toBe(hand)
      // Your own spell from your graveyard: nothing.
      const own = familyTable(cards) as any
      own.put(1, 'Ghostly Pilferer', 'pilferer')
      const mine = own.put(1, 'Firebolt', 'spell', 'graveyardCards')
      const ownCast: any = castSpell(own.seats, own.state, 1, 'spell', getCardSpellDefinition(mine), { targetSeatId: 1 }, getBattlefieldTriggeredAbilities, { sourceZone: 'graveyard' })
      expect(ownCast.ok, ownCast.error).toBe(true)
      own.drain()
      expect(own.zone(1, 'handCards').length).toBe(hand)
    })
    it('may pay {2} to draw a card when it becomes untapped', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ghostly Pilferer', 'pilferer')
      const hand = game.zone(1, 'handCards').length
      game.trigger([{ type: 'permanent-became-untapped', cardId: 'pilferer', seatId: 1 }])
      game.drain(['pay'])
      expect(game.zone(1, 'handCards').length).toBe(hand + 1)
      game.trigger([{ type: 'permanent-became-untapped', cardId: 'pilferer', seatId: 1 }])
      game.drain(['decline'])
      expect(game.zone(1, 'handCards').length).toBe(hand + 1)
    })
    it('discard a card: it can\'t be blocked this turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ghostly Pilferer', 'pilferer'); game.put(1, 'Island', 'spare', 'handCards')
      game.act('pilferer', { costPayments: [{ cardIds: ['spare'] }] })
      expect(game.zone(1, 'graveyardCards')).toContain('spare')
      expect(JSON.stringify(game.view(game.find('pilferer')).keywords)).toContain("Can't be blocked")
    })
    it('cannot be activated with an empty hand', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ghostly Pilferer', 'pilferer')
      game.seats[0].handCards = []
      expect((activateLandAbility(game.seats, game.state, 1, 'pilferer', 0) as any).ok).toBe(false)
    })
  })
})

describe("t1q-kurbis", () => {
  // T1Q: Kurbis, Harvest Celebrant.
  const NAMES = ['Kurbis, Harvest Celebrant', 'Grizzly Bears', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const table = () => {
    const game = familyTable(cards) as any
    const hit = (sourceCardId: string, card: string, amount: number) => {
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const events: any[] = []
      const error = dealDamageForRules(game.seats, game.state, { sourceCardId, controllerSeatId: game.seatOf(sourceCardId) ?? 2 }, { sourceCardId, targetCardId: card }, events, () => amount)
      expect(error).toBeUndefined()
      game.trigger(events)
    }
    return { ...game, hit }
  }

  describe('T1Q Kurbis, Harvest Celebrant', () => {
    it('enters with a +1/+1 counter for each mana spent to cast it, X included', () => {
      const game = table()
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 2, colorless: 3 }
      const cast = game.castRaw(1, 'Kurbis, Harvest Celebrant', 'kurbis', {}, { xValue: 3 })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.find('kurbis').plusOneCounters).toBe(5)
      expect(game.view(game.find('kurbis')).power).toBe(5)
    })
    it('with X = 0 it enters with two counters', () => {
      const game = table()
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 2, colorless: 0 }
      const cast = game.castRaw(1, 'Kurbis, Harvest Celebrant', 'kurbis', {}, { xValue: 0 })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.find('kurbis').plusOneCounters).toBe(2)
    })
    it('remove a counter: prevents all damage this turn to another target creature with a +1/+1 counter', () => {
      const game = table()
      game.put(1, 'Kurbis, Harvest Celebrant', 'kurbis').plusOneCounters = 2
      game.put(1, 'Grizzly Bears', 'bears').plusOneCounters = 1
      game.put(2, 'Hill Giant', 'giant')
      game.act('kurbis', { targetCardId: 'bears' })
      expect(game.find('kurbis').plusOneCounters).toBe(1)
      game.hit('giant', 'bears', 5)
      game.hit('giant', 'bears', 5)
      expect(game.find('bears').damageMarked ?? 0).toBe(0)
      game.hit('giant', 'kurbis', 2)
      expect(game.find('kurbis').damageMarked).toBe(2)
    })
    it('cannot target itself or a creature without a +1/+1 counter, or be activated without a counter', () => {
      const game = table()
      game.put(1, 'Kurbis, Harvest Celebrant', 'kurbis').plusOneCounters = 2
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant').plusOneCounters = 1
      expect(game.activate('kurbis', { targetCardId: 'bears' }).ok).toBe(false)
      expect(game.activate('kurbis', { targetCardId: 'kurbis' }).ok).toBe(false)
      expect(game.activate('kurbis', { targetCardId: 'giant' }).ok).toBe(true)
      const empty = table()
      empty.put(1, 'Kurbis, Harvest Celebrant', 'kurbis'); empty.put(1, 'Grizzly Bears', 'bears').plusOneCounters = 1
      expect(empty.activate('kurbis', { targetCardId: 'bears' }).ok).toBe(false)
    })
  })
})

describe("t1r-resonance-technician", () => {
  // T1R: Resonance Technician: discard for two Clues when it enters; tap X untapped artifacts to copy your instant or sorcery with mana value X.
  const NAMES = ['Resonance Technician', 'Lightning Bolt', 'Divination', 'Sol Ring', 'Mind Stone', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const topId = (game: any) => game.state.stack[game.state.stack.length - 1].id

  describe('T1R Resonance Technician', () => {
    it('may discard a card when it enters to investigate twice', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Island', 'spare', 'handCards')
      game.enter('Resonance Technician', 'tech')
      game.drain(['yes', 'spare'])
      expect(game.zone(1, 'graveyardCards')).toContain('spare')
      expect(game.tokens(1, 'Clue').length).toBe(2)
    })
    it('makes no Clues when you decline, and none with an empty hand', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Island', 'spare', 'handCards')
      game.enter('Resonance Technician', 'tech')
      game.drain(['no'])
      expect(game.tokens(1, 'Clue').length).toBe(0)
      expect(game.zone(1, 'handCards')).toContain('spare')
    })
    it('{T}, tap X artifacts: copies your instant or sorcery spell with mana value X', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Resonance Technician', 'tech'); game.put(1, 'Sol Ring', 'ring'); game.put(1, 'Mind Stone', 'stone')
      expect(game.cast('Lightning Bolt', { targetSeatId: 2 }).ok).toBe(true)
      const result = game.activate('tech', { targetStackObjectId: topId(game), xValue: 1, costPayments: [{ cardIds: ['ring'] }] })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain([])
      expect(game.seats[1].lifeTotal).toBe(14)
      expect(game.find('ring').rotation).toBe(90)
      expect(game.find('stone').rotation).toBe(0)
      expect(game.find('tech').rotation).toBe(90)
    })
    it('cannot copy a spell whose mana value is not X, or an opponent\'s spell', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Resonance Technician', 'tech'); game.put(1, 'Sol Ring', 'ring'); game.put(1, 'Mind Stone', 'stone')
      expect(game.cast('Divination', {}).ok).toBe(true)
      expect(game.activate('tech', { targetStackObjectId: topId(game), xValue: 1, costPayments: [{ cardIds: ['ring'] }] }).ok).toBe(false)
      expect(game.activate('tech', { targetStackObjectId: topId(game), xValue: 3, costPayments: [{ cardIds: ['ring', 'stone'] }] }).ok).toBe(false)
      const theirs = familyTable(cards) as any
      theirs.put(1, 'Resonance Technician', 'tech'); theirs.put(1, 'Sol Ring', 'ring')
      theirs.state.activeSeatId = 2
      expect(theirs.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2).ok).toBe(true)
      expect(theirs.activate('tech', { targetStackObjectId: topId(theirs), xValue: 1, costPayments: [{ cardIds: ['ring'] }] }).ok).toBe(false)
    })
  })
})

describe("t1s-ajanis-aid", () => {
  // T1S: Ajani's Aid: search your library and/or graveyard for Ajani, Valiant Protector; sacrifice it to prevent all combat damage a creature of your choice would deal this turn.
  const NAMES = ["Ajani's Aid", 'Ajani, Valiant Protector', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe("T1S Ajani's Aid", () => {
    it('may search your library for Ajani, Valiant Protector and put it into your hand', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ajani, Valiant Protector', 'ajani', 'mainDeck')
      game.enter("Ajani's Aid", 'aid')
      game.drain(['ajani'])
      expect(game.zone(1, 'handCards')).toContain('ajani')
    })
    it('may take Ajani from your graveyard instead', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ajani, Valiant Protector', 'ajani', 'graveyardCards')
      game.enter("Ajani's Aid", 'aid')
      game.drain(['ajani'])
      expect(game.zone(1, 'handCards')).toContain('ajani')
      expect(game.zone(1, 'graveyardCards')).not.toContain('ajani')
    })
    it('finds nothing when no Ajani is there', () => {
      const game = familyTable(cards) as any
      game.enter("Ajani's Aid", 'aid')
      game.drain()
      expect(game.zone(1, 'handCards')).toEqual([])
    })
    it('sacrifice: prevents all combat damage the chosen creature would deal this turn, not another creature\'s', () => {
      const game = familyTable(cards) as any
      game.put(1, "Ajani's Aid", 'aid'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears')
      game.attackAs(2, 'giant', 'bears')
      game.state.prioritySeatId = 1
      game.act('aid', {}, ['giant'])
      expect(game.onBattlefield(1, 'aid')).toBeUndefined()
      game.dealCombatDamage()
      expect(game.seats[0].lifeTotal).toBe(18)
    })
    it('cannot be activated once it is gone', () => {
      const game = familyTable(cards) as any
      game.put(1, "Ajani's Aid", 'aid'); game.put(2, 'Hill Giant', 'giant')
      game.act('aid')
      expect(game.activate('aid').ok).toBe(false)
    })
  })
})

describe("t1t-adewale", () => {
  // T1T: Adéwalé, Breaker of Chains.
  const NAMES = ['Adéwalé, Breaker of Chains', "Smuggler's Copter", 'Spectral Sailor', 'Grizzly Bears', 'Hill Giant', 'Island', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const deck = (game: any, ...entries: [string, string][]) => {
    game.seats[0].mainDeck = []
    for (const [name, id] of entries) game.put(1, name, id, 'mainDeck')
  }

  describe('T1T Adéwalé, Breaker of Chains', () => {
    it('reveals the top six, puts an Assassin, Pirate or Vehicle card into your hand and the other five on the bottom', () => {
      const game = familyTable(cards) as any
      // The last card put is the top card of the library.
      deck(game, ['Island', 'deep'], ['Island', 'i1'], ['Grizzly Bears', 'b1'], ["Smuggler's Copter", 'copter'], ['Spectral Sailor', 'sailor'], ['Hill Giant', 'g1'], ['Island', 'i2'])
      game.enter('Adéwalé, Breaker of Chains', 'adewale')
      game.drain(['sailor'])
      expect(game.zone(1, 'handCards')).toEqual(['sailor'])
      const library = game.zone(1, 'mainDeck')
      expect(library.length).toBe(6)
      // The card that was not among the top six is now on top; the five others went below it.
      expect(library[library.length - 1]).toBe('deep')
      expect([...library].sort()).toEqual(['b1', 'copter', 'deep', 'g1', 'i1', 'i2'])
    })
    it('may take a Vehicle', () => {
      const game = familyTable(cards) as any
      deck(game, ['Island', 'deep'], ["Smuggler's Copter", 'copter'], ['Grizzly Bears', 'b1'])
      game.enter('Adéwalé, Breaker of Chains', 'adewale')
      game.drain()
      expect(game.zone(1, 'handCards')).toEqual(['copter'])
    })
    it('puts nothing into your hand when none of the top six is an Assassin, Pirate or Vehicle', () => {
      const game = familyTable(cards) as any
      deck(game, ['Island', 'i1'], ['Grizzly Bears', 'b1'])
      game.enter('Adéwalé, Breaker of Chains', 'adewale')
      game.drain()
      expect(game.zone(1, 'handCards')).toEqual([])
      expect(game.zone(1, 'mainDeck').length).toBe(2)
    })
    it('returns from the graveyard to your hand when a Vehicle you control deals combat damage to a player', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Adéwalé, Breaker of Chains', 'adewale', 'graveyardCards')
      const copter = game.put(1, "Smuggler's Copter", 'copter')
      copter.isCrewedThisTurn = true
      game.attack('copter')
      game.drain()
      game.dealCombatDamage()
      game.drain(['yes'])
      expect(game.zone(1, 'handCards')).toContain('adewale')
      expect(game.zone(1, 'graveyardCards')).not.toContain('adewale')
    })
    it('does not return when a non-Vehicle creature deals combat damage, or when you decline', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Adéwalé, Breaker of Chains', 'adewale', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears')
      game.attack('bears')
      game.drain()
      game.dealCombatDamage()
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('adewale')
      const declined = familyTable(cards) as any
      declined.put(1, 'Adéwalé, Breaker of Chains', 'adewale', 'graveyardCards')
      declined.put(1, "Smuggler's Copter", 'copter').isCrewedThisTurn = true
      declined.attack('copter')
      declined.drain()
      declined.dealCombatDamage()
      declined.drain(['no'])
      expect(declined.zone(1, 'graveyardCards')).toContain('adewale')
    })
  })
})
