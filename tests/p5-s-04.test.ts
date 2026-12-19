// Consolidated test suite (18 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { activateLandAbility } from '../server/rules-engine.mjs'
import { table as __imp_table_1 } from './support/c3-table'
import { loadCommanderCardMap, loadCommanderCardProfiles } from './support/game-fixtures'
import { drainStack as drain, kill } from './support/table-helpers'
import { familyTable } from './support/family-table'
import { dealDamageForRules } from '../server/rules-state/rules-damage.mjs'
import { refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { destroyForRules } from '../server/rules-state/rules-destruction.mjs'
import { findBattlefieldCard } from '../server/rules-characteristics.mjs'
import { declareBlocker } from '../server/combat-rules.mjs'

describe("s6s-no-missing-line", () => {
  const table = __imp_table_1
  // S6S: Maulfist Revolutionary, Powerful Broker (and the `one` form of the counters op doubleCounters).
  const NAMES = ['Maulfist Revolutionary', 'Powerful Broker', 'Grizzly Bears', 'Hill Giant', 'Island', 'Sol Ring']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('S6S Powerful Broker', () => {
    it('gives the target permanent one more counter of each kind it has, not a doubling', () => {
      const game = table(cards)
      game.put(1, 'Powerful Broker', 'broker')
      const bears: any = game.put(2, 'Hill Giant', 'giant'); bears.plusOneCounters = 3; bears.shieldCounters = 1
      game.put(2, 'Grizzly Bears', 'plain')
      const act = game.activate('broker', { targetCardId: 'giant' })
      expect(act.ok, act.error).toBe(true)
      drain(game)
      const giant = game.onBattlefield(2, 'giant')
      expect(giant.plusOneCounters).toBe(4)
      expect(giant.shieldCounters).toBe(2)
      expect(game.onBattlefield(1, 'broker').rotation).toBe(90)
    })
    it('does nothing for a permanent with no counters, and gives a player one more counter of each kind', () => {
      const game = table(cards)
      game.put(1, 'Powerful Broker', 'broker'); game.put(2, 'Grizzly Bears', 'plain')
      expect(game.activate('broker', { targetCardId: 'plain' }).ok).toBe(true); drain(game)
      expect(game.onBattlefield(2, 'plain').plusOneCounters ?? 0).toBe(0)
      const poisoned = table(cards)
      poisoned.put(1, 'Powerful Broker', 'broker')
      poisoned.seats[1].poisonCounters = 2; poisoned.seats[1].energyCounters = 5
      const act: any = activateLandAbility(poisoned.seats, poisoned.state, 1, 'broker', 0, undefined, undefined, 2)
      expect(act.ok, act.error).toBe(true)
      drain(poisoned)
      expect(poisoned.seats[1].poisonCounters).toBe(3)
      expect(poisoned.seats[1].energyCounters).toBe(6)
    })
  })

  describe('S6S Maulfist Revolutionary', () => {
    it('gives another counter of each kind when it enters', () => {
      const game = table(cards)
      game.put(1, 'Maulfist Revolutionary', 'maulfist')
      const giant: any = game.put(2, 'Hill Giant', 'giant'); giant.plusOneCounters = 2
      game.trigger([{ type: 'permanent-entered', cardId: 'maulfist', seatId: 1 }])
      drain(game, ['giant'])
      expect(game.onBattlefield(2, 'giant').plusOneCounters).toBe(3)
    })
    it('can target a noncreature permanent, not only a creature (the 27,000 step)', () => {
      const game = table(cards)
      game.put(1, 'Maulfist Revolutionary', 'maulfist')
      const ring: any = game.put(2, 'Sol Ring', 'ring'); ring.plusOneCounters = 1
      game.trigger([{ type: 'permanent-entered', cardId: 'maulfist', seatId: 1 }])
      drain(game, ['ring'])
      expect(game.onBattlefield(2, 'ring').plusOneCounters).toBe(2)
    })
    it('does it again when it dies', () => {
      const game = table(cards)
      game.put(1, 'Maulfist Revolutionary', 'maulfist')
      const giant: any = game.put(2, 'Hill Giant', 'giant'); giant.plusOneCounters = 2
      kill(game, 'maulfist')
      drain(game, ['giant'])
      expect(game.onBattlefield(2, 'giant').plusOneCounters).toBe(3)
    })
  })
})

describe("s7a-statics-spells-and-auras", () => {
  // S7A: instant-and-sorcery cost reductions (Arcane Melee for everyone, Font of Magic by commander casts), a land destroyed with creatures that can't block
  // (Seismic Shift), a charm with a doubled count (Thraben Charm) and an addendum pump (Might of Old Krosa).
  const NAMES = ['Arcane Melee', 'Font of Magic', 'Thraben Charm', 'Might of Old Krosa', 'Lightning Bolt', 'Divination', 'Hill Giant', 'Grizzly Bears', 'Island', 'Pacifism', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const table = () => familyTable(cards) as any
  const pool = (seat: any) => Object.fromEntries(Object.keys(seat.manaCounters).map((color) => [color, 0]))

  describe('S7A Arcane Melee', () => {
    it('makes instant and sorcery spells of every player cost {2} less, and no other spell', () => {
      const game = table()
      // Divination costs {2}{U}: with {U} alone it can be cast only under Arcane Melee, by either player.
      for (const seatId of [1, 2]) {
        game.seats[seatId - 1].manaCounters = { ...pool(game.seats[seatId - 1]), blue: 1 }
        expect(game.castRaw(seatId, 'Divination', `plain-${seatId}`).ok).toBe(false)
      }
      game.put(1, 'Arcane Melee', 'melee')
      for (const seatId of [1, 2]) {
        game.state.activeSeatId = seatId
        game.seats[seatId - 1].manaCounters = { ...pool(game.seats[seatId - 1]), blue: 1 }
        const result = game.castRaw(seatId, 'Divination', `cheap-${seatId}`)
        expect(result.ok, result.error).toBe(true)
        game.resolve()
      }
      game.state.activeSeatId = 1
      // A creature spell (Hill Giant, {3}{R}) is not cheaper.
      game.seats[0].manaCounters = { ...pool(game.seats[0]), red: 2 }
      expect(game.castRaw(1, 'Hill Giant', 'giant-spell').ok).toBe(false)
    })
  })

  describe('S7A Font of Magic', () => {
    it('reduces your instants and sorceries by the number of commander casts, and not the opponent\'s', () => {
      const game = table()
      game.put(1, 'Font of Magic', 'font')
      game.seats[0].manaCounters = { ...pool(game.seats[0]), blue: 1 }
      expect(game.castRaw(1, 'Divination', 'd0').ok).toBe(false)
      game.seats[0].commanderCastCounts = { a: 1, b: 1 }
      game.seats[0].manaCounters = { ...pool(game.seats[0]), blue: 1 }
      const mine = game.castRaw(1, 'Divination', 'd1')
      expect(mine.ok, mine.error).toBe(true)
      // The reduction is for spells you cast: the opponent's Divination costs full price.
      game.seats[1].commanderCastCounts = { a: 1, b: 1 }
      game.seats[1].manaCounters = { ...pool(game.seats[1]), blue: 1 }
      expect(game.castRaw(2, 'Divination', 'd2').ok).toBe(false)
    })
  })

  describe('S7A Thraben Charm', () => {
    it('deals twice the number of creatures you control to a creature', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'a'); game.put(1, 'Hill Giant', 'b'); game.put(2, 'Serra Angel', 'angel')
      game.run('Thraben Charm', { targetCardId: 'angel' }, { modeIndexes: [0] })
      expect(game.onBattlefield(2, 'angel')).toBeUndefined()
    })
    it('destroys an enchantment', () => {
      const game = table()
      game.put(2, 'Pacifism', 'pacifism')
      game.run('Thraben Charm', { targetCardId: 'pacifism' }, { modeIndexes: [1] })
      expect(game.onBattlefield(2, 'pacifism')).toBeUndefined()
    })
    it('exiles the graveyards of the chosen players only', () => {
      const game = table()
      game.put(1, 'Island', 'mine', 'graveyardCards'); game.put(2, 'Island', 'theirs', 'graveyardCards')
      game.run('Thraben Charm', { targetSeatIds: [2] }, { modeIndexes: [2] })
      expect(game.zone(2, 'graveyardCards')).toEqual([])
      expect(game.zone(1, 'graveyardCards')).toContain('mine')
    })
  })

  describe('S7A Might of Old Krosa', () => {
    it('gives +4/+4 in your main phase and +2/+2 otherwise', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Might of Old Krosa', { targetCardId: 'bears' })
      expect(game.view(game.find('bears')).power).toBe(6)
      const other = table()
      other.put(1, 'Grizzly Bears', 'bears')
      other.state.step = 'combat'
      other.run('Might of Old Krosa', { targetCardId: 'bears' })
      expect(other.view(other.find('bears')).power).toBe(4)
    })
  })
})

