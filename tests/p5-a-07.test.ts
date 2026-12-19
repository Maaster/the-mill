// Consolidated test suite (10 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { block, toBlockers } from './support/combat-table'
import { castSpell } from '../server/rules-casting.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { playBasicLand, resolvePendingKeywordChoice, resolveTopOfStack, performStateBasedActions as __imp_performStateBasedActions_1 } from '../server/rules-engine.mjs'
import { putCardIntoGraveyard } from '../server/rules-state/graveyard-moves.mjs'
import { wasMilledThisTurn } from '../server/engine/damage-history.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { scriptedTable as a7Table } from './support/table-helpers'
import { resolveCombatDamage, declareBlocker } from '../server/combat-rules.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'

describe("a6d-remove-counters", () => {
  const NAMES = [
    'Scholar of New Horizons', 'Hopeful Initiate', 'Retribution of the Ancients',
    'Overseer of Vault 76', 'Soul Diviner',
    'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Sol Ring', 'Plains', 'Hallowed Fountain',
    'Island', 'Pacifism', 'Jace Beleren',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('A6D Scholar of New Horizons', () => {
    it('enters with a +1/+1 counter, removes any counter to fetch a Plains (nonbasic included), and offers battlefield tapped only when an opponent has more lands', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hallowed Fountain', 'fountain', 'mainDeck')
      game.put(1, 'Plains', 'plains-1', 'mainDeck')
      game.put(2, 'Plains', 'opp-land-1')
      game.put(2, 'Plains', 'opp-land-2')

      expect(game.cast('Scholar of New Horizons').ok).toBe(true)
      game.drain()
      const scholar = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Scholar of New Horizons')
      expect(scholar.plusOneCounters).toBe(1)
      scholar.enteredTurnNumber = 0
      game.state.cardsEnteredOrChangedControlThisTurn = []

      // Refuses activation without a permanent with counters.
      const blankBears = game.put(1, 'Grizzly Bears', 'blank-bears')
      expect(game.activate(scholar.id, { costPayments: [{ cardIds: [blankBears.id] }] }).ok).toBe(false)

      // Opponent has 2 lands vs your 0 -> remove +1/+1 counter from scholar, accept battlefield tapped, find Hallowed Fountain!
      const act1 = game.activate(scholar.id, { costPayments: [{ cardIds: [scholar.id] }] })
      expect(act1.ok, act1.error).toBe(true)
      expect(scholar.plusOneCounters ?? 0).toBe(0)
      game.drain(['yes', 'fountain'])
      expect(game.zone(1, 'battlefieldCards')).toContain('fountain')
      expect(game.find('fountain').rotation).toBe(90)

      // Untap scholar, put a charge counter on Sol Ring, equalize lands (opponent 2 vs you 2) -> goes straight to hand!
      scholar.rotation = 0
      const ring = game.put(1, 'Sol Ring', 'ring')
      ring.chargeCounters = 1
      game.put(1, 'Plains', 'my-land-2')
      const act2 = game.activate(scholar.id, { costPayments: [{ cardIds: ['ring'] }] })
      expect(act2.ok, act2.error).toBe(true)
      expect(ring.chargeCounters ?? 0).toBe(0)
      game.drain(['plains-1'])
      expect(game.zone(1, 'handCards')).toContain('plains-1')
    })

    it('puts the Plains into hand when opponent has more lands but you decline putting it onto the battlefield tapped', () => {
      const game = familyTable(cards) as any
      const scholar = game.put(1, 'Scholar of New Horizons', 'scholar')
      scholar.plusOneCounters = 1
      game.put(1, 'Plains', 'deck-plains', 'mainDeck')
      game.put(2, 'Plains', 'opp-land')

      const act = game.activate('scholar', { costPayments: [{ cardIds: ['scholar'] }] })
      expect(act.ok, act.error).toBe(true)
      game.drain(['no', 'deck-plains'])
      expect(game.zone(1, 'handCards')).toContain('deck-plains')
    })
  })

  describe('A6D Hopeful Initiate', () => {
    it('trains when attacking with a bigger creature, and removes two +1/+1 counters from one or two creatures to destroy an artifact or enchantment', () => {
      const game = familyTable(cards) as any
      const init = game.put(1, 'Hopeful Initiate', 'init')
      const giant = game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Sol Ring', 'opp-ring')
      game.put(2, 'Pacifism', 'opp-ench')

      // Training triggers on attack with bigger creature.
      game.attack('init', 'giant')
      game.drain()
      expect(init.plusOneCounters).toBe(1)

      // Only 1 +1/+1 counter among creatures -> cannot activate!
      game.state.step = 'postcombatMain'
      expect(game.activate('init', { targetCardId: 'opp-ring', costPayments: [{ cardIds: ['init', 'init'] }] }).ok).toBe(false)

      // Add a +1/+1 counter on giant -> split 1 from init + 1 from giant to destroy opp-ring!
      giant.plusOneCounters = 1
      const act1 = game.activate('init', { targetCardId: 'opp-ring', costPayments: [{ cardIds: ['init', 'giant'] }] })
      expect(act1.ok, act1.error).toBe(true)
      game.drain()
      expect(init.plusOneCounters ?? 0).toBe(0)
      expect(giant.plusOneCounters ?? 0).toBe(0)
      expect(game.zone(2, 'graveyardCards')).toContain('opp-ring')

      // Remove 2 +1/+1 counters from a single creature to destroy opp-ench!
      giant.plusOneCounters = 2
      const act2 = game.activate('init', { targetCardId: 'opp-ench', costPayments: [{ cardIds: ['giant', 'giant'] }] })
      expect(act2.ok, act2.error).toBe(true)
      game.drain()
      expect(giant.plusOneCounters ?? 0).toBe(0)
      expect(game.zone(2, 'graveyardCards')).toContain('opp-ench')

      // Cannot target a creature.
      giant.plusOneCounters = 2
      expect(game.activate('init', { targetCardId: 'giant', costPayments: [{ cardIds: ['giant', 'giant'] }] }).ok).toBe(false)
    })
  })

  describe('A6D Retribution of the Ancients', () => {
    it('removes X +1/+1 counters from among creatures you control to give target creature -X/-X until end of turn, and rejects insufficient counters', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Retribution of the Ancients', 'retrib')
      const c1 = game.put(1, 'Grizzly Bears', 'c1')
      const c2 = game.put(1, 'Hill Giant', 'c2')
      const victim = game.put(2, 'Craw Wurm', 'wurm') // 6/4
      c1.plusOneCounters = 2
      c2.plusOneCounters = 1

      // Cannot remove 4 counters when only 3 exist.
      expect(game.activate('retrib', { targetCardId: 'wurm', xValue: 4, costPayments: [{ cardIds: ['c1', 'c1', 'c2', 'c2'] }] }).ok).toBe(false)

      // Remove 3 counters (2 from c1, 1 from c2) -> Craw Wurm gets -3/-3 (becomes 3/1).
      const act = game.activate('retrib', { targetCardId: 'wurm', xValue: 3, costPayments: [{ cardIds: ['c1', 'c1', 'c2'] }] })
      expect(act.ok, act.error).toBe(true)
      game.drain()

      expect(c1.plusOneCounters ?? 0).toBe(0)
      expect(c2.plusOneCounters ?? 0).toBe(0)
      expect(game.view(victim).power).toBe(3)
      expect(game.view(victim).toughness).toBe(1)

      // X = 0 is legal with no counters removed.
      const act0 = game.activate('retrib', { targetCardId: 'wurm', xValue: 0, costPayments: [{ cardIds: [] }] })
      expect(act0.ok, act0.error).toBe(true)
      game.drain()
      expect(game.view(victim).power).toBe(3)
    })
  })

  describe('A6D Overseer of Vault 76', () => {
    it('adds quest counters on self or power <= 3 ally entry (not power > 3), and removes 3 quest counters from among permanents at begin combat to buff + vigilance', () => {
      const game = familyTable(cards) as any
      expect(game.cast('Overseer of Vault 76').ok).toBe(true)
      game.drain()
      const overseer = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Overseer of Vault 76')
      expect(overseer.questCounters).toBe(1)

      // Creature with power 2 enters -> quest counter (2).
      expect(game.cast('Grizzly Bears').ok).toBe(true)
      game.drain()
      expect(overseer.questCounters).toBe(2)

      // Creature with power 6 (Craw Wurm) enters -> NO quest counter (still 2).
      expect(game.cast('Craw Wurm').ok).toBe(true)
      game.drain()
      expect(overseer.questCounters).toBe(2)

      // Beginning of combat with only 2 quest counters -> nothing happens (cannot remove 3).
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      game.drain()
      expect(overseer.questCounters).toBe(2)
      expect(overseer.plusOneCounters ?? 0).toBe(0)

      // Put 2 quest counters on another permanent (Sol Ring) -> total 4 quest counters across 2 permanents -> choose which 3 to remove!
      const ring = game.put(1, 'Sol Ring', 'ring')
      ring.questCounters = 2
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      // Accept 'yes', pick overseer twice; once overseer hits 0, only ring remains so the 3rd counter is automatically taken from ring.
      game.drain(['yes', overseer.id, overseer.id])

      expect(overseer.questCounters ?? 0).toBe(0)
      expect(ring.questCounters).toBe(1)
      expect(overseer.plusOneCounters).toBe(1)
      expect(game.view(overseer).keywords).toContain('Vigilance')
      const bears = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Grizzly Bears')
      expect(bears.plusOneCounters).toBe(1)
      expect(game.view(bears).keywords).toContain('Vigilance')
    })
  })

  describe('A6D Soul Diviner', () => {
    it('removes any counter from an artifact, creature, land, or planeswalker you control to draw a card, and rejects enchantments or permanents without counters', () => {
      const game = familyTable(cards) as any
      const diviner = game.put(1, 'Soul Diviner', 'diviner')
      const ench = game.put(1, 'Pacifism', 'ench')
      ench.questCounters = 2
      const jace = game.put(1, 'Jace Beleren', 'jace')
      jace.numberCounter = 3
      const land = game.put(1, 'Plains', 'land')
      land.chargeCounters = 1

      // Rejects enchantment even with counters.
      expect(game.activate('diviner', { costPayments: [{ cardIds: ['ench'] }] }).ok).toBe(false)
      // Rejects permanent without counters.
      expect(game.activate('diviner', { costPayments: [{ cardIds: ['diviner'] }] }).ok).toBe(false)

      // Removes a loyalty counter from a planeswalker -> draws 1 card!
      const handBefore = game.seats[0].handCards.length
      const act1 = game.activate('diviner', { costPayments: [{ cardIds: ['jace'] }] })
      expect(act1.ok, act1.error).toBe(true)
      game.drain()
      expect(jace.numberCounter).toBe(2)
      expect(game.seats[0].handCards.length).toBe(handBefore + 1)

      // Removes a charge counter from a land -> draws 1 card!
      diviner.rotation = 0
      const act2 = game.activate('diviner', { costPayments: [{ cardIds: ['land'] }] })
      expect(act2.ok, act2.error).toBe(true)
      game.drain()
      expect(land.chargeCounters ?? 0).toBe(0)
      expect(game.seats[0].handCards.length).toBe(handBefore + 2)
    })
  })
})

