// Consolidated test suite (20 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { expireEndOfTurnEffects, performStateBasedActions } from '../server/rules-state.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { getCardLandRulesDefinition, refreshBattlefieldRuleEffects, getBattlefieldTriggeredAbilities, getCardSpellDefinition, getCardSpellSummary, getCardLandRulesDefinitions } from '../server/card-rules.mjs'
import { tapBasicLandForMana, playBasicLand } from '../server/rules-mana.mjs'
import { clientCastOptions, clientCastTargets, findCastCard } from '../server/rules-casting/client-cast.mjs'
import { castSpell, activateLandAbility, resolveWardPayment, activateKeywordAbility } from '../server/rules-engine.mjs'
import { addTargetGroup } from '../src/features/target-group-prompt'
import { chooseTargetGroup } from './support/target-group-sync'
import { craftTable as b2Table, pool as __imp_pool_1 } from './support/table-helpers'
import { attack } from './support/combat-table'
import { getLandManaAbilityOptions } from '../server/rules-characteristics.mjs'
import { twoFacedTable as __imp_table_2 } from './support/table-helpers'
import { castSpell as __imp_castSpell_3 } from '../server/rules-casting.mjs'
import { nextStep } from './support/combat-table'

describe("b29-neurok-transmuter", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Neurok Transmuter', 'Grizzly Bears', 'Ornithopter', 'Shatter', 'Steel Overseer']) })
  const view = (game: any, id: string) => game.view(game.find(id))

  describe('B29J Neurok Transmuter', () => {
    it('{U}: a creature becomes an artifact in addition to its other types until end of turn (Shatter can destroy it)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Neurok Transmuter', 'transmuter'); game.put(2, 'Grizzly Bears', 'bears')
      game.act('transmuter', { index: 0, targetCardId: 'bears' })
      expect(view(game, 'bears').typeLine).toMatch(/Artifact Creature — Bear|Creature Artifact — Bear/)
      expireEndOfTurnEffects(game.state, game.seats)
      expect(view(game, 'bears').typeLine).toBe('Creature — Bear')
      game.act('transmuter', { index: 0, targetCardId: 'bears' })
      const shatter = game.castRaw(2, 'Shatter', 'shatter', { targetCardId: 'bears' }); expect(shatter.ok, shatter.error).toBe(true)
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('bears')
    })
    it("{U}: an artifact creature becomes blue and isn't an artifact until end of turn; Shatter can't target it", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Neurok Transmuter', 'transmuter'); game.put(2, 'Ornithopter', 'thopter')
      game.act('transmuter', { index: 1, targetCardId: 'thopter' })
      expect(view(game, 'thopter').typeLine).toBe('Creature — Thopter')
      expect(view(game, 'thopter').colors).toEqual(['U'])
      game.state.activeSeatId = 2
      expect(game.castRaw(2, 'Shatter', 'shatter', { targetCardId: 'thopter' }).ok).toBe(false)
      expireEndOfTurnEffects(game.state, game.seats)
      expect(view(game, 'thopter').typeLine).toBe('Artifact Creature — Thopter')
      expect(view(game, 'thopter').colors).toEqual([])
    })
    it('the second ability needs an artifact creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Neurok Transmuter', 'transmuter'); game.put(2, 'Grizzly Bears', 'bears')
      expect(game.activate('transmuter', { index: 1, targetCardId: 'bears' }).ok).toBe(false)
    })
  })
})

describe("b29-nine-lives", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Nine Lives', 'Shock', 'Tranquility', 'Hill Giant']) })
  const shockMe = (game: any, id: string) => {
    game.state.activeSeatId = 2
    const cast = game.castRaw(2, 'Shock', id, { targetSeatId: 1 }); expect(cast.ok, cast.error).toBe(true)
    game.drain()
  }
  const lost = (game: any) => game.seats[0].isEliminated === true || game.seats[0].pendingLossReason === 'effect' || game.state.winnerSeatId === 2

  describe('B29P Nine Lives', () => {
    it('two Shocks at you are prevented and put two incarnation counters on it', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Nine Lives', 'lives')
      shockMe(game, 's1'); shockMe(game, 's2')
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(getCounterAmount(game.find('lives'), 'incarnation')).toBe(2)
      expect(lost(game)).toBe(false)
    })
    it('damage to your creature is not prevented', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Nine Lives', 'lives'); game.put(1, 'Hill Giant', 'giant')
      game.state.activeSeatId = 2
      expect(game.castRaw(2, 'Shock', 's1', { targetCardId: 'giant' }).ok).toBe(true); game.drain()
      expect(game.find('giant').damageMarked).toBe(2)
      expect(getCounterAmount(game.find('lives'), 'incarnation')).toBe(0)
    })
    it('the ninth counter exiles it, and then you lose the game', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Nine Lives', 'lives')
      for (let index = 0; index < 8; index += 1) shockMe(game, `s${index}`)
      expect(getCounterAmount(game.find('lives'), 'incarnation')).toBe(8)
      expect(lost(game)).toBe(false)
      shockMe(game, 's8')
      // The state trigger is checked when a player would receive priority (the game's state check).
      game.trigger([{ type: 'state-check' }]); game.drain()
      // Exiled, its leave trigger makes you lose (a player who loses leaves the game with their cards, 800.4a).
      expect(game.find('lives')).toBeUndefined()
      expect(lost(game)).toBe(true)
    })
    it("destroyed (hexproof: by Tranquility, which doesn't target), it also makes you lose the game", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Nine Lives', 'lives')
      game.state.activeSeatId = 2
      expect(game.castRaw(2, 'Tranquility', 'tranq').ok).toBe(true); game.drain()
      expect(game.find('lives')).toBeUndefined()
      expect(lost(game)).toBe(true)
    })
  })
})

describe("b29-observed-stasis", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Observed Stasis', 'Serra Angel', 'Grizzly Bears', 'Hill Giant', 'Island']) })

  describe('B29O Observed Stasis', () => {
    it("flashed onto an attacker: removed from combat, two cards for the opponent's two tapped creatures, loses flying, can't block", () => {
      const game = familyTable(cards) as any
      game.put(2, 'Serra Angel', 'angel'); game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      for (let index = 0; index < 4; index += 1) game.put(1, 'Island', `lib-${index}`, 'mainDeck')
      game.attackAs(2, 'bears', 'giant')
      game.mana(); game.state.prioritySeatId = 1
      const hand = game.zone(1, 'handCards').length
      const cast = game.castRaw(1, 'Observed Stasis', 'stasis', { targetCardId: 'giant' }); expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.find('stasis').attachedToCardId).toBe('giant')
      expect(game.state.attackers.map((attack: any) => attack.cardId)).toEqual(['bears'])
      expect(game.zone(1, 'handCards').length).toBe(hand + 2)
    })
    it("the enchanted creature loses all abilities and can't attack", () => {
      const game = familyTable(cards) as any
      game.put(2, 'Serra Angel', 'angel')
      const cast = game.castRaw(1, 'Observed Stasis', 'stasis', { targetCardId: 'angel' }); expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.view(game.find('angel')).keywords).not.toContain('Flying')
      // RV46: a block restriction, not a keyword that a later "loses all abilities" would take away (tests/rv46-p2-review.test.ts).
      expect(game.view(game.find('angel')).cantBlockAttackerFilters).toHaveLength(1)
      expect(() => game.attackAs(2, 'angel')).toThrow()
    })
    it("can't enchant your own creature", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'mine')
      expect(game.castRaw(1, 'Observed Stasis', 'stasis', { targetCardId: 'mine' }).ok).toBe(false)
    })
  })
})

describe("b29-overabundance", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Overabundance', 'Forest', 'Island', 'Grizzly Bears']) })
  const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const land = (game: any, seatId: number, name: string, id: string) => { const card = game.put(seatId, name, id); card.landRulesDefinition = getCardLandRulesDefinition(card); return card }
  const tap = (game: any, seatId: number, id: string) => {
    refreshBattlefieldRuleEffects(game.seats, game.state)
    game.seats[seatId - 1].manaCounters = { ...EMPTY }; game.state.prioritySeatId = seatId
    const done: any = tapBasicLandForMana(game.seats, game.state, seatId, id); expect(done.ok, done.error).toBe(true)
    game.drain()
    return Object.fromEntries(Object.entries(game.seats[seatId - 1].manaCounters).filter(([, amount]) => (amount as number) > 0))
  }

  describe('B29Y Overabundance', () => {
    it('each player tapping a land gets one more of that mana and is dealt 1 damage (twice: 2)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Overabundance', 'over'); land(game, 1, 'Forest', 'f1'); land(game, 1, 'Forest', 'f2'); land(game, 2, 'Island', 'i2')
      expect(tap(game, 1, 'f1')).toEqual({ green: 2 })
      expect(tap(game, 1, 'f2')).toEqual({ green: 2 })
      expect(game.seats[0].lifeTotal).toBe(18)
      expect(tap(game, 2, 'i2')).toEqual({ blue: 2 })
      expect(game.seats[1].lifeTotal).toBe(19)
    })
    it('without it, a land makes one mana and nobody is dealt damage', () => {
      const game = familyTable(cards) as any
      land(game, 1, 'Forest', 'f1')
      expect(tap(game, 1, 'f1')).toEqual({ green: 1 })
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })
})