describe("s7b-banding-lands-and-auras", () => {
  // S7B: banding grants (Beast Walkers, Icatian Infantry), a land that becomes a chosen basic type (Tundra Kavu), a bounce-and-refill sorcery (Turtles in Time),
  // a Raid copy (Howl of the Horde), an Aura that returns its creature (Changing Loyalty) and a 9/9 Aura (Super State).
  const NAMES = ['Beast Walkers', 'Icatian Infantry', 'Tundra Kavu', 'Turtles in Time', 'Howl of the Horde', 'Changing Loyalty', 'Super State', 'Grizzly Bears', 'Hill Giant',
    'Island', 'Lightning Bolt', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const pool = (seat: any, extra: any) => ({ ...Object.fromEntries(Object.keys(seat.manaCounters).map((color) => [color, 0])), ...extra })

  describe('S7B banding', () => {
    it('Beast Walkers gains banding for {G}, not without it', () => {
      const game = table()
      game.put(1, 'Beast Walkers', 'walkers')
      expect(game.view(game.find('walkers')).keywords ?? []).not.toContain('Banding')
      game.act('walkers')
      expect(game.view(game.find('walkers')).keywords).toContain('Banding')
    })
    it('Icatian Infantry has two {1} abilities: first strike and banding', () => {
      const game = table()
      game.put(1, 'Icatian Infantry', 'infantry')
      game.act('infantry', { index: 0 })
      game.act('infantry', { index: 1 })
      const keywords = game.view(game.find('infantry')).keywords
      expect(keywords).toContain('Banding')
      expect(keywords).toContain('First Strike')
    })
  })

  describe('S7B Tundra Kavu', () => {
    it('taps to make a target land a Plains or an Island (your choice), until end of turn', () => {
      for (const [answer, type] of [['Plains', 'Plains'], ['Island', 'Island']]) {
        const game = table()
        game.put(1, 'Tundra Kavu', 'kavu'); game.put(2, 'Island', 'land'); game.find('land').type_line = 'Basic Land — Forest'
        game.act('kavu', { targetCardId: 'land' }, [answer])
        expect(game.view(game.find('land')).typeLine, answer).toContain(type)
        expect(game.find('kavu').tapped ?? game.find('kavu').rotation).toBeTruthy()
      }
    })
    it('cannot target a creature', () => {
      const game = table()
      game.put(1, 'Tundra Kavu', 'kavu'); game.put(2, 'Hill Giant', 'giant')
      expect(game.activate('kavu', { targetCardId: 'giant' }).ok).toBe(false)
    })
  })

  describe('S7B Turtles in Time', () => {
    it('returns all creatures, lets each player shuffle hand and graveyard away and draw seven, and exiles itself', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'mine'); game.put(2, 'Serra Angel', 'theirs'); game.put(2, 'Island', 'spare', 'handCards')
      for (let index = 0; index < 8; index += 1) game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Island')), id: `a${index}`, ownerSeatId: 1 })
      game.run('Turtles in Time', {}, {}, ['yes', 'no'])
      expect(game.zone(2, 'handCards')).toContain('theirs')
      expect(game.zone(1, 'handCards').length).toBe(7)
      expect(game.zone(2, 'handCards').length).toBe(2)
      expect(game.zone(1, 'exileCards')).toContain('Turtles in Time-spell')
      expect(game.zone(1, 'graveyardCards')).toEqual([])
    })
  })

  describe('S7B Howl of the Horde', () => {
    const afterHowl = (attacked: boolean) => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      if (attacked) game.state.attackedCreatureEntriesThisTurn = [{ cardId: 'x' }]
      game.run('Howl of the Horde')
      return game.state.nextInstantSorcerySpellCopyPermissions ?? []
    }
    it('grants one copy, or two when you attacked this turn (Raid)', () => {
      const plain = afterHowl(false)
      expect(plain.length).toBe(1)
      expect(plain[0].copies).toBeUndefined()
      const raid = afterHowl(true)
      expect(raid.length).toBe(1)
      expect(raid[0].copies).toBe(2)
    })
  })

  describe('S7B Changing Loyalty', () => {
    it('returns the enchanted creature to the battlefield under your control when it dies', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Changing Loyalty', 'aura').attachedToCardId = 'giant'
      game.kill('giant')
      game.drain([])
      expect(game.seats[0].battlefieldCards.some((card: any) => card.name === 'Hill Giant')).toBe(true)
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
    })
  })

  describe('S7B Super State', () => {
    it('enchants only a creature you control and makes it a 9/9 flying, first strike, trample, haste creature', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Grizzly Bears', 'theirs')
      expect(game.cast('Super State', { targetCardId: 'theirs' }).ok).toBe(false)
      game.run('Super State', { targetCardId: 'mine' })
      const view = game.view(game.find('mine'))
      expect([view.power, view.toughness]).toEqual([9, 9])
      expect(view.keywords).toEqual(expect.arrayContaining(['Flying', 'First Strike', 'Trample', 'Haste']))
      expect(game.view(game.find('theirs')).power).toBe(2)
    })
    it('hits each other opponent for the damage dealt to an opponent', () => {
      const game = table()
      game.seats.push({ ...structuredClone(game.seats[1]), id: 3, resumeToken: 'seat-3', lifeTotal: 20, battlefieldCards: [], graveyardCards: [], exileCards: [], handCards: [] })
      game.put(1, 'Grizzly Bears', 'mine')
      game.run('Super State', { targetCardId: 'mine' })
      game.find('mine').enteredTurnNumber = 0
      game.attack('mine')
      game.dealCombatDamage('firstStrikeDamage')
      game.drain([])
      expect(game.seats[1].lifeTotal).toBe(11)
      expect(game.seats[2].lifeTotal).toBe(11)
    })
  })
})