describe("a6e-copy-spell-nonlegendary", () => {
  const NAMES = [
    'Double Major', 'Storm of Saruman', 'Iron Man, Bleeding Edge',
    'Isamaru, Hound of Konda', 'Mox Amber', 'Sol Ring', 'Lightning Bolt', 'Grizzly Bears', 'Island',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('A6E Double Major', () => {
    it('copies a legendary creature spell you control as a nonlegendary token so both survive the legend rule, and rejects noncreature or opponent creature spells', () => {
      const game = familyTable(cards) as any

      // Cannot target a noncreature spell you control.
      const bolt = game.cast('Lightning Bolt', { targetSeatId: 2 })
      expect(bolt.ok, bolt.error).toBe(true)
      const boltStackId = game.state.stack.at(-1).id
      expect(game.cast('Double Major', { stackObjectId: boltStackId }).ok).toBe(false)
      game.drain()

      // Cannot target an opponent's creature spell.
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 2
      const oppCast = game.castRaw(2, 'Grizzly Bears', 'opp-bears')
      expect(oppCast.ok, oppCast.error).toBe(true)
      const oppStackId = game.state.stack.at(-1).id
      expect(game.cast('Double Major', { stackObjectId: oppStackId }).ok).toBe(false)
      game.drain()

      // Copy your own legendary creature spell (Isamaru, Hound of Konda).
      game.state.activeSeatId = 1
      game.state.prioritySeatId = 1
      const isamaru = game.cast('Isamaru, Hound of Konda')
      expect(isamaru.ok, isamaru.error).toBe(true)
      const isamaruStackId = game.state.stack.at(-1).id
      const copyCast = game.cast('Double Major', { stackObjectId: isamaruStackId })
      expect(copyCast.ok, copyCast.error).toBe(true)
      game.drain()

      // Both Isamaru (legendary) and token copy (nonlegendary) are on battlefield and survive SBA legend rule!
      performStateBasedActions(game.seats, game.state)
      const isamarus = game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Isamaru, Hound of Konda')
      expect(isamarus).toHaveLength(2)
      const tokenCopy = isamarus.find((c: any) => c.isToken === true)
      const original = isamarus.find((c: any) => c.isToken !== true)
      expect(tokenCopy).toBeDefined()
      expect(original).toBeDefined()
      expect(game.view(tokenCopy).typeLine).not.toMatch(/\bLegendary\b/i)
      expect(game.view(original).typeLine).toMatch(/\bLegendary\b/i)
    })
  })

  describe('A6E Storm of Saruman', () => {
    it('copies your second spell each turn (not first or third) as nonlegendary, and allows choosing new targets for instant copies', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Storm of Saruman', 'storm')

      // 1st spell: does NOT trigger Storm of Saruman.
      expect(game.cast('Sol Ring').ok).toBe(true)
      game.drain()
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Sol Ring')).toHaveLength(1)

      // 2nd spell: Legendary permanent (Isamaru) -> copied as nonlegendary token; both survive legend rule!
      expect(game.cast('Isamaru, Hound of Konda').ok).toBe(true)
      game.drain()
      performStateBasedActions(game.seats, game.state)
      const isamarus = game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Isamaru, Hound of Konda')
      expect(isamarus).toHaveLength(2)
      expect(game.view(isamarus.find((c: any) => c.isToken)).typeLine).not.toMatch(/\bLegendary\b/i)

      // 3rd spell: does NOT trigger Storm of Saruman.
      expect(game.cast('Grizzly Bears').ok).toBe(true)
      game.drain()
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Grizzly Bears')).toHaveLength(1)
    })
  })

  describe('A6E Iron Man, Bleeding Edge', () => {
    it('may copy an artifact spell as nonlegendary once per turn (declining preserves the once-per-turn right), and ignores nonartifact spells', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Iron Man, Bleeding Edge', 'iron-man')

      // Nonartifact spell -> no trigger.
      expect(game.cast('Grizzly Bears').ok).toBe(true)
      game.drain()
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Grizzly Bears')).toHaveLength(1)

      // 1st artifact spell: decline copy -> only 1 Sol Ring, once-per-turn NOT consumed!
      expect(game.cast('Sol Ring').ok).toBe(true)
      game.drain(['no'])
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Sol Ring')).toHaveLength(1)

      // 2nd artifact spell (Legendary artifact Mox Amber): accept copy -> nonlegendary token + original both survive SBA!
      expect(game.cast('Mox Amber').ok).toBe(true)
      game.drain(['yes'])
      performStateBasedActions(game.seats, game.state)
      const moxes = game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Mox Amber')
      expect(moxes).toHaveLength(2)
      expect(game.view(moxes.find((c: any) => c.isToken)).typeLine).not.toMatch(/\bLegendary\b/i)

      // 3rd artifact spell same turn: already copied once this turn -> does NOT ask or copy!
      expect(game.castRaw(1, 'Sol Ring', 'sol-ring-2').ok).toBe(true)
      game.drain()
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Sol Ring')).toHaveLength(2)
    })
  })
})

describe("a6f-damage-tracking", () => {
  const NAMES = [
    'Karakyk Guardian', 'Palladia-Mors, the Ruiner', 'Grisly Sigil',
    'Grizzly Bears', 'Craw Wurm', 'Lightning Bolt', 'Shock', 'Island', 'Jace Beleren',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('A6F Karakyk Guardian & Palladia-Mors, the Ruiner', () => {
    for (const name of ['Karakyk Guardian', 'Palladia-Mors, the Ruiner']) {
      it(`${name} has hexproof before dealing damage, then loses hexproof permanently once it deals combat damage`, () => {
        const game = familyTable(cards) as any
        const dragon = game.put(1, name, 'dragon')

        // Before dealing damage: has Hexproof, opponent cannot target it with Lightning Bolt.
        expect(game.view(dragon).keywords).toContain('Hexproof')
        expect(game.castRaw(2, 'Lightning Bolt', 'opp-bolt-1', { targetCardId: 'dragon' }).ok).toBe(false)

        // Attack and deal combat damage to opponent -> loses Hexproof!
        game.attack('dragon')
        game.dealCombatDamage()
        game.drain()
        expect(game.seats[1].lifeTotal).toBe(14)
        expect(game.view(dragon).keywords).not.toContain('Hexproof')

        // Now opponent CAN target it with Lightning Bolt!
        game.state.step = 'postcombatMain'
        game.mana()
        const bolt2 = game.castRaw(2, 'Lightning Bolt', 'opp-bolt-2', { targetCardId: 'dragon' })
        expect(bolt2.ok, bolt2.error).toBe(true)
        game.drain()
        expect(dragon.damageMarked).toBe(3)
      })
    }
  })

  describe('A6F Grisly Sigil', () => {
    it('deals 1 damage and gains 1 life normally (even if dealt combat damage), and deals 3 + gains 3 if dealt noncombat damage this turn', () => {
      const game = familyTable(cards) as any
      const wurm = game.put(2, 'Craw Wurm', 'wurm') // 6/4
      game.put(1, 'Grizzly Bears', 'bears')

      // Combat damage does NOT count as noncombat damage!
      game.attack('bears')
      toBlockers(game)
      block(game, 'wurm', 'bears')
      game.dealCombatDamage()
      game.drain()
      expect(wurm.damageMarked).toBe(2)

      game.state.step = 'postcombatMain'
      const lifeBefore = game.seats[0].lifeTotal
      expect(game.cast('Grisly Sigil', { targetCardId: 'wurm' }).ok).toBe(true)
      game.drain()
      // Only 1 damage (total 3, not lethal on 6/4) and 1 life gained!
      expect(wurm.damageMarked).toBe(3)
      expect(game.seats[0].lifeTotal).toBe(lifeBefore + 1)

      // Cast a second Grisly Sigil on the SAME wurm (now it WAS dealt noncombat damage this turn by the first Grisly Sigil!) -> deals 3 damage (lethal!) and gains 3 life!
      const lifeBefore2 = game.seats[0].lifeTotal
      expect(game.castRaw(1, 'Grisly Sigil', 'sigil-2', { targetCardId: 'wurm' }).ok).toBe(true)
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('wurm')
      expect(game.seats[0].lifeTotal).toBe(lifeBefore2 + 3)
    })

    it('Casualty 1 copy deals 1 noncombat damage first so the original deals 3 damage to the same target (4 total damage + 4 life)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'sac-bears')
      const jace = game.put(2, 'Jace Beleren', 'jace')
      jace.numberCounter = 5

      const lifeBefore = game.seats[0].lifeTotal
      const cast = game.cast('Grisly Sigil', { targetCardId: 'jace' }, { casualtySacrificeCardId: 'sac-bears' })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()

      // Copy resolves first: 1 damage + 1 life; original sees noncombat damage: 3 damage + 3 life -> Jace at 1 loyalty, +4 life!
      expect(game.zone(1, 'graveyardCards')).toContain('sac-bears')
      expect(jace.numberCounter).toBe(1)
      expect(game.seats[0].lifeTotal).toBe(lifeBefore + 4)
    })
  })
})