describe("b29-patrons-offering", () => {
  const NAMES = ['Patron of the Nezumi', 'Patron of the Moon', 'Patron of the Orochi', 'Nezumi Cutthroat', 'Soratami Mirror-Guard', 'Sakura-Tribe Elder',
    'Grizzly Bears', 'Hill Giant', 'Forest', 'Island', 'Plains', 'Shock', 'Llanowar Elves']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  // The browser's request: the offered creature chosen in the dialog, with askTargetGroups, through client-cast.mjs.
  const clientCast = (game: any, name: string, id: string, payload: any) => {
    game.put(1, name, id, 'handCards')
    game.state.prioritySeatId = 1
    const sent = { cardId: id, ...payload, askTargetGroups: true }
    const card = findCastCard(game.seats, game.state, game.seats[0], 'hand', id)
    return castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(card), clientCastTargets(sent), getBattlefieldTriggeredAbilities,
      { ...clientCastOptions(sent), sourceZone: 'hand' } as any) as any
  }
  // During the opponent's turn, with a spell on the stack: only instant timing.
  const instantTiming = (game: any) => { game.state.activeSeatId = 2; game.state.step = 'beginningOfCombat' }

  describe('B29N Offering', () => {
    it.each([
      ['Patron of the Nezumi', 'Nezumi Cutthroat', { black: 1, colorless: 4 }],
      ['Patron of the Moon', 'Soratami Mirror-Guard', { blue: 1, colorless: 2 }],
      ['Patron of the Orochi', 'Sakura-Tribe Elder', { green: 1, colorless: 5 }],
    ] as const)('%s is cast at instant speed by sacrificing a %s and paying the difference', (patron, offered, mana) => {
      const game = familyTable(cards) as any
      game.put(1, offered, 'offered'); instantTiming(game)
      const summary: any = getCardSpellSummary(game.put(1, patron, 'peek', 'handCards'), game.seats, game.state, 1)
      expect([summary.offering, summary.offeringSubtype]).toEqual([true, expect.any(String)])
      game.seats[0].manaCounters = { ...EMPTY, ...mana }
      const cast = clientCast(game, patron, 'patron', { offeringSacrificeCardId: 'offered' })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toEqual(EMPTY)
      expect(game.zone(1, 'graveyardCards')).toContain('offered')
      game.drain()
      expect(game.find('patron')).toBeTruthy()
    })
    it('without the offering it is a creature spell at sorcery speed; a creature of another type is refused', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); instantTiming(game)
      game.seats[0].manaCounters = { ...EMPTY, colorless: 9, black: 2 }
      expect(clientCast(game, 'Patron of the Nezumi', 'p1', {}).ok).toBe(false)
      expect(clientCast(game, 'Patron of the Nezumi', 'p2', { offeringSacrificeCardId: 'bears' }).ok).toBe(false)
      expect(game.find('bears')).toBeTruthy()
    })
  })

  describe('B29N Patron of the Nezumi', () => {
    it("each permanent put into an opponent's graveyard makes that player lose 1 life (two creatures: 2); yours don't", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Patron of the Nezumi', 'patron'); game.put(2, 'Grizzly Bears', 'b1'); game.put(2, 'Hill Giant', 'b2'); game.put(1, 'Llanowar Elves', 'mine')
      game.kill('b1'); game.kill('b2'); game.drain()
      expect(game.seats[1].lifeTotal).toBe(18)
      game.kill('mine'); game.drain()
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('B29N Patron of the Moon', () => {
    it('{1}: up to two land cards from your hand onto the battlefield tapped', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Patron of the Moon', 'patron')
      for (const [index, name] of ['Island', 'Forest', 'Plains'].entries()) game.put(1, name, `land-${index}`, 'handCards')
      game.put(1, 'Shock', 'shock', 'handCards')
      game.act('patron', {}, [['land-0', 'land-2']])
      expect(game.find('land-0')?.rotation).toBe(90); expect(game.find('land-2')?.rotation).toBe(90)
      expect(game.zone(1, 'handCards').sort()).toEqual(['land-1', 'shock'])
    })
  })

  describe('B29N Patron of the Orochi', () => {
    it('{T}: untaps all Forests and all green creatures (any controller), only once each turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Patron of the Orochi', 'patron')
      for (const [id, name, seat] of [['f1', 'Forest', 1], ['f2', 'Forest', 2], ['i1', 'Island', 1], ['elves', 'Llanowar Elves', 2], ['giant', 'Hill Giant', 1]] as const) {
        game.put(seat, name, id).rotation = 90
      }
      game.act('patron')
      expect(['f1', 'f2', 'elves', 'i1', 'giant'].map((id) => game.find(id).rotation)).toEqual([0, 0, 0, 90, 90])
      game.find('patron').rotation = 0
      expect(game.activate('patron').ok).toBe(false)
    })
  })
})

describe("b29-phyrexian-unlife", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Phyrexian Unlife', 'Lightning Bolt', 'Shock', 'Naturalize']) })
  const hit = (game: any, name: string, id: string) => {
    game.state.activeSeatId = 2; game.mana()
    const cast = game.castRaw(2, name, id, { targetSeatId: 1 }); expect(cast.ok, cast.error).toBe(true); game.drain()
  }

  describe('B29U Phyrexian Unlife', () => {
    it('at 1 life, a Bolt takes you to -2 and you stay in; then two Shocks give 4 poison counters and no life loss', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Phyrexian Unlife', 'unlife'); game.seats[0].lifeTotal = 1
      hit(game, 'Lightning Bolt', 'bolt')
      expect(game.seats[0].lifeTotal).toBe(-2)
      performStateBasedActions(game.seats, game.state, [])
      expect(game.seats[0].isEliminated ?? false).toBe(false)
      hit(game, 'Shock', 's1'); hit(game, 'Shock', 's2')
      expect([game.seats[0].lifeTotal, game.seats[0].poisonCounters]).toEqual([-2, 4])
    })
    it('above 0 life damage is dealt normally', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Phyrexian Unlife', 'unlife')
      hit(game, 'Shock', 's1')
      expect([game.seats[0].lifeTotal, game.seats[0].poisonCounters ?? 0]).toEqual([18, 0])
    })
    it('without it, 0 life loses the game', () => {
      const game = familyTable(cards) as any
      game.seats[0].lifeTotal = 1
      hit(game, 'Lightning Bolt', 'bolt')
      performStateBasedActions(game.seats, game.state, [])
      expect(game.seats[0].isEliminated === true || game.state.winnerSeatId === 2).toBe(true)
    })
  })
})

describe("b29-quarum-trench-gnomes", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Quarum Trench Gnomes', 'Plains', 'Tundra', 'Island']) })
  const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const land = (game: any, seatId: number, name: string, id: string) => { const card = game.put(seatId, name, id); card.landRulesDefinition = getCardLandRulesDefinition(card); return card }
  const tap = (game: any, seatId: number, id: string, color?: string) => {
    const seat = game.seats[seatId - 1]; seat.manaCounters = { ...EMPTY }; game.state.prioritySeatId = seatId
    game.find(id).rotation = 0
    const result: any = tapBasicLandForMana(game.seats, game.state, seatId, id, color); expect(result.ok, result.error).toBe(true)
    return Object.fromEntries(Object.entries(seat.manaCounters).filter(([, amount]) => (amount as number) > 0))
  }

  describe('B29V Quarum Trench Gnomes', () => {
    it("{T}: the opponent's target Plains makes {C} instead of {W}, on later turns too", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Quarum Trench Gnomes', 'gnomes'); land(game, 2, 'Plains', 'plains')
      expect(tap(game, 2, 'plains')).toEqual({ white: 1 })
      game.state.prioritySeatId = 1; game.act('gnomes', { targetCardId: 'plains' })
      expect(tap(game, 2, 'plains')).toEqual({ colorless: 1 })
      game.state.turnNumber += 3
      expect(tap(game, 2, 'plains')).toEqual({ colorless: 1 })
    })
    it('a Tundra still makes {U}; only its white mana becomes colorless', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Quarum Trench Gnomes', 'gnomes'); land(game, 1, 'Tundra', 'tundra')
      game.act('gnomes', { targetCardId: 'tundra' })
      expect(tap(game, 1, 'tundra', 'blue')).toEqual({ blue: 1 })
      // Its white option is now offered as colorless.
      expect(tap(game, 1, 'tundra', 'colorless')).toEqual({ colorless: 1 })
    })
    it('a land that left the battlefield and came back is a new object (400.7): white again; an Island is not a target', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Quarum Trench Gnomes', 'gnomes'); land(game, 2, 'Plains', 'plains'); land(game, 2, 'Island', 'island')
      game.act('gnomes', { targetCardId: 'plains' })
      game.find('plains').battlefieldExits = (game.find('plains').battlefieldExits ?? 0) + 1
      expect(tap(game, 2, 'plains')).toEqual({ white: 1 })
      game.find('gnomes').rotation = 0; game.state.prioritySeatId = 1
      expect(game.activate('gnomes', { targetCardId: 'island' }).ok).toBe(false)
    })
  })
})

describe("b29-rain-of-riches", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Rain of Riches', 'Hill Giant', 'Grizzly Bears', 'Shock', 'Llanowar Elves']) })
  const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const crack = (game: any, id: string, color: string) => {
    game.state.prioritySeatId = 1
    const done: any = activateLandAbility(game.seats, game.state, 1, id, 0, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, color)
    expect(done.ok, done.error).toBe(true); game.drain()
  }
  const cascades = (game: any) => game.state.stack.filter((item: any) => /cascade/i.test(String(item.label ?? ''))).length
  const setup = () => {
    const game = familyTable(cards) as any
    game.seats[0].mainDeck = []
    game.put(1, 'Grizzly Bears', 'lib-bears', 'mainDeck')
    game.enter('Rain of Riches', 'rain'); game.drain()
    game.seats[0].manaCounters = { ...EMPTY }; game.seats[0].landManaProvenance = []
    return game
  }
  const treasures = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure')

  describe('B29Z Rain of Riches', () => {
    it('enters with two Treasures; the first spell paid with Treasure mana has cascade, the second does not', () => {
      const game = setup()
      expect(treasures(game)).toHaveLength(2)
      const [t1, t2] = treasures(game).map((card: any) => card.id)
      crack(game, t1, 'red'); game.seats[0].manaCounters.colorless = 3
      const giant = game.castRaw(1, 'Hill Giant', 'giant'); expect(giant.ok, giant.error).toBe(true)
      expect(cascades(game)).toBe(1)
      game.state.stack = []; game.state.pendingKeywordChoice = null
      crack(game, t2, 'red')
      const shock = game.castRaw(1, 'Shock', 'shock', { targetSeatId: 2 }); expect(shock.ok, shock.error).toBe(true)
      expect(cascades(game)).toBe(0)
    })
    it('a spell paid without Treasure mana has no cascade, and does not use up the first Treasure-paid spell', () => {
      const game = setup()
      game.seats[0].manaCounters = { ...EMPTY, green: 1 }
      const elves = game.castRaw(1, 'Llanowar Elves', 'elves'); expect(elves.ok, elves.error).toBe(true)
      expect(cascades(game)).toBe(0)
      game.state.stack = []
      crack(game, treasures(game)[0].id, 'red'); game.seats[0].manaCounters.colorless = 3
      expect(game.castRaw(1, 'Hill Giant', 'giant').ok).toBe(true)
      expect(cascades(game)).toBe(1)
    })
  })
})

describe("b29-reweave", () => {
  const NAMES = ['Reweave', 'Glacial Ray', 'Hill Giant', 'Grizzly Bears', 'Shock', 'Forest', 'Sol Ring', 'Llanowar Elves']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = []
    // The last card is the top.
    for (const [index, name] of names.entries()) game.put(seatId, name, `lib-${index}`, 'mainDeck')
  }

  describe('B29I Reweave', () => {
    it('{5}{U}: the controller sacrifices the creature and puts the first creature card revealed onto the battlefield, then shuffles', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      library(game, 2, ['Llanowar Elves', 'Grizzly Bears', 'Shock', 'Forest'])
      game.seats[0].manaCounters = { ...EMPTY, blue: 1, colorless: 5 }
      const cast = game.castRaw(1, 'Reweave', 'reweave', { targetCardId: 'giant' }); expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toEqual(EMPTY)
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      expect(game.seatOf('lib-1')).toBe(2)
      expect(game.find('lib-0')).toBeUndefined()
      expect(game.zone(2, 'mainDeck').sort()).toEqual(['lib-0', 'lib-2', 'lib-3'])
    })
    it('an artifact finds only an artifact card; with none, nothing enters', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Sol Ring', 'ring')
      library(game, 2, ['Grizzly Bears', 'Forest'])
      const cast = game.castRaw(1, 'Reweave', 'reweave', { targetCardId: 'ring' }); expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('ring')
      expect(game.zone(2, 'battlefieldCards')).toEqual([])
      expect(game.zone(2, 'mainDeck')).toHaveLength(2)
    })
    it('spliced onto Glacial Ray for {2}{U}{U}: both effects, and Reweave stays in hand', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Reweave', 'reweave', 'handCards')
      library(game, 2, ['Grizzly Bears'])
      game.seats[0].manaCounters = { ...EMPTY, red: 1, blue: 2, colorless: 3 }
      const cast = game.castRaw(1, 'Glacial Ray', 'ray', { targetSeatId: 2 }, { spliceCardIds: ['reweave'] }); expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toEqual(EMPTY)
      game.answer(1, { value: 'giant' })
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      expect(game.seatOf('lib-0')).toBe(2)
      expect(game.zone(1, 'handCards')).toContain('reweave')
    })
    it('the splice is refused without its cost', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Reweave', 'reweave', 'handCards')
      game.seats[0].manaCounters = { ...EMPTY, red: 1, blue: 1, colorless: 3 }
      expect(game.castRaw(1, 'Glacial Ray', 'ray', { targetSeatId: 2 }, { spliceCardIds: ['reweave'] }).ok).toBe(false)
    })
  })
})