describe("s7c-casts-voids-and-digs", () => {
  // S7C: a sorcery that recasts itself from the graveyard (Thunderblade Charge), a creature with a combat-damage draw and a Void token (Elegy Acolyte),
  // draw-and-discard on entering (Champion of Wits), a power-sized dig (Emergent Woodwurm), excess damage to the controller (Ravenous Tyrannosaurus) and a
  // damage-sized free sorcery (Aisha of Sparks and Smoke).
  const NAMES = ['Thunderblade Charge', 'Elegy Acolyte', 'Champion of Wits', 'Emergent Woodwurm', 'Ravenous Tyrannosaurus', 'Aisha of Sparks and Smoke', 'Grizzly Bears', 'Hill Giant',
    'Island', 'Forest', 'Lightning Bolt', 'Divination', 'Wrath of God', 'Craw Wurm', 'Sol Ring', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const lib = (game: any, seatId: number, names: string[]) => {
    // The top of the library is the end of the list: `names` read from the top down.
    game.seats[seatId - 1].mainDeck = [...names].reverse().map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib${seatId}-${index}-${name}`, ownerSeatId: seatId }))
  }

  // Resolve the stack and answer choices until a cast offer is pending (the test then reads it) or nothing is left.
  const settle = (game: any, answers: string[] = []) => {
    const queue = [...answers]
    for (let guard = 0; guard < 30; guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice?.decision?.type === 'castOffer') return
      if (choice) { game.answer(choice.chooserSeatId, { value: queue.shift() ?? 'yes' }); continue }
      if (!game.state.stack.length) return
      game.resolve()
    }
  }
  const offeredIds = (game: any) => (game.state.pendingKeywordChoice?.decision?.options ?? []).map((card: any) => card.id ?? card.cardId)

  describe('S7C Thunderblade Charge', () => {
    it('deals 3 damage to any target', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      game.run('Thunderblade Charge', { targetCardId: 'giant' })
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      const face = table()
      face.run('Thunderblade Charge', { targetSeatId: 2 })
      expect(face.seats[1].lifeTotal).toBe(17)
    })
    it('from the graveyard, when your creatures deal combat damage to a player, offers a free cast if you pay {2}{R}{R}{R}', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Grizzly Bears', 'bears2'); game.put(1, 'Thunderblade Charge', 'charge', 'graveyardCards')
      game.find('bears').enteredTurnNumber = 0; game.find('bears2').enteredTurnNumber = 0
      game.attack('bears', 'bears2')
      game.dealCombatDamage()
      game.mana()
      settle(game, ['pay'])
      // One trigger for both creatures (one or more); the free cast is offered.
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
      const total = (seat: any) => Object.values(seat.manaCounters).reduce((sum: number, value: any) => sum + value, 0)
      expect(total(game.seats[0])).toBe(total(game.seats[1]) - 5)
    })
    it('does nothing from the graveyard if you decline to pay', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Thunderblade Charge', 'charge', 'graveyardCards')
      game.find('bears').enteredTurnNumber = 0
      game.attack('bears')
      game.dealCombatDamage()
      game.drain(['decline'])
      expect(game.state.pendingKeywordChoice).toBeFalsy()
      expect(game.zone(1, 'graveyardCards')).toContain('charge')
    })
  })

  describe('S7C Elegy Acolyte', () => {
    it('draws a card and loses 1 life once when your creatures deal combat damage to a player', () => {
      const game = table()
      game.put(1, 'Elegy Acolyte', 'elegy'); game.put(1, 'Grizzly Bears', 'bears')
      game.find('elegy').enteredTurnNumber = 0; game.find('bears').enteredTurnNumber = 0
      const hand = game.zone(1, 'handCards').length
      game.attack('elegy', 'bears')
      game.dealCombatDamage()
      game.drain([])
      expect(game.zone(1, 'handCards').length).toBe(hand + 1)
      expect(game.seats[0].lifeTotal).toBe(20 + 4 - 1)
    })
    it('makes a 2/2 Robot at your end step only if a nonland permanent left the battlefield this turn', () => {
      const game = table()
      game.put(1, 'Elegy Acolyte', 'elegy')
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      game.drain([])
      expect(game.tokens(1, 'Robot').length).toBe(0)
      game.state.nonlandPermanentLeftBattlefieldThisTurn = true
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      game.drain([])
      const robots = game.tokens(1, 'Robot')
      expect(robots.length).toBe(1)
      const view = game.view(robots[0])
      expect([view.power, view.toughness]).toEqual([2, 2])
      expect(view.typeLine).toContain('Artifact')
    })
  })

  describe('S7C Champion of Wits', () => {
    it('may draw cards equal to its power and then discards two', () => {
      const game = table()
      lib(game, 1, ['Island', 'Island', 'Forest', 'Forest', 'Island'])
      game.put(1, 'Island', 'h1', 'handCards'); game.put(1, 'Island', 'h2', 'handCards')
      game.run('Champion of Wits', {}, {}, ['yes'])
      // Drew two (power 2), discarded two: hand size unchanged.
      expect(game.zone(1, 'handCards').length).toBe(2)
      expect(game.zone(1, 'graveyardCards').length).toBe(2)
    })
    it('discards nothing if you decline to draw', () => {
      const game = table()
      game.put(1, 'Island', 'h1', 'handCards'); game.put(1, 'Island', 'h2', 'handCards')
      game.run('Champion of Wits', {}, {}, ['no'])
      expect(game.zone(1, 'handCards').length).toBe(2)
      expect(game.zone(1, 'graveyardCards')).toEqual([])
    })
  })

  describe('S7C Emergent Woodwurm', () => {
    it('looks at the top X cards, X its power, and may put a permanent card with mana value X or less onto the battlefield', () => {
      const game = table()
      game.put(1, 'Emergent Woodwurm', 'wurm'); game.find('wurm').enteredTurnNumber = 0
      // Power 4: the top four are looked at; Sol Ring (mana value 1) can enter, Wrath of God (not a permanent) and the fifth card cannot.
      lib(game, 1, ['Wrath of God', 'Sol Ring', 'Divination', 'Island', 'Forest'])
      game.attack('wurm')
      game.drain([])
      const onBattlefield = game.seats[0].battlefieldCards.map((card: any) => card.name)
      expect(game.state.pendingKeywordChoice).toBeFalsy()
      // The first legal card (Sol Ring) was taken; Wrath of God (not a permanent) and the fifth card (Forest, beyond the top four) stay in the library.
      expect(onBattlefield).toContain('Sol Ring')
      expect(onBattlefield).not.toContain('Wrath of God')
      expect(onBattlefield).not.toContain('Forest')
    })
  })

  describe('S7C Ravenous Tyrannosaurus', () => {
    it('deals damage equal to its power to another creature and the excess to that creature\'s controller', () => {
      const game = table()
      game.put(1, 'Ravenous Tyrannosaurus', 'rex'); game.find('rex').enteredTurnNumber = 0
      game.put(2, 'Grizzly Bears', 'bears')
      game.attack('rex')
      game.drain([])
      expect(game.onBattlefield(2, 'bears')).toBeUndefined()
      // Power 6 against a 2/2: 4 excess damage to its controller.
      expect(game.seats[1].lifeTotal).toBe(16)
    })
    it('can attack with no target chosen', () => {
      const game = table()
      game.put(1, 'Ravenous Tyrannosaurus', 'rex'); game.find('rex').enteredTurnNumber = 0
      game.attack('rex')
      game.drain([])
      expect(game.state.pendingKeywordChoice).toBeFalsy()
    })
  })

  describe('S7C Aisha of Sparks and Smoke', () => {
    it('may cast a sorcery from hand with mana value up to the combat damage it dealt, for free', () => {
      const game = table()
      game.put(1, 'Aisha of Sparks and Smoke', 'aisha'); game.find('aisha').enteredTurnNumber = 0
      game.put(1, 'Divination', 'div', 'handCards'); game.put(1, 'Lightning Bolt', 'bolt', 'handCards')
      game.attack('aisha')
      game.dealCombatDamage()
      settle(game, ['yes'])
      // Aisha dealt 4 damage; the sorcery Divination (mana value 3) is offered, the instant Lightning Bolt is not.
      expect(offeredIds(game)).toEqual(['div'])
    })
    it('offers nothing when no sorcery is in hand', () => {
      const game = table()
      game.put(1, 'Aisha of Sparks and Smoke', 'aisha'); game.find('aisha').enteredTurnNumber = 0
      game.put(1, 'Lightning Bolt', 'bolt', 'handCards')
      game.attack('aisha')
      game.dealCombatDamage()
      settle(game, ['yes'])
      expect(game.state.pendingKeywordChoice).toBeFalsy()
    })
  })
})

describe("s7d-guards-survivors-and-specters", () => {
  // S7D: an activated combat pump that sacrifices its source (Kjeldoran Guard), a Survival exile with a counted bonus (Veteran Survivor) and a pay-X hand reveal
  // and discard (Hollow Specter).
  const NAMES = ['Kjeldoran Guard', 'Veteran Survivor', 'Hollow Specter', 'Grizzly Bears', 'Hill Giant', 'Island', 'Snow-Covered Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('S7D Kjeldoran Guard', () => {
    it('gives +1/+1 during combat and is sacrificed when that creature leaves the battlefield this turn', () => {
      const game = table()
      game.put(1, 'Kjeldoran Guard', 'guard'); game.put(2, 'Grizzly Bears', 'bears')
      game.state.step = 'declareBlockers'
      game.act('guard', { targetCardId: 'bears' })
      expect(game.view(game.find('bears')).power).toBe(3)
      game.kill('bears')
      game.drain([])
      expect(game.onBattlefield(1, 'guard')).toBeUndefined()
    })
    it('cannot be activated outside combat', () => {
      const game = table()
      game.put(1, 'Kjeldoran Guard', 'guard'); game.put(2, 'Grizzly Bears', 'bears')
      expect(game.activate('guard', { targetCardId: 'bears' }).ok).toBe(false)
    })
    it('cannot be activated if the defending player controls a snow land', () => {
      const game = table()
      game.put(1, 'Kjeldoran Guard', 'guard'); game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Snow-Covered Island', 'snow')
      game.put(1, 'Hill Giant', 'giant')
      game.state.step = 'declareBlockers'
      game.state.attackers = [{ cardId: 'giant', defenderSeatId: 2 }]
      expect(game.activate('guard', { targetCardId: 'bears' }).ok).toBe(false)
      game.seats[1].battlefieldCards = game.seats[1].battlefieldCards.filter((card: any) => card.id !== 'snow')
      expect(game.activate('guard', { targetCardId: 'bears' }).ok).toBe(true)
    })
    it('when you are attacked, the defending player is you: your snow lands count, not those of the attacker (the 27,000 step)', () => {
      const game = table()
      game.put(1, 'Kjeldoran Guard', 'guard'); game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Snow-Covered Island', 'theirs')
      game.state.step = 'declareBlockers'
      game.state.attackers = [{ cardId: 'bears', defenderSeatId: 1 }]
      expect(game.activate('guard', { targetCardId: 'giant' }).ok).toBe(true)
      const mine = table()
      mine.put(1, 'Kjeldoran Guard', 'guard'); mine.put(1, 'Hill Giant', 'giant'); mine.put(2, 'Grizzly Bears', 'bears'); mine.put(1, 'Snow-Covered Island', 'snow')
      mine.state.step = 'declareBlockers'
      mine.state.attackers = [{ cardId: 'bears', defenderSeatId: 1 }]
      expect(mine.activate('guard', { targetCardId: 'giant' }).ok).toBe(false)
    })
  })

  describe('S7D Veteran Survivor', () => {
    const secondMain = (game: any) => game.trigger([{ type: 'second-main-phase-begins', seatId: 1 }])
    it('exiles up to one target card from a graveyard if tapped, and becomes 5/4 hexproof with three exiled cards', () => {
      const game = table()
      game.put(1, 'Veteran Survivor', 'survivor')
      for (const id of ['g1', 'g2', 'g3']) game.put(2, 'Island', id, 'graveyardCards')
      // Untapped: no trigger.
      secondMain(game)
      expect(game.state.stack.length).toBe(0)
      game.find('survivor').rotation = 90
      for (let index = 0; index < 3; index += 1) {
        expect([game.view(game.find('survivor')).power, game.view(game.find('survivor')).toughness]).toEqual(index < 3 ? [2, 1] : [5, 4])
        secondMain(game)
        game.drain([])
      }
      expect(game.zone(2, 'graveyardCards')).toEqual([])
      const view = game.view(game.find('survivor'))
      expect([view.power, view.toughness]).toEqual([5, 4])
      expect(view.keywords).toContain('Hexproof')
    })
  })

  describe('S7D Hollow Specter', () => {
    it('lets you pay {X}: that player reveals X cards from hand and you choose one to discard', () => {
      const game = table()
      game.put(1, 'Hollow Specter', 'specter'); game.find('specter').enteredTurnNumber = 0
      for (const id of ['h1', 'h2', 'h3']) game.put(2, 'Island', id, 'handCards')
      game.attack('specter')
      game.dealCombatDamage()
      game.mana()
      game.drain(['2', 'pay', ['h1', 'h2'], ['h1']])
      expect(game.zone(2, 'handCards').length).toBe(2)
      expect(game.zone(2, 'graveyardCards')).toEqual(['h1'])
      expect(game.zone(2, 'handCards')).toEqual(['h2', 'h3'])
    })
    it('does nothing if you choose X = 0', () => {
      const game = table()
      game.put(1, 'Hollow Specter', 'specter'); game.find('specter').enteredTurnNumber = 0
      game.put(2, 'Island', 'h1', 'handCards')
      game.attack('specter')
      game.dealCombatDamage()
      game.drain(['0'])
      expect(game.zone(2, 'handCards')).toEqual(['h1'])
    })
  })
})

describe("s7e-bounce-redirect-and-colors", () => {
  // S7E: an exile-all sorcery (Play of the Game), a bounce with a payment (Withdraw), a one-damage redirect (Carom) and color-spent flying changes (Invert the Skies).
  const NAMES = ['Play of the Game', 'Withdraw', 'Carom', 'Invert the Skies', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Sol Ring']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const zeroPool = (extra: Record<string, number> = {}) => ({ white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...extra })

  describe('S7E Play of the Game', () => {
    it('exiles all nonland permanents of every player and leaves the lands', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'theirs'); game.put(2, 'Sol Ring', 'ring'); game.put(1, 'Island', 'island'); game.put(2, 'Island', 'island2')
      game.run('Play of the Game')
      expect(game.onBattlefield(1, 'mine')).toBeUndefined()
      expect(game.onBattlefield(2, 'theirs')).toBeUndefined()
      expect(game.onBattlefield(2, 'ring')).toBeUndefined()
      expect(game.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['theirs', 'ring']))
      expect(game.onBattlefield(1, 'island')).toBeDefined()
      expect(game.onBattlefield(2, 'island2')).toBeDefined()
    })
  })

  describe('S7E Withdraw', () => {
    const setup = () => {
      const game = table()
      game.put(2, 'Hill Giant', 'first'); game.put(2, 'Grizzly Bears', 'second')
      return game
    }
    it('returns the second creature too when its controller does not pay {1}', () => {
      const game = setup()
      game.run('Withdraw', { targetCardId: 'first', secondTargetCardId: 'second' }, {}, ['decline'])
      expect(game.zone(2, 'handCards')).toEqual(expect.arrayContaining(['first', 'second']))
    })
    it('leaves the second creature if its controller pays {1}; the first is returned either way', () => {
      const game = setup()
      game.run('Withdraw', { targetCardId: 'first', secondTargetCardId: 'second' }, {}, ['pay'])
      expect(game.zone(2, 'handCards')).toContain('first')
      expect(game.onBattlefield(2, 'second')).toBeDefined()
    })
    it('needs two different targets', () => {
      const game = setup()
      expect(game.castRaw(1, 'Withdraw', 'w', { targetCardId: 'first', secondTargetCardId: 'first' }).ok).toBe(false)
    })
  })

  describe('S7E Carom', () => {
    it('redirects the next 1 damage to the first creature to the second, and draws a card', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'protected'); game.put(2, 'Hill Giant', 'other'); game.put(2, 'Serra Angel', 'angel')
      const hand = game.zone(1, 'handCards').length
      game.run('Carom', { targetCardId: 'protected', secondTargetCardId: 'other' })
      expect(game.zone(1, 'handCards').length).toBe(hand + 1)
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const events: any[] = []
      dealDamageForRules(game.seats, game.state, { sourceCardId: 'angel', controllerSeatId: 2 }, { sourceCardId: 'angel', targetCardId: 'protected' }, events, () => 3)
      expect(game.find('protected').damageMarked ?? 0).toBe(2)
      expect(game.find('other').damageMarked ?? 0).toBe(1)
    })
  })

  describe('S7E Invert the Skies', () => {
    const cast = (pool: Record<string, number>, hybrid: string) => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Serra Angel', 'angel')
      game.mana()
      game.seats[0].manaCounters = zeroPool(pool)
      const result = game.castRaw(1, 'Invert the Skies', 'invert', {}, { hybridManaPayments: [hybrid] })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain()
      return game
    }
    const flies = (game: any, id: string) => (game.view(game.find(id)).keywords ?? []).includes('Flying')
    it('with {G} spent, creatures your opponents control lose flying and yours gain nothing', () => {
      const game = cast({ green: 1, colorless: 3 }, 'green')
      expect(flies(game, 'angel')).toBe(false)
      expect(flies(game, 'mine')).toBe(false)
    })
    it('with {U} spent, creatures you control gain flying and the opponent\'s keep it', () => {
      const game = cast({ blue: 1, colorless: 3 }, 'blue')
      expect(flies(game, 'mine')).toBe(true)
      expect(flies(game, 'angel')).toBe(true)
    })
    it('with {G}{U} spent, both happen', () => {
      const game = cast({ green: 1, blue: 1, colorless: 2 }, 'green')
      expect(flies(game, 'angel')).toBe(false)
      expect(flies(game, 'mine')).toBe(true)
    })
  })
})

describe("s7f-grants-strive-and-chains", () => {
  // S7F: a charm with entwine and a granted damage-to-life trigger (Stir the Pride), a strive spell that grants an attack trigger (Launch the Fleet) and a chain bounce
  // (Chain of Vapor).
  const NAMES = ['Stir the Pride', 'Launch the Fleet', 'Chain of Vapor', 'Grizzly Bears', 'Hill Giant', 'Island', 'Sol Ring']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const pool = (extra: Record<string, number>) => ({ white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...extra })
  const ready = (game: any, id: string) => { game.find(id).enteredTurnNumber = 0 }

  describe('S7F Stir the Pride', () => {
    it('mode one: creatures you control get +2/+2, the opponent\'s do not', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Grizzly Bears', 'theirs')
      game.run('Stir the Pride', {}, { modeIndexes: [0] })
      expect(game.view(game.find('mine')).power).toBe(4)
      expect(game.view(game.find('theirs')).power).toBe(2)
    })
    it('mode two: your creatures gain "whenever this creature deals damage, you gain that much life" until end of turn', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine'); ready(game, 'mine')
      game.run('Stir the Pride', {}, { modeIndexes: [1] })
      expect(game.view(game.find('mine')).power).toBe(2)
      game.attack('mine')
      game.dealCombatDamage()
      game.drain([])
      expect(game.seats[0].lifeTotal).toBe(22)
      expect(game.seats[1].lifeTotal).toBe(18)
    })
    it('entwined: both modes', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine'); ready(game, 'mine')
      game.run('Stir the Pride', {}, { entwine: true })
      expect(game.view(game.find('mine')).power).toBe(4)
      game.attack('mine')
      game.dealCombatDamage()
      game.drain([])
      expect(game.seats[0].lifeTotal).toBe(24)
    })
  })

  describe('S7F Launch the Fleet', () => {
    it('costs {1} more for each target beyond the first and grants the attack trigger to each target', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'a'); game.put(1, 'Hill Giant', 'b'); ready(game, 'a'); ready(game, 'b')
      game.seats[0].manaCounters = pool({ white: 1 })
      expect(game.castRaw(1, 'Launch the Fleet', 'fleet-no', { targetCardIds: ['a', 'b'] }).ok).toBe(false)
      game.seats[0].manaCounters = pool({ white: 1, colorless: 1 })
      const cast = game.castRaw(1, 'Launch the Fleet', 'fleet', { targetCardIds: ['a', 'b'] })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain([])
      game.attack('a', 'b')
      game.drain([])
      expect(game.tokens(1, 'Soldier').length).toBe(2)
    })
    it('a creature that was not targeted does not get the trigger', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'a'); game.put(1, 'Hill Giant', 'b'); ready(game, 'a'); ready(game, 'b')
      game.run('Launch the Fleet', { targetCardIds: ['a'] })
      game.attack('a', 'b')
      game.drain([])
      expect(game.tokens(1, 'Soldier').length).toBe(1)
    })
  })

  describe('S7F Chain of Vapor', () => {
    it('returns the permanent; the controller may sacrifice a land to copy the spell', () => {
      const declined = table()
      declined.put(2, 'Hill Giant', 'giant'); declined.put(2, 'Island', 'island')
      declined.run('Chain of Vapor', { targetCardId: 'giant' }, {}, ['no'])
      expect(declined.zone(2, 'handCards')).toContain('giant')
      expect(declined.onBattlefield(2, 'island')).toBeDefined()
      const sacrificed = table()
      sacrificed.put(2, 'Hill Giant', 'giant'); sacrificed.put(2, 'Island', 'island')
      sacrificed.run('Chain of Vapor', { targetCardId: 'giant' }, {}, ['yes', 'no'])
      expect(sacrificed.zone(2, 'handCards')).toContain('giant')
      expect(sacrificed.onBattlefield(2, 'island')).toBeUndefined()
    })
    it('the copy, made by the target\'s controller, can return another permanent (and so on)', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Island', 'island'); game.put(1, 'Grizzly Bears', 'mine')
      game.run('Chain of Vapor', { targetCardId: 'giant' }, {}, ['yes', 'yes', 'no'])
      expect(game.zone(2, 'handCards')).toContain('giant')
      expect(game.onBattlefield(2, 'island')).toBeUndefined()
      expect(game.zone(1, 'handCards')).toContain('mine')
    })
    it('cannot target a land', () => {
      const game = table()
      game.put(2, 'Island', 'island')
      expect(game.castRaw(1, 'Chain of Vapor', 'vapor', { targetCardId: 'island' }).ok).toBe(false)
    })
  })
})

describe("s7g-wild-evocation", () => {
  // S7G: Wild Evocation reveals a random card from each player's hand at their upkeep: a land is put onto the battlefield, anything else is cast for free.
  const NAMES = ['Wild Evocation', 'Island', 'Divination']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const upkeep = (game: any, seatId: number) => game.trigger([{ type: 'turn-upkeep-begins', seatId }])
  const settle = (game: any) => {
    for (let guard = 0; guard < 20; guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice?.decision?.type === 'castOffer') return
      if (choice) { game.answer(choice.chooserSeatId, { value: choice.decision?.options?.[0]?.value ?? 'yes' }); continue }
      if (!game.state.stack.length) return
      game.resolve()
    }
  }

  describe('S7G Wild Evocation', () => {
    it('puts a revealed land onto the battlefield, for each player at their own upkeep', () => {
      for (const seatId of [1, 2]) {
        const game = table()
        game.put(1, 'Wild Evocation', 'evocation'); game.put(seatId, 'Island', 'land', 'handCards')
        upkeep(game, seatId)
        settle(game)
        expect(game.onBattlefield(seatId, 'land')).toBeDefined()
        expect(game.zone(seatId, 'handCards')).toEqual([])
      }
    })
    it('offers a free cast of a revealed nonland card to that player', () => {
      const game = table()
      game.put(1, 'Wild Evocation', 'evocation'); game.put(2, 'Divination', 'div', 'handCards')
      upkeep(game, 2)
      settle(game)
      const choice = game.state.pendingKeywordChoice
      expect(choice?.decision?.type).toBe('castOffer')
      expect(choice.chooserSeatId).toBe(2)
      expect((choice.decision.options ?? []).map((card: any) => card.id ?? card.cardId)).toEqual(['div'])
    })
    it('does nothing with an empty hand', () => {
      const game = table()
      game.put(1, 'Wild Evocation', 'evocation')
      upkeep(game, 1)
      settle(game)
      expect(game.state.pendingKeywordChoice).toBeFalsy()
      expect(game.state.stack.length).toBe(0)
    })
  })
})

describe("s7h-rhystic-circle", () => {
  // S7H: Rhystic Circle: any player may pay {1}; if no one does, the next damage from a chosen source to you this turn is prevented.
  const NAMES = ['Rhystic Circle', 'Hill Giant', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const hit = (game: any, sourceCardId: string, amount: number) => {
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const events: any[] = []
    const error = dealDamageForRules(game.seats, game.state, { sourceCardId, controllerSeatId: game.seatOf(sourceCardId) ?? 2 }, { sourceCardId, targetSeatId: 1 }, events, () => amount)
    expect(error).toBeUndefined()
    game.trigger(events)
  }

  describe('S7H Rhystic Circle', () => {
    it('prevents the next damage from the chosen source to you if no player pays {1}', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Rhystic Circle', 'circle'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Serra Angel', 'angel')
      game.act('circle', {}, ['decline', 'decline', 'giant'])
      hit(game, 'giant', 3)
      expect(game.seats[0].lifeTotal).toBe(20)
      hit(game, 'giant', 3)
      expect(game.seats[0].lifeTotal).toBe(17)
      hit(game, 'angel', 4)
      expect(game.seats[0].lifeTotal).toBe(13)
    })
    it('prevents nothing if the opponent pays {1}', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Rhystic Circle', 'circle'); game.put(2, 'Hill Giant', 'giant')
      game.act('circle', {}, ['decline', 'pay'])
      hit(game, 'giant', 3)
      expect(game.seats[0].lifeTotal).toBe(17)
    })
    it('prevents nothing if you pay {1} yourself', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Rhystic Circle', 'circle'); game.put(2, 'Hill Giant', 'giant')
      game.act('circle', {}, ['pay'])
      hit(game, 'giant', 3)
      expect(game.seats[0].lifeTotal).toBe(17)
    })
  })
})

describe("s7i-honorable-passage", () => {
  // S7I: Honorable Passage prevents the next damage from a chosen source to any target; a red source's prevented damage is dealt to its controller.
  const NAMES = ['Honorable Passage', 'Hill Giant', 'Serra Angel', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const hit = (game: any, sourceCardId: string, target: any, amount: number) => {
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const events: any[] = []
    const error = dealDamageForRules(game.seats, game.state, { sourceCardId, controllerSeatId: game.seatOf(sourceCardId) ?? 2 }, { sourceCardId, ...target }, events, () => amount)
    expect(error).toBeUndefined()
    game.trigger(events)
    game.drain([])
  }

  describe('S7I Honorable Passage', () => {
    it('prevents the next damage from a red source to any target and deals that much to the source\'s controller', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      game.run('Honorable Passage', {}, {}, ['giant'])
      hit(game, 'giant', { targetCardId: 'bears' }, 3)
      expect(game.find('bears').damageMarked ?? 0).toBe(0)
      expect(game.seats[1].lifeTotal).toBe(17)
      // Only the next damage.
      hit(game, 'giant', { targetSeatId: 1 }, 3)
      expect(game.seats[0].lifeTotal).toBe(17)
      expect(game.seats[1].lifeTotal).toBe(17)
    })
    it('prevents damage from a source that is not red without hurting its controller', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Serra Angel', 'angel')
      game.run('Honorable Passage', {}, {}, [])
      hit(game, 'angel', { targetSeatId: 1 }, 4)
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.seats[1].lifeTotal).toBe(20)
    })
  })
})

describe("s7j-vortex-elemental", () => {
  // S7J: Vortex Elemental puts itself and each creature blocking or blocked by it on top of their owners' libraries; {3}{U}{U} forces a block.
  const NAMES = ['Vortex Elemental', 'Grizzly Bears', 'Hill Giant', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('S7J Vortex Elemental', () => {
    it('as an attacker, puts itself and the creatures blocking it on top of their owners\' libraries', () => {
      const game = table()
      game.put(1, 'Vortex Elemental', 'vortex'); game.put(2, 'Hill Giant', 'blocker'); game.put(2, 'Grizzly Bears', 'other')
      game.state.step = 'declareBlockers'
      game.state.attackers = [{ cardId: 'vortex', seatId: 1, defenderSeatId: 2 }]
      game.state.blockers = [{ cardId: 'blocker', attackerId: 'vortex' }]
      game.act('vortex', { index: 0 })
      expect(game.onBattlefield(1, 'vortex')).toBeUndefined()
      expect(game.onBattlefield(2, 'blocker')).toBeUndefined()
      expect(game.onBattlefield(2, 'other')).toBeDefined()
      expect(game.seats[0].mainDeck.some((card: any) => card.id === 'vortex')).toBe(true)
      expect(game.seats[1].mainDeck.some((card: any) => card.id === 'blocker')).toBe(true)
    })
    it('as a blocker, puts itself and the creature it blocks on top of their owners\' libraries', () => {
      const game = table()
      game.put(1, 'Vortex Elemental', 'vortex'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'other')
      game.state.step = 'declareBlockers'
      game.state.attackers = [{ cardId: 'giant', seatId: 2, defenderSeatId: 1 }, { cardId: 'other', seatId: 2, defenderSeatId: 1 }]
      game.state.blockers = [{ cardId: 'vortex', attackerId: 'giant' }]
      game.act('vortex', { index: 0 })
      expect(game.onBattlefield(1, 'vortex')).toBeUndefined()
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      expect(game.onBattlefield(2, 'other')).toBeDefined()
    })
    it('leaves creatures that are not in combat with it where they are', () => {
      const game = table()
      game.put(1, 'Vortex Elemental', 'vortex'); game.put(2, 'Hill Giant', 'giant')
      game.act('vortex', { index: 0 })
      expect(game.onBattlefield(1, 'vortex')).toBeUndefined()
      expect(game.onBattlefield(2, 'giant')).toBeDefined()
    })
    it('{3}{U}{U}: target creature must block it this turn if able', () => {
      const game = table()
      game.put(1, 'Vortex Elemental', 'vortex'); game.put(2, 'Hill Giant', 'giant')
      game.act('vortex', { index: 1, targetCardId: 'giant' })
      expect(game.state.provokeBlockRequirements).toEqual([expect.objectContaining({ attackerCardId: 'vortex', blockerCardId: 'giant', defendingSeatId: 2 })])
      // The requirement is for its controller to block this creature only: nothing is recorded for another creature.
      expect(game.state.provokeBlockRequirements.length).toBe(1)
    })
  })
})

describe("s7k-temporal-intervention", () => {
  // S7K: Temporal Intervention costs {2} less with Void (a nonland permanent left the battlefield this turn); you choose a nonland card from the opponent's hand.
  const NAMES = ['Temporal Intervention', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const pool = (extra: Record<string, number>) => ({ white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...extra })

  describe('S7K Temporal Intervention', () => {
    it('discards the nonland card you choose from the opponent\'s hand; lands are not offered', () => {
      const game = table()
      game.put(2, 'Island', 'land', 'handCards'); game.put(2, 'Grizzly Bears', 'bears', 'handCards'); game.put(2, 'Hill Giant', 'giant', 'handCards')
      game.run('Temporal Intervention', { targetSeatId: 2 }, {}, ['giant'])
      expect(game.zone(2, 'graveyardCards')).toEqual(['giant'])
      expect(game.zone(2, 'handCards')).toEqual(expect.arrayContaining(['land', 'bears']))
      expect(game.zone(2, 'handCards').length).toBe(2)
    })
    it('costs {2} less only with Void', () => {
      const game = table()
      game.seats[0].manaCounters = pool({ black: 1 })
      expect(game.castRaw(1, 'Temporal Intervention', 'plain', { targetSeatId: 2 }).ok).toBe(false)
      game.state.nonlandPermanentLeftBattlefieldThisTurn = true
      game.seats[0].manaCounters = pool({ black: 1 })
      const cast = game.castRaw(1, 'Temporal Intervention', 'void', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      // A warped spell counts too.
      const warped = table()
      warped.state.spellWarpedThisTurn = true
      warped.seats[0].manaCounters = pool({ black: 1 })
      expect(warped.castRaw(1, 'Temporal Intervention', 'warp', { targetSeatId: 2 }).ok).toBe(true)
    })
    it('cannot target yourself', () => {
      const game = table()
      expect(game.castRaw(1, 'Temporal Intervention', 'self', { targetSeatId: 1 }).ok).toBe(false)
    })
  })
})

describe("s7l-neoform", () => {
  // S7L: Neoform sacrifices a creature and finds a creature with mana value exactly one greater, putting it onto the battlefield with an additional +1/+1 counter.
  const NAMES = ['Neoform', 'Llanowar Elves', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('S7L Neoform', () => {
    it('finds a creature with mana value one greater than the sacrificed creature and puts it onto the battlefield with a +1/+1 counter', () => {
      const game = table()
      game.put(1, 'Llanowar Elves', 'elves')
      game.put(1, 'Serra Angel', 'angel', 'mainDeck'); game.put(1, 'Hill Giant', 'giant', 'mainDeck'); game.put(1, 'Grizzly Bears', 'bears', 'mainDeck'); game.put(1, 'Llanowar Elves', 'elves2', 'mainDeck')
      game.mana()
      const cast = game.castRaw(1, 'Neoform', 'neoform', {}, { costs: { payments: [{ cardIds: ['elves'] }] } })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      const pending = game.seats[0].pendingLandcycling
      expect(pending).toBeTruthy()
      // Mana value 2 only: Grizzly Bears; not Llanowar Elves (1), Hill Giant (4) or Serra Angel (5).
      expect(pending.candidateCardIds).toEqual(['bears'])
      game.drain([])
      expect(game.onBattlefield(1, 'elves')).toBeUndefined()
      const bears = game.onBattlefield(1, 'bears')
      expect(bears).toBeDefined()
      expect(game.view(bears).power).toBe(3)
    })
    it('needs a creature to sacrifice', () => {
      const game = table()
      game.mana()
      expect(game.castRaw(1, 'Neoform', 'neoform', {}, {}).ok).toBe(false)
    })
  })
})

describe("s7m-parallax-nexus", () => {
  // S7M: Parallax Nexus: a fade-counter cost makes the opponent exile a card from their hand (sorcery speed); when it leaves, each player gets their exiled cards back.
  const NAMES = ['Parallax Nexus', 'Island', 'Grizzly Bears', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    // The card map leaves out the catalog's keyword values (Fading 5): add them from the profiles.
    for (const profile of await loadCommanderCardProfiles(NAMES) as any[]) {
      cards.set(profile.name, { ...cards.get(profile.name), keywordValues: profile.keywordValues, keywordCosts: profile.keywordCosts })
    }
  })
  const table = () => familyTable(cards) as any

  describe('S7M Parallax Nexus', () => {
    const setup = () => {
      const game = table()
      const nexus = game.put(1, 'Parallax Nexus', 'nexus'); nexus.fadeCounters = 5
      game.put(2, 'Island', 'h1', 'handCards'); game.put(2, 'Grizzly Bears', 'h2', 'handCards')
      return game
    }
    it('removes a fade counter and makes the target opponent exile a card of their choice from hand', () => {
      const game = setup()
      game.act('nexus', { targetSeatId: 2 }, ['h2'])
      expect(game.find('nexus').fadeCounters).toBe(4)
      expect(game.zone(2, 'exileCards')).toEqual(['h2'])
      expect(game.zone(2, 'handCards')).toEqual(['h1'])
    })
    it('enters with five fade counters (Fading 5) and loses one at your upkeep', () => {
      const game = table()
      game.run('Parallax Nexus')
      const nexus = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Parallax Nexus')
      expect(nexus.fadeCounters).toBe(5)
      game.step('untap')
      game.drain([])
      expect(nexus.fadeCounters).toBe(4)
    })
    it('can only be activated as a sorcery, and with a fade counter', () => {
      const game = setup()
      game.state.step = 'combat'
      expect(game.activate('nexus', { targetSeatId: 2 }).ok).toBe(false)
      const empty = setup()
      empty.find('nexus').fadeCounters = 0
      expect(empty.activate('nexus', { targetSeatId: 2 }).ok).toBe(false)
    })
    it('returns the exiled cards to their owners\' hands when it leaves the battlefield, not cards exiled in another way', () => {
      const game = setup()
      game.put(1, 'Island', 'mine', 'exileCards')
      game.act('nexus', { targetSeatId: 2 }, ['h2'])
      game.act('nexus', { targetSeatId: 2 }, [])
      expect(game.zone(2, 'handCards')).toEqual([])
      const events: any[] = []
      destroyForRules(game.seats, game.state, findBattlefieldCard(game.seats, 'nexus'), {}, events)
      game.trigger(events)
      game.drain([])
      expect(game.onBattlefield(1, 'nexus')).toBeUndefined()
      expect(game.zone(2, 'handCards').sort()).toEqual(['h1', 'h2'])
      expect(game.zone(1, 'exileCards')).toEqual(['mine'])
    })
  })
})

describe("s7n-elemental-uprising", () => {
  // S7N: Elemental Uprising makes a land you control a 4/4 Elemental creature with haste that must be blocked this turn if able.
  const NAMES = ['Elemental Uprising', 'Forest', 'Island', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('S7N Elemental Uprising', () => {
    it('turns the land into a 4/4 Elemental creature with haste that must be blocked, and it is still a land', () => {
      const game = table()
      game.put(1, 'Forest', 'forest')
      game.run('Elemental Uprising', { targetCardId: 'forest' })
      const view = game.view(game.find('forest'))
      expect([view.power, view.toughness]).toEqual([4, 4])
      expect(view.typeLine).toMatch(/Land/)
      expect(view.typeLine).toMatch(/Creature/)
      expect(view.typeLine).toMatch(/Elemental/)
      expect(view.keywords).toEqual(expect.arrayContaining(['Haste', 'Must be blocked if able']))
    })
    it('can only target a land you control', () => {
      const game = table()
      game.put(1, 'Forest', 'forest'); game.put(2, 'Island', 'theirs'); game.put(1, 'Grizzly Bears', 'bears')
      expect(game.castRaw(1, 'Elemental Uprising', 'a', { targetCardId: 'theirs' }).ok).toBe(false)
      expect(game.castRaw(1, 'Elemental Uprising', 'b', { targetCardId: 'bears' }).ok).toBe(false)
    })
  })
})

describe("s7o-ixalans-binding", () => {
  // S7O: Ixalan's Binding exiles a nonland permanent an opponent controls until it leaves; opponents can't cast spells with the exiled card's name.
  const NAMES = ["Ixalan's Binding", 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  const cast = (game: any, seatId: number, name: string, id: string) => {
    game.state.activeSeatId = seatId
    game.state.stack = []
    game.mana()
    return game.castRaw(seatId, name, id, {})
  }

  describe("S7O Ixalan's Binding", () => {
    it('exiles the target and stops opponents from casting spells with that name, but not other names or its controller', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      game.run("Ixalan's Binding", {}, {}, ['giant'])
      expect(game.zone(2, 'exileCards')).toContain('giant')
      expect(cast(game, 2, 'Hill Giant', 'again').ok).toBe(false)
      expect(cast(game, 2, 'Grizzly Bears', 'bears').ok).toBe(true)
      // Your opponents only: its controller can cast a Hill Giant.
      expect(cast(game, 1, 'Hill Giant', 'mine').ok).toBe(true)
    })
    it('can only exile a nonland permanent an opponent controls: with none, nothing is exiled', () => {
      const game = table()
      game.put(2, 'Island', 'land'); game.put(1, 'Hill Giant', 'mine')
      game.run("Ixalan's Binding", {}, {}, [])
      expect(game.onBattlefield(2, 'land')).toBeDefined()
      expect(game.onBattlefield(1, 'mine')).toBeDefined()
      expect(game.zone(2, 'exileCards')).toEqual([])
    })
    it('lets opponents cast the name again, and returns the permanent, when it leaves the battlefield', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      game.run("Ixalan's Binding", {}, {}, ['giant'])
      const binding = game.seats[0].battlefieldCards.find((card: any) => card.name === "Ixalan's Binding")
      const events: any[] = []
      destroyForRules(game.seats, game.state, findBattlefieldCard(game.seats, binding.id), {}, events)
      game.trigger(events)
      game.drain([])
      expect(game.onBattlefield(2, 'giant')).toBeDefined()
      expect(cast(game, 2, 'Hill Giant', 'again').ok).toBe(true)
    })
  })
})

describe("s7p-ardenn", () => {
  // S7P: Ardenn attaches any number of Auras and Equipment you control to a target permanent at the beginning of combat on your turn.
  const NAMES = ['Ardenn, Intrepid Archaeologist', 'Bonesplitter', 'Pacifism', 'Grizzly Bears', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('S7P Ardenn, Intrepid Archaeologist', () => {
    it('moves the chosen Equipment and Auras onto the target at the beginning of combat on your turn', () => {
      const game = table()
      game.put(1, 'Ardenn, Intrepid Archaeologist', 'ardenn'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Bonesplitter', 'bone').attachedToCardId = 'ardenn'
      game.put(1, 'Pacifism', 'pacifism').attachedToCardId = 'giant'
      game.step('precombatMain')
      game.drain(['bears', ['bone', 'pacifism']])
      expect(game.find('bone').attachedToCardId).toBe('bears')
      expect(game.find('pacifism').attachedToCardId).toBe('bears')
    })
    it('may attach none', () => {
      const game = table()
      game.put(1, 'Ardenn, Intrepid Archaeologist', 'ardenn'); game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Bonesplitter', 'bone').attachedToCardId = 'ardenn'
      game.step('precombatMain')
      game.drain(['bears', []])
      expect(game.find('bone').attachedToCardId).toBe('ardenn')
    })
    it('does nothing at the beginning of combat on an opponent\'s turn', () => {
      const game = table()
      game.put(1, 'Ardenn, Intrepid Archaeologist', 'ardenn'); game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Bonesplitter', 'bone').attachedToCardId = 'ardenn'
      game.step('precombatMain', 2)
      expect(game.state.stack.length).toBe(0)
      expect(game.state.pendingKeywordChoice).toBeFalsy()
      expect(game.find('bone').attachedToCardId).toBe('ardenn')
    })
  })
})

describe("s7q-etherium-pteramander", () => {
  // S7Q: Etherium Pteramander can block only creatures with flying, and its Adapt 4 costs {1} less for each other artifact you control.
  const NAMES = ['Etherium Pteramander', 'Sol Ring', 'Mind Stone', 'Grizzly Bears', 'Serra Angel', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const pool = (extra: Record<string, number>) => ({ white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...extra })
  const adapt = (game: any) => activateLandAbility(game.seats, game.state, 1, 'ptera', 0) as any

  describe('S7Q Etherium Pteramander', () => {
    it('Adapt 4 costs {6}{B} with no other artifact, {1} less for each other artifact you control (not itself)', () => {
      const none = table()
      none.put(1, 'Etherium Pteramander', 'ptera')
      none.seats[0].manaCounters = pool({ black: 1, colorless: 5 })
      expect(adapt(none).ok).toBe(false)
      none.seats[0].manaCounters = pool({ black: 1, colorless: 6 })
      expect(adapt(none).ok).toBe(true)
      const two = table()
      two.put(1, 'Etherium Pteramander', 'ptera'); two.put(1, 'Sol Ring', 'ring'); two.put(1, 'Mind Stone', 'stone')
      two.seats[0].manaCounters = pool({ black: 1, colorless: 3 })
      expect(adapt(two).ok).toBe(false)
      two.seats[0].manaCounters = pool({ black: 1, colorless: 4 })
      const done = adapt(two)
      expect(done.ok, done.error).toBe(true)
      two.drain([])
      expect(two.find('ptera').plusOneCounters ?? two.find('ptera').counters?.['+1/+1']).toBe(4)
    })
    it('does not adapt again with +1/+1 counters on it', () => {
      const game = table()
      game.put(1, 'Etherium Pteramander', 'ptera'); game.find('ptera').counters = { '+1/+1': 1 }
      game.seats[0].manaCounters = pool({ black: 1, colorless: 6 })
      expect(adapt(game).ok).toBe(true)
      game.drain([])
      expect(game.find('ptera').plusOneCounters ?? game.find('ptera').counters?.['+1/+1']).toBe(1)
    })
    it('can block only creatures with flying', () => {
      const game = table()
      game.put(1, 'Etherium Pteramander', 'ptera'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Serra Angel', 'angel')
      expect(game.view(game.find('ptera')).keywords).toContain('Flying')
      game.state.activeSeatId = 2
      game.state.step = 'declareBlockers'
      game.state.attackers = [{ cardId: 'giant', seatId: 2, defenderSeatId: 1 }, { cardId: 'angel', seatId: 2, defenderSeatId: 1 }]
      expect((declareBlocker(game.seats, game.state, 1, 'ptera', 'giant') as any).ok).toBe(false)
      expect((declareBlocker(game.seats, game.state, 1, 'ptera', 'angel') as any).ok).toBe(true)
    })
  })
})
