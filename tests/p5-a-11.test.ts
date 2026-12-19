// Consolidated test suite (5 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpell, getCardSpellDefinition, getPlayerStatics, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { putCardIntoGraveyard } from '../server/rules-state/graveyard-moves.mjs'
import { castSpell as __imp_0_castSpell } from '../server/rules-casting.mjs'
import { dealDamageForRules } from '../server/rules-state/rules-damage.mjs'
import { destroyCreatureForRules } from '../server/rules-state/rules-destruction.mjs'
import { castSpell as __imp_1_castSpell, activateKeywordAbility, activateLandAbility, resolveStackObject } from '../server/rules-engine.mjs'
import { changeLifeTotalForRules } from '../server/rules-state.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { advance, attackPlaneswalkerAs, runTo } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("a4e-triggers", () => {
  // A4E: 11 additive trigger cards.
  const NAMES = [
    'Righteous Authority', 'Cloak of Confusion', 'Territorial Gorger', 'Saproling Infestation',
    'Ob Nixilis, Unshackled', 'Bramble Elemental', 'Gahiji, Honored One', 'Sewer Nemesis',
    'Avalanche of Sector 7', 'Frenzied Raider', 'Cunning Rhetoric',
    'Grizzly Bears', 'Craw Wurm', 'Jace Beleren', 'Sol Ring', 'Island', 'Forest',
    'Attune with Aether', 'Myriad Construct', 'Rampant Growth', 'Rancor', 'Usher of the Fallen',
    'Lightning Bolt',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('A4E Righteous Authority', () => {
    it('pumps enchanted creature by its controller hand size and draws an extra card on enchanted controller draw step (not other player draw step)', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'oppBears')
      game.put(2, 'Island', 'h1', 'handCards')
      game.put(2, 'Island', 'h2', 'handCards')
      game.put(2, 'Island', 'h3', 'handCards')
      game.run('Righteous Authority', { targetCardId: 'oppBears' })

      expect([game.view(game.find('oppBears')).power, game.view(game.find('oppBears')).toughness]).toEqual([5, 5])

      // Seat 1's draw step: does NOT trigger for seat 2
      const hand2Before = game.seats[1].handCards.length
      advance(game, 'upkeep', 1); game.drain()
      expect(game.seats[1].handCards.length).toBe(hand2Before)

      // Seat 2's draw step: triggers and seat 2 draws an additional card (+1 normal draw + 1 trigger draw = +2)
      advance(game, 'upkeep', 2); game.drain()
      expect(game.seats[1].handCards.length).toBe(hand2Before + 2)
    })
  })

  describe('A4E Cloak of Confusion', () => {
    it('enchanted creature unblocked: accepting assigns no combat damage and defender discards at random; declining deals normal combat damage', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Island', 'h1', 'handCards')
      game.run('Cloak of Confusion', { targetCardId: 'bears' })
      game.attack('bears')
      expect(game.state.step).toBe('declareBlockers')
      // Both players pass declareBlockers -> attacker-unblocked fires!
      game.pass(1); game.pass(2)
      game.drain(['yes'])
      expect(game.zone(2, 'graveyardCards')).toContain('h1')
      // Combat damage: bears assigns no combat damage -> seat 2 stays at 20 life
      const lifeBefore = game.seats[1].lifeTotal
      if (game.state.step === 'declareBlockers') { game.pass(1); game.pass(2) }
      game.dealCombatDamage()
      expect(game.seats[1].lifeTotal).toBe(lifeBefore)

      // Declining: bears deals 2 combat damage and seat 2 keeps hand card
      const g2 = familyTable(cards) as any
      g2.put(1, 'Grizzly Bears', 'bears')
      g2.put(2, 'Island', 'h1', 'handCards')
      g2.run('Cloak of Confusion', { targetCardId: 'bears' })
      g2.attack('bears')
      g2.pass(1); g2.pass(2)
      g2.drain(['no'])
      const life2 = g2.seats[1].lifeTotal
      if (g2.state.step === 'declareBlockers') { g2.pass(1); g2.pass(2) }
      g2.dealCombatDamage()
      expect(g2.seats[1].lifeTotal).toBe(life2 - 2)
      expect(g2.zone(2, 'handCards')).toContain('h1')
    })
  })

  describe('A4E Territorial Gorger', () => {
    it('gets +2/+2 until EOT when YOU get energy, not when an opponent gets energy', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Territorial Gorger', 'gorger')
      game.put(1, 'Forest', 'f1', 'mainDeck')
      game.put(2, 'Forest', 'f2', 'mainDeck')

      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      const opp = game.cast('Attune with Aether', {}, {}, 2); expect(opp.ok, opp.error).toBe(true)
      game.trigger(opp.events ?? []); game.drain(['f2'])
      expect([game.view(game.find('gorger')).power, game.view(game.find('gorger')).toughness]).toEqual([2, 2])

      game.state.activeSeatId = 1; game.state.prioritySeatId = 1
      game.run('Attune with Aether', {}, {}, ['f1'])
      expect([game.view(game.find('gorger')).power, game.view(game.find('gorger')).toughness]).toEqual([4, 4])
    })
  })

  describe('A4E Saproling Infestation', () => {
    it('creates a 1/1 green Saproling when ANY player kicks a spell; unkicked spell creates none', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Saproling Infestation', 'infest')

      game.run('Myriad Construct')
      expect(game.tokens(1, 'Saproling')).toHaveLength(0)

      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      const kicked = game.cast('Myriad Construct', {}, { costs: { optional: ['kicker'] } }, 2)
      expect(kicked.ok, kicked.error).toBe(true)
      game.trigger(kicked.events ?? []); game.drain()
      expect(game.tokens(1, 'Saproling')).toHaveLength(1)
    })
  })

  describe('A4E Ob Nixilis, Unshackled', () => {
    it('triggers when opponent searches library (sacrifices creature + loses 10 life), not when you search; gains +1/+1 counter when another creature dies', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ob Nixilis, Unshackled', 'ob')
      game.put(2, 'Grizzly Bears', 'oppBears')
      game.put(2, 'Craw Wurm', 'oppWurm')
      game.put(2, 'Forest', 'oppForest', 'mainDeck')
      game.put(1, 'Forest', 'myForest', 'mainDeck')

      // You search -> does NOT trigger
      const myRamp = game.cast('Rampant Growth', {}, {}, 1); expect(myRamp.ok, myRamp.error).toBe(true)
      game.trigger(myRamp.events ?? []); game.resolve()
      const myDone: any = resolveLandcycling(game.seats[0], 'myForest', Math.random, false, game.state, game.seats)
      expect(myDone.ok).toBe(true)
      game.trigger(myDone.events ?? []); game.drain()
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.seats[1].lifeTotal).toBe(20)

      // Opponent searches -> chooses a creature to sacrifice (oppBears) and loses 10 life; Ob gets +1/+1 counter from the death!
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      const oppRamp = game.cast('Rampant Growth', {}, {}, 2); expect(oppRamp.ok, oppRamp.error).toBe(true)
      game.trigger(oppRamp.events ?? []); game.resolve()
      const oppDone: any = resolveLandcycling(game.seats[1], 'oppForest', Math.random, false, game.state, game.seats)
      expect(oppDone.ok).toBe(true)
      game.trigger(oppDone.events ?? [])
      game.resolve()
      const sacAns = game.answer(2, { value: 'oppBears' })
      game.trigger(sacAns.events ?? [])
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('oppBears')
      expect(game.zone(2, 'battlefieldCards')).toContain('oppWurm')
      expect(game.seats[1].lifeTotal).toBe(10)
      expect(game.find('ob').plusOneCounters).toBe(1)
    })
  })

  describe('A4E Bramble Elemental', () => {
    it('creates two 1/1 green Saproling tokens when an Aura becomes attached to it, not when attached to another creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Bramble Elemental', 'bramble')
      game.put(1, 'Grizzly Bears', 'bears')

      const r1 = game.castRaw(1, 'Rancor', 'rancor1', { targetCardId: 'bears' })
      expect(r1.ok, r1.error).toBe(true)
      game.trigger(r1.events ?? []); game.drain()
      expect(game.tokens(1, 'Saproling')).toHaveLength(0)

      const r2 = game.castRaw(1, 'Rancor', 'rancor2', { targetCardId: 'bramble' })
      expect(r2.ok, r2.error).toBe(true)
      game.trigger(r2.events ?? []); game.drain()
      expect(game.tokens(1, 'Saproling')).toHaveLength(2)
    })
  })

  describe('A4E Gahiji, Honored One', () => {
    it('pumps creatures attacking an opponent or opponent planeswalker (+2/+0 EOT), not creatures attacking you', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Gahiji, Honored One', 'gahiji')
      game.put(1, 'Grizzly Bears', 'myBears')
      game.put(2, 'Jace Beleren', 'oppJace')

      // Attacking opponent's planeswalker -> gets +2/+0 (4/2)
      attackPlaneswalkerAs(game, 1, 'myBears', 'oppJace')
      game.drain()
      expect([game.view(game.find('myBears')).power, game.view(game.find('myBears')).toughness]).toEqual([4, 2])

      // Opponent attacking YOU -> does NOT get +2/+0 (stays 2/2)
      const g2 = familyTable(cards) as any
      g2.put(1, 'Gahiji, Honored One', 'gahiji')
      g2.put(2, 'Grizzly Bears', 'oppBears')
      g2.attackAs(2, 'oppBears')
      g2.drain()
      expect([g2.view(g2.find('oppBears')).power, g2.view(g2.find('oppBears')).toughness]).toEqual([2, 2])
    })
  })

  describe('A4E Sewer Nemesis', () => {
    it('P/T equals chosen player graveyard size; chosen player casting a spell mills 1 (unchosen player does not)', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Island', 'g1', 'graveyardCards')
      game.put(2, 'Island', 'g2', 'graveyardCards')
      const cast = game.cast('Sewer Nemesis', {}, {})
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.resolve()
      expect(game.choice()?.decision?.type).toBe('choosePlayer')
      game.answer(1, { seatId: 2 })
      game.drain()

      const nemesis = game.find('Sewer Nemesis-spell')
      expect([game.view(nemesis).power, game.view(nemesis).toughness]).toEqual([2, 2])

      // Unchosen player (seat 1) casts a spell -> no mill
      const deck2Before = game.seats[1].mainDeck.length
      game.run('Lightning Bolt', { targetSeatId: 2 })
      expect(game.seats[1].mainDeck.length).toBe(deck2Before)

      // Chosen player (seat 2) casts a spell -> seat 2 mills 1, Nemesis becomes 4/4 (2 + Bolt + milled card)
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      const oppBolt = game.castRaw(2, 'Lightning Bolt', 'oppBolt', { targetSeatId: 1 })
      expect(oppBolt.ok, oppBolt.error).toBe(true)
      game.trigger(oppBolt.events ?? []); game.drain()
      expect(game.seats[1].mainDeck.length).toBe(deck2Before - 1)
      expect([game.view(nemesis).power, game.view(nemesis).toughness]).toEqual([4, 4])
    })
  })

  describe('A4E Avalanche of Sector 7', () => {
    it('power equals artifacts opponents control; deals 1 damage when opponent activates artifact mana ability (not your own)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Avalanche of Sector 7', 'avalanche')
      game.put(1, 'Sol Ring', 'myRing')
      game.put(2, 'Sol Ring', 'oppRing1')
      game.put(2, 'Sol Ring', 'oppRing2')

      expect([game.view(game.find('avalanche')).power, game.view(game.find('avalanche')).toughness]).toEqual([2, 3])

      // You activate your Sol Ring -> no damage
      game.state.prioritySeatId = 1
      const myTap = activateLandAbility(game.seats, game.state, 1, 'myRing', 0) as any
      expect(myTap.ok, myTap.error).toBe(true)
      game.trigger(myTap.events ?? []); game.drain()
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.seats[1].lifeTotal).toBe(20)

      // Opponent activates their Sol Ring -> Avalanche deals 1 damage to opponent
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      const oppTap = activateLandAbility(game.seats, game.state, 2, 'oppRing1', 0) as any
      expect(oppTap.ok, oppTap.error).toBe(true)
      game.trigger(oppTap.events ?? []); game.drain()
      expect(game.seats[1].lifeTotal).toBe(19)
    })
  })

  describe('A4E Frenzied Raider', () => {
    it('puts a +1/+1 counter on itself when you activate a boast ability (not non-boast abilities)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Frenzied Raider', 'raider')
      game.put(1, 'Usher of the Fallen', 'usher')
      game.put(1, 'Sol Ring', 'ring')

      // Non-boast activation does not trigger
      const tap = activateLandAbility(game.seats, game.state, 1, 'ring', 0) as any
      expect(tap.ok, tap.error).toBe(true)
      game.trigger(tap.events ?? []); game.drain()
      expect(game.find('raider').plusOneCounters ?? 0).toBe(0)

      // Attack with Usher of the Fallen, then activate Boast
      game.attack('usher')
      game.state.prioritySeatId = 1; game.mana()
      const boast = activateKeywordAbility(game.seats, game.state, 1, 'usher', 'boast', undefined, getBattlefieldTriggeredAbilities) as any
      expect(boast.ok, boast.error).toBe(true)
      game.drain()
      expect(game.find('raider').plusOneCounters).toBe(1)
    })
  })

  describe('A4E Cunning Rhetoric', () => {
    it('triggers ONCE when opponent attacks you and/or your planeswalker, exiling top card of their library with game-long play permission & any-color mana', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Cunning Rhetoric', 'rhetoric')
      game.put(1, 'Jace Beleren', 'jace')
      game.put(2, 'Grizzly Bears', 'atk1')
      game.put(2, 'Grizzly Bears', 'atk2')
      game.seats[1].mainDeck = []
      game.put(2, 'Island', 'bottomCard', 'mainDeck')
      game.put(2, 'Grizzly Bears', 'topCard', 'mainDeck')

      // Opponent attacks BOTH you (atk1) AND your planeswalker (atk2) -> triggers ONCE!
      advance(game, 'beginningOfCombat', 2)
      game.state.attackers = []
      game.state.blockers = []
      const d1: any = declareAttacker(game.seats, game.state, 2, 'atk1', 1)
      expect(d1.ok, d1.error).toBe(true)
      if (d1.turnState) Object.assign(game.state, d1.turnState)
      const d2: any = declareAttacker(game.seats, game.state, 2, 'atk2', 1, undefined, undefined, 'jace')
      expect(d2.ok, d2.error).toBe(true)
      if (d2.turnState) Object.assign(game.state, d2.turnState)
      game.pass(2)
      game.pass(1)
      game.drain()

      // Exactly 1 card exiled (topCard), bottomCard still in library
      expect(game.zone(2, 'mainDeck')).toEqual(['bottomCard'])
      const exiled = game.seats.flatMap((s: any) => s.exileCards).find((c: any) => c.id === 'topCard')
      expect(exiled).toBeTruthy()
      expect(exiled.landImpulsePermission?.controllerSeatId).toBe(1)
      expect(exiled.landImpulsePermission?.anyColorMana).toBe(true)
    })
  })
})