describe("b29-taigam", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Taigam, Ojutai Master', 'Shock', 'Counterspell', 'Grizzly Bears', 'Shivan Dragon']) })

  describe('B29M Taigam, Ojutai Master', () => {
    it('after Taigam attacked, an instant cast from hand gains rebound: exiled as it resolves', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Taigam, Ojutai Master', 'taigam')
      game.attack('taigam'); game.mana()
      const shock = game.castRaw(1, 'Shock', 'shock', { targetSeatId: 2 }); expect(shock.ok, shock.error).toBe(true)
      game.trigger(shock.events ?? []); game.drain()
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.zone(1, 'exileCards')).toContain('shock')
      expect(game.zone(1, 'graveyardCards')).not.toContain('shock')
    })
    it('without an attack this turn the spell goes to the graveyard', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Taigam, Ojutai Master', 'taigam')
      const shock = game.castRaw(1, 'Shock', 'shock', { targetSeatId: 2 }); expect(shock.ok, shock.error).toBe(true)
      game.trigger(shock.events ?? []); game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('shock')
    })
    it("its instant and Dragon spells can't be countered; a creature spell that isn't a Dragon can", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Taigam, Ojutai Master', 'taigam')
      const shock = game.castRaw(1, 'Shock', 'shock', { targetSeatId: 2 }); expect(shock.ok, shock.error).toBe(true)
      const shockOnStack = game.state.stack.at(-1)
      game.state.prioritySeatId = 2
      // Counterspell can't counter it (the engine refuses it as a target, or it resolves doing nothing).
      game.castRaw(2, 'Counterspell', 'counter', { stackObjectId: shockOnStack.id })
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(18)
      const dragon = game.castRaw(1, 'Shivan Dragon', 'dragon'); expect(dragon.ok, dragon.error).toBe(true)
      game.state.prioritySeatId = 2
      expect(game.castRaw(2, 'Counterspell', 'counter2', { stackObjectId: game.state.stack.at(-1).id }).ok).toBe(true)
      game.drain()
      expect(game.find('dragon')).toBeTruthy()
      const bears = game.castRaw(1, 'Grizzly Bears', 'bears'); expect(bears.ok, bears.error).toBe(true)
      game.state.prioritySeatId = 2
      expect(game.castRaw(2, 'Counterspell', 'counter3', { stackObjectId: game.state.stack.at(-1).id }).ok).toBe(true)
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
    })
  })
})

describe("b29-the-warring-triad", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['The Warring Triad', 'Island', 'Shock']) })
  const graveyard = (game: any, count: number) => { for (let index = 0; index < count; index += 1) game.put(1, 'Island', `gy-${index}`, 'graveyardCards') }

  describe('B29S The Warring Triad', () => {
    it("with seven cards in your graveyard it isn't a creature (no God type); with eight it is a 5/5 creature", () => {
      const game = familyTable(cards) as any
      game.put(1, 'The Warring Triad', 'triad'); graveyard(game, 7)
      expect(game.view(game.find('triad')).typeLine).toBe('Legendary Artifact')
      game.put(1, 'Island', 'gy-8', 'graveyardCards')
      const view = game.view(game.find('triad'))
      expect(view.typeLine).toBe('Legendary Artifact Creature — God')
      expect([view.power, view.toughness]).toEqual([5, 5])
    })
    it('{T}, mill a card: the target opponent adds the mana of the color they choose; your library loses its top card', () => {
      const game = familyTable(cards) as any
      game.put(1, 'The Warring Triad', 'triad'); game.put(1, 'Shock', 'top', 'mainDeck')
      const used = game.activate('triad', { targetSeatId: 2 }); expect(used.ok, used.error).toBe(true)
      game.drain(['red'])
      expect(game.zone(1, 'graveyardCards')).toContain('top')
      // (The table fills every pool with 20 of each before an activation.)
      expect([game.seats[1].manaCounters.red, game.seats[1].manaCounters.blue]).toEqual([21, 20])
    })
    it('cannot be activated when tapped', () => {
      const game = familyTable(cards) as any
      game.put(1, 'The Warring Triad', 'triad').rotation = 90
      expect(game.activate('triad', { targetSeatId: 1 }).ok).toBe(false)
    })
  })
})

describe("b29-tiered", () => {
  const TIERED = ["Cloud's Limit Break", 'Fire Magic', 'Ice Magic', 'Restoration Magic', 'Thunder Magic', "Tifa's Limit Break", "Vincent's Limit Break"]
  const NAMES = [...TIERED, 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Craw Wurm', 'Sol Ring', 'Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const pool = (game: any, mana: Record<string, number>) => { game.seats[0].manaCounters = { ...EMPTY, ...mana } }
  const table = () => {
    const game = familyTable(cards) as any
    game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Serra Angel', 'angel')
    return game
  }
  // The browser's cast: the chosen mode (radio) and its target, with askTargetGroups, through client-cast.mjs.
  function clientCast(game: any, name: string, payload: any, answers: string[] = []) {
    game.put(1, name, name, 'handCards')
    let targets: any = {}; let options: any = {}
    for (let guard = 0; guard < 6; guard += 1) {
      const sent = { cardId: name, ...payload, ...targets, ...options, askTargetGroups: true }
      game.state.prioritySeatId = 1
      const card = findCastCard(game.seats, game.state, game.seats[0], 'hand', name)
      const response: any = castSpell(game.seats, game.state, 1, name, getCardSpellDefinition(card), clientCastTargets(sent), getBattlefieldTriggeredAbilities,
        { ...clientCastOptions(sent), sourceZone: 'hand' } as any)
      if (!response.targetGroupChoice) return response
      const value: any = chooseTargetGroup(response.targetGroupChoice, name, (seatId) => `Player ${seatId}`, () => answers.shift() ?? '1')
      ;[targets, options] = addTargetGroup(targets, options, response.targetGroupChoice, value)
    }
    throw new Error('The cast never finished.')
  }
  const cast = (game: any, name: string, mode: number, target?: string, mana: Record<string, number> = {}) => {
    pool(game, mana)
    const response = clientCast(game, name, { modeIndexes: [mode], ...(target ? { modeTargets: { [mode]: { targetCardId: target } } } : {}) })
    expect(response.ok, response.error).toBe(true)
    expect(game.seats[0].manaCounters).toEqual(EMPTY)
    game.drain()
    return response
  }
  const refused = (game: any, name: string, choices: any, mana: Record<string, number>) => {
    pool(game, mana)
    game.put(1, name, `${name}-refused`, 'handCards')
    const response = game.castRaw(1, name, `${name}-x`, {}, choices)
    expect(response.ok).toBe(false)
    expect(game.state.stack).toHaveLength(0)
  }
  const tap = (game: any, id: string) => { game.find(id).rotation = 90 }
  const kw = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? [])

  describe("B29A Cloud's Limit Break", () => {
    it('Cross-Slash ({1}{W}) destroys a tapped creature; an untapped one is not a legal target', () => {
      const game = table(); tap(game, 'giant')
      cast(game, "Cloud's Limit Break", 0, 'giant', { white: 1, colorless: 1 })
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      refused(game, "Cloud's Limit Break", { modeIndexes: [0], modeTargets: { 0: { targetCardId: 'angel' } } }, { white: 1, colorless: 1 })
    })
    it('Blade Beam ({2}{W}) destroys two tapped creatures with different controllers, chosen through the target-group prompt', () => {
      const game = table(); tap(game, 'giant'); tap(game, 'bears'); tap(game, 'angel')
      pool(game, { white: 1, colorless: 2 })
      const response = clientCast(game, "Cloud's Limit Break", { modeIndexes: [1] }, ['1,2'])
      expect(response.ok, response.error).toBe(true)
      game.drain()
      const dead = [...game.zone(1, 'graveyardCards'), ...game.zone(2, 'graveyardCards')].filter((id: string) => ['bears', 'giant', 'angel'].includes(id))
      expect(dead.sort()).toEqual(['bears', 'giant'])
      // Two creatures of one controller are refused.
      game.put(2, 'Hill Giant', 'giant2'); game.put(2, 'Craw Wurm', 'wurm'); tap(game, 'giant2'); tap(game, 'wurm')
      pool(game, { white: 1, colorless: 2 })
      expect(game.castRaw(1, "Cloud's Limit Break", 'beam-2', {}, { modeIndexes: [1], modeTargets: { 1: { targetCardIds: ['giant2', 'wurm'] } } }).ok).toBe(false)
    })
    it('Omnislash ({4}{W}{W}) destroys all tapped creatures and only those', () => {
      const game = table(); tap(game, 'giant'); tap(game, 'bears')
      cast(game, "Cloud's Limit Break", 2, undefined, { white: 2, colorless: 4 })
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
      expect(game.find('angel')).toBeTruthy()
    })
    it('needs exactly one mode, and the mode cost', () => {
      const game = table(); tap(game, 'giant')
      refused(game, "Cloud's Limit Break", { modeIndexes: [] }, { white: 6, colorless: 6 })
      refused(game, "Cloud's Limit Break", { modeIndexes: [0, 2], modeTargets: { 0: { targetCardId: 'giant' } } }, { white: 6, colorless: 6 })
      refused(game, "Cloud's Limit Break", { modeIndexes: [2] }, { white: 1, colorless: 1 })
    })
  })

  describe('B29A Fire Magic', () => {
    it.each([[0, 1, { red: 1 }], [1, 2, { red: 1, colorless: 2 }], [2, 3, { red: 1, colorless: 5 }]] as const)('mode %i deals %i damage to each creature', (mode, amount, mana) => {
      const game = table(); game.put(2, 'Craw Wurm', 'wurm')
      cast(game, 'Fire Magic', mode, undefined, mana)
      expect(game.find('wurm').damageMarked).toBe(amount)
      if (amount >= 2) expect(game.zone(1, 'graveyardCards')).toContain('bears')
      else expect(game.find('bears')).toBeTruthy()
      expect(game.seats[1].lifeTotal).toBe(20)
    })
    it('Firaga is not cast without {5}', () => refused(table(), 'Fire Magic', { modeIndexes: [2] }, { red: 1, colorless: 4 }))
  })

  describe('B29A Ice Magic', () => {
    it("Blizzard ({1}{U}) returns the creature to its owner's hand", () => {
      const game = table()
      cast(game, 'Ice Magic', 0, 'giant', { blue: 1, colorless: 1 })
      expect(game.zone(2, 'handCards')).toContain('giant')
    })
    it("Blizzara ({3}{U}): the owner chooses the bottom of their library", () => {
      const game = table(); game.put(2, 'Island', 'top-card', 'mainDeck')
      pool(game, { blue: 1, colorless: 3 })
      expect(clientCast(game, 'Ice Magic', { modeIndexes: [1], modeTargets: { 1: { targetCardId: 'giant' } } }).ok).toBe(true)
      expect(game.state.pendingKeywordChoice).toBeFalsy()
      game.drain(['bottom'])
      // The library's first card is its bottom.
      expect(game.zone(2, 'mainDeck')[0]).toBe('giant')
    })
    it("Blizzara: on top when the owner chooses top", () => {
      const game = table(); game.put(2, 'Island', 'top-card', 'mainDeck')
      cast(game, 'Ice Magic', 1, 'giant', { blue: 1, colorless: 3 })
      const library = game.zone(2, 'mainDeck')
      expect(library[library.length - 1]).toBe('giant')
    })
    it("Blizzaga ({6}{U}{U}) shuffles it into its owner's library", () => {
      const game = table(); game.put(2, 'Island', 'top-card', 'mainDeck')
      cast(game, 'Ice Magic', 2, 'giant', { blue: 2, colorless: 6 })
      expect(game.zone(2, 'mainDeck')).toContain('giant')
      expect(game.find('giant')).toBeFalsy()
    })
  })

  describe('B29A Restoration Magic', () => {
    it('Cure ({W}) gives hexproof and indestructible until end of turn', () => {
      const game = table()
      cast(game, 'Restoration Magic', 0, 'bears', { white: 1 })
      expect(kw(game, 'bears')).toContain('Hexproof'); expect(kw(game, 'bears')).toContain('Indestructible')
      expect(game.seats[0].lifeTotal).toBe(20)
      expireEndOfTurnEffects(game.state, game.seats)
      expect(kw(game, 'bears')).not.toContain('Indestructible')
    })
    it('Cura ({1}{W}) also gains 3 life', () => {
      const game = table()
      cast(game, 'Restoration Magic', 1, 'giant', { white: 1, colorless: 1 })
      expect(kw(game, 'giant')).toContain('Indestructible')
      expect(game.seats[0].lifeTotal).toBe(23)
    })
    it('Curaga ({3}{W}{W}) protects your permanents only and gains 6 life', () => {
      const game = table(); game.put(1, 'Sol Ring', 'ring')
      cast(game, 'Restoration Magic', 2, undefined, { white: 2, colorless: 3 })
      expect(kw(game, 'bears')).toContain('Hexproof'); expect(kw(game, 'ring')).toContain('Indestructible')
      expect(kw(game, 'giant')).not.toContain('Hexproof')
      expect(game.seats[0].lifeTotal).toBe(26)
    })
  })

  describe('B29A Thunder Magic', () => {
    it.each([[0, 2, { red: 1 }], [1, 4, { red: 1, colorless: 3 }], [2, 8, { red: 2, colorless: 5 }]] as const)('mode %i deals %i damage to target creature', (mode, amount, mana) => {
      const game = table(); game.put(2, 'Craw Wurm', 'wurm')
      cast(game, 'Thunder Magic', mode, 'wurm', mana)
      // Craw Wurm is 6/4: 2 damage stays marked, 4 or 8 is lethal.
      if (amount < 4) expect(game.find('wurm').damageMarked).toBe(amount)
      else expect(game.zone(2, 'graveyardCards')).toContain('wurm')
    })
  })

  describe("B29A Tifa's Limit Break", () => {
    const pt = (game: any, id: string) => { const view = game.view(game.find(id)); return [view.power, view.toughness] }
    it('Somersault ({G}) gives +2/+2', () => {
      const game = table(); cast(game, "Tifa's Limit Break", 0, 'giant', { green: 1 })
      expect(pt(game, 'giant')).toEqual([5, 5])
    })
    it('Meteor Strikes ({2}{G}) doubles power and toughness', () => {
      const game = table(); cast(game, "Tifa's Limit Break", 1, 'giant', { green: 1, colorless: 2 })
      expect(pt(game, 'giant')).toEqual([6, 6])
    })
    it('Final Heaven ({6}{G}{G}) triples them, then they end at end of turn', () => {
      const game = table(); cast(game, "Tifa's Limit Break", 2, 'bears', { green: 2, colorless: 6 })
      expect(pt(game, 'bears')).toEqual([6, 6])
      expireEndOfTurnEffects(game.state, game.seats)
      expect(pt(game, 'bears')).toEqual([2, 2])
    })
  })

  describe("B29A Vincent's Limit Break", () => {
    const pt = (game: any, id: string) => { const view = game.view(game.find(id)); return [view.power, view.toughness] }
    it.each([[0, 3, { black: 1, colorless: 1 }], [1, 5, { black: 1, colorless: 2 }], [2, 7, { black: 1, colorless: 4 }]] as const)('mode %i sets base power %i and toughness 2', (mode, power, mana) => {
      const game = table(); cast(game, "Vincent's Limit Break", mode, 'bears', mana)
      expect(pt(game, 'bears')).toEqual([power, 2])
    })
    it('the creature returns tapped when it dies this turn', () => {
      const game = table(); cast(game, "Vincent's Limit Break", 0, 'bears', { black: 1, colorless: 1 })
      // It dies to Thunder Magic's 2 damage (toughness 2), then returns as a new object.
      pool(game, { red: 1 })
      expect(clientCast(game, 'Thunder Magic', { modeIndexes: [0], modeTargets: { 0: { targetCardId: 'bears' } } }).ok).toBe(true)
      game.drain()
      const back = game.find('bears') ?? game.seats[0].battlefieldCards.find((card: any) => card.name === 'Grizzly Bears')
      expect(back).toBeTruthy()
      expect(back.rotation).toBe(90)
      expect(pt(game, back.id)).toEqual([2, 2])
    })
    it("only targets a creature you control", () => {
      refused(table(), "Vincent's Limit Break", { modeIndexes: [0], modeTargets: { 0: { targetCardId: 'giant' } } }, { black: 1, colorless: 1 })
    })
  })
})

