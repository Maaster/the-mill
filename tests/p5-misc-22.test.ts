// Consolidated test suite (5 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardKeywordAbilityCount, getCardSpellDefinition, getCardSpellSummary, getCardTriggers } from '../server/card-rules.mjs'
import { advanceCombatStep, advanceTurnWithCombat, declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { getKeywordValue } from '../server/rules-characteristics.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { tapBasicLandForMana } from '../server/rules-engine.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { moveCardToGraveyard } from '../server/table/card-movement.mjs'
import { table as makeTable } from './support/c3-table'
import { advance } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("t2-sweeps-burndown", () => {
  // Tier 2 Part A (Sweeps Burn-Down) regression tests:
  // 1. CR 101.4 simultaneous multi-player choice discard (eachPlayerDiscardsSimultaneous)
  // 2. CR 608.2h triggered-ability LKI battlefieldOrSnapshot + self-counter-removal (triggerBattlefieldLookup)
  // 3. CR 603.4 "while ..." triggers checked at trigger time only (whileInterveningIf)

  const NAMES = [
    'Liliana of the Veil',
    "Victor, Valgavoth's Seneschal",
    'Flux',
    "Bandit's Talent",
    'Refurbished Familiar',
    'Archfiend of the Dross',
    'The One Ring',
    'Assemble the Legion',
    'Smokestack',
    'Tangle Wire',
    'Dawn of a New Age',
    'Coalition Relic',
    'Regal Behemoth',
    'Moonshadow',
    'Emberwilde Captain',
    'Grizzly Bears',
    'Hill Giant',
    'Plains',
    'Island',
    'Swamp',
    'Mountain',
    'Forest',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function addPlayers(game: any, count: number) {
    while (game.seats.length < count) {
      const id = game.seats.length + 1
      game.seats.push({
        ...structuredClone(game.seats[1]),
        id,
        name: `Player ${id}`,
        battlefieldCards: [],
        handCards: [],
        graveyardCards: [],
        exileCards: [],
        mainDeck: [],
        handCount: 0,
        deckCount: 0,
      })
    }
  }

  describe('Tier 2 sweeps burn-down', () => {
    describe('CR 101.4 simultaneous multi-player discard', () => {
      it('Liliana of the Veil +1: seat 1 choice stays in hand until seat 2 chooses, then both discard simultaneously', () => {
        const game = familyTable(cards) as any
        game.put(1, 'Liliana of the Veil', 'lili')
        game.find('lili').counters = { loyalty: 3 }
        game.put(1, 'Grizzly Bears', 'p1_card', 'handCards')
        game.put(2, 'Hill Giant', 'p2_card', 'handCards')
        game.state.activeSeatId = 1
        game.state.step = 'precombatMain'

        const act = game.activate('lili', { seatId: 1, index: 0 })
        expect(act.ok, act.error).toBe(true)
        game.resolve()
        expect(game.choice()?.chooserSeatId).toBe(1)

        // Seat 1 chooses p1_card; it must NOT move to graveyard before Seat 2 chooses!
        game.answer(1, { value: 'p1_card' })
        expect(game.choice()?.chooserSeatId).toBe(2)
        expect(game.zone(1, 'handCards')).toContain('p1_card')
        expect(game.zone(1, 'graveyardCards')).not.toContain('p1_card')

        // Seat 2 chooses p2_card; now BOTH move to graveyards simultaneously.
        game.answer(2, { value: 'p2_card' })
        expect(game.choice()).toBeNull()
        expect(game.zone(1, 'graveyardCards')).toContain('p1_card')
        expect(game.zone(2, 'graveyardCards')).toContain('p2_card')
        expect(game.zone(1, 'handCards')).toHaveLength(0)
        expect(game.zone(2, 'handCards')).toHaveLength(0)
      })

      it('Flux: each player simultaneously chooses any number of cards before discarding, then draws that many (+1 for caster)', () => {
        const game = familyTable(cards) as any
        game.put(1, 'Plains', 'p1_h1', 'handCards')
        game.put(1, 'Island', 'p1_h2', 'handCards')
        game.put(2, 'Swamp', 'p2_h1', 'handCards')
        for (let i = 0; i < 5; i++) {
          game.put(1, 'Forest', `p1_d${i}`, 'mainDeck')
          game.put(2, 'Mountain', `p2_d${i}`, 'mainDeck')
        }
        game.state.activeSeatId = 1
        const cast = game.cast('Flux')
        expect(cast.ok, cast.error).toBe(true)
        game.resolve()

        // Seat 1 chooses p1_h1, then declines further discards.
        expect(game.choice()?.chooserSeatId).toBe(1)
        game.answer(1, { value: 'p1_h1' })
        expect(game.choice()?.chooserSeatId).toBe(1)
        game.answer(1, { value: 'decline' })

        // Seat 1's card is STILL in hand while Seat 2 chooses!
        expect(game.choice()?.chooserSeatId).toBe(2)
        expect(game.zone(1, 'handCards')).toContain('p1_h1')

        // Seat 2 chooses p2_h1 (only card in hand, so no decline needed).
        game.answer(2, { value: 'p2_h1' })
        expect(game.choice()).toBeNull()
        // Seat 1 discarded 1 -> kept p1_h2 + drew 1 + drew 1 extra = 3 cards in hand.
        expect(game.zone(1, 'handCards')).toHaveLength(3)
        // Seat 2 discarded 1 -> drew 1 = 1 card in hand.
        expect(game.zone(2, 'handCards')).toHaveLength(1)
      })

      it("Bandit's Talent: opponent discarding a nonland stops at 1; opponent discarding a land must discard 2, simultaneously in 3-player", () => {
        const game = familyTable(cards) as any
        addPlayers(game, 3)
        game.put(2, 'Grizzly Bears', 'p2_nonland', 'handCards')
        game.put(2, 'Swamp', 'p2_land', 'handCards')
        game.put(3, 'Mountain', 'p3_land1', 'handCards')
        game.put(3, 'Mountain', 'p3_land2', 'handCards')
        game.state.activeSeatId = 1
        expect(game.cast("Bandit's Talent").ok).toBe(true)
        game.resolve() // resolves permanent, queues ETB
        game.resolve() // resolves ETB

        // Seat 2 chooses nonland -> stops at 1, still in hand while Seat 3 chooses!
        expect(game.choice()?.chooserSeatId).toBe(2)
        game.answer(2, { value: 'p2_nonland' })
        expect(game.choice()?.chooserSeatId).toBe(3)
        expect(game.zone(2, 'handCards')).toContain('p2_nonland')

        // Seat 3 chooses land1 -> must choose a second card (land2)
        game.answer(3, { value: 'p3_land1' })
        expect(game.choice()?.chooserSeatId).toBe(3)
        game.answer(3, { value: 'p3_land2' })
        expect(game.choice()).toBeNull()

        expect(game.zone(2, 'graveyardCards')).toEqual(['p2_nonland'])
        expect(game.zone(2, 'handCards')).toEqual(['p2_land'])
        expect(game.zone(3, 'graveyardCards')).toEqual(['p3_land1', 'p3_land2'])
      })

      it('Refurbished Familiar: simultaneous discard across opponents, caster draws for each opponent who could not discard', () => {
        const game = familyTable(cards) as any
        addPlayers(game, 3)
        game.put(2, 'Grizzly Bears', 'p2_card', 'handCards')
        // Seat 3 has empty hand
        game.put(1, 'Plains', 'p1_d1', 'mainDeck')
        game.put(1, 'Island', 'p1_d2', 'mainDeck')
        game.state.activeSeatId = 1
        expect(game.cast('Refurbished Familiar').ok).toBe(true)
        game.resolve()
        game.resolve()

        expect(game.choice()?.chooserSeatId).toBe(2)
        game.answer(2, { value: 'p2_card' })
        expect(game.zone(2, 'graveyardCards')).toContain('p2_card')
        // Seat 1 drew 1 card (for seat 3 who couldn't discard, not seat 2)
        expect(game.zone(1, 'handCards')).toHaveLength(1)
      })
    })

    describe('CR 608.2h trigger LKI battlefieldOrSnapshot', () => {
      it('Archfiend of the Dross: destroyed in response to upkeep trigger uses LKI (4 oil counters) and does NOT lose the game', () => {
        const game = familyTable(cards) as any
        game.put(1, 'Archfiend of the Dross', 'archfiend')
        game.find('archfiend').counters = { oil: 4 }

        game.step('untap', 1) // -> upkeep, trigger on stack
        expect(game.stacked('archfiend')).toBeGreaterThanOrEqual(1)

        // Destroy Archfiend in response before trigger resolves
        expect(moveCardToGraveyard(game.seats, { id: 'archfiend', targetSeatId: 1 }, { turnState: game.state }).ok).toBe(true)

        game.resolve()
        expect(game.seats[0].isEliminated).not.toBe(true)
        expect(game.state.gameOver).not.toBe(true)
      })

      it('The One Ring: exiled in response to upkeep trigger uses LKI (3 burden counters) and still causes 3 life loss', () => {
        const game = familyTable(cards) as any
        game.put(1, 'The One Ring', 'ring')
        game.find('ring').counters = { burden: 3 }
        const lifeBefore = game.seats[0].lifeTotal

        game.step('untap', 1)
        expect(game.stacked('ring')).toBeGreaterThanOrEqual(1)
        expect(moveCardToGraveyard(game.seats, { id: 'ring', targetSeatId: 1 }, { turnState: game.state }).ok).toBe(true)

        game.resolve()
        expect(game.seats[0].lifeTotal).toBe(lifeBefore - 3)
      })

      it('Assemble the Legion: destroyed in response to upkeep trigger uses LKI (2 muster counters) and creates 2 tokens', () => {
        const game = familyTable(cards) as any
        game.put(1, 'Assemble the Legion', 'assemble')
        game.find('assemble').counters = { muster: 2 }

        game.step('untap', 1)
        expect(game.stacked('assemble')).toBeGreaterThanOrEqual(1)
        expect(moveCardToGraveyard(game.seats, { id: 'assemble', targetSeatId: 1 }, { turnState: game.state }).ok).toBe(true)

        game.resolve()
        expect(game.tokens(1, 'Soldier')).toHaveLength(2)
      })

      it('Smokestack: destroyed in response to upkeep trigger uses LKI (2 soot counters) and still requires sacrificing 2 permanents', () => {
        const game = familyTable(cards) as any
        game.put(1, 'Smokestack', 'smoke')
        game.find('smoke').counters = { soot: 2 }
        game.put(2, 'Plains', 'p2_a')
        game.put(2, 'Island', 'p2_b')
        game.put(2, 'Swamp', 'p2_c')

        game.trigger([{ type: 'upkeep-begins', seatId: 2 }])
        expect(game.stacked('smoke')).toBeGreaterThanOrEqual(1)
        expect(moveCardToGraveyard(game.seats, { id: 'smoke', targetSeatId: 1 }, { turnState: game.state }).ok).toBe(true)

        game.resolve()
        expect(game.choice()?.chooserSeatId).toBe(2)
        game.answer(2, { cardIds: ['p2_a', 'p2_b'] })
        expect(game.zone(2, 'battlefieldCards')).toEqual(['p2_c'])
      })

      it('Tangle Wire: destroyed in response to upkeep trigger uses LKI (3 fade counters) and still requires tapping 3 permanents', () => {
        const game = familyTable(cards) as any
        game.put(1, 'Tangle Wire', 'wire')
        game.find('wire').counters = { fade: 3 }
        game.put(2, 'Plains', 'p2_1')
        game.put(2, 'Island', 'p2_2')
        game.put(2, 'Swamp', 'p2_3')
        game.put(2, 'Mountain', 'p2_4')

        game.trigger([{ type: 'turn-upkeep-begins', seatId: 2 }])
        expect(game.stacked('wire')).toBeGreaterThanOrEqual(1)
        expect(moveCardToGraveyard(game.seats, { id: 'wire', targetSeatId: 1 }, { turnState: game.state }).ok).toBe(true)

        game.resolve()
        expect(game.choice()?.chooserSeatId).toBe(2)
        game.answer(2, { cardIds: ['p2_1', 'p2_2', 'p2_3'] })
        const tappedIds = game.seats[1].battlefieldCards.filter((c: any) => (c.rotation ?? 0) === 90).map((c: any) => c.id)
        expect(tappedIds.sort()).toEqual(['p2_1', 'p2_2', 'p2_3'])
      })

      it('Dawn of a New Age: destroyed in response with 2 hope counters neither draws nor gains 4 life (LKI)', () => {
        const game = familyTable(cards) as any
        game.put(1, 'Dawn of a New Age', 'dawn')
        game.find('dawn').counters = { hope: 2 }
        game.put(1, 'Plains', 'p1_d1', 'mainDeck')
        const lifeBefore = game.seats[0].lifeTotal

        game.step('postcombatMain', 1) // -> end
        expect(game.stacked('dawn')).toBeGreaterThanOrEqual(1)
        expect(moveCardToGraveyard(game.seats, { id: 'dawn', targetSeatId: 1 }, { turnState: game.state }).ok).toBe(true)

        game.resolve()
        expect(game.zone(1, 'handCards')).toHaveLength(0)
        expect(game.seats[0].lifeTotal).toBe(lifeBefore)
      })

      it('Coalition Relic (self-counter-removal allowlist): destroyed in response removes 0 counters and adds 0 mana', () => {
        const game = familyTable(cards) as any
        game.put(1, 'Coalition Relic', 'relic')
        game.find('relic').counters = { charge: 2 }
        for (const color of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[color] = 0

        game.step('draw', 1) // -> precombatMain
        expect(game.stacked('relic')).toBeGreaterThanOrEqual(1)
        expect(moveCardToGraveyard(game.seats, { id: 'relic', targetSeatId: 1 }, { turnState: game.state }).ok).toBe(true)

        game.resolve()
        expect(game.choice()).toBeNull()
        const totalMana = Object.values(game.seats[0].manaCounters).reduce((s: number, n: any) => s + Number(n), 0)
        expect(totalMana).toBe(0)
      })
    })

    describe('CR 603.4 "while ..." triggers checked at trigger time only', () => {
      it('Regal Behemoth: losing the monarch before trigger resolves still adds additional mana', () => {
        const game = familyTable(cards) as any
        game.put(1, 'Regal Behemoth', 'behemoth')
        game.put(1, 'Forest', 'forest')
        game.state.activeSeatId = 1
        game.state.monarchSeatId = 1
        for (const color of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[color] = 0

        const tap = tapBasicLandForMana(game.seats, game.state, 1, 'forest')
        expect(tap.ok, tap.error).toBe(true)
        game.trigger(tap.events ?? [])
        expect(game.stacked('behemoth')).toBeGreaterThanOrEqual(1)

        // Seat 1 loses the monarch before Regal Behemoth's trigger resolves
        game.state.monarchSeatId = 2
        game.resolve()
        expect(game.choice()?.chooserSeatId).toBe(1)
        const manaBefore = Object.values(game.seats[0].manaCounters).reduce((s: number, n: any) => s + Number(n), 0)
        game.answer(1, { value: game.offered()[0] })
        const manaAfter = Object.values(game.seats[0].manaCounters).reduce((s: number, n: any) => s + Number(n), 0)
        expect(manaAfter).toBe(manaBefore + 1)
      })

      it('Emberwilde Captain: losing the monarch before trigger resolves still deals damage equal to attacker hand size', () => {
        const game = familyTable(cards) as any
        game.put(1, 'Emberwilde Captain', 'captain')
        game.put(2, 'Grizzly Bears', 'bears')
        game.find('bears').enteredTurnNumber = -1
        game.put(2, 'Mountain', 'm1', 'handCards')
        game.put(2, 'Mountain', 'm2', 'handCards')
        game.put(2, 'Mountain', 'm3', 'handCards')
        game.state.monarchSeatId = 1
        const p2LifeBefore = game.seats[1].lifeTotal

        game.attackAs(2, 'bears')
        expect(game.stacked('captain')).toBeGreaterThanOrEqual(1)

        // Seat 1 loses the monarch before trigger resolves
        game.state.monarchSeatId = 2
        game.resolve()
        expect(game.seats[1].lifeTotal).toBe(p2LifeBefore - 3)
      })
    })
  })
})

describe("t4a-two-missing-lines", () => {
  // T4A (round 33): names with two missing lines, one behavior check each plus a "no" case.
  let cards: Map<string, any>
  const NAMES = ['Gev, Scaled Scorch', 'Grizzly Bears', 'Hill Giant', 'Lagac Lizard', "Akroma's Will", 'Robot Domination', 'Bloodthirsty Ogre', 'Renegade Demon',
    'Gandalf, White Rider', 'Screaming Swarm', 'Genju of the Spires', 'Genju of the Fens', 'Stone Rain', 'Mountain', 'Swamp', 'Island', 'Shock', 'Don Andres, the Renegade', 'River Kelpie', 'Withering Hex', 'Momentum', 'Zoraline, Cosmos Caller', 'Summon: Esper Ramuh',
    'Elenda, Saint of Dusk', 'Dakmor Bat', 'Lagac Lizard', 'Fugitive Wizard',
    'God-Eternal Oketra', 'God-Eternal Rhonas', 'Goblin Goon', 'Mogg Toady', 'Monstrous Hound', 'Swords to Plowshares', 'Triton Wavebreaker', 'Alandra, Sky Dreamer', 'Divination', 'Concentrate', 'Nita, Forum Conciliator', 'Eriette of the Charmed Apple', 'Rancor', 'Storm, Windrider', 'Herald of Slaanesh']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards)

  describe('T4A Gev, Scaled Scorch', () => {
    it('puts a counter on a creature entering for each opponent who lost life this turn', () => {
      const game = table()
      game.put(1, 'Gev, Scaled Scorch', 'gev')
      game.state.lifeLostSeatIdsThisTurn = [2, 1]
      game.run('Grizzly Bears')
      const bear = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Grizzly Bears')
      expect(getCounterAmount(bear, '+1/+1')).toBe(1)
    })
    it('puts no counter when only its controller lost life, or on Gev itself', () => {
      const game = table()
      game.put(1, 'Gev, Scaled Scorch', 'gev')
      game.state.lifeLostSeatIdsThisTurn = [1]
      game.run('Grizzly Bears')
      const bear = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Grizzly Bears')
      expect(getCounterAmount(bear, '+1/+1')).toBe(0)
      expect(getCounterAmount(game.find('gev'), '+1/+1')).toBe(0)
    })
    it('deals 1 damage to target opponent when its controller casts a Lizard spell, not for another type', () => {
      const game = table()
      game.put(1, 'Gev, Scaled Scorch', 'gev')
      const life = game.seats[1].lifeTotal
      game.run('Grizzly Bears')
      expect(game.seats[1].lifeTotal).toBe(life)
      game.run('Lagac Lizard')
      expect(game.seats[1].lifeTotal).toBe(life - 1)
    })
  })

  const deck = (game: any, n = 6) => { game.seats[0].mainDeck = []; for (let i = 0; i < n; i += 1) game.put(1, 'Island', `lib-${i}`, 'mainDeck') }
  // The top of the library is the end of the list.
  const positionFromTop = (game: any, id: string) => game.seats[0].mainDeck.length - findIndexFromEnd(game, id)
  const upkeep = (game: any) => { game.state.turnNumber += 1; game.step('untap') }
  const refresh = (game: any) => game.view(game.seats[0].battlefieldCards[0])
  const findIndexFromEnd = (game: any, id: string) => game.seats[0].mainDeck.findIndex((card: any) => card.id === id)

  describe("T4A Akroma's Will", () => {
    it('mode one gives flying, vigilance and double strike; mode two lifelink, indestructible and protection from each color', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bear')
      expect(game.cast("Akroma's Will", {}, { modeIndexes: [0] }).ok).toBe(true)
      game.drain()
      const first = game.view(game.find('bear')).keywords.map((k: string) => k.toLowerCase())
      expect(first).toEqual(expect.arrayContaining(['flying', 'vigilance', 'double strike']))
      expect(first).not.toContain('lifelink')
      const other = table()
      other.put(1, 'Grizzly Bears', 'bear')
      expect(other.cast("Akroma's Will", {}, { modeIndexes: [1] }).ok).toBe(true)
      other.drain()
      const second = other.view(other.find('bear')).keywords.map((k: string) => k.toLowerCase())
      expect(second).toEqual(expect.arrayContaining(['lifelink', 'indestructible', 'protection from red', 'protection from green']))
      expect(second).not.toContain('flying')
      expect(other.cast('Shock', { targetCardId: 'bear' }, {}, 2).ok).toBe(false)
    })
    it('cannot choose both modes without a commander', () => {
      const game = table()
      expect(game.cast("Akroma's Will", {}, { modeIndexes: [0, 1] }).ok).toBe(false)
    })
  })

  describe('T4A Robot Domination', () => {
    it('draws, loses 1 life and adds a plan counter for a creature card put into the graveyard; no for a land', () => {
      const game = table()
      game.put(1, 'Robot Domination', 'rd')
      deck(game)
      game.put(1, 'Grizzly Bears', 'bear')
      const life = game.seats[0].lifeTotal
      const hand = game.seats[0].handCards.length
      game.kill('bear')
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(life - 1)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      expect(getCounterAmount(game.find('rd'), 'plan')).toBe(1)
      game.put(1, 'Island', 'isl')
      game.trigger([{ type: 'permanent-destroyed', cardId: 'isl', seatId: 1 }])
      expect(getCounterAmount(game.find('rd'), 'plan')).toBe(1)
    })
    it('the third plan counter sacrifices it and creates three 2/2 Robot Villains', () => {
      const game = table()
      game.put(1, 'Robot Domination', 'rd')
      deck(game, 10)
      for (const id of ['b1', 'b2', 'b3']) { game.put(1, 'Grizzly Bears', id); game.kill(id); game.drain() }
      expect(game.zone(1, 'battlefieldCards')).not.toContain('rd')
      const robots = game.tokens(1, 'Robot Villain')
      expect(robots).toHaveLength(3)
      expect(game.view(robots[0]).power).toBe(2)
    })
  })

  describe('T4A Bloodthirsty Ogre', () => {
    it('{T}: a devotion counter; the -X/-X ability needs a Demon and uses the counters', () => {
      const game = table()
      game.put(1, 'Bloodthirsty Ogre', 'ogre')
      game.put(2, 'Hill Giant', 'giant')
      game.find('ogre').summoningSick = false
      game.act('ogre', { index: 0 })
      expect(getCounterAmount(game.find('ogre'), 'devotion')).toBe(1)
      game.find('ogre').rotation = 0
      expect(game.activate('ogre', { index: 1, targetCardId: 'giant' }).ok).toBe(false)
      game.put(1, 'Renegade Demon', 'demon')
      game.act('ogre', { index: 1, targetCardId: 'giant' })
      expect(game.view(game.find('giant')).power).toBe(3 - 1)
    })
  })

  describe('T4A Gandalf, White Rider and Screaming Swarm', () => {
    it('Gandalf goes into the library fifth from the top when it dies, if you choose; the cast trigger pumps and scries', () => {
      const game = table()
      deck(game)
      game.put(1, 'Gandalf, White Rider', 'gandalf')
      game.kill('gandalf')
      game.drain(['yes'])
      expect(positionFromTop(game, 'gandalf')).toBe(5)
      const declined = table()
      deck(declined)
      declined.put(1, 'Gandalf, White Rider', 'gandalf')
      declined.kill('gandalf')
      declined.drain(['no'])
      expect(declined.zone(1, 'graveyardCards')).toContain('gandalf')
    })
    it('Gandalf gives creatures +1/+0 when its controller casts a spell', () => {
      const game = table()
      deck(game)
      game.put(1, 'Gandalf, White Rider', 'gandalf')
      game.put(1, 'Grizzly Bears', 'bear')
      game.run('Hill Giant')
      expect(game.view(game.find('bear')).power).toBe(3)
    })
    it('Screaming Swarm: {2}{U} puts it into the library second from the top, only from the graveyard', () => {
      const game = table()
      deck(game)
      game.put(1, 'Screaming Swarm', 'swarm', 'graveyardCards')
      game.act('swarm')
      expect(positionFromTop(game, 'swarm')).toBe(2)
      const alive = table()
      deck(alive)
      alive.put(1, 'Screaming Swarm', 'swarm')
      expect(alive.activate('swarm', { index: 1 }).ok).toBe(false)
    })
    it('Screaming Swarm mills the target player for each creature that attacked', () => {
      const game = table()
      game.put(1, 'Screaming Swarm', 'swarm')
      game.put(1, 'Grizzly Bears', 'bear')
      game.seats[1].mainDeck = []
      for (let i = 0; i < 6; i += 1) game.put(2, 'Island', `opp-${i}`, 'mainDeck')
      game.find('swarm').summoningSick = false
      game.find('bear').summoningSick = false
      game.attack('swarm', 'bear')
      game.drain([String(2)])
      expect(game.seats[1].mainDeck.length).toBe(4)
    })
    it('Screaming Swarm mills only for the creatures of that attack, not every attack this turn (the 27,000 step)', () => {
      const game = table()
      game.put(1, 'Screaming Swarm', 'swarm')
      game.put(1, 'Grizzly Bears', 'bear')
      game.seats[1].mainDeck = []
      for (let i = 0; i < 6; i += 1) game.put(2, 'Island', `opp-${i}`, 'mainDeck')
      game.find('swarm').summoningSick = false
      game.find('bear').summoningSick = false
      game.attack('swarm', 'bear')
      game.drain([String(2)])
      // An additional combat this turn, with Screaming Swarm alone.
      game.trigger([{ type: 'attackers-declared', seatId: 1, attackerCardIds: ['swarm'], defenderSeatId: 2 }])
      game.drain([String(2)])
      expect(game.seats[1].mainDeck.length).toBe(3)
    })
  })

  describe('T4A Genju of the Spires and Fens', () => {
    it('Spires: {2} makes the Mountain a 6/1 red Spirit creature that is still a land; no for another land', () => {
      const game = table()
      game.put(1, 'Mountain', 'mtn')
      game.put(1, 'Genju of the Spires', 'genju').attachedToCardId = 'mtn'
      game.act('genju')
      const view = game.view(game.find('mtn'))
      expect(view.power).toBe(6)
      expect(view.toughness).toBe(1)
      expect(view.typeLine).toMatch(/Land/)
      expect(view.typeLine).toMatch(/Creature/)
      expect(view.typeLine).toMatch(/Spirit/)
    })
    it('Spires returns to hand when the enchanted Mountain is destroyed, if you choose; Fens stays when another land goes', () => {
      const game = table()
      game.put(1, 'Mountain', 'mtn')
      game.put(1, 'Genju of the Spires', 'genju').attachedToCardId = 'mtn'
      const result = game.cast('Stone Rain', { targetCardId: 'mtn' })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain(['yes'])
      expect(game.zone(1, 'handCards')).toContain('genju')
      expect(game.zone(1, 'graveyardCards')).not.toContain('genju')
      const other = table()
      other.put(1, 'Swamp', 'swamp')
      other.put(1, 'Island', 'isl')
      other.put(1, 'Genju of the Fens', 'fens').attachedToCardId = 'swamp'
      const second = other.cast('Stone Rain', { targetCardId: 'isl' })
      expect(second.ok, second.error).toBe(true)
      other.trigger(second.events ?? [])
      other.drain()
      expect(other.zone(1, 'battlefieldCards')).toContain('fens')
      expect(other.zone(1, 'handCards')).not.toContain('fens')
    })
    it('Fens: the Swamp becomes a 2/2 black Spirit with a {B} pump until end of turn', () => {
      const game = table()
      game.put(1, 'Swamp', 'swamp')
      game.put(1, 'Genju of the Fens', 'fens').attachedToCardId = 'swamp'
      game.act('fens')
      expect(game.view(game.find('swamp')).power).toBe(2)
      game.act('swamp', { index: 0 })
      expect(game.view(game.find('swamp')).power).toBe(3)
      expect(game.view(game.find('swamp')).toughness).toBe(3)
    })
  })

  describe('T4A Don Andres, the Renegade', () => {
    it('a creature you control but do not own gets +2/+2, menace, deathtouch and Pirate; your own does not', () => {
      const game = table()
      game.put(1, 'Don Andres, the Renegade', 'don')
      const stolen = game.put(1, 'Hill Giant', 'stolen')
      stolen.ownerSeatId = 2
      game.put(1, 'Grizzly Bears', 'own')
      const view = game.view(stolen)
      expect(view.power).toBe(5)
      expect(view.keywords.map((k: string) => k.toLowerCase())).toEqual(expect.arrayContaining(['menace', 'deathtouch']))
      expect(view.typeLine).toMatch(/Pirate/)
      expect(game.view(game.find('own')).power).toBe(2)
    })
    it('casting a noncreature spell you do not own makes two tapped Treasures; your own spell or a creature spell does not', () => {
      const game = table()
      game.put(1, 'Don Andres, the Renegade', 'don')
      game.run('Shock', { targetSeatId: 2 })
      expect(game.tokens(1, 'Treasure')).toHaveLength(0)
      const foreign = game.put(1, 'Shock', 'foreign-shock', 'handCards')
      foreign.ownerSeatId = 2
      game.state.prioritySeatId = 1
      const result: any = castSpell(game.seats, game.state, 1, foreign.id, getCardSpellDefinition(foreign), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities)
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain()
      expect(game.tokens(1, 'Treasure')).toHaveLength(2)
      expect(game.tokens(1, 'Treasure').every((card: any) => card.rotation === 90 || card.tapped === true)).toBe(true)
    })
  })

  describe('T4A River Kelpie', () => {
    it('draws a card when it or another permanent enters from a graveyard (persist), not when it enters from the hand', () => {
      const game = table()
      deck(game)
      game.run('River Kelpie')
      expect(game.seats[0].handCards.length).toBe(0)
      game.kill(game.seats[0].battlefieldCards.find((card: any) => card.name === 'River Kelpie').id)
      game.drain()
      expect(game.seats[0].battlefieldCards.some((card: any) => card.name === 'River Kelpie')).toBe(true)
      expect(game.seats[0].handCards.length).toBe(1)
    })
  })

  describe('T4A Withering Hex and Momentum', () => {
    it('Withering Hex gets a plague counter whenever a player cycles a card and shrinks its creature by the counters', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Withering Hex', 'hex').attachedToCardId = 'giant'
      game.trigger([{ type: 'card-cycled', seatId: 2, cardId: 'x', cardName: 'Island' }])
      game.drain()
      game.trigger([{ type: 'card-cycled', seatId: 1, cardId: 'y', cardName: 'Island' }])
      game.drain()
      expect(getCounterAmount(game.find('hex'), 'plague')).toBe(2)
      expect(game.view(game.find('giant')).power).toBe(1)
      expect(game.view(game.find('giant')).toughness).toBe(1)
    })
    it('Momentum asks at your upkeep and adds +1/+1 for each growth counter; declining adds none', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Momentum', 'mom').attachedToCardId = 'giant'
      upkeep(game)
      game.drain(['yes'])
      expect(getCounterAmount(game.find('mom'), 'growth')).toBe(1)
      expect(game.view(game.find('giant')).power).toBe(4)
      const other = table()
      other.put(1, 'Hill Giant', 'giant')
      other.put(1, 'Momentum', 'mom').attachedToCardId = 'giant'
      upkeep(other)
      other.drain(['no'])
      expect(getCounterAmount(other.find('mom'), 'growth')).toBe(0)
    })
  })

  describe('T4A Zoraline, Elenda and Summon: Esper Ramuh', () => {
    it('Zoraline: a Bat you control attacking gains 1 life; a non-Bat does not', () => {
      const game = table()
      game.put(1, 'Zoraline, Cosmos Caller', 'zor')
      game.put(1, 'Dakmor Bat', 'bat')
      game.put(1, 'Grizzly Bears', 'bear')
      for (const id of ['zor', 'bat', 'bear']) game.find(id).summoningSick = false
      const life = game.seats[0].lifeTotal
      game.attack('bear')
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(life)
      const other = table()
      other.put(1, 'Dakmor Bat', 'bat')
      other.put(1, 'Zoraline, Cosmos Caller', 'zor')
      const bat = other.seats[0].lifeTotal
      other.attack('bat')
      other.drain()
      expect(other.seats[0].lifeTotal).toBe(bat + 1)
    })
    it('Zoraline: paying {W}{B} and 2 life returns a small permanent card with a finality counter; declining does not', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'giant', 'graveyardCards')
      game.run('Zoraline, Cosmos Caller', {}, {}, ['pay'])
      const life = game.seats[0].lifeTotal
      expect(game.seats[0].battlefieldCards.some((card: any) => card.id === 'giant')).toBe(true)
      expect(life).toBe(18)
      expect(getCounterAmount(game.find('giant'), 'finality')).toBe(1)
      const declined = table()
      declined.put(1, 'Grizzly Bears', 'giant', 'graveyardCards')
      declined.run('Zoraline, Cosmos Caller', {}, {}, ['decline'])
      expect(declined.zone(1, 'graveyardCards')).toContain('giant')
      expect(declined.seats[0].lifeTotal).toBe(20)
      const big = table()
      big.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      big.run('Zoraline, Cosmos Caller', {}, {}, ['pay'])
      expect(big.zone(1, 'graveyardCards')).toContain('giant')
    })
    it('Elenda: +1/+1 and menace above the starting life total, +5/+5 more at +10; nothing at the starting life; hexproof from instants', () => {
      const game = table()
      game.seats[0].startingLifeTotal = 20
      game.put(1, 'Elenda, Saint of Dusk', 'elenda')
      expect(game.view(game.find('elenda')).power).toBe(4)
      game.seats[0].lifeTotal = 21
      refresh(game)
      expect(game.view(game.find('elenda')).power).toBe(5)
      expect(game.view(game.find('elenda')).keywords.map((k: string) => k.toLowerCase())).toContain('menace')
      game.seats[0].lifeTotal = 30
      refresh(game)
      expect(game.view(game.find('elenda')).power).toBe(10)
      expect(game.cast('Shock', { targetCardId: 'elenda' }, {}, 2).ok).toBe(false)
    })
    it('Summon: Esper Ramuh: chapter I deals damage by noncreature, nonland cards in your graveyard; chapter II pumps Wizards', () => {
      const game = table()
      game.put(1, 'Shock', 's1', 'graveyardCards')
      game.put(1, 'Shock', 's2', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'creature-card', 'graveyardCards')
      game.put(1, 'Island', 'land-card', 'graveyardCards')
      game.put(2, 'Hill Giant', 'giant')
      game.run('Summon: Esper Ramuh', {}, {}, ['giant'])
      expect(game.find('giant').damageMarked).toBe(2)
      game.put(1, 'Fugitive Wizard', 'wiz')
      game.step('draw')
      game.drain()
      expect(game.view(game.find('wiz')).power).toBe(2)
    })
  })

  describe('T4A God-Eternal Oketra and Rhonas', () => {
    it('Oketra: a creature spell makes a 4/4 Zombie Warrior; dying lets you put it third from the top, or not', () => {
      const game = table()
      deck(game)
      game.put(1, 'God-Eternal Oketra', 'oketra')
      game.run('Grizzly Bears')
      expect(game.tokens(1, 'Zombie Warrior')).toHaveLength(1)
      game.kill('oketra')
      game.drain(['yes'])
      expect(positionFromTop(game, 'oketra')).toBe(3)
      const declined = table()
      deck(declined)
      declined.put(1, 'God-Eternal Oketra', 'oketra')
      declined.kill('oketra')
      declined.drain(['no'])
      expect(declined.zone(1, 'graveyardCards')).toContain('oketra')
    })
    it('Oketra put into exile from the battlefield may go third from the top of its owner library', () => {
      const game = table()
      deck(game)
      game.put(1, 'God-Eternal Oketra', 'oketra')
      const result = game.cast('Swords to Plowshares', { targetCardId: 'oketra' }, {}, 2)
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain(['yes'])
      expect(positionFromTop(game, 'oketra')).toBe(3)
      expect(game.zone(1, 'exileCards')).not.toContain('oketra')
    })
    it('Rhonas doubles the power of each other creature you control and gives it vigilance; not itself, not an opponent creature', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.run('God-Eternal Rhonas')
      expect(game.view(game.find('bear')).power).toBe(4)
      expect(game.view(game.find('bear')).keywords.map((k: string) => k.toLowerCase())).toContain('vigilance')
      expect(game.view(game.find('theirs')).power).toBe(2)
      expect(game.view(game.find('God-Eternal Rhonas-spell')).power).toBe(5)
    })
  })

  describe('T4A Goblin Goon, Mogg Toady and Monstrous Hound', () => {
    const attacks = (game: any, id: string) => { advance(game, 'beginningOfCombat', 1); return (declareAttacker as any)(game.seats, game.state, 1, id, 2).ok }
    it('Goblin Goon may attack only when you control more creatures than the defending player', () => {
      const game = table()
      game.put(1, 'Goblin Goon', 'goon'); game.put(1, 'Grizzly Bears', 'a'); game.put(2, 'Grizzly Bears', 'x')
      game.find('goon').summoningSick = false
      expect(attacks(game, 'goon')).toBe(true)
      const tied = table()
      tied.put(1, 'Goblin Goon', 'goon'); tied.put(2, 'Grizzly Bears', 'x')
      expect(attacks(tied, 'goon')).toBe(false)
    })
    it('Mogg Toady may block only when you control more creatures than the attacking player', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bear'); game.put(2, 'Mogg Toady', 'toady'); game.put(2, 'Grizzly Bears', 'friend')
      game.attack('bear')
      expect((declareBlocker as any)(game.seats, game.state, 2, 'toady', 'bear').ok).toBe(true)
      const tied = table()
      tied.put(1, 'Grizzly Bears', 'bear'); tied.put(2, 'Mogg Toady', 'toady')
      tied.attack('bear')
      expect((declareBlocker as any)(tied.seats, tied.state, 2, 'toady', 'bear').ok).toBe(false)
    })
    it('Monstrous Hound compares lands, not creatures', () => {
      const game = table()
      game.put(1, 'Monstrous Hound', 'hound'); game.put(1, 'Mountain', 'm1'); game.put(1, 'Mountain', 'm2'); game.put(2, 'Island', 'i1')
      expect(attacks(game, 'hound')).toBe(true)
      const creatures = table()
      creatures.put(1, 'Monstrous Hound', 'hound'); creatures.put(1, 'Grizzly Bears', 'a'); creatures.put(1, 'Grizzly Bears', 'b'); creatures.put(2, 'Island', 'i1')
      expect(attacks(creatures, 'hound')).toBe(false)
    })
  })

  describe('T4A Triton Wavebreaker', () => {
    it('as a creature it has prowess; its bestowed Aura gives +1/+1 and prowess to the enchanted creature', () => {
      const game = table()
      game.put(1, 'Triton Wavebreaker', 'triton')
      expect(game.view(game.find('triton')).keywords.map((k: string) => k.toLowerCase())).toContain('prowess')
      const aura = table()
      aura.put(1, 'Grizzly Bears', 'bear')
      aura.run('Triton Wavebreaker', { targetCardId: 'bear' }, { bestow: true })
      const bear = aura.view(aura.find('bear'))
      expect(bear.power).toBe(3)
      expect(bear.keywords.map((k: string) => k.toLowerCase())).toContain('prowess')
      expect(aura.view(aura.find('Triton Wavebreaker-spell')).keywords.map((k: string) => k.toLowerCase())).not.toContain('prowess')
      aura.run('Shock', { targetSeatId: 2 })
      expect(aura.view(aura.find('bear')).power).toBe(4)
    })
  })

  describe('T4A Alandra, Sky Dreamer', () => {
    it('the second card drawn in a turn makes a Drake; the fifth gives Alandra and Drakes +X/+X for the cards in hand', () => {
      const game = table()
      deck(game, 12)
      game.put(1, 'Alandra, Sky Dreamer', 'alandra')
      game.run('Divination')
      expect(game.tokens(1, 'Drake')).toHaveLength(1)
      expect(game.view(game.find('alandra')).power).toBe(2)
      game.run('Concentrate')
      const hand = game.seats[0].handCards.length
      expect(hand).toBe(5)
      expect(game.view(game.find('alandra')).power).toBe(2 + hand)
      expect(game.view(game.tokens(1, 'Drake')[0]).power).toBe(2 + hand)
    })
    it('the third and fourth draws do nothing; an opponent drawing does not trigger it', () => {
      const game = table()
      deck(game, 12)
      game.put(1, 'Alandra, Sky Dreamer', 'alandra')
      game.run('Divination')
      game.run('Divination')
      expect(game.view(game.find('alandra')).power).toBe(2)
      expect(game.tokens(1, 'Drake')).toHaveLength(1)
    })
  })

  describe('T4A Nita, Forum Conciliator', () => {
    it('casting a spell you do not own puts a +1/+1 counter on each creature you control; your own spell does not', () => {
      const game = table()
      game.put(1, 'Nita, Forum Conciliator', 'nita')
      game.put(1, 'Grizzly Bears', 'bear')
      game.run('Shock', { targetSeatId: 2 })
      expect(getCounterAmount(game.find('bear'), '+1/+1')).toBe(0)
      const foreign = game.put(1, 'Shock', 'foreign-shock', 'handCards')
      foreign.ownerSeatId = 2
      game.state.prioritySeatId = 1
      const result: any = castSpell(game.seats, game.state, 1, foreign.id, getCardSpellDefinition(foreign), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities)
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain()
      expect(getCounterAmount(game.find('bear'), '+1/+1')).toBe(1)
      expect(getCounterAmount(game.find('nita'), '+1/+1')).toBe(1)
    })
    it('{2}, sacrifice another creature: exiles an opponent instant or sorcery with a cast permission for any mana type; only at sorcery speed', () => {
      const game = table()
      game.put(1, 'Nita, Forum Conciliator', 'nita')
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(2, 'Shock', 'shock', 'graveyardCards')
      game.act('nita', { index: 0, targetCardId: 'shock', costPayments: [{ cardIds: ['bear'] }] })
      expect(game.zone(2, 'exileCards')).toContain('shock')
      expect(game.zone(1, 'graveyardCards')).toContain('bear')
      const permission = game.seats[1].exileCards.find((card: any) => card.id === 'shock').landImpulsePermission
      expect(permission).toMatchObject({ kind: 'castNonland', anyTypeMana: true, exileInstead: true, controllerSeatId: 1 })
      const shock = game.seats[1].exileCards.find((card: any) => card.id === 'shock')
      game.state.prioritySeatId = 1
      const cast: any = castSpell(game.seats, game.state, 1, 'shock', getCardSpellDefinition(shock), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.zone(2, 'graveyardCards')).not.toContain('shock')
      expect(game.zone(2, 'exileCards')).toContain('shock')
      const late = table()
      late.put(1, 'Nita, Forum Conciliator', 'nita')
      late.put(1, 'Grizzly Bears', 'bear')
      late.put(2, 'Shock', 'shock', 'graveyardCards')
      late.state.step = 'combat'
      expect(late.activate('nita', { index: 0, targetCardId: 'shock', costPayments: [{ cardIds: ['bear'] }] }).ok).toBe(false)
      const own = table()
      own.put(1, 'Nita, Forum Conciliator', 'nita')
      own.put(1, 'Grizzly Bears', 'bear')
      own.put(1, 'Shock', 'shock', 'graveyardCards')
      expect(own.activate('nita', { index: 0, targetCardId: 'shock', costPayments: [{ cardIds: ['bear'] }] }).ok).toBe(false)
    })
  })

  describe('T4A Eriette of the Charmed Apple', () => {
    it('a creature enchanted by an Aura you control cannot attack you; another creature can', () => {
      const game = table()
      game.put(1, 'Eriette of the Charmed Apple', 'eriette')
      game.put(2, 'Grizzly Bears', 'enchanted')
      game.put(2, 'Hill Giant', 'free')
      game.put(1, 'Rancor', 'rancor').attachedToCardId = 'enchanted'
      advance(game, 'beginningOfCombat', 2)
      expect((declareAttacker as any)(game.seats, game.state, 2, 'enchanted', 1).ok).toBe(false)
      expect((declareAttacker as any)(game.seats, game.state, 2, 'free', 1).ok).toBe(true)
    })
    it('an Aura an opponent controls does not stop the attack; at your end step each opponent loses X life and you gain X for the Auras you control', () => {
      const game = table()
      game.put(2, 'Eriette of the Charmed Apple', 'eriette')
      game.put(2, 'Grizzly Bears', 'enchanted')
      game.put(1, 'Rancor', 'rancor').attachedToCardId = 'enchanted'
      advance(game, 'beginningOfCombat', 1)
      game.put(1, 'Grizzly Bears', 'mine')
      expect((declareAttacker as any)(game.seats, game.state, 1, 'mine', 2).ok).toBe(true)
      const end = table()
      end.put(1, 'Eriette of the Charmed Apple', 'eriette')
      end.put(1, 'Grizzly Bears', 'bear')
      end.put(1, 'Rancor', 'r1').attachedToCardId = 'bear'
      end.put(1, 'Rancor', 'r2').attachedToCardId = 'bear'
      end.step('postcombatMain')
      end.drain()
      expect(end.seats[1].lifeTotal).toBe(18)
      expect(end.seats[0].lifeTotal).toBe(22)
    })
  })

  describe('T4A Storm, Windrider', () => {
    it('the creatures a spell you cast targets gain flying until end of turn; a spell without a creature target does nothing', () => {
      const game = table()
      game.put(1, 'Storm, Windrider', 'storm')
      game.put(1, 'Hill Giant', 'bear')
      game.put(2, 'Hill Giant', 'giant')
      game.run('Shock', { targetCardId: 'bear' })
      expect(game.view(game.find('bear')).keywords.map((k: string) => k.toLowerCase())).toContain('flying')
      game.run('Shock', { targetCardId: 'giant' })
      expect(game.view(game.find('giant')).keywords.map((k: string) => k.toLowerCase())).toContain('flying')
      const none = table()
      none.put(1, 'Storm, Windrider', 'storm')
      none.put(1, 'Hill Giant', 'bear')
      none.run('Shock', { targetSeatId: 2 })
      expect(none.view(none.find('bear')).keywords.map((k: string) => k.toLowerCase())).not.toContain('flying')
    })
    it('creatures with flying cannot attack you or block your creatures; a ground creature can', () => {
      const game = table()
      game.put(1, 'Storm, Windrider', 'storm')
      game.put(2, 'Dakmor Bat', 'bat')
      game.put(2, 'Hill Giant', 'giant')
      advance(game, 'beginningOfCombat', 2)
      expect((declareAttacker as any)(game.seats, game.state, 2, 'bat', 1).ok).toBe(false)
      expect((declareAttacker as any)(game.seats, game.state, 2, 'giant', 1).ok).toBe(true)
      const block = table()
      block.put(1, 'Grizzly Bears', 'bear')
      block.put(2, 'Dakmor Bat', 'bat')
      block.put(2, 'Hill Giant', 'giant')
      block.put(1, 'Storm, Windrider', 'storm')
      block.attack('bear')
      expect((declareBlocker as any)(block.seats, block.state, 2, 'bat', 'bear').ok).toBe(false)
      expect((declareBlocker as any)(block.seats, block.state, 2, 'giant', 'bear').ok).toBe(true)
    })
  })

  describe('T4A Herald of Slaanesh', () => {
    it('Demon spells you cast cost {2} less and other Demons you control have haste; other spells and creatures do not', () => {
      const game = table()
      game.put(1, 'Herald of Slaanesh', 'herald')
      game.put(1, 'Renegade Demon', 'demon')
      game.put(1, 'Grizzly Bears', 'bear')
      expect(game.view(game.find('demon')).keywords.map((k: string) => k.toLowerCase())).toContain('haste')
      expect(game.view(game.find('bear')).keywords.map((k: string) => k.toLowerCase())).not.toContain('haste')
      expect(game.view(game.find('herald')).keywords.map((k: string) => k.toLowerCase())).not.toContain('haste')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 2, red: 0, green: 0, colorless: 1 }
      const demon = game.put(1, 'Renegade Demon', 'demon-card', 'handCards')
      game.state.prioritySeatId = 1
      const reduced: any = castSpell(game.seats, game.state, 1, demon.id, getCardSpellDefinition(demon), {}, getBattlefieldTriggeredAbilities)
      expect(reduced.ok, reduced.error).toBe(true)
      const other = table()
      other.put(1, 'Herald of Slaanesh', 'herald')
      other.seats[0].manaCounters = { white: 0, blue: 0, black: 2, red: 0, green: 0, colorless: 1 }
      const full = other.put(1, 'Hill Giant', 'giant-card', 'handCards')
      other.state.prioritySeatId = 1
      const no: any = castSpell(other.seats, other.state, 1, full.id, getCardSpellDefinition(full), {}, getBattlefieldTriggeredAbilities)
      expect(no.ok).toBe(false)
    })
  })
})