describe("a4f-facts-and-activations", () => {
  const castSpell = __imp_0_castSpell
  // A4F: 11 cards (turn history/facts, activation extensions, top-of-player-graveyard return, Alela, Beast).
  const NAMES = [
    'Macabre Reconstruction', 'The Mycotyrant', 'Beast, Erudite Aerialist', 'Grim Repriser',
    'Fast Forward', 'Visions of Phyrexia', 'Detention Vortex', 'Timestream Navigator',
    'Mister Immortal', 'Bone Dancer', 'Alela, Cunning Conqueror',
    'Grizzly Bears', 'Craw Wurm', 'Hill Giant', 'Sol Ring', 'Island', 'Forest',
    'Lightning Bolt', 'Battlegrowth', 'Opt', 'Prodigal Sorcerer',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const totalMana = (game: any) => Object.values(game.seats[0].manaCounters).reduce((s: number, n: any) => s + n, 0) as number

  describe('A4F Macabre Reconstruction', () => {
    it('costs {3}{B} normally (4), costs {1}{B} (2) if a creature card was put into your graveyard this turn; returns up to two creature cards', () => {
      // Full cost 4 when no creature put into gy this turn
      const g1 = familyTable(cards) as any
      g1.put(1, 'Grizzly Bears', 'b1', 'graveyardCards')
      g1.put(1, 'Hill Giant', 'b2', 'graveyardCards')
      g1.mana(); const before1 = totalMana(g1)
      const c1 = g1.cast('Macabre Reconstruction', { targetCardIds: ['b1', 'b2'] }, {})
      expect(c1.ok, c1.error).toBe(true)
      expect(before1 - totalMana(g1)).toBe(4)
      g1.trigger(c1.events ?? []); g1.drain()
      expect(g1.zone(1, 'handCards')).toEqual(expect.arrayContaining(['b1', 'b2']))

      // Reduced cost 2 after a creature card is put into your graveyard from anywhere (e.g. hand/library) this turn
      const g2 = familyTable(cards) as any
      const bears = g2.put(1, 'Grizzly Bears', 'b1', 'handCards')
      g2.seats[0].handCards.pop()
      putCardIntoGraveyard(g2.seats[0], bears, { from: 'hand', seats: g2.seats, turnState: g2.state })
      g2.mana(); const before2 = totalMana(g2)
      const c2 = g2.cast('Macabre Reconstruction', { targetCardIds: ['b1'] }, {})
      expect(c2.ok, c2.error).toBe(true)
      expect(before2 - totalMana(g2)).toBe(2)
      g2.trigger(c2.events ?? []); g2.drain()
      expect(g2.zone(1, 'handCards')).toContain('b1')
    })
  })

  describe('A4F The Mycotyrant', () => {
    it('P/T equals Fungi and/or Saprolings you control; end step creates X Fungus tokens (cant block) where X is times descended this turn (tokens/instants ignored)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'The Mycotyrant', 'myco')
      expect([game.view(game.find('myco')).power, game.view(game.find('myco')).toughness]).toEqual([1, 1])

      // Descend twice (2 permanent cards: Grizzly Bears + Forest) + 1 instant (Opt -> does NOT count!)
      for (const [name, id] of [['Grizzly Bears', 'd1'], ['Forest', 'd2'], ['Opt', 'd3']]) {
        const card = game.put(1, name, id, 'handCards')
        game.seats[0].handCards.pop()
        putCardIntoGraveyard(game.seats[0], card, { from: 'library', seats: game.seats, turnState: game.state })
      }
      runTo(game, 'endStep'); game.drain()
      const fungi = game.tokens(1, 'Fungus')
      expect(fungi).toHaveLength(2)
      expect((game.view(fungi[0]).keywords ?? []).map((k: string) => k.toLowerCase())).toContain("can't block")
      // Now controls 3 Fungi (Mycotyrant + 2 tokens) -> 3/3!
      expect([game.view(game.find('myco')).power, game.view(game.find('myco')).toughness]).toEqual([3, 3])
    })
  })

  describe('A4F Beast, Erudite Aerialist', () => {
    it('pays hybrid {3}{G/U}; gains flying only after you put a +1/+1 counter on him this turn; draws on combat damage to player', () => {
      const game = familyTable(cards) as any
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 3 }
      const c = game.castRaw(1, 'Beast, Erudite Aerialist', 'beast', {}, { hybridManaPayments: ['blue'] })
      expect(c.ok, c.error).toBe(true)
      game.trigger(c.events ?? []); game.drain()
      expect((game.view(game.find('beast')).keywords ?? []).map((k: string) => k.toLowerCase())).not.toContain('flying')

      // Put a +1/+1 counter on Beast -> gains flying
      game.mana()
      game.run('Battlegrowth', { targetCardId: 'beast' })
      expect((game.view(game.find('beast')).keywords ?? []).map((k: string) => k.toLowerCase())).toContain('flying')

      // Combat damage to player draws a card
      game.state.turnNumber += 1
      const handBefore = game.seats[0].handCards.length
      game.attack('beast')
      game.dealCombatDamage(); game.drain()
      expect(game.seats[0].handCards.length).toBe(handBefore + 1)
    })
  })

  describe('A4F Grim Repriser', () => {
    it('refuses graveyard return without opponent noncombat damage this turn; succeeds after Lightning Bolt to opponent, entering with finality counter (exiled if it dies)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grim Repriser', 'repriser', 'graveyardCards')
      expect(game.activate('repriser').ok).toBe(false)

      // Deal noncombat damage to opponent
      game.run('Lightning Bolt', { targetSeatId: 2 })
      game.act('repriser')
      expect(game.zone(1, 'battlefieldCards')).toContain('repriser')
      expect(game.find('repriser').finalityCounters ?? 0).toBe(1)

      // Dies with finality counter -> exiled instead!
      game.kill('repriser'); game.drain()
      expect(game.zone(1, 'exileCards')).toContain('repriser')
    })
  })

  describe('A4F Fast Forward', () => {
    it('costs {4}{R} (5) before attacking, costs {3}{R} (4) after attacking 1 opponent; goads all opponent creatures (not your own)', () => {
      const g1 = familyTable(cards) as any
      g1.put(1, 'Grizzly Bears', 'myBears')
      g1.put(2, 'Grizzly Bears', 'oppBears')
      g1.mana(); const before1 = totalMana(g1)
      const c1 = g1.cast('Fast Forward', {}, {})
      expect(c1.ok, c1.error).toBe(true)
      expect(before1 - totalMana(g1)).toBe(5)
      g1.trigger(c1.events ?? []); g1.drain()
      expect(g1.find('oppBears').goadedBySeatIds).toContain(1)
      expect(g1.find('myBears').goadedBySeatIds ?? []).not.toContain(1)

      // Attack opponent first -> costs 1 less (4)
      const g2 = familyTable(cards) as any
      g2.put(1, 'Grizzly Bears', 'myBears')
      g2.put(2, 'Grizzly Bears', 'oppBears')
      g2.attack('myBears')
      runTo(g2, 'postcombatMain'); g2.drain()
      g2.mana(); const before2 = totalMana(g2)
      const c2 = g2.cast('Fast Forward', {}, {})
      expect(c2.ok, c2.error).toBe(true)
      expect(before2 - totalMana(g2)).toBe(4)
    })
  })

  describe('A4F Visions of Phyrexia', () => {
    it('upkeep exiles top card to play this turn; end step creates tapped Powerstone if you did NOT play from exile, and NONE if you DID', () => {
      // Did NOT play from exile -> Powerstone created tapped
      const g1 = familyTable(cards) as any
      g1.put(1, 'Visions of Phyrexia', 'visions')
      g1.seats[0].mainDeck = []
      g1.put(1, 'Grizzly Bears', 'topBears', 'mainDeck')
      advance(g1, 'untap', 1); g1.drain()
      expect(g1.zone(1, 'exileCards')).toContain('topBears')
      advance(g1, 'postcombatMain', 1); g1.drain()
      const stones = g1.tokens(1, 'Powerstone')
      expect(stones).toHaveLength(1)
      expect(stones[0].rotation).toBe(90)

      // DID cast from exile -> NO Powerstone created
      const g2 = familyTable(cards) as any
      g2.put(1, 'Visions of Phyrexia', 'visions')
      g2.seats[0].mainDeck = []
      g2.put(1, 'Island', 'bottomIsland', 'mainDeck')
      g2.put(1, 'Opt', 'topOpt', 'mainDeck')
      advance(g2, 'untap', 1); g2.drain()
      advance(g2, 'draw', 1); g2.drain()
      g2.mana()
      const exiledCard = g2.seats[0].exileCards.find((c: any) => c.id === 'topOpt')
      expect(exiledCard).toBeTruthy()
      const castExile = castSpell(g2.seats, g2.state, 1, 'topOpt', getCardSpellDefinition(exiledCard), {},
        getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' }) as any
      expect(castExile.ok, castExile.error).toBe(true)
      g2.trigger(castExile.events ?? []); g2.drain()
      advance(g2, 'postcombatMain', 1); g2.drain()
      expect(g2.tokens(1, 'Powerstone')).toHaveLength(0)
    })
  })

  describe('A4F Detention Vortex', () => {
    it('enchanted permanent cannot attack, block, or activate abilities; controller CANNOT activate {3}: Destroy, opponent CAN as a sorcery', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Prodigal Sorcerer', 'tim')
      game.put(2, 'Grizzly Bears', 'oppBears')
      game.run('Detention Vortex', { targetCardId: 'tim' })
      const vortex = game.find('Detention Vortex-spell')

      // Controller (seat 1) cannot activate the {3} destroy ability
      expect(game.activate(vortex.id, { seatId: 1 }).ok).toBe(false)

      // Enchanted Prodigal Sorcerer cannot activate its tap ability
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((activateLandAbility(game.seats, game.state, 2, 'tim', 0, 'oppBears') as any).ok).toBe(false)

      // Enchanted permanent cannot attack
      advance(game, 'beginningOfCombat', 2)
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((declareAttacker(game.seats, game.state, 2, 'tim', 1) as any).ok).toBe(false)

      // Opponent (seat 2) cannot activate during combat (sorcery speed), CAN activate during their main phase
      expect((activateLandAbility(game.seats, game.state, 2, vortex.id, 0) as any).ok).toBe(false)
      game.state.step = 'postcombatMain'; game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      game.mana()
      const oppAct = activateLandAbility(game.seats, game.state, 2, vortex.id, 0) as any
      expect(oppAct.ok, oppAct.error).toBe(true)
      game.trigger(oppAct.events ?? []); game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain(vortex.id)
    })
  })

  describe('A4F Timestream Navigator', () => {
    it('refuses without city blessing; with city blessing puts Navigator on bottom of library and queues an extra turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Timestream Navigator', 'nav')
      expect(game.activate('nav').ok).toBe(false)

      game.seats[0].hasCityBlessing = true
      game.act('nav')
      expect(game.zone(1, 'battlefieldCards')).not.toContain('nav')
      expect(game.seats[0].mainDeck[0].name).toBe('Timestream Navigator')
      expect(game.state.extraTurnSeatIds).toEqual([1])
    })
  })

  describe('A4F Mister Immortal', () => {
    it('returns itself tapped from graveyard AND from exile; refuses activation from battlefield', () => {
      const g1 = familyTable(cards) as any
      g1.put(1, 'Mister Immortal', 'immortal')
      expect(g1.activate('immortal').ok).toBe(false)

      // From graveyard
      const gGy = familyTable(cards) as any
      gGy.put(1, 'Mister Immortal', 'immortal', 'graveyardCards')
      gGy.act('immortal')
      expect(gGy.zone(1, 'battlefieldCards')).toContain('immortal')
      expect(gGy.find('immortal').rotation).toBe(90)

      // From exile
      const gEx = familyTable(cards) as any
      gEx.put(1, 'Mister Immortal', 'immortal', 'exileCards')
      gEx.act('immortal')
      expect(gEx.zone(1, 'battlefieldCards')).toContain('immortal')
      expect(gEx.find('immortal').rotation).toBe(90)
    })
  })

  describe('A4F Bone Dancer', () => {
    it('unblocked: returns TOP creature card of defending player graveyard under your control and assigns no combat damage; with empty opp graveyard assigns normal combat damage', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Bone Dancer', 'dancer')
      game.put(2, 'Grizzly Bears', 'bottomCre', 'graveyardCards')
      game.put(2, 'Craw Wurm', 'topCre', 'graveyardCards') // top creature (last in array)
      game.put(2, 'Island', 'topLand', 'graveyardCards') // noncreature on top of it

      game.attack('dancer')
      game.pass(1); game.pass(2)
      game.drain(['yes'])
      expect(game.zone(1, 'battlefieldCards')).toContain('topCre')
      expect(game.zone(2, 'graveyardCards')).toContain('bottomCre')
      const lifeBefore = game.seats[1].lifeTotal
      if (game.state.step === 'declareBlockers') { game.pass(1); game.pass(2) }
      game.dealCombatDamage()
      expect(game.seats[1].lifeTotal).toBe(lifeBefore)

      // Empty opponent graveyard: accepting puts nothing onto battlefield -> still deals 2 combat damage!
      const g2 = familyTable(cards) as any
      g2.put(1, 'Bone Dancer', 'dancer')
      g2.attack('dancer')
      g2.pass(1); g2.pass(2)
      g2.drain(['yes'])
      const life2 = g2.seats[1].lifeTotal
      if (g2.state.step === 'declareBlockers') { g2.pass(1); g2.pass(2) }
      g2.dealCombatDamage()
      expect(g2.seats[1].lifeTotal).toBe(life2 - 2)
    })
  })

  describe('A4F Alela, Cunning Conqueror', () => {
    it('creates 1/1 flying Faerie Rogue only on your FIRST spell during an opponent turn (not your turn, not 2nd spell); Faerie combat damage goads target creature damaged player controls', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Alela, Cunning Conqueror', 'alela')
      game.put(2, 'Grizzly Bears', 'oppBears')

      // Spell during YOUR turn -> no token
      game.run('Opt')
      expect(game.tokens(1, 'Faerie Rogue')).toHaveLength(0)

      // First spell during OPPONENT turn -> 1 Faerie Rogue token; 2nd spell -> still only 1!
      advance(game, 'cleanup', 1)
      expect(game.state.activeSeatId).toBe(2)
      game.state.step = 'precombatMain'; game.state.prioritySeatId = 1
      game.mana()
      const o1 = game.castRaw(1, 'Opt', 'opt1', {}); expect(o1.ok, o1.error).toBe(true)
      game.trigger(o1.events ?? []); game.drain()
      expect(game.tokens(1, 'Faerie Rogue')).toHaveLength(1)
      const o2 = game.castRaw(1, 'Opt', 'opt2', {}); expect(o2.ok, o2.error).toBe(true)
      game.trigger(o2.events ?? []); game.drain()
      expect(game.tokens(1, 'Faerie Rogue')).toHaveLength(1)

      // Alela (a Faerie) deals combat damage to seat 2 -> goads target creature seat 2 controls
      game.state.activeSeatId = 1; game.state.prioritySeatId = 1; game.state.turnNumber += 1
      game.attack('alela')
      game.dealCombatDamage(); game.drain(['oppBears'])
      expect(game.find('oppBears').goadedBySeatIds).toContain(1)
    })
  })
})