describe("a6g-filter-modify-reduction", () => {
  const NAMES = [
    'Werewolf Pack Leader', "Aspirant's Ascent", 'Cut Down', 'Vine Gecko',
    'Grizzly Bears', 'Hill Giant', 'Burst Lightning', 'Island',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function zeroMana(seat: any) {
    for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = 0
  }

  describe('A6G Werewolf Pack Leader', () => {
    it('activates to become 5/3 with trample and loses Human (keeps Werewolf) until end of turn, and Pack tactics triggers only at total attacking power >= 6', () => {
      const game = familyTable(cards) as any
      const leader = game.put(1, 'Werewolf Pack Leader', 'leader')
      game.put(1, 'Grizzly Bears', 'bears') // 2/2

      expect(game.view(leader).typeLine).toContain('Human')
      expect(game.view(leader).typeLine).toContain('Werewolf')

      // Attack with total power 5 (3 + 2 < 6) -> Pack tactics does NOT draw.
      const handBefore1 = game.seats[0].handCards.length
      game.attack('leader', 'bears')
      game.drain()
      expect(game.seats[0].handCards.length).toBe(handBefore1)

      // Activate {3}{G}: becomes base 5/3 with Trample and isn't a Human (still a Werewolf!).
      game.state.step = 'postcombatMain'
      game.act('leader')
      const view = game.view(leader)
      expect(view.power).toBe(5)
      expect(view.toughness).toBe(3)
      expect(view.keywords).toContain('Trample')
      expect(view.typeLine).not.toContain('Human')
      expect(view.typeLine).toContain('Werewolf')

      // End turn -> reverts to 3/3 Human Werewolf without Trample.
      game.step('endStep')
      const reverted = game.view(leader)
      expect(reverted.power).toBe(3)
      expect(reverted.toughness).toBe(3)
      expect(reverted.keywords).not.toContain('Trample')
      expect(reverted.typeLine).toContain('Human')
    })

    it('draws a card on Pack tactics when attacking with total power 6 or greater', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Werewolf Pack Leader', 'leader') // 3/3
      game.put(1, 'Hill Giant', 'giant') // 3/3 -> total 6
      const handBefore = game.seats[0].handCards.length
      game.attack('leader', 'giant')
      game.drain()
      expect(game.seats[0].handCards.length).toBe(handBefore + 1)
    })
  })

  describe("A6G Aspirant's Ascent", () => {
    it('grants +1/+3, flying, and toxic 1 until end of turn so combat damage gives 1 poison counter', () => {
      const game = familyTable(cards) as any
      const bears = game.put(1, 'Grizzly Bears', 'bears')

      expect(game.cast("Aspirant's Ascent", { targetCardId: 'bears' }).ok).toBe(true)
      game.drain()

      const view = game.view(bears)
      expect(view.power).toBe(3)
      expect(view.toughness).toBe(5)
      expect(view.keywords).toContain('Flying')
      expect(view.keywords).toContain('Toxic')
      expect(view.grantedKeywordValues?.Toxic).toBe(1)

      // Deals combat damage to opponent -> opponent takes 3 damage AND gets 1 poison counter!
      game.attack('bears')
      game.dealCombatDamage()
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[1].poisonCounters).toBe(1)

      // After end of turn, buffs and toxic expire.
      game.step('endStep')
      expect(game.view(bears).keywords).not.toContain('Toxic')
      expect(game.view(bears).power).toBe(2)
    })
  })

  describe('A6G Cut Down', () => {
    it('destroys a creature with total power + toughness <= 5 and rejects a creature with total > 5 (including after counters/buffs)', () => {
      const game = familyTable(cards) as any
      const bears = game.put(2, 'Grizzly Bears', 'bears') // 2+2 = 4 <= 5
      const giant = game.put(2, 'Hill Giant', 'giant') // 3+3 = 6 > 5

      // Rejects 3/3 Hill Giant (total 6 > 5).
      expect(game.cast('Cut Down', { targetCardId: 'giant' }).ok).toBe(false)

      // Destroys 2/2 Grizzly Bears (total 4 <= 5).
      const cast = game.cast('Cut Down', { targetCardId: 'bears' })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('bears')

      // A 2/2 with a +1/+1 counter is 3/3 (total 6 > 5) -> rejected!
      const buffed = game.put(2, 'Grizzly Bears', 'buffed')
      buffed.plusOneCounters = 1
      expect(game.castRaw(1, 'Cut Down', 'cut-2', { targetCardId: 'buffed' }).ok).toBe(false)
      expect(giant.id).toBe('giant')
    })
  })

  describe('A6G Vine Gecko', () => {
    it('reduces only the first kicked spell each turn by {1} (not unkicked spells or the second kicked spell) and adds a +1/+1 counter per kicked spell', () => {
      const game = familyTable(cards) as any
      const gecko = game.put(1, 'Vine Gecko', 'gecko')

      // Unkicked Burst Lightning ({R}): no reduction, no counter on Vine Gecko.
      zeroMana(game.seats[0])
      game.seats[0].manaCounters.red = 1
      expect(game.castRaw(1, 'Burst Lightning', 'bl-unkicked', { targetSeatId: 2 }).ok).toBe(true)
      game.drain()
      expect(gecko.plusOneCounters ?? 0).toBe(0)

      // 1st kicked Burst Lightning ({R} + kicker {4} = {4}{R}, reduced by {1} to {3}{R}!).
      zeroMana(game.seats[0])
      game.seats[0].manaCounters.red = 1
      game.seats[0].manaCounters.colorless = 3
      const kicked1 = game.castRaw(1, 'Burst Lightning', 'bl-kicked-1', { targetSeatId: 2 }, { kicker: true })
      expect(kicked1.ok, kicked1.error).toBe(true)
      game.drain()
      expect(gecko.plusOneCounters).toBe(1)

      // 2nd kicked Burst Lightning same turn: NOT reduced — {3}{R} fails, {4}{R} succeeds and puts 2nd counter!
      zeroMana(game.seats[0])
      game.seats[0].manaCounters.red = 1
      game.seats[0].manaCounters.colorless = 3
      expect(game.castRaw(1, 'Burst Lightning', 'bl-kicked-2-fail', { targetSeatId: 2 }, { kicker: true }).ok).toBe(false)

      game.seats[0].manaCounters.colorless = 4
      const kicked2 = game.castRaw(1, 'Burst Lightning', 'bl-kicked-2', { targetSeatId: 2 }, { kicker: true })
      expect(kicked2.ok, kicked2.error).toBe(true)
      game.drain()
      expect(gecko.plusOneCounters).toBe(2)
    })
  })
})

