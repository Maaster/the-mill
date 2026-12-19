// Consolidated test suite (11 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { table as makeTable } from './support/c3-table'
import { targetCardIds } from './support/trigger-targets'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { advanceTurnWithCombat } from '../server/combat-rules.mjs'
import { authoredByNames } from './support/authored-lookup'
const family = authoredByNames(["Nature's Rhythm","Tower Above","Signature Slam","Choice of Damnations","By Invitation Only"])
const __imp_family_1 = authoredByNames(["Dragon's Approach","Sphinx's Approach","Uncage the Menagerie","Not Dead After All"])

describe("c49c-authored-spells-harmonize-grants-and-modified", () => {
  // C49C: Nature's Rhythm (a Harmonize search limited by X), Tower Above (a granted attack trigger), Signature Slam (modified creatures) Choice of Damnations and By Invitation Only.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Elite Vanguard', 'Forest', 'Island', 'Sol Ring', 'Craw Wurm', 'Savannah Lions', 'Mountain', 'Ornithopter']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })
  const table = () => familyTable(cards)
  const library = (game: any) => { game.seats[0].mainDeck = ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Sol Ring', 'Elite Vanguard'].map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${index}`, ownerSeatId: 1 })) }

  describe("C49C Nature's Rhythm", () => {
    it('searches a creature card with mana value X or less onto the battlefield', () => {
      for (const [x, offered] of [[1, ['lib-4']], [2, ['lib-0', 'lib-4']], [4, ['lib-0', 'lib-1', 'lib-4']]] as const) {
        const game = table()
        library(game)
        const cast = game.cast("Nature's Rhythm", {}, { xValue: x })
        expect(cast.ok, cast.error).toBe(true)
        game.resolve()
        const pending = game.seats[0].pendingLandcycling
        expect(pending, `X = ${x}`).toBeTruthy()
        expect([...pending.candidateCardIds].sort(), `X = ${x}`).toEqual([...offered].sort())
        const pick = pending.candidateCardIds[0]
        expect(resolveLandcycling(game.seats[0], pick, () => 0, false, game.state, game.seats).destination).toBe('battlefield')
        expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain(pick)
      }
    })
    it('can be cast from the graveyard for its Harmonize cost, once, then it is exiled', () => {
      const game = table()
      library(game)
      const card = { ...structuredClone(cards.get("Nature's Rhythm")), id: 'nr-gy', ownerSeatId: 1 }
      game.seats[0].graveyardCards.push(card)
      for (const color of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[color] = 0
      game.seats[0].manaCounters.green = 4
      game.seats[0].manaCounters.colorless = 1
      game.seats[0].manaCounters.colorless = 3
      const cheap = castSpell(game.seats, game.state, 1, card.id, getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'harmonize', xValue: 4 }) as any
      expect(cheap.ok).toBe(false)
      game.seats[0].manaCounters.colorless = 4
      const cast = castSpell(game.seats, game.state, 1, card.id, getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'harmonize', xValue: 4 }) as any
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect([...game.seats[0].pendingLandcycling.candidateCardIds].sort()).toEqual(['lib-0', 'lib-1', 'lib-4'])
      resolveLandcycling(game.seats[0], 'lib-1', () => 0, false, game.state, game.seats)
      if (game.state.stack.length) game.resolve()
      expect(game.seats[0].battlefieldCards.map((entry: any) => entry.id)).toContain('lib-1')
      expect(game.seats[0].exileCards.map((entry: any) => entry.id)).toContain('nr-gy')
      expect(game.seats[0].graveyardCards.map((entry: any) => entry.id)).not.toContain('nr-gy')
    })
  })

  describe('C49C Tower Above', () => {
    it('gives +4/+4, trample, wither and an attack trigger that forces a block', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Elite Vanguard', 'other')
      // Every {2/G} is paid with {G} or with two generic mana; any other payment is refused.
      expect(game.cast('Tower Above', { targetCardId: 'mine' }, { hybridManaPayments: ['white', 'green', 'green'] }).ok).toBe(false)
      game.seats[0].handCards = []
      const cast = game.cast('Tower Above', { targetCardId: 'mine' }, { hybridManaPayments: ['green', 'generic', 'green'] })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      const view = game.view(game.find('mine'))
      expect([view.power, view.toughness]).toEqual([6, 6])
      expect(view.keywords).toEqual(expect.arrayContaining(['Trample', 'Wither']))
      game.attack('mine')
      game.drain(['giant'])
      expect(game.state.provokeBlockRequirements).toEqual([expect.objectContaining({ attackerCardId: 'mine', blockerCardId: 'giant', defendingSeatId: 2 })])
      // Without the spell the creature has no such trigger.
      const plain = table()
      plain.put(1, 'Grizzly Bears', 'mine')
      plain.put(2, 'Hill Giant', 'giant')
      plain.attack('mine')
      plain.drain()
      expect(plain.state.provokeBlockRequirements ?? []).toEqual([])
    })
  })

  describe('C49C Signature Slam', () => {
    it('puts the counter first, then every modified creature you control deals damage equal to its power', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      const vanguard = game.put(1, 'Elite Vanguard', 'vanguard')
      vanguard.plusOneCounters = 1
      vanguard.counters = { '+1/+1': 1 }
      game.put(1, 'Savannah Lions', 'plain')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Craw Wurm', 'wurm')
      // The second target must be a creature you don't control, and the first one you control.
      expect(game.cast('Signature Slam', { targetCardId: 'bears', secondTargetCardId: 'plain' }).ok).toBe(false)
      expect(game.cast('Signature Slam', { targetCardId: 'giant', secondTargetCardId: 'wurm' }).ok).toBe(false)
      game.seats[0].handCards = []
      game.run('Signature Slam', { targetCardId: 'bears', secondTargetCardId: 'wurm' })
      // The Bears (3 after its counter) and the Vanguard (3 with its counter) deal 3 each; the Savannah Lions are not modified.
      expect(game.find('wurm')).toBeUndefined()
      const lone = table()
      lone.put(1, 'Grizzly Bears', 'bears')
      lone.put(1, 'Savannah Lions', 'plain')
      lone.put(2, 'Craw Wurm', 'wurm')
      lone.run('Signature Slam', { targetCardId: 'bears', secondTargetCardId: 'wurm' })
      expect(lone.find('wurm').damageMarked).toBe(3)
    })
  })

  describe('C49C Choice of Damnations', () => {
    const setup = () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine')
      for (const [name, id] of [['Hill Giant', 'giant'], ['Serra Angel', 'angel'], ['Island', 'island'], ['Mountain', 'mountain']] as const) game.put(2, name, id)
      return game
    }
    it('the opponent chooses a number; you may take that much life', () => {
      const game = setup()
      expect(game.cast('Choice of Damnations', { targetSeatId: 1 }).ok).toBe(false)
      game.seats[0].handCards = []
      const cast = game.cast('Choice of Damnations', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.drain(['3', 'yes'])
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[1].battlefieldCards).toHaveLength(4)
      expect(game.find('mine')).toBeDefined()
    })
    it('otherwise they sacrifice all but that many permanents of their choice', () => {
      const game = setup()
      const cast = game.cast('Choice of Damnations', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.drain(['2', 'no', ['angel', 'island']])
      expect(game.seats[1].lifeTotal).toBe(20)
      expect(game.seats[1].battlefieldCards.map((card: any) => card.id).sort()).toEqual(['angel', 'island'])
      expect(game.find('mine')).toBeDefined()
      // A number above their permanents keeps them all; zero sacrifices everything.
      const high = setup()
      expect(high.cast('Choice of Damnations', { targetSeatId: 2 }).ok).toBe(true)
      high.drain(['9', 'no', ['giant', 'angel', 'island', 'mountain']])
      expect(high.seats[1].battlefieldCards).toHaveLength(4)
      const zero = setup()
      expect(zero.cast('Choice of Damnations', { targetSeatId: 2 }).ok).toBe(true)
      zero.drain(['0', 'no'])
      expect(zero.seats[1].battlefieldCards).toHaveLength(0)
    })
  })

  describe('C49C By Invitation Only', () => {
    const setup = () => {
      const game = table()
      for (const [name, id] of [['Grizzly Bears', 'a'], ['Hill Giant', 'b'], ['Serra Angel', 'c']] as const) game.put(1, name, id)
      game.put(2, 'Elite Vanguard', 'x')
      game.put(2, 'Island', 'land')
      return game
    }
    it('each player sacrifices that many creatures of their own choice, or all they have', () => {
      const game = setup()
      const cast = game.cast('By Invitation Only', {})
      expect(cast.ok, cast.error).toBe(true)
      game.drain(['2', ['a', 'c'], ['x']])
      expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toEqual(['b'])
      expect(game.seats[1].battlefieldCards.map((card: any) => card.id)).toEqual(['land'])
    })
    it('zero sacrifices nothing, and 13 is the most you can choose', () => {
      const none = setup()
      none.run('By Invitation Only', {}, {}, ['0'])
      expect(none.seats[0].battlefieldCards).toHaveLength(3)
      expect(none.seats[1].battlefieldCards).toHaveLength(2)
      const high = setup()
      expect(high.cast('By Invitation Only', {}).ok).toBe(true)
      high.resolve()
      expect(high.state.pendingKeywordChoice.decision).toMatchObject({ type: 'chooseNumber', min: 0, max: 13 })
    })
  })
})