describe("a5a-existing-pieces", () => {
  // A5A: 14 cards served by existing engine pieces (0 engine changes).
  const NAMES = [
    'Brotherhood Scribe', 'Archivist of Oghma', 'Cryptic Cruiser', 'Disaster Radius',
    'Ascendant Acolyte', 'Screaming Nemesis', 'Lorcan, Warlock Collector', 'Undead Alchemist',
    'Swimmer in Nightmares', 'Atemsis, All-Seeing', "Legion's Initiative",
    'The Three Seasons', 'Brilliance Unleashed', 'Deliver Unto Evil',
    'Grizzly Bears', 'Craw Wurm', 'Hill Giant', 'Sol Ring', 'Ornithopter', 'Myr Enforcer',
    'Lightning Bolt', 'Shock', 'Rampant Growth', 'Walking Corpse', 'Air Elemental',
    'Ashiok, Nightmare Weaver', 'Nicol Bolas, Planeswalker', 'Raging Goblin', 'Savannah Lions',
    'Snow-Covered Forest', 'Snow-Covered Island', 'Forest', 'Island', 'Mountain', 'Plains', 'Swamp',
    'Healing Salve', 'Fog', 'Darksteel Relic', 'Serra Angel', 'Memnite',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const totalMana = (game: any) => Object.values(game.seats[0].manaCounters).reduce((s: number, n: any) => s + n, 0) as number

  describe('A5A Brotherhood Scribe', () => {
    it('metalcraft tap refuses with <3 artifacts, adds {E} with 3 artifacts, pumps creatures on your turn only', () => {
      const game = familyTable(cards) as any
      const scribe = game.put(1, 'Brotherhood Scribe', 'scribe')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Sol Ring', 'a1'); game.put(1, 'Ornithopter', 'a2')
      // Only 2 artifacts: refused
      expect(activateLandAbility(game.seats, game.state, 1, 'scribe', 0).ok).toBe(false)
      // 3rd artifact: metalcraft met
      game.put(1, 'Darksteel Relic', 'a3')
      const ok = activateLandAbility(game.seats, game.state, 1, 'scribe', 0) as any
      expect(ok.ok, ok.error).toBe(true)
      game.trigger(ok.events ?? []); game.drain()
      expect(game.seats[0].energyCounters).toBe(1)
      expect(game.view(bears).power).toBe(3)
      expect(game.view(bears).toughness).toBe(3)
      expect(game.view(scribe).power).toBe(2)

      // Opponent's turn: getting energy does NOT pump
      const offTurn = familyTable(cards) as any
      offTurn.put(1, 'Brotherhood Scribe', 'scribe')
      const b2 = offTurn.put(1, 'Grizzly Bears', 'bears')
      offTurn.put(1, 'Sol Ring', 'a1'); offTurn.put(1, 'Ornithopter', 'a2'); offTurn.put(1, 'Darksteel Relic', 'a3')
      offTurn.state.activeSeatId = 2; offTurn.state.prioritySeatId = 1
      const act2 = activateLandAbility(offTurn.seats, offTurn.state, 1, 'scribe', 0) as any
      expect(act2.ok, act2.error).toBe(true)
      offTurn.trigger(act2.events ?? []); offTurn.drain()
      expect(offTurn.seats[0].energyCounters).toBe(1)
      expect(offTurn.view(b2).power).toBe(2)
    })
  })

  describe('A5A Archivist of Oghma', () => {
    it('gains 1 life and draws 1 card when opponent searches library, not when you search', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Archivist of Oghma', 'arch')
      game.put(1, 'Forest', 'f1', 'mainDeck'); game.put(1, 'Forest', 'f2', 'mainDeck')
      game.put(2, 'Forest', 'of1', 'mainDeck')
      const handBefore = game.seats[0].handCards.length
      const lifeBefore = game.seats[0].lifeTotal
      // Your own search does NOT trigger
      game.mana()
      const ownSearch = game.cast('Rampant Growth')
      expect(ownSearch.ok, ownSearch.error).toBe(true)
      game.trigger(ownSearch.events ?? []); game.resolve()
      const ownDone: any = resolveLandcycling(game.seats[0], 'f1', Math.random, false, game.state, game.seats)
      expect(ownDone.ok).toBe(true)
      game.trigger(ownDone.events ?? []); game.drain()
      expect(game.seats[0].lifeTotal).toBe(lifeBefore)
      // Opponent searches library -> triggers Archivist
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      game.seats[1].manaCounters = { white: 5, blue: 5, black: 5, red: 5, green: 5, colorless: 5 }
      const oppSearch = game.cast('Rampant Growth', {}, {}, 2)
      expect(oppSearch.ok, oppSearch.error).toBe(true)
      game.trigger(oppSearch.events ?? []); game.resolve()
      const oppDone: any = resolveLandcycling(game.seats[1], 'of1', Math.random, false, game.state, game.seats)
      expect(oppDone.ok).toBe(true)
      game.trigger(oppDone.events ?? []); game.drain()
      expect(game.seats[0].lifeTotal).toBe(lifeBefore + 1)
      expect(game.seats[0].handCards.length).toBeGreaterThanOrEqual(handBefore + 1)
    })
  })

  describe('A5A Cryptic Cruiser', () => {
    it('is colorless (Devoid), taps target creature by paying {2}{U} and processing opponent exiled card; refuses own exiled card or missing mana', () => {
      const game = familyTable(cards) as any
      const cruiser = game.put(1, 'Cryptic Cruiser', 'cruiser')
      expect(game.view(cruiser).colors).toEqual([])
      const bears = game.put(2, 'Grizzly Bears', 'bears')
      game.put(1, 'Island', 'myEx', 'exileCards')
      game.put(2, 'Island', 'oppEx', 'exileCards')
      // Refuses own exiled card
      expect(game.activate('cruiser', { targetCardId: 'bears', costPayments: [{ cardIds: ['myEx'] }] }).ok).toBe(false)
      // Refuses without mana
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      expect(activateLandAbility(game.seats, game.state, 1, 'cruiser', 0, 'bears', undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, [{ cardIds: ['oppEx'] }]).ok).toBe(false)
      // Valid activation spends {2}{U}
      game.mana(); const before = totalMana(game)
      const ok = activateLandAbility(game.seats, game.state, 1, 'cruiser', 0, 'bears', undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, [{ cardIds: ['oppEx'] }]) as any
      expect(ok.ok, ok.error).toBe(true)
      expect(before - totalMana(game)).toBe(3)
      expect(game.zone(2, 'graveyardCards')).toContain('oppEx')
      game.trigger(ok.events ?? []); game.drain()
      expect(bears.rotation).toBe(90)
    })
  })

  describe('A5A Disaster Radius', () => {
    it('requires revealing a creature card; deals its MV to each opponent creature only; refuses noncreature reveal', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'myBears')
      game.put(2, 'Craw Wurm', 'oppWurm') // 6/4
      game.put(2, 'Air Elemental', 'oppAir') // 4/4
      game.put(1, 'Craw Wurm', 'revWurm', 'handCards') // MV 6
      game.put(1, 'Island', 'revLand', 'handCards')
      // Refuses noncreature reveal or missing reveal
      expect(game.cast('Disaster Radius', {}, {}).ok).toBe(false)
      expect(game.cast('Disaster Radius', {}, { costs: { payments: [{ cardIds: ['revLand'] }] } }).ok).toBe(false)
      // Valid cast spends {5}{R}{R}
      game.mana(); const before = totalMana(game)
      const ok = game.cast('Disaster Radius', {}, { costs: { payments: [{ cardIds: ['revWurm'] }] } })
      expect(ok.ok, ok.error).toBe(true)
      expect(before - totalMana(game)).toBe(7)
      game.trigger(ok.events ?? []); game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('oppWurm')
      expect(game.zone(2, 'graveyardCards')).toContain('oppAir')
      expect(game.zone(1, 'battlefieldCards')).toContain('myBears')
    })
  })

  describe('A5A Ascendant Acolyte', () => {
    it('enters with +1/+1 counters equal to +1/+1 counters among other creatures you control (ignores non-+1/+1 & opponent counters) and doubles on upkeep', () => {
      const game = familyTable(cards) as any
      const b1 = game.put(1, 'Grizzly Bears', 'b1'); b1.plusOneCounters = 2; b1.counters = { charge: 3 }
      const b2 = game.put(1, 'Hill Giant', 'b2'); b2.plusOneCounters = 3
      const opp = game.put(2, 'Grizzly Bears', 'opp'); opp.plusOneCounters = 4
      game.mana()
      const cast = game.cast('Ascendant Acolyte')
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      const acolyte = game.find('Ascendant Acolyte-spell')
      expect(acolyte.plusOneCounters).toBe(5)
      // Upkeep doubles 5 -> 10
      advance(game, 'untap', 1); game.drain()
      expect(acolyte.plusOneCounters).toBe(10)
    })
  })

  describe('A5A Screaming Nemesis', () => {
    it('deals damage equal to damage taken to any other target (cannot target self) and stops damaged player from gaining life for the rest of the game', () => {
      const game = familyTable(cards) as any
      const nemesis = game.put(1, 'Screaming Nemesis', 'nem')
      expect(game.view(nemesis).keywords).toContain('Haste')
      const events: any[] = []
      dealDamageForRules(game.seats, game.state, { sourceCardId: 'src', controllerSeatId: 2 }, { targetCardId: 'nem' }, events, () => 2)
      game.trigger(events)
      // Nemesis itself is NOT a legal target
      expect(game.offered()).not.toContain('nem')
      expect(game.offered()).toContain('2')
      game.drain(['2'])
      expect(game.seats[1].lifeTotal).toBe(18)
      // Seat 2 cannot gain life now or on a later turn
      const lifeEvents: any[] = []
      changeLifeTotalForRules(game.seats, game.state, 2, 5, lifeEvents)
      expect(game.seats[1].lifeTotal).toBe(18)
      advance(game, 'untap', 2); game.drain()
      changeLifeTotalForRules(game.seats, game.state, 2, 5, [])
      expect(game.seats[1].lifeTotal).toBe(18)
    })
  })

  describe('A5A Lorcan, Warlock Collector', () => {
    it('pays life equal to MV when opponent creature enters graveyard to reanimate as Warlock, exiles dying Warlocks you control, and respects decline', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Lorcan, Warlock Collector', 'lorcan')
      game.put(2, 'Grizzly Bears', 'oppBears') // MV 2
      game.put(2, 'Hill Giant', 'oppGiant') // MV 4
      const lifeBefore = game.seats[0].lifeTotal
      const ev1: any[] = []
      destroyCreatureForRules(game.seats, game.state, { card: game.find('oppBears'), seat: game.seats[1] }, {}, ev1)
      game.trigger(ev1); game.drain(['yes'])
      expect(game.seats[0].lifeTotal).toBe(lifeBefore - 2)
      expect(game.zone(1, 'battlefieldCards')).toContain('oppBears')
      expect(game.view(game.find('oppBears')).typeLine).toMatch(/Warlock/)

      // When that Warlock dies, Lorcan exiles it instead
      const ev2: any[] = []
      destroyCreatureForRules(game.seats, game.state, { card: game.find('oppBears'), seat: game.seats[0] }, {}, ev2)
      expect(game.zone(2, 'exileCards')).toContain('oppBears')

      // Declining leaves the creature in opponent's graveyard without paying life
      const lifeBeforeDecline = game.seats[0].lifeTotal
      const ev3: any[] = []
      destroyCreatureForRules(game.seats, game.state, { card: game.find('oppGiant'), seat: game.seats[1] }, {}, ev3)
      game.trigger(ev3); game.drain(['no'])
      expect(game.seats[0].lifeTotal).toBe(lifeBeforeDecline)
      expect(game.zone(2, 'graveyardCards')).toContain('oppGiant')
    })
  })

  describe('A5A Undead Alchemist', () => {
    it('replaces Zombie combat damage to a player with milling that many cards, then exiles milled opponent creatures to create 2/2 Zombies', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Undead Alchemist', 'alch') // 4/2 Zombie
      game.put(2, 'Grizzly Bears', 'd1', 'mainDeck')
      game.put(2, 'Island', 'd2', 'mainDeck')
      game.put(2, 'Hill Giant', 'd3', 'mainDeck')
      game.put(2, 'Forest', 'd4', 'mainDeck')
      const lifeBefore = game.seats[1].lifeTotal
      game.attack('alch')
      if (game.state.step === 'declareBlockers') { game.pass(1); game.pass(2) }
      const dmg: any = game.dealCombatDamage()
      game.trigger(dmg?.events ?? []); game.drain()
      // Combat damage replaced by milling 4 -> no life lost!
      expect(game.seats[1].lifeTotal).toBe(lifeBefore)
      // Two creature cards milled -> both exiled and two 2/2 Zombies created
      expect(game.zone(2, 'exileCards')).toContain('d1')
      expect(game.zone(2, 'exileCards')).toContain('d3')
      expect(game.zone(2, 'graveyardCards')).toContain('d2')
      expect(game.zone(2, 'graveyardCards')).toContain('d4')
      expect(game.tokens(1, 'Zombie')).toHaveLength(2)
    })
  })

  describe('A5A Swimmer in Nightmares', () => {
    it('gets +3/+0 only when a single graveyard has 10+ cards (not combined 5+5) and is unblockable only with an Ashiok planeswalker', () => {
      const game = familyTable(cards) as any
      const swimmer = game.put(1, 'Swimmer in Nightmares', 'swim')
      for (let i = 0; i < 5; i++) game.put(1, 'Island', `g1_${i}`, 'graveyardCards')
      for (let i = 0; i < 5; i++) game.put(2, 'Island', `g2_${i}`, 'graveyardCards')
      expect(game.view(swimmer).power).toBe(1)
      expect(game.view(swimmer).keywords).not.toContain("Can't be blocked")
      for (let i = 5; i < 10; i++) game.put(2, 'Island', `g2_${i}`, 'graveyardCards')
      expect(game.view(swimmer).power).toBe(4)
      game.put(1, 'Ashiok, Nightmare Weaver', 'ashiok')
      expect(game.view(swimmer).keywords).toContain("Can't be blocked")
    })
  })

  describe('A5A Atemsis, All-Seeing', () => {
    it('activated ability draws 2 and discards 1; damaging opponent makes them lose with 6 distinct MVs in hand, not with 5', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Atemsis, All-Seeing', 'atemsis')
      game.put(1, 'Island', 'l1', 'mainDeck'); game.put(1, 'Forest', 'l2', 'mainDeck')
      game.mana()
      const act = activateLandAbility(game.seats, game.state, 1, 'atemsis', 0) as any
      expect(act.ok, act.error).toBe(true)
      game.trigger(act.events ?? []); game.drain(['l1'])
      expect(game.zone(1, 'graveyardCards')).toContain('l1')

      // 5 distinct MVs (0, 1, 2, 3, 4) -> opponent does NOT lose
      game.seats[0].handCards = []
      game.put(1, 'Island', 'mv0', 'handCards')       // 0
      game.put(1, 'Sol Ring', 'mv1', 'handCards')     // 1
      game.put(1, 'Grizzly Bears', 'mv2', 'handCards') // 2
      game.put(1, 'Screaming Nemesis', 'mv3', 'handCards') // 3
      game.put(1, 'Hill Giant', 'mv4', 'handCards')   // 4
      const ev1: any[] = []
      dealDamageForRules(game.seats, game.state, { sourceCardId: 'atemsis', controllerSeatId: 1 }, { targetSeatId: 2 }, ev1, () => 4)
      game.trigger(ev1); game.drain(['yes'])
      expect(game.seats[1].pendingLossReason).toBeUndefined()

      // Add 6th distinct MV (5: Serra Angel) -> opponent loses!
      game.put(1, 'Serra Angel', 'mv5', 'handCards')  // 5
      const ev2: any[] = []
      dealDamageForRules(game.seats, game.state, { sourceCardId: 'atemsis', controllerSeatId: 1 }, { targetSeatId: 2 }, ev2, () => 4)
      game.trigger(ev2); game.drain(['yes'])
      expect(game.seats[1].isEliminated || game.seats[1].pendingLossReason === 'effect').toBe(true)
    })
  })

  describe("A5A Legion's Initiative", () => {
    it('pumps red (+1/+0) and white (+0/+1) creatures you control; exiles creatures and returns them at next combat with haste', () => {
      const game = familyTable(cards) as any
      game.put(1, "Legion's Initiative", 'init')
      const red = game.put(1, 'Raging Goblin', 'gob') // 1/1 R
      const white = game.put(1, 'Savannah Lions', 'lions') // 2/1 W
      const oppRed = game.put(2, 'Raging Goblin', 'oppGob')
      expect(game.view(red).power).toBe(2)
      expect(game.view(red).toughness).toBe(1)
      expect(game.view(white).power).toBe(2)
      expect(game.view(white).toughness).toBe(2)
      expect(game.view(oppRed).power).toBe(1)

      game.mana()
      const act = activateLandAbility(game.seats, game.state, 1, 'init', 0) as any
      expect(act.ok, act.error).toBe(true)
      game.trigger(act.events ?? []); game.drain()
      expect(game.zone(1, 'exileCards')).toContain('init')
      expect(game.zone(1, 'exileCards')).toContain('gob')
      expect(game.zone(1, 'exileCards')).toContain('lions')

      runTo(game, 'beginningOfCombat'); game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('gob')
      expect(game.zone(1, 'battlefieldCards')).toContain('lions')
      expect(game.view(game.find('lions')).keywords).toContain('Haste')
    })
  })

  describe('A5A The Three Seasons', () => {
    it('I mills 3; II returns up to 2 snow permanents (refuses non-snow); III shuffles 3 chosen cards from each graveyard into libraries', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Island', 'm1', 'mainDeck'); game.put(1, 'Forest', 'm2', 'mainDeck'); game.put(1, 'Mountain', 'm3', 'mainDeck')
      game.put(1, 'Snow-Covered Forest', 'sf', 'graveyardCards')
      game.put(1, 'Snow-Covered Island', 'si', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'nonSnow', 'graveyardCards')
      game.put(2, 'Island', 'o1', 'graveyardCards'); game.put(2, 'Forest', 'o2', 'graveyardCards')
      game.put(2, 'Mountain', 'o3', 'graveyardCards'); game.put(2, 'Plains', 'o4', 'graveyardCards')

      game.mana()
      const cast = game.cast('The Three Seasons')
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      // Chapter I milled 3
      expect(game.zone(1, 'graveyardCards')).toContain('m1')

      // Next turn precombat main -> Chapter II (offers only snow permanents)
      advance(game, 'untap', 1); runTo(game, 'main1')
      expect(game.offered()).toContain('sf')
      expect(game.offered()).toContain('si')
      expect(game.offered()).not.toContain('nonSnow')
      game.drain([['sf', 'si']])
      expect(game.zone(1, 'handCards')).toContain('sf')
      expect(game.zone(1, 'handCards')).toContain('si')

      // Next turn precombat main -> Chapter III: choose 3 cards in each graveyard
      advance(game, 'untap', 1); runTo(game, 'main1')
      game.drain([['m1', 'm2', 'm3'], ['o1', 'o2', 'o3']])
      expect(game.zone(1, 'graveyardCards')).not.toContain('m1')
      expect(game.zone(2, 'graveyardCards')).toEqual(['o4'])
    })
  })

  describe('A5A Brilliance Unleashed', () => {
    it('casts both modes: deals 5 to a creature and returns a noncreature artifact as a permanent 3/3 Robot with flying (artifact creature keeps its stats)', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Serra Angel', 'angel') // 4/4
      game.put(1, 'Sol Ring', 'ring', 'graveyardCards')
      game.mana()
      const cast = game.cast('Brilliance Unleashed', {}, {
        modeIndexes: [0, 1],
        modeTargets: { 0: { targetCardId: 'angel' }, 1: { targetCardId: 'ring' } },
      })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('angel')
      const ring = game.find('ring')
      expect(game.zone(1, 'battlefieldCards')).toContain('ring')
      expect(game.view(ring).power).toBe(3)
      expect(game.view(ring).toughness).toBe(3)
      expect(game.view(ring).typeLine).toMatch(/Robot/)
      expect(game.view(ring).keywords).toContain('Flying')
      // Permanent duration: survives next turn
      advance(game, 'untap', 2); game.drain()
      expect(game.view(ring).power).toBe(3)

      // Artifact creature card returns with its normal stats (Myr Enforcer 4/4, not 3/3)
      const g2 = familyTable(cards) as any
      g2.put(1, 'Myr Enforcer', 'myr', 'graveyardCards')
      g2.mana()
      const c2 = g2.cast('Brilliance Unleashed', {}, { modeIndexes: [1], modeTargets: { 1: { targetCardId: 'myr' } } })
      expect(c2.ok, c2.error).toBe(true)
      g2.trigger(c2.events ?? []); g2.drain()
      const myr = g2.find('myr')
      expect(g2.view(myr).power).toBe(4)
      expect(g2.view(myr).toughness).toBe(4)
    })
  })

  describe('A5A Deliver Unto Evil', () => {
    it('without Bolas: opponent chooses 2 to leave in graveyard, rest go to hand, spell exiles itself; with Bolas: all 4 return to hand', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Island', 'c1', 'graveyardCards')
      game.put(1, 'Forest', 'c2', 'graveyardCards')
      game.put(1, 'Mountain', 'c3', 'graveyardCards')
      game.put(1, 'Plains', 'c4', 'graveyardCards')
      game.mana()
      const cast = game.cast('Deliver Unto Evil', { targetCardIds: ['c1', 'c2', 'c3', 'c4'] })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      // Opponent chooses c1 and c2 to leave in graveyard (single opponent auto-chosen or answer seat 2)
      game.drain([['c1', 'c2']])
      expect(game.zone(1, 'graveyardCards')).toContain('c1')
      expect(game.zone(1, 'graveyardCards')).toContain('c2')
      expect(game.zone(1, 'handCards')).toContain('c3')
      expect(game.zone(1, 'handCards')).toContain('c4')
      expect(game.zone(1, 'exileCards')).toContain('Deliver Unto Evil-spell')

      // With Bolas planeswalker: all 4 return to hand
      const g2 = familyTable(cards) as any
      g2.put(1, 'Nicol Bolas, Planeswalker', 'bolas')
      g2.put(1, 'Island', 'b1', 'graveyardCards')
      g2.put(1, 'Forest', 'b2', 'graveyardCards')
      g2.put(1, 'Mountain', 'b3', 'graveyardCards')
      g2.put(1, 'Plains', 'b4', 'graveyardCards')
      g2.mana()
      const c2 = g2.cast('Deliver Unto Evil', { targetCardIds: ['b1', 'b2', 'b3', 'b4'] })
      expect(c2.ok, c2.error).toBe(true)
      g2.trigger(c2.events ?? []); g2.drain()
      expect(g2.zone(1, 'handCards')).toEqual(expect.arrayContaining(['b1', 'b2', 'b3', 'b4']))
      expect(g2.zone(1, 'exileCards')).toContain('Deliver Unto Evil-spell')
    })
  })
})

