// Consolidated test suite (1 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceCombatStep, advanceTurnWithCombat, declareAttacker, declareBlocker, resolveCombatDamage } from '../server/combat-rules.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { advance, pass, ready } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("a9c-must-attack-and-goad", () => {
  const NAMES = [
    'Kardur, Doomscourge', 'Maximum Carnage', 'Public Enemy', 'Trench Behemoth',
    "Silver Surfer, Galactus's Herald", "The Brothers' War", "War's Toll", 'Ekundu Cyclops',
    'Galactus, Devourer of Worlds', 'Trove of Temptation', 'Seeker of Slaanesh',
    'Blaze of Glory', 'Promise of Loyalty', 'Serene Sleuth',
    'Grizzly Bears', 'Runeclaw Bear', 'Llanowar Elves', 'Island', 'Mountain', 'Sol Ring',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function replaceState(game: any, next: any) {
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next)
  }
  function addSeat(game: any, id: number) {
    game.seats.push({
      id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 },
    })
  }
  function startDeclareAttackers(game: any, seatId = 1) {
    advance(game, 'beginningOfCombat', seatId)
    game.state.attackers = []
    game.state.blockers = []
    refreshBattlefieldRuleEffects(game.seats, game.state)
  }

  describe('A9C Kardur, Doomscourge & Maximum Carnage', () => {
    it('Kardur forces opponents creatures to attack another player until your next turn and drains when an attacking creature dies', () => {
      const game = familyTable(cards) as any
      addSeat(game, 3)
      game.put(1, 'Kardur, Doomscourge', 'kardur')
      game.put(2, 'Grizzly Bears', 'b2')
      game.trigger([{ type: 'permanent-entered', cardId: 'kardur', seatId: 1 }])
      game.drain()
      // Seat 2's turn: b2 must attack and cannot attack seat 1 while seat 3 is alive
      replaceState(game, advanceTurnWithCombat(game.seats, game.state))
      startDeclareAttackers(game, 2)
      expect((declareAttacker(game.seats, game.state, 2, 'b2', 1) as any).ok).toBe(false)
      expect((advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any).ok).toBe(false)
      expect((declareAttacker(game.seats, game.state, 2, 'b2', 3) as any).ok).toBe(true)
      // Attacking creature dies -> each opponent loses 1, seat 1 gains 1
      const life1 = game.seats[0].lifeTotal
      const life2 = game.seats[1].lifeTotal
      game.kill('b2'); game.drain()
      expect(game.seats[0].lifeTotal).toBe(life1 + 1)
      expect(game.seats[1].lifeTotal).toBe(life2 - 1)
    })

    it('Maximum Carnage chapter I forces all creatures to attack other than you, II adds RRR, III deals 5 to each opponent', () => {
      const game = familyTable(cards) as any
      addSeat(game, 3)
      game.put(2, 'Grizzly Bears', 'b2')
      game.run('Maximum Carnage')
      replaceState(game, advanceTurnWithCombat(game.seats, game.state))
      startDeclareAttackers(game, 2)
      expect((declareAttacker(game.seats, game.state, 2, 'b2', 1) as any).ok).toBe(false)
      expect((declareAttacker(game.seats, game.state, 2, 'b2', 3) as any).ok).toBe(true)

      const redBefore = game.seats[0].manaCounters.red
      game.step('draw', 1); game.drain()
      expect(game.seats[0].manaCounters.red).toBe(redBefore + 3)

      const life2 = game.seats[1].lifeTotal
      const life3 = game.seats[2].lifeTotal
      game.step('draw', 1); game.drain()
      expect(game.seats[1].lifeTotal).toBe(life2 - 5)
      expect(game.seats[2].lifeTotal).toBe(life3 - 5)
    })
  })

  describe('A9C Public Enemy, Trench Behemoth, Silver Surfer, The Brothers War', () => {
    it('Public Enemy forces creatures to attack enchanted creature controller and draws when enchanted creature dies', () => {
      const game = familyTable(cards) as any
      addSeat(game, 3)
      const aura = game.put(1, 'Public Enemy', 'pe')
      game.put(2, 'Grizzly Bears', 'target')
      aura.attachedToCardId = 'target'
      game.put(1, 'Runeclaw Bear', 'atk')
      startDeclareAttackers(game, 1)
      // Attacking seat 3 instead of seat 2 fails finalization
      expect((declareAttacker(game.seats, game.state, 1, 'atk', 3) as any).ok).toBe(true)
      expect((advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any).ok).toBe(false)
      // Attacking seat 2 succeeds
      game.state.attackers = []; game.find('atk').rotation = 0
      expect((declareAttacker(game.seats, game.state, 1, 'atk', 2) as any).ok).toBe(true)
      expect((advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any).ok).toBe(true)
      // Enchanted creature dies -> draw a card
      const handBefore = game.seats[0].handCards.length
      game.kill('target'); game.drain()
      expect(game.seats[0].handCards.length).toBe(handBefore + 1)
    })

    it('Trench Behemoth forces target opponent creature to attack during its controller next combat on landfall', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Trench Behemoth', 'trench')
      game.put(1, 'Island', 'isl')
      game.put(2, 'Grizzly Bears', 'b2')
      game.trigger([{ type: 'permanent-entered', cardId: 'isl', seatId: 1 }])
      const opt = game.offered().find((o: any) => String(o).includes('b2'))
      game.drain([opt])
      replaceState(game, advanceTurnWithCombat(game.seats, game.state))
      startDeclareAttackers(game, 2)
      expect((advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any).ok).toBe(false)
      expect((declareAttacker(game.seats, game.state, 2, 'b2', 1) as any).ok).toBe(true)
      expect((advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any).ok).toBe(true)
    })

    it('Silver Surfer searches for Galactus on ETB and forces target creature to attack damaged player until end of your next turn', () => {
      const game = familyTable(cards) as any
      addSeat(game, 3)
      game.put(1, "Silver Surfer, Galactus's Herald", 'surfer')
      game.put(1, 'Galactus, Devourer of Worlds', 'gal', 'mainDeck')
      game.put(3, 'Grizzly Bears', 'b3')
      game.trigger([{ type: 'permanent-entered', cardId: 'surfer', seatId: 1 }])
      game.drain(['yes', 'gal'])
      expect(game.zone(1, 'handCards')).toContain('gal')
      // Deal combat damage to seat 2 -> target b3 must attack seat 2
      ready(game, 'surfer')
      game.attack('surfer')
      game.dealCombatDamage()
      const opt = game.offered().find((o: any) => String(o).includes('b3'))
      game.drain(opt ? [opt] : [])
      // On seat 3's turn, b3 must attack seat 2
      game.state.activeSeatId = 3; game.state.prioritySeatId = 3
      startDeclareAttackers(game, 3)
      expect((advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any).ok).toBe(false)
      expect((declareAttacker(game.seats, game.state, 3, 'b3', 2) as any).ok).toBe(true)
      expect((advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any).ok).toBe(true)
    })

    it('The Brothers War creates tapped Powerstones (I), forces two players to attack each other (II), and deals artifact-count damage (III)', () => {
      const game = familyTable(cards) as any
      addSeat(game, 3)
      game.put(2, 'Grizzly Bears', 'b2')
      game.run("The Brothers' War")
      expect(game.tokens(1, 'Powerstone').length).toBe(2)
      expect(game.tokens(1, 'Powerstone')[0].rotation).toBe(90)

      // Chapter II: choose seat 2 and seat 3 -> seat 2's creatures must attack seat 3
      game.step('draw', 1)
      const opts = game.offered()
      const s2 = opts.find((o: any) => String(o).includes('2')) ?? '2'
      const s3 = opts.find((o: any) => String(o).includes('3')) ?? '3'
      game.drain([s2, s3])
      replaceState(game, advanceTurnWithCombat(game.seats, game.state))
      startDeclareAttackers(game, 2)
      expect((declareAttacker(game.seats, game.state, 2, 'b2', 1) as any).ok).toBe(true)
      expect((advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any).ok).toBe(false)
      game.state.attackers = []; game.find('b2').rotation = 0
      expect((declareAttacker(game.seats, game.state, 2, 'b2', 3) as any).ok).toBe(true)
      expect((advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any).ok).toBe(true)
    })
  })

  describe('A9C War Toll, Ekundu Cyclops, Galactus, Trove of Temptation, Seeker of Slaanesh', () => {
    it('War Toll forces all opponent creatures to attack if one attacks, and Ekundu Cyclops attacks if another of yours attacks', () => {
      const game = familyTable(cards) as any
      game.put(1, "War's Toll", 'toll')
      game.put(2, 'Grizzly Bears', 'b1')
      game.put(2, 'Runeclaw Bear', 'b2')
      startDeclareAttackers(game, 2)
      expect((declareAttacker(game.seats, game.state, 2, 'b1', 1) as any).ok).toBe(true)
      expect((advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any).ok).toBe(false)
      expect((declareAttacker(game.seats, game.state, 2, 'b2', 1) as any).ok).toBe(true)
      expect((advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any).ok).toBe(true)

      const game2 = familyTable(cards) as any
      game2.put(1, 'Ekundu Cyclops', 'cyc')
      game2.put(1, 'Grizzly Bears', 'bear')
      startDeclareAttackers(game2, 1)
      expect((declareAttacker(game2.seats, game2.state, 1, 'bear', 2) as any).ok).toBe(true)
      expect((advanceCombatStep(game2.seats, game2.state, getBattlefieldTriggeredAbilities) as any).ok).toBe(false)
      expect((declareAttacker(game2.seats, game2.state, 1, 'cyc', 2) as any).ok).toBe(true)
      expect((advanceCombatStep(game2.seats, game2.state, getBattlefieldTriggeredAbilities) as any).ok).toBe(true)
    })

    it('Galactus must attack opponent with most life unless you control Silver Surfer', () => {
      const game = familyTable(cards) as any
      addSeat(game, 3)
      game.seats[1].lifeTotal = 15
      game.seats[2].lifeTotal = 25
      game.put(1, 'Galactus, Devourer of Worlds', 'gal')
      startDeclareAttackers(game, 1)
      expect((declareAttacker(game.seats, game.state, 1, 'gal', 2) as any).ok).toBe(true)
      expect((advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any).ok).toBe(false)
      // Adding Silver Surfer lifts the requirement
      game.put(1, "Silver Surfer, Galactus's Herald", 'surfer')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any).ok).toBe(true)
    })

    it('Trove of Temptation and Seeker of Slaanesh require each opponent to attack with at least one creature', () => {
      for (const name of ['Trove of Temptation', 'Seeker of Slaanesh']) {
        const game = familyTable(cards) as any
        game.put(1, name, 'src')
        game.put(2, 'Grizzly Bears', 'b2')
        startDeclareAttackers(game, 2)
        expect((advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any).ok).toBe(false)
        expect((declareAttacker(game.seats, game.state, 2, 'b2', 1) as any).ok).toBe(true)
        expect((advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any).ok).toBe(true)
      }
    })
  })

  describe('A9C Blaze of Glory, Promise of Loyalty, Serene Sleuth', () => {
    it('Blaze of Glory allows and forces target defending creature to block each attacker this turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'a1')
      game.put(1, 'Runeclaw Bear', 'a2')
      game.put(2, 'Llanowar Elves', 'blk')
      // Refused during precombatMain
      expect(game.cast('Blaze of Glory', { targetCardId: 'blk' }, {}).ok).toBe(false)
      startDeclareAttackers(game, 1)
      expect((declareAttacker(game.seats, game.state, 1, 'a1', 2) as any).ok).toBe(true)
      expect((declareAttacker(game.seats, game.state, 1, 'a2', 2) as any).ok).toBe(true)
      const cast = game.cast('Blaze of Glory', { targetCardId: 'blk' }, {})
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      replaceState(game, (advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any).turnState)
      expect((declareBlocker(game.seats, game.state, 2, 'blk', 'a1') as any).ok).toBe(true)
      // Must also block a2!
      expect((advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any).ok).toBe(false)
      expect((declareBlocker(game.seats, game.state, 2, 'blk', 'a2') as any).ok).toBe(true)
      expect((advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any).ok).toBe(true)
    })

    it('Promise of Loyalty puts a vow counter on one creature per player, sacrifices the rest, and stops vow creature from attacking you', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'keep')
      game.put(2, 'Runeclaw Bear', 'sac')
      const cast = game.cast('Promise of Loyalty', {}, {})
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      game.drain(['keep'])
      expect(game.zone(2, 'battlefieldCards')).toContain('keep')
      expect(game.zone(2, 'battlefieldCards')).not.toContain('sac')
      expect(getCounterAmount(game.find('keep'), 'vow')).toBe(1)
      startDeclareAttackers(game, 2)
      expect((declareAttacker(game.seats, game.state, 2, 'keep', 1) as any).ok).toBe(false)
    })

    it('Serene Sleuth investigates on ETB and at beginning of combat for each goaded creature you control, then ungoads them', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Serene Sleuth', 'sleuth')
      const b1 = game.put(1, 'Grizzly Bears', 'b1')
      const b2 = game.put(1, 'Runeclaw Bear', 'b2')
      b1.goadedBySeatIds = [2]
      b2.goadedBySeatIds = [2]
      game.trigger([{ type: 'permanent-entered', cardId: 'sleuth', seatId: 1 }])
      game.drain()
      expect(game.tokens(1, 'Clue').length).toBe(1)
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      game.drain()
      expect(game.tokens(1, 'Clue').length).toBe(3)
      expect(b1.goadedBySeatIds).toBeUndefined()
      expect(b2.goadedBySeatIds).toBeUndefined()
    })
  })
})