describe("b29-upwelling", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Upwelling', 'Grizzly Bears', 'Naturalize']) })
  const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

  describe('B29F Upwelling', () => {
    it("every player's unspent mana stays as steps and phases end", () => {
      const game = familyTable(cards) as any
      game.put(2, 'Upwelling', 'upwelling')
      game.seats[0].manaCounters = { ...EMPTY, green: 2, red: 1 }
      game.seats[1].manaCounters = { ...EMPTY, blue: 3 }
      game.step('precombatMain')
      expect(game.state.step).toBe('beginningOfCombat')
      expect(game.seats[0].manaCounters).toMatchObject({ green: 2, red: 1 })
      expect(game.seats[1].manaCounters.blue).toBe(3)
      game.step('beginningOfCombat')
      expect(game.seats[0].manaCounters).toMatchObject({ green: 2, red: 1 })
    })
    it('the mana empties again once it is gone (Naturalize)', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Upwelling', 'upwelling')
      game.seats[0].manaCounters = { ...EMPTY, green: 4, colorless: 1 }
      const cast = game.castRaw(1, 'Naturalize', 'nat', { targetCardId: 'upwelling' }); expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('upwelling')
      expect(game.seats[0].manaCounters.green).toBe(3)
      game.step('precombatMain')
      expect(game.seats[0].manaCounters.green).toBe(0)
    })
  })
})

describe("b29-vizier-of-the-menagerie", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Vizier of the Menagerie', 'Grizzly Bears', 'Hill Giant', 'Divination', 'Shock']) })
  const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const castFrom = (game: any, card: any, sourceZone: string) => {
    game.state.prioritySeatId = 1
    return castSpell(game.seats, game.state, 1, card.id, getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { sourceZone }) as any
  }

  describe('B29Q Vizier of the Menagerie', () => {
    it('a creature spell from hand is paid with mana of any type ({1}{G} with {U}{R})', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Vizier of the Menagerie', 'vizier')
      game.seats[0].manaCounters = { ...EMPTY, blue: 1, red: 1 }
      const cast = castFrom(game, game.put(1, 'Grizzly Bears', 'bears', 'handCards'), 'hand'); expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toEqual(EMPTY)
    })
    it('a noncreature spell still needs its colors', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Vizier of the Menagerie', 'vizier')
      game.seats[0].manaCounters = { ...EMPTY, red: 3 }
      expect(castFrom(game, game.put(1, 'Divination', 'div', 'handCards'), 'hand').ok).toBe(false)
    })
    it('casts the creature on top of the library (with mana of any type), not a noncreature card there', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Vizier of the Menagerie', 'vizier')
      const shock = game.put(1, 'Shock', 'shock', 'mainDeck')
      game.seats[0].manaCounters = { ...EMPTY, red: 1 }
      expect(castFrom(game, shock, 'libraryTop').ok).toBe(false)
      game.seats[0].mainDeck.pop()
      const giant = game.put(1, 'Hill Giant', 'giant', 'mainDeck')
      game.seats[0].manaCounters = { ...EMPTY, white: 2, black: 2 }
      const cast = castFrom(game, giant, 'libraryTop'); expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.find('giant')).toBeTruthy()
    })
    it('without the Vizier, colored costs need their colors', () => {
      const game = familyTable(cards) as any
      game.seats[0].manaCounters = { ...EMPTY, blue: 1, red: 1 }
      expect(castFrom(game, game.put(1, 'Grizzly Bears', 'bears', 'handCards'), 'hand').ok).toBe(false)
    })
  })
})

describe("b29-vodalian-mystic", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Vodalian Mystic', 'Lightning Bolt', 'Black Knight', 'Grizzly Bears']) })

  // Resolve the Mystic's ability with this color; the Bolt is still on the stack.
  const choose = (game: any, value: string) => { game.resolve(); game.answer(1, { value }) }
  const onStack = (game: any, spell: any) => game.state.stack.find((item: any) => item.id === spell.id)

  describe('B29H Vodalian Mystic', () => {
    it('turns a Lightning Bolt white: it can no longer target a creature with protection from white and does nothing', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Vodalian Mystic', 'mystic'); game.put(1, 'Black Knight', 'knight')
      const bolt = game.cast('Lightning Bolt', { targetCardId: 'knight' }, {}, 2); expect(bolt.ok, bolt.error).toBe(true)
      const spell = game.state.stack.at(-1)
      game.state.prioritySeatId = 1
      const used = game.activate('mystic', { targetStackObjectId: spell.id }); expect(used.ok, used.error).toBe(true)
      choose(game, 'W')
      expect(onStack(game, spell).cardSnapshot.colors).toEqual(['W'])
      game.drain()
      // RV45S (400.7): the card is red again in the graveyard.
      expect(game.seats[1].graveyardCards.at(-1).colors).toEqual(['R'])
      expect(game.find('knight')).toBeTruthy()
      expect(game.find('knight').damageMarked ?? 0).toBe(0)
    })
    it('the chosen color blue leaves the Bolt able to kill the Knight', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Vodalian Mystic', 'mystic'); game.put(1, 'Black Knight', 'knight')
      const bolt = game.cast('Lightning Bolt', { targetCardId: 'knight' }, {}, 2); expect(bolt.ok, bolt.error).toBe(true)
      const spell = game.state.stack.at(-1)
      game.state.prioritySeatId = 1
      expect(game.activate('mystic', { targetStackObjectId: spell.id }).ok).toBe(true)
      choose(game, 'U')
      expect(onStack(game, spell).cardSnapshot.colors).toEqual(['U'])
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('knight')
    })
    it('cannot target a creature spell', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Vodalian Mystic', 'mystic')
      game.state.activeSeatId = 2
      const bears = game.cast('Grizzly Bears', {}, {}, 2); expect(bears.ok, bears.error).toBe(true)
      game.state.prioritySeatId = 1
      expect(game.activate('mystic', { targetStackObjectId: game.state.stack.at(-1).id }).ok).toBe(false)
    })
  })
})