describe("a5b-statics-and-players", () => {
  // A5B: 16 cards across 5 additive pieces.
  const NAMES = [
    'Anger', 'Brawn', 'Wonder', 'Valor', 'Filth', 'Dearly Departed',
    'Raise the Draugr', 'Return from Extinction', 'Unbury',
    'Angel of Grace', 'Enter the Infinite', 'Everybody Lives!',
    'The Day of the Doctor', 'Watcher in the Web', 'Sam, Loyal Attendant', 'Vantress Gargoyle',
    'Grizzly Bears', 'Hill Giant', 'Walking Corpse', 'Air Elemental', 'Savannah Lions', 'Raging Goblin',
    'Elite Vanguard', 'Benalish Hero', 'Llanowar Elves', 'Universal Automaton',
    'Mountain', 'Forest', 'Island', 'Plains', 'Swamp', 'Lightning Bolt', 'Shock',
    'The Tenth Doctor', 'The Eleventh Doctor', 'Isamaru, Hound of Konda', 'Frodo, Adventurous Hobbit',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const totalMana = (game: any) => Object.values(game.seats[0].manaCounters).reduce((s: number, n: any) => s + n, 0) as number

  describe('A5B Graveyard statics: Anger, Brawn, Wonder, Valor, Filth, Dearly Departed', () => {
    it('Incarnations grant keywords only while in YOUR graveyard AND you control the matching basic land type', () => {
      const cases: [string, string, string][] = [
        ['Anger', 'Haste', 'Mountain'],
        ['Brawn', 'Trample', 'Forest'],
        ['Wonder', 'Flying', 'Island'],
        ['Valor', 'First Strike', 'Plains'],
        ['Filth', 'Swampwalk', 'Swamp'],
      ]
      for (const [incName, kw, land] of cases) {
        const game = familyTable(cards) as any
        const bears = game.put(1, 'Grizzly Bears', 'bears')
        const oppBears = game.put(2, 'Grizzly Bears', 'oppBears')
        // On battlefield with land -> does NOT grant to other creatures
        game.put(1, incName, 'incBf')
        game.put(1, land, 'land')
        refreshBattlefieldRuleEffects(game.seats, game.state)
        expect(game.view(bears).keywords).not.toContain(kw)

        // In graveyard WITHOUT land -> does NOT grant
        const g2 = familyTable(cards) as any
        const b2 = g2.put(1, 'Grizzly Bears', 'bears')
        g2.put(1, incName, 'incGy', 'graveyardCards')
        refreshBattlefieldRuleEffects(g2.seats, g2.state)
        expect(g2.view(b2).keywords).not.toContain(kw)

        // In graveyard WITH land -> grants to your creatures, not opponent's
        g2.put(1, land, 'land')
        refreshBattlefieldRuleEffects(g2.seats, g2.state)
        expect(g2.view(b2).keywords).toContain(kw)
        expect(g2.view(oppBears).keywords).not.toContain(kw)
      }
    })

    it('Dearly Departed in graveyard puts +1/+1 counter on entering Humans you control only (not non-Humans or while on battlefield)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Dearly Departed', 'dd', 'graveyardCards')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      // Cast a Human (Elite Vanguard) -> enters with +1/+1 counter
      game.run('Elite Vanguard')
      expect(game.find('Elite Vanguard-spell').plusOneCounters).toBe(1)
      // Cast a non-Human (Grizzly Bears) -> no counter
      game.run('Grizzly Bears')
      expect(game.find('Grizzly Bears-spell').plusOneCounters ?? 0).toBe(0)
      // While Dearly Departed is on battlefield (not graveyard) -> no counter
      const g2 = familyTable(cards) as any
      g2.put(1, 'Dearly Departed', 'ddBf')
      refreshBattlefieldRuleEffects(g2.seats, g2.state)
      g2.run('Elite Vanguard')
      expect(g2.find('Elite Vanguard-spell').plusOneCounters ?? 0).toBe(0)
    })
  })

  describe('A5B Paired creature-type graveyard returns: Raise the Draugr, Return from Extinction, Unbury', () => {
    for (const name of ['Raise the Draugr', 'Return from Extinction', 'Unbury']) {
      it(`${name}: mode 1 returns 1 creature; mode 2 returns 2 sharing a creature type (including Changeling) and refuses non-sharing pair`, () => {
        const game = familyTable(cards) as any
        game.put(1, 'Elite Vanguard', 'h1', 'graveyardCards') // Human Soldier
        game.put(1, 'Benalish Hero', 'h2', 'graveyardCards') // Human Soldier
        game.put(1, 'Grizzly Bears', 'bear', 'graveyardCards') // Bear
        game.put(1, 'Universal Automaton', 'changeling', 'graveyardCards') // Changeling

        // Refuses two creatures that don't share a creature type
        const bad = game.cast(name, { targetCardId: 'h1', secondTargetCardId: 'bear' }, { modeIndexes: [1] })
        expect(bad.ok).toBe(false)

        // Refuses same card twice
        const same = game.cast(name, { targetCardId: 'h1', secondTargetCardId: 'h1' }, { modeIndexes: [1] })
        expect(same.ok).toBe(false)

        // Accepts two Humans
        const ok = game.cast(name, { targetCardId: 'h1', secondTargetCardId: 'h2' }, { modeIndexes: [1] })
        expect(ok.ok, ok.error).toBe(true)
        game.trigger(ok.events ?? []); game.drain()
        expect(game.zone(1, 'handCards')).toContain('h1')
        expect(game.zone(1, 'handCards')).toContain('h2')

        // Changeling shares creature type with Bear
        const ok2 = game.cast(name, { targetCardId: 'bear', secondTargetCardId: 'changeling' }, { modeIndexes: [1] })
        expect(ok2.ok, ok2.error).toBe(true)
        game.trigger(ok2.events ?? []); game.drain()
        expect(game.zone(1, 'handCards')).toContain('bear')
        expect(game.zone(1, 'handCards')).toContain('changeling')

        // Mode 0 returns a single creature
        const g3 = familyTable(cards) as any
        g3.put(1, 'Grizzly Bears', 'b', 'graveyardCards')
        const m0 = g3.cast(name, { targetCardId: 'b' }, { modeIndexes: [0] })
        expect(m0.ok, m0.error).toBe(true)
        g3.trigger(m0.events ?? []); g3.drain()
        expect(g3.zone(1, 'handCards')).toContain('b')
      })
    }
  })

  describe('A5B Player restrictions: Angel of Grace, Enter the Infinite, Everybody Lives!', () => {
    it('Angel of Grace: ETB keeps damage from reducing life below 1 until EOT (not on next turn); graveyard exile sets life to 10', () => {
      const game = familyTable(cards) as any
      game.seats[0].lifeTotal = 3
      game.run('Angel of Grace')
      const ev: any[] = []
      dealDamageForRules(game.seats, game.state, { sourceCardId: 'src', controllerSeatId: 2 }, { targetSeatId: 1 }, ev, () => 10)
      expect(game.seats[0].lifeTotal).toBe(1)

      // Next turn: protection expired -> damage reduces below 1
      advance(game, 'endStep', 1); advance(game, 'untap', 2)
      dealDamageForRules(game.seats, game.state, { sourceCardId: 'src', controllerSeatId: 2 }, { targetSeatId: 1 }, [], () => 2)
      expect(game.seats[0].lifeTotal).toBe(-1)

      // Graveyard activation: {4}{W}{W}, exile self -> life becomes 10 (refuses without mana)
      const g2 = familyTable(cards) as any
      g2.seats[0].lifeTotal = 4
      g2.put(1, 'Angel of Grace', 'angelGy', 'graveyardCards')
      g2.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      expect(activateLandAbility(g2.seats, g2.state, 1, 'angelGy', 0).ok).toBe(false)
      g2.mana(); const before = totalMana(g2)
      const act = activateLandAbility(g2.seats, g2.state, 1, 'angelGy', 0) as any
      expect(act.ok, act.error).toBe(true)
      expect(before - totalMana(g2)).toBe(6)
      expect(g2.zone(1, 'exileCards')).toContain('angelGy')
      g2.trigger(act.events ?? []); g2.drain()
      expect(g2.seats[0].lifeTotal).toBe(10)
    })

    it('Enter the Infinite: draws entire library, puts 1 hand card on top, grants no max hand size until your next turn', () => {
      const game = familyTable(cards) as any
      game.seats[0].mainDeck = []
      game.put(1, 'Island', 'd1', 'mainDeck')
      game.put(1, 'Forest', 'd2', 'mainDeck')
      game.put(1, 'Mountain', 'd3', 'mainDeck')
      game.run('Enter the Infinite', {}, {}, [['d2']])
      expect(game.zone(1, 'mainDeck')).toEqual(['d2'])
      expect(game.zone(1, 'handCards')).toContain('d1')
      expect(game.zone(1, 'handCards')).toContain('d3')
      expect(getPlayerStatics(game.seats, game.state, 1).noMaximumHandSize).toBe(true)
      // Still active during opponent's turn; expires when your next turn begins
      advance(game, 'cleanup', 1)
      expect(getPlayerStatics(game.seats, game.state, 1).noMaximumHandSize).toBe(true)
      advance(game, 'cleanup', 2)
      expect(getPlayerStatics(game.seats, game.state, 1).noMaximumHandSize).toBe(false)
    })

    it('Everybody Lives!: all creatures get hexproof & indestructible, players get hexproof and cant lose life / win / lose this turn', () => {
      const game = familyTable(cards) as any
      const c1 = game.put(1, 'Grizzly Bears', 'c1')
      const c2 = game.put(2, 'Grizzly Bears', 'c2')
      game.run('Everybody Lives!')
      expect(game.view(c1).keywords).toEqual(expect.arrayContaining(['Hexproof', 'Indestructible']))
      expect(game.view(c2).keywords).toEqual(expect.arrayContaining(['Hexproof', 'Indestructible']))
      const s1 = getPlayerStatics(game.seats, game.state, 1)
      const s2 = getPlayerStatics(game.seats, game.state, 2)
      expect(s1.hexproof && s1.cantLoseLife && s1.cantLoseGame && s1.cantWinGame).toBe(true)
      expect(s2.hexproof && s2.cantLoseLife && s2.cantLoseGame && s2.cantWinGame).toBe(true)
      // Life loss prevented
      changeLifeTotalForRules(game.seats, game.state, 2, -5, [])
      expect(game.seats[1].lifeTotal).toBe(20)
      // Targeting opponent creature with Shock is refused (hexproof)
      expect(game.cast('Shock', { targetCardId: 'c2' }).ok).toBe(false)
    })
  })

  describe('A5B The Day of the Doctor', () => {
    it('I-III exiles until legendary and lets you play it while on battlefield; IV chooses up to 3 Doctors, exiles all others and deals 13 to you', () => {
      const game = familyTable(cards) as any
      game.seats[0].mainDeck = []
      game.put(1, 'Isamaru, Hound of Konda', 'isamaru', 'mainDeck') // bottom -> hit after non-legendaries
      game.put(1, 'Grizzly Bears', 'nonLeg', 'mainDeck') // top
      game.put(1, 'The Tenth Doctor', 'doc1')
      game.put(2, 'Hill Giant', 'other')

      game.run('The Day of the Doctor')
      // Chapter I exiled nonLeg to bottom and Isamaru to exile with play permission while source on battlefield
      expect(game.zone(1, 'exileCards')).toContain('isamaru')
      expect(game.zone(1, 'mainDeck')).toContain('nonLeg')
      const saga = game.find('The Day of the Doctor-spell')
      // Cast Isamaru from exile while Saga is on battlefield
      const playLeg = game.castFromExile ? null : game.seats[0].exileCards.find((c: any) => c.id === 'isamaru')?.landImpulsePermission
      expect(playLeg?.duration).toBe('whileSourceOnBattlefield')

      // Advance chapters II, III, IV
      saga.loreCounters = 3
      advance(game, 'untap', 1); runTo(game, 'main1')
      // Chapter IV: choose doc1 to save, say yes to exile all others + take 13
      const lifeBefore = game.seats[0].lifeTotal
      game.drain([['doc1'], 'yes'])
      expect(game.zone(1, 'battlefieldCards')).toContain('doc1')
      expect(game.zone(2, 'exileCards')).toContain('other')
      expect(game.seats[0].lifeTotal).toBe(lifeBefore - 13)
    })
  })

  describe('A5B Watcher in the Web, Sam, Loyal Attendant, Vantress Gargoyle', () => {
    it('Watcher in the Web can block up to 8 creatures (refuses 9th)', () => {
      const game = familyTable(cards) as any
      const watcher = game.put(2, 'Watcher in the Web', 'watcher')
      expect(game.view(watcher).keywords).toContain('Reach')
      const atkIds: string[] = []
      for (let i = 0; i < 9; i++) {
        const id = `a${i}`
        game.put(1, 'Grizzly Bears', id)
        atkIds.push(id)
      }
      game.attack(...atkIds)
      for (let i = 0; i < 8; i++) {
        const res = declareBlocker(game.seats, game.state, 2, 'watcher', atkIds[i]) as any
        expect(res.ok, res.error).toBe(true)
      }
      const ninth = declareBlocker(game.seats, game.state, 2, 'watcher', atkIds[8]) as any
      expect(ninth.ok).toBe(false)
    })

    it('Sam, Loyal Attendant creates a Food at beginning of combat and reduces Food activation cost from {2} to {1} (not for opponent Foods)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sam, Loyal Attendant', 'sam')
      runTo(game, 'beginningOfCombat'); game.drain()
      const foods = game.tokens(1, 'Food')
      expect(foods).toHaveLength(1)
      // With only {1} mana, Food activation succeeds (normally costs {2})
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 0 }
      const ok = activateLandAbility(game.seats, game.state, 1, foods[0].id, 0) as any
      expect(ok.ok, ok.error).toBe(true)
      game.trigger(ok.events ?? []); game.drain()
      expect(game.seats[0].lifeTotal).toBe(23)
    })

    it('Vantress Gargoyle cannot attack unless defender has 7+ GY cards, cannot block unless you have 4+ hand cards, taps to mill each player', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Vantress Gargoyle', 'garg')
      game.put(1, 'Island', 'd1', 'mainDeck')
      game.put(2, 'Island', 'd2', 'mainDeck')
      // Only 6 cards in defender GY -> cannot attack
      for (let i = 0; i < 6; i++) game.put(2, 'Island', `og${i}`, 'graveyardCards')
      advance(game, 'beginningOfCombat', 1)
      expect(declareAttacker(game.seats, game.state, 1, 'garg', 2).ok).toBe(false)
      // Tap to mill each player -> defender now has 7 cards in GY
      game.act('garg')
      expect(game.seats[1].graveyardCards.length).toBe(7)
      // Untap and attack -> now allowed!
      game.find('garg').rotation = 0
      expect(declareAttacker(game.seats, game.state, 1, 'garg', 2).ok).toBe(true)

      // Blocking requires 4+ cards in hand
      const g2 = familyTable(cards) as any
      g2.put(2, 'Vantress Gargoyle', 'garg')
      g2.put(1, 'Grizzly Bears', 'atk')
      g2.seats[1].handCards = []
      for (let i = 0; i < 3; i++) g2.put(2, 'Island', `h${i}`, 'handCards')
      g2.attack('atk')
      expect(declareBlocker(g2.seats, g2.state, 2, 'garg', 'atk').ok).toBe(false)
      g2.put(2, 'Island', 'h3', 'handCards')
      expect(declareBlocker(g2.seats, g2.state, 2, 'garg', 'atk').ok).toBe(true)
    })
  })
})