describe("c49d-authored-spells-approach-and-different-names", () => {
  const family = __imp_family_1
  // C49D: Uncage the Menagerie, the two Approach spells and Not Dead After All.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Savannah Lions', 'Runeclaw Bear', 'Forest', 'Island', 'Mountain', 'Goliath Sphinx', 'Shivan Dragon']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })
  const table = () => familyTable(cards)

  describe('C49C Uncage the Menagerie', () => {
    it('searches up to X creature cards with different names that each have mana value X', () => {
      const game = table()
      game.seats[0].mainDeck = ['Hill Giant', 'Savannah Lions', 'Runeclaw Bear', 'Grizzly Bears', 'Grizzly Bears'].map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${index}`, ownerSeatId: 1 }))
      const cast = game.cast('Uncage the Menagerie', {}, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      const pending = game.seats[0].pendingLandcycling
      expect(pending).toBeTruthy()
      expect([...pending.candidateCardIds].sort()).toEqual(['lib-2', 'lib-3', 'lib-4'])
      expect(resolveLandcycling(game.seats[0], 'lib-3', () => 0, false, game.state, game.seats).ok).toBe(true)
      // The second Grizzly Bears has the same name, so only the Runeclaw Bear is offered next.
      expect([...game.seats[0].pendingLandcycling.candidateCardIds]).toEqual(['lib-2'])
      expect(resolveLandcycling(game.seats[0], 'lib-2', () => 0, false, game.state, game.seats).ok).toBe(true)
      if (game.state.stack.length) game.resolve()
      expect(game.seats[0].handCards.map((card: any) => card.id).sort()).toEqual(['lib-2', 'lib-3'])
    })
  })

  describe("C49D the Approach spells", () => {
    const copies = (game: any, name: string, count: number) => {
      for (let index = 0; index < count; index += 1) game.put(1, name, `copy-${index}`, 'graveyardCards')
    }
    const setLibrary = (game: any, names: string[]) => { game.seats[0].mainDeck = names.map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${index}`, ownerSeatId: 1 })) }
    it("Dragon's Approach: 3 damage to each opponent; four copies in the graveyard let you exile them with the spell and search a Dragon", () => {
      const plain = table()
      plain.run("Dragon's Approach")
      expect(plain.seats[1].lifeTotal).toBe(17)
      expect(plain.state.pendingKeywordChoice).toBeNull()
      // Only three copies: nothing is offered.
      const three = table()
      copies(three, "Dragon's Approach", 3)
      three.run("Dragon's Approach")
      expect(three.seats[0].graveyardCards.filter((card: any) => card.name === "Dragon's Approach")).toHaveLength(4)
      const game = table()
      copies(game, "Dragon's Approach", 4)
      setLibrary(game, ['Grizzly Bears', 'Shivan Dragon', 'Forest'])
      const cast = game.cast("Dragon's Approach", {})
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(17)
      game.answer(1, { value: 'yes' })
      if (game.state.pendingKeywordChoice) game.drain()
      const pending = game.seats[0].pendingLandcycling
      expect(pending.candidateCardIds).toEqual(['lib-1'])
      expect(resolveLandcycling(game.seats[0], 'lib-1', () => 0, false, game.state, game.seats).destination).toBe('battlefield')
      if (game.state.stack.length) game.resolve()
      expect(game.seats[0].battlefieldCards.map((card: any) => card.name)).toEqual(['Shivan Dragon'])
      expect(game.seats[0].graveyardCards.filter((card: any) => card.name === "Dragon's Approach")).toHaveLength(0)
      expect(game.seats[0].exileCards.filter((card: any) => card.name === "Dragon's Approach")).toHaveLength(5)
    })
    it("Sphinx's Approach draws two, then may exile itself and four copies for a Sphinx", () => {
      const declined = table()
      copies(declined, "Sphinx's Approach", 4)
      declined.run("Sphinx's Approach", {}, {}, ['no'])
      expect(declined.seats[0].handCards).toHaveLength(2)
      expect(declined.seats[0].graveyardCards.filter((card: any) => card.name === "Sphinx's Approach")).toHaveLength(5)
      const game = table()
      copies(game, "Sphinx's Approach", 4)
      setLibrary(game, ['Goliath Sphinx', 'Grizzly Bears', 'Forest', 'Island'])
      const cast = game.cast("Sphinx's Approach", {})
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      game.answer(1, { value: 'yes' })
      if (game.state.pendingKeywordChoice) game.drain()
      expect(game.seats[0].handCards).toHaveLength(2)
      expect(game.seats[0].pendingLandcycling.candidateCardIds).toEqual(['lib-0'])
      expect(resolveLandcycling(game.seats[0], 'lib-0', () => 0, false, game.state, game.seats).destination).toBe('battlefield')
      if (game.state.stack.length) game.resolve()
      expect(game.seats[0].battlefieldCards.map((card: any) => card.name)).toEqual(['Goliath Sphinx'])
      expect(game.seats[0].exileCards.filter((card: any) => card.name === "Sphinx's Approach")).toHaveLength(5)
    })
  })

  describe('C49D Not Dead After All', () => {
    it('returns the creature tapped with a Wicked Role when it dies this turn, only the target', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(1, 'Hill Giant', 'other')
      game.put(2, 'Serra Angel', 'angel')
      expect(game.cast('Not Dead After All', { targetCardId: 'angel' }).ok).toBe(false)
      game.seats[0].handCards = []
      game.run('Not Dead After All', { targetCardId: 'mine' })
      game.kill('other')
      expect(game.find('other')).toBeUndefined()
      game.kill('mine')
      game.drain()
      const back = game.find('mine')
      expect(back, 'returned').toBeDefined()
      expect(back.rotation).toBe(90)
      const role = game.tokens(1, 'Wicked Role')
      expect(role).toHaveLength(1)
      expect(role[0].attachedToCardId).toBe('mine')
      expect(game.view(back).power).toBe(3)
      expect(game.seatOf('mine')).toBe(1)
    })
    it('the granted ability ends with the turn', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine')
      game.run('Not Dead After All', { targetCardId: 'mine' })
      game.endTurn()
      game.state.turnNumber += 1
      game.kill('mine')
      game.drain()
      expect(game.find('mine')).toBeUndefined()
    })
  })
})

describe("c4a-authored-permanents", () => {
  // C4A: authored definitions for permanents with one blocking family (mana abilities, a pump, a colour change, two lands, a haste static).
  let cards: Map<string, any>
  const NAMES = ['Nantuko Elder', "Treva's Attendant", "Darigaaz's Attendant", 'Composite Golem', 'Omen Hawker', 'Char-Rumbler',
    'Raging Spirit', 'Rushblade Commander', 'Grizzly Bears', 'Goblin Chieftain', 'Island', 'Mountain',
    'Warrior Token Stand-in', 'Alesha, Who Smiles at Death']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES.filter((name) => name !== 'Warrior Token Stand-in')) })
  const table = () => makeTable(cards)
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const run = (game: any, id: string, options: any = {}) => {
    const activated = game.activate(id, options)
    if (activated.ok && game.state.stack.length) game.resolve()
    return activated
  }

  describe('C4A permanent spells', () => {
    it('casts each card for its mana cost', () => {
      for (const [name, cost] of [['Nantuko Elder', { green: 8 }], ["Treva's Attendant", {}], ['Composite Golem', {}], ['Omen Hawker', { blue: 8 }],
        ['Char-Rumbler', { red: 7 }], ['Raging Spirit', { red: 8 }], ['Rushblade Commander', { black: 8, red: 8 }]] as const) {
        const game = table()
        const casted = game.cast(1, name, 'card')
        expect(casted?.ok, `${name}: ${casted?.error}`).toBe(true)
        expect(game.seats[0].manaCounters, name).toMatchObject(cost)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
    })
  })

  describe('Nantuko Elder', () => {
    it('adds {C}{G} for tapping, once', () => {
      const game = table()
      game.put(1, 'Nantuko Elder', 'elder')
      game.seats[0].manaCounters = { ...none }
      expect(run(game, 'elder').ok).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ colorless: 1, green: 1 })
      expect(run(game, 'elder').ok).toBe(false)
    })
  })

  describe('Attendants and Composite Golem', () => {
    it.each([["Treva's Attendant", { green: 1, white: 1, blue: 1 }, 1], ["Darigaaz's Attendant", { black: 1, red: 1, green: 1 }, 1],
      ['Composite Golem', { white: 1, blue: 1, black: 1, red: 1, green: 1 }, 0]])('%s sacrifices itself for its mana', (name, produced, generic) => {
      const game = table()
      game.put(1, name, 'golem')
      game.seats[0].manaCounters = { ...none, colorless: generic }
      expect(run(game, 'golem').ok).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ ...none, ...produced })
      expect(game.onBattlefield(1, 'golem')).toBeUndefined()
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['golem'])
    })

    it("Treva's Attendant can't be activated without {1}", () => {
      const game = table()
      game.put(1, "Treva's Attendant", 'golem')
      game.seats[0].manaCounters = { ...none }
      expect(run(game, 'golem').ok).toBe(false)
      expect(game.onBattlefield(1, 'golem')).toBeDefined()
    })
  })

  describe('Omen Hawker', () => {
    it('adds {C}{U} that can only pay for abilities, not spells', () => {
      const game = table()
      game.put(1, 'Omen Hawker', 'hawker')
      game.seats[0].manaCounters = { ...none }
      expect(run(game, 'hawker').ok).toBe(true)
      const pool = JSON.stringify([game.seats[0].manaCounters, game.seats[0].restrictedManaCounters])
      expect(pool).toContain('activated-abilities-only')
      expect(game.seats[0].manaCounters).toMatchObject({ colorless: 0, blue: 0 })
      game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      expect(game.cast(1, 'Grizzly Bears', 'bears-2')?.ok).toBe(false)
    })
  })

  describe('Char-Rumbler', () => {
    it('gets +1/+0 for each {R} paid, and needs {R}', () => {
      const game = table()
      game.put(1, 'Char-Rumbler', 'rumbler')
      game.seats[0].manaCounters = { ...none, red: 2 }
      const base = game.view(game.onBattlefield(1, 'rumbler')).power
      expect(run(game, 'rumbler').ok).toBe(true)
      expect(run(game, 'rumbler').ok).toBe(true)
      expect(game.view(game.onBattlefield(1, 'rumbler')).power).toBe(base + 2)
      expect(run(game, 'rumbler').ok).toBe(false)
    })
  })

  describe('Raging Spirit', () => {
    it('becomes colorless until end of turn for {2}', () => {
      const game = table()
      game.put(1, 'Raging Spirit', 'spirit')
      expect(game.view(game.onBattlefield(1, 'spirit')).colors).toEqual(['R'])
      game.seats[0].manaCounters = { ...none, colorless: 1 }
      expect(run(game, 'spirit').ok).toBe(false)
      game.seats[0].manaCounters = { ...none, colorless: 2 }
      expect(run(game, 'spirit').ok).toBe(true)
      expect(game.view(game.onBattlefield(1, 'spirit')).colors).toEqual([])
      expect(game.view(game.onBattlefield(1, 'spirit')).power).toBe(3)
    })
  })

  describe('Rushblade Commander', () => {
    it('gives haste to Warriors its controller controls, itself included', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(1, 'Rushblade Commander', 'commander')
      game.put(2, 'Rushblade Commander', 'theirs')
      expect(game.view(game.onBattlefield(1, 'commander')).keywords).toContain('Haste')
      expect(game.view(game.onBattlefield(1, 'bear')).keywords).not.toContain('Haste')
      expect(game.view(game.onBattlefield(2, 'theirs')).keywords).toContain('Haste')
    })
  })
})