describe("a6h-turn-count-and-emblem", () => {
  const NAMES = [
    'Jace Reawakened', 'Serra Avenger', 'Serra the Benevolent',
    'Grizzly Bears', 'Serra Angel', 'Hill Giant', 'Lightning Bolt', 'Vedalken Orrery', 'Island', 'Plains',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('A6H player-turn-count (Serra Avenger & Jace Reawakened)', () => {
    it('cannot be cast during your 1st, 2nd, or 3rd turns, CAN be cast on your 4th turn, and CAN be cast on an opponent turn with flash', () => {
      const game = familyTable(cards) as any

      // Turn 1, 2, 3 of seat 1 -> refused!
      for (const turn of [1, 2, 3]) {
        game.state.turnsTakenBySeatId = { 1: turn, 2: turn - 1 }
        game.state.activeSeatId = 1
        game.state.prioritySeatId = 1
        expect(game.cast('Serra Avenger').ok).toBe(false)
        expect(game.cast('Jace Reawakened').ok).toBe(false)
      }

      // During opponent's turn 1 with Vedalken Orrery (flash): allowed!
      game.put(1, 'Vedalken Orrery', 'orrery')
      game.state.turnsTakenBySeatId = { 1: 1, 2: 1 }
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 1
      const flashCast = game.cast('Serra Avenger')
      expect(flashCast.ok, flashCast.error).toBe(true)
      game.drain()
      expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Serra Avenger')).toBe(true)

      // Turn 4 of seat 1 -> allowed!
      game.state.turnsTakenBySeatId = { 1: 4, 2: 3 }
      game.state.activeSeatId = 1
      game.state.prioritySeatId = 1
      const turn4Cast = game.cast('Jace Reawakened')
      expect(turn4Cast.ok, turn4Cast.error).toBe(true)
      game.drain()
      expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Jace Reawakened')).toBe(true)
    })
  })

  describe('A6H Jace Reawakened loyalty abilities', () => {
    it('+1 loots, +1 plots a MV <= 3 nonland card castable free on a later turn, and -6 copies spells cast this turn', () => {
      const game = familyTable(cards) as any
      const jace = game.put(1, 'Jace Reawakened', 'jace')
      jace.numberCounter = 3

      // +1 (index 0): draw then discard.
      game.put(1, 'Plains', 'discard-me', 'handCards')
      const handBefore = game.seats[0].handCards.length
      game.act('jace', { index: 0 }, ['discard-me'])
      expect(jace.numberCounter).toBe(4)
      expect(game.zone(1, 'graveyardCards')).toContain('discard-me')
      expect(game.seats[0].handCards.length).toBe(handBefore)

      // +1 (index 1): plot a nonland MV <= 3 card (Grizzly Bears), not MV 4 (Hill Giant) or land (Plains).
      game.state.turnNumber += 1
      game.put(1, 'Grizzly Bears', 'plot-bears', 'handCards')
      game.put(1, 'Hill Giant', 'too-big', 'handCards')
      game.put(1, 'Plains', 'land-in-hand', 'handCards')
      const actPlot = game.activate('jace', { index: 1 })
      expect(actPlot.ok, actPlot.error).toBe(true)
      game.resolve()
      const offered = game.offered()
      expect(offered).toContain('plot-bears')
      expect(offered).not.toContain('too-big')
      expect(offered).not.toContain('land-in-hand')
      game.drain([['plot-bears']])
      expect(jace.numberCounter).toBe(5)
      expect(game.zone(1, 'exileCards')).toContain('plot-bears')

      // Cannot cast plotted card on the SAME turn, CAN cast it free on a LATER turn!
      const plottedCard = game.seats[0].exileCards.find((c: any) => c.id === 'plot-bears')
      expect(castSpell(game.seats, game.state, 1, 'plot-bears', getCardSpellDefinition(plottedCard), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' }).ok).toBe(false)
      game.state.turnNumber += 1
      for (const color of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[color] = 0
      const castPlotted = castSpell(game.seats, game.state, 1, 'plot-bears', getCardSpellDefinition(plottedCard), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' }) as any
      expect(castPlotted.ok, castPlotted.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('plot-bears')

      // -6 (index 2): copy spells you cast this turn.
      jace.numberCounter = 6
      game.act('jace', { index: 2 })
      expect(game.cast('Lightning Bolt', { targetSeatId: 2 }).ok).toBe(true)
      game.drain(['keep'])
      expect(game.seats[1].lifeTotal).toBe(14)
    })
  })

  describe('A6H Serra the Benevolent', () => {
    it('+2 pumps only flying creatures you control, -3 creates a 4/4 Angel with flying & vigilance, and -6 emblem keeps life at 1 while you control a creature even after Serra leaves', () => {
      const game = familyTable(cards) as any
      const serra = game.put(1, 'Serra the Benevolent', 'serra')
      serra.numberCounter = 4
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const angel = game.put(1, 'Serra Angel', 'angel')

      // +2: only angel (flying) gets +1/+1, bears does not.
      game.act('serra', { index: 0 })
      expect(serra.numberCounter).toBe(6)
      expect(game.view(angel).power).toBe(5)
      expect(game.view(angel).toughness).toBe(5)
      expect(game.view(bears).power).toBe(2)

      // -3 on next turn: creates 4/4 white Angel token with flying and vigilance.
      game.state.turnNumber += 1
      game.act('serra', { index: 1 })
      expect(serra.numberCounter).toBe(3)
      const angelTokens = game.tokens(1, 'Angel')
      expect(angelTokens).toHaveLength(1)
      expect(game.view(angelTokens[0]).power).toBe(4)
      expect(game.view(angelTokens[0]).toughness).toBe(4)
      expect(game.view(angelTokens[0]).keywords).toEqual(expect.arrayContaining(['Flying', 'Vigilance']))

      // -6 on next turn: emblem lasts after Serra goes to graveyard!
      game.state.turnNumber += 1
      serra.numberCounter = 6
      game.act('serra', { index: 2 })
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('serra')

      // Set seat 1 life to 2; while controlling creatures, Lightning Bolt (3 damage) reduces life to 1 (not -1)!
      game.seats[0].lifeTotal = 2
      expect(game.castRaw(2, 'Lightning Bolt', 'bolt-1', { targetSeatId: 1 }).ok).toBe(true)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(1)

      // Remove all creatures seat 1 controls -> emblem condition is now FALSE -> Lightning Bolt reduces life below 1!
      game.seats[0].battlefieldCards = []
      game.seats[0].lifeTotal = 2
      expect(game.castRaw(2, 'Lightning Bolt', 'bolt-2', { targetSeatId: 1 }).ok).toBe(true)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(-1)
    })
  })
})

describe("a6i-cost-static-restrictions", () => {
  const NAMES = [
    'Lonis, Cryptozoologist', 'Chatterfang, Squirrel General', 'Duchess, Wayward Tavernkeep',
    'Elderscale Wurm', 'The Space Family Goblinson', 'Ebon Praetor',
    'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Sol Ring', 'Lightning Bolt',
    'Armor Thrull', 'Raise the Alarm', 'Island', 'Plains', 'Forest',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('A6I Lonis, Cryptozoologist', () => {
    it('investigates when another nontoken creature enters (not itself or tokens), and sacrifices X Clues to steal a MV <= X nonland permanent from opponent top X', () => {
      const game = familyTable(cards) as any
      expect(game.cast('Lonis, Cryptozoologist').ok).toBe(true)
      game.drain()
      expect(game.tokens(1, 'Clue')).toHaveLength(0)

      // Another nontoken creature enters -> Clue #1 and #2.
      expect(game.castRaw(1, 'Grizzly Bears', 'b1').ok).toBe(true)
      game.drain()
      expect(game.castRaw(1, 'Grizzly Bears', 'b2').ok).toBe(true)
      game.drain()
      expect(game.tokens(1, 'Clue')).toHaveLength(2)

      // Token creatures entering do NOT trigger Lonis.
      expect(game.cast('Raise the Alarm').ok).toBe(true)
      game.drain()
      expect(game.tokens(1, 'Clue')).toHaveLength(2)

      // Set opponent's library top 2: Sol Ring (MV 1, eligible) and Craw Wurm (MV 6, ineligible for X=2).
      game.seats[1].mainDeck = []
      game.put(2, 'Plains', 'opp-bottom', 'mainDeck')
      game.put(2, 'Craw Wurm', 'opp-wurm', 'mainDeck')
      game.put(2, 'Sol Ring', 'opp-ring', 'mainDeck')

      const lonis = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Lonis, Cryptozoologist')
      lonis.enteredTurnNumber = 0
      game.state.cardsEnteredOrChangedControlThisTurn = []
      const clues = game.tokens(1, 'Clue')

      // Refuses X=3 when only 2 Clues exist.
      expect(game.activate(lonis.id, { targetSeatId: 2, xValue: 3, costPayments: [{ cardIds: [clues[0].id, clues[1].id] }] }).ok).toBe(false)

      // Sacrifice 2 Clues (X=2) -> only Sol Ring offered, puts it onto battlefield under seat 1's control, Craw Wurm goes to bottom!
      const act = game.activate(lonis.id, { targetSeatId: 2, xValue: 2, costPayments: [{ cardIds: [clues[0].id, clues[1].id] }] })
      expect(act.ok, act.error).toBe(true)
      game.resolve()
      expect(game.offered()).toContain('opp-ring')
      expect(game.offered()).not.toContain('opp-wurm')
      game.drain([['opp-ring']])

      expect(game.tokens(1, 'Clue')).toHaveLength(0)
      expect(game.zone(1, 'battlefieldCards')).toContain('opp-ring')
      expect(game.zone(2, 'mainDeck')).toContain('opp-wurm')
    })
  })

  describe('A6I Chatterfang, Squirrel General', () => {
    it('adds matching Squirrel tokens when tokens are created (without looping), and sacrifices X Squirrels for +X/-X', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Chatterfang, Squirrel General', 'chatter')
      const target = game.put(2, 'Hill Giant', 'giant') // 3/3

      // Raise the Alarm creates 2 Soldiers -> Chatterfang adds 2 Squirrels too!
      expect(game.cast('Raise the Alarm').ok).toBe(true)
      game.drain()
      expect(game.tokens(1, 'Soldier')).toHaveLength(2)
      const squirrels = game.tokens(1, 'Squirrel')
      expect(squirrels).toHaveLength(2)

      // Refuses sacrificing a Soldier (not a Squirrel).
      const soldiers = game.tokens(1, 'Soldier')
      expect(game.activate('chatter', { targetCardId: 'giant', xValue: 1, costPayments: [{ cardIds: [soldiers[0].id] }] }).ok).toBe(false)

      // Sacrifice 2 Squirrels (X=2) -> Hill Giant gets +2/-2 -> becomes 5/1!
      const act = game.activate('chatter', { targetCardId: 'giant', xValue: 2, costPayments: [{ cardIds: [squirrels[0].id, squirrels[1].id] }] })
      expect(act.ok, act.error).toBe(true)
      game.drain()
      expect(game.tokens(1, 'Squirrel')).toHaveLength(0)
      expect(game.view(target).power).toBe(5)
      expect(game.view(target).toughness).toBe(1)
    })
  })

  describe('A6I Duchess, Wayward Tavernkeep', () => {
    it('puts a quest counter on creatures you control that deal combat damage to a player, and removes a quest counter to create a Junk token', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Duchess, Wayward Tavernkeep', 'duchess')
      const bears = game.put(1, 'Grizzly Bears', 'bears')

      // Refuses activation when no permanent has a quest counter.
      expect(game.activate('duchess', { costPayments: [{ cardIds: ['bears'] }] }).ok).toBe(false)

      // Bears deals combat damage to opponent -> gets a quest counter!
      game.attack('bears')
      game.dealCombatDamage()
      game.drain()
      expect(bears.questCounters).toBe(1)

      // Remove the quest counter from bears -> creates a Junk token!
      game.state.step = 'postcombatMain'
      const act = game.activate('duchess', { costPayments: [{ cardIds: ['bears'] }] })
      expect(act.ok, act.error).toBe(true)
      game.drain()
      expect(bears.questCounters ?? 0).toBe(0)
      expect(game.tokens(1, 'Junk')).toHaveLength(1)
    })
  })

  describe('A6I Elderscale Wurm', () => {
    it('sets life to 7 on entry only when below 7, and keeps damage from reducing life below 7 only while at 7+ life', () => {
      const game = familyTable(cards) as any
      game.seats[0].lifeTotal = 4
      expect(game.cast('Elderscale Wurm').ok).toBe(true)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(7)

      // At 7 life, Lightning Bolt (3 damage) reduces life to 7 (no loss below 7!).
      expect(game.castRaw(2, 'Lightning Bolt', 'bolt-1', { targetSeatId: 1 }).ok).toBe(true)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(7)

      // At 9 life, Lightning Bolt (3 damage -> would be 6) reduces life to 7 instead!
      game.seats[0].lifeTotal = 9
      expect(game.castRaw(2, 'Lightning Bolt', 'bolt-2', { targetSeatId: 1 }).ok).toBe(true)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(7)

      // If life is already below 7 (e.g. 5 from life loss), static does NOT apply -> Bolt reduces life to 2!
      game.seats[0].lifeTotal = 5
      expect(game.castRaw(2, 'Lightning Bolt', 'bolt-3', { targetSeatId: 1 }).ok).toBe(true)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(2)

      // Entering when life is already 12 does NOT lower life to 7!
      game.seats[0].lifeTotal = 12
      expect(game.castRaw(1, 'Elderscale Wurm', 'wurm-2').ok).toBe(true)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(12)
    })
  })

  describe('A6I The Space Family Goblinson', () => {
    it('gains a +1/+1 counter per die rolled and gains trample once 3 or more dice have been rolled this turn', () => {
      const game = familyTable(cards) as any
      const goblinson = game.put(1, 'The Space Family Goblinson', 'goblinson')
      expect(game.view(goblinson).keywords).not.toContain('Trample')

      // Roll 2 dice at once -> triggers twice (+2/+2 counters), still < 3 dice so no trample yet!
      game.trigger([{ type: 'dice-rolled', seatId: 1, dieSides: 6, results: [2, 5], result: 7 }])
      game.drain()
      expect(goblinson.plusOneCounters).toBe(2)
      expect(game.view(goblinson).keywords).not.toContain('Trample')

      // Opponent rolling a die does NOT count for you.
      game.trigger([{ type: 'dice-rolled', seatId: 2, dieSides: 6, results: [4], result: 4 }])
      game.drain()
      expect(goblinson.plusOneCounters).toBe(2)
      expect(game.view(goblinson).keywords).not.toContain('Trample')

      // Roll 3rd die -> 3rd +1/+1 counter AND gains Trample!
      game.trigger([{ type: 'dice-rolled', seatId: 1, dieSides: 6, results: [3], result: 3 }])
      game.drain()
      expect(goblinson.plusOneCounters).toBe(3)
      expect(game.view(goblinson).keywords).toContain('Trample')
    })
  })

  describe('A6I Ebon Praetor', () => {
    it('gets -2/-2 counters on upkeep, sacrifices a creature once per upkeep to remove one (and adds +1/+0 if Thrull), and rejects outside your upkeep or twice per turn', () => {
      const game = familyTable(cards) as any
      const praetor = game.put(1, 'Ebon Praetor', 'praetor') // 5/5
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Armor Thrull', 'thrull')

      // Upkeep trigger puts a -2/-2 counter -> becomes 3/3!
      game.state.step = 'upkeep'
      game.trigger([{ type: 'upkeep-begins', seatId: 1, cardId: 'praetor' }])
      game.drain()
      expect(praetor.minusTwoCounters).toBe(1)
      expect(game.view(praetor).power).toBe(3)
      expect(game.view(praetor).toughness).toBe(3)

      // Refuses activation outside upkeep (precombatMain) or during opponent's upkeep!
      game.state.step = 'precombatMain'
      expect(game.activate('praetor', { costPayments: [{ cardIds: ['thrull'] }] }).ok).toBe(false)
      game.state.step = 'upkeep'
      game.state.activeSeatId = 2
      expect(game.activate('praetor', { costPayments: [{ cardIds: ['thrull'] }] }).ok).toBe(false)

      // Activate during your upkeep sacrificing a Thrull -> removes -2/-2 counter AND adds +1/+0 counter (becomes 6/5)!
      game.state.activeSeatId = 1
      const act1 = game.activate('praetor', { costPayments: [{ cardIds: ['thrull'] }] })
      expect(act1.ok, act1.error).toBe(true)
      game.drain()
      expect(praetor.minusTwoCounters ?? 0).toBe(0)
      expect(praetor.plusOneZeroCounters).toBe(1)
      expect(game.view(praetor).power).toBe(6)
      expect(game.view(praetor).toughness).toBe(5)

      // Cannot activate a second time in the same upkeep!
      expect(game.activate('praetor', { costPayments: [{ cardIds: ['bears'] }] }).ok).toBe(false)

      // Next turn's upkeep: another -2/-2 counter, sacrifice non-Thrull (bears) -> removes -2/-2 counter, NO +1/+0 counter!
      game.state.turnNumber += 1
      praetor.minusTwoCounters = 1
      const act2 = game.activate('praetor', { costPayments: [{ cardIds: ['bears'] }] })
      expect(act2.ok, act2.error).toBe(true)
      game.drain()
      expect(praetor.minusTwoCounters ?? 0).toBe(0)
      expect(praetor.plusOneZeroCounters).toBe(1)
    })
  })
})

describe("a7a-graveyard-cast", () => {
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([
      'Vision, Spectral Synthezoid', 'Raul, Trouble Shooter', 'Arcade Gannon', 'Kagha, Shadow Archdruid', "Rona, Sheoldred's Faithful",
      'Divination', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Lightning Bolt', 'Sol Ring', 'Ornithopter', 'Steel Overseer',
      'Raging Goblin', 'Mind Stone', 'Llanowar Elves', 'Glimpse the Unthinkable',
    ])
  })

  const empty = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

  describe('A7A graveyard casts and milled-this-turn', () => {
    it('Vision: once on your turn casts a noncreature or Robot spell from hand free; a non-Robot creature is not free', () => {
      const game = a7Table(cards)
      game.seats[0].battlefieldCards.push(game.copy('Vision, Spectral Synthezoid', 'vis'))
      const bears = game.copy('Grizzly Bears', 'bears')
      const div = game.copy('Divination', 'div')
      const div2 = game.copy('Divination', 'div2')
      const robot = game.copy('Steel Overseer', 'robot') // Artifact Creature — Construct (not a Robot)
      game.seats[0].handCards.push(bears, div, div2, robot)
      game.seats[0].manaCounters = { ...empty }
      expect(game.cast(1, bears).ok).toBe(false)
      expect(game.cast(1, robot).ok).toBe(false)
      const ok = game.cast(1, div)
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      expect(game.seats[0].handCards.length).toBe(5)
      // Once each turn.
      expect(game.cast(1, div2).ok).toBe(false)
    })

    it('Vision: a Robot creature spell is free; not on an opponent\'s turn', () => {
      const game = a7Table(cards)
      game.seats[0].battlefieldCards.push(game.copy('Vision, Spectral Synthezoid', 'vis'))
      const robot = { ...game.copy('Grizzly Bears', 'robot'), type_line: 'Creature — Robot' }
      game.seats[0].handCards.push(robot)
      game.seats[0].manaCounters = { ...empty }
      game.state.activeSeatId = 2
      game.state.step = 'precombatMain'
      expect(game.cast(1, robot).ok).toBe(false)
      game.state.activeSeatId = 1
      const ok = game.cast(1, robot)
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      expect(game.where('robot')).toBe('1:battlefieldCards')
    })

    it('Raul: {T} mills each player; casts one milled spell from your graveyard once each turn, not a card put there otherwise', () => {
      const game = a7Table(cards)
      game.seats[0].battlefieldCards.push(game.copy('Raul, Trouble Shooter', 'raul'))
      const bolt = game.copy('Lightning Bolt', 'bolt')
      const discarded = game.copy('Lightning Bolt', 'bolt-discarded')
      game.seats[0].mainDeck.push(bolt)
      game.seats[1].mainDeck.push(game.copy('Lightning Bolt', 'opp-bolt', 2))
      putCardIntoGraveyard(game.seats[0], discarded, { from: 'hand', seats: game.seats, turnState: game.state })
      const act = game.activate(1, 'raul')
      expect(act.ok, act.error).toBe(true)
      game.resolveAll()
      expect(game.where('bolt')).toBe('1:graveyardCards')
      expect(game.where('opp-bolt')).toBe('2:graveyardCards')
      expect(wasMilledThisTurn(game.state, 'bolt')).toBe(true)
      // A card in the graveyard that wasn't milled: refused.
      expect(game.cast(1, discarded, { targetSeatId: 2 }, { sourceZone: 'graveyardPermission' }).ok).toBe(false)
      // An opponent's milled card is not in your graveyard: refused.
      expect(game.cast(1, game.find('opp-bolt'), { targetSeatId: 2 }, { sourceZone: 'graveyardPermission' }).ok).toBe(false)
      const ok = game.cast(1, bolt, { targetSeatId: 2 }, { sourceZone: 'graveyardPermission' })
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      expect(game.seats[1].lifeTotal).toBe(17)
      // The milled list is for this turn only.
      game.state.turnNumber = 3
      expect(wasMilledThisTurn(game.state, 'bolt')).toBe(false)
    })

    it('Raul: once each turn', () => {
      const game = a7Table(cards)
      game.seats[0].battlefieldCards.push(game.copy('Raul, Trouble Shooter', 'raul'))
      game.seats[0].mainDeck.push(game.copy('Lightning Bolt', 'b2'), game.copy('Lightning Bolt', 'b1'))
      game.activate(1, 'raul')
      game.resolveAll()
      game.seats[0].battlefieldCards.find((c: any) => c.id === 'raul').rotation = 0
      game.seats[0].battlefieldCards.find((c: any) => c.id === 'raul').tapped = false
      game.activate(1, 'raul')
      game.resolveAll()
      expect(game.cast(1, game.find('b1'), { targetSeatId: 2 }, { sourceZone: 'graveyardPermission' }).ok).toBe(true)
      game.resolveAll()
      expect(game.cast(1, game.find('b2'), { targetSeatId: 2 }, { sourceZone: 'graveyardPermission' }).ok).toBe(false)
    })

    it('Arcade Gannon: {T} loots and adds a quest counter; casts an artifact or Human with MV <= quest counters from the graveyard', () => {
      const game = a7Table(cards)
      const gannon = game.copy('Arcade Gannon', 'gannon')
      game.seats[0].battlefieldCards.push(gannon)
      const ring = game.copy('Sol Ring', 'ring') // artifact MV 1
      const stone = game.copy('Mind Stone', 'stone') // artifact MV 2
      const bears = game.copy('Grizzly Bears', 'bears') // Bear MV 2 (not Human)
      game.seats[0].graveyardCards.push(ring, stone, bears)
      // No quest counters: MV 1 is too big.
      expect(game.cast(1, ring, {}, { sourceZone: 'graveyardPermission' }).ok).toBe(false)
      const act = game.activate(1, 'gannon')
      expect(act.ok, act.error).toBe(true)
      game.resolveAll()
      expect(getCounterAmount(gannon, 'quest')).toBe(1)
      expect(game.seats[0].graveyardCards.length).toBe(4) // the looted discard
      // A second activation makes two quest counters.
      gannon.tapped = false
      gannon.rotation = 0
      expect(game.activate(1, 'gannon').ok).toBe(true)
      game.resolveAll()
      expect(getCounterAmount(gannon, 'quest')).toBe(2)
      expect(game.cast(1, bears, {}, { sourceZone: 'graveyardPermission' }).ok).toBe(false)
      const ok = game.cast(1, stone, {}, { sourceZone: 'graveyardPermission' })
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      expect(game.where('stone')).toBe('1:battlefieldCards')
      // Once each turn.
      expect(game.cast(1, ring, {}, { sourceZone: 'graveyardPermission' }).ok).toBe(false)
    })

    it('Kagha: attacking gains deathtouch and mills two; plays a land or casts a permanent put there from the library this turn, once', () => {
      const game = a7Table(cards)
      const kagha = game.copy('Kagha, Shadow Archdruid', 'kagha')
      game.seats[0].battlefieldCards.push(kagha)
      game.seats[0].mainDeck.push(game.copy('Forest', 'forest'), game.copy('Grizzly Bears', 'bears'))
      const handBears = game.copy('Grizzly Bears', 'old-bears')
      putCardIntoGraveyard(game.seats[0], handBears, { from: 'hand', seats: game.seats, turnState: game.state })
      game.attack('kagha')
      game.resolveAll()
      expect(game.chars(kagha).keywords).toContain('Deathtouch')
      expect(game.where('bears')).toBe('1:graveyardCards')
      expect(game.where('forest')).toBe('1:graveyardCards')
      game.state.step = 'postcombatMain'
      game.state.attackers = []
      // A card discarded this turn: refused.
      expect(game.cast(1, handBears, {}, { sourceZone: 'graveyardPermission' }).ok).toBe(false)
      const ok = game.cast(1, game.find('bears'), {}, { sourceZone: 'graveyardPermission' })
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      expect(game.where('bears')).toBe('1:battlefieldCards')
      // The land shares the once-each-turn permission.
      expect(playBasicLand(game.seats, game.state, 1, 'forest', { sourceZone: 'graveyard' }).ok).toBe(false)
    })

    it('Kagha: plays the milled land', () => {
      const game = a7Table(cards)
      game.seats[0].battlefieldCards.push(game.copy('Kagha, Shadow Archdruid', 'kagha'))
      game.seats[0].mainDeck.push(game.copy('Forest', 'forest'), game.copy('Grizzly Bears', 'bears'))
      game.attack('kagha')
      game.resolveAll()
      game.state.step = 'postcombatMain'
      game.state.attackers = []
      const played: any = playBasicLand(game.seats, game.state, 1, 'forest', { sourceZone: 'graveyard' })
      expect(played.ok, played.error).toBe(true)
      expect(game.where('forest')).toBe('1:battlefieldCards')
    })

    it("Rona: an instant or sorcery cast drains each opponent 1; casts itself from the graveyard by discarding two cards", () => {
      const game = a7Table(cards)
      const rona = game.copy("Rona, Sheoldred's Faithful", 'rona')
      game.seats[0].battlefieldCards.push(rona)
      const div = game.copy('Divination', 'div')
      game.seats[0].handCards.push(div)
      expect(game.cast(1, div).ok).toBe(true)
      game.resolveAll()
      expect(game.seats[1].lifeTotal).toBe(19)
      // A creature spell doesn't trigger it.
      const bears = game.copy('Grizzly Bears', 'bears')
      game.seats[0].handCards.push(bears)
      expect(game.cast(1, bears).ok).toBe(true)
      game.resolveAll()
      expect(game.seats[1].lifeTotal).toBe(19)
      // From the graveyard: two discards are required.
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((c: any) => c.id !== 'rona')
      game.seats[0].graveyardCards.push(rona)
      game.seats[0].handCards = [game.copy('Island', 'h1'), game.copy('Island', 'h2')]
      expect(game.cast(1, rona, {}, { sourceZone: 'graveyard', costs: { payments: [{ cardIds: ['h1'] }] } }).ok).toBe(false)
      const ok = game.cast(1, rona, {}, { sourceZone: 'graveyard', costs: { payments: [{ cardIds: ['h1', 'h2'] }] } })
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      expect(game.where('rona')).toBe('1:battlefieldCards')
      expect(game.seats[0].handCards.length).toBe(0)
      expect(game.seats[0].manaCounters.black).toBe(9 - 2)
    })
  })
})

describe("a7b-graveyard-cast", () => {
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([
      'Bilbo, Thief in the Night', 'Blood Operative', 'Squee, Dubious Monarch', 'Quilled Greatwurm',
      'Divination', 'Grizzly Bears', 'Island', 'Lightning Bolt', 'Sol Ring', 'Mind Stone', 'Consider', 'Hill Giant',
    ])
  })

  // Run until a cast offer is pending (answering other decisions with the first option).
  function untilCastOffer(game: any) {
    for (let guard = 0; guard < 20 && game.state.pendingKeywordChoice?.decision?.type !== 'castOffer'; guard += 1) {
      if (game.state.pendingKeywordChoice) {
        const p = game.state.pendingKeywordChoice
        const r: any = resolvePendingKeywordChoice(game.seats, game.state, p.chooserSeatId, { value: (p.decision ?? p).options?.[0]?.value }, getBattlefieldTriggeredAbilities)
        if (!r.ok) throw new Error(r.error)
      } else if (game.state.stack.length) {
        const r: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
        if (!r.ok) throw new Error(r.error)
      } else break
    }
    return game.state.pendingKeywordChoice?.decision
  }

  describe('A7B graveyard casts', () => {
    it('Bilbo: attacking offers an instant or sorcery from the graveyard, exiled after it resolves; costs {1} less (not from hand)', () => {
      const game = a7Table(cards)
      game.seats[0].battlefieldCards.push(game.copy('Bilbo, Thief in the Night', 'bilbo'))
      const div = game.copy('Divination', 'div')
      const bears = game.copy('Grizzly Bears', 'bears')
      game.seats[0].graveyardCards.push(div, bears)
      game.attack('bilbo')
      const offer = untilCastOffer(game)
      expect(offer?.type).toBe('castOffer')
      expect(offer.options.map((o: any) => o.id ?? o.cardId)).not.toContain('bears')
      // {2}{U} less {1}: {1}{U}.
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 }
      expect(game.cast(1, div, {}, { sourceZone: 'effect' }).ok).toBe(false)
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 1 }
      const ok = game.cast(1, div, {}, { sourceZone: 'effect' })
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      expect(game.where('div')).toBe('1:exileCards')
      expect(game.seats[0].handCards.length).toBe(2)
    })

    it('Bilbo: declining the instant offers an artifact, which is not exiled; a hand spell is not reduced', () => {
      const game = a7Table(cards)
      game.seats[0].battlefieldCards.push(game.copy('Bilbo, Thief in the Night', 'bilbo'))
      const bolt = game.copy('Lightning Bolt', 'bolt')
      const stone = game.copy('Mind Stone', 'stone')
      game.seats[0].graveyardCards.push(bolt, stone)
      game.attack('bilbo')
      expect(untilCastOffer(game)?.options.map((o: any) => o.id)).toEqual(['bolt'])
      const p = game.state.pendingKeywordChoice
      const declined: any = resolvePendingKeywordChoice(game.seats, game.state, p.chooserSeatId, { value: 'decline' }, getBattlefieldTriggeredAbilities)
      expect(declined.ok, declined.error).toBe(true)
      expect(untilCastOffer(game)?.options.map((o: any) => o.id)).toEqual(['stone'])
      // Mind Stone {2} less {1}.
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 }
      const ok = game.cast(1, stone, {}, { sourceZone: 'effect' })
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      expect(game.where('stone')).toBe('1:battlefieldCards')
      expect(game.where('bolt')).toBe('1:graveyardCards')
      // From the hand: full cost.
      game.state.step = 'postcombatMain'
      game.state.attackers = []
      const hand = game.copy('Mind Stone', 'stone2')
      game.seats[0].handCards.push(hand)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 }
      expect(game.cast(1, hand).ok).toBe(false)
    })

    it('Blood Operative: enters and may exile a graveyard card; surveilling while it is in your graveyard returns it for 3 life', () => {
      const game = a7Table(cards)
      const op = game.copy('Blood Operative', 'op')
      const target = game.copy('Grizzly Bears', 'gy-bears', 2)
      game.seats[1].graveyardCards.push(target)
      game.seats[0].handCards.push(op)
      expect(game.cast(1, op).ok).toBe(true)
      game.resolveAll((d) => d.type === 'yesNo' ? { value: 'yes' } : undefined)
      // The trigger targets; answer the may with yes.
      expect(game.where('op')).toBe('1:battlefieldCards')
      // Move it to the graveyard and surveil.
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((c: any) => c.id !== 'op')
      game.seats[0].graveyardCards.push(op)
      const consider = game.copy('Consider', 'consider')
      game.seats[0].handCards.push(consider)
      expect(game.cast(1, consider).ok).toBe(true)
      game.resolveAll((d) => {
        if (d.type === 'yesNo') return { value: 'yes' }
        return undefined
      })
      expect(game.where('op')).toBe('1:handCards')
      expect(game.seats[0].lifeTotal).toBe(17)
    })

    it('Blood Operative: the enter trigger exiles the targeted graveyard card', () => {
      const game = a7Table(cards)
      const op = game.copy('Blood Operative', 'op')
      game.seats[1].graveyardCards.push(game.copy('Grizzly Bears', 'gy-bears', 2))
      game.seats[0].handCards.push(op)
      expect(game.cast(1, op).ok).toBe(true)
      let sawTarget = false
      for (let guard = 0; guard < 20 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
        const p = game.state.pendingKeywordChoice
        if (p) {
          const d = p.decision ?? p
          const opts = d.options ?? []
          const pick = opts.find((o: any) => (o.cardId ?? o.id ?? o.value) === 'gy-bears') ?? opts.find((o: any) => o.value === 'yes') ?? opts[0]
          if (pick && (pick.cardId ?? pick.id) === 'gy-bears') sawTarget = true
          const answer = d.type === 'yesNo' ? { value: 'yes' } : d.type === 'chooseObjects' ? { cardIds: ['gy-bears'] } : { value: pick?.value ?? pick?.cardId ?? pick?.id }
          const r: any = resolvePendingKeywordChoice(game.seats, game.state, p.chooserSeatId, answer, getBattlefieldTriggeredAbilities)
          expect(r.ok, r.error).toBe(true)
        } else {
          const r: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
          expect(r.ok, r.error).toBe(true)
        }
      }
      expect(game.where('gy-bears')).toBe('2:exileCards')
    })

    it('Blood Operative: no return when it is not in the graveyard, or when declining', () => {
      const game = a7Table(cards)
      const op = game.copy('Blood Operative', 'op')
      game.seats[0].battlefieldCards.push(op)
      game.seats[0].handCards.push(game.copy('Consider', 'c1'))
      expect(game.cast(1, game.find('c1')).ok).toBe(true)
      game.resolveAll((d) => d.type === 'yesNo' ? { value: 'yes' } : undefined)
      expect(game.where('op')).toBe('1:battlefieldCards')
      expect(game.seats[0].lifeTotal).toBe(20)
      game.seats[0].battlefieldCards = []
      game.seats[0].graveyardCards.push(op)
      game.seats[0].handCards.push(game.copy('Consider', 'c2'))
      expect(game.cast(1, game.find('c2')).ok).toBe(true)
      game.resolveAll()
      expect(game.where('op')).toBe('1:graveyardCards')
      expect(game.seats[0].lifeTotal).toBe(20)
    })

    it('Squee, Dubious Monarch: attacking makes a tapped attacking Goblin; casts from the graveyard for {3}{R} and four other exiled cards', () => {
      const game = a7Table(cards)
      const squee = game.copy('Squee, Dubious Monarch', 'squee')
      game.seats[0].battlefieldCards.push(squee)
      game.attack('squee')
      game.resolveAll()
      const goblin = game.seats[0].battlefieldCards.find((c: any) => c.id !== 'squee')
      expect(goblin?.name).toBe('Goblin')
      expect(game.state.attackers.some((a: any) => (a.cardId ?? a.attackerCardId ?? a.id) === goblin.id)).toBe(true)
      // From the graveyard.
      game.state.step = 'postcombatMain'
      game.state.attackers = []
      game.seats[0].battlefieldCards = []
      game.seats[0].graveyardCards.push(squee, ...[1, 2, 3, 4].map((i) => game.copy('Island', `g${i}`)))
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 3 }
      expect(game.cast(1, squee, {}, { sourceZone: 'graveyard', costs: { payments: [{ cardIds: ['g1', 'g2', 'g3'] }] } }).ok).toBe(false)
      const ok = game.cast(1, squee, {}, { sourceZone: 'graveyard', costs: { payments: [{ cardIds: ['g1', 'g2', 'g3', 'g4'] }] } })
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      expect(game.where('squee')).toBe('1:battlefieldCards')
      expect(game.seats[0].exileCards.length).toBe(4)
      expect(game.seats[0].manaCounters.red).toBe(0)
      expect(game.seats[0].manaCounters.colorless).toBe(0)
    })

    it('Squee, Dubious Monarch: Squee itself cannot pay for its graveyard cast', () => {
      const game = a7Table(cards)
      const squee = game.copy('Squee, Dubious Monarch', 'squee')
      game.seats[0].graveyardCards.push(squee, ...[1, 2, 3].map((i) => game.copy('Island', `g${i}`)))
      expect(game.cast(1, squee, {}, { sourceZone: 'graveyard', costs: { payments: [{ cardIds: ['g1', 'g2', 'g3', 'squee'] }] } }).ok).toBe(false)
    })

    it('Quilled Greatwurm: combat damage on your turn puts that many counters on the creature; casts from the graveyard removing six counters', () => {
      const game = a7Table(cards)
      const wurm = game.copy('Quilled Greatwurm', 'wurm')
      const bears = game.copy('Grizzly Bears', 'bears')
      game.seats[0].battlefieldCards.push(wurm, bears)
      game.attack('wurm', 'bears')
      game.resolveAll()
      game.state.step = 'combatDamage'
      const dmg: any = resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(dmg.ok, dmg.error).toBe(true)
      if (dmg.turnState) Object.assign(game.state, dmg.turnState)
      game.resolveAll()
      expect(getCounterAmount(wurm, '+1/+1')).toBe(7)
      expect(getCounterAmount(bears, '+1/+1')).toBe(2)
      expect(game.seats[1].lifeTotal).toBe(11)
      // A second Greatwurm from the graveyard: six counters from among creatures you control.
      const second = game.copy('Quilled Greatwurm', 'wurm2')
      game.seats[0].graveyardCards.push(second)
      game.state.step = 'postcombatMain'
      game.state.attackers = []
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 2, colorless: 4 }
      expect(game.cast(1, second, {}, { sourceZone: 'graveyard' }).ok).toBe(false)
      const ok = game.cast(1, second, {}, { sourceZone: 'graveyard', costs: { payments: [{ cardIds: ['wurm', 'wurm', 'wurm', 'wurm', 'bears', 'bears'] }] } })
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      expect(game.where('wurm2')).toBe('1:battlefieldCards')
      expect(getCounterAmount(wurm, '+1/+1')).toBe(3)
      expect(getCounterAmount(bears, '+1/+1')).toBe(0)
    })
  })
})