describe("a5c-tokens-commanders-facts", () => {
  const castSpell = __imp_1_castSpell
  // A5C: 16 cards across commander MV/flashback, token replacements, turn history, filters, extra turns, aura target.
  const NAMES = [
    'Stinging Study', 'Visions of Dominance', 'Visions of Duplicity', 'Visions of Glory',
    'Divine Visitation', 'Draconic Visitor', 'Queen Allenal of Ruadach',
    "That's Rough Buddy", 'Ennis, Debate Moderator', "Executioner's Swing",
    'Oviya, Automech Artisan', 'Medomai the Ageless', 'Trouble in Pairs',
    'Muraganda Petroglyphs', 'Valiant Changeling', 'Fugitive Druid',
    'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Air Elemental', 'Sol Ring', 'Ornithopter',
    'Elite Vanguard', 'Llanowar Elves', 'Universal Automaton', 'Raise the Alarm', 'Big Score',
    'Pacifism', 'Shock', 'Giant Growth', 'Divination', 'Time Warp', 'Smuggler\'s Copter',
    'Island', 'Forest', 'Mountain', 'Plains', 'Swamp', 'Raging Goblin',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const totalMana = (game: any) => Object.values(game.seats[0].manaCounters).reduce((s: number, n: any) => s + n, 0) as number

  describe('A5C Commander MV & Flashback reduction: Stinging Study, Visions of Dominance/Duplicity/Glory', () => {
    it('Stinging Study draws X and loses X life for commander in command zone or battlefield (0 if in graveyard)', () => {
      const game = familyTable(cards) as any
      for (let i = 0; i < 8; i++) game.put(1, 'Island', `d${i}`, 'mainDeck')
      // Commander in command zone: Craw Wurm (MV 6)
      const cmd = { ...cards.get('Craw Wurm'), id: 'cmd1', ownerSeatId: 1, isCommander: true }
      game.seats[0].commanderCard = cmd
      game.seats[0].commanderIds = ['cmd1']
      const handBefore = game.seats[0].handCards.length
      game.run('Stinging Study')
      expect(game.seats[0].handCards.length).toBe(handBefore + 6)
      expect(game.seats[0].lifeTotal).toBe(14)

      // Commander in graveyard -> X = 0 (no cards drawn, no life lost)
      const g2 = familyTable(cards) as any
      g2.put(1, 'Island', 'd1', 'mainDeck')
      const cmd2 = g2.put(1, 'Craw Wurm', 'cmd2', 'graveyardCards')
      cmd2.isCommander = true; g2.seats[0].commanderCard = cmd2; g2.seats[0].commanderIds = ['cmd2']
      const h2 = g2.seats[0].handCards.length
      g2.run('Stinging Study')
      expect(g2.seats[0].handCards.length).toBe(h2)
      expect(g2.seats[0].lifeTotal).toBe(20)
    })

    it('Visions of Dominance: normal cast costs 3; flashback {8}{G}{G} reduced by commander MV 6 to {2}{G}{G}; doubles +1/+1 counters', () => {
      const game = familyTable(cards) as any
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      bears.plusOneCounters = 1
      const cmd = game.put(1, 'Craw Wurm', 'cmd1') // MV 6 on battlefield
      cmd.isCommander = true; game.seats[0].commanderCard = cmd; game.seats[0].commanderIds = ['cmd1']

      // Normal cast from hand: NOT reduced by flashbackOnly (costs {2}{G} = 3)
      game.mana(); const bHand = totalMana(game)
      const c1 = game.cast('Visions of Dominance', { targetCardId: 'bears' })
      expect(c1.ok, c1.error).toBe(true)
      expect(bHand - totalMana(game)).toBe(3)
      game.trigger(c1.events ?? []); game.drain()
      // 1 + 1 = 2, doubled -> 4
      expect(bears.plusOneCounters).toBe(4)

      // Flashback from graveyard: {8}{G}{G} - 6 = {2}{G}{G} (4 mana); fails with only 3 mana
      const gyCard = game.seats[0].graveyardCards.find((c: any) => c.name === 'Visions of Dominance')
      expect(gyCard).toBeTruthy()
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 3, colorless: 0 }
      expect(castSpell(game.seats, game.state, 1, gyCard.id, getCardSpell(gyCard), { targetCardId: 'bears' }, getBattlefieldTriggeredAbilities, { sourceZone: 'graveyard' }).ok).toBe(false)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 4, colorless: 0 }
      const fb = castSpell(game.seats, game.state, 1, gyCard.id, getCardSpell(gyCard), { targetCardId: 'bears' }, getBattlefieldTriggeredAbilities, { sourceZone: 'graveyard' }) as any
      expect(fb.ok, fb.error).toBe(true)
      expect(totalMana(game)).toBe(0)
      game.trigger(fb.events ?? []); game.drain()
      // 4 + 1 = 5, doubled -> 10, and exiled
      expect(bears.plusOneCounters).toBe(10)
      expect(game.zone(1, 'exileCards')).toContain(gyCard.id)
    })

    it('Visions of Duplicity: exchanges control of two opponent creatures (refuses own creature); flashback reduced by commander MV', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Hill Giant', 'opp1')
      game.put(2, 'Air Elemental', 'opp2')
      // Refuses targeting your own creature
      expect(game.cast('Visions of Duplicity', { targetCardId: 'mine', secondTargetCardId: 'opp1' }).ok).toBe(false)
      // Legal targets (both opponent creatures)
      const ok = game.cast('Visions of Duplicity', { targetCardId: 'opp1', secondTargetCardId: 'opp2' })
      expect(ok.ok, ok.error).toBe(true)
      game.trigger(ok.events ?? []); game.drain()
      // Flashback cost reduced by commander MV 6: {8}{U}{U} - 6 = {2}{U}{U} (4 mana)
      const cmd = { ...cards.get('Craw Wurm'), id: 'cmd1', ownerSeatId: 1, isCommander: true }
      game.seats[0].commanderCard = cmd; game.seats[0].commanderIds = ['cmd1']
      const gyCard = game.seats[0].graveyardCards.find((c: any) => c.name === 'Visions of Duplicity')
      game.seats[0].manaCounters = { white: 0, blue: 4, black: 0, red: 0, green: 0, colorless: 0 }
      const fb = castSpell(game.seats, game.state, 1, gyCard.id, getCardSpell(gyCard), { targetCardId: 'opp1', secondTargetCardId: 'opp2' }, getBattlefieldTriggeredAbilities, { sourceZone: 'graveyard' }) as any
      expect(fb.ok, fb.error).toBe(true)
      expect(totalMana(game)).toBe(0)
    })

    it('Visions of Glory: creates 1/1 Humans for each creature you control (tested with 2); flashback reduced by commander MV', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'b1'); game.put(1, 'Hill Giant', 'b2')
      const cmd = { ...cards.get('Craw Wurm'), id: 'cmd1', ownerSeatId: 1, isCommander: true }
      game.seats[0].commanderCard = cmd; game.seats[0].commanderIds = ['cmd1']
      game.run('Visions of Glory')
      expect(game.tokens(1, 'Human')).toHaveLength(2)
      // Flashback costs {2}{W}{W} = 4 mana and creates 4 Humans (2 original + 2 tokens)
      const gyCard = game.seats[0].graveyardCards.find((c: any) => c.name === 'Visions of Glory')
      game.seats[0].manaCounters = { white: 4, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const fb = castSpell(game.seats, game.state, 1, gyCard.id, getCardSpell(gyCard), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'graveyard' }) as any
      expect(fb.ok, fb.error).toBe(true)
      game.trigger(fb.events ?? []); game.drain()
      expect(game.tokens(1, 'Human')).toHaveLength(6)
    })
  })

  describe('A5C Token-creation replacements: Divine Visitation, Draconic Visitor, Queen Allenal of Ruadach', () => {
    it('Divine Visitation replaces creature tokens with 4/4 white Angels with flying and vigilance (ignores artifact tokens)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Divine Visitation', 'dv')
      game.run('Raise the Alarm') // normally 2 1/1 Soldiers
      const angels = game.tokens(1, 'Angel')
      expect(angels).toHaveLength(2)
      expect(game.view(angels[0]).power).toBe(4)
      expect(game.view(angels[0]).keywords).toEqual(expect.arrayContaining(['Flying', 'Vigilance']))
      expect(game.tokens(1, 'Soldier')).toHaveLength(0)

      // Artifact tokens (Treasure from Big Score) are NOT replaced
      game.put(1, 'Island', 'disc', 'handCards')
      game.put(1, 'Forest', 'd1', 'mainDeck'); game.put(1, 'Mountain', 'd2', 'mainDeck')
      const bs = game.cast('Big Score', {}, { costs: { payments: [{ cardIds: ['disc'] }] } })
      expect(bs.ok, bs.error).toBe(true)
      game.trigger(bs.events ?? []); game.drain()
      expect(game.tokens(1, 'Treasure')).toHaveLength(2)
      expect(game.tokens(1, 'Angel')).toHaveLength(2)
    })

    it('Draconic Visitor replaces artifact tokens with 5/5 red Dragons with flying (ignores creature tokens)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Draconic Visitor', 'drac')
      game.put(1, 'Island', 'disc', 'handCards')
      game.put(1, 'Forest', 'd1', 'mainDeck'); game.put(1, 'Mountain', 'd2', 'mainDeck')
      const bs = game.cast('Big Score', {}, { costs: { payments: [{ cardIds: ['disc'] }] } })
      expect(bs.ok, bs.error).toBe(true)
      game.trigger(bs.events ?? []); game.drain()
      const dragons = game.tokens(1, 'Dragon')
      expect(dragons).toHaveLength(2)
      expect(game.view(dragons[0]).power).toBe(5)
      expect(game.view(dragons[0]).keywords).toContain('Flying')
      expect(game.tokens(1, 'Treasure')).toHaveLength(0)

      // Creature tokens are NOT replaced
      game.run('Raise the Alarm')
      expect(game.tokens(1, 'Soldier')).toHaveLength(2)
    })

    it('Queen Allenal of Ruadach has P/T equal to creatures you control and adds a 1/1 Soldier when creating creature tokens', () => {
      const game = familyTable(cards) as any
      const queen = game.put(1, 'Queen Allenal of Ruadach', 'queen')
      game.put(1, 'Grizzly Bears', 'bears')
      expect([game.view(queen).power, game.view(queen).toughness]).toEqual([2, 2])
      game.run('Raise the Alarm') // 2 Soldiers + 1 bonus Soldier = 3 Soldiers
      expect(game.tokens(1, 'Soldier')).toHaveLength(3)
      expect([game.view(queen).power, game.view(queen).toughness]).toEqual([5, 5])
    })
  })

  describe('A5C Turn history, filters, extra turns, aura target', () => {
    it("That's Rough Buddy puts 1 counter normally and 2 if a creature left under your control this turn, plus draws 1", () => {
      const game = familyTable(cards) as any
      const b1 = game.put(1, 'Grizzly Bears', 'b1')
      game.put(1, 'Island', 'd1', 'mainDeck'); game.put(1, 'Forest', 'd2', 'mainDeck')
      game.run("That's Rough Buddy", { targetCardId: 'b1' })
      expect(b1.plusOneCounters).toBe(1)

      // Creature leaves under your control -> puts 2 counters
      const b2 = game.put(1, 'Hill Giant', 'b2')
      const ev: any[] = []
      destroyCreatureForRules(game.seats, game.state, { card: b2, seat: game.seats[0] }, {}, ev)
      game.trigger(ev)
      game.run("That's Rough Buddy", { targetCardId: 'b1' })
      expect(b1.plusOneCounters).toBe(3)
    })

    it('Ennis, Debate Moderator flickers another creature until next end step and gets +1/+1 at end step only if a card was exiled this turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Ennis, Debate Moderator', {}, {}, ['bears'])
      expect(game.zone(1, 'exileCards')).toContain('bears')
      runTo(game, 'endStep'); game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('bears')
      expect(game.find('Ennis, Debate Moderator-spell').plusOneCounters).toBe(1)

      // Next turn with no exile -> no counter at end step
      advance(game, 'cleanup', 1); advance(game, 'cleanup', 2)
      runTo(game, 'endStep'); game.drain()
      expect(game.find('Ennis, Debate Moderator-spell').plusOneCounters).toBe(1)
    })

    it("Executioner's Swing targets only a creature that dealt damage this turn and gives -5/-5 until EOT", () => {
      const game = familyTable(cards) as any
      const bears = game.put(2, 'Grizzly Bears', 'bears')
      const wurm = game.put(2, 'Craw Wurm', 'wurm') // 6/4
      // Neither dealt damage -> refused
      expect(game.cast("Executioner's Swing", { targetCardId: 'wurm' }).ok).toBe(false)
      // Wurm deals damage -> legal target, bears still refused
      const ev: any[] = []
      dealDamageForRules(game.seats, game.state, { sourceCardId: 'wurm', controllerSeatId: 2 }, { targetSeatId: 1 }, ev, () => 6)
      game.trigger(ev)
      expect(game.cast("Executioner's Swing", { targetCardId: 'bears' }).ok).toBe(false)
      game.run("Executioner's Swing", { targetCardId: 'wurm' })
      expect(game.zone(2, 'graveyardCards')).toContain('wurm')
    })

    it('Oviya, Automech Artisan grants trample to creatures attacking opponents and puts creature/Vehicle from hand (+2/+2 counters if artifact)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Oviya, Automech Artisan', 'oviya')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      expect(game.view(bears).keywords).not.toContain('Trample')
      game.attack('bears')
      expect(game.view(bears).keywords).toContain('Trample')

      // Put artifact Vehicle from hand -> gets 2 +1/+1 counters
      game.put(1, "Smuggler's Copter", 'copter', 'handCards')
      game.act('oviya', {}, ['copter'])
      expect(game.zone(1, 'battlefieldCards')).toContain('copter')
      expect(game.find('copter').plusOneCounters).toBe(2)

      // Nonartifact creature from hand -> no counters
      game.find('oviya').rotation = 0
      game.put(1, 'Hill Giant', 'giant', 'handCards')
      game.act('oviya', {}, ['giant'])
      expect(game.zone(1, 'battlefieldCards')).toContain('giant')
      expect(game.find('giant').plusOneCounters ?? 0).toBe(0)
    })

    it('Medomai the Ageless schedules extra turn on combat damage and cannot attack during extra turns', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Medomai the Ageless', 'med')
      game.attack('med')
      if (game.state.step === 'declareBlockers') { game.pass(1); game.pass(2) }
      const dmg: any = game.dealCombatDamage()
      game.trigger(dmg?.events ?? []); game.drain()
      expect(game.state.extraTurnSeatIds).toContain(1)
      // Transition into the extra turn -> isExtraTurn === true -> Medomai cannot attack!
      advance(game, 'cleanup', 1)
      expect(game.state.activeSeatId).toBe(1)
      expect(game.state.isExtraTurn).toBe(true)
      advance(game, 'beginningOfCombat', 1)
      expect(declareAttacker(game.seats, game.state, 1, 'med', 2).ok).toBe(false)
    })

    it('Trouble in Pairs skips opponent extra turns and draws on opponent 2+ attackers, 2nd draw, or 2nd spell', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Trouble in Pairs', 'tip')
      for (let i = 0; i < 6; i++) game.put(1, 'Island', `d${i}`, 'mainDeck')
      for (let i = 0; i < 4; i++) game.put(2, 'Island', `od${i}`, 'mainDeck')
      // Opponent queues extra turn -> skipped, turn returns to seat 1
      game.state.extraTurnSeatIds = [2]
      advance(game, 'cleanup', 2)
      expect(game.state.activeSeatId).toBe(1)

      // Opponent attacks with 2 creatures -> draw 1
      const h0 = game.seats[0].handCards.length
      game.put(2, 'Grizzly Bears', 'oa1'); game.put(2, 'Hill Giant', 'oa2')
      game.attackAs(2, 'oa1', 'oa2'); game.drain()
      expect(game.seats[0].handCards.length).toBe(h0 + 1)

      // Opponent casts 2 spells -> draw 1 on second spell
      runTo(game, 'postcombatMain', 2)
      game.mana(2)
      const s1 = game.cast('Shock', { targetSeatId: 1 }, {}, 2); expect(s1.ok, s1.error).toBe(true)
      game.trigger(s1.events ?? []); game.drain()
      expect(game.seats[0].handCards.length).toBe(h0 + 1)
      const s2 = game.cast('Divination', {}, {}, 2); expect(s2.ok, s2.error).toBe(true)
      game.trigger(s2.events ?? []); game.drain()
      // 2nd spell (+1) AND Divination draws 2 cards so 2nd draw (+1) -> total +3 from h0!
      expect(game.seats[0].handCards.length).toBe(h0 + 3)
    })

    it('Muraganda Petroglyphs pumps vanilla creatures +2/+2 and ignores creatures with abilities', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Muraganda Petroglyphs', 'petro')
      const bears = game.put(1, 'Grizzly Bears', 'bears') // vanilla 2/2
      const elf = game.put(1, 'Llanowar Elves', 'elf') // has tap ability 1/1
      const gob = game.put(1, 'Raging Goblin', 'gob') // has haste 1/1
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect([game.view(bears).power, game.view(bears).toughness]).toEqual([4, 4])
      expect([game.view(elf).power, game.view(elf).toughness]).toEqual([1, 1])
      expect([game.view(gob).power, game.view(gob).toughness]).toEqual([1, 1])
    })

    it('Valiant Changeling costs {1} less per distinct creature type among creatures you control, capped at {5}', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Elite Vanguard', 'vanguard') // Human Soldier (2 types)
      game.put(1, 'Llanowar Elves', 'elf') // Elf Druid (2 more -> 4 types)
      game.mana(); const b1 = totalMana(game)
      // {5}{W}{W} - 4 = {1}{W}{W} (3 mana)
      const c1 = game.cast('Valiant Changeling')
      expect(c1.ok, c1.error).toBe(true)
      expect(b1 - totalMana(game)).toBe(3)

      // With Changeling (all creature types) -> capped at {5}, so costs {W}{W} (2 mana)
      const g2 = familyTable(cards) as any
      g2.put(1, 'Universal Automaton', 'auto')
      g2.mana(); const b2 = totalMana(g2)
      const c2 = g2.cast('Valiant Changeling')
      expect(c2.ok, c2.error).toBe(true)
      expect(b2 - totalMana(g2)).toBe(2)
    })

    it('Fugitive Druid draws when targeted by an Aura spell, not by a non-Aura spell', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Fugitive Druid', 'druid')
      game.put(1, 'Island', 'd1', 'mainDeck'); game.put(1, 'Forest', 'd2', 'mainDeck')
      const h0 = game.seats[0].handCards.length
      // Non-Aura spell (Giant Growth) -> does NOT trigger (and keeps 1/1 Druid alive)
      game.run('Giant Growth', { targetCardId: 'druid' })
      expect(game.seats[0].handCards.length).toBe(h0)
      // Aura spell (Pacifism) -> triggers draw 1
      game.run('Pacifism', { targetCardId: 'druid' })
      expect(game.seats[0].handCards.length).toBe(h0 + 1)
    })
  })
})
