// Consolidated test suite (33 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { advance, runTo } from './support/combat-table'
import { getCardKeywordAbilitySummary, getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { activateKeywordAbility } from '../server/rules-engine.mjs'
import { declareAttacker, passPriority } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'

describe("v5ad-break-out", () => {
  // V5AD: Break Out.
  const NAMES = ['Break Out', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Lightning Bolt', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  // The top card of the library is the last of the array; the six cards: Island on top, then Bolt, Bears, Giant, Angel, Island, and a seventh below.
  const setup = () => {
    const game = familyTable(cards) as any
    game.seats[0].mainDeck = []
    for (const [name, id] of [['Island', 'seventh'], ['Island', 'sixth'], ['Serra Angel', 'angel'], ['Hill Giant', 'giant'], ['Grizzly Bears', 'bears'], ['Lightning Bolt', 'bolt'], ['Island', 'top']]) game.put(1, name, id, 'mainDeck')
    return game
  }
  const resolveFirstChoice = (game: any) => { for (let guard = 0; guard < 4 && !game.state.pendingKeywordChoice && game.state.stack.length; guard += 1) game.resolve() }

  describe('V5AD Break Out', () => {
    it('reveal a creature card with mana value 2 or less: put it onto the battlefield with haste; the rest go to the bottom', () => {
      const game = setup()
      const cast = game.cast('Break Out', {}, {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      resolveFirstChoice(game)
      const offered = JSON.stringify(game.state.pendingKeywordChoice?.decision?.options ?? [])
      expect(offered).toContain('bears'); expect(offered).toContain('giant'); expect(offered).not.toContain('bolt'); expect(offered).not.toContain('seventh')
      game.drain(['bears', 'battlefield'])
      expect(game.zone(1, 'battlefieldCards')).toContain('bears')
      expect(JSON.stringify(game.view(game.find('bears')).keywords ?? [])).toContain('Haste')
      // The six looked-at cards but the chosen one are on the bottom; the seventh card is now the top.
      expect(game.seats[0].mainDeck.at(-1).id).toBe('seventh')
      expect(game.seats[0].mainDeck.length).toBe(6)
    })
    it('a cheap creature card may instead go to your hand; a creature card with mana value 3 or more always goes to your hand', () => {
      const hand = setup()
      const first = hand.cast('Break Out', {}, {}); expect(first.ok, first.error).toBe(true)
      hand.trigger(first.events ?? []); resolveFirstChoice(hand); hand.drain(['bears', 'hand'])
      expect(hand.zone(1, 'handCards')).toContain('bears'); expect(hand.zone(1, 'battlefieldCards')).not.toContain('bears')
      const big = setup()
      const second = big.cast('Break Out', {}, {}); expect(second.ok, second.error).toBe(true)
      big.trigger(second.events ?? []); resolveFirstChoice(big); big.drain(['angel'])
      expect(big.zone(1, 'handCards')).toContain('angel'); expect(big.zone(1, 'battlefieldCards')).not.toContain('angel')
    })
    it('revealing nothing puts the six cards on the bottom of the library', () => {
      const game = setup()
      const cast = game.cast('Break Out', {}, {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); resolveFirstChoice(game); game.drain([[]] as any)
      expect(game.zone(1, 'handCards')).not.toContain('bears')
      expect(game.seats[0].mainDeck.at(-1).id).toBe('seventh')
    })
  })
})

describe("v5ae-viviens-invocation", () => {
  // V5AE: Vivien's Invocation.
  const NAMES = ["Vivien's Invocation", 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Jace Beleren', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = () => {
    const game = familyTable(cards) as any
    game.seats[0].mainDeck = []
    for (const [name, id] of [['Island', 'ninth'], ['Island', 'eighth'], ['Island', 'seventh'], ['Island', 'sixth'], ['Serra Angel', 'angel'], ['Hill Giant', 'giant'], ['Island', 'second'], ['Island', 'top']]) game.put(1, name, id, 'mainDeck')
    game.put(2, 'Grizzly Bears', 'theirs'); game.put(2, 'Jace Beleren', 'jace'); game.put(1, 'Grizzly Bears', 'mine')
    game.find('jace').numberCounter = 3
    return game
  }
  const toFirstChoice = (game: any) => { for (let guard = 0; guard < 4 && !game.state.pendingKeywordChoice && game.state.stack.length; guard += 1) game.resolve() }

  describe("V5AE Vivien's Invocation", () => {
    it('puts a creature card from the top seven onto the battlefield and it deals damage equal to its power to a creature an opponent controls', () => {
      const game = setup()
      const cast = game.cast("Vivien's Invocation", {}, {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); toFirstChoice(game)
      const offered = JSON.stringify(game.state.pendingKeywordChoice?.decision?.options ?? [])
      expect(offered).toContain('angel'); expect(offered).toContain('giant'); expect(offered).not.toContain('eighth')
      // The only legal target is the opponent's creature, so the reflexive trigger's target needs no choice.
      game.drain(['angel'])
      expect(game.zone(1, 'battlefieldCards')).toContain('angel')
      expect(game.zone(2, 'graveyardCards')).toContain('theirs')
      expect(game.zone(1, 'battlefieldCards')).toContain('mine')
      expect(game.seats[0].mainDeck.at(-1).id).toBe('ninth')
    })
    it('the target is a creature an opponent controls: not your own creature and not a planeswalker', () => {
      const game = setup()
      const cast = game.cast("Vivien's Invocation", {}, {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); toFirstChoice(game)
      game.drain(['giant'])
      const options = JSON.stringify(game.state.pendingKeywordChoice?.decision?.options ?? [])
      expect(options).not.toContain('jace'); expect(options).not.toContain('mine')
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('theirs')
      expect(game.find('jace').numberCounter).toBe(3)
    })
    it('putting nothing onto the battlefield means no damage', () => {
      const game = setup()
      const cast = game.cast("Vivien's Invocation", {}, {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); toFirstChoice(game); game.drain([[]] as any)
      expect(game.zone(2, 'graveyardCards')).not.toContain('theirs')
      expect(game.seats[0].mainDeck.at(-1).id).toBe('ninth')
    })
  })
})

describe("v5af-memory-theft", () => {
  // V5AF: Memory Theft.
  const NAMES = ['Memory Theft', 'Grizzly Bears', 'Hill Giant', 'Island', 'Brazen Borrower // Petty Theft', 'Bonecrusher Giant // Stomp']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const setup = () => {
    const game = familyTable(cards) as any
    game.seats[1].handCards = []
    game.put(2, 'Island', 'land', 'handCards'); game.put(2, 'Grizzly Bears', 'bears', 'handCards'); game.put(2, 'Hill Giant', 'giant', 'handCards')
    game.put(2, 'Brazen Borrower // Petty Theft', 'theirs', 'exileCards'); game.put(1, 'Bonecrusher Giant // Stomp', 'mine', 'exileCards'); game.put(2, 'Grizzly Bears', 'plain', 'exileCards')
    return game
  }

  describe('V5AF Memory Theft', () => {
    it('you choose a nonland card from their hand to discard, then may put their Adventure card from exile into their graveyard', () => {
      const game = setup()
      const cast = game.cast('Memory Theft', { targetSeatId: 2 }, {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.resolve()
      const discardOptions = JSON.stringify(game.state.pendingKeywordChoice?.decision?.options ?? [])
      expect(discardOptions).toContain('bears'); expect(discardOptions).toContain('giant'); expect(discardOptions).not.toContain('land')
      game.answer(1, { value: 'giant' })
      const adventureOptions = JSON.stringify(game.state.pendingKeywordChoice?.decision?.options ?? [])
      expect(adventureOptions).toContain('theirs'); expect(adventureOptions).not.toContain('mine'); expect(adventureOptions).not.toContain('plain')
      game.answer(1, { value: 'theirs' })
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['giant', 'theirs']))
      expect(game.zone(2, 'handCards').sort()).toEqual(['bears', 'land'])
      expect(game.zone(1, 'exileCards')).toContain('mine')
    })
    it('the Adventure card may be declined, and an opponent with only lands in hand loses nothing from the hand', () => {
      const game = setup()
      game.seats[1].handCards = []; game.put(2, 'Island', 'land', 'handCards')
      const cast = game.cast('Memory Theft', { targetSeatId: 2 }, {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain([[]] as any)
      expect(game.zone(2, 'handCards')).toEqual(['land'])
      expect(game.zone(2, 'exileCards')).toContain('theirs')
    })
  })
})

describe("v5b-phytotitan", () => {
  // V5B: Phytotitan.
  // Ends the turn and runs to the next upkeep, which is the other player's.
  const nextUpkeep = (game: any) => { if (game.state.step === 'upkeep') { game.drain(); runTo(game, 'postcombatMain') } else advance(game, 'postcombatMain'); game.drain(); runTo(game, 'upkeep'); game.drain() }
  const NAMES = ['Phytotitan', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('V5B Phytotitan', () => {
    it('returns tapped at the beginning of its owner\'s next upkeep, not before', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Phytotitan', 'titan')
      game.kill('titan'); game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('titan')
      nextUpkeep(game)
      expect(game.state.activeSeatId).toBe(2)
      expect(game.zone(1, 'graveyardCards')).toContain('titan')
      nextUpkeep(game)
      expect(game.state.activeSeatId).toBe(1)
      expect(game.zone(1, 'battlefieldCards')).toContain('titan')
      expect(game.find('titan').rotation).toBe(90)
    })
    it('returns under its owner\'s control at the owner\'s upkeep when an opponent controlled it as it died', () => {
      const game = familyTable(cards) as any
      const titan = game.put(2, 'Phytotitan', 'titan')
      titan.ownerSeatId = 1
      game.kill('titan'); game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('titan')
      nextUpkeep(game)
      expect(game.state.activeSeatId).toBe(2)
      expect(game.zone(1, 'graveyardCards')).toContain('titan')
      nextUpkeep(game)
      expect(game.state.activeSeatId).toBe(1)
      expect(game.zone(1, 'battlefieldCards')).toContain('titan')
    })
  })
})

describe("v5c-tectonic-giant", () => {
  // V5C: Tectonic Giant.
  const NAMES = ['Tectonic Giant', 'Lightning Bolt', 'Giant Growth', 'Grizzly Bears', 'Island', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const setup = () => {
    const game = familyTable(cards) as any
    game.put(1, 'Tectonic Giant', 'giant')
    for (const id of ['a', 'b', 'c']) game.put(1, 'Island', id, 'mainDeck')
    return game
  }

  describe('V5C Tectonic Giant', () => {
    it('attacks: mode one deals 3 damage to each opponent', () => {
      const game = setup()
      const life = game.seats[1].lifeTotal
      game.find('giant').enteredTurnNumber = 0
      game.attack('giant')
      game.drain(['0'])
      expect(game.seats[1].lifeTotal).toBe(life - 3)
      expect(game.zone(1, 'exileCards').length).toBe(0)
    })
    it('becomes the target of an opponent\'s spell: mode two exiles the top two cards and lets you play one of them', () => {
      const game = setup()
      game.state.activeSeatId = 2; game.state.step = 'precombatMain'; game.state.prioritySeatId = 2
      game.put(2, 'Mountain', 'mtn', 'handCards')
      const library = game.seats[0].mainDeck.map((c: any) => c.id)
      const life = game.seats[1].lifeTotal
      const bolt = game.cast('Lightning Bolt', { targetCardId: 'giant' }, {}, 2)
      expect(bolt.ok, bolt.error).toBe(true)
      game.trigger(bolt.events ?? []); game.drain(['1'])
      const exiled = game.seats[0].exileCards
      expect(exiled.length).toBe(2)
      expect(exiled.filter((card: any) => card.landImpulsePermission).length).toBe(1)
      expect(game.seats[0].mainDeck.length).toBe(library.length - 2)
      expect(game.seats[1].lifeTotal).toBe(life)
    })
    it('does not trigger when you target it with your own spell', () => {
      const game = setup()
      game.put(1, 'Giant Growth', 'growth', 'handCards')
      const life = game.seats[1].lifeTotal
      const cast = game.cast('Giant Growth', { targetCardId: 'giant' }, {}, 1)
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.seats[1].lifeTotal).toBe(life)
      expect(game.zone(1, 'exileCards').length).toBe(0)
    })
  })
})

describe("v5d-snapdax", () => {
  // V5D: Snapdax, Apex of the Hunt.
  const NAMES = ['Snapdax, Apex of the Hunt', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Jace Beleren']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const total = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number

  describe('V5D Snapdax, Apex of the Hunt', () => {
    it('cast for its mutate cost {2}{B/R}{W}{W} over a non-Human creature, deals 4 damage to a creature an opponent controls and you gain 4 life', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'host'); game.put(2, 'Hill Giant', 'theirs'); game.put(2, 'Serra Angel', 'angel')
      const life = game.seats[0].lifeTotal
      const before = total(game); const white = game.seats[0].manaCounters.white
      const cast = game.cast('Snapdax, Apex of the Hunt', { targetCardId: 'host' }, { mutate: true, mutateTop: true })
      expect(cast.ok, cast.error).toBe(true)
      // The mutate cost is five mana with two white (the normal cost is four mana with one white).
      expect(before - total(game)).toBe(5)
      expect(white - game.seats[0].manaCounters.white).toBe(2)
      game.trigger(cast.events ?? [])
      for (let guard = 0; guard < 6 && !game.state.pendingKeywordChoice && game.state.stack.length; guard += 1) game.resolve()
      game.drain(['theirs'])
      expect(game.zone(2, 'graveyardCards')).toContain('theirs')
      expect(game.zone(2, 'graveyardCards')).not.toContain('angel')
      expect(game.seats[0].lifeTotal).toBe(life + 4)
    })
    it('cast normally (not mutating), it does not trigger', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'theirs')
      const life = game.seats[0].lifeTotal
      const cast = game.cast('Snapdax, Apex of the Hunt', {}, {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.zone(2, 'graveyardCards')).not.toContain('theirs')
      expect(game.seats[0].lifeTotal).toBe(life)
    })
    it('can target an opposing planeswalker but not its own creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'host'); game.put(1, 'Hill Giant', 'mine'); game.put(2, 'Jace Beleren', 'jace')
      game.find('jace').numberCounter = 5
      const cast = game.cast('Snapdax, Apex of the Hunt', { targetCardId: 'host' }, { mutate: true, mutateTop: true }); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      for (let guard = 0; guard < 6 && !game.state.pendingKeywordChoice && game.state.stack.length; guard += 1) game.resolve()
      const options = JSON.stringify(game.state.pendingKeywordChoice?.decision?.options ?? [])
      expect(options).toContain('"jace"'); expect(options).not.toContain('"mine"')
    })
  })
})

describe("v5e-salvation-swan", () => {
  // V5E: Salvation Swan.
  const NAMES = ['Salvation Swan', 'Grizzly Bears', 'Serra Angel', 'Storm Crow', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const flying = (game: any, id: string) => JSON.stringify(game.view(game.find(id))).includes('Flying')
  const toTargetChoice = (game: any, events: any[]) => {
    game.trigger(events)
    for (let guard = 0; guard < 6 && !game.state.pendingKeywordChoice && game.state.stack.length; guard += 1) game.resolve()
    return JSON.stringify(game.state.pendingKeywordChoice?.decision?.options ?? [])
  }

  describe('V5E Salvation Swan', () => {
    it('when it enters, exiles a creature without flying (not one with flying) and returns it at the next end step with a flying counter', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Serra Angel', 'angel'); game.put(2, 'Hill Giant', 'theirs')
      const cast = game.cast('Salvation Swan', {}, {}); expect(cast.ok, cast.error).toBe(true)
      const options = toTargetChoice(game, cast.events ?? [])
      expect(options).toContain('"bears"'); expect(options).not.toContain('"angel"'); expect(options).not.toContain('"theirs"')
      game.drain(['bears'])
      expect(game.zone(1, 'exileCards')).toContain('bears')
      expect(flying(game, 'angel')).toBe(true)
      game.state.step = 'postcombatMain'
      runTo(game, 'end'); game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('bears')
      expect(game.find('bears').flyingCounters ?? game.find('bears').counters?.flying ?? 0).toBeGreaterThan(0)
      expect(flying(game, 'bears')).toBe(true)
    })
    it('also triggers when another Bird you control enters, not for a Bird an opponent controls', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Salvation Swan', 'swan'); game.put(1, 'Grizzly Bears', 'bears')
      game.enter('Storm Crow', 'crow', 2); game.drain()
      expect(game.zone(1, 'exileCards')).toEqual([])
      const events = [{ type: 'permanent-entered', cardId: 'crow2', seatId: 1, ownerSeatId: 1, cardName: 'Storm Crow', name: 'Storm Crow', typeLine: 'Creature — Bird', sourceZone: 'hand' }]
      game.put(1, 'Storm Crow', 'crow2')
      const options = toTargetChoice(game, events)
      expect(options).toContain('"bears"')
    })
  })
})

describe("v5f-extra-turn-then-lose", () => {
  // V5F: Final Fortune, Last Chance, Warrior's Oath (the delayed loss waits for the extra turn's end step).
  const NAMES = ['Final Fortune', 'Last Chance', "Warrior's Oath", 'Island', 'Temporal Manipulation']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const setup = () => {
    const game = familyTable(cards) as any
    for (const seat of [0, 1]) for (let i = 0; i < 8; i += 1) game.put(seat + 1, 'Island', `lib${seat}${i}`, 'mainDeck')
    return game
  }

  describe.each(['Final Fortune', 'Last Chance', "Warrior's Oath"])('V5F %s', (name) => {
    it('takes an extra turn after this one and you lose the game only at the beginning of that turn\'s end step', () => {
      const game = setup()
      game.state.step = 'precombatMain'; game.state.activeSeatId = 1; game.state.prioritySeatId = 1
      const turn = game.state.turnNumber
      const cast = game.cast(name, {}, {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.state.extraTurnSeatIds).toEqual([1])
      runTo(game, 'endStep'); game.drain()
      expect(game.state.step).toBe('endStep'); expect(game.state.turnNumber).toBe(turn)
      expect(game.seats[0].isEliminated ?? false).toBe(false)
      expect(game.state.gameOver ?? false).toBe(false)
      // The extra turn is mine; its main phase: still in the game; its end step: I lose.
      runTo(game, 'upkeep'); game.drain()
      expect(game.state.turnNumber).toBe(turn + 1)
      expect(game.state.activeSeatId).toBe(1)
      expect(game.seats[0].pendingLossReason ?? null).toBe(null)
      runTo(game, 'endStep'); game.drain()
      expect(game.state.turnNumber).toBe(turn + 1)
      expect(game.seats[0].pendingLossReason === 'effect' || game.seats[0].isEliminated === true || game.state.gameOver === true).toBe(true)
    })
  })

  describe('RV36S Last Chance with another extra turn', () => {
    it('loses at the end step of the turn Last Chance created, not of the other extra turn taken first', () => {
      const game = setup()
      game.state.step = 'precombatMain'; game.state.activeSeatId = 1; game.state.prioritySeatId = 1
      const turn = game.state.turnNumber
      let cast = game.cast('Last Chance', {}, {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      cast = game.cast('Temporal Manipulation', {}, {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.state.extraTurnSeatIds).toEqual([1, 1])
      runTo(game, 'endStep'); game.drain()
      // The most recently created extra turn (Temporal Manipulation's) comes first (500.7): no loss at its end step.
      runTo(game, 'upkeep'); game.drain()
      expect(game.state.turnNumber).toBe(turn + 1)
      runTo(game, 'endStep'); game.drain()
      expect(game.seats[0].pendingLossReason ?? null).toBe(null)
      expect(game.seats[0].isEliminated ?? false).toBe(false)
      expect(game.state.gameOver ?? false).toBe(false)
      // Then Last Chance's turn: the loss comes at its end step.
      runTo(game, 'upkeep'); game.drain()
      expect(game.state.turnNumber).toBe(turn + 2)
      expect(game.seats[0].pendingLossReason ?? null).toBe(null)
      runTo(game, 'endStep'); game.drain()
      expect(game.seats[0].pendingLossReason === 'effect' || game.seats[0].isEliminated === true || game.state.gameOver === true).toBe(true)
    })
  })
})

describe("v5g-plagon-and-winter-soldier", () => {
  // V5G: Plagon, Lord of the Beach; Winter Soldier, Reborn Avenger.
  const NAMES = ['Plagon, Lord of the Beach', 'Winter Soldier, Reborn Avenger', 'Grizzly Bears', 'Wall of Omens', 'Hill Giant', 'Serra Angel', 'Island', 'Spectacular Spider-Man']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const total = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number

  describe('V5G Plagon, Lord of the Beach', () => {
    it('draws a card for each creature you control with toughness greater than its power, itself included', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Wall of Omens', 'wall'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Wall of Omens', 'theirs')
      for (let i = 0; i < 6; i += 1) game.put(1, 'Island', `lib${i}`, 'mainDeck')
      const hand = game.seats[0].handCards.length
      const cast = game.cast('Plagon, Lord of the Beach', {}, {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      // Plagon (0/3) and Wall of Omens (0/4) count; Grizzly Bears (2/2) and the opponent's Wall don't.
      expect(game.seats[0].handCards.length).toBe(hand + 2)
    })
    it('{W/U}: a creature you control assigns combat damage equal to its toughness this turn; not an opponent\'s creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Plagon, Lord of the Beach', 'plagon'); game.put(1, 'Wall of Omens', 'wall'); game.put(2, 'Wall of Omens', 'theirs')
      expect(game.activate('plagon', { index: 0, targetCardId: 'theirs', hybrid: ['white'] }).ok).toBe(false)
      expect(game.view(game.find('wall')).assignsCombatDamageByToughness).not.toBe(true)
      const before = total(game)
      const result = game.activate('plagon', { index: 0, targetCardId: 'wall', hybrid: ['white'] }); expect(result.ok, result.error).toBe(true)
      expect(total(game)).toBe(before - 1)
      game.trigger(result.events ?? []); game.drain()
      expect(game.view(game.find('wall')).assignsCombatDamageByToughness).toBe(true)
      expect(game.view(game.find('theirs')).assignsCombatDamageByToughness).not.toBe(true)
    })
  })

  describe('V5G Winter Soldier, Reborn Avenger', () => {
    const attackWith = (...graveyard: [string, string][]) => {
      const game = familyTable(cards) as any
      game.put(1, 'Winter Soldier, Reborn Avenger', 'soldier'); game.find('soldier').enteredTurnNumber = 0
      for (const [name, id] of graveyard) game.put(1, name, id, 'graveyardCards')
      game.attack('soldier')
      return game
    }
    it('attacking returns a creature card with mana value up to its power (3), not a bigger one', () => {
      const game = attackWith(['Grizzly Bears', 'bears'], ['Hill Giant', 'giant'], ['Serra Angel', 'angel'])
      const options = JSON.stringify(game.state.pendingKeywordChoice?.decision?.options ?? [])
      expect(options).toContain('"bears"'); expect(options).not.toContain('"giant"'); expect(options).not.toContain('"angel"')
      game.drain(['bears'])
      expect(game.zone(1, 'battlefieldCards')).toContain('bears')
      expect(game.find('bears').plusOneCounters ?? 0).toBe(0)
    })
    it('a Hero enters with an additional +1/+1 counter', () => {
      const game = attackWith(['Spectacular Spider-Man', 'hero'])
      game.drain(['hero'])
      expect(game.zone(1, 'battlefieldCards')).toContain('hero')
      expect(game.find('hero').plusOneCounters).toBe(1)
    })
  })
})

describe("v5h-mishra-tamer-of-mak-fawa", () => {
  // V5H: Mishra, Tamer of Mak Fawa.
  const NAMES = ['Mishra, Tamer of Mak Fawa', 'Grizzly Bears', 'Lightning Bolt', 'Sol Ring', 'Island', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const boltAtBears = (game: any) => {
    game.state.activeSeatId = 2; game.state.step = 'precombatMain'; game.state.prioritySeatId = 2
    const bolt = game.cast('Lightning Bolt', { targetCardId: 'bears' }, {}, 2)
    expect(bolt.ok, bolt.error).toBe(true)
    game.trigger(bolt.events ?? [])
  }
  const setup = () => {
    const game = familyTable(cards) as any
    game.put(1, 'Mishra, Tamer of Mak Fawa', 'mishra'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Island', 'island'); game.put(2, 'Mountain', 'mountain')
    return game
  }

  describe('V5H Mishra, Tamer of Mak Fawa', () => {
    it('Ward—Sacrifice a permanent: an opponent who targets one of your permanents sacrifices a permanent or the spell is countered', () => {
      const paid = setup()
      boltAtBears(paid); paid.drain(['pay', 'island'])
      expect(paid.zone(2, 'graveyardCards')).toContain('island')
      expect(paid.zone(1, 'graveyardCards')).toContain('bears')
      const declined = setup()
      boltAtBears(declined); declined.drain(['decline'])
      expect(declined.zone(2, 'battlefieldCards')).toContain('island')
      expect(declined.zone(1, 'battlefieldCards')).toContain('bears')
    })
    it('counters the spell when the opponent controls no permanent to sacrifice', () => {
      const game = setup()
      game.seats[1].battlefieldCards = []
      boltAtBears(game); game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('bears')
    })
    it('artifact cards in your graveyard have unearth {1}{B}{R}, not creature cards or an opponent\'s artifact', () => {
      const game = setup()
      game.put(1, 'Sol Ring', 'ring', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'dead', 'graveyardCards'); game.put(2, 'Sol Ring', 'theirs', 'graveyardCards')
      const summary = (id: string) => getCardKeywordAbilitySummary(game.seats.flatMap((seat: any) => seat.graveyardCards).find((card: any) => card.id === id), game.seats)
      expect(summary('ring')?.unearth).toMatchObject({ manaCost: { generic: 1, black: 1, red: 1 } })
      expect(summary('dead')?.unearth).toBeUndefined()
      expect(summary('theirs')?.unearth).toBeUndefined()
      // Paying the unearth cost: {1}{B}{R}, three mana with one black and one red.
      const mana = game.seats[0].manaCounters
      const before = { ...mana }
      const response: any = activateKeywordAbility(game.seats, game.state, 1, 'ring', 'unearth')
      expect(response.ok, response.error).toBe(true)
      const spent = Object.keys(before).reduce((sum, color) => sum + before[color] - mana[color], 0)
      expect(spent).toBe(3)
      expect(before.black - mana.black).toBeGreaterThanOrEqual(1); expect(before.red - mana.red).toBeGreaterThanOrEqual(1)
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('ring')
      expect(game.zone(1, 'graveyardCards')).not.toContain('ring')
      // As for a creature, it is exiled at the beginning of the next end step.
      game.state.step = 'precombatMain'
      runTo(game, 'endStep'); game.drain()
      expect(game.zone(1, 'exileCards')).toContain('ring')
      expect(game.zone(1, 'battlefieldCards')).not.toContain('ring')
    })
  })
})

describe("v5i-gryffs-boon", () => {
  // V5I: Gryff's Boon.
  const NAMES = ["Gryff's Boon", 'Grizzly Bears', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const total = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number

  describe("V5I Gryff's Boon", () => {
    it('enchanted creature gets +1/+0 and has flying', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      const cast = game.cast("Gryff's Boon", { targetCardId: 'bears' }, {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.view(game.find('bears'))).toMatchObject({ power: 3, toughness: 2 })
      expect(JSON.stringify(game.view(game.find('bears')))).toContain('Flying')
    })
    it('{3}{W} from the graveyard returns it attached to a target creature, as a sorcery only', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant'); game.put(1, "Gryff's Boon", 'boon', 'graveyardCards')
      game.state.step = 'declareAttackers'
      expect(game.activate('boon', { index: 0, targetCardId: 'bears' }).ok).toBe(false)
      game.state.step = 'precombatMain'; game.state.activeSeatId = 1; game.state.prioritySeatId = 1
      const before = total(game)
      const result = game.activate('boon', { index: 0, targetCardId: 'giant' }); expect(result.ok, result.error).toBe(true)
      expect(before - total(game)).toBe(4)
      game.trigger(result.events ?? []); game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('boon')
      expect(game.find('boon').attachedToCardId).toBe('giant')
      expect(game.view(game.find('giant')).power).toBe(4)
    })
  })
})

describe("v5j-invigorating-hot-spring", () => {
  // V5J: Invigorating Hot Spring.
  const NAMES = ['Invigorating Hot Spring', 'Grizzly Bears', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const hasHaste = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? []).includes('Haste')

  describe('V5J Invigorating Hot Spring', () => {
    it('enters with four +1/+1 counters', () => {
      const game = familyTable(cards) as any
      const cast = game.cast('Invigorating Hot Spring', {}, {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.seats[0].battlefieldCards.find((card: any) => card.name === 'Invigorating Hot Spring').plusOneCounters).toBe(4)
    })
    it('removes a counter to put one on a creature you control, once each turn and as a sorcery; counters make a creature modified, which gives it haste', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Invigorating Hot Spring', 'spring'); game.find('spring').plusOneCounters = 4
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      expect(hasHaste(game, 'bears')).toBe(false)
      game.state.step = 'declareAttackers'
      expect(game.activate('spring', { index: 0, targetCardId: 'bears' }).ok).toBe(false)
      game.state.step = 'precombatMain'; game.state.activeSeatId = 1; game.state.prioritySeatId = 1
      expect(game.activate('spring', { index: 0, targetCardId: 'giant' }).ok).toBe(false)
      const result = game.activate('spring', { index: 0, targetCardId: 'bears' }); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.find('spring').plusOneCounters).toBe(3)
      expect(game.find('bears').plusOneCounters).toBe(1)
      expect(hasHaste(game, 'bears')).toBe(true)
      expect(hasHaste(game, 'giant')).toBe(false)
      const again = game.activate('spring', { index: 0, targetCardId: 'bears' })
      expect(again.ok).toBe(false)
      expect(game.find('spring').plusOneCounters).toBe(3)
    })
  })
})

describe("v5k-walking-bulwark-and-burnt-offering", () => {
  // V5K: Walking Bulwark, Burnt Offering.
  const NAMES = ['Walking Bulwark', 'Burnt Offering', 'Grizzly Bears', 'Hill Giant', 'Wall of Omens', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('V5K Walking Bulwark', () => {
    it('{2} (sorcery speed): a creature with defender gains haste, can attack despite defender and assigns combat damage by toughness this turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Walking Bulwark', 'bulwark'); game.put(1, 'Wall of Omens', 'wall'); game.put(1, 'Grizzly Bears', 'bears')
      game.state.step = 'declareAttackers'
      expect(game.activate('bulwark', { index: 0, targetCardId: 'wall' }).ok).toBe(false)
      game.state.step = 'precombatMain'; game.state.activeSeatId = 1; game.state.prioritySeatId = 1
      // A creature without defender is not a legal target.
      expect(game.activate('bulwark', { index: 0, targetCardId: 'bears' }).ok).toBe(false)
      const before = Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
      const result = game.activate('bulwark', { index: 0, targetCardId: 'wall' }); expect(result.ok, result.error).toBe(true)
      const after = Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
      expect(before - after).toBe(2)
      game.trigger(result.events ?? []); game.drain()
      const view = game.view(game.find('wall'))
      expect(JSON.stringify(view)).toContain('Haste')
      expect(view.assignsCombatDamageByToughness).toBe(true)
      expect(JSON.stringify(view)).toMatch(/Can attack as though/)
    })
  })

  describe('V5K Burnt Offering', () => {
    it('sacrifices a creature as a cost and adds X mana of {B} and/or {R}, X its mana value', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Serra Angel', 'angel')
      const mana = () => game.seats[0].manaCounters
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 1, red: 0, green: 0, colorless: 0 }
      const cast = game.castRaw(1, 'Burnt Offering', 'offering', {}, { costs: { payments: [{ cardIds: ['angel'] }] } })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      // The Angel's mana value is 5: five mana, each {B} or {R}.
      game.drain(['R', 'R', 'B', 'R', 'B'])
      expect(game.zone(1, 'graveyardCards')).toContain('angel')
      expect(mana().red).toBe(3); expect(mana().black).toBe(2)
    })
    it('cannot be cast without a creature to sacrifice', () => {
      const game = familyTable(cards) as any
      game.seats[0].battlefieldCards = []
      expect(game.cast('Burnt Offering', {}, {}).ok).toBe(false)
    })
  })
})

describe("v5l-unravel", () => {
  // V5L: Unravel (and the stackObject form of the manaSpent quantity).
  const NAMES = ['Unravel', 'Hill Giant', 'Ruby Medallion', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const run = (reduced: boolean) => {
    const game = familyTable(cards) as any
    game.put(1, 'Island', 'lib1', 'mainDeck'); game.put(1, 'Island', 'lib2', 'mainDeck')
    if (reduced) game.put(2, 'Ruby Medallion', 'medallion')
    game.state.activeSeatId = 2; game.state.step = 'precombatMain'; game.state.prioritySeatId = 2
    const giant = game.cast('Hill Giant', {}, {}, 2); expect(giant.ok, giant.error).toBe(true)
    const hand = game.seats[0].handCards.length
    game.state.prioritySeatId = 1
    const stackId = game.state.stack.at(-1).id
    const unravel = game.cast('Unravel', { targetStackObjectId: stackId, stackObjectId: stackId }, {}, 1); expect(unravel.ok, unravel.error).toBe(true)
    game.trigger(unravel.events ?? []); game.drain()
    return { game, drawn: game.seats[0].handCards.length - hand }
  }

  describe('V5L Unravel', () => {
    it('counters the spell and draws a card when less mana was spent than its mana value', () => {
      const { game, drawn } = run(true)
      expect(game.zone(2, 'graveyardCards')).toContain('Hill Giant-spell')
      expect(drawn).toBe(1)
    })
    it('counters the spell and draws nothing when its full mana value was spent', () => {
      const { game, drawn } = run(false)
      expect(game.zone(2, 'graveyardCards')).toContain('Hill Giant-spell')
      expect(drawn).toBe(0)
    })
  })
})

describe("v5m-mana-sculpt", () => {
  // V5M: Mana Sculpt.
  const NAMES = ['Mana Sculpt', 'Hill Giant', 'Snapcaster Mage', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const run = (wizard: boolean) => {
    const game = familyTable(cards) as any
    for (let i = 0; i < 6; i += 1) { game.put(1, 'Island', `a${i}`, 'mainDeck'); game.put(2, 'Island', `b${i}`, 'mainDeck') }
    if (wizard) game.put(1, 'Snapcaster Mage', 'wizard')
    game.state.activeSeatId = 2; game.state.step = 'precombatMain'; game.state.prioritySeatId = 2
    const giant = game.cast('Hill Giant', {}, {}, 2); expect(giant.ok, giant.error).toBe(true)
    const stackId = game.state.stack.at(-1).id
    game.state.prioritySeatId = 1
    const sculpt = game.cast('Mana Sculpt', { targetStackObjectId: stackId, stackObjectId: stackId }, {}, 1); expect(sculpt.ok, sculpt.error).toBe(true)
    game.trigger(sculpt.events ?? []); game.drain()
    expect(game.zone(2, 'graveyardCards')).toContain('Hill Giant-spell')
    return game
  }
  const toMyMain = (game: any) => {
    game.seats[0].manaCounters.colorless = 0
    advance(game, 'precombatMain', 2); game.drain()
    for (let guard = 0; guard < 6 && !(game.state.activeSeatId === 1 && game.state.step === 'precombatMain'); guard += 1) { runTo(game, game.state.activeSeatId === 1 ? 'precombatMain' : 'upkeep'); game.drain() }
    return game.seats[0].manaCounters.colorless
  }

  describe('V5M Mana Sculpt', () => {
    it('with a Wizard, adds {C} equal to the mana spent on the countered spell at the beginning of your next main phase', () => {
      const game = run(true)
      expect(game.state.delayedTriggers?.length).toBe(1)
      expect(game.state.activeSeatId).toBe(2)
      toMyMain(game)
      expect(game.state.activeSeatId).toBe(1)
      expect(game.seats[0].manaCounters.colorless).toBe(4)
    })
    it('without a Wizard, no mana is added later', () => {
      const game = run(false)
      expect(game.state.delayedTriggers?.length ?? 0).toBe(0)
    })
  })
})

describe("v5p-far-fortune-end-boss", () => {
  // V5P: Far Fortune, End Boss.
  const NAMES = ['Far Fortune, End Boss', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('V5P Far Fortune, End Boss', () => {
    it('Start your engines!: a player with no speed gets speed 1 when it enters', () => {
      const game = familyTable(cards) as any
      expect(game.seats[0].speed ?? 0).toBe(0)
      const cast = game.cast('Far Fortune, End Boss', {}, {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.seats[0].speed).toBe(1)
    })
    it('deals 1 damage to each opponent whenever you attack', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Far Fortune, End Boss', 'boss'); game.put(1, 'Grizzly Bears', 'bears'); game.find('bears').enteredTurnNumber = 0
      const life = game.seats[1].lifeTotal
      game.attack('bears')
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(life - 1)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('at max speed a source you control deals 1 more damage to an opponent or a permanent an opponent controls, not otherwise', () => {
      const slow = familyTable(cards) as any
      slow.put(1, 'Far Fortune, End Boss', 'boss'); slow.put(2, 'Hill Giant', 'giant'); slow.seats[0].speed = 3
      const bolt = slow.cast('Lightning Bolt', { targetCardId: 'giant' }, {}, 1); expect(bolt.ok, bolt.error).toBe(true)
      slow.trigger(bolt.events ?? []); slow.drain()
      expect(slow.zone(2, 'graveyardCards')).toContain('giant')
      const slowFace = familyTable(cards) as any
      slowFace.put(1, 'Far Fortune, End Boss', 'boss'); slowFace.seats[0].speed = 3
      const before = slowFace.seats[1].lifeTotal
      const face = slowFace.cast('Lightning Bolt', { targetSeatId: 2 }, {}, 1); expect(face.ok, face.error).toBe(true)
      slowFace.trigger(face.events ?? []); slowFace.drain()
      expect(slowFace.seats[1].lifeTotal).toBe(before - 3)
      const fast = familyTable(cards) as any
      fast.put(1, 'Far Fortune, End Boss', 'boss'); fast.seats[0].speed = 4
      const fastLife = fast.seats[1].lifeTotal
      const hit = fast.cast('Lightning Bolt', { targetSeatId: 2 }, {}, 1); expect(hit.ok, hit.error).toBe(true)
      fast.trigger(hit.events ?? []); fast.drain()
      expect(fast.seats[1].lifeTotal).toBe(fastLife - 4)
      const own = familyTable(cards) as any
      own.put(1, 'Far Fortune, End Boss', 'boss'); own.seats[0].speed = 4
      const ownLife = own.seats[0].lifeTotal
      const self = own.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 1); expect(self.ok, self.error).toBe(true)
      own.trigger(self.events ?? []); own.drain()
      expect(own.seats[0].lifeTotal).toBe(ownLife - 3)
    })
    it('RV36S: at max speed the +1 applies to a permanent an opponent controls (a 4/4 dies to a Bolt), and not below max speed', () => {
      const bolt = (speed: number) => {
        const game = familyTable(cards) as any
        game.put(1, 'Far Fortune, End Boss', 'boss'); game.put(2, 'Serra Angel', 'angel'); game.seats[0].speed = speed
        const cast = game.cast('Lightning Bolt', { targetCardId: 'angel' }, {}, 1); expect(cast.ok, cast.error).toBe(true)
        game.trigger(cast.events ?? []); game.drain()
        return game
      }
      const fast = bolt(4)
      expect(fast.zone(2, 'graveyardCards')).toContain('angel')
      const slow = bolt(3)
      expect(slow.find('angel')).toBeTruthy()
      expect(slow.find('angel').damageMarked).toBe(3)
    })
  })
})

describe("v5q-warcry-phoenix", () => {
  // V5Q: Warcry Phoenix.
  const NAMES = ['Warcry Phoenix', 'Grizzly Bears', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const setup = (attackers: number, where: 'graveyardCards' | 'battlefieldCards' = 'graveyardCards') => {
    const game = familyTable(cards) as any
    game.put(1, 'Warcry Phoenix', 'phoenix', where)
    const ids: string[] = []
    for (let i = 0; i < attackers; i += 1) { game.put(1, 'Grizzly Bears', `b${i}`); game.find(`b${i}`).enteredTurnNumber = 0; ids.push(`b${i}`) }
    return { game, ids }
  }
  // Declares the attackers in a real declare attackers step; mana is added again (the pool empties between steps) before the triggers resolve.
  const apply = (game: any, result: any) => {
    expect(result.ok, result.error).toBe(true)
    if (result.turnState && result.turnState !== game.state) { for (const key of Object.keys(game.state)) delete game.state[key]; Object.assign(game.state, result.turnState) }
  }
  const attackWithMana = (game: any, ids: string[]) => {
    advance(game, 'beginningOfCombat', 1)
    game.state.attackers = []; game.state.blockers = []
    for (const id of ids) apply(game, declareAttacker(game.seats, game.state, 1, id, 2))
    game.mana()
    apply(game, passPriority(game.seats, game.state, 1, getBattlefieldTriggeredAbilities))
    apply(game, passPriority(game.seats, game.state, 2, getBattlefieldTriggeredAbilities))
  }
  const total = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number

  describe('V5Q Warcry Phoenix', () => {
    it('attacking with three creatures lets you pay {2}{R} to return it from the graveyard tapped and attacking', () => {
      const { game, ids } = setup(3)
      attackWithMana(game, ids)
      const before = total(game)
      game.drain(['pay'])
      expect(before - total(game)).toBe(3)
      expect(game.zone(1, 'battlefieldCards')).toContain('phoenix')
      expect(game.find('phoenix').rotation).toBe(90)
      expect(game.state.attackers.map((a: any) => a.cardId ?? a)).toContain('phoenix')
    })
    it('declining leaves it in the graveyard; two attackers do not trigger; on the battlefield it has no graveyard trigger', () => {
      const declined = setup(3)
      attackWithMana(declined.game, declined.ids)
      declined.game.drain(['decline'])
      expect(declined.game.zone(1, 'graveyardCards')).toContain('phoenix')
      const two = setup(2)
      attackWithMana(two.game, two.ids); two.game.drain()
      expect(two.game.zone(1, 'graveyardCards')).toContain('phoenix')
      const alive = setup(3, 'battlefieldCards')
      attackWithMana(alive.game, alive.ids); alive.game.drain()
      expect(alive.game.state.pendingKeywordChoice ?? null).toBe(null)
    })
  })
})

describe("v5r-barrow-ghoul", () => {
  // V5R: Barrow Ghoul.
  const NAMES = ['Barrow Ghoul', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  // Ends the turn and runs to the next upkeep, which is the other player's.
  const nextUpkeep = (game: any) => { if (game.state.step === 'upkeep') { game.drain(); runTo(game, 'postcombatMain') } else advance(game, 'postcombatMain'); game.drain(); runTo(game, 'upkeep') }
  const setup = () => {
    const game = familyTable(cards) as any
    for (let i = 0; i < 8; i += 1) { game.put(1, 'Island', `a${i}`, 'mainDeck'); game.put(2, 'Island', `b${i}`, 'mainDeck') }
    game.put(1, 'Barrow Ghoul', 'ghoul')
    return game
  }

  describe('V5R Barrow Ghoul', () => {
    it('at your upkeep, exile the top creature card of your graveyard (not a card above it) to keep it', () => {
      const game = setup()
      game.put(1, 'Grizzly Bears', 'older', 'graveyardCards'); game.put(1, 'Hill Giant', 'topCreature', 'graveyardCards'); game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards')
      nextUpkeep(game); expect(game.state.activeSeatId).toBe(2); game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('ghoul')
      expect(game.zone(1, 'exileCards')).toEqual([])
      nextUpkeep(game); expect(game.state.activeSeatId).toBe(1)
      game.drain(['exile'])
      expect(game.zone(1, 'battlefieldCards')).toContain('ghoul')
      expect(game.zone(1, 'exileCards')).toEqual(['topCreature'])
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['older', 'bolt']))
    })
    it('is sacrificed when you decline, and when your graveyard has no creature card', () => {
      const declined = setup()
      declined.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      nextUpkeep(declined); declined.drain(); nextUpkeep(declined); expect(declined.state.activeSeatId).toBe(1)
      declined.drain(['sacrifice'])
      expect(declined.zone(1, 'graveyardCards')).toContain('ghoul')
      expect(declined.zone(1, 'exileCards')).toEqual([])
      const empty = setup()
      empty.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards')
      nextUpkeep(empty); empty.drain(); nextUpkeep(empty); expect(empty.state.activeSeatId).toBe(1); empty.drain()
      expect(empty.zone(1, 'graveyardCards')).toContain('ghoul')
    })
    it('does not trigger at an opponent\'s upkeep', () => {
      const game = setup()
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      nextUpkeep(game); expect(game.state.activeSeatId).toBe(2); game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('ghoul')
      expect(game.zone(1, 'exileCards')).toEqual([])
    })
  })
})

describe("v5s-mishra-eminent-one", () => {
  // V5S: Mishra, Eminent One.
  const NAMES = ['Mishra, Eminent One', 'Sol Ring', 'Walking Bulwark', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('V5S Mishra, Eminent One', () => {
    it('at the beginning of combat creates a 4/4 Construct artifact creature copy named Mishra\'s Warform with haste, sacrificed at the next end step', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mishra, Eminent One', 'mishra'); game.put(1, 'Sol Ring', 'ring'); game.put(1, 'Walking Bulwark', 'jugg'); game.put(2, 'Sol Ring', 'theirs')
      advance(game, 'precombatMain'); game.drain()
      runTo(game, 'beginningOfCombat')
      // The only legal target is the Sol Ring: not Juggernaut (a creature) and not an opponent's artifact.
      game.drain()
      const token = game.seats[0].battlefieldCards.find((card: any) => card.isToken)
      expect(token).toBeTruthy()
      const view = game.view(token)
      expect(view).toMatchObject({ name: "Mishra's Warform", power: 4, toughness: 4 })
      expect(view.typeLine).toMatch(/Artifact Creature — Construct/)
      expect(JSON.stringify(view.keywords)).toContain('Haste')
      expect(game.find('ring')).toBeTruthy()
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.isToken).length).toBe(1)
      expect(game.view(game.find('jugg')).power).toBe(0)
      runTo(game, 'endStep'); game.drain()
      expect(game.seats[0].battlefieldCards.some((card: any) => card.isToken)).toBe(false)
    })
    it('does not trigger on an opponent\'s turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mishra, Eminent One', 'mishra'); game.put(1, 'Sol Ring', 'ring')
      advance(game, 'precombatMain', 2); game.state.activeSeatId = 2; game.drain()
      runTo(game, 'beginningOfCombat'); game.drain()
      expect(game.seats[0].battlefieldCards.some((card: any) => card.isToken)).toBe(false)
    })
  })
})

describe("v5t-grudge-keeper", () => {
  // V5T: Grudge Keeper (and the `votedAgainstYou` player filter).
  const NAMES = ['Grudge Keeper', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const finish = (votes: { seatId: number, choice: string }[]) => {
    const game = familyTable(cards) as any
    game.put(1, 'Grudge Keeper', 'keeper')
    game.trigger([{ type: 'vote-finished', votes, sourceCardId: 'council' }]); game.drain()
    return game
  }

  describe('V5T Grudge Keeper', () => {
    it('an opponent who voted for a choice you did not vote for loses 2 life', () => {
      const game = finish([{ seatId: 1, choice: 'evidence' }, { seatId: 2, choice: 'punishment' }])
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('an opponent who voted for a choice you also voted for loses nothing', () => {
      const game = finish([{ seatId: 1, choice: 'evidence' }, { seatId: 2, choice: 'evidence' }])
      expect(game.seats[1].lifeTotal).toBe(20)
    })
    it('an opponent who did not vote loses nothing; you lose nothing for your own vote', () => {
      const game = finish([{ seatId: 1, choice: 'evidence' }])
      expect(game.seats[1].lifeTotal).toBe(20)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })
})

describe("v5u-cheering-fanatic", () => {
  // V5U: Cheering Fanatic.
  const NAMES = ['Cheering Fanatic', 'Hill Giant', 'Grizzly Bears', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  // Mana spent by the cast just made: the pool is refilled to 20 of each kind before every cast.
  const spent = (game: any) => Object.keys(game.seats[0].manaCounters).length * 20 - (Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number)

  describe('V5U Cheering Fanatic', () => {
    it('attacking: the chosen name makes spells with that name cost {1} less this turn, other names are unchanged', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Cheering Fanatic', 'fanatic'); game.find('fanatic').enteredTurnNumber = 0
      game.attack('fanatic')
      game.drain(['Hill Giant'])
      expect(game.state.pendingKeywordChoice ?? null).toBe(null)
      game.state.step = 'postcombatMain'; game.state.activeSeatId = 1; game.state.prioritySeatId = 1
      const giant = game.cast('Hill Giant', {}, {}); expect(giant.ok, giant.error).toBe(true)
      // Hill Giant {3}{R} costs {1} less: 3 mana. Grizzly Bears {1}{G} is unchanged: 2 mana.
      expect(spent(game)).toBe(3)
      game.drain()
      const bears = game.cast('Grizzly Bears', {}, {}); expect(bears.ok, bears.error).toBe(true)
      expect(spent(game)).toBe(2)
    })
    it('a spell with the chosen name costs full price without the attack trigger', () => {
      const game = familyTable(cards) as any
      const giant = game.cast('Hill Giant', {}, {}); expect(giant.ok, giant.error).toBe(true)
      expect(spent(game)).toBe(4)
    })
    it('applies to every player: an opponent casting a spell with the chosen name pays {1} less', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Cheering Fanatic', 'fanatic'); game.find('fanatic').enteredTurnNumber = 0
      game.attack('fanatic')
      game.drain(['Hill Giant'])
      for (const color of Object.keys(game.seats[1].manaCounters)) game.seats[1].manaCounters[color] = 20
      const before = Object.values(game.seats[1].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
      game.state.step = 'postcombatMain'; game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      const giant = game.cast('Hill Giant', {}, {}, 2); expect(giant.ok, giant.error).toBe(true)
      const after = Object.values(game.seats[1].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
      expect(before - after).toBe(3)
    })
  })
})

describe("v5v-torrent-of-souls", () => {
  // V5V: Torrent of Souls.
  const NAMES = ['Torrent of Souls', 'Grizzly Bears', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })


  describe('V5V Torrent of Souls', () => {
    it('black mana spent: returns the creature card; no red mana spent: nobody gets +2/+0', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'mine'); game.put(1, 'Hill Giant', 'dead', 'graveyardCards')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 5, red: 0, green: 0, colorless: 0 }
      const cast = game.castRaw(1, 'Torrent of Souls', 'torrent', { targetSeatId: 1, secondTargetCardId: 'dead' }, { hybridManaPayments: ['black'] })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('dead')
      expect(game.view(game.find('mine')).power).toBe(2)
    })
    it('red mana spent: creatures target player controls get +2/+0 and haste, and with no card target chosen the second part still happens', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'dead', 'graveyardCards'); game.put(2, 'Grizzly Bears', 'theirs')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 5, green: 0, colorless: 0 }
      const cast = game.castRaw(1, 'Torrent of Souls', 'torrent', { targetSeatId: 2 }, { hybridManaPayments: ['red'] })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.view(game.find('theirs')).power).toBe(4)
      expect(JSON.stringify(game.view(game.find('theirs')).keywords)).toContain('Haste')
      expect(game.zone(1, 'graveyardCards')).toContain('dead')
    })
    it('both {B} and {R} spent: does both', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'mine'); game.put(1, 'Hill Giant', 'dead', 'graveyardCards')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 3, red: 2, green: 0, colorless: 0 }
      const cast = game.castRaw(1, 'Torrent of Souls', 'torrent', { targetSeatId: 1, secondTargetCardId: 'dead' }, { hybridManaPayments: ['black'] })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('dead')
      expect(game.view(game.find('mine')).power).toBe(4)
    })
  })
})

describe("v5x-gale-waterdeep-prodigy", () => {
  // V5X: Gale, Waterdeep Prodigy (and `cast.origin: 'hand'`).
  const NAMES = ['Gale, Waterdeep Prodigy', 'Shock', 'Divination', 'Lightning Bolt', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const setup = () => {
    const game = familyTable(cards) as any
    game.put(1, 'Gale, Waterdeep Prodigy', 'gale')
    for (let i = 0; i < 4; i += 1) game.put(1, 'Island', `lib${i}`, 'mainDeck')
    game.state.step = 'precombatMain'; game.state.activeSeatId = 1; game.state.prioritySeatId = 1
    return game
  }

  describe('V5X Gale, Waterdeep Prodigy', () => {
    it('casting an instant from your hand lets you cast a sorcery card from your graveyard (paying its cost); it is exiled instead of going to the graveyard', () => {
      const game = setup()
      game.put(1, 'Divination', 'div', 'graveyardCards'); game.put(1, 'Lightning Bolt', 'bolt2', 'graveyardCards')
      const cast = game.cast('Shock', { targetSeatId: 2 }, {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      // The only legal target is the sorcery card: not the instant card in the graveyard.
      expect(game.state.stack.some((s: any) => s.kind === 'triggeredAbility')).toBe(true)
      for (let guard = 0; guard < 6 && game.state.stack.some((s: any) => s.kind === 'triggeredAbility') && !game.state.pendingKeywordChoice; guard += 1) game.resolve()
      if (game.state.pendingKeywordChoice?.decision?.type === 'chooseObjects') {
        const targets = JSON.stringify(game.state.pendingKeywordChoice.decision.options)
        expect(targets).toContain('"div"'); expect(targets).not.toContain('bolt2')
        game.answer(1, { value: 'div' })
        if (!game.state.pendingKeywordChoice) game.resolve()
      }
      if (game.state.pendingKeywordChoice?.decision?.type === 'yesNo') game.answer(1, { value: 'yes' })
      expect(game.state.pendingKeywordChoice.decision.type).toBe('castOffer')
      const divination = game.seats[0].graveyardCards.find((card: any) => card.id === 'div')
      expect(JSON.stringify(game.state.pendingKeywordChoice.decision.options)).not.toContain('bolt2')
      const before = Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
      const second: any = (castSpell as any)(game.seats, game.state, 1, 'div', getCardSpellDefinition(divination), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(second.ok, second.error).toBe(true)
      expect(before - (Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number)).toBe(3)
      game.drain(['decline'])
      expect(game.zone(1, 'exileCards')).toContain('div')
      expect(game.zone(1, 'graveyardCards')).not.toContain('div')
      expect(game.zone(1, 'graveyardCards')).toContain('bolt2')
    })
    it('casting a sorcery from your hand offers an instant card, not a sorcery card', () => {
      const game = setup()
      game.put(1, 'Divination', 'div2', 'graveyardCards'); game.put(1, 'Lightning Bolt', 'bolt2', 'graveyardCards')
      const cast = game.cast('Divination', {}, {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      for (let guard = 0; guard < 6 && game.state.stack.some((s: any) => s.kind === 'triggeredAbility') && !game.state.pendingKeywordChoice; guard += 1) game.resolve()
      if (game.state.pendingKeywordChoice?.decision?.type === 'chooseObjects') { game.answer(1, { value: 'bolt2' }); if (!game.state.pendingKeywordChoice) game.resolve() }
      if (game.state.pendingKeywordChoice?.decision?.type === 'yesNo') game.answer(1, { value: 'yes' })
      expect(game.state.pendingKeywordChoice.decision.type).toBe('castOffer')
      const offered = JSON.stringify(game.state.pendingKeywordChoice.decision.options)
      expect(offered).toContain('bolt2'); expect(offered).not.toContain('div2')
      expect(game.zone(1, 'graveyardCards')).toContain('div2')
    })
    it('does not trigger for a spell cast from a graveyard or by an opponent', () => {
      const game = setup()
      game.put(1, 'Divination', 'div', 'graveyardCards')
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      const cast = game.cast('Shock', { targetSeatId: 1 }, {}, 2); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      expect(game.state.stack.filter((s: any) => s.kind === 'triggeredAbility').length).toBe(0)
    })
  })
})

describe("v5y-library-depth", () => {
  // V5Y: Quarry Colossus, Unexpectedly Absent (`move.libraryDepth`).
  const NAMES = ['Quarry Colossus', 'Unexpectedly Absent', 'Grizzly Bears', 'Hill Giant', 'Plains', 'Island', 'Sol Ring', 'Wall of Omens']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const library = (game: any, seatId: number, count: number) => { game.seats[seatId - 1].mainDeck = []; for (let i = 0; i < count; i += 1) game.put(seatId, 'Island', `l${seatId}-${i}`, 'mainDeck') }
  // The top of the library is the end of the array.
  const fromTop = (game: any, seatId: number, id: string) => game.seats[seatId - 1].mainDeck.length - 1 - game.seats[seatId - 1].mainDeck.findIndex((card: any) => card.id === id)

  describe('V5Y Quarry Colossus', () => {
    it('puts the target creature into its owner\'s library beneath the top X cards, X the number of Plains you control', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Plains', 'p1'); game.put(1, 'Plains', 'p2'); game.put(1, 'Island', 'not-plains'); game.put(2, 'Hill Giant', 'giant')
      library(game, 2, 6)
      const cast = game.cast('Quarry Colossus', {}, {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain(['giant'])
      expect(game.zone(2, 'battlefieldCards')).not.toContain('giant')
      expect(fromTop(game, 2, 'giant')).toBe(2)
      expect(game.seats[1].mainDeck.length).toBe(7)
    })
    it('with no Plains it goes on top; in a library with fewer cards than X it goes to the bottom', () => {
      const none = familyTable(cards) as any
      none.put(2, 'Hill Giant', 'giant'); library(none, 2, 3)
      const cast = none.cast('Quarry Colossus', {}, {}); expect(cast.ok, cast.error).toBe(true)
      none.trigger(cast.events ?? []); none.drain(['giant'])
      expect(fromTop(none, 2, 'giant')).toBe(0)
      const short = familyTable(cards) as any
      for (let i = 0; i < 4; i += 1) short.put(1, 'Plains', `p${i}`)
      short.put(2, 'Hill Giant', 'giant'); library(short, 2, 2)
      const second = short.cast('Quarry Colossus', {}, {}); expect(second.ok, second.error).toBe(true)
      short.trigger(second.events ?? []); short.drain(['giant'])
      expect(short.seats[1].mainDeck[0].id).toBe('giant')
    })
  })

  describe('V5Y Unexpectedly Absent', () => {
    it('puts a nonland permanent beneath the top X cards of its owner\'s library; not a land', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Sol Ring', 'ring'); game.put(2, 'Island', 'land'); library(game, 2, 5)
      expect(game.cast('Unexpectedly Absent', { targetCardId: 'land' }, { xValue: 2 }).ok).toBe(false)
      const cast = game.cast('Unexpectedly Absent', { targetCardId: 'ring' }, { xValue: 2 }); expect(cast.ok, cast.error).toBe(true)
      // {X}{W}{W} with X = 2: four mana (the pool is refilled to 20 of each kind before the cast).
      expect(Object.keys(game.seats[0].manaCounters).length * 20 - (Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number)).toBe(4)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.zone(2, 'battlefieldCards')).not.toContain('ring')
      expect(fromTop(game, 2, 'ring')).toBe(2)
    })
    it('X = 0 puts it on top of the library', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Sol Ring', 'ring'); library(game, 2, 4)
      const cast = game.cast('Unexpectedly Absent', { targetCardId: 'ring' }, { xValue: 0 }); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(fromTop(game, 2, 'ring')).toBe(0)
    })
  })
})

describe("v5z-careful-consideration", () => {
  // V5Z: Careful Consideration.
  const NAMES = ['Careful Consideration', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const run = (step: string, activeSeatId: number, targetSeatId: number) => {
    const game = familyTable(cards) as any
    game.seats[0].handCards = []; game.seats[1].handCards = []
    for (const seat of [1, 2]) for (let i = 0; i < 8; i += 1) game.put(seat, 'Island', `l${seat}-${i}`, 'mainDeck')
    game.state.step = step; game.state.activeSeatId = activeSeatId; game.state.prioritySeatId = 1
    const cast = game.cast('Careful Consideration', { targetSeatId }, {}); expect(cast.ok, cast.error).toBe(true)
    game.trigger(cast.events ?? []); game.drain()
    return game
  }

  describe('V5Z Careful Consideration', () => {
    it('cast during your main phase: the target player draws four and discards two', () => {
      const game = run('precombatMain', 1, 1)
      expect(game.seats[0].handCards.length).toBe(2)
      expect(game.zone(1, 'graveyardCards').length).toBeGreaterThanOrEqual(2)
    })
    it('cast at another time (the end step, or on an opponent\'s turn): draws four and discards three', () => {
      const end = run('endStep', 1, 1)
      expect(end.seats[0].handCards.length).toBe(1)
      const theirs = run('precombatMain', 2, 1)
      expect(theirs.seats[0].handCards.length).toBe(1)
    })
    it('targeting an opponent in your main phase: they draw four and discard two', () => {
      const game = run('postcombatMain', 1, 2)
      expect(game.seats[1].handCards.length).toBe(2)
      expect(game.seats[0].handCards.length).toBe(0)
    })
  })
})

describe("v6a-first-names", () => {
  // V6A: Aegis Angel and Chance for Glory.
  const NAMES = ['Astral Dragon', 'Sol Ring', 'Aegis Angel', 'Chance for Glory', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const fresh = () => familyTable(cards) as any
  const indestructible = (game: any, id: string) => (game.view(game.find(id)).keywords ?? []).some((keyword: string) => keyword.toLowerCase() === 'indestructible')
  const total = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number

  describe('V6A Aegis Angel', () => {
    it('another target permanent is indestructible for as long as you control it; it ends when the Angel leaves; the Angel itself can\'t be the target', () => {
      const game = fresh(); game.put(1, 'Grizzly Bears', 'bears')
      const before = (game.mana(), total(game))
      const cast = game.cast('Aegis Angel', {}, {}); expect(cast.ok, cast.error).toBe(true)
      expect(before - total(game)).toBe(6)
      game.trigger(cast.events ?? []); game.resolve(); game.trigger([])
      expect(game.offered()).toContain('bears'); expect(game.offered()).not.toContain('Aegis Angel-spell')
      game.drain(['bears'])
      expect(indestructible(game, 'bears')).toBe(true)
      game.kill('bears'); game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('bears')
      game.kill('Aegis Angel-spell'); game.drain()
      expect(indestructible(game, 'bears')).toBe(false)
      game.kill('bears'); game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
    })
  })

  describe('V6A Chance for Glory', () => {
    const setup = () => {
      const game = fresh()
      for (const seat of [0, 1]) for (let i = 0; i < 8; i += 1) game.put(seat + 1, 'Island', `lib${seat}${i}`, 'mainDeck')
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Grizzly Bears', 'theirs')
      game.state.step = 'precombatMain'; game.state.activeSeatId = 1; game.state.prioritySeatId = 1
      return game
    }
    it('your creatures gain indestructible (not an opponent\'s), you take an extra turn and lose at the extra turn\'s end step', () => {
      const game = setup()
      const turn = game.state.turnNumber
      game.mana(); const before = total(game)
      const cast = game.cast('Chance for Glory', {}, {}); expect(cast.ok, cast.error).toBe(true)
      expect(before - total(game)).toBe(3)
      game.trigger(cast.events ?? []); game.drain()
      expect(indestructible(game, 'mine')).toBe(true)
      expect(indestructible(game, 'theirs')).toBe(false)
      game.put(1, 'Grizzly Bears', 'late')
      expect(indestructible(game, 'late')).toBe(false)
      expect(game.state.extraTurnSeatIds).toEqual([1])
      runTo(game, 'endStep'); game.drain()
      expect(game.state.turnNumber).toBe(turn)
      expect(game.seats[0].pendingLossReason ?? null).toBe(null)
      runTo(game, 'upkeep'); game.drain()
      expect(game.state.turnNumber).toBe(turn + 1)
      // RV36: the grant has no duration (611.2a), so it lasts through the extra turn.
      expect(indestructible(game, 'mine')).toBe(true)
      runTo(game, 'endStep'); game.drain()
      expect(game.seats[0].pendingLossReason === 'effect' || game.seats[0].isEliminated === true || game.state.gameOver === true).toBe(true)
    })
  })

  describe('V6A Astral Dragon', () => {
    it('creates two 3/3 flying Dragon creature copies of a noncreature permanent; a creature is not a legal target; costs {6}{U}{U}', () => {
      const game = fresh(); game.put(1, 'Sol Ring', 'ring'); game.put(1, 'Grizzly Bears', 'bears')
      game.mana(); const before = total(game)
      const cast = game.cast('Astral Dragon', {}, {}); expect(cast.ok, cast.error).toBe(true)
      expect(before - total(game)).toBe(8)
      game.trigger(cast.events ?? []); game.resolve(); game.trigger([])
      expect(game.offered()).toContain('ring'); expect(game.offered()).not.toContain('bears'); expect(game.offered()).not.toContain('Astral Dragon-spell')
      game.drain(['ring'])
      const copies = game.seats[0].battlefieldCards.filter((card: any) => card.isToken && card.name === 'Sol Ring')
      expect(copies).toHaveLength(2)
      for (const copy of copies) {
        const view = game.view(copy)
        expect([view.power, view.toughness]).toEqual([3, 3])
        expect(view.typeLine).toMatch(/Artifact Creature — Dragon/)
        expect((view.keywords ?? []).map((k: string) => k.toLowerCase())).toContain('flying')
      }
    })
  })
})

describe("v6aa-myriad-construct", () => {
  // V6AA: Myriad Construct (a counted entry counter with ifCostPaid: kicker).
  const NAMES = ['Myriad Construct', 'Karplusan Forest', 'Island', 'Lightning Bolt', 'Grizzly Bears', 'Prodigal Sorcerer']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const total = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
  const lands = (game: any) => {
    game.put(2, 'Karplusan Forest', 'n1'); game.put(2, 'Karplusan Forest', 'n2'); game.put(2, 'Island', 'basic'); game.put(1, 'Karplusan Forest', 'mine')
  }
  const power = (game: any, id: string) => game.view(game.find(id)).power

  describe('V6AA Myriad Construct', () => {
    it('unkicked: costs {4}, enters as a 4/4 with no counters', () => {
      const game = familyTable(cards) as any; lands(game)
      game.mana(); const before = total(game)
      game.run('Myriad Construct')
      expect(before - total(game)).toBe(4)
      expect(power(game, 'Myriad Construct-spell')).toBe(4)
      expect(game.find('Myriad Construct-spell').plusOneCounters ?? 0).toBe(0)
    })
    it('kicked with {3}: costs {7} and enters with a +1/+1 counter for each nonbasic land your opponents control (2 here; not a basic, not your own)', () => {
      const game = familyTable(cards) as any; lands(game)
      game.mana(); const before = total(game)
      const cast = game.cast('Myriad Construct', {}, { costs: { optional: ['kicker'] } }); expect(cast.ok, cast.error).toBe(true)
      expect(before - total(game)).toBe(7)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.find('Myriad Construct-spell').plusOneCounters).toBe(2)
      expect(power(game, 'Myriad Construct-spell')).toBe(6)
    })
    it('becoming the target of a spell: sacrificed, and tokens equal to its power (4 unkicked; 6 kicked with two counters)', () => {
      const plain = familyTable(cards) as any; lands(plain); plain.put(1, 'Myriad Construct', 'construct')
      plain.state.activeSeatId = 2; plain.state.prioritySeatId = 2
      const bolt = plain.cast('Lightning Bolt', { targetCardId: 'construct' }, {}, 2); expect(bolt.ok, bolt.error).toBe(true)
      plain.trigger(bolt.events ?? []); plain.drain()
      expect(plain.zone(1, 'graveyardCards')).toContain('construct')
      expect(plain.tokens(1, 'Construct')).toHaveLength(4)
      const kicked = familyTable(cards) as any; lands(kicked); kicked.put(1, 'Myriad Construct', 'construct'); kicked.find('construct').plusOneCounters = 2
      kicked.state.activeSeatId = 2; kicked.state.prioritySeatId = 2
      const bolt2 = kicked.cast('Lightning Bolt', { targetCardId: 'construct' }, {}, 2); expect(bolt2.ok, bolt2.error).toBe(true)
      kicked.trigger(bolt2.events ?? []); kicked.drain()
      expect(kicked.tokens(1, 'Construct')).toHaveLength(6)
    })
    it('an ability (not a spell) that targets it does not trigger it', () => {
      const game = familyTable(cards) as any; game.put(1, 'Myriad Construct', 'construct'); game.put(2, 'Prodigal Sorcerer', 'sorcerer')
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      game.act('sorcerer', { seatId: 2, targetCardId: 'construct' })
      expect(game.zone(1, 'battlefieldCards')).toContain('construct')
      expect(game.tokens(1, 'Construct')).toHaveLength(0)
    })
  })
})

describe("v6ab-vicious-betrayal", () => {
  // V6AB: Vicious Betrayal.
  const NAMES = ['Vicious Betrayal', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const total = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
  const setup = () => {
    const game = familyTable(cards) as any
    game.put(1, 'Hill Giant', 'target'); game.put(1, 'Grizzly Bears', 'a'); game.put(1, 'Grizzly Bears', 'b'); game.put(1, 'Grizzly Bears', 'c')
    return game
  }
  const cast = (game: any, sacrificed: string[]) => {
    game.mana(); const before = total(game)
    const result = game.castRaw(1, 'Vicious Betrayal', 'betrayal-spell', { targetCardId: 'target' }, { costs: { payments: [{ cardIds: sacrificed }] } })
    return { result, spent: before - total(game) }
  }

  describe('V6AB Vicious Betrayal', () => {
    it('sacrifice any number of creatures: the target gets +2/+2 for each (three: +6/+6); costs {3}{B}{B}', () => {
      const game = setup()
      const { result, spent } = cast(game, ['a', 'b', 'c'])
      expect(result.ok, result.error).toBe(true)
      expect(spent).toBe(5)
      game.trigger(result.events ?? []); game.drain()
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['a', 'b', 'c']))
      expect(game.view(game.find('target'))).toMatchObject({ power: 9, toughness: 9 })
    })
    it('two sacrificed: +4/+4; none sacrificed: no bonus', () => {
      const two = setup()
      const { result } = cast(two, ['a', 'b']); expect(result.ok, result.error).toBe(true)
      two.trigger(result.events ?? []); two.drain()
      expect(two.view(two.find('target'))).toMatchObject({ power: 7, toughness: 7 })
      const none = setup()
      const zero = cast(none, []); expect(zero.result.ok, zero.result.error).toBe(true)
      none.trigger(zero.result.events ?? []); none.drain()
      expect(none.view(none.find('target'))).toMatchObject({ power: 3, toughness: 3 })
    })
  })
})

describe("v6ac-solstice-revelations", () => {
  // V6AC: Solstice Revelations.
  const NAMES = ['Solstice Revelations', 'Mountain', 'Island', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const EMPTY_POOL = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const total = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
  // Library, top first: two Islands, then Grizzly Bears (mana value 2), then more cards below.
  const setup = (mountains: number) => {
    const game = familyTable(cards) as any
    game.seats[0].mainDeck = []
    for (let i = 0; i < 3; i += 1) game.put(1, 'Island', `deep${i}`, 'mainDeck')
    game.put(1, 'Grizzly Bears', 'bears', 'mainDeck'); game.put(1, 'Island', 'top1', 'mainDeck'); game.put(1, 'Island', 'top0', 'mainDeck')
    for (let i = 0; i < mountains; i += 1) game.put(1, 'Mountain', `m${i}`)
    return game
  }
  const pending = (game: any) => game.state.pendingKeywordChoice?.decision
  const run = (game: any) => {
    const cast = game.cast('Solstice Revelations', {}, {}); expect(cast.ok, cast.error).toBe(true)
    game.trigger(cast.events ?? [])
    for (let guard = 0; guard < 6 && game.state.stack.length && !game.state.pendingKeywordChoice; guard += 1) game.resolve()
  }

  describe('V6AC Solstice Revelations', () => {
    it('with 3 Mountains a mana value 2 card (Grizzly Bears) may be cast for free; the lands exiled with it stay exiled', () => {
      const game = setup(3)
      game.mana(); const before = total(game)
      run(game)
      expect(pending(game)?.type).toBe('castOffer')
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['top0', 'top1', 'bears']))
      const card = game.seats[0].exileCards.find((entry: any) => entry.id === 'bears')
      const cast: any = (castSpell as any)(game.seats, game.state, 1, 'bears', getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain(['decline'])
      expect(before - 3 - total(game)).toBe(0) // only the spell's own {2}{R}; the Bears cost nothing
      expect(game.zone(1, 'battlefieldCards')).toContain('bears')
      expect(game.zone(1, 'handCards')).not.toContain('bears')
    })
    it('with 2 Mountains mana value 2 is not less than 2: it goes to your hand instead; so does a declined cast', () => {
      const game = setup(2)
      run(game)
      game.drain()
      expect(game.zone(1, 'handCards')).toContain('bears')
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['top0', 'top1']))
      const declined = setup(3); run(declined)
      declined.answer(1, { cardId: null, value: 'decline' })
      declined.drain()
      expect(declined.zone(1, 'handCards')).toContain('bears')
    })
    it('flashback {6}{R}: cast from the graveyard for seven mana (less is refused)', () => {
      const game = setup(0)
      game.put(1, 'Solstice Revelations', 'rev', 'graveyardCards')
      game.seats[0].manaCounters = { ...EMPTY_POOL, red: 1, colorless: 5 }
      expect(game.castRaw(1, 'Solstice Revelations', 'rev', {}, { sourceZone: 'graveyard' }).ok).toBe(false)
      game.seats[0].manaCounters = { ...EMPTY_POOL, red: 1, colorless: 6 }
      const cast = game.castRaw(1, 'Solstice Revelations', 'rev', {}, { sourceZone: 'graveyard' }); expect(cast.ok, cast.error).toBe(true)
      expect(total(game)).toBe(0)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.zone(1, 'exileCards')).toContain('rev')
      expect(game.zone(1, 'handCards')).toContain('bears')
    })
  })
})

describe("v6ad-kheru-mind-eater", () => {
  // V6AD: Kheru Mind-Eater.
  const NAMES = ['Kheru Mind-Eater', 'Grizzly Bears', 'Forest', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const total = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
  const setup = () => {
    const game = familyTable(cards) as any
    game.put(1, 'Kheru Mind-Eater', 'kheru'); game.find('kheru').enteredTurnNumber = 0
    game.put(2, 'Grizzly Bears', 'bears', 'handCards'); game.put(2, 'Forest', 'forest', 'handCards')
    return game
  }
  const hit = (game: any) => { game.attack('kheru'); game.state.blockers = []; game.dealCombatDamage() }

  describe('V6AD Kheru Mind-Eater', () => {
    it('combat damage to a player: that player (not you) chooses a card from their hand to exile face down, linked to it', () => {
      const game = setup()
      hit(game)
      for (let guard = 0; guard < 4 && !game.state.pendingKeywordChoice && game.state.stack.length; guard += 1) game.resolve()
      expect(game.state.pendingKeywordChoice?.chooserSeatId).toBe(2)
      game.drain(['forest'])
      const exiled = game.seats[1].exileCards.find((card: any) => card.id === 'forest')
      expect(exiled).toBeTruthy()
      expect(exiled.exiledWithCardId).toBe('kheru'); expect(exiled.faceDown).toBe(true)
      expect(game.zone(2, 'handCards')).toEqual(['bears'])
    })
    it('you may cast a spell from among those cards, paying its cost (Grizzly Bears: {1}{G})', () => {
      const game = setup()
      hit(game); game.drain(['bears'])
      const card = game.seats[1].exileCards.find((entry: any) => entry.id === 'bears')
      expect(card.landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'play' })
      game.state.step = 'postcombatMain'; game.state.activeSeatId = 1; game.state.prioritySeatId = 1
      game.mana(); const before = total(game)
      const cast: any = (castSpell as any)(game.seats, game.state, 1, 'bears', getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
      expect(cast.ok, cast.error).toBe(true)
      expect(before - total(game)).toBe(2)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('bears')
    })
    it('RV36: the permission follows the creature: when another player takes control of Kheru, that player may cast the exiled cards', () => {
      const game = setup()
      hit(game); game.drain(['bears'])
      const kheru = game.onBattlefield(1, 'kheru')
      game.seats[0].battlefieldCards.splice(game.seats[0].battlefieldCards.indexOf(kheru), 1); game.seats[1].battlefieldCards.push(kheru)
      game.trigger([{ type: 'permanent-control-changed', cardId: 'kheru', previousSeatId: 1, seatId: 2 }])
      expect(game.seats[1].exileCards.find((entry: any) => entry.id === 'bears').landImpulsePermission.controllerSeatId).toBe(2)
    })
    it('an empty hand: nothing is exiled; the opponent without a creature in the way is not an issue', () => {
      const game = setup(); game.seats[1].handCards = []
      hit(game); game.drain()
      expect(game.seats[1].exileCards).toHaveLength(0)
    })
  })
})

describe("v6ae-intellect-devourer", () => {
  // V6AE: Intellect Devourer.
  const NAMES = ['Intellect Devourer', 'Grizzly Bears', 'Forest', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const total = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
  const addThird = (game: any) => { const clone = structuredClone(game.seats[1]); clone.id = 3; clone.battlefieldCards = []; clone.handCards = []; clone.graveyardCards = []; clone.exileCards = []; game.seats.push(clone) }
  const setup = (opponents = 1) => {
    const game = familyTable(cards) as any
    game.put(2, 'Grizzly Bears', 'bears', 'handCards'); game.put(2, 'Forest', 'forest', 'handCards')
    if (opponents === 2) { addThird(game); game.put(3, 'Island', 'island3', 'handCards'); game.put(3, 'Grizzly Bears', 'bears3', 'handCards') }
    return game
  }

  describe('V6AE Intellect Devourer', () => {
    it('entering: each opponent (two here) exiles a card of their choice from their hand, linked to it; costs {3}{B}', () => {
      const game = setup(2)
      game.mana(); const before = total(game)
      const cast = game.cast('Intellect Devourer', {}, {}); expect(cast.ok, cast.error).toBe(true)
      expect(before - total(game)).toBe(4)
      game.trigger(cast.events ?? []); game.drain(['forest', 'bears3'])
      expect(game.zone(2, 'exileCards')).toContain('forest'); expect(game.zone(3, 'exileCards')).toContain('bears3')
      expect(game.zone(2, 'handCards')).toEqual(['bears']); expect(game.zone(3, 'handCards')).toEqual(['island3'])
      expect(game.seats[1].exileCards[0].exiledWithCardId).toBe('Intellect Devourer-spell')
    })
    it('you may play from among those cards: Grizzly Bears ({1}{G}) with blue mana only (any color), and a land', () => {
      const game = setup()
      const cast = game.cast('Intellect Devourer', {}, {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain(['bears'])
      const card = game.seats[1].exileCards.find((entry: any) => entry.id === 'bears')
      expect(card.landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'play', anyColorMana: true })
      game.seats[0].manaCounters = { ...EMPTY, blue: 2 }
      const played: any = (castSpell as any)(game.seats, game.state, 1, 'bears', getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
      expect(played.ok, played.error).toBe(true)
      expect(total(game)).toBe(0)
      game.trigger(played.events ?? []); game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('bears')
    })
    it('the cards come back to their owners\' hands when it leaves the battlefield', () => {
      const game = setup()
      const cast = game.cast('Intellect Devourer', {}, {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain(['forest'])
      expect(game.zone(2, 'exileCards')).toContain('forest')
      game.kill('Intellect Devourer-spell'); game.drain()
      expect(game.zone(2, 'handCards')).toContain('forest')
      expect(game.zone(2, 'exileCards')).not.toContain('forest')
    })
  })
})

describe("v6af-krang-and-shredder", () => {
  // V6AF: Krang & Shredder.
  const NAMES = ['Krang & Shredder', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const total = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
  const addThird = (game: any) => { const clone = structuredClone(game.seats[1]); clone.id = 3; clone.battlefieldCards = []; clone.handCards = []; clone.graveyardCards = []; clone.exileCards = []; clone.mainDeck = []; game.seats.push(clone) }
  // An opponent's library, top first: lands, then a nonland card.
  const library = (game: any, seat: number, nonland: string, lands: number) => {
    game.seats[seat - 1].mainDeck = []
    for (let i = 0; i < 3; i += 1) game.put(seat, 'Island', `deep${seat}${i}`, 'mainDeck')
    game.put(seat, nonland, `${nonland}${seat}`, 'mainDeck')
    for (let i = 0; i < lands; i += 1) game.put(seat, 'Forest', `land${seat}${i}`, 'mainDeck')
  }

  describe('V6AF Krang & Shredder', () => {
    it('entering: each opponent (two here) exiles cards from the top of their library until a nonland card; all linked to it; costs six mana', () => {
      const game = familyTable(cards) as any
      addThird(game)
      library(game, 2, 'Grizzly Bears', 2); library(game, 3, 'Hill Giant', 0)
      game.mana(); const before = total(game)
      const cast = game.castRaw(1, 'Krang & Shredder', 'Krang & Shredder-spell', {}, { hybridManaPayments: ['blue', 'black'] }); expect(cast.ok, cast.error).toBe(true)
      expect(before - total(game)).toBe(6)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['land20', 'land21', 'Grizzly Bears2']))
      expect(game.zone(2, 'exileCards')).toHaveLength(3)
      expect(game.zone(3, 'exileCards')).toEqual(['Hill Giant3'])
      expect(game.seats[1].exileCards.every((card: any) => card.exiledWithCardId === 'Krang & Shredder-spell')).toBe(true)
      expect(game.seats[0].exileCards).toHaveLength(0)
    })
    it('attacking exiles again', () => {
      const game = familyTable(cards) as any
      library(game, 2, 'Hill Giant', 1)
      game.put(1, 'Krang & Shredder', 'krang'); game.find('krang').enteredTurnNumber = 0
      game.attack('krang'); game.drain()
      expect(game.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['land20', 'Hill Giant2']))
    })
    it('Disappear: at your end step, if a permanent left the battlefield under your control this turn, you may cast an exiled card for free; not otherwise', () => {
      const run = (left: boolean) => {
        const game = familyTable(cards) as any
        library(game, 2, 'Grizzly Bears', 0)
        game.put(1, 'Krang & Shredder', 'krang'); game.find('krang').enteredTurnNumber = 0
        game.attack('krang'); game.drain()
        if (left) game.state.permanentLeftBattlefieldTurnBySeatId = { 1: game.state.turnNumber }
        game.state.step = 'postcombatMain'; game.state.activeSeatId = 1; game.state.prioritySeatId = 1
        game.step('postcombatMain')
        for (let guard = 0; guard < 4 && !game.state.pendingKeywordChoice && game.state.stack.length; guard += 1) game.resolve()
        return game
      }
      const none = run(false)
      expect(none.state.pendingKeywordChoice?.decision?.type ?? null).not.toBe('castOffer')
      const game = run(true)
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
      const card = game.seats[1].exileCards.find((entry: any) => entry.id === 'Grizzly Bears2')
      game.mana(); const before = total(game)
      const cast: any = (castSpell as any)(game.seats, game.state, 1, 'Grizzly Bears2', getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(cast.ok, cast.error).toBe(true)
      expect(total(game)).toBe(before)
      game.trigger(cast.events ?? []); game.drain(['decline'])
      expect(game.zone(1, 'battlefieldCards')).toContain('Grizzly Bears2')
    })
  })
})

describe("v6ag-eagles-rescue", () => {
  // V6AG: Eagle's Rescue.
  const NAMES = ["Eagle's Rescue", 'Grizzly Bears', 'Merfolk Looter', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const total = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number

  describe("V6AG Eagle's Rescue", () => {
    it('enchanted creature gets +2/+2 and has flying; the Aura costs {2}{W/U}{W/U}', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.mana(); const before = total(game)
      const cast = game.castRaw(1, "Eagle's Rescue", 'rescue', { targetCardId: 'bears' }, { hybridManaPayments: ['white', 'blue'] }); expect(cast.ok, cast.error).toBe(true)
      expect(before - total(game)).toBe(4)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.view(game.find('bears'))).toMatchObject({ power: 4, toughness: 4 })
      expect(JSON.stringify(game.view(game.find('bears')))).toContain('Flying')
    })
    it('{2}{W/U}{W/U} from the graveyard (sorcery speed): back onto a creature you control with power 1 or less, not a Grizzly Bears (2) or an opponent\'s', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Merfolk Looter', 'looter'); game.put(2, 'Merfolk Looter', 'theirs'); game.put(1, "Eagle's Rescue", 'rescue', 'graveyardCards')
      game.state.step = 'declareAttackers'
      expect(game.activate('rescue', { index: 0, targetCardId: 'looter', hybrid: ['white', 'blue'] }).ok).toBe(false)
      game.state.step = 'precombatMain'; game.state.activeSeatId = 1; game.state.prioritySeatId = 1
      expect(game.activate('rescue', { index: 0, targetCardId: 'bears', hybrid: ['white', 'blue'] }).ok).toBe(false)
      expect(game.activate('rescue', { index: 0, targetCardId: 'theirs', hybrid: ['white', 'blue'] }).ok).toBe(false)
      game.mana(); const before = total(game)
      const result = game.activate('rescue', { index: 0, targetCardId: 'looter', hybrid: ['white', 'blue'] }); expect(result.ok, result.error).toBe(true)
      expect(before - total(game)).toBe(4)
      game.trigger(result.events ?? []); game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('rescue')
      expect(game.find('rescue').attachedToCardId).toBe('looter')
      expect(game.view(game.find('looter'))).toMatchObject({ power: 3, toughness: 3 })
    })
  })
})