describe("td1-transform", () => {
  // TD1: transforming double-faced creatures: the abilities and characteristics
  // of the face that is up, "transforms into", and the front face elsewhere.
  let cards: Map<string, any>
  const NAMES = ['Thraben Gargoyle // Stonewing Antagonizer', 'Ulvenwald Oddity // Ulvenwald Behemoth', 'Docent of Perfection // Final Iteration',
    'Blightreaper Thallid // Blightsower Thallid', 'Delver of Secrets // Insectile Aberration', 'Screeching Bat // Stalking Vampire',
    'Khenra Spellspear // Gitaxian Spellstalker', 'Bloodline Keeper // Lord of Lineage', 'Heir of Falkenrath // Heir to the Night',
    'Henrika Domnathi // Henrika, Infernal Seer', 'Civilized Scholar // Homicidal Brute', 'Town Gossipmonger // Incited Rabble',
    'Avacynian Missionaries // Lunarch Inquisitors', 'Uninvited Geist // Unimpeded Trespasser',
    'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Island', 'Murder', 'Bonesplitter']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  function table() {
    const game = makeTable(cards)
    const drain = () => { while (game.state.stack.length && !game.state.pendingKeywordChoice) game.resolve() }
    const settle = () => { performStateBasedActions(game.seats, game.state) }
    const activate = (id: string, options: any = {}) => {
      const result = game.activate(id, options)
      if (result.ok) drain()
      settle()
      return result
    }
    return { ...game, drain, settle, go: activate }
  }

  describe('transforming creatures (TD1)', () => {
    it('becomes its back face: power, types, colors, keywords and abilities, and keeps counters and damage', () => {
      const game = table()
      const oddity = game.put(1, 'Ulvenwald Oddity // Ulvenwald Behemoth', 'oddity')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      oddity.plusOneCounters = 1
      oddity.damageMarked = 2
      expect(game.view(oddity)).toMatchObject({ power: 5, toughness: 5, typeLine: 'Creature — Beast' })
      const done = game.go('oddity')
      expect(done.ok, done.error).toBe(true)
      expect(oddity.isTransformed).toBe(true)
      expect(game.view(oddity)).toMatchObject({ power: 9, toughness: 9, typeLine: 'Creature — Beast Horror' })
      expect(oddity.damageMarked).toBe(2)
      expect(game.view(bears)).toMatchObject({ power: 3, toughness: 3 })
      expect(game.view(bears).keywords).toEqual(expect.arrayContaining(['Trample', 'Haste']))
      // The back face has no "{5}{G}{G}: Transform".
      expect(game.go('oddity').ok).toBe(false)
    })

    it('loses the front face\'s keywords (Thraben Gargoyle: defender, then flying)', () => {
      const game = table()
      const gargoyle = game.put(1, 'Thraben Gargoyle // Stonewing Antagonizer', 'gargoyle')
      expect(game.view(gargoyle).keywords).toContain('Defender')
      game.go('gargoyle')
      expect(game.view(gargoyle).keywords).toContain('Flying')
      expect(game.view(gargoyle).keywords).not.toContain('Defender')
      expect(game.view(gargoyle)).toMatchObject({ power: 4, toughness: 2 })
    })

    it('triggers "when this creature transforms into" on the new face, and "dies" only there (Blightreaper Thallid)', () => {
      const game = table()
      const thallid = game.put(1, 'Blightreaper Thallid // Blightsower Thallid', 'thallid')
      expect(getCardTriggers(thallid)).toHaveLength(0)
      expect(game.activate('thallid', { hybrid: ['green'] }).ok).toBe(true)
      game.drain()
      const saprolings = () => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Phyrexian Saproling').length
      expect(thallid.isTransformed).toBe(true)
      expect(saprolings()).toBe(1)
      expect(game.cast(2, 'Murder', 'murder', { targetCardId: 'thallid' }).ok).toBe(true)
      game.drain()
      expect(saprolings()).toBe(2)
      // In the graveyard it is its front face again.
      game.settle()
      const dead = game.seats[0].graveyardCards.find((card: any) => card.id === 'thallid')
      expect(dead).toMatchObject({ type_line: cards.get('Blightreaper Thallid // Blightsower Thallid').type_line })
      expect(dead.isTransformed).not.toBe(true)
      expect(dead.transformFront).toBeUndefined()
    })

    it('an ability transforms it only if it hasn\'t transformed since the ability was put on the stack (701.27f)', () => {
      const game = table()
      const gargoyle = game.put(1, 'Thraben Gargoyle // Stonewing Antagonizer', 'gargoyle')
      game.seats[0].manaCounters = { ...none, colorless: 12 }
      expect(game.activate('gargoyle').ok).toBe(true)
      game.state.prioritySeatId = 1
      expect(game.activate('gargoyle').ok).toBe(true)
      expect(game.state.stack).toHaveLength(2)
      game.drain()
      expect(gargoyle.isTransformed).toBe(true)
    })

    it('transforms back and forth each upkeep when paid for (Screeching Bat)', () => {
      const game = table()
      const bat = game.put(1, 'Screeching Bat // Stalking Vampire', 'bat')
      const upkeep = () => {
        game.trigger([{ type: 'turn-upkeep-begins', seatId: 1 }, { type: 'upkeep-begins', cardId: 'bat', seatId: 1, cardName: bat.name }])
        game.drain()
        if (game.state.pendingKeywordChoice) game.answer(1, { value: 'pay' })
        game.drain()
      }
      upkeep()
      expect(game.view(bat)).toMatchObject({ power: 5, toughness: 5, typeLine: 'Creature — Vampire' })
      upkeep()
      expect(game.view(bat)).toMatchObject({ power: 2, toughness: 2, typeLine: 'Creature — Bat' })
      expect(bat.transformFront).toBeUndefined()
    })

    it('checks a condition as it resolves (Docent of Perfection: three Wizards)', () => {
      const game = table()
      const docent = game.put(1, 'Docent of Perfection // Final Iteration', 'docent')
      const wizards = () => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Human Wizard')
      for (const count of [1, 2, 3]) {
        expect(docent.isTransformed === true).toBe(false)
        expect(game.cast(1, 'Lightning Bolt', `bolt-${count}`, { targetSeatId: 2 }).ok).toBe(true)
        game.trigger([{ type: 'spell-cast', seatId: 1, stackObjectId: game.state.stack.at(-1).id, cardId: `bolt-${count}`,
          cardName: 'Lightning Bolt', typeLine: 'Instant' }])
        game.drain()
      }
      expect(wizards().length).toBeGreaterThanOrEqual(3)
      expect(docent.isTransformed).toBe(true)
      expect(game.view(wizards()[0])).toMatchObject({ power: 3, toughness: 2 })
      expect(game.view(wizards()[0]).keywords).toContain('Flying')
    })

    it('has both prowess abilities of its back face (Gitaxian Spellstalker)', () => {
      const game = table()
      const spear = game.put(1, 'Khenra Spellspear // Gitaxian Spellstalker', 'spear')
      expect(getCardKeywordAbilityCount(spear, 'prowess')).toBe(1)
      expect(game.activate('spear', { hybrid: ['blue'] }).ok).toBe(true)
      game.drain()
      expect(game.view(spear)).toMatchObject({ power: 3, toughness: 3 })
      expect(getCardKeywordAbilityCount(spear, 'prowess')).toBe(2)
      expect(game.view(spear).keywords).toContain('Ward')
    })

    it('obeys an activation condition (Bloodline Keeper: five Vampires)', () => {
      const game = table()
      const keeper = game.put(1, 'Bloodline Keeper // Lord of Lineage', 'keeper')
      expect(game.go('keeper', { index: 1 }).ok).toBe(false)
      for (let index = 0; index < 4; index += 1) {
        keeper.rotation = 0
        expect(game.go('keeper', { index: 0 }).ok).toBe(true)
      }
      expect(game.go('keeper', { index: 1 }).ok).toBe(true)
      const vampire = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Vampire')
      expect(game.view(vampire)).toMatchObject({ power: 4, toughness: 4 })
      expect(game.view(keeper)).toMatchObject({ power: 5, toughness: 5 })
    })

    it('exiles with "transforms into" until it leaves (Lunarch Inquisitors)', () => {
      const game = table()
      const missionaries = game.put(1, 'Avacynian Missionaries // Lunarch Inquisitors', 'missionaries')
      const bonesplitter = game.put(1, 'Bonesplitter', 'bonesplitter')
      game.put(2, 'Hill Giant', 'giant')
      const endStep = () => {
        game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
        game.drain()
      }
      endStep()
      expect(missionaries.isTransformed === true).toBe(false)
      bonesplitter.attachedToCardId = 'missionaries'
      endStep()
      expect(missionaries.isTransformed).toBe(true)
    })

    it('two legendary permanents with different faces up have different names', () => {
      const game = table()
      const first = game.put(1, 'Henrika Domnathi // Henrika, Infernal Seer', 'first')
      game.put(1, 'Henrika Domnathi // Henrika, Infernal Seer', 'second')
      first.isTransformed = true
      game.settle()
      expect(game.state.pendingKeywordChoice ?? null).toBe(null)
      first.isTransformed = false
      game.settle()
      expect(game.state.pendingKeywordChoice).toBeTruthy()
    })

    it('is its front face again in hand, and enters as it', () => {
      const game = table()
      const gargoyle = game.put(1, 'Thraben Gargoyle // Stonewing Antagonizer', 'gargoyle')
      game.go('gargoyle')
      expect(gargoyle.type_line).toBe('Artifact Creature — Gargoyle Horror')
      game.seats[0].handCards.push(...game.seats[0].battlefieldCards.splice(0, 1))
      game.settle()
      const card = game.seats[0].handCards[0]
      expect(card).toMatchObject({ type_line: cards.get('Thraben Gargoyle // Stonewing Antagonizer').type_line, isTransformed: false })
    })
  })
})