describe("b2b-craft-linked", () => {
  const pool = __imp_pool_1
  // B2B: Craft cards whose back face reads the exiled cards used to craft it (3 names).
  const NAMES = [
    'Jade Seedstones // Jadeheart Attendant',
    "Saheeli's Lattice // Mastercraft Raptor",
    'Throne of the Grim Captain // The Grim Captain',
    'Grizzly Bears', 'Serra Angel', 'Raging Swordtooth', 'Gigantosaurus', 'Merfolk Looter', 'Fathom Fleet Captain', 'Vampire Nighthawk',
    'Ornithopter', 'Island', 'Divination', 'Plains',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => b2Table(cards)
  const library = (game: any, names: string[]) => {
    game.seats[0].mainDeck = names.map((name, i) => ({ ...structuredClone(cards.get(name)), id: `lib-${i}`, ownerSeatId: 1 }))
  }

  describe('B2B: Craft cards reading their materials', () => {
    it('Jade Seedstones distributes three +1/+1 counters among your creatures; Jadeheart Attendant gains life equal to its material\'s mana value', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Ornithopter', 'thopter')
      game.put(2, 'Grizzly Bears', 'their-bears')
      game.castFrom('Jade Seedstones // Jadeheart Attendant', 'seed', { green: 1, colorless: 3 })
      // An opponent's creature isn't a legal target.
      const options = (game.state.pendingKeywordChoice?.decision?.options ?? []).map((o: any) => o.value)
      expect(options).not.toContain('their-bears')
      game.drain(['bears,thopter', '2,1'])
      expect(game.onBattlefield(1, 'bears').plusOneCounters + game.onBattlefield(1, 'thopter').plusOneCounters).toBe(3)
      // Craft with creature: Serra Angel (mana value 5) from the graveyard; an artifact noncreature card isn't one.
      game.put(1, 'Divination', 'div', 'graveyardCards')
      expect(game.craft('seed', ['div']).ok).toBe(false)
      game.put(1, 'Serra Angel', 'angel', 'graveyardCards')
      const attendant = game.craftPaid('seed', ['angel'], { green: 2, colorless: 5 })
      expect(game.view(attendant)).toMatchObject({ power: 7, toughness: 7 })
      expect(game.seats[0].lifeTotal).toBe(25)
    })

    it("Saheeli's Lattice may discard to draw two; Mastercraft Raptor's power is the total power of its Dinosaurs (two of them)", () => {
      const game = table()
      library(game, ['Island', 'Island', 'Island'])
      game.put(1, 'Divination', 'div', 'handCards')
      game.castFrom("Saheeli's Lattice // Mastercraft Raptor", 'lattice', { red: 1, colorless: 1 })
      game.drain(['div'])
      expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['div'])
      expect(game.seats[0].handCards.length).toBe(2)
      // Declining draws nothing.
      const other = table()
      library(other, ['Island', 'Island'])
      other.put(1, 'Divination', 'div', 'handCards')
      other.castFrom("Saheeli's Lattice // Mastercraft Raptor", 'lattice', { red: 1, colorless: 1 })
      other.drain(['decline'])
      expect(other.seats[0].handCards.map((card: any) => card.id)).toEqual(['div'])
      // Craft with one or more Dinosaurs: a Bear isn't one; Raging Swordtooth (5) and Gigantosaurus (10).
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.craft('lattice', ['bears']).ok).toBe(false)
      game.put(1, 'Raging Swordtooth', 'sword')
      game.put(1, 'Gigantosaurus', 'giga', 'graveyardCards')
      const raptor = game.craftPaid('lattice', ['sword', 'giga'], { red: 1, colorless: 4 })
      expect(game.view(raptor)).toMatchObject({ power: 15, toughness: 4 })
      // A material that leaves exile no longer counts.
      const exiled = game.seats[0].exileCards.find((card: any) => card.id === 'giga')
      game.seats[0].exileCards.splice(game.seats[0].exileCards.indexOf(exiled), 1)
      game.seats[0].graveyardCards.push(exiled)
      expect(game.view(raptor).power).toBe(5)
    })

    it('Throne of the Grim Captain mills two; The Grim Captain needs each of four creature types and returns one attacking', () => {
      const game = table()
      library(game, ['Island', 'Island', 'Island'])
      game.castFrom('Throne of the Grim Captain // The Grim Captain', 'throne', { colorless: 2 })
      game.drain()
      expect(game.act('throne', 0).ok).toBe(true)
      game.drain()
      expect(game.seats[0].graveyardCards.length).toBe(2)
      game.put(1, 'Raging Swordtooth', 'dino')
      game.put(1, 'Merfolk Looter', 'merfolk', 'graveyardCards')
      game.put(1, 'Fathom Fleet Captain', 'pirate')
      game.put(1, 'Vampire Nighthawk', 'vampire', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears')
      // Two Pirates-less selections: the Bear fills no type; three materials are too few.
      expect(game.craft('throne', ['dino', 'merfolk', 'bears', 'vampire']).ok).toBe(false)
      expect(game.craft('throne', ['dino', 'merfolk', 'pirate']).ok).toBe(false)
      const captain = game.craftPaid('throne', ['dino', 'merfolk', 'pirate', 'vampire'], { colorless: 4 })
      expect(game.view(captain)).toMatchObject({ power: 7, toughness: 7 })
      expect(game.view(captain).keywords).toEqual(expect.arrayContaining(['Menace', 'Trample', 'Lifelink', 'Hexproof']))
      game.put(2, 'Ornithopter', 'their-thopter')
      game.put(2, 'Island', 'their-island')
      game.put(2, 'Grizzly Bears', 'their-bears')
      game.state.turnNumber += 1
      attack(game, 'throne')
      game.drain(['their-thopter', 'dino'])
      expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['their-thopter'])
      expect(game.onBattlefield(2, 'their-island')).toBeTruthy()
      expect(game.onBattlefield(2, 'their-bears')).toBeTruthy()
      const dino = game.onBattlefield(1, 'dino')
      expect(dino?.rotation).toBe(90)
      expect(game.state.attackers.map((entry: any) => entry.cardId)).toContain('dino')
    })
  })
})