describe("a7c-graveyard-cast", () => {
  const performStateBasedActions = __imp_performStateBasedActions_1
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([
      'Tale of Momo', 'Zask, Skittering Swarmlord', 'Dragon Man, Reformed Robot', 'Leonardo, Sewer Samurai',
      'Grizzly Bears', 'Island', 'Forest', 'Lightning Bolt', 'Sol Ring', 'Mind Stone', 'Hill Giant', 'Llanowar Elves', 'Divination',
      'Ondu Cleric', 'Giant Growth', 'Memnite', 'Thran Dynamo', 'Gingerbrute',
    ])
  })

  const empty = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const insect = (game: any, id: string, extra: any = {}) => ({ ...game.copy('Grizzly Bears', id), type_line: 'Creature — Insect', ...extra })

  describe('A7C graveyard casts', () => {
    it('Tale of Momo: costs {2} less after a creature left the battlefield under your control; finds an Ally in the graveyard', () => {
      const game = a7Table(cards)
      const tale = game.copy('Tale of Momo', 'tale')
      const ally = game.copy('Ondu Cleric', 'ally') // Creature — Kor Cleric Ally
      game.seats[0].graveyardCards.push(ally, game.copy('Grizzly Bears', 'gy-bears'))
      game.seats[0].handCards.push(tale)
      game.seats[0].manaCounters = { ...empty, white: 1 }
      expect(game.cast(1, tale).ok).toBe(false)
      // An opponent's creature leaving doesn't count.
      const theirs = game.copy('Grizzly Bears', 'their-bears', 2)
      game.seats[1].battlefieldCards.push(theirs)
      const bolt = game.copy('Lightning Bolt', 'bolt')
      game.seats[0].handCards.push(bolt)
      game.seats[0].manaCounters = { ...empty, red: 1, white: 1 }
      expect(game.cast(1, bolt, { targetCardId: 'their-bears' }).ok).toBe(true)
      game.resolveAll()
      performStateBasedActions(game.seats, game.state)
      expect(game.cast(1, tale).ok).toBe(false)
      // Your creature dies: {W} is enough.
      const mine = game.copy('Grizzly Bears', 'my-bears')
      game.seats[0].battlefieldCards.push(mine)
      const bolt2 = game.copy('Lightning Bolt', 'bolt2', 2)
      game.seats[1].handCards.push(bolt2)
      game.seats[1].manaCounters = { ...empty, red: 1 }
      expect(game.cast(2, bolt2, { targetCardId: 'my-bears' }).ok).toBe(true)
      game.resolveAll()
      performStateBasedActions(game.seats, game.state)
      expect(game.where('my-bears')).toBe('1:graveyardCards')
      const ok = game.cast(1, tale)
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll((d) => d.type === 'chooseObjects' ? { cardIds: ['ally'] } : undefined)
      expect(game.where('ally')).toBe('1:handCards')
      expect(game.where('gy-bears')).toBe('1:graveyardCards')
    })

    it('Tale of Momo: searches the library when no graveyard card is chosen', () => {
      const game = a7Table(cards)
      const tale = game.copy('Tale of Momo', 'tale')
      game.seats[0].mainDeck.push(game.copy('Ondu Cleric', 'lib-ally'))
      game.seats[0].handCards.push(tale)
      expect(game.cast(1, tale).ok).toBe(true)
      let candidates: string[] = []
      game.resolveAll((d) => {
        if (d.type === 'chooseObjects') return { cardIds: [] }
        if (d.type === 'librarySearch') { candidates = d.candidateCardIds; return { cardId: 'lib-ally' } }
        return undefined
      })
      expect(candidates).toContain('lib-ally')
      expect(candidates).not.toContain('deck-1-0')
      expect(game.where('lib-ally')).toBe('1:handCards')
    })

    it('Zask: plays lands and casts any number of Insect spells from the graveyard; not other creatures', () => {
      const game = a7Table(cards)
      game.seats[0].battlefieldCards.push(game.copy('Zask, Skittering Swarmlord', 'zask'))
      const i1 = insect(game, 'i1')
      const i2 = insect(game, 'i2')
      const bears = game.copy('Grizzly Bears', 'bears')
      game.seats[0].graveyardCards.push(i1, i2, bears, game.copy('Forest', 'forest'))
      expect(game.cast(1, bears, {}, { sourceZone: 'graveyardPermission' }).ok).toBe(false)
      for (const id of ['i1', 'i2']) {
        const ok = game.cast(1, game.find(id), {}, { sourceZone: 'graveyardPermission' })
        expect(ok.ok, ok.error).toBe(true)
        game.resolveAll()
        expect(game.where(id)).toBe('1:battlefieldCards')
      }
      const played: any = playBasicLand(game.seats, game.state, 1, 'forest', { sourceZone: 'graveyard' })
      expect(played.ok, played.error).toBe(true)
    })

    it('Zask: another Insect dying goes to the bottom of its library, then you mill two; the pump targets an Insect', () => {
      const game = a7Table(cards)
      const zask = game.copy('Zask, Skittering Swarmlord', 'zask')
      const bug = insect(game, 'bug')
      const bears = game.copy('Grizzly Bears', 'bears')
      game.seats[0].battlefieldCards.push(zask, bug, bears)
      game.seats[1].handCards.push(game.copy('Lightning Bolt', 'b1', 2), game.copy('Lightning Bolt', 'b2', 2))
      expect(game.cast(2, game.find('b1'), { targetCardId: 'bug' }).ok).toBe(true)
      game.resolveAll()
      performStateBasedActions(game.seats, game.state)
      game.resolveAll()
      expect(game.seats[0].mainDeck[0].id).toBe('bug')
      expect(game.seats[0].graveyardCards.map((c: any) => c.id).sort()).toEqual(['deck-1-6', 'deck-1-7'])
      // A non-Insect: no trigger.
      expect(game.cast(2, game.find('b2'), { targetCardId: 'bears' }).ok).toBe(true)
      game.resolveAll()
      performStateBasedActions(game.seats, game.state)
      game.resolveAll()
      expect(game.where('bears')).toBe('1:graveyardCards')
      expect(game.seats[0].graveyardCards.length).toBe(3)
      // {1}{B/G}: Zask (an Insect) gets +1/+0 and deathtouch; paid with {1}{B}.
      game.seats[0].manaCounters = { ...empty, black: 1, colorless: 1 }
      const act = game.activate(1, 'zask', 0, 'zask', undefined, ['black'])
      expect(act.ok, act.error).toBe(true)
      game.resolveAll()
      expect(game.chars(zask).power).toBe(6)
      expect(game.chars(zask).keywords).toContain('Deathtouch')
      expect(game.seats[0].manaCounters).toMatchObject(empty)
    })

    it('Zask: the pump refuses a non-Insect target', () => {
      const game = a7Table(cards)
      game.seats[0].battlefieldCards.push(game.copy('Zask, Skittering Swarmlord', 'zask'), game.copy('Grizzly Bears', 'bears'))
      game.seats[0].manaCounters = { ...empty, green: 1, colorless: 1 }
      expect(game.activate(1, 'zask', 0, 'bears', undefined, ['green']).ok).toBe(false)
      expect(game.activate(1, 'zask', 0, 'zask', undefined, ['green']).ok).toBe(true)
    })

    it('Dragon Man: power is the greatest MV among your noncreature permanents and noncreature graveyard cards; casts from the graveyard by discarding', () => {
      const game = a7Table(cards)
      const dm = game.copy('Dragon Man, Reformed Robot', 'dm')
      game.seats[0].battlefieldCards.push(dm, game.copy('Sol Ring', 'ring'), game.copy('Hill Giant', 'giant'))
      game.seats[1].battlefieldCards.push(game.copy('Thran Dynamo', 'dynamo', 2))
      game.sync()
      expect(game.chars(dm).power).toBe(1)
      game.seats[0].graveyardCards.push(game.copy('Divination', 'div'), game.copy('Hill Giant', 'gy-giant'))
      game.sync()
      expect(game.chars(dm).power).toBe(3)
      expect(game.chars(dm).toughness).toBe(5)
      // From the graveyard.
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((c: any) => c.id !== 'dm')
      game.seats[0].graveyardCards.push(dm)
      game.seats[0].handCards.push(game.copy('Island', 'h1'))
      expect(game.cast(1, dm, {}, { sourceZone: 'graveyard' }).ok).toBe(false)
      const ok = game.cast(1, dm, {}, { sourceZone: 'graveyard', costs: { payments: [{ cardIds: ['h1'] }] } })
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      expect(game.where('dm')).toBe('1:battlefieldCards')
      expect(game.where('h1')).toBe('1:graveyardCards')
    })

    it('Leonardo: during your turn casts small creatures from the graveyard with a finality counter; not big ones, not on other turns', () => {
      const game = a7Table(cards)
      game.seats[0].battlefieldCards.push(game.copy('Leonardo, Sewer Samurai', 'leo'))
      const elves = game.copy('Llanowar Elves', 'elves') // 1/1
      const memnite = game.copy('Memnite', 'memnite') // 1/1
      const bears = game.copy('Grizzly Bears', 'bears') // 2/2
      game.seats[0].graveyardCards.push(elves, memnite, bears)
      expect(game.cast(1, bears, {}, { sourceZone: 'graveyardPermission' }).ok).toBe(false)
      for (const card of [elves, memnite]) {
        const ok = game.cast(1, card, {}, { sourceZone: 'graveyardPermission' })
        expect(ok.ok, ok.error).toBe(true)
        game.resolveAll()
        expect(getCounterAmount(game.find(card.id), 'finality')).toBe(1)
      }
      // A finality counter: it is exiled instead of dying.
      game.seats[1].handCards.push(game.copy('Lightning Bolt', 'bolt', 2))
      expect(game.cast(2, game.find('bolt'), { targetCardId: 'elves' }).ok).toBe(true)
      game.resolveAll()
      performStateBasedActions(game.seats, game.state)
      expect(game.where('elves')).toBe('1:exileCards')
      // On an opponent's turn: refused.
      const elves2 = game.copy('Llanowar Elves', 'elves2')
      game.seats[0].graveyardCards.push(elves2)
      game.state.activeSeatId = 2
      expect(game.cast(1, elves2, {}, { sourceZone: 'graveyardPermission' }).ok).toBe(false)
    })

    it('Leonardo: Sneak {2}{W}{W} returns an unblocked attacker and enters tapped and attacking', () => {
      const game = a7Table(cards)
      const leo = game.copy('Leonardo, Sewer Samurai', 'leo')
      game.seats[0].handCards.push(leo)
      game.seats[0].battlefieldCards.push({ ...game.copy('Grizzly Bears', 'bears'), rotation: 90 })
      Object.assign(game.state, { step: 'declareBlockers', attackersFinalized: true, blockersFinalized: true, attackers: [{ cardId: 'bears', defenderSeatId: 2 }], blockers: [] })
      game.seats[0].manaCounters = { ...empty, white: 1, colorless: 2 }
      expect((castSpell(game.seats, game.state, 1, 'leo', getCardSpellDefinition(leo), {}, getBattlefieldTriggeredAbilities, { sneak: true, sneakReturnCardId: 'bears' }) as any).ok).toBe(false)
      game.seats[0].manaCounters = { ...empty, white: 2, colorless: 2 }
      const ok: any = castSpell(game.seats, game.state, 1, 'leo', getCardSpellDefinition(leo), {}, getBattlefieldTriggeredAbilities, { sneak: true, sneakReturnCardId: 'bears' })
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      expect(game.where('leo')).toBe('1:battlefieldCards')
      expect(game.where('bears')).toBe('1:handCards')
      expect(game.state.attackers.some((a: any) => a.cardId === 'leo')).toBe(true)
      expect(game.chars(leo).keywords).toContain('Double strike')
    })
  })
})