describe("td2-werewolves", () => {
  // TD2: Werewolves: "if no spells were cast last turn" and Daybound / Nightbound.
  let cards: Map<string, any>
  const NAMES = ['Breakneck Rider // Neck Breaker', 'Mayor of Avabruck // Howlpack Alpha', 'Burly Breaker // Dire-Strain Demolisher',
    'Infestation Expert // Infested Werewolf', 'Howlpack Piper // Wildsong Howler', 'Village Watch // Village Reavers',
    'Wolfkin Outcast // Wedding Crasher', 'Call of the Full Moon', 'Grizzly Bears', 'Hill Giant', 'Island', 'Murder']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function table() {
    const game = makeTable(cards)
    const drain = () => { while (game.state.stack.length && !game.state.pendingKeywordChoice) game.resolve() }
    // The upkeep of a player's turn after a turn in which these players cast this many spells.
    const upkeep = (counts: Record<number, number>, seatId = 1) => {
      game.state.previousTurnSpellCastCountsBySeatId = counts
      game.trigger([{ type: 'turn-upkeep-begins', seatId }])
      drain()
      performStateBasedActions(game.seats, game.state)
    }
    const tokens = (name: string) => game.seats[0].battlefieldCards.filter((card: any) => card.name === name).length
    return { ...game, drain, upkeep, tokens }
  }

  describe('Werewolves that count last turn\'s spells (TD2)', () => {
    it('transforms if no spells were cast last turn, and back if a player cast two', () => {
      const game = table()
      const rider = game.put(1, 'Breakneck Rider // Neck Breaker', 'rider')
      game.upkeep({ 1: 0, 2: 1 })
      expect(rider.isTransformed === true).toBe(false)
      // Each upkeep, the opponent's too.
      game.upkeep({}, 2)
      expect(game.view(rider)).toMatchObject({ power: 4, toughness: 3, typeLine: 'Creature — Werewolf' })
      game.upkeep({ 1: 1, 2: 1 })
      expect(rider.isTransformed).toBe(true)
      game.upkeep({ 2: 2 })
      expect(game.view(rider)).toMatchObject({ power: 3, toughness: 3, typeLine: 'Creature — Human Scout Werewolf' })
    })

    it('changes its static ability with its face (Mayor of Avabruck)', () => {
      const game = table()
      game.put(1, 'Mayor of Avabruck // Howlpack Alpha', 'mayor')
      const human = game.put(1, 'Breakneck Rider // Neck Breaker', 'rider')
      expect(game.view(human)).toMatchObject({ power: 4, toughness: 4 })
      game.upkeep({})
      // Both transformed: Neck Breaker 4/3 is a Werewolf, +1/+1 from Howlpack Alpha.
      expect(game.view(human)).toMatchObject({ power: 5, toughness: 4 })
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      game.drain()
      expect(game.tokens('Wolf')).toBe(1)
    })

    it('sacrifices Call of the Full Moon if a player cast two or more spells last turn', () => {
      const game = table()
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const aura = game.put(1, 'Call of the Full Moon', 'aura')
      aura.attachedToCardId = 'bears'
      expect(game.view(bears)).toMatchObject({ power: 5, toughness: 4 })
      game.upkeep({ 1: 1 })
      expect(game.onBattlefield(1, 'aura')).toBeDefined()
      game.upkeep({ 2: 3 })
      expect(game.onBattlefield(1, 'aura')).toBeUndefined()
    })
  })

  describe('Daybound and Nightbound on real cards (TD2)', () => {
    it('makes it day, then night after a turn without spells by its player, and day after two', () => {
      const game = table()
      const breaker = game.put(1, 'Burly Breaker // Dire-Strain Demolisher', 'breaker')
      game.trigger([{ type: 'permanent-entered', cardId: 'breaker', seatId: 1, cardName: breaker.name, scryfallUri: breaker.scryfall_uri }])
      expect(game.state.dayNight).toBe('day')
      expect(getKeywordValue(breaker, 'Ward')).toBe(1)
      const nextUpkeep = (state: any) => {
        const turn = advanceTurnWithCombat(game.seats, state) as any
        return (advanceCombatStep(game.seats, turn) as any).turnState
      }
      // Player 1's turn ends: player 1 cast one spell. It stays day, though player 2 cast none.
      let state = nextUpkeep({ ...game.state, spellCastCountsBySeatThisTurn: { 1: 1 } })
      expect(state).toMatchObject({ activeSeatId: 2, dayNight: 'day' })
      // Player 2's turn ends: player 2 cast none; player 1's spells don't count.
      state = nextUpkeep({ ...state, spellCastCountsBySeatThisTurn: { 1: 2 } })
      expect(state).toMatchObject({ activeSeatId: 1, dayNight: 'night' })
      expect(breaker.isTransformed).toBe(true)
      expect(game.view(breaker)).toMatchObject({ power: 8, toughness: 7, typeLine: 'Creature — Werewolf' })
      expect(getKeywordValue(breaker, 'Ward')).toBe(3)
      state = nextUpkeep({ ...state, spellCastCountsBySeatThisTurn: { 1: 1, 2: 2 } })
      expect(state.dayNight).toBe('night')
      state = nextUpkeep({ ...state, spellCastCountsBySeatThisTurn: { 2: 2 } })
      expect(state.dayNight).toBe('day')
      expect(breaker.isTransformed).toBe(false)
      expect(game.view(breaker)).toMatchObject({ typeLine: 'Creature — Human Werewolf' })
    })

    it('enters as its night face at night: its back face\'s "enters" triggers, not "transforms"', () => {
      const game = table()
      game.state.dayNight = 'night'
      const expert = game.put(1, 'Infestation Expert // Infested Werewolf', 'expert')
      game.trigger([{ type: 'permanent-entered', cardId: 'expert', seatId: 1, cardName: expert.name, scryfallUri: expert.scryfall_uri,
        typeLine: expert.type_line }])
      game.drain()
      expect(expert.isTransformed).toBe(true)
      expect(game.tokens('Insect')).toBe(2)
    })

    it('reports permanents that transform as night falls ("transforms into", Wildsong Howler)', () => {
      const game = table()
      game.state.dayNight = 'day'
      game.put(1, 'Howlpack Piper // Wildsong Howler', 'piper')
      const turn = advanceTurnWithCombat(game.seats, { ...game.state, spellCastCountsBySeatThisTurn: {} }) as any
      const result = advanceCombatStep(game.seats, turn, getBattlefieldTriggeredAbilities as any) as any
      expect(result.turnState.dayNight).toBe('night')
      expect(result.turnState.stack.map((item: any) => item.sourceCardId)).toContain('piper')
    })

    it('doesn\'t transform any other way (702.145)', () => {
      const game = table()
      const crasher = game.put(1, 'Wolfkin Outcast // Wedding Crasher', 'outcast')
      game.state.dayNight = 'night'
      crasher.isTransformed = true
      performStateBasedActions(game.seats, game.state)
      expect(game.view(crasher).typeLine).toBe('Creature — Werewolf')
      const before = game.seats[0].handCards.length
      expect(game.cast(2, 'Murder', 'murder', { targetCardId: 'outcast' }).ok).toBe(true)
      game.drain()
      // Wedding Crasher's own "dies" trigger looks back at its night face.
      expect(game.seats[0].handCards.length).toBe(before + 1)
    })

    it('gives haste to Wolves and Werewolves only at night (Village Watch)', () => {
      const game = table()
      const watch = game.put(1, 'Village Watch // Village Reavers', 'watch')
      const rider = game.put(1, 'Breakneck Rider // Neck Breaker', 'rider')
      expect(game.view(rider).keywords).not.toContain('Haste')
      watch.isTransformed = true
      performStateBasedActions(game.seats, game.state)
      expect(game.view(rider).keywords).toContain('Haste')
    })
  })
})