describe("b2c-adventure-lands", () => {
  const table = __imp_table_2
  // B2C: Town lands with an Adventure (5 names).
  const NAMES = [
    'Lindblum, Industrial Regency // Mage Siege',
    'Midgar, City of Mako // Reactor Raid',
    'Jidoor, Aristocratic Capital // Overture',
    'Zanarkand, Ancient Metropolis // Lasting Fayth',
    'Ishgard, the Holy See // Faith & Grief',
    'Grizzly Bears', 'Ornithopter', 'Pacifism', 'Divination', 'Island', 'Forest', 'Plains',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const pool = (mana: any) => ({ ...EMPTY, ...mana })
  const ids = (cards: any[]) => cards.map((card: any) => card.id)

  function setup() {
    const game: any = table(cards)
    game.play = (id: string, sourceZone = 'hand') => {
      game.state.prioritySeatId = 1
      // The table gives each card its land definitions as the server's catalog load does.
      const card = [...game.seats[0].handCards, ...game.seats[0].exileCards].find((item: any) => item.id === id)
      card.landRulesDefinitions = getCardLandRulesDefinitions(card)
      return playBasicLand(game.seats, game.state, 1, id, { sourceZone }, getBattlefieldTriggeredAbilities) as any
    }
    // Casts the Adventure with exactly its cost (one mana short is refused), resolves it, and checks it went on an adventure.
    game.adventure = (name: string, id: string, mana: any, targets: any = {}, answers: string[] = []) => {
      game.put(1, name, id, 'handCards')
      const short = { ...mana }
      const key = Object.keys(short).find((color) => short[color] > 0)!
      short[key] -= 1
      game.seats[0].manaCounters = pool(short)
      expect(game.castFace(1, id, targets).ok).toBe(false)
      game.seats[0].manaCounters = pool(mana)
      const cast = game.castFace(1, id, targets)
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toEqual(EMPTY)
      game.drain(answers)
      expect(ids(game.seats[0].exileCards)).toContain(id)
    }
    // Plays the land from exile afterwards: it enters tapped and taps for its color.
    game.playFromExile = (id: string, color: string) => {
      const played = game.play(id, 'landImpulse')
      expect(played.ok, played.error).toBe(true)
      const land = game.onBattlefield(1, id)
      expect(land.rotation).toBe(90)
      land.landRulesDefinitions = getCardLandRulesDefinitions(land)
      expect(getLandManaAbilityOptions(land, game.seats, game.state)).toEqual([{ colors: [color] }])
      return land
    }
    return game
  }

  describe('B2C: Town lands with an Adventure', () => {
    it('Lindblum is a land that enters tapped from hand; Mage Siege makes the Wizard token, whose trigger pings each opponent', () => {
      const hand = setup()
      hand.put(1, 'Lindblum, Industrial Regency // Mage Siege', 'lindblum-hand', 'handCards')
      const handPlay = hand.play('lindblum-hand')
      expect(handPlay.ok, handPlay.error).toBe(true)
      expect(hand.onBattlefield(1, 'lindblum-hand').rotation).toBe(90)
      const game = setup()
      game.adventure('Lindblum, Industrial Regency // Mage Siege', 'lindblum', { red: 1, colorless: 2 })
      const wizard = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Wizard')
      expect(game.view(wizard)).toMatchObject({ power: 0, toughness: 1 })
      game.seats[0].manaCounters = pool({ blue: 1, colorless: 2 })
      expect(game.cast(1, 'Divination', 'div').ok).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(19)
      game.playFromExile('lindblum', 'red')
    })

    it('Midgar: Reactor Raid may sacrifice an artifact or creature to draw two; declining draws nothing', () => {
      const game = setup()
      game.put(1, 'Ornithopter', 'thopter')
      game.adventure('Midgar, City of Mako // Reactor Raid', 'midgar', { black: 1, colorless: 2 }, {}, ['thopter'])
      expect(ids(game.seats[0].graveyardCards)).toContain('thopter')
      expect(game.seats[0].handCards.length).toBe(2)
      game.playFromExile('midgar', 'black')
      const other = setup()
      other.put(1, 'Ornithopter', 'thopter')
      other.adventure('Midgar, City of Mako // Reactor Raid', 'midgar', { black: 1, colorless: 2 }, {}, [''])
      expect(other.onBattlefield(1, 'thopter')).toBeTruthy()
      expect(other.seats[0].handCards.length).toBe(0)
    })

    it('Jidoor: Overture makes the target opponent mill half their library, rounded down', () => {
      const game = setup()
      game.seats[1].mainDeck = Array.from({ length: 7 }, (_, i) => ({ ...structuredClone(cards.get('Island')), id: `their-${i}`, ownerSeatId: 2 }))
      // Not you.
      game.put(1, 'Jidoor, Aristocratic Capital // Overture', 'x', 'handCards')
      game.seats[0].manaCounters = pool({ blue: 2, colorless: 4 })
      expect(game.castFace(1, 'x', { targetSeatId: 1 }).ok).toBe(false)
      game.seats[0].handCards = []
      game.adventure('Jidoor, Aristocratic Capital // Overture', 'jidoor', { blue: 2, colorless: 4 }, { targetSeatId: 2 })
      expect(game.seats[1].graveyardCards.length).toBe(3)
      expect(game.seats[1].mainDeck.length).toBe(4)
      game.playFromExile('jidoor', 'blue')
    })

    it('Zanarkand: Lasting Fayth makes a Hero with a +1/+1 counter for each land you control (three)', () => {
      const game = setup()
      for (const id of ['f1', 'f2', 'f3']) game.put(1, 'Forest', id)
      game.adventure('Zanarkand, Ancient Metropolis // Lasting Fayth', 'zanarkand', { green: 2, colorless: 4 })
      const hero = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Hero')
      expect(hero.plusOneCounters).toBe(3)
      expect(game.view(hero)).toMatchObject({ power: 4, toughness: 4 })
      game.playFromExile('zanarkand', 'green')
    })

    it('Ishgard: Faith & Grief returns up to two artifact and/or enchantment cards from your graveyard', () => {
      const game = setup()
      game.put(1, 'Ornithopter', 'thopter', 'graveyardCards')
      game.put(1, 'Pacifism', 'pacifism', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.put(1, 'Ishgard, the Holy See // Faith & Grief', 'x', 'handCards')
      game.seats[0].manaCounters = pool({ white: 2, colorless: 3 })
      expect(game.castFace(1, 'x', { targetCardIds: ['bears'] }).ok).toBe(false)
      game.seats[0].handCards = []
      game.adventure('Ishgard, the Holy See // Faith & Grief', 'ishgard', { white: 2, colorless: 3 }, { targetCardIds: ['thopter', 'pacifism'] })
      expect(ids(game.seats[0].handCards).sort()).toEqual(['pacifism', 'thopter'])
      expect(ids(game.seats[0].graveyardCards)).toEqual(['bears'])
      game.playFromExile('ishgard', 'white')
    })
  })
})

describe("b2d-mdfc-spell-backs", () => {
  const table = __imp_table_2
  // B2D: modal double-faced cards with a permanent front and an instant or sorcery back (5 names).
  const NAMES = [
    'Selfless Glyphweaver // Deadly Vanity',
    'Augmenter Pugilist // Echoing Equation',
    'Pestilent Cauldron // Restorative Burst',
    'Torrent Sculptor // Flamethrower Sonata',
    'Blex, Vexing Pest // Search for Blex',
    'Grizzly Bears', 'Serra Angel', 'Divination', 'Lightning Bolt', 'Ornithopter', 'Forest', 'Island', 'Ajani Goldmane',
    'Isamaru, Hound of Konda', 'Hill Giant',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const pool = (mana: any) => ({ ...EMPTY, ...mana })
  const ids = (zone: any[]) => zone.map((card: any) => card.id)

  function setup() {
    const game: any = table(cards)
    game.act = (id: string, index = 0, extra: { target?: string, targets?: string[], discard?: string[] } = {}) => {
      game.state.prioritySeatId = 1
      return activateLandAbility(game.seats, game.state, 1, id, index, extra.target, undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, extra.targets, undefined, undefined, extra.discard) as any
    }
    // Casts a face from hand with exactly its cost (one mana short is refused).
    game.castExact = (face: 'front' | 'back', name: string, id: string, mana: any, targets: any = {}) => {
      game.put(1, name, id, 'handCards')
      const short = { ...mana }
      const key = Object.keys(short).find((color) => short[color] > 0)!
      short[key] -= 1
      game.seats[0].manaCounters = pool(short)
      const cast = face === 'front' ? game.castFront : game.castFace
      expect(cast(1, id, targets).ok).toBe(false)
      game.seats[0].manaCounters = pool(mana)
      const done = cast(1, id, targets)
      expect(done.ok, done.error).toBe(true)
      expect(game.seats[0].manaCounters).toEqual(EMPTY)
      return done
    }
    game.library = (names: string[]) => {
      game.seats[0].mainDeck = names.map((name, i) => ({ ...structuredClone(cards.get(name)), id: `lib-${i}`, ownerSeatId: 1 }))
    }
    return game
  }

  describe('B2D: modal double-faced cards with a spell back', () => {
    it('Selfless Glyphweaver exiles itself to make your creatures indestructible; Deadly Vanity destroys every other creature and planeswalker', () => {
      const game = setup()
      game.castExact('front', 'Selfless Glyphweaver // Deadly Vanity', 'glyph', { white: 1, colorless: 2 })
      game.drain()
      expect(game.view(game.onBattlefield(1, 'glyph'))).toMatchObject({ power: 2, toughness: 3 })
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.act('glyph', 0).ok).toBe(true)
      expect(ids(game.seats[0].exileCards)).toContain('glyph')
      game.drain()
      expect(game.view(game.onBattlefield(1, 'bears')).keywords).toContain('Indestructible')

      const vanity = setup()
      vanity.put(1, 'Serra Angel', 'angel')
      vanity.put(2, 'Grizzly Bears', 'their-bears')
      vanity.put(2, 'Ajani Goldmane', 'ajani')
      vanity.put(2, 'Ornithopter', 'thopter')
      vanity.castExact('back', 'Selfless Glyphweaver // Deadly Vanity', 'vanity', { black: 3, colorless: 5 })
      vanity.drain(['angel'])
      expect(vanity.onBattlefield(1, 'angel')).toBeTruthy()
      expect(vanity.onBattlefield(2, 'their-bears')).toBeUndefined()
      expect(vanity.onBattlefield(2, 'thopter')).toBeUndefined()
      expect(vanity.onBattlefield(2, 'ajani')).toBeUndefined()
      // The back face goes to its owner's graveyard as itself (712.12, not on an adventure).
      expect(ids(vanity.seats[0].graveyardCards)).toContain('vanity')
      expect(ids(vanity.seats[0].exileCards)).not.toContain('vanity')
    })

    it('Augmenter Pugilist gets +5/+5 with eight lands (not seven); Echoing Equation makes your other creatures nonlegendary copies until end of turn', () => {
      const game = setup()
      game.castExact('front', 'Augmenter Pugilist // Echoing Equation', 'pug', { green: 2, colorless: 1 })
      game.drain()
      for (let i = 0; i < 7; i += 1) game.put(1, 'Forest', `f${i}`)
      expect(game.view(game.onBattlefield(1, 'pug'))).toMatchObject({ power: 3, toughness: 3 })
      game.put(1, 'Forest', 'f7')
      expect(game.view(game.onBattlefield(1, 'pug'))).toMatchObject({ power: 8, toughness: 8 })
      expect(game.view(game.onBattlefield(1, 'pug')).keywords).toContain('Trample')

      const echo = setup()
      echo.put(1, 'Isamaru, Hound of Konda', 'isamaru')
      echo.put(1, 'Grizzly Bears', 'bears')
      echo.put(1, 'Hill Giant', 'giant')
      echo.put(2, 'Serra Angel', 'their-angel')
      echo.castExact('back', 'Augmenter Pugilist // Echoing Equation', 'echo', { blue: 2, colorless: 3 }, { targetCardId: 'isamaru' })
      echo.drain()
      for (const id of ['bears', 'giant']) {
        const view = echo.view(echo.onBattlefield(1, id))
        expect(view.name).toBe('Isamaru, Hound of Konda')
        expect(view.typeLine).not.toContain('Legendary')
      }
      expect(echo.view(echo.onBattlefield(2, 'their-angel')).name).toBe('Serra Angel')
      expect(ids(echo.seats[0].graveyardCards)).toContain('echo')
    })

    it('Pestilent Cauldron makes Pests, mills each opponent by the life you gained (two), exiles four cards from one graveyard; Restorative Burst', () => {
      const game = setup()
      game.castExact('front', 'Pestilent Cauldron // Restorative Burst', 'cauldron', { black: 1, colorless: 2 })
      game.drain()
      game.put(1, 'Divination', 'div', 'handCards')
      expect(game.act('cauldron', 0).ok).toBe(false)
      const pest = game.activate('cauldron', { index: 0, discardCard: 'div' })
      expect(pest.ok, pest.error).toBe(true)
      game.drain()
      expect(ids(game.seats[0].graveyardCards)).toContain('div')
      const token = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Pest')
      expect(game.view(token)).toMatchObject({ power: 1, toughness: 1 })
      // The Pest dies: you gain 1 life; gain 1 more (two this turn).
      game.seats[0].manaCounters = pool({ red: 1 })
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetCardId: token.id }).ok).toBe(true)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(21)
      game.state.lifeGainedBySeatThisTurn = { ...(game.state.lifeGainedBySeatThisTurn ?? {}), 1: 2 }
      game.seats[1].mainDeck = Array.from({ length: 5 }, (_, i) => ({ ...structuredClone(cards.get('Island')), id: `their-${i}`, ownerSeatId: 2 }))
      game.onBattlefield(1, 'cauldron').rotation = 0
      game.seats[0].manaCounters = pool({})
      expect(game.act('cauldron', 1).ok).toBe(false)
      game.seats[0].manaCounters = pool({ colorless: 1 })
      expect(game.act('cauldron', 1).ok).toBe(true)
      game.drain()
      expect(game.seats[1].graveyardCards.length).toBe(2)
      // {4}, {T}: four target cards from a single graveyard (not split between two), then draw.
      game.onBattlefield(1, 'cauldron').rotation = 0
      for (let i = 0; i < 2; i += 1) game.put(2, 'Grizzly Bears', `gb${i}`, 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'mine', 'graveyardCards')
      game.library(['Island'])
      game.seats[0].manaCounters = pool({ colorless: 4 })
      const milled = ids(game.seats[1].graveyardCards).filter((id: string) => id.startsWith('their-'))
      expect(milled.length).toBe(2)
      expect(game.act('cauldron', 2, { targets: [...milled, 'gb0', 'mine'] }).ok).toBe(false)
      const exiled = game.act('cauldron', 2, { targets: [...milled, 'gb0', 'gb1'] })
      expect(exiled.ok, exiled.error).toBe(true)
      game.drain()
      expect(game.seats[1].graveyardCards.length).toBe(0)
      expect(ids(game.seats[0].handCards)).toContain('lib-0')

      const burst = setup()
      burst.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      burst.put(1, 'Forest', 'forest', 'graveyardCards')
      burst.put(1, 'Divination', 'div', 'graveyardCards')
      burst.castExact('back', 'Pestilent Cauldron // Restorative Burst', 'burst', { green: 2, colorless: 3 }, { targetCardIds: ['bears', 'forest'] })
      burst.drain()
      expect(ids(burst.seats[0].handCards).sort()).toEqual(['bears', 'forest'])
      expect(burst.seats[0].lifeTotal).toBe(24)
      expect(burst.seats[1].lifeTotal).toBe(24)
      expect(ids(burst.seats[0].exileCards)).toContain('burst')
      expect(ids(burst.seats[0].graveyardCards)).toEqual(['div'])
    })

    it('Torrent Sculptor exiles an instant or sorcery for half its mana value in counters (Divination: 2); Flamethrower Sonata', () => {
      const game = setup()
      game.put(1, 'Divination', 'div', 'graveyardCards')
      game.castExact('front', 'Torrent Sculptor // Flamethrower Sonata', 'sculptor', { blue: 2, colorless: 2 })
      game.drain(['div'])
      expect(ids(game.seats[0].exileCards)).toContain('div')
      expect(game.onBattlefield(1, 'sculptor').plusOneCounters).toBe(2)
      expect(game.view(game.onBattlefield(1, 'sculptor')).keywords).toContain('Ward')
      // Ward {2}: an opponent's Lightning Bolt is countered unless they pay {2}.
      game.seats[1].manaCounters = pool({ red: 1 })
      expect(game.cast(2, 'Lightning Bolt', 'their-bolt', { targetCardId: 'sculptor' }).ok).toBe(true)
      expect(game.state.stack.length).toBe(2)
      game.resolve()
      expect(game.state.pendingWardPayment).toMatchObject({ payerSeatId: 2, amount: 2 })
      expect(resolveWardPayment(game.seats, game.state, 2, false).ok).toBe(true)
      game.drain()
      expect(game.onBattlefield(1, 'sculptor').damageMarked ?? 0).toBe(0)
      expect(ids(game.seats[1].graveyardCards)).toContain('their-bolt')

      const sonata = setup()
      sonata.library(['Island'])
      sonata.put(1, 'Divination', 'div', 'handCards')
      sonata.put(2, 'Serra Angel', 'their-angel')
      sonata.put(1, 'Hill Giant', 'my-giant')
      sonata.castExact('back', 'Torrent Sculptor // Flamethrower Sonata', 'sonata', { red: 1, colorless: 1 })
      sonata.drain(['div', 'their-angel'])
      expect(ids(sonata.seats[0].handCards)).toEqual(['lib-0'])
      expect(sonata.onBattlefield(2, 'their-angel').damageMarked).toBe(3)
      expect(ids(sonata.seats[0].graveyardCards)).toEqual(expect.arrayContaining(['div', 'sonata']))
      // Discarding a land: no damage.
      const land = setup()
      land.library(['Island'])
      land.put(1, 'Forest', 'forest', 'handCards')
      land.put(2, 'Serra Angel', 'their-angel')
      land.castExact('back', 'Torrent Sculptor // Flamethrower Sonata', 'sonata', { red: 1, colorless: 1 })
      land.drain(['forest'])
      expect(land.onBattlefield(2, 'their-angel').damageMarked ?? 0).toBe(0)
      expect(land.state.stack.length).toBe(0)
    })

    it('Blex pumps your other Pests, Bats, Insects, Snakes and Spiders and gains 4 life on dying; Search for Blex costs 3 life per card kept (two)', () => {
      const game = setup()
      game.castExact('front', 'Blex, Vexing Pest // Search for Blex', 'blex', { green: 1, colorless: 2 })
      game.drain()
      // A Spider and an Insect of yours get +1/+1; a Bear and an opponent's Spider don't.
      const creatureOf = (seatId: number, id: string, subtype: string) => {
        const card = game.put(seatId, 'Grizzly Bears', id)
        Object.assign(card, { name: `Test ${subtype}`, type_line: `Creature — ${subtype}` })
        return card
      }
      creatureOf(1, 'spider', 'Spider')
      creatureOf(1, 'insect', 'Insect')
      creatureOf(2, 'their-spider', 'Spider')
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.view(game.onBattlefield(1, 'blex'))).toMatchObject({ power: 3, toughness: 2 })
      expect(game.view(game.onBattlefield(1, 'spider'))).toMatchObject({ power: 3, toughness: 3 })
      expect(game.view(game.onBattlefield(1, 'insect'))).toMatchObject({ power: 3, toughness: 3 })
      expect(game.view(game.onBattlefield(2, 'their-spider'))).toMatchObject({ power: 2, toughness: 2 })
      expect(game.view(game.onBattlefield(1, 'bears'))).toMatchObject({ power: 2, toughness: 2 })
      game.seats[0].manaCounters = pool({ red: 1 })
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetCardId: 'blex' }).ok).toBe(true)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(24)

      const search = setup()
      search.library(['Island', 'Forest', 'Divination', 'Grizzly Bears', 'Hill Giant', 'Serra Angel'])
      search.castExact('back', 'Blex, Vexing Pest // Search for Blex', 'search', { black: 2, colorless: 2 })
      search.drain(['lib-5,lib-4'])
      expect(ids(search.seats[0].handCards).sort()).toEqual(['lib-4', 'lib-5'])
      expect(search.seats[0].graveyardCards.length).toBe(4)
      expect(search.seats[0].lifeTotal).toBe(14)
      expect(search.seats[0].mainDeck.length).toBe(1)
    })
  })
})