describe("a7d-mill-events", () => {
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([
      'Norritt', 'Tato Farmer', 'The Master, Transcendent', 'Glowing One', 'Lo and Li, Royal Advisors',
      'Grizzly Bears', 'Island', 'Forest', 'Lightning Bolt', 'Hill Giant', 'Wall of Wood', 'Merfolk of the Pearl Trident', 'Raul, Trouble Shooter',
      'Mind Rot', 'Bruvac the Grandiloquent',
    ])
  })

  const empty = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const rad = (seat: any) => seat.radCounters ?? seat.counters?.rad ?? seat.playerCounters?.rad ?? 0

  describe('A7D mill events', () => {
    it('Norritt: {T} untaps a blue creature, not a green one', () => {
      const game = a7Table(cards)
      game.seats[0].battlefieldCards.push(game.copy('Norritt', 'norritt'))
      const merfolk = { ...game.copy('Merfolk of the Pearl Trident', 'merfolk', 2), rotation: 90, tapped: true }
      const bears = { ...game.copy('Grizzly Bears', 'bears', 2), rotation: 90, tapped: true }
      game.seats[1].battlefieldCards.push(merfolk, bears)
      expect(game.activate(1, 'norritt', 0, 'bears').ok).toBe(false)
      const ok = game.activate(1, 'norritt', 0, 'merfolk')
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      expect(game.find('merfolk').rotation ?? 0).toBe(0)
    })

    it("Norritt: forces the active player's creature to attack and destroys it at the end step if it didn't", () => {
      const game = a7Table(cards)
      game.state.activeSeatId = 2
      game.state.step = 'upkeep'
      game.seats[0].battlefieldCards.push(game.copy('Norritt', 'norritt'))
      game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2), game.copy('Wall of Wood', 'wall', 2))
      game.seats[0].battlefieldCards.push(game.copy('Hill Giant', 'my-giant'))
      // Not a Wall, not a creature of the non-active player.
      expect(game.activate(1, 'norritt', 1, 'wall').ok).toBe(false)
      expect(game.activate(1, 'norritt', 1, 'my-giant').ok).toBe(false)
      // Not after attackers are declared.
      game.state.step = 'declareBlockers'
      expect(game.activate(1, 'norritt', 1, 'bears').ok).toBe(false)
      game.state.step = 'upkeep'
      const ok = game.activate(1, 'norritt', 1, 'bears')
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      const bears = game.find('bears')
      expect(bears.mustAttackTurnNumber).toBe(game.state.turnNumber)
      expect(bears.destroyIfDidNotAttackAtNextEndStepTurnNumber).toBe(game.state.turnNumber)
      expect(bears.destroyIfDidNotAttackControllerSeatId).toBe(1)
      expect(game.find('wall').mustAttackTurnNumber).toBeUndefined()
    })

    it('Tato Farmer: landfall may give you two rad counters; {T} puts a land milled this turn onto the battlefield tapped', () => {
      const game = a7Table(cards)
      game.seats[0].battlefieldCards.push(game.copy('Tato Farmer', 'tato'), game.copy('Raul, Trouble Shooter', 'raul'))
      const forest = game.copy('Forest', 'hand-forest')
      game.seats[0].handCards.push(forest)
      game.playLand('hand-forest')
      game.resolveAll((d) => d.type === 'yesNo' ? { value: 'yes' } : undefined)
      expect(rad(game.seats[0])).toBe(2)
      // A land discarded this turn: refused.
      const discarded = game.copy('Forest', 'discarded')
      putCardIntoGraveyard(game.seats[1], { ...discarded, ownerSeatId: 2 }, { from: 'hand', seats: game.seats, turnState: game.state })
      expect(game.activate(1, 'tato', 0, 'discarded').ok).toBe(false)
      // An opponent's milled land.
      game.seats[1].mainDeck.push(game.copy('Forest', 'opp-forest', 2))
      expect(game.activate(1, 'raul').ok).toBe(true)
      game.resolveAll()
      const ok = game.activate(1, 'tato', 0, 'opp-forest')
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      expect(game.where('opp-forest')).toBe('1:battlefieldCards')
      expect(game.find('opp-forest').rotation).toBe(90)
    })

    it('Tato Farmer: declining the landfall gives no rad counters', () => {
      const game = a7Table(cards)
      game.seats[0].battlefieldCards.push(game.copy('Tato Farmer', 'tato'))
      game.seats[0].handCards.push(game.copy('Forest', 'f'))
      game.playLand('f')
      game.resolveAll()
      expect(rad(game.seats[0])).toBe(0)
    })

    it('The Master: entering gives target player two rad counters; {T} returns a milled creature as a green 3/3 Mutant', () => {
      const game = a7Table(cards)
      const master = game.copy('The Master, Transcendent', 'master')
      game.seats[0].handCards.push(master)
      expect(game.cast(1, master).ok).toBe(true)
      game.resolveAll((d) => d.type === 'chooseOption' || d.type === 'chooseTarget' ? { value: d.options?.find((o: any) => String(o.value).includes('2'))?.value ?? d.options?.[1]?.value } : undefined)
      expect(rad(game.seats[1]) + rad(game.seats[0])).toBe(2)
      // A later turn: The Master is no longer summoning sick.
      game.state.turnNumber = 4
      game.state.cardsEnteredOrChangedControlThisTurn = []
      game.seats[0].battlefieldCards.push(game.copy('Raul, Trouble Shooter', 'raul'))
      game.seats[1].mainDeck.push(game.copy('Hill Giant', 'opp-giant', 2))
      game.seats[0].mainDeck.push(game.copy('Island', 'my-island'))
      expect(game.activate(1, 'raul').ok).toBe(true)
      game.resolveAll()
      const bears = game.copy('Grizzly Bears', 'old-bears')
      putCardIntoGraveyard(game.seats[0], bears, { from: 'battlefield', seats: game.seats, turnState: game.state })
      expect(game.activate(1, 'master', 0, 'old-bears').ok).toBe(false)
      expect(game.activate(1, 'master', 0, 'my-island').ok).toBe(false)
      const ok = game.activate(1, 'master', 0, 'opp-giant')
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      expect(game.where('opp-giant')).toBe('1:battlefieldCards')
      const chars = game.chars(game.find('opp-giant'))
      expect([chars.power, chars.toughness]).toEqual([3, 3])
      expect(chars.colors).toEqual(['G'])
      expect(chars.typeLine).toMatch(/Creature — Mutant$/)
      expect(chars.typeLine).not.toMatch(/Giant/)
    })

    it('Glowing One: combat damage gives that player four rad counters; each nonland card milled gains you 1 life', () => {
      const game = a7Table(cards)
      game.seats[0].battlefieldCards.push(game.copy('Glowing One', 'glow'), game.copy('Lo and Li, Royal Advisors', 'lo'))
      // Lo and Li makes seat 2 mill four: two nonland, two land.
      game.seats[1].mainDeck.push(game.copy('Hill Giant', 'g1', 2), game.copy('Grizzly Bears', 'g2', 2))
      game.seats[0].manaCounters = { ...empty, colorless: 2, black: 1 }
      const ok = game.activate(1, 'lo', 0, undefined, 2, ['black'])
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      expect(game.seats[1].graveyardCards.length).toBe(4)
      expect(game.seats[0].lifeTotal).toBe(22)
    })

    it('Glowing One: combat damage to a player gives them four rad counters', async () => {
      const { resolveCombatDamage } = await import('../server/combat-rules.mjs')
      const game = a7Table(cards)
      game.seats[0].battlefieldCards.push(game.copy('Glowing One', 'glow'))
      game.attack('glow')
      game.resolveAll()
      game.state.step = 'combatDamage'
      const dmg: any = resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(dmg.ok, dmg.error).toBe(true)
      if (dmg.turnState) Object.assign(game.state, dmg.turnState)
      game.resolveAll()
      expect(rad(game.seats[1])).toBe(4)
      expect(rad(game.seats[0])).toBe(0)
    })

    it('Lo and Li: an opponent discarding or milling puts a counter on each Advisor you control; your own mill does not', () => {
      const game = a7Table(cards)
      const lo = game.copy('Lo and Li, Royal Advisors', 'lo')
      const bruvac = game.copy('Bruvac the Grandiloquent', 'bruvac') // a Human Advisor
      const bears = game.copy('Grizzly Bears', 'bears')
      game.seats[0].battlefieldCards.push(lo, bruvac, bears)
      // You mill yourself: no trigger.
      game.seats[0].manaCounters = { ...empty, colorless: 2, blue: 1 }
      expect(game.activate(1, 'lo', 0, undefined, 1, ['blue']).ok).toBe(true)
      game.resolveAll()
      expect(getCounterAmount(game.find('lo'), '+1/+1')).toBe(0)
      // The opponent mills: one trigger for the four cards.
      game.seats[0].manaCounters = { ...empty, colorless: 2, black: 1 }
      expect(game.activate(1, 'lo', 0, undefined, 2, ['black']).ok).toBe(true)
      game.resolveAll()
      expect(getCounterAmount(game.find('lo'), '+1/+1')).toBe(1)
      expect(getCounterAmount(game.find('bruvac'), '+1/+1')).toBe(1)
      expect(getCounterAmount(game.find('bears'), '+1/+1')).toBe(0)
      // The opponent discards two cards: one trigger each.
      game.seats[1].handCards.push(game.copy('Island', 'h1', 2), game.copy('Island', 'h2', 2))
      const rot = game.copy('Mind Rot', 'rot')
      game.seats[0].handCards.push(rot)
      game.seats[0].manaCounters = { ...empty, black: 1, colorless: 2 }
      expect(game.cast(1, rot, { targetSeatId: 2 }).ok).toBe(true)
      game.resolveAll((d) => d.type === 'chooseObjects' ? { cardIds: d.options.slice(0, 2).map((o: any) => String(o.cardId ?? o.id)) } : undefined)
      expect(game.seats[1].handCards.length).toBe(0)
      expect(getCounterAmount(game.find('lo'), '+1/+1')).toBe(3)
    })
  })
})