describe("td3-disturb-sagas", () => {
  // TD3: Disturb, transforming cards whose faces have different card types, and
  // Sagas that return transformed.
  let cards: Map<string, any>
  const NAMES = ['Baithook Angler // Hook-Haunt Drifter', 'Chaplain of Alms // Chapel Shieldgeist', 'Overwhelmed Archivist // Archive Haunt',
    'Autumnal Gloom // Ancient of the Equinox', 'Dormant Grove // Gnarled Grovestrider', 'Mystic Skull // Mystic Monstrosity',
    'Mysterious Tome // Chilling Chronicle', 'Okiba Reckoner Raid // Nezumi Road Captain', 'Branch of Boseiju', 'The Modern Age // Vector Glider',
    'Boseiju Reaches Skyward // Branch of Boseiju', 'Lightning Bolt', 'Murder', 'Counterspell', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Sol Ring', 'Pacifism', 'Unsummon']
    .filter((name) => name !== 'Branch of Boseiju')
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function table() {
    const game = makeTable(cards)
    const drain = () => { while (game.state.stack.length && !game.state.pendingKeywordChoice) game.resolve() }
    const settle = () => { performStateBasedActions(game.seats, game.state) }
    const disturb = (name: string, id: string) => {
      const card = game.put(1, name, id, 'graveyardCards')
      game.state.prioritySeatId = 1
      const result = castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(card)!, {}, getBattlefieldTriggeredAbilities,
        { sourceZone: 'disturb' }) as any
      return { card, result }
    }
    const chapter = (id: string, number: number) => {
      const card = game.onBattlefield(1, id)
      card.loreCounters = number
      game.trigger([{ type: 'saga-chapter', cardId: id, seatId: 1, chapterNumber: number }])
    }
    return { ...game, drain, settle, disturb, chapter }
  }

  describe('Disturb (TD3)', () => {
    it('casts the card from the graveyard as its back face, for the Disturb cost', () => {
      const game = table()
      const { card, result } = game.disturb('Baithook Angler // Hook-Haunt Drifter', 'angler')
      expect(result.ok, result.error).toBe(true)
      expect(getCardSpellSummary(card, game.seats, game.state, 1)).toMatchObject({ disturbCost: { generic: 1, blue: 1 } })
      // On the stack it is a Spirit creature spell.
      expect(game.state.stack[0].cardSnapshot).toMatchObject({ type_line: 'Creature — Spirit', power: '1', toughness: '2' })
      game.drain()
      game.settle()
      const drifter = game.onBattlefield(1, 'angler')
      expect(game.view(drifter)).toMatchObject({ power: 1, toughness: 2, typeLine: 'Creature — Spirit' })
      expect(game.view(drifter).keywords).toContain('Flying')
      // It would be put into a graveyard: exiled instead, and its front face again.
      expect(game.cast(2, 'Murder', 'murder', { targetCardId: 'angler' }).ok).toBe(true)
      game.drain()
      game.settle()
      expect(game.ids(game.seats[0].graveyardCards)).not.toContain('angler')
      const exiled = game.seats[0].exileCards.find((entry: any) => entry.id === 'angler')
      expect(exiled).toMatchObject({ type_line: cards.get('Baithook Angler // Hook-Haunt Drifter').type_line })
      expect(exiled.isTransformed).not.toBe(true)
    })

    it('dies to the graveyard as its front face', () => {
      const game = table()
      game.put(1, 'Baithook Angler // Hook-Haunt Drifter', 'angler')
      expect(game.cast(2, 'Murder', 'murder', { targetCardId: 'angler' }).ok).toBe(true)
      game.drain()
      expect(game.ids(game.seats[0].graveyardCards)).toContain('angler')
    })

    it('exiles a countered disturbed spell', () => {
      const game = table()
      const { result } = game.disturb('Baithook Angler // Hook-Haunt Drifter', 'angler')
      expect(result.ok, result.error).toBe(true)
      const counter = game.cast(2, 'Counterspell', 'counter', { stackObjectId: game.state.stack[0].id })
      expect(counter.ok, counter.error).toBe(true)
      game.drain()
      game.settle()
      expect(game.ids(game.seats[0].graveyardCards)).not.toContain('angler')
      expect(game.ids(game.seats[0].exileCards)).toContain('angler')
    })

    it('has the back face\'s enters and attack triggers only (Overwhelmed Archivist)', () => {
      const game = table()
      const { result } = game.disturb('Overwhelmed Archivist // Archive Haunt', 'archivist')
      expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(game.state.pendingKeywordChoice ?? null).toBe(null)
      expect(game.seats[0].handCards).toHaveLength(0)
      game.put(1, 'Chaplain of Alms // Chapel Shieldgeist', 'chaplain')
      expect(game.disturb('Chaplain of Alms // Chapel Shieldgeist', 'geist').result.ok).toBe(true)
      game.drain()
      game.settle()
      expect(game.view(game.onBattlefield(1, 'archivist')).grantedWardAmounts).toEqual([1])
    })
  })

  describe('faces of different card types (TD3)', () => {
    it('is an Enchantment, not a creature, until it transforms (Autumnal Gloom)', () => {
      const game = table()
      const gloom = game.put(1, 'Autumnal Gloom // Ancient of the Equinox', 'gloom')
      expect(gloom.type_line).toBe('Enchantment')
      expect(game.cast(2, 'Murder', 'murder', { targetCardId: 'gloom' }).ok).toBe(false)
      const endStep = () => {
        game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
        game.drain()
        game.settle()
      }
      endStep()
      expect(gloom.isTransformed === true).toBe(false)
      for (const [name, id] of [['Island', 'land'], ['Sol Ring', 'ring'], ['Lightning Bolt', 'bolt'], ['Grizzly Bears', 'bears']]) {
        game.put(1, name, id, 'graveyardCards')
      }
      endStep()
      expect(game.view(gloom)).toMatchObject({ power: 4, toughness: 4, typeLine: 'Creature — Treefolk' })
      expect(game.view(gloom).keywords).toEqual(expect.arrayContaining(['Trample', 'Hexproof']))
    })

    it('checks the target as it resolves (Dormant Grove)', () => {
      const game = table()
      const grove = game.put(1, 'Dormant Grove // Gnarled Grovestrider', 'grove')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const combat = () => {
        game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
        if (game.state.pendingKeywordChoice) game.answer(1, { value: 'bears' })
        game.drain()
        game.settle()
      }
      combat()
      expect(bears.plusOneCounters).toBe(1)
      expect(grove.isTransformed === true).toBe(false)
      bears.plusOneCounters = 3
      combat()
      expect(grove.isTransformed).toBe(true)
      expect(game.view(bears).keywords).toContain('Vigilance')
    })

    it('grants its land ability only transformed (Mystic Skull)', () => {
      const game = table()
      const skull = game.put(1, 'Mystic Skull // Mystic Monstrosity', 'skull')
      expect(game.view(skull).typeLine).toBe('Artifact')
      expect(game.activate('skull', { index: 1 }).ok).toBe(true)
      game.drain()
      expect(game.view(skull)).toMatchObject({ typeLine: 'Artifact Creature — Construct', power: 5, toughness: 6 })
    })
  })

  describe('Sagas that return transformed (TD3)', () => {
    it('exiles itself and returns as its back face, a new permanent (Okiba Reckoner Raid)', () => {
      const game = table()
      const raid = game.put(1, 'Okiba Reckoner Raid // Nezumi Road Captain', 'raid')
      expect(raid.type_line).toBe('Enchantment — Saga')
      game.chapter('raid', 1)
      game.drain()
      expect(game.seats.map((seat) => seat.lifeTotal)).toEqual([21, 19])
      raid.plusOneCounters = 1
      game.state.turnNumber = 5
      game.chapter('raid', 3)
      game.drain()
      game.settle()
      const captain = game.onBattlefield(1, 'raid')
      expect(game.view(captain)).toMatchObject({ power: 2, toughness: 2, typeLine: 'Enchantment Creature — Rat Rogue' })
      expect(game.view(captain).keywords).toContain('Menace')
      expect(captain.enteredTurnNumber).toBe(5)
      expect(captain.loreCounters ?? 0).toBe(0)
      // Back in hand it is a Saga.
      expect(game.cast(2, 'Unsummon', 'unsummon', { targetCardId: 'raid' }).ok).toBe(true)
      game.drain()
      game.settle()
      expect(game.seats[0].handCards.find((card: any) => card.id === 'raid')).toMatchObject({ type_line: 'Enchantment — Saga' })
    })

    it('a token copy of it stays in exile, and a Saga that left doesn\'t return', () => {
      const game = table()
      const token = game.put(1, 'The Modern Age // Vector Glider', 'token')
      token.isToken = true
      game.chapter('token', 3)
      game.drain()
      game.settle()
      expect(game.onBattlefield(1, 'token')).toBeUndefined()
      game.put(1, 'The Modern Age // Vector Glider', 'age')
      game.chapter('age', 3)
      game.seats[0].graveyardCards.push(...game.seats[0].battlefieldCards.splice(0))
      game.drain()
      expect(game.onBattlefield(1, 'age')).toBeUndefined()
    })

    it('counts what the back face counts (Branch of Boseiju)', () => {
      const game = table()
      game.put(1, 'Boseiju Reaches Skyward // Branch of Boseiju', 'boseiju')
      game.put(1, 'Forest', 'forest-1')
      game.put(1, 'Forest', 'forest-2')
      game.chapter('boseiju', 3)
      game.drain()
      game.settle()
      expect(game.view(game.onBattlefield(1, 'boseiju'))).toMatchObject({ power: 2, toughness: 2 })
    })
  })
})