describe("b2e-mdfc-permanents", () => {
  const castSpell = __imp_castSpell_3
  const table = __imp_table_2
  // B2E: modal double-faced cards with two permanent faces, and casting the back face (modal-faces.mjs).
  const NAMES = [
    'Shaile, Dean of Radiance // Embrose, Dean of Shadow',
    'Egon, God of Death // Throne of Death',
    'Grizzly Bears', 'Serra Angel', 'Lightning Bolt', 'Island', 'Divination', 'Ornithopter', 'Hill Giant',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const pool = (mana: any) => ({ ...EMPTY, ...mana })
  const ids = (zone: any[]) => zone.map((card: any) => card.id)

  function setup() {
    const game: any = table(cards)
    // Casts the front (`back: false`) or back face from hand with exactly its cost (one mana short is refused).
    game.castExact = (name: string, id: string, back: boolean, mana: any) => {
      const card = game.put(1, name, id, 'handCards')
      const cast = () => {
        game.state.prioritySeatId = 1
        return castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities,
          back ? { modalBackFace: true } : {}) as any
      }
      const short = { ...mana }
      const key = Object.keys(short).find((color) => short[color] > 0)!
      short[key] -= 1
      game.seats[0].manaCounters = pool(short)
      expect(cast().ok).toBe(false)
      game.seats[0].manaCounters = pool(mana)
      const done = cast()
      expect(done.ok, done.error).toBe(true)
      expect(game.seats[0].manaCounters).toEqual(EMPTY)
      game.drain()
      return game.onBattlefield(1, id)
    }
    game.library = (names: string[]) => {
      game.seats[0].mainDeck = names.map((name, i) => ({ ...structuredClone(cards.get(name)), id: `lib-${i}`, ownerSeatId: 1 }))
    }
    return game
  }

  describe('B2E: the modal back face', () => {
    it('casts the back face for its own cost; it enters with that face up, its own mana value, and is its front face again elsewhere', () => {
      const game = setup()
      const embrose = game.castExact('Shaile, Dean of Radiance // Embrose, Dean of Shadow', 'embrose', true, { black: 2, colorless: 2 })
      expect(embrose.isTransformed).toBe(true)
      expect(game.view(embrose)).toMatchObject({ power: 4, toughness: 4, typeLine: 'Legendary Creature — Human Warlock' })
      expect(game.view(embrose).keywords).not.toContain('Flying')
      expect(embrose.cmc).toBe(4)
      // A transforming effect does nothing to it; destroyed, it is Shaile again in the graveyard.
      game.seats[0].manaCounters = pool({ red: 2 })
      expect(game.cast(1, 'Lightning Bolt', 'b1', { targetCardId: 'embrose' }).ok).toBe(true)
      game.drain()
      expect(game.cast(1, 'Lightning Bolt', 'b2', { targetCardId: 'embrose' }).ok).toBe(true)
      game.drain()
      performStateBasedActions(game.seats, game.state)
      const dead = game.seats[0].graveyardCards.find((card: any) => card.id === 'embrose')
      expect(dead).toBeTruthy()
      expect(dead.isTransformed).not.toBe(true)
      expect(dead.cmc).toBe(2)
      expect(dead.power).toBe(cards.get('Shaile, Dean of Radiance // Embrose, Dean of Shadow').power)
      expect(dead.type_line).toBe(cards.get('Shaile, Dean of Radiance // Embrose, Dean of Shadow').type_line)
      // Not from the graveyard; not a card without a permanent back.
      game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      game.seats[0].manaCounters = pool({ green: 2 })
      expect(castSpell(game.seats, game.state, 1, 'bears', getCardSpellDefinition(game.seats[0].handCards.find((card: any) => card.id === 'bears')), {},
        getBattlefieldTriggeredAbilities, { modalBackFace: true }).ok).toBe(false)
    })
  })

  describe('B2E: modal double-faced permanents', () => {
    it('Shaile counters each creature that entered under your control this turn; Embrose counters and damages another creature and draws on counter deaths', () => {
      const game = setup()
      game.put(1, 'Grizzly Bears', 'old')
      game.state.turnNumber = 3
      const shaile = game.castExact('Shaile, Dean of Radiance // Embrose, Dean of Shadow', 'shaile', false, { white: 1, colorless: 1 })
      expect(game.view(shaile).keywords).toEqual(expect.arrayContaining(['Flying', 'Vigilance']))
      shaile.enteredTurnNumber = 2
      game.state.cardsEnteredOrChangedControlThisTurn = []
      const fresh = game.put(1, 'Grizzly Bears', 'fresh')
      fresh.enteredTurnNumber = 3
      const theirs = game.put(2, 'Grizzly Bears', 'theirs')
      theirs.enteredTurnNumber = 3
      const tapped = game.activate('shaile')
      expect(tapped.ok, tapped.error).toBe(true)
      game.drain()
      expect(fresh.plusOneCounters).toBe(1)
      expect(game.onBattlefield(1, 'shaile').plusOneCounters ?? 0).toBe(0)
      expect(game.onBattlefield(1, 'old').plusOneCounters ?? 0).toBe(0)
      expect(theirs.plusOneCounters ?? 0).toBe(0)

      const back = setup()
      back.library(['Island', 'Island'])
      const embrose = back.castExact('Shaile, Dean of Radiance // Embrose, Dean of Shadow', 'embrose', true, { black: 2, colorless: 2 })
      embrose.enteredTurnNumber = 0
      back.state.cardsEnteredOrChangedControlThisTurn = []
      back.put(1, 'Grizzly Bears', 'bears')
      back.put(2, 'Serra Angel', 'angel')
      expect(back.activate('embrose', { targetCardId: 'embrose' }).ok).toBe(false)
      expect(back.activate('embrose', { targetCardId: 'angel' }).ok).toBe(true)
      back.drain()
      expect(back.onBattlefield(2, 'angel')).toMatchObject({ plusOneCounters: 1, damageMarked: 2 })
      // Embrose's counter then 2 damage kills a Grizzly Bears with a +1/+1 counter (3/3, 2 damage: survives); bolt it: draw.
      embrose.rotation = 0
      expect(back.activate('embrose', { targetCardId: 'bears' }).ok).toBe(true)
      back.drain()
      expect(back.onBattlefield(1, 'bears').plusOneCounters).toBe(1)
      back.seats[0].manaCounters = pool({ red: 1 })
      expect(back.cast(1, 'Lightning Bolt', 'bolt', { targetCardId: 'bears' }).ok).toBe(true)
      back.drain()
      back.trigger(performStateBasedActions(back.seats, back.state)?.events ?? [])
      back.drain()
      expect(ids(back.seats[0].handCards)).toEqual(['lib-1'])
      // A creature without a counter dying draws nothing.
      back.put(1, 'Hill Giant', 'giant')
      back.seats[0].manaCounters = pool({ red: 1 })
      expect(back.cast(1, 'Lightning Bolt', 'bolt2', { targetCardId: 'giant' }).ok).toBe(true)
      back.drain()
      back.trigger(performStateBasedActions(back.seats, back.state)?.events ?? [])
      back.drain()
      expect(back.onBattlefield(1, 'giant')).toBeUndefined()
      expect(ids(back.seats[0].handCards)).toEqual(['lib-1'])
    })

    it('Egon exiles two cards from your graveyard each upkeep, or exiles what it can and is sacrificed for a card', () => {
      const game = setup()
      game.library(['Island', 'Island'])
      game.castExact('Egon, God of Death // Throne of Death', 'egon', false, { black: 1, colorless: 2 })
      expect(game.view(game.onBattlefield(1, 'egon'))).toMatchObject({ power: 6, toughness: 6 })
      expect(game.view(game.onBattlefield(1, 'egon')).keywords).toContain('Deathtouch')
      for (const id of ['g1', 'g2', 'g3']) game.put(1, 'Ornithopter', id, 'graveyardCards')
      nextStep(game, 'untap', 1)
      game.drain(['g1,g2'])
      expect(ids(game.seats[0].graveyardCards)).toEqual(['g3'])
      expect(game.onBattlefield(1, 'egon')).toBeTruthy()
      nextStep(game, 'untap', 1)
      game.drain()
      expect(game.onBattlefield(1, 'egon')).toBeUndefined()
      expect(ids(game.seats[0].exileCards)).toEqual(expect.arrayContaining(['g1', 'g2', 'g3']))
      expect(ids(game.seats[0].graveyardCards)).toEqual(['egon'])
      expect(ids(game.seats[0].handCards)).toEqual(['lib-1'])
    })

    it('Throne of Death (the back face, {B}) mills each upkeep and draws for {2}{B}, {T} and a creature card exiled from your graveyard', () => {
      const game = setup()
      game.library(['Island', 'Divination', 'Island'])
      const throne = game.castExact('Egon, God of Death // Throne of Death', 'throne', true, { black: 1 })
      expect(game.view(throne).typeLine).toBe('Legendary Artifact')
      expect(throne.cmc).toBe(1)
      nextStep(game, 'untap', 1)
      game.drain()
      expect(ids(game.seats[0].graveyardCards)).toEqual(['lib-2'])
      game.state.step = 'precombatMain'
      game.put(1, 'Grizzly Bears', 'gy-bears', 'graveyardCards')
      game.seats[0].manaCounters = pool({ black: 1, colorless: 2 })
      expect(game.activate('throne', { costPayments: [{ cardIds: ['lib-2'] }] }).ok).toBe(false)
      const drew = game.activate('throne', { costPayments: [{ cardIds: ['gy-bears'] }] })
      expect(drew.ok, drew.error).toBe(true)
      expect(game.seats[0].manaCounters).toEqual(EMPTY)
      game.drain()
      expect(ids(game.seats[0].exileCards)).toEqual(['gy-bears'])
      expect(ids(game.seats[0].handCards)).toEqual(['lib-1'])
    })
  })
})