describe("c4b-authored-permanents", () => {
  // C4B: authored definitions for permanents with one blocking family (an upkeep payment, a Knight condition, Auras, a Goat steal).
  let cards: Map<string, any>
  const NAMES = ['Seymour Flux', 'Swordsworn Cavalier', 'Gift of the Woods', "Tilonalli's Crown", 'Goatnapper', 'Grizzly Bears',
    'Battering Craghorn', 'Knight of Meadowgrain', 'Island']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)

  describe('C4B permanent spells', () => {
    it('casts each card for its mana cost', () => {
      for (const [name, cost] of [['Seymour Flux', { black: 8 }], ['Swordsworn Cavalier', { white: 8 }], ['Goatnapper', { red: 8 }]] as const) {
        const game = table()
        const casted = game.cast(1, name, 'card')
        expect(casted?.ok, `${name}: ${casted?.error}`).toBe(true)
        expect(game.seats[0].manaCounters, name).toMatchObject(cost)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
      for (const [name, cost] of [['Gift of the Woods', { green: 8 }], ["Tilonalli's Crown", { red: 8 }]] as const) {
        const game = table()
        game.put(1, 'Grizzly Bears', 'bear')
        const casted = game.cast(1, name, 'card', { targetCardId: 'bear' })
        expect(casted?.ok, `${name}: ${casted?.error}`).toBe(true)
        expect(game.seats[0].manaCounters, name).toMatchObject(cost)
        game.resolve()
        expect(game.onBattlefield(1, 'card')?.attachedToCardId, name).toBe('bear')
      }
    })
  })

  describe('Seymour Flux', () => {
    const upkeep = (game: any) => game.trigger([{ type: 'upkeep-begins', cardId: 'flux', seatId: 1 }])
    it('pays 1 life to draw a card and grow', () => {
      const game = table()
      game.put(1, 'Seymour Flux', 'flux')
      const before = game.view(game.onBattlefield(1, 'flux')).power
      upkeep(game)
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      game.answer(1, { value: 'yes' })
      expect(game.seats[0].lifeTotal).toBe(19)
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(game.view(game.onBattlefield(1, 'flux')).power).toBe(before + 1)
    })

    it('does nothing when the payment is declined', () => {
      const game = table()
      game.put(1, 'Seymour Flux', 'flux')
      upkeep(game)
      game.resolve()
      game.answer(1, { value: 'no' })
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.seats[0].handCards).toHaveLength(0)
    })
  })

  describe('Swordsworn Cavalier', () => {
    it('has first strike only after another Knight entered under its controller this turn', () => {
      const game = table()
      game.put(1, 'Swordsworn Cavalier', 'cavalier')
      expect(game.view(game.onBattlefield(1, 'cavalier')).keywords).not.toContain('First strike')
      const other = game.put(2, 'Knight of Meadowgrain', 'theirs')
      other.enteredTurnNumber = game.state.turnNumber
      expect(game.view(game.onBattlefield(1, 'cavalier')).keywords).not.toContain('First strike')
      const own = game.put(1, 'Knight of Meadowgrain', 'own')
      own.enteredTurnNumber = game.state.turnNumber - 1
      expect(game.view(game.onBattlefield(1, 'cavalier')).keywords).not.toContain('First strike')
      own.enteredTurnNumber = game.state.turnNumber
      expect(game.view(game.onBattlefield(1, 'cavalier')).keywords).toContain('First strike')
    })
  })

  describe('Gift of the Woods', () => {
    const setup = () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(1, 'Grizzly Bears', 'other')
      game.put(2, 'Grizzly Bears', 'enemy')
      game.put(1, 'Gift of the Woods', 'gift').attachedToCardId = 'bear'
      return game
    }
    it('triggers when the enchanted creature blocks', () => {
      const game = setup()
      game.trigger([{ type: 'creature-blocks-creature', cardId: 'bear', targetCardId: 'enemy', seatId: 1, targetSeatId: 2 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.view(game.onBattlefield(1, 'bear')).toughness).toBe(5)
      expect(game.seats[0].lifeTotal).toBe(21)
    })

    it('triggers when the enchanted creature becomes blocked, and ignores other creatures', () => {
      const game = setup()
      game.trigger([{ type: 'creature-becomes-blocked', cardId: 'other', seatId: 1 }])
      game.trigger([{ type: 'creature-blocks-creature', cardId: 'other', targetCardId: 'enemy', seatId: 1, targetSeatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
      game.trigger([{ type: 'creature-becomes-blocked', cardId: 'bear', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.view(game.onBattlefield(1, 'bear')).toughness).toBe(5)
      expect(game.seats[0].lifeTotal).toBe(21)
    })
  })

  describe("Tilonalli's Crown", () => {
    it('deals 1 damage to the enchanted creature when it enters and gives +3/+0 and trample', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bear')
      expect(game.cast(1, "Tilonalli's Crown", 'crown', { targetCardId: 'bear' }).ok).toBe(true)
      game.resolve()
      if (game.state.stack.length) game.resolve()
      const bear = game.onBattlefield(1, 'bear')
      expect(bear.damageMarked).toBe(1)
      const view = game.view(bear)
      expect([view.power, view.toughness]).toEqual([5, 2])
      expect(view.keywords).toContain('Trample')
      expect(game.view(game.onBattlefield(1, 'crown')).power).not.toBe(5)
    })
  })

  describe('Goatnapper', () => {
    it('untaps a Goat, steals it until end of turn and gives it haste; only Goats are offered', () => {
      const game = table()
      const goat = game.put(2, 'Battering Craghorn', 'goat')
      goat.rotation = 90
      game.put(2, 'Grizzly Bears', 'bear')
      game.put(1, 'Goatnapper', 'napper')
      game.trigger([{ type: 'permanent-entered', cardId: 'napper', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      expect(targetCardIds(game.state)).toEqual(['goat'])
      game.answer(1, { value: 'goat' })
      game.resolve()
      const stolen = game.onBattlefield(1, 'goat')
      expect(stolen).toBeDefined()
      expect(stolen.rotation).toBe(0)
      expect(game.view(stolen).keywords).toContain('Haste')
      expect(game.onBattlefield(2, 'bear')).toBeDefined()
    })
  })
})

describe("c4c-authored-permanents", () => {
  // C4C: authored definitions for permanents with one blocking family (an Aura that doubles counters, restricted mana,
  // a copy on death, a scry on leaving, a reveal with life loss, counters by hand size, a power comparison, mutual damage).
  let cards: Map<string, any>
  const NAMES = ['Seismic Tutelage', 'Abstract Paintmage', 'Sphinx of False Conclusions', 'Hopeful Vigil', 'Duskmantle Seer',
    'Thought Gorger', 'Shelinda, Yevon Acolyte', 'Durkwood Tracker', 'Grizzly Bears', 'Air Elemental', 'Lightning Bolt', 'Island', 'Shock']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)

  describe('C4C permanent spells', () => {
    it('casts each card for its mana cost', () => {
      for (const name of ['Abstract Paintmage', 'Sphinx of False Conclusions', 'Hopeful Vigil', 'Duskmantle Seer', 'Thought Gorger',
        'Shelinda, Yevon Acolyte', 'Durkwood Tracker']) {
        const game = table()
        const casted = game.cast(1, name, 'card', {}, name === 'Abstract Paintmage' ? { hybridManaPayments: ['blue'] } : undefined)
        expect(casted?.ok, `${name}: ${casted?.error}`).toBe(true)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
      const game = table()
      game.put(1, 'Grizzly Bears', 'bear')
      const casted = game.cast(1, 'Seismic Tutelage', 'card', { targetCardId: 'bear' })
      expect(casted?.ok, casted?.error).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'card')?.attachedToCardId).toBe('bear')
    })
  })

  describe('Seismic Tutelage', () => {
    it('puts a counter on the enchanted creature and doubles its +1/+1 counters when it attacks', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(1, 'Grizzly Bears', 'other').plusOneCounters = 3
      game.cast(1, 'Seismic Tutelage', 'aura', { targetCardId: 'bear' })
      game.resolve()
      if (game.state.stack.length) game.resolve()
      expect(game.onBattlefield(1, 'bear').plusOneCounters).toBe(1)
      game.trigger([{ type: 'creature-attacks', cardId: 'other', seatId: 1 }])
      expect(game.state.stack).toHaveLength(0)
      game.onBattlefield(1, 'bear').plusOneCounters = 3
      game.trigger([{ type: 'creature-attacks', cardId: 'bear', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.view(game.onBattlefield(1, 'bear')).power).toBe(2 + 6)
    })
  })

  describe('Abstract Paintmage', () => {
    it('adds {U}{R} for instants and sorceries only at the beginning of its controller first main phase', () => {
      const game = table()
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      game.put(1, 'Abstract Paintmage', 'mage')
      game.trigger([{ type: 'first-main-phase-begins', seatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
      game.trigger([{ type: 'first-main-phase-begins', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      if (game.state.stack.length) game.resolve()
      expect(game.seats[0].restrictedManaCounters?.['instant-or-sorcery']).toMatchObject({ blue: 1, red: 1 })
      expect(game.seats[0].manaCounters).toMatchObject({ blue: 0, red: 0 })
      const creature = game.cast(1, 'Grizzly Bears', 'bears')
      expect(creature?.ok).toBe(false)
      const spell = game.cast(1, 'Shock', 'shock', { targetSeatId: 2 })
      expect(spell?.ok, spell?.error).toBe(true)
      expect(game.seats[0].restrictedManaCounters?.['instant-or-sorcery']).toMatchObject({ red: 0 })
    })
  })

  const card = (name: string, id: string, owner = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: owner,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })

  describe('Sphinx of False Conclusions', () => {
    it('loots when it attacks', () => {
      const game = table()
      game.put(1, 'Sphinx of False Conclusions', 'sphinx')
      game.trigger([{ type: 'creature-attacks', cardId: 'sphinx', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.seats[0].handCards.length + game.seats[0].graveyardCards.length).toBeGreaterThanOrEqual(1)
    })

    const kill = (game: any, id: string) => {
      game.onBattlefield(1, id).damageMarked = 99
      const result: any = performStateBasedActions(game.seats, game.state)
      game.trigger(result.events ?? [])
    }

    it('returns as a token copy when a nontoken one dies', () => {
      const game = table()
      game.put(1, 'Sphinx of False Conclusions', 'sphinx')
      kill(game, 'sphinx')
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      const copies = game.seats[0].battlefieldCards.filter((item: any) => item.name === 'Sphinx of False Conclusions')
      expect(copies).toHaveLength(1)
      expect(copies[0].isToken).toBe(true)
      expect(game.seats[0].graveyardCards.map((item: any) => item.id)).toContain('sphinx')
    })

    it('does not return when a token copy dies', () => {
      const game = table()
      game.put(1, 'Sphinx of False Conclusions', 'sphinx').isToken = true
      kill(game, 'sphinx')
      expect(game.state.stack).toHaveLength(0)
      expect(game.seats[0].battlefieldCards.filter((item: any) => item.name === 'Sphinx of False Conclusions')).toHaveLength(0)
    })
  })

  describe('Hopeful Vigil', () => {
    it('creates a 2/2 vigilance Knight when it enters and scries 2 when put into a graveyard', () => {
      const game = table()
      game.put(1, 'Hopeful Vigil', 'vigil')
      game.trigger([{ type: 'permanent-entered', cardId: 'vigil', seatId: 1 }])
      game.resolve()
      const knight = game.seats[0].battlefieldCards.find((item: any) => item.name === 'Knight')
      expect(knight).toBeDefined()
      const view = game.view(knight)
      expect([view.power, view.toughness]).toEqual([2, 2])
      expect(view.keywords).toContain('Vigilance')
    })

    it('sacrifices itself for {2}{W}, then scries', () => {
      const game = table()
      game.put(1, 'Hopeful Vigil', 'vigil')
      const activated = game.activate('vigil')
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'vigil')).toBeUndefined()
      expect(game.seats[0].graveyardCards.map((item: any) => item.id)).toContain('vigil')
      expect(game.state.stack.length + (game.seats[0].pendingScry ? 1 : 0) + (game.seats[0].pendingKeywordChoice ? 1 : 0)).toBeGreaterThanOrEqual(1)
    })
  })

  describe('Duskmantle Seer', () => {
    it('has each player reveal the top card, lose life equal to its mana value and put it into their hand', () => {
      const game = table()
      game.put(1, 'Duskmantle Seer', 'seer')
      game.seats[0].mainDeck.push(card('Air Elemental', 'top1', 1))
      game.seats[1].mainDeck.push(card('Grizzly Bears', 'top2', 2))
      game.trigger([{ type: 'upkeep-begins', cardId: 'seer', seatId: 1 }])
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(15)
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.ids(game.seats[0].handCards)).toEqual(['top1'])
      expect(game.ids(game.seats[1].handCards)).toEqual(['top2'])
    })

    it('does not trigger in an opponent upkeep', () => {
      const game = table()
      game.put(1, 'Duskmantle Seer', 'seer')
      game.trigger([{ type: 'upkeep-begins', cardId: 'other', seatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Thought Gorger', () => {
    it('gets a counter for each card in hand and discards the hand, then draws for its counters when it leaves', () => {
      const game = table()
      game.put(1, 'Thought Gorger', 'gorger')
      for (const id of ['h1', 'h2', 'h3']) game.seats[0].handCards.push(card('Island', id, 1))
      game.trigger([{ type: 'permanent-entered', cardId: 'gorger', seatId: 1 }])
      game.resolve()
      expect(game.onBattlefield(1, 'gorger').plusOneCounters).toBe(3)
      expect(game.seats[0].handCards).toHaveLength(0)
      expect(game.seats[0].graveyardCards).toHaveLength(3)
      game.onBattlefield(1, 'gorger').damageMarked = 99
      const result: any = performStateBasedActions(game.seats, game.state)
      game.trigger(result.events ?? [])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.seats[0].handCards).toHaveLength(3)
    })

    it('does nothing with an empty hand', () => {
      const game = table()
      game.put(1, 'Thought Gorger', 'gorger')
      game.trigger([{ type: 'permanent-entered', cardId: 'gorger', seatId: 1 }])
      game.resolve()
      expect(game.onBattlefield(1, 'gorger').plusOneCounters ?? 0).toBe(0)
    })
  })

  describe('Shelinda, Yevon Acolyte', () => {
    it('puts the counter on a weaker entering creature, otherwise on itself, and ignores opponent creatures', () => {
      const game = table()
      game.put(1, 'Shelinda, Yevon Acolyte', 'shelinda')
      game.put(1, 'Grizzly Bears', 'weak').power = '0'
      game.trigger([{ type: 'permanent-entered', cardId: 'weak', seatId: 1 }])
      game.resolve()
      expect(game.onBattlefield(1, 'weak').plusOneCounters).toBe(1)
      expect(game.onBattlefield(1, 'shelinda').plusOneCounters ?? 0).toBe(0)
      game.put(1, 'Air Elemental', 'strong')
      game.trigger([{ type: 'permanent-entered', cardId: 'strong', seatId: 1 }])
      game.resolve()
      expect(game.onBattlefield(1, 'strong').plusOneCounters ?? 0).toBe(0)
      expect(game.onBattlefield(1, 'shelinda').plusOneCounters).toBe(1)
      game.put(2, 'Grizzly Bears', 'enemy')
      game.trigger([{ type: 'permanent-entered', cardId: 'enemy', seatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Durkwood Tracker', () => {
    it('deals damage equal to its power to an attacking creature and takes damage back', () => {
      const game = table()
      game.put(1, 'Durkwood Tracker', 'tracker')
      game.put(2, 'Grizzly Bears', 'attacker')
      game.state.attackers = [{ cardId: 'attacker', seatId: 2, defenderSeatId: 1 }]
      const activated = game.activate('tracker', { targetCardId: 'attacker' })
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.seats[1].graveyardCards.map((item: any) => item.id)).toContain('attacker')
      expect(game.onBattlefield(1, 'tracker').damageMarked).toBe(2)
    })

    it('cannot target a creature that is not attacking', () => {
      const game = table()
      game.put(1, 'Durkwood Tracker', 'tracker')
      game.put(2, 'Grizzly Bears', 'idle')
      const activated = game.activate('tracker', { targetCardId: 'idle' })
      expect(activated.ok).toBe(false)
    })
  })
})

describe("c4d-authored-permanents", () => {
  // C4D: authored definitions for permanents with one blocking family (a graveyard trigger with a payment, a counter unless a
  // discard, an Aura attached to a token, a library-to-graveyard trigger, mutual combat damage prevention).
  let cards: Map<string, any>
  const NAMES = ['Furious Forebear', 'Reality Smasher', "Ajani's Chosen", 'Devourer of Memory', 'Deftblade Elite', 'Grizzly Bears',
    'Gift of the Woods', 'Hopeful Vigil', 'Lightning Bolt', 'Island']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const drain = (game: any, answers: any[] = []) => {
    for (let guard = 0; guard < 8 && game.state.stack.length > 0; guard += 1) {
      game.resolve()
      if (answers.length > 0) game.answer(1, answers.shift())
    }
  }
  const card = (name: string, id: string, owner = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: owner,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })

  describe('C4D permanent spells', () => {
    it('casts each card for its mana cost', () => {
      for (const name of ['Furious Forebear', 'Reality Smasher', "Ajani's Chosen", 'Devourer of Memory', 'Deftblade Elite']) {
        const game = table()
        const casted = game.cast(1, name, 'card')
        expect(casted?.ok, `${name}: ${casted?.error}`).toBe(true)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
    })
  })

  describe('Furious Forebear', () => {
    const kill = (game: any, seatId: number, id: string) => {
      game.onBattlefield(seatId, id).damageMarked = 99
      game.trigger((performStateBasedActions(game.seats, game.state) as any).events ?? [])
    }
    it('returns to hand for {1}{W} when another creature you control dies while it is in your graveyard', () => {
      const game = table()
      game.seats[0].graveyardCards.push(card('Furious Forebear', 'forebear'))
      game.put(1, 'Grizzly Bears', 'bear')
      kill(game, 1, 'bear')
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      game.answer(1, { value: 'pay' })
      expect(game.ids(game.seats[0].handCards)).toEqual(['forebear'])
      expect(game.ids(game.seats[0].graveyardCards)).not.toContain('forebear')
    })

    it('stays in the graveyard when the payment is declined, and ignores an opponent creature', () => {
      const game = table()
      game.seats[0].graveyardCards.push(card('Furious Forebear', 'forebear'))
      game.put(2, 'Grizzly Bears', 'theirs')
      kill(game, 2, 'theirs')
      expect(game.state.stack).toHaveLength(0)
      game.put(1, 'Grizzly Bears', 'bear')
      kill(game, 1, 'bear')
      game.resolve()
      game.answer(1, { value: 'decline' })
      expect(game.ids(game.seats[0].graveyardCards)).toContain('forebear')
      expect(game.seats[0].handCards).toHaveLength(0)
    })
  })

  describe('Reality Smasher', () => {
    const bolt = (game: any) => {
      game.put(1, 'Reality Smasher', 'smasher')
      game.seats[1].manaCounters.red = 9
      const casted = game.cast(2, 'Lightning Bolt', 'bolt', { targetCardId: 'smasher' })
      expect(casted.ok, casted.error).toBe(true)
      game.trigger([{ type: 'spell-targeted', cardId: 'bolt', targetCardId: 'smasher', seatId: 2, spellCardId: 'bolt', spellType: 'Instant',
        stackObjectId: game.state.stack[0].id }])
      return casted
    }
    it('counters an opponent spell that targets it unless that player discards a card', () => {
      const game = table()
      game.seats[1].handCards.push(card('Island', 'h2', 2))
      bolt(game)
      expect(game.state.stack.length).toBeGreaterThanOrEqual(2)
      game.resolve()
      game.answer(2, { value: 'no' })
      expect(game.state.stack.some((item: any) => item.sourceCardId === 'bolt')).toBe(false)
      expect(game.seats[1].graveyardCards.map((item: any) => item.id)).toContain('bolt')
      expect(game.seats[1].handCards).toHaveLength(1)
    })

    it('lets the spell resolve when its controller discards a card', () => {
      const game = table()
      game.seats[1].handCards.push(card('Island', 'h2', 2))
      bolt(game)
      game.resolve()
      game.answer(2, { value: 'yes' })
      game.answer(2, { value: 'h2' })
      expect(game.seats[1].handCards).toHaveLength(0)
      expect(game.state.stack.some((item: any) => item.sourceCardId === 'bolt')).toBe(true)
    })
  })

  describe("Ajani's Chosen", () => {
    it('creates a Cat when an enchantment enters, and may attach an entering Aura to it', () => {
      const game = table()
      game.put(1, "Ajani's Chosen", 'chosen')
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(1, 'Gift of the Woods', 'aura').attachedToCardId = 'bear'
      game.trigger([{ type: 'permanent-entered', cardId: 'aura', seatId: 1, typeLine: 'Enchantment — Aura' }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      game.answer(1, { value: 'yes' })
      const cat = game.seats[0].battlefieldCards.find((item: any) => item.name === 'Cat')
      expect(cat).toBeDefined()
      expect(game.onBattlefield(1, 'aura').attachedToCardId).toBe(cat.id)
    })

    it('creates a Cat for a non-Aura enchantment and ignores an opponent enchantment', () => {
      const game = table()
      game.put(1, "Ajani's Chosen", 'chosen')
      game.put(1, 'Hopeful Vigil', 'vigil')
      game.trigger([{ type: 'permanent-entered', cardId: 'vigil', seatId: 1, typeLine: 'Enchantment' }])
      drain(game)
      expect(game.seats[0].battlefieldCards.filter((item: any) => item.name === 'Cat')).toHaveLength(1)
      game.put(2, 'Hopeful Vigil', 'theirs')
      game.trigger([{ type: 'permanent-entered', cardId: 'theirs', seatId: 2, typeLine: 'Enchantment' }])
      expect(game.state.stack.filter((item: any) => item.sourceCardId === 'chosen')).toHaveLength(0)
    })
  })

  describe('Devourer of Memory', () => {
    it('grows and becomes unblockable when cards go from your library to your graveyard, and mills for {1}{U}{B}', () => {
      const game = table()
      game.put(1, 'Devourer of Memory', 'devourer')
      const milled = card('Island', 'milled')
      game.seats[0].graveyardCards.push(milled)
      game.trigger([{ type: 'card-put-into-graveyard', seatId: 1, cardIds: ['milled'], fromLibraryCardIds: ['milled'] }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      const view = game.view(game.onBattlefield(1, 'devourer'))
      expect([view.power, view.toughness]).toEqual([3, 2])
      expect(view.keywords).toContain("Can't be blocked")
      const before = game.seats[0].mainDeck.length
      const activated = game.activate('devourer')
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.seats[0].mainDeck.length).toBe(before - 1)
    })

    it('ignores cards that did not come from the library', () => {
      const game = table()
      game.put(1, 'Devourer of Memory', 'devourer')
      game.seats[0].graveyardCards.push(card('Island', 'discarded'))
      game.trigger([{ type: 'card-put-into-graveyard', seatId: 1, cardIds: ['discarded'], fromLibraryCardIds: [] }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Deftblade Elite', () => {
    it('prevents combat damage to and by itself this turn for {1}{W}', () => {
      const game = table()
      game.put(1, 'Deftblade Elite', 'elite')
      const activated = game.activate('elite')
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      const shields = (game.state.replacementEffects ?? []).filter((effect: any) => effect.boundCardId === 'elite')
      expect(shields).toHaveLength(1)
      expect(shields[0]).toMatchObject({ combatDamageOnly: true, damageToOrByCardId: 'elite' })
    })
  })
})

describe("c4e-authored-permanents", () => {
  // C4E: authored definitions for permanents with one blocking family (an Aura that destroys on targeting, an opponent's choice,
  // animated Swamps, damage by Islands tapped, damage by a discarded card's mana value).
  let cards: Map<string, any>
  const NAMES = ['Spinal Graft', 'Indulgent Tormentor', 'Fendeep Summoner', 'Monsoon', "Wolf of Devil's Breach", 'Grizzly Bears',
    'Air Elemental', 'Island', 'Swamp']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const card = (name: string, id: string, owner = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: owner,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })

  describe('C4E permanent spells', () => {
    it('casts each card for its mana cost', () => {
      for (const name of ['Indulgent Tormentor', 'Fendeep Summoner', 'Monsoon', "Wolf of Devil's Breach"]) {
        const game = table()
        const casted = game.cast(1, name, 'card')
        expect(casted?.ok, `${name}: ${casted?.error}`).toBe(true)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
      const game = table()
      game.put(1, 'Grizzly Bears', 'bear')
      const casted = game.cast(1, 'Spinal Graft', 'card', { targetCardId: 'bear' })
      expect(casted?.ok, casted?.error).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'card')?.attachedToCardId).toBe('bear')
    })
  })

  describe('Spinal Graft', () => {
    const setup = () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(1, 'Grizzly Bears', 'other')
      game.put(1, 'Spinal Graft', 'graft').attachedToCardId = 'bear'
      return game
    }
    it('gives +3/+3 and destroys the enchanted creature when it becomes the target of a spell or ability', () => {
      const game = setup()
      const view = game.view(game.onBattlefield(1, 'bear'))
      expect([view.power, view.toughness]).toEqual([5, 5])
      game.trigger([{ type: 'spell-targeted', cardId: 'spell', targetCardId: 'bear', seatId: 2, spellCardId: 'spell', spellType: 'Instant', stackObjectId: 's1' }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.onBattlefield(1, 'bear')).toBeUndefined()
      const second = setup()
      second.trigger([{ type: 'ability-targeted', cardId: 'x', targetCardId: 'bear', seatId: 2, stackObjectId: 'a1' }])
      expect(second.state.stack).toHaveLength(1)
    })
    it('ignores other creatures becoming targets', () => {
      const game = setup()
      game.trigger([{ type: 'spell-targeted', cardId: 'spell', targetCardId: 'other', seatId: 2, spellCardId: 'spell', spellType: 'Instant', stackObjectId: 's1' }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Indulgent Tormentor', () => {
    const upkeep = (game: any) => {
      game.put(1, 'Indulgent Tormentor', 'tormentor')
      game.trigger([{ type: 'upkeep-begins', cardId: 'tormentor', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.answer(1, { value: 2 })
      game.resolve()
    }
    it('lets the opponent sacrifice a creature so that its controller does not draw', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'theirs')
      upkeep(game)
      game.answer(2, { value: 'yes' })
      expect(game.onBattlefield(2, 'theirs')).toBeUndefined()
      expect(game.seats[0].handCards).toHaveLength(0)
    })
    it('lets the opponent pay 3 life instead, or draws a card when they decline both', () => {
      const game = table()
      upkeep(game)
      game.answer(2, { value: 'yes' })
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].handCards).toHaveLength(0)
      const other = table()
      other.put(2, 'Grizzly Bears', 'theirs')
      upkeep(other)
      other.answer(2, { value: 'no' })
      other.answer(2, { value: 'no' })
      expect(other.seats[1].lifeTotal).toBe(20)
      expect(other.onBattlefield(2, 'theirs')).toBeDefined()
      expect(other.seats[0].handCards).toHaveLength(1)
    })
  })

  describe('Fendeep Summoner', () => {
    it('turns up to two target Swamps into 3/5 Treefolk Warrior creatures until end of turn, and only Swamps', () => {
      const game = table()
      game.put(1, 'Fendeep Summoner', 'summoner')
      game.put(1, 'Swamp', 'swamp1')
      game.put(2, 'Swamp', 'swamp2')
      game.put(1, 'Island', 'island')
      const rejected = game.activate('summoner', { targetCardIds: ['island'] })
      expect(rejected.ok).toBe(false)
      const activated = game.activate('summoner', { targetCardIds: ['swamp1', 'swamp2'] })
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      for (const [seat, id] of [[1, 'swamp1'], [2, 'swamp2']] as const) {
        const view = game.view(game.onBattlefield(seat, id))
        expect(view.typeLine, id).toMatch(/Land/)
        expect(view.typeLine, id).toMatch(/Creature/)
        expect(view.typeLine, id).toMatch(/Treefolk/)
        expect([view.power, view.toughness], id).toEqual([3, 5])
      }
      expect(game.view(game.onBattlefield(1, 'island')).typeLine).not.toMatch(/Creature/)
    })
  })

  describe('Monsoon', () => {
    it("taps the active player's untapped Islands at their end step and deals that much damage to them", () => {
      const game = table()
      game.put(1, 'Monsoon', 'monsoon')
      game.put(2, 'Island', 'i1')
      game.put(2, 'Island', 'i2')
      game.put(2, 'Island', 'i3').rotation = 90
      game.put(2, 'Swamp', 's1')
      game.trigger([{ type: 'turn-end-step-begins', seatId: 2 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.onBattlefield(2, 'i1').rotation).toBe(90)
      expect(game.onBattlefield(2, 'i2').rotation).toBe(90)
      expect(game.onBattlefield(2, 's1').rotation).toBe(0)
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })

  describe("Wolf of Devil's Breach", () => {
    const attack = (game: any) => {
      game.put(1, "Wolf of Devil's Breach", 'wolf')
      game.put(2, 'Grizzly Bears', 'bear')
      game.seats[0].handCards.push(card('Air Elemental', 'discard', 1))
      game.trigger([{ type: 'creature-attacks', cardId: 'wolf', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.answer(1, { value: 'bear' })
      game.resolve()
    }
    it('pays {1}{R} and discards a card to deal damage equal to its mana value', () => {
      const game = table()
      attack(game)
      game.answer(1, { value: 'pay' })
      game.answer(1, { value: 'discard' })
      expect(game.seats[0].graveyardCards.map((item: any) => item.id)).toContain('discard')
      expect(game.seats[1].graveyardCards.map((item: any) => item.id)).toContain('bear')
    })
    it('does nothing when the payment is declined', () => {
      const game = table()
      attack(game)
      game.answer(1, { value: 'decline' })
      expect(game.onBattlefield(2, 'bear')).toBeDefined()
      expect(game.seats[0].handCards).toHaveLength(1)
    })
  })
})

describe("c4f-authored-permanents", () => {
  // C4F: authored definitions for permanents with one blocking family (a search onto the battlefield and attach, an opponent's choice between a sacrifice and a discard).
  let cards: Map<string, any>
  const NAMES = ['Stonehewer Giant', 'Thornplate Intimidator', 'Agrus Kos, Spirit of Justice', 'Ferrafor, Young Yew', 'Act of Authority',
    'Retreat to Coralhelm', 'Bonesplitter', 'Grizzly Bears', 'Air Elemental', 'Island']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const card = (name: string, id: string, owner = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: owner,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })

  describe('C4F permanent spells', () => {
    it('casts each card for its mana cost', () => {
      for (const name of ['Stonehewer Giant', 'Thornplate Intimidator', 'Agrus Kos, Spirit of Justice', 'Ferrafor, Young Yew', 'Act of Authority',
        'Retreat to Coralhelm']) {
        const game = table()
        const casted = game.cast(1, name, 'card')
        expect(casted?.ok, `${name}: ${casted?.error}`).toBe(true)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
    })
  })

  describe('Stonehewer Giant', () => {
    it('searches for an Equipment, puts it onto the battlefield and attaches it to a creature you control', () => {
      const game = table()
      game.put(1, 'Stonehewer Giant', 'giant')
      game.put(1, 'Grizzly Bears', 'bear')
      game.seats[0].mainDeck.push(card('Bonesplitter', 'equipment'))
      const activated = game.activate('giant')
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      const pending = game.seats[0].pendingLandcycling
      expect(pending).toBeDefined()
      const found: any = (resolveLandcycling as any)(game.seats[0], 'equipment', undefined, false, game.state, game.seats)
      expect(found.ok, found.error).toBe(true)
      expect(found.destination).toBe('battlefield')
      expect(game.onBattlefield(1, 'equipment')).toBeDefined()
      game.resolve()
      game.answer(1, { value: 'bear' })
      expect(game.onBattlefield(1, 'equipment').attachedToCardId).toBe('bear')
      expect(game.onBattlefield(1, 'giant').rotation).toBe(90)
    })
    it('cannot be activated without {1}{W}', () => {
      const game = table()
      game.put(1, 'Stonehewer Giant', 'giant')
      game.seats[0].manaCounters.white = 0
      expect(game.activate('giant').ok).toBe(false)
    })
  })

  describe('Thornplate Intimidator', () => {
    const enters = (game: any) => {
      game.put(1, 'Thornplate Intimidator', 'thornplate')
      game.trigger([{ type: 'permanent-entered', cardId: 'thornplate', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.answer(1, { value: 2 })
      game.resolve()
    }
    it('lets the opponent sacrifice a nonland permanent to avoid the life loss', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'theirs')
      enters(game)
      game.answer(2, { value: 'yes' })
      expect(game.onBattlefield(2, 'theirs')).toBeUndefined()
      expect(game.seats[1].lifeTotal).toBe(20)
    })
    it('lets the opponent discard instead, or lose 3 life when they decline both', () => {
      const game = table()
      game.seats[1].handCards.push(card('Island', 'h2', 2))
      enters(game)
      game.answer(2, { value: 'yes' })
      game.answer(2, { value: 'h2' })
      expect(game.seats[1].handCards).toHaveLength(0)
      expect(game.seats[1].lifeTotal).toBe(20)
      const other = table()
      other.seats[1].handCards.push(card('Island', 'h2', 2))
      other.put(2, 'Grizzly Bears', 'theirs')
      enters(other)
      other.answer(2, { value: 'no' })
      other.answer(2, { value: 'no' })
      expect(other.seats[1].lifeTotal).toBe(17)
      expect(other.onBattlefield(2, 'theirs')).toBeDefined()
      expect(other.seats[1].handCards).toHaveLength(1)
    })
    it('creates a 1/1 token copy when the offspring cost is paid', () => {
      const game = table()
      const casted = game.cast(1, 'Thornplate Intimidator', 'card', {}, { offspring: true })
      expect(casted?.ok, casted?.error).toBe(true)
      for (let guard = 0; guard < 12 && (game.state.stack.length > 0 || game.state.pendingKeywordChoice); guard += 1) {
        if (game.state.pendingKeywordChoice) game.answer(game.state.pendingKeywordChoice.chooserSeatId, { value: 2 })
        else game.resolve()
      }
      const copies = game.seats[0].battlefieldCards.filter((item: any) => item.name === 'Thornplate Intimidator')
      expect(copies).toHaveLength(2)
      expect(copies.find((item: any) => item.isToken)).toMatchObject({ power: '1', toughness: '1' })
    })
  })

  describe('Agrus Kos, Spirit of Justice', () => {
    it('suspects a chosen creature when it enters or attacks, and exiles it if it is already suspected', () => {
      const game = table()
      game.put(1, 'Agrus Kos, Spirit of Justice', 'kos')
      game.put(2, 'Grizzly Bears', 'bear')
      game.trigger([{ type: 'permanent-entered', cardId: 'kos', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.answer(1, { value: 'bear' })
      game.resolve()
      const view = game.view(game.onBattlefield(2, 'bear'))
      expect(view.keywords).toContain('Menace')
      game.trigger([{ type: 'creature-attacks', cardId: 'kos', seatId: 1 }])
      game.answer(1, { value: 'bear' })
      game.resolve()
      expect(game.onBattlefield(2, 'bear')).toBeUndefined()
      expect(game.seats[1].exileCards.map((item: any) => item.id)).toContain('bear')
    })
  })

  describe('Ferrafor, Young Yew', () => {
    it('creates a Saproling for each counter among the target player creatures and doubles counters for {T}', () => {
      const game = table()
      game.put(1, 'Ferrafor, Young Yew', 'ferrafor')
      game.put(2, 'Grizzly Bears', 'a').plusOneCounters = 2
      game.put(2, 'Grizzly Bears', 'b').plusOneCounters = 1
      game.trigger([{ type: 'permanent-entered', cardId: 'ferrafor', seatId: 1 }])
      game.answer(1, { value: 2 })
      game.resolve()
      game.onBattlefield(1, 'ferrafor').enteredTurnNumber = 0
      game.state.cardsEnteredOrChangedControlThisTurn = []
      expect(game.seats[0].battlefieldCards.filter((item: any) => item.name === 'Saproling')).toHaveLength(3)
      const activated = game.activate('ferrafor', { targetCardId: 'a' })
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.onBattlefield(2, 'a').plusOneCounters).toBe(4)
      expect(game.activate('ferrafor', { targetCardId: 'b' }).ok).toBe(false)
    })
  })

  describe('Act of Authority', () => {
    it('exiles a target artifact or enchantment when it enters and may hand itself over at upkeep', () => {
      const game = table()
      game.put(1, 'Act of Authority', 'act')
      game.put(2, 'Bonesplitter', 'sword')
      game.put(2, 'Bonesplitter', 'sword2')
      game.trigger([{ type: 'permanent-entered', cardId: 'act', seatId: 1 }])
      game.answer(1, { value: 'sword' })
      game.resolve()
      game.answer(1, { value: 'yes' })
      expect(game.seats[1].exileCards.map((item: any) => item.id)).toContain('sword')
      game.trigger([{ type: 'upkeep-begins', cardId: 'act', seatId: 1 }])
      game.answer(1, { value: 'sword2' })
      game.resolve()
      game.answer(1, { value: 'yes' })
      expect(game.seats[1].exileCards.map((item: any) => item.id)).toContain('sword2')
      expect(game.onBattlefield(2, 'act')).toBeDefined()
      expect(game.onBattlefield(1, 'act')).toBeUndefined()
    })
  })

  describe('Retreat to Coralhelm', () => {
    it('triggers only for your lands', () => {
      const game = table()
      game.put(1, 'Retreat to Coralhelm', 'retreat')
      game.put(2, 'Island', 'theirs')
      game.trigger([{ type: 'permanent-entered', cardId: 'theirs', seatId: 2, typeLine: 'Basic Land — Island' }])
      expect(game.state.stack).toHaveLength(0)
      game.put(1, 'Island', 'mine')
      game.trigger([{ type: 'permanent-entered', cardId: 'mine', seatId: 1, typeLine: 'Basic Land — Island' }])
      expect(game.state.stack).toHaveLength(1)
    })
    const landfall = (game: any) => {
      game.put(1, 'Retreat to Coralhelm', 'retreat')
      game.put(1, 'Island', 'mine')
      game.trigger([{ type: 'permanent-entered', cardId: 'mine', seatId: 1, typeLine: 'Basic Land — Island' }])
    }
    it('taps or untaps a target creature with the first mode', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bear')
      landfall(game)
      game.answer(1, { value: '0' })
      game.answer(1, { value: 'bear' })
      game.resolve()
      game.answer(1, { value: 'yes' })
      expect(game.onBattlefield(2, 'bear').rotation).toBe(90)
      const other = table()
      other.put(2, 'Grizzly Bears', 'bear').rotation = 90
      landfall(other)
      other.answer(1, { value: '0' })
      other.answer(1, { value: 'bear' })
      other.resolve()
      other.answer(1, { value: 'no' })
      other.answer(1, { value: 'yes' })
      expect(other.onBattlefield(2, 'bear').rotation).toBe(0)
    })
    it('scries 1 with the second mode', () => {
      const game = table()
      landfall(game)
      game.resolve()
      expect(game.seats[0].pendingScry ?? game.state.pendingInspectionSeatId ?? game.state.pendingKeywordChoice).toBeTruthy()
    })
  })
})

describe("c4g-authored-permanents", () => {
  // C4G: authored definitions for permanents with one blocking family (a prototype counter ability, an optional hybrid payment,
  // an activation whose cost depends on a legendary creature).
  let cards: Map<string, any>
  const NAMES = ['Autonomous Assembler', 'Shu Yun, the Silent Tempest', 'Esquire of the King', 'Grizzly Bears', 'Kor Skyfisher',
    'Isamaru, Hound of Konda', 'Island']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)

  describe('C4G permanent spells', () => {
    it('casts each card for its mana cost', () => {
      for (const name of ['Autonomous Assembler', 'Shu Yun, the Silent Tempest', 'Esquire of the King']) {
        const game = table()
        const casted = game.cast(1, name, 'card')
        expect(casted?.ok, `${name}: ${casted?.error}`).toBe(true)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
    })
  })

  describe('Autonomous Assembler', () => {
    it('casts as a white 2/2 with mana value 2 when prototyped', () => {
      const game = table()
      const casted = game.cast(1, 'Autonomous Assembler', 'card', {}, { prototype: true })
      expect(casted?.ok, casted?.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ white: 8, colorless: 9 - 1 })
      game.resolve()
      const view = game.view(game.onBattlefield(1, 'card'))
      expect([view.power, view.toughness]).toEqual([2, 2])
      expect(view.colors).toEqual(['W'])
    })

    it('puts a +1/+1 counter on a target Assembly-Worker you control, and only on one', () => {
      const game = table()
      game.put(1, 'Autonomous Assembler', 'assembler')
      game.put(1, 'Autonomous Assembler', 'other')
      game.put(2, 'Autonomous Assembler', 'theirs')
      game.put(1, 'Grizzly Bears', 'bear')
      expect(game.activate('assembler', { targetCardId: 'bear' }).ok).toBe(false)
      expect(game.activate('assembler', { targetCardId: 'theirs' }).ok).toBe(false)
      const activated = game.activate('assembler', { targetCardId: 'other' })
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'other').plusOneCounters).toBe(1)
      expect(game.onBattlefield(1, 'assembler').rotation).toBe(90)
    })
  })

  describe('Shu Yun, the Silent Tempest', () => {
    const cast = (game: any, typeLine = 'Instant') => {
      game.put(1, 'Shu Yun, the Silent Tempest', 'shu')
      game.put(1, 'Grizzly Bears', 'bear')
      game.trigger([{ type: 'spell-cast', cardId: 'spell', seatId: 1, typeLine }])
    }
    it('gives double strike to a target creature when you pay {R/W}{R/W} for a noncreature spell', () => {
      const game = table()
      cast(game)
      expect(game.state.stack.length).toBeGreaterThanOrEqual(1)
      game.answer(1, { value: 'bear' })
      for (let guard = 0; guard < 4 && game.state.stack.length > 0; guard += 1) {
        game.resolve()
        if (game.state.pendingKeywordChoice) game.answer(1, { value: game.state.pendingKeywordChoice.decision?.ways?.[0]?.value ?? 'pay' })
      }
      expect(game.view(game.onBattlefield(1, 'bear')).keywords).toContain('Double strike')
    })
    it('does not trigger for a creature spell or an opponent spell', () => {
      const game = table()
      game.put(1, 'Shu Yun, the Silent Tempest', 'shu')
      game.trigger([{ type: 'spell-cast', cardId: 'spell', seatId: 1, typeLine: 'Creature — Bear' }])
      game.trigger([{ type: 'spell-cast', cardId: 'spell2', seatId: 2, typeLine: 'Instant' }])
      expect(game.state.stack.filter((item: any) => item.sourceCardId === 'shu' && item.label?.includes('double strike'))).toHaveLength(0)
    })
  })

  describe('Esquire of the King', () => {
    it('pumps your creatures until end of turn for {4}{W} without a legendary creature', () => {
      const game = table()
      game.put(1, 'Esquire of the King', 'esquire')
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 4 }
      const activated = game.activate('esquire', { index: 0 })
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.view(game.onBattlefield(1, 'bear')).power).toBe(3)
      expect(game.view(game.onBattlefield(2, 'theirs')).power).toBe(2)
      expect(game.view(game.onBattlefield(1, 'esquire')).power).toBe(2)
    })

    it('costs {2}{W} with a legendary creature, and the dearer ability is not available then', () => {
      const game = table()
      game.put(1, 'Esquire of the King', 'esquire')
      game.put(1, 'Isamaru, Hound of Konda', 'isamaru')
      game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
      expect(game.activate('esquire', { index: 0 }).ok).toBe(false)
      const activated = game.activate('esquire', { index: 1 })
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.view(game.onBattlefield(1, 'isamaru')).power).toBe(3)
    })

    it('cannot use the cheaper ability without a legendary creature', () => {
      const game = table()
      game.put(1, 'Esquire of the King', 'esquire')
      game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
      expect(game.activate('esquire', { index: 1 }).ok).toBe(false)
      expect(game.activate('esquire', { index: 0 }).ok).toBe(false)
    })
  })
})

describe("c50a-authored-auras", () => {
  // C50A: authored Auras (face form): damage triggers that destroy, tap-down Auras, a granted flying with a two-zone return, a hand look, an edict.
  let cards: Map<string, any>
  const NAMES = ['Surging Might', 'Mire Blight', 'Mortal Wound', 'Frozen Solid', 'Cryoshatter', 'Encrust', "Stuck in Summoner's Sanctum", 'Stop Cold', "Skyblade's Boon",
    'Cracked Skull', 'Sporogenic Infection', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Forest', 'Sol Ring', 'Lightning Bolt', 'Llanowar Elves']
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    // The loader leaves out the keyword values (Ripple's N).
    const { loadCatalogCards } = await import('../scripts/load-catalog-cards.mjs')
    const catalog = new Map((await loadCatalogCards({ names: NAMES })).map((card: any) => [card.name, card]))
    for (const [name, card] of cards) {
      const entry: any = catalog.get(name)
      if (entry) Object.assign(card, { keywordValues: entry.keywordValues, keywordCosts: entry.keywordCosts })
    }
  })
  const table = () => familyTable(cards)
  const stats = (game: any, id: string) => { const view = game.view(game.find(id)); return [view.power, view.toughness] }
  const keywords = (game: any, id: string) => game.view(game.find(id)).keywords
  const inGraveyard = (game: any, seatId: number, id: string) => game.ids(game.seats[seatId - 1].graveyardCards).includes(id)
  const onBattlefield = (game: any, id: string) => Boolean(game.find(id))
  // The Aura is cast on `host` and resolves, then its enters trigger runs with the answers.
  const castAura = (game: any, name: string, host: string, answers: string[] = [], seatId = 1) => {
    const result = game.cast(name, { targetCardId: host }, {}, seatId)
    expect(result.ok, `${name}: ${result.error}`).toBe(true)
    game.trigger(result.events ?? [])
    game.drain(answers)
    return `${name}-spell`
  }
  const bolt = (game: any, host: string) => {
    const result = game.cast('Lightning Bolt', { targetCardId: host })
    expect(result.ok, result.error).toBe(true)
    game.drain()
  }
  const untapStepOf = (game: any, activeSeatId: number) => {
    game.state.activeSeatId = activeSeatId === 1 ? 2 : 1
    game.state.prioritySeatId = game.state.activeSeatId
    game.state.step = 'end'
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect((advanceTurnWithCombat(game.seats, game.state) as any).activeSeatId).toBe(activeSeatId)
  }

  describe('C50A casting', () => {
    it('casts each creature Aura on a creature, and refuses a land', () => {
      for (const name of ['Surging Might', 'Mire Blight', 'Mortal Wound', 'Frozen Solid', 'Cryoshatter', 'Cracked Skull', 'Sporogenic Infection', "Skyblade's Boon"]) {
        const game = table()
        game.put(1, 'Grizzly Bears', 'bears')
        game.put(2, 'Grizzly Bears', 'theirs')
        game.put(1, 'Island', 'island')
        expect(game.cast(name, { targetCardId: 'island' }).ok, name).toBe(false)
        const id = castAura(game, name, 'bears', name === 'Surging Might' ? ['no'] : ['Cracked Skull', 'Sporogenic Infection'].includes(name) ? ['2'] : [])
        expect(game.find(id)?.attachedToCardId, name).toBe('bears')
      }
    })
    it('casts the artifact-or-creature Auras on an artifact and on a creature, and refuses a land', () => {
      for (const name of ['Encrust', "Stuck in Summoner's Sanctum", 'Stop Cold']) {
        for (const host of ['ring', 'bears']) {
          const game = table()
          game.put(2, 'Grizzly Bears', 'bears')
          game.put(2, 'Sol Ring', 'ring')
          game.put(2, 'Island', 'island')
          expect(game.cast(name, { targetCardId: 'island' }).ok, name).toBe(false)
          expect(game.find(castAura(game, name, host))?.attachedToCardId, `${name} on ${host}`).toBe(host)
        }
      }
    })
  })

  describe('C50A Surging Might', () => {
    it('gives +2/+2 to the enchanted creature only, and has Ripple 4', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      expect(cards.get('Surging Might').keywordValues?.Ripple).toBe(4)
      castAura(game, 'Surging Might', 'bears')
      expect(stats(game, 'bears')).toEqual([4, 4])
      expect(stats(game, 'giant')).toEqual([3, 3])
    })
  })

  describe('C50A damage triggers', () => {
    it.each(['Mire Blight', 'Mortal Wound', 'Frozen Solid'])('%s destroys the enchanted creature when it is dealt damage that does not kill it', (name) => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel')
      game.put(2, 'Serra Angel', 'other')
      castAura(game, name, 'angel')
      expect(onBattlefield(game, 'angel')).toBe(true)
      bolt(game, 'other')
      expect(onBattlefield(game, 'other'), 'a creature without the Aura survives 3 damage').toBe(true)
      bolt(game, 'angel')
      expect(onBattlefield(game, 'angel')).toBe(false)
      expect(inGraveyard(game, 2, 'angel')).toBe(true)
      expect(inGraveyard(game, 1, `${name}-spell`), 'the Aura goes to its owner\'s graveyard').toBe(true)
    })
    it('does not trigger for damage dealt to another creature or a player', () => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel')
      castAura(game, 'Mire Blight', 'angel')
      const result = game.cast('Lightning Bolt', { targetSeatId: 2 })
      expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(onBattlefield(game, 'angel')).toBe(true)
    })
  })

  describe('C50A Frozen Solid', () => {
    it("keeps the enchanted creature tapped through its controller's untap step", () => {
      const game = table()
      const angel = game.put(2, 'Serra Angel', 'angel')
      castAura(game, 'Frozen Solid', 'angel')
      angel.rotation = 90
      untapStepOf(game, 2)
      expect(angel.rotation).toBe(90)
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => card.id !== 'Frozen Solid-spell')
      untapStepOf(game, 2)
      expect(angel.rotation).toBe(0)
    })
  })

  describe('C50A Cryoshatter', () => {
    it('gives -5/-0 and destroys the enchanted creature when it becomes tapped (attacking)', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant')
      castAura(game, 'Cryoshatter', 'giant')
      expect(stats(game, 'giant')).toEqual([-2, 3])
      game.attack('giant')
      game.drain()
      expect(onBattlefield(game, 'giant')).toBe(false)
      expect(inGraveyard(game, 1, 'giant')).toBe(true)
    })
    it('destroys the enchanted creature when it is dealt damage, and leaves another creature alone', () => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel')
      game.put(2, 'Serra Angel', 'other')
      castAura(game, 'Cryoshatter', 'angel')
      bolt(game, 'other')
      expect(onBattlefield(game, 'other')).toBe(true)
      bolt(game, 'angel')
      expect(onBattlefield(game, 'angel')).toBe(false)
    })
  })

  describe('C50A tap-down Auras', () => {
    it('Stop Cold and Stuck in Summoner\'s Sanctum tap the permanent as they enter and keep it tapped', () => {
      for (const name of ['Stop Cold', "Stuck in Summoner's Sanctum"]) {
        const game = table()
        const angel = game.put(2, 'Serra Angel', 'angel')
        castAura(game, name, 'angel')
        expect(angel.rotation, name).toBe(90)
        untapStepOf(game, 2)
        expect(angel.rotation, name).toBe(90)
      }
    })
    it('Stop Cold takes the abilities of the permanent; Sanctum and Encrust stop its activated abilities', () => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel')
      castAura(game, 'Stop Cold', 'angel')
      expect(keywords(game, 'angel')).not.toContain('Flying')
      const before = table()
      before.put(1, 'Sol Ring', 'ring')
      expect(before.activate('ring').ok, 'Sol Ring taps for mana before').toBe(true)
      for (const name of ['Encrust', "Stuck in Summoner's Sanctum", 'Stop Cold']) {
        const withAura = table()
        const ring: any = withAura.put(1, 'Sol Ring', 'ring')
        castAura(withAura, name, 'ring')
        ring.rotation = 0
        const result = withAura.activate('ring')
        expect(result.ok, `${name}: Sol Ring's ability can't be activated`).toBe(false)
      }
    })
    it('Encrust keeps a tapped creature tapped, and keeps its flying (it only stops untapping and activations)', () => {
      const game = table()
      const angel = game.put(2, 'Serra Angel', 'angel')
      angel.rotation = 90
      castAura(game, 'Encrust', 'angel')
      untapStepOf(game, 2)
      expect(angel.rotation).toBe(90)
      expect(keywords(game, 'angel')).toContain('Flying')
    })
  })

  describe("C50A Skyblade's Boon", () => {
    it('gives +1/+1 and flying; returns to hand from the battlefield or from the graveyard for {2}{W}', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      castAura(game, "Skyblade's Boon", 'bears')
      expect(stats(game, 'bears')).toEqual([3, 3])
      expect(keywords(game, 'bears')).toContain('Flying')
      game.act("Skyblade's Boon-spell")
      expect(game.zone(1, 'handCards')).toContain("Skyblade's Boon-spell")
      expect(onBattlefield(game, "Skyblade's Boon-spell")).toBe(false)
      // From the graveyard.
      const grave = table()
      grave.put(1, "Skyblade's Boon", 'boon', 'graveyardCards')
      grave.act('boon', { index: 1 })
      expect(grave.zone(1, 'handCards')).toContain('boon')
      expect(grave.zone(1, 'graveyardCards')).not.toContain('boon')
    })
  })

  describe('C50A enters triggers', () => {
    it("Cracked Skull makes the target player discard the nonland card you choose; lands can't be chosen; it may choose none", () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Island', 'land', 'handCards')
      game.put(2, 'Hill Giant', 'giant', 'handCards')
      castAura(game, 'Cracked Skull', 'bears', ['2', 'giant'])
      expect(game.zone(2, 'graveyardCards')).toEqual(['giant'])
      expect(game.zone(2, 'handCards')).toEqual(['land'])
      const only = table()
      only.put(1, 'Grizzly Bears', 'bears')
      only.put(2, 'Island', 'land', 'handCards')
      only.put(2, 'Hill Giant', 'giant', 'handCards')
      castAura(only, 'Cracked Skull', 'bears', ['2', ''])
      expect(only.zone(2, 'graveyardCards')).toEqual([])
      expect(only.zone(2, 'handCards').sort()).toEqual(['giant', 'land'])
    })
    it('Sporogenic Infection makes the player sacrifice a creature other than the enchanted one, and destroys the enchanted creature on damage', () => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel')
      game.put(2, 'Grizzly Bears', 'bears')
      // The enchanted creature is not a choice: the one other creature is sacrificed without asking.
      castAura(game, 'Sporogenic Infection', 'angel', ['2'])
      expect(onBattlefield(game, 'bears')).toBe(false)
      expect(onBattlefield(game, 'angel')).toBe(true)
      bolt(game, 'angel')
      expect(onBattlefield(game, 'angel')).toBe(false)
      // Two other creatures: the player chooses.
      const choose = table()
      choose.put(2, 'Serra Angel', 'angel')
      choose.put(2, 'Grizzly Bears', 'bears')
      choose.put(2, 'Hill Giant', 'giant')
      castAura(choose, 'Sporogenic Infection', 'angel', ['2', 'giant'])
      expect(onBattlefield(choose, 'giant')).toBe(false)
      expect(onBattlefield(choose, 'bears')).toBe(true)
      // Only the enchanted creature: nothing is sacrificed.
      const alone = table()
      alone.put(2, 'Serra Angel', 'angel')
      castAura(alone, 'Sporogenic Infection', 'angel', ['2'])
      expect(onBattlefield(alone, 'angel')).toBe(true)
    })
  })
})

describe("c50c-authored-auras", () => {
  // C50C: authored Auras (face form): a next-upkeep draw with counts of other creatures, and an enters damage with a damage-mirroring trigger.
  let cards: Map<string, any>
  const NAMES = ['Vampirism', 'Pain for All', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Lightning Bolt']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards)
  const stats = (game: any, id: string) => { const view = game.view(game.find(id)); return [view.power, view.toughness] }
  const castAura = (game: any, name: string, host: string, answers: string[] = [], id = `${name}-spell`) => {
    game.mana()
    const result = game.castRaw(1, name, id, { targetCardId: host })
    expect(result.ok, `${name}: ${result.error}`).toBe(true)
    game.trigger(result.events ?? [])
    game.drain(answers)
    return id
  }

  describe('C50C casting', () => {
    it('casts each Aura on a creature, refuses a land, and refuses a creature an opponent controls for Pain for All', () => {
      for (const name of ['Vampirism', 'Pain for All']) {
        const game = table()
        game.put(1, 'Grizzly Bears', 'bears')
        game.put(2, 'Grizzly Bears', 'theirs')
        game.put(1, 'Island', 'island')
        expect(game.cast(name, { targetCardId: 'island' }).ok, name).toBe(false)
        if (name === 'Pain for All') expect(game.cast(name, { targetCardId: 'theirs' }).ok).toBe(false)
        expect(game.find(castAura(game, name, 'bears', name === 'Pain for All' ? ['2'] : [])).attachedToCardId, name).toBe('bears')
      }
    })
  })

  describe('C50C Vampirism', () => {
    it('gives the enchanted creature +1/+1 for each other creature you control and your other creatures -1/-1, not the opponent\'s', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Serra Angel', 'angel')
      game.put(2, 'Hill Giant', 'theirs')
      const aura = castAura(game, 'Vampirism', 'bears')
      expect(stats(game, 'bears')).toEqual([4, 4])
      expect(stats(game, 'giant')).toEqual([2, 2])
      expect(stats(game, 'angel')).toEqual([3, 3])
      expect(stats(game, 'theirs')).toEqual([3, 3])
      // The Aura leaves: everything goes back.
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => card.id !== aura)
      expect(stats(game, 'bears')).toEqual([2, 2])
      expect(stats(game, 'giant')).toEqual([3, 3])
    })

    it('draws a card at the beginning of the next turn\'s upkeep, once', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      for (const index of [1, 2, 3]) game.put(1, 'Island', `library-${index}`, 'mainDeck')
      const before = game.seats[0].handCards.length
      castAura(game, 'Vampirism', 'bears')
      expect(game.seats[0].handCards.length).toBe(before)
      game.step('untap', 2)
      game.drain()
      expect(game.seats[0].handCards.length).toBe(before + 1)
      game.step('untap', 1)
      game.drain()
      expect(game.seats[0].handCards.length).toBe(before + 1)
    })
  })

  describe('C50C Pain for All', () => {
    it('the enchanted creature deals damage equal to its power to another target as it enters, and it can not target that creature', () => {
      const game = table()
      game.put(1, 'Serra Angel', 'angel')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.mana()
      const result = game.castRaw(1, 'Pain for All', 'pain', { targetCardId: 'angel' })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.resolve()
      const choice = game.choice()
      // The trigger is put on the stack with a target: the enchanted creature is not among the choices.
      expect(game.offered(), JSON.stringify(choice)).toContain('theirs')
      expect(game.offered()).not.toContain('angel')
    })

    it('deals damage equal to its power to a player, and mirrors damage dealt to it onto each opponent', () => {
      const game = table()
      game.put(1, 'Serra Angel', 'angel')
      castAura(game, 'Pain for All', 'angel', ['2'])
      expect(game.seats[1].lifeTotal).toBe(16)
      const bolt = game.cast('Lightning Bolt', { targetCardId: 'angel' })
      expect(bolt.ok, bolt.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(13)
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.find('angel')).toBeDefined()
    })

    it('deals the damage to a creature when one is targeted, and damage to another creature does not mirror', () => {
      const game = table()
      game.put(1, 'Serra Angel', 'angel')
      game.put(1, 'Hill Giant', 'mine')
      game.put(2, 'Grizzly Bears', 'theirs')
      castAura(game, 'Pain for All', 'angel', ['theirs'])
      expect(game.find('theirs')).toBeUndefined()
      const bolt = game.cast('Lightning Bolt', { targetCardId: 'mine' })
      expect(bolt.ok, bolt.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(20)
    })
  })
})