describe("b2f-transforming-lands", () => {
  const table = __imp_table_2
  // B2F: transforming cards with a land front (3 names).
  const NAMES = ['Westvale Abbey // Ormendahl, Profane Prince', 'Balamb Garden, SeeD Academy // Balamb Garden, Airborne',
    'Hostile Hostel // Creeping Inn', 'Lindblum, Industrial Regency // Mage Siege', 'Grizzly Bears', 'Serra Angel', 'Island']

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const pool = (mana: any) => ({ ...EMPTY, ...mana })

  describe('B2F: transforming lands', () => {
    it('Westvale Abbey taps for {C}, makes a Human Cleric for {5}, {T} and 1 life, and transforms into Ormendahl by sacrificing five creatures', () => {
      const game: any = table(cards)
      const abbey = game.put(1, 'Westvale Abbey // Ormendahl, Profane Prince', 'abbey', 'handCards')
      abbey.landRulesDefinitions = getCardLandRulesDefinitions(abbey)
      const played: any = playBasicLand(game.seats, game.state, 1, 'abbey', {}, getBattlefieldTriggeredAbilities)
      expect(played.ok, played.error).toBe(true)
      const land = game.onBattlefield(1, 'abbey')
      expect(land.rotation).toBe(0)
      expect(getLandManaAbilityOptions(land, game.seats, game.state)).toEqual([{ colors: ['colorless'] }])
      // {5}, {T}, Pay 1 life: a 1/1 white and black Human Cleric.
      game.seats[0].manaCounters = pool({ colorless: 4 })
      expect(game.activate('abbey', { index: 0 }).ok).toBe(false)
      game.seats[0].manaCounters = pool({ colorless: 5 })
      const made = game.activate('abbey', { index: 0 })
      expect(made.ok, made.error).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(19)
      expect(game.seats[0].manaCounters).toEqual(EMPTY)
      game.drain()
      const cleric = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Human Cleric')
      expect(game.view(cleric)).toMatchObject({ power: 1, toughness: 1 })
      // {5}, {T}, Sacrifice five creatures: four are too few.
      land.rotation = 0
      for (const id of ['b1', 'b2', 'b3', 'b4']) game.put(1, 'Grizzly Bears', id)
      game.seats[0].manaCounters = pool({ colorless: 5 })
      expect(game.activate('abbey', { index: 1, costPayments: [{ cardIds: ['b1', 'b2', 'b3', 'b4'] }] }).ok).toBe(false)
      const transformed = game.activate('abbey', { index: 1, costPayments: [{ cardIds: ['b1', 'b2', 'b3', 'b4', cleric.id] }] })
      expect(transformed.ok, transformed.error).toBe(true)
      expect(game.seats[0].graveyardCards.length).toBe(4)
      expect(game.seats[0].manaCounters).toEqual(EMPTY)
      game.drain()
      const prince = game.onBattlefield(1, 'abbey')
      expect(prince.isTransformed).toBe(true)
      expect(prince.rotation).toBe(0)
      expect(game.view(prince)).toMatchObject({ power: 9, toughness: 7 })
      expect(game.view(prince).keywords).toEqual(expect.arrayContaining(['Flying', 'Lifelink', 'Indestructible', 'Haste']))
    })

    it('Balamb Garden enters tapped, taps for {G} or {U}, transforms for {5}{G}{U} less {1} per other Town (two), and the Airborne Vehicle draws on attacking', () => {
      const game: any = table(cards)
      const garden = game.put(1, 'Balamb Garden, SeeD Academy // Balamb Garden, Airborne', 'garden', 'handCards')
      garden.landRulesDefinitions = getCardLandRulesDefinitions(garden)
      expect((playBasicLand(game.seats, game.state, 1, 'garden', {}, getBattlefieldTriggeredAbilities) as any).ok).toBe(true)
      const land = game.onBattlefield(1, 'garden')
      expect(land.rotation).toBe(90)
      land.rotation = 0
      expect(getLandManaAbilityOptions(land, game.seats, game.state)).toEqual([{ colors: ['green'] }, { colors: ['blue'] }])
      game.put(1, 'Lindblum, Industrial Regency // Mage Siege', 't1')
      game.put(1, 'Lindblum, Industrial Regency // Mage Siege', 't2')
      game.seats[0].manaCounters = pool({ green: 1, blue: 1, colorless: 2 })
      expect(game.activate('garden', { index: 0 }).ok).toBe(false)
      game.seats[0].manaCounters = pool({ green: 1, blue: 1, colorless: 3 })
      const flipped = game.activate('garden', { index: 0 })
      expect(flipped.ok, flipped.error).toBe(true)
      expect(game.seats[0].manaCounters).toEqual(EMPTY)
      game.drain()
      const vehicle = game.onBattlefield(1, 'garden')
      expect(vehicle.isTransformed).toBe(true)
      expect(game.view(vehicle).keywords).toContain('Flying')
      expect(game.view(vehicle).typeLine).not.toContain('Creature')
      // Crew 1, then attack: draw a card.
      game.put(1, 'Grizzly Bears', 'crew')
      game.seats[0].mainDeck = [{ ...structuredClone(cards.get('Island')), id: 'lib-0', ownerSeatId: 1 }]
      game.state.turnNumber += 1
      game.state.cardsEnteredOrChangedControlThisTurn = []
      vehicle.rotation = 0
      const crewed: any = activateKeywordAbility(game.seats, game.state, 1, 'garden', 'crew', undefined, [], ['crew'])
      expect(crewed.ok, crewed.error).toBe(true)
      game.drain()
      expect(game.view(vehicle)).toMatchObject({ power: 5, toughness: 4 })
      attack(game, 'garden')
      game.drain()
      expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['lib-0'])
    })

    it('Hostile Hostel gets a soul counter per sacrificed creature and transforms at three; Creeping Inn drains by its exiled creature cards (two) and phases out', () => {
      const game: any = table(cards)
      const hostel = game.put(1, 'Hostile Hostel // Creeping Inn', 'hostel')
      for (const id of ['c1', 'c2', 'c3']) game.put(1, 'Grizzly Bears', id)
      const soul = (id: string) => {
        hostel.rotation = 0
        game.seats[0].manaCounters = pool({ colorless: 1 })
        const done = game.activate('hostel', { index: 0, costPayments: [{ cardIds: [id] }] })
        expect(done.ok, done.error).toBe(true)
        game.drain()
      }
      soul('c1')
      soul('c2')
      expect(hostel.soulCounters).toBe(2)
      expect(hostel.isTransformed).not.toBe(true)
      // Sorcery speed only.
      game.state.step = 'upkeep'
      hostel.rotation = 0
      game.seats[0].manaCounters = pool({ colorless: 1 })
      expect(game.activate('hostel', { index: 0, costPayments: [{ cardIds: ['c3'] }] }).ok).toBe(false)
      game.state.step = 'precombatMain'
      soul('c3')
      const inn = game.onBattlefield(1, 'hostel')
      expect(inn.isTransformed).toBe(true)
      expect(inn.soulCounters ?? 0).toBe(0)
      expect(inn.rotation).toBe(0)
      expect(game.view(inn)).toMatchObject({ power: 3, toughness: 7 })
      // Attack twice: the second drain counts both exiled creature cards.
      game.state.turnNumber += 1
      game.state.cardsEnteredOrChangedControlThisTurn = []
      attack(game, 'hostel')
      game.drain(['c1'])
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.seats[0].lifeTotal).toBe(21)
      Object.assign(game.state, { attackers: [], blockers: [], attackersFinalized: false })
      inn.rotation = 0
      game.state.turnNumber += 1
      attack(game, 'hostel')
      game.drain(['c2'])
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].lifeTotal).toBe(23)
      // Declining exiles nothing and drains nothing.
      Object.assign(game.state, { attackers: [], blockers: [], attackersFinalized: false })
      inn.rotation = 0
      game.state.turnNumber += 1
      attack(game, 'hostel')
      game.drain([''])
      expect(game.seats[1].lifeTotal).toBe(17)
      // {4}: phases out.
      game.state.step = 'postcombatMain'
      game.seats[0].manaCounters = pool({ colorless: 4 })
      expect(game.activate('hostel', { index: 0 }).ok).toBe(true)
      game.drain()
      expect(game.onBattlefield(1, 'hostel')).toBeUndefined()
      expect(JSON.stringify(game.seats[0].phasedOutPermanentGroups)).toContain('"hostel"')
    })
  })
})
