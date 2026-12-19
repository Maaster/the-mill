// Consolidated test suite (8 original files).
import '../server/engine/index.mjs'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardKeywordAbilitySummary, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { craftMaterialsOf } from '../server/engine/craft.mjs'
import { defaultRandomInt, resetRandomIntForTests, setRandomIntForTests } from '../server/engine/random.mjs'
import { activateKeywordAbility as __imp_0_activateKeywordAbility } from '../server/rules-casting.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { activateKeywordAbility as __imp_1_activateKeywordAbility, activateLandAbility } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice } from '../server/rules-resolution.mjs'
import { canSacrificePermanentForRules, expireEndOfTurnEffects, sacrificePermanentForRules } from '../server/rules-state.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { craftTable as b2Table, EMPTY, pool } from './support/table-helpers'
import { castOfferTable as b24Table } from './support/family-table'
import { nextStep } from './support/combat-table'
import { attack } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("b23d-control-changes", () => {
  // B23D: control changes with durations and conditions.
  const NAMES = ["Evil's Thrall", 'Cultural Exchange', 'Jon Irenicus, Shattered One', 'Stilt-Man, Towering Terror', 'Pacifism', 'Forest', 'Yes Man, Personal Securitron', 'Volatile Stormdrake', 'Juxtapose', 'Serra Angel', 'Mind Stone', 'Ornithopter', 'Twist Allegiance', 'Reins of Power', 'Sol Ring', 'Loki, the Deceiver', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const empty = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const turnTo = (game: any, endingSeatId: number) => { game.step('endStep', endingSeatId); game.drain(); game.step('cleanup', endingSeatId); expect(game.state.activeSeatId).toBe(endingSeatId === 1 ? 2 : 1) }

  describe("B23D Evil's Thrall", () => {
    const steal = (target: string, villain: boolean) => {
      const game: any = familyTable(cards)
      if (villain) game.put(1, 'Loki, the Deceiver', 'loki')
      game.put(2, 'Grizzly Bears', 'bears').rotation = 90; game.put(2, 'Hill Giant', 'giant').rotation = 90
      game.seats[0].manaCounters = { ...empty, red: 1, colorless: 2 }
      const cast = game.castRaw(1, "Evil's Thrall", 'thrall', { targetCardId: target })
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((value) => value === 0)).toBe(true)
      game.drain()
      expect(game.seatOf(target)).toBe(1)
      expect(game.find(target).rotation).toBe(0)
      expect(game.view(game.find(target)).keywords).toContain('Haste')
      return game
    }
    it('{2}{R}: control until end of turn without a Villain of greater mana value', () => {
      const game = steal('bears', false)
      turnTo(game, 1)
      expect(game.seatOf('bears')).toBe(2)
      // Loki (mana value 4) is not greater than the Giant (4).
      const giant = steal('giant', true)
      turnTo(giant, 1)
      expect(giant.seatOf('giant')).toBe(2)
    })
    it('with a Villain of greater mana value: until the end of your next turn', () => {
      const game = steal('bears', true)
      turnTo(game, 1)
      expect(game.seatOf('bears')).toBe(1)
      expect(game.view(game.find('bears')).keywords).not.toContain('Haste')
      turnTo(game, 2)
      expect(game.seatOf('bears')).toBe(1)
      turnTo(game, 1)
      expect(game.seatOf('bears')).toBe(2)
    })
  })

  describe('B23D Twist Allegiance and Reins of Power', () => {
    const setup = () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'mine').rotation = 90; game.put(1, 'Hill Giant', 'mine2')
      game.put(2, 'Grizzly Bears', 'theirs').rotation = 90; game.put(2, 'Sol Ring', 'ring')
      return game
    }
    for (const [name, cost] of [['Twist Allegiance', { red: 1, colorless: 6 }], ['Reins of Power', { blue: 2, colorless: 2 }]] as const) {
      it(`${name}: you and target opponent swap all creatures until end of turn, untapped with haste (not noncreatures)`, () => {
        const game = setup()
        game.seats[0].manaCounters = { ...empty, ...cost }
        expect(game.castRaw(1, name, 'self', { targetSeatId: 1 }).ok).toBe(false)
        game.seats[0].manaCounters = { ...empty, ...cost }
        const cast = game.castRaw(1, name, 'spell', { targetSeatId: 2 })
        expect(cast.ok, cast.error).toBe(true)
        expect(Object.values(game.seats[0].manaCounters).every((value) => value === 0)).toBe(true)
        game.drain()
        expect(game.seatOf('theirs')).toBe(1)
        expect(game.seatOf('mine')).toBe(2)
        expect(game.seatOf('mine2')).toBe(2)
        expect(game.seatOf('ring')).toBe(2)
        expect(game.find('mine').rotation).toBe(0)
        expect(game.find('theirs').rotation).toBe(0)
        expect(game.view(game.find('theirs')).keywords).toContain('Haste')
        expect(game.view(game.find('mine2')).keywords).toContain('Haste')
        turnTo(game, 1)
        expect(game.seatOf('theirs')).toBe(2)
        expect(game.seatOf('mine')).toBe(1)
        expect(game.seatOf('mine2')).toBe(1)
      })
    }
  })

  describe('B23D Juxtapose', () => {
    it('{3}{U}: swaps the greatest-mana-value creatures (ties chosen by their controller), then the artifacts', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.put(1, 'Sol Ring', 'ring'); game.put(1, 'Mind Stone', 'stone')
      game.put(2, 'Serra Angel', 'angel'); game.put(2, 'Hill Giant', 'giant2'); game.put(2, 'Ornithopter', 'thopter'); game.put(2, 'Grizzly Bears', 'bears2')
      game.put(2, 'Hill Giant', 'giant3')
      game.seats[0].manaCounters = { ...empty, blue: 1, colorless: 3 }
      const cast = game.castRaw(1, 'Juxtapose', 'jux', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((value) => value === 0)).toBe(true)
      game.resolve()
      // Your creature: the Giant only (mana value 4); theirs: the Angel (5). Artifacts: your Mind Stone (2) vs their Ornithopter (0), the Giant creature... no artifact ties.
      game.drain()
      expect(game.seatOf('giant')).toBe(2)
      expect(game.seatOf('angel')).toBe(1)
      expect(game.seatOf('stone')).toBe(2)
      expect(game.seatOf('thopter')).toBe(1)
      expect(game.seatOf('ring')).toBe(1)
      expect(game.seatOf('bears')).toBe(1)
    })
    it('a tie is chosen by its controller; no artifact on one side exchanges no artifacts', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Serra Angel', 'angel'); game.put(1, 'Sol Ring', 'ring')
      game.put(2, 'Hill Giant', 'giant2'); game.put(2, 'Hill Giant', 'giant3')
      game.run('Juxtapose', { targetSeatId: 2 }, {}, ['giant3'])
      expect(game.seatOf('giant3')).toBe(1)
      expect(game.seatOf('giant2')).toBe(2)
      expect(game.seatOf('angel')).toBe(2)
      expect(game.seatOf('ring')).toBe(1)
    })
  })

  describe('B23D Volatile Stormdrake', () => {
    const setup = () => {
      const game: any = familyTable(cards)
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears')
      game.seats[0].manaCounters = { ...empty, blue: 1, colorless: 1 }
      const cast = game.castRaw(1, 'Volatile Stormdrake', 'drake')
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((value) => value === 0)).toBe(true)
      game.drain()
      return game
    }
    it('{1}{U}: enters, exchanged for an opponent\'s creature; four energy; pay energy equal to its mana value or sacrifice it', () => {
      const keep = setup()
      // Already resolved with the first target (the Giant, mana value 4) and the first answer (pay).
      expect(keep.seatOf('drake')).toBe(2)
      expect(keep.seatOf('giant')).toBe(1)
      expect(keep.seats[0].energyCounters).toBe(0)
      const declined: any = familyTable(cards)
      declined.put(2, 'Grizzly Bears', 'bears')
      declined.run('Volatile Stormdrake', {}, {}, ['bears', 'no'])
      expect(declined.seatOf('Volatile Stormdrake-spell')).toBe(2)
      expect(declined.zone(2, 'graveyardCards')).toContain('bears')
      expect(declined.seats[0].energyCounters).toBe(4)
    })
    it('too little energy: sacrificed; the Stormdrake flickered before it resolves: no exchange, no energy', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Serra Angel', 'angel')
      game.seats[0].energyCounters = 0
      game.run('Volatile Stormdrake', {}, {}, ['angel'])
      // 4 energy < mana value 5: the Angel is sacrificed (put into its owner's graveyard).
      expect(game.zone(2, 'graveyardCards')).toContain('angel')
      expect(game.seats[0].energyCounters).toBe(4)
      const flicker: any = familyTable(cards)
      flicker.put(2, 'Grizzly Bears', 'bears')
      flicker.cast('Volatile Stormdrake')
      flicker.resolve()
      flicker.answer(1, { value: 'bears' })
      flicker.find('Volatile Stormdrake-spell').battlefieldExits = 1
      flicker.drain()
      expect(flicker.seatOf('bears')).toBe(2)
      expect(flicker.seatOf('Volatile Stormdrake-spell')).toBe(1)
      expect(flicker.seats[0].energyCounters ?? 0).toBe(0)
    })
  })

  describe('B23D Yes Man, Personal Securitron', () => {
    it('{T} on your turn: an opponent gains control; you draw two and it gets a quest counter; leaving, its owner gets tapped Soldiers per counter', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Yes Man, Personal Securitron', 'yes')
      expect(game.activate('yes', { targetSeatId: 1 }).ok).toBe(false)
      game.act('yes', { targetSeatId: 2 })
      expect(game.seatOf('yes')).toBe(2)
      expect(game.seats[0].handCards).toHaveLength(2)
      expect(game.seats[1].handCards).toHaveLength(0)
      expect(getCounterAmount(game.find('yes'), 'quest')).toBe(1)
      // Their turn: they activate it to give it back; you (its owner) get it with a second counter, they draw.
      Object.assign(game.state, { activeSeatId: 2, prioritySeatId: 2, turnNumber: 3, cardsEnteredOrChangedControlThisTurn: [] })
      game.find('yes').rotation = 0
      game.act('yes', { seatId: 2, targetSeatId: 1 })
      expect(game.seatOf('yes')).toBe(1)
      expect(game.seats[1].handCards).toHaveLength(2)
      // Not during an opponent's turn.
      game.find('yes').rotation = 0
      expect(game.activate('yes', { targetSeatId: 2 }).ok).toBe(false)
      // It dies under its owner: two tapped Soldiers for its owner.
      game.kill('yes')
      game.drain()
      const soldiers = game.tokens(1, 'Soldier')
      expect(soldiers).toHaveLength(2)
      expect(soldiers.every((token: any) => token.rotation === 90)).toBe(true)
    })
    it('dying under an opponent: its owner (not that opponent) creates the Soldiers', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Yes Man, Personal Securitron', 'yes')
      game.act('yes', { targetSeatId: 2 })
      game.kill('yes')
      game.drain()
      expect(game.tokens(1, 'Soldier')).toHaveLength(1)
      expect(game.tokens(2, 'Soldier')).toHaveLength(0)
    })
  })

  describe('B23D Stilt-Man, Towering Terror', () => {
    it('its combat damage to a player: control of their noncreature, nonland permanent until the end of your next turn, and it can\'t be sacrificed until then', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Stilt-Man, Towering Terror', 'stilt')
      game.put(2, 'Sol Ring', 'ring'); game.put(2, 'Forest', 'forest'); game.put(2, 'Grizzly Bears', 'bears')
      game.attack('stilt')
      game.dealCombatDamage()
      expect(game.seats[1].lifeTotal).toBe(16)
      // Only the Sol Ring is a noncreature, nonland permanent: chosen for you.
      game.drain()
      expect(game.seatOf('ring')).toBe(1)
      expect(canSacrificePermanentForRules(game.seats, 'ring')).toBe(false)
      turnTo(game, 1)
      expect(game.seatOf('ring')).toBe(1)
      expect(canSacrificePermanentForRules(game.seats, 'ring')).toBe(false)
      turnTo(game, 2)
      expect(game.seatOf('ring')).toBe(1)
      turnTo(game, 1)
      expect(game.seatOf('ring')).toBe(2)
      expect(canSacrificePermanentForRules(game.seats, 'ring')).toBe(true)
    })
    it('a non-Villain dealing the damage does nothing', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Stilt-Man, Towering Terror', 'stilt'); game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Sol Ring', 'ring')
      game.attack('mine')
      game.dealCombatDamage()
      game.drain()
      expect(game.seatOf('ring')).toBe(2)
    })
  })

  describe('B23D Jon Irenicus, Shattered One', () => {
    it('your end step: the opponent gets your creature with two +1/+1 counters, tapped, goaded for the game, unsacrificeable; it attacking draws you a card', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Jon Irenicus, Shattered One', 'jon'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      game.step('postcombatMain', 1)
      expect(game.state.step).toBe('endStep')
      expect(game.offered()).toEqual(['2'])
      game.answer(1, { value: '2' })
      expect(game.offered()).toEqual(expect.arrayContaining(['jon', 'bears']))
      expect(game.offered()).not.toContain('giant')
      game.drain(['bears'])
      expect(game.seatOf('bears')).toBe(2)
      expect(getCounterAmount(game.find('bears'), '+1/+1')).toBe(2)
      expect(game.find('bears').rotation).toBe(90)
      expect(canSacrificePermanentForRules(game.seats, 'bears')).toBe(false)
      expect(JSON.stringify(game.find('bears'))).toContain('goad')
      // Their creature it attacks with (theirs, you own it): you draw; their own Giant attacking draws nothing.
      const hand = game.seats[0].handCards.length
      game.find('bears').rotation = 0
      game.state.cardsEnteredOrChangedControlThisTurn = []
      game.attackAs(2, 'bears', 'giant')
      game.drain()
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      turnTo(game, 2); turnTo(game, 1)
      expect(canSacrificePermanentForRules(game.seats, 'bears')).toBe(false)
    })
    it('up to one: no creature chosen gives nothing', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Jon Irenicus, Shattered One', 'jon'); game.put(1, 'Grizzly Bears', 'bears')
      game.step('postcombatMain', 1)
      game.answer(1, { value: '2' })
      game.drain(['decline'])
      expect(game.seatOf('bears')).toBe(1)
    })
  })

  describe('B23D Cultural Exchange', () => {
    it('{4}{U}{U}: two of the first player\'s creatures for two of the other\'s, for good', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'b1'); game.put(1, 'Grizzly Bears', 'b2'); game.put(1, 'Hill Giant', 'g1')
      game.put(2, 'Serra Angel', 'a1'); game.put(2, 'Hill Giant', 'g2'); game.put(2, 'Ornithopter', 't1')
      game.seats[0].manaCounters = { ...empty, blue: 2, colorless: 4 }
      const cast = game.castRaw(1, 'Cultural Exchange', 'exchange', { targetSeatId: 1, secondTargetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((value) => value === 0)).toBe(true)
      game.drain(['2', ['b1', 'b2'], ['a1', 'g2']])
      expect(game.seatOf('b1')).toBe(2); expect(game.seatOf('b2')).toBe(2)
      expect(game.seatOf('a1')).toBe(1); expect(game.seatOf('g2')).toBe(1)
      expect(game.seatOf('g1')).toBe(1); expect(game.seatOf('t1')).toBe(2)
      turnTo(game, 1)
      expect(game.seatOf('a1')).toBe(1)
    })
    it('at most as many as the player with fewer creatures; the same player twice is not allowed', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'b1'); game.put(1, 'Grizzly Bears', 'b2'); game.put(2, 'Serra Angel', 'a1')
      expect(game.cast('Cultural Exchange', { targetSeatId: 1, secondTargetSeatId: 1 }).ok).toBe(false)
      game.cast('Cultural Exchange', { targetSeatId: 1, secondTargetSeatId: 2 })
      game.resolve()
      expect(game.choice().decision.max).toBe(1)
    })
  })
})

describe("b23h-control-change-triggers", () => {
  // B23H: control changes as events (temporary control ending at cleanup too).
  beforeAll(() => {
    setRandomIntForTests(() => 0)
  })
  const NAMES = ['Zidane, Tantalus Thief', 'Risky Move', 'Ogre Geargrabber', 'Stolen Uniform', "Evil's Thrall", 'Grizzly Bears', 'Hill Giant', 'Short Sword', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const empty = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const endTurn = (game: any, seatId: number) => { game.step('endStep', seatId); game.drain(); game.step('cleanup', seatId) }

  describe('B23H Zidane, Tantalus Thief', () => {
    it('{3}{R}{W} enters: an opponent\'s creature until end of turn, untapped, lifelink and haste; its return to them makes you a Treasure', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Hill Giant', 'giant').rotation = 90
      game.seats[0].manaCounters = { ...empty, red: 1, white: 1, colorless: 3 }
      const cast = game.castRaw(1, 'Zidane, Tantalus Thief', 'zidane')
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((value) => value === 0)).toBe(true)
      game.drain()
      expect(game.seatOf('giant')).toBe(1)
      expect(game.find('giant').rotation).toBe(0)
      expect(game.view(game.find('giant')).keywords).toEqual(expect.arrayContaining(['Lifelink', 'Haste']))
      // You gaining control is not "an opponent gains control from you".
      expect(game.tokens(1, 'Treasure')).toHaveLength(0)
      endTurn(game, 1)
      game.drain()
      expect(game.seatOf('giant')).toBe(2)
      expect(game.tokens(1, 'Treasure')).toHaveLength(1)
      expect(game.tokens(2, 'Treasure')).toHaveLength(0)
    })
    it('an opponent stealing your creature (Evil\'s Thrall) makes you a Treasure', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Zidane, Tantalus Thief', 'zidane'); game.put(1, 'Grizzly Bears', 'bears')
      Object.assign(game.state, { activeSeatId: 2, prioritySeatId: 2 })
      expect(game.cast("Evil's Thrall", { targetCardId: 'bears' }, {}, 2).ok).toBe(true)
      game.drain()
      expect(game.seatOf('bears')).toBe(2)
      expect(game.tokens(1, 'Treasure')).toHaveLength(1)
    })
  })

  describe('B23H Risky Move', () => {
    it('{3}{R}{R}{R}: each player\'s upkeep gives it to that player; gaining it from another player flips a coin: lost, an opponent gets your creature', () => {
      const game: any = familyTable(cards)
      game.seats[0].manaCounters = { ...empty, red: 3, colorless: 3 }
      const cast = game.castRaw(1, 'Risky Move', 'risky')
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((value) => value === 0)).toBe(true)
      game.drain()
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Grizzly Bears', 'bears')
      // Seat 2's upkeep: seat 2 gains control of it, then flips (mocked: lost) and you get their Giant.
      endTurn(game, 1)
      expect(game.state.activeSeatId).toBe(2)
      game.step('untap', 2)
      expect(game.state.step).toBe('upkeep')
      game.drain()
      expect(game.seatOf('risky')).toBe(2)
      game.drain()
      expect(game.seatOf('giant')).toBe(1)
      // Your own upkeep while you already... it goes back to you: you flip and lose, your creature goes to seat 2.
      endTurn(game, 2)
      game.step('untap', 1)
      game.drain()
      expect(game.seatOf('risky')).toBe(1)
      expect([game.seatOf('bears'), game.seatOf('giant')]).toContain(2)
    })
  })

  describe('B23H Ogre Geargrabber and Stolen Uniform', () => {
    it('Ogre Geargrabber attacks: an opponent\'s Equipment until end of turn attached to it; when control returns, it is unattached', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Ogre Geargrabber', 'ogre'); game.put(2, 'Short Sword', 'sword'); game.put(2, 'Grizzly Bears', 'bears')
      game.find('sword').attachedToCardId = 'bears'
      game.attack('ogre')
      game.drain()
      expect(game.seatOf('sword')).toBe(1)
      expect(game.find('sword').attachedToCardId).toBe('ogre')
      expect(game.view(game.find('ogre')).power).toBe(5)
      endTurn(game, 1)
      game.drain()
      expect(game.seatOf('sword')).toBe(2)
      expect(game.find('sword').attachedToCardId).toBeUndefined()
    })
    it('Stolen Uniform {U}: an Equipment attached to your creature this turn; unattached as control returns', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Short Sword', 'sword'); game.put(2, 'Hill Giant', 'giant')
      game.seats[0].manaCounters = { ...empty, blue: 1 }
      expect(game.castRaw(1, 'Stolen Uniform', 'bad', { targetCardId: 'giant', secondTargetCardId: 'sword' }).ok).toBe(false)
      game.seats[0].manaCounters = { ...empty, blue: 1 }
      const cast = game.castRaw(1, 'Stolen Uniform', 'uniform', { targetCardId: 'bears', secondTargetCardId: 'sword' })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.blue).toBe(0)
      game.drain()
      expect(game.seatOf('sword')).toBe(1)
      expect(game.find('sword').attachedToCardId).toBe('bears')
      expect(game.view(game.find('bears')).power).toBe(3)
      endTurn(game, 1)
      game.drain()
      expect(game.seatOf('sword')).toBe(2)
      expect(game.find('sword').attachedToCardId).toBeUndefined()
    })
  })
  afterAll(() => { resetRandomIntForTests() })
})

describe("b24a-evidence-and-plot", () => {
  const activateKeywordAbility = __imp_0_activateKeywordAbility
  // B24A: collect evidence as a cost and an effect, "whenever you collect evidence", "when this card becomes plotted".
  const NAMES = ['Forensic Researcher', 'Surveillance Monitor', 'Evidence Examiner', 'Sample Collector', 'Incinerator of the Guilty', 'Aloe Alchemist',
    'Longhorn Sharpshooter', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Sol Ring', 'Analyze the Pollen', 'Liliana of the Veil', 'Axebane Ferox', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  // The family table, with answers that queue the triggers of what the answer resolves (as the server does).
  const table = () => {
    const game = familyTable(cards) as any
    game.seats[0].mainDeck = []
    game.drain = (answers: any[] = []) => {
      const queue = [...answers]
      for (let guard = 0; guard < 60 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (!choice) { game.resolve(); continue }
        const options = choice.decision?.options ?? []
        const next = queue.shift()
        const first = options[0]?.value ?? options[0]?.id
        const answer = Array.isArray(next) ? { values: next, cardIds: next }
          : { value: next ?? first ?? 'yes', ...(choice.decision?.type === 'chooseNumber' ? { number: Number(next) } : {}) }
        const answered: any = resolvePendingKeywordChoice(game.seats, game.state, choice.chooserSeatId, answer, getBattlefieldTriggeredAbilities)
        expect(answered.ok, answered.error).toBe(true)
      }
      expect(queue).toEqual([])
    }
    return game
  }
  const tapped = (card: any) => (card.rotation ?? 0) !== 0
  const plusOne = (card: any) => card.counters?.['+1/+1'] ?? card.plusOneCounters ?? 0
  // Seat 1's graveyard: Serra Angel (5), Hill Giant (4), Grizzly Bears (2), Island (0).
  const graveyard = (game: any) => {
    for (const [name, id] of [['Serra Angel', 'gy-angel'], ['Hill Giant', 'gy-giant'], ['Grizzly Bears', 'gy-bears'], ['Island', 'gy-island']]) game.put(1, name, id, 'graveyardCards')
  }
  const plot = (game: any, name: string, id: string) => {
    game.put(1, name, id, 'handCards')
    game.mana()
    return activateKeywordAbility(game.seats, game.state, 1, id, 'plot', undefined, getBattlefieldTriggeredAbilities) as any
  }

  describe('B24A Forensic Researcher', () => {
    it('{T}: untaps another target permanent you control, not itself', () => {
      const game = table()
      game.put(1, 'Forensic Researcher', 'researcher'); const ring = game.put(1, 'Sol Ring', 'ring'); ring.rotation = 90
      expect(game.activate('researcher', { index: 0, targetCardId: 'researcher' }).ok).toBe(false)
      game.act('researcher', { index: 0, targetCardId: 'ring' })
      expect(tapped(game.find('ring'))).toBe(false)
      expect(tapped(game.find('researcher'))).toBe(true)
    })
    it('{T}, collect evidence 3: taps a creature you don\'t control; evidence under 3 or your own creature is refused', () => {
      const game = table(); graveyard(game)
      game.put(1, 'Forensic Researcher', 'researcher'); game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Grizzly Bears', 'mine')
      expect(game.activate('researcher', { index: 1, targetCardId: 'giant', costPayments: [{ cardIds: ['gy-bears', 'gy-island'] }] }).ok).toBe(false)
      expect(game.activate('researcher', { index: 1, targetCardId: 'mine', costPayments: [{ cardIds: ['gy-giant'] }] }).ok).toBe(false)
      game.act('researcher', { index: 1, targetCardId: 'giant', costPayments: [{ cardIds: ['gy-giant'] }] })
      expect(tapped(game.find('giant'))).toBe(true)
      expect(game.zone(1, 'exileCards')).toEqual(['gy-giant'])
    })
  })

  describe('B24A Surveillance Monitor', () => {
    it('may collect evidence 4 as it enters; collecting makes a 1/1 flying Thopter', () => {
      const game = table(); graveyard(game)
      game.enter('Surveillance Monitor', 'monitor')
      game.drain([['gy-giant']])
      expect(game.zone(1, 'exileCards')).toEqual(['gy-giant'])
      const thopters = game.tokens(1, 'Thopter')
      expect(thopters.length).toBe(1)
      const view = game.view(thopters[0])
      expect([view.power, view.toughness]).toEqual([1, 1])
      expect(view.keywords).toContain('Flying')
    })
    it('declining, or cards with total mana value under 4, collects nothing and makes no Thopter', () => {
      const game = table(); graveyard(game)
      game.enter('Surveillance Monitor', 'monitor')
      game.drain([['gy-bears', 'gy-island']])
      expect(game.zone(1, 'exileCards')).toEqual([])
      expect(game.zone(1, 'graveyardCards')).toContain('gy-bears')
      expect(game.tokens(1, 'Thopter').length).toBe(0)
      game.enter('Surveillance Monitor', 'monitor-2')
      game.drain([[]])
      expect(game.tokens(1, 'Thopter').length).toBe(0)
    })
    it('a collect-evidence cost of another spell (Analyze the Pollen) and two Monitors make two Thopters each time', () => {
      const game = table(); graveyard(game)
      game.put(1, 'Surveillance Monitor', 'monitor'); game.put(1, 'Surveillance Monitor', 'monitor-2')
      game.mana()
      const cast = game.castRaw(1, 'Analyze the Pollen', 'pollen', {}, { costs: { optional: ['evidence'], payments: [{ cardIds: ['gy-angel', 'gy-giant'] }] } })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.state.stack.filter((item: any) => item.kind === 'triggeredAbility').length).toBe(2)
      game.resolve(); game.resolve()
      expect(game.tokens(1, 'Thopter').length).toBe(2)
    })
    it('an opponent collecting evidence does not trigger it', () => {
      const game = table()
      game.put(1, 'Surveillance Monitor', 'monitor')
      game.put(2, 'Serra Angel', 'their-angel', 'graveyardCards')
      game.put(2, 'Surveillance Monitor', 'their-monitor', 'handCards')
      game.state.activeSeatId = 2
      game.trigger([{ type: 'permanent-entered', cardId: 'their-monitor', seatId: 2, ownerSeatId: 2 }])
      game.seats[1].handCards = []; game.put(2, 'Surveillance Monitor', 'their-monitor')
      game.trigger([{ type: 'permanent-entered', cardId: 'their-monitor', seatId: 2, ownerSeatId: 2, cardName: 'Surveillance Monitor', name: 'Surveillance Monitor', sourceZone: 'hand' }])
      game.drain([['their-angel']])
      expect(game.zone(2, 'exileCards')).toEqual(['their-angel'])
      expect(game.tokens(1, 'Thopter').length).toBe(0)
      expect(game.tokens(2, 'Thopter').length).toBe(1)
    })
  })

  describe('B24A Evidence Examiner', () => {
    it('at the beginning of combat on your turn may collect evidence 4; collecting investigates', () => {
      const game = table(); graveyard(game)
      game.put(1, 'Evidence Examiner', 'examiner')
      game.step('precombatMain')
      game.drain([['gy-angel']])
      expect(game.zone(1, 'exileCards')).toEqual(['gy-angel'])
      expect(game.tokens(1, 'Clue').length).toBe(1)
    })
    it('does not trigger on an opponent\'s turn; a collect-evidence activation cost (Forensic Researcher) investigates too', () => {
      const game = table(); graveyard(game)
      game.put(1, 'Evidence Examiner', 'examiner')
      game.step('precombatMain', 2)
      expect(game.state.stack.length).toBe(0)
      Object.assign(game.state, { step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1 })
      game.put(1, 'Forensic Researcher', 'researcher'); game.put(2, 'Hill Giant', 'giant')
      game.act('researcher', { index: 1, targetCardId: 'giant', costPayments: [{ cardIds: ['gy-angel'] }] })
      expect(game.tokens(1, 'Clue').length).toBe(1)
    })
  })

  describe('B24A Sample Collector', () => {
    it('attacking, collecting evidence 3 puts a +1/+1 counter on target creature you control', () => {
      const game = table(); graveyard(game)
      game.put(1, 'Sample Collector', 'collector'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      game.attack('collector')
      game.drain([['gy-giant'], 'bears'])
      expect(plusOne(game.find('bears'))).toBe(1)
      expect(game.zone(1, 'exileCards')).toEqual(['gy-giant'])
    })
    it('without enough evidence there is no reflexive trigger; it can\'t target an opponent\'s creature', () => {
      const game = table(); graveyard(game)
      game.put(1, 'Sample Collector', 'collector'); game.put(2, 'Hill Giant', 'giant')
      game.attack('collector')
      game.drain([['gy-bears']])
      expect(game.state.stack.length).toBe(0)
      expect(game.zone(1, 'exileCards')).toEqual([])
      const again = table(); graveyard(again)
      again.put(1, 'Sample Collector', 'collector'); again.put(2, 'Hill Giant', 'giant')
      again.attack('collector')
      again.drain([['gy-giant']])
      expect(plusOne(again.find('giant'))).toBe(0)
      expect(plusOne(again.find('collector'))).toBe(1)
    })
  })

  describe('B24A Incinerator of the Guilty', () => {
    it('combat damage to a player: collect evidence X deals X damage to each creature and planeswalker that player controls', () => {
      const game = table(); graveyard(game)
      game.put(1, 'Incinerator of the Guilty', 'dragon'); game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Serra Angel', 'angel'); game.put(2, 'Liliana of the Veil', 'lili').numberCounter = 3
      game.attack('dragon')
      game.dealCombatDamage()
      game.drain(['3', ['gy-giant']])
      expect(game.seats[1].lifeTotal).toBe(14)
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['giant', 'lili']))
      expect(game.find('angel').damageMarked).toBe(3)
      expect(game.find('mine').damageMarked ?? 0).toBe(0)
      expect(game.zone(1, 'exileCards')).toEqual(['gy-giant'])
    })
    it('cards worth less than X collect nothing and deal no damage', () => {
      const game = table(); graveyard(game)
      game.put(1, 'Incinerator of the Guilty', 'dragon'); game.put(2, 'Hill Giant', 'giant')
      game.attack('dragon')
      game.dealCombatDamage()
      game.drain(['6', ['gy-giant']])
      expect(game.find('giant').damageMarked ?? 0).toBe(0)
      expect(game.zone(1, 'graveyardCards')).toContain('gy-giant')
    })
  })

  describe('B24A Aloe Alchemist and Longhorn Sharpshooter', () => {
    it('plotting Aloe Alchemist ({1}{G}) gives target creature +3/+2 and trample until end of turn', () => {
      const game = table()
      expect(getCardKeywordAbilitySummary(game.put(1, 'Aloe Alchemist', 'shown', 'handCards'), game.seats)).toMatchObject({ plot: { manaCost: { generic: 1, green: 1 } } })
      game.put(1, 'Grizzly Bears', 'bears')
      const plotted = plot(game, 'Aloe Alchemist', 'aloe')
      expect(plotted.ok, plotted.error).toBe(true)
      expect(game.zone(1, 'exileCards')).toContain('aloe')
      game.drain(['bears'])
      const view = game.view(game.find('bears'))
      expect([view.power, view.toughness]).toEqual([5, 4])
      expect(view.keywords).toContain('Trample')
      expireEndOfTurnEffects(game.state, game.seats)
      expect(game.view(game.find('bears')).power).toBe(2)
    })
    it('casting it from the hand or putting it into exile another way does not trigger; it is not offered at instant speed', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.state.step = 'declareAttackers'
      expect(plot(game, 'Aloe Alchemist', 'aloe').ok).toBe(false)
      game.state.step = 'precombatMain'
      game.seats[0].handCards = []
      const cast = game.cast('Aloe Alchemist')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.state.stack.length).toBe(0)
      expect(game.view(game.find('bears')).power).toBe(2)
    })
    it('plotting Longhorn Sharpshooter ({3}{R}) deals 2 damage to any target (a creature, or a player)', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      expect(plot(game, 'Longhorn Sharpshooter', 'longhorn').ok).toBe(true)
      game.drain(['giant'])
      expect(game.find('giant').damageMarked).toBe(2)
      const player = table()
      player.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 2 }
      player.put(1, 'Longhorn Sharpshooter', 'poor', 'handCards')
      expect((activateKeywordAbility(player.seats, player.state, 1, 'poor', 'plot', undefined, getBattlefieldTriggeredAbilities) as any).ok).toBe(false)
    })
  })

  describe('B24A Axebane Ferox', () => {
    const targeted = (game: any) => {
      game.put(1, 'Axebane Ferox', 'ferox')
      game.state.prioritySeatId = 2
      const bolt = game.cast('Lightning Bolt', { targetCardId: 'ferox' }, {}, 2)
      expect(bolt.ok, bolt.error).toBe(true)
      expect(game.state.stack.length).toBe(2)
    }
    it('Ward—collect evidence 4: the opponent who collects evidence keeps the spell; it resolves', () => {
      const game = table()
      game.put(2, 'Serra Angel', 'their-angel', 'graveyardCards'); game.put(2, 'Grizzly Bears', 'their-bears', 'graveyardCards')
      targeted(game)
      game.drain([['their-angel']])
      expect(game.zone(2, 'exileCards')).toEqual(['their-angel'])
      expect(game.find('ferox').damageMarked).toBe(3)
    })
    it('without evidence of total mana value 4 (or declining) the spell is countered', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'their-bears', 'graveyardCards')
      targeted(game)
      game.drain([['their-bears']])
      expect(game.zone(2, 'exileCards')).toEqual([])
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['their-bears', 'Lightning Bolt-spell']))
      expect(game.find('ferox').damageMarked ?? 0).toBe(0)
      const view = game.view(game.find('ferox'))
      expect(view.keywords).toEqual(expect.arrayContaining(['Deathtouch', 'Haste']))
    })
    it('your own spell targeting it does not trigger ward', () => {
      const game = table()
      game.put(1, 'Axebane Ferox', 'ferox')
      const bolt = game.cast('Lightning Bolt', { targetCardId: 'ferox' })
      expect(bolt.ok, bolt.error).toBe(true)
      expect(game.state.stack.length).toBe(1)
    })
  })
})

describe("b25c-target-groups-and-modes", () => {
  // B25C: target groups and modal triggers built from existing pieces.
  const NAMES = ['Press into Service', 'Skyship Plunderer', 'Devious Cover-Up', 'Homesickness', 'Double Negative', 'Donnie & April, Adorkable Duo', 'Searing Blaze',
    'Dreamshackle Geist', "Fangkeeper's Familiar", 'Titan of Industry', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Divination', 'Sol Ring', 'Shock',
    'Lightning Bolt', 'Pacifism', 'Liliana of the Veil', 'Opt', 'Llanowar Elves']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => b24Table(cards) as any
  const spellOf = (game: any, name: string) => game.state.stack.find((item: any) => item.kind === 'spell' && item.cardSnapshot?.name === name)
  const theirSpell = (game: any, name: string, targets: any = {}) => {
    game.state.activeSeatId = 2
    const cast = game.cast(name, targets, {}, 2)
    expect(cast.ok, cast.error).toBe(true)
    game.state.prioritySeatId = 1
    return spellOf(game, name)
  }
  const toChoice = (game: any) => { for (let guard = 0; guard < 20 && !game.state.pendingKeywordChoice && game.state.stack.length; guard += 1) game.resolve() }
  const answer = (game: any, ...answers: any[]) => {
    for (const next of answers) {
      toChoice(game)
      const choice = game.state.pendingKeywordChoice
      expect(choice, `no choice for ${JSON.stringify(next)}`).toBeTruthy()
      if (Array.isArray(next) || choice.decision?.type === 'chooseObjects') game.answer(choice.chooserSeatId, { values: [next].flat(), cardIds: [next].flat() })
      else game.answer(choice.chooserSeatId, { value: next })
    }
  }
  const labels = (game: any) => (game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.label)

  describe('B25C Press into Service', () => {
    it('support 2 on up to two creatures, and gains control of another target creature until end of turn, untapped, with haste', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'a'); game.put(1, 'Llanowar Elves', 'b'); const giant = game.put(2, 'Hill Giant', 'giant'); giant.rotation = 90
      game.run('Press into Service', { targetGroups: [{ cardIds: ['a', 'b'] }, { cardId: 'giant' }] })
      expect([getCounterAmount(game.find('a'), '+1/+1'), getCounterAmount(game.find('b'), '+1/+1')]).toEqual([1, 1])
      expect(game.seatOf('giant')).toBe(1)
      expect(game.find('giant').rotation).toBe(0)
      expect(game.view(game.find('giant')).keywords).toContain('Haste')
    })
    it('support may choose no creature; the steal target is required', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast('Press into Service', { targetGroups: [{ cardIds: [] }, null] }).ok).toBe(false)
      game.run('Press into Service', { targetGroups: [{ cardIds: [] }, { cardId: 'giant' }] })
      expect(game.seatOf('giant')).toBe(1)
    })
  })

  describe('B25C Skyship Plunderer', () => {
    it('combat damage to a player: another counter of each kind on target permanent', () => {
      const game = table()
      const plunderer = game.put(1, 'Skyship Plunderer', 'p'); plunderer.enteredTurnNumber = 0
      const bears = game.put(1, 'Grizzly Bears', 'bears'); bears.counters = { '+1/+1': 2, stun: 1 }
      game.attack('p')
      game.dealCombatDamage()
      answer(game, 'bears')
      game.drain()
      expect([getCounterAmount(game.find('bears'), '+1/+1'), getCounterAmount(game.find('bears'), 'stun')]).toEqual([3, 2])
      expect(game.seats[1].lifeTotal).toBe(18)
    })
    it('or target player (poison counters)', () => {
      const game = table()
      game.put(1, 'Skyship Plunderer', 'p').enteredTurnNumber = 0
      game.seats[1].poisonCounters = 2
      game.attack('p')
      game.dealCombatDamage()
      answer(game, '2')
      game.drain()
      expect(game.seats[1].poisonCounters).toBe(3)
    })
  })

  describe('B25C Devious Cover-Up', () => {
    it('counters and exiles target spell; may shuffle up to four target cards from your graveyard into your library', () => {
      const game = table()
      for (const id of ['g1', 'g2']) game.put(1, 'Opt', id, 'graveyardCards')
      const spell = theirSpell(game, 'Divination')
      expect(game.cast('Devious Cover-Up', { targetGroups: [{ stackObjectId: spell.id }, { cardIds: ['g1', 'g2'] }] }).ok).toBe(true)
      game.drain(['yes'])
      expect(game.zone(2, 'exileCards')).toEqual(['Divination-spell'])
      expect(game.zone(1, 'mainDeck')).toEqual(expect.arrayContaining(['g1', 'g2']))
      expect(game.zone(1, 'graveyardCards')).toEqual(['Devious Cover-Up-spell'])
    })
    it('may decline the shuffle; an opponent\'s graveyard card is not a legal target', () => {
      const game = table()
      game.put(1, 'Opt', 'g1', 'graveyardCards'); game.put(2, 'Opt', 'theirs', 'graveyardCards')
      const spell = theirSpell(game, 'Divination')
      expect(game.cast('Devious Cover-Up', { targetGroups: [{ stackObjectId: spell.id }, { cardIds: ['theirs'] }] }).ok).toBe(false)
      expect(game.cast('Devious Cover-Up', { targetGroups: [{ stackObjectId: spell.id }, { cardIds: ['g1'] }] }).ok).toBe(true)
      game.drain(['no'])
      expect(game.zone(1, 'graveyardCards')).toContain('g1')
    })
  })

  describe('B25C Homesickness', () => {
    it('target player draws two cards; up to two target creatures are tapped and get a stun counter each', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'a'); game.put(2, 'Hill Giant', 'b')
      const hand = game.seats[1].handCards.length
      game.run('Homesickness', { targetGroups: [{ seatId: 2 }, { cardIds: ['a', 'b'] }] })
      expect(game.seats[1].handCards.length).toBe(hand + 2)
      for (const id of ['a', 'b']) {
        expect(game.find(id).rotation).toBe(90)
        expect(getCounterAmount(game.find(id), 'stun')).toBe(1)
      }
    })
    it('with no creature chosen, only the draw', () => {
      const game = table()
      const hand = game.seats[0].handCards.length
      game.run('Homesickness', { targetGroups: [{ seatId: 1 }, { cardIds: [] }] })
      expect(game.seats[0].handCards.length).toBe(hand + 2)
    })
  })

  describe('B25C Double Negative', () => {
    it('counters up to two target spells', () => {
      const game = table()
      game.state.activeSeatId = 2
      game.cast('Divination', {}, {}, 2); game.cast('Opt', {}, {}, 2)
      const ids = game.state.stack.map((item: any) => item.id)
      game.state.prioritySeatId = 1
      game.run('Double Negative', { targetGroups: [{ stackObjectIds: ids }] })
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['Divination-spell', 'Opt-spell']))
      expect(game.seats[1].handCards.length).toBe(0)
    })
    it('one target spell; three are too many', () => {
      const game = table()
      game.state.activeSeatId = 2
      game.cast('Divination', {}, {}, 2); game.cast('Opt', {}, {}, 2); game.cast('Shock', { targetSeatId: 1 }, {}, 2)
      const ids = game.state.stack.map((item: any) => item.id)
      game.state.prioritySeatId = 1
      expect(game.cast('Double Negative', { targetGroups: [{ stackObjectIds: ids }] }).ok).toBe(false)
      game.run('Double Negative', { targetGroups: [{ stackObjectIds: [ids[2]] }] })
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('B25C Donnie & April, Adorkable Duo', () => {
    it('one or both, each mode targeting a different player', () => {
      const game = table()
      game.put(2, 'Sol Ring', 'ring', 'graveyardCards'); game.put(2, 'Grizzly Bears', 'bears', 'graveyardCards')
      const hand = game.seats[0].handCards.length
      game.cast('Donnie & April, Adorkable Duo')
      toChoice(game)
      expect(labels(game).length).toBe(3)
      answer(game, '2', 'seat:1', 'seat:2')
      game.drain()
      expect(game.seats[0].handCards.length).toBe(hand + 2)
      expect(game.zone(2, 'handCards')).toEqual(['ring'])
    })
    it('one mode alone; a creature card is not returned', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears', 'graveyardCards'); game.put(2, 'Opt', 'opt', 'graveyardCards')
      game.enter('Donnie & April, Adorkable Duo', 'duo')
      answer(game, '1', '2')
      game.drain()
      expect(game.zone(2, 'handCards')).toEqual(['opt'])
    })
  })

  describe('B25C Searing Blaze', () => {
    it('1 damage to target player and 1 to target creature that player controls', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'mine')
      expect(game.cast('Searing Blaze', { targetGroups: [{ seatId: 2 }, { cardId: 'mine' }] }).ok).toBe(false)
      game.run('Searing Blaze', { targetGroups: [{ seatId: 2 }, { cardId: 'bears' }] })
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.find('bears').damageMarked).toBe(1)
    })
    it('landfall: 3 and 3 instead', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      game.enter('Forest', 'forest')
      game.run('Searing Blaze', { targetGroups: [{ seatId: 2 }, { cardId: 'giant' }] })
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.zone(2, 'graveyardCards')).toEqual(['giant'])
    })
    it('the creature is still damaged when the player target is gone? no: a creature another player controls is illegal on resolution (608.2b)', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears')
      expect(game.cast('Searing Blaze', { targetGroups: [{ seatId: 2 }, { cardId: 'bears' }] }).ok).toBe(true)
      // The bears change control before Searing Blaze resolves: only the player is dealt damage.
      const bears = game.seats[1].battlefieldCards.pop(); game.seats[0].battlefieldCards.push(bears)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.find('bears').damageMarked).toBe(0)
    })
  })

  describe('B25C Dreamshackle Geist', () => {
    it('at the beginning of combat on your turn: tap target creature, or no mode', () => {
      const game = table()
      game.put(1, 'Dreamshackle Geist', 'geist'); game.put(2, 'Hill Giant', 'giant')
      game.step('precombatMain')
      answer(game, '0', 'giant')
      game.drain()
      expect(game.find('giant').rotation).toBe(90)
    })
    it('the second mode: the creature doesn\'t untap during its controller\'s next untap step', () => {
      const game = table()
      game.put(1, 'Dreamshackle Geist', 'geist'); const giant = game.put(2, 'Hill Giant', 'giant'); giant.rotation = 90
      game.step('precombatMain')
      answer(game, '1', 'giant')
      game.drain()
      expect(game.find('giant').doesNotUntapNextTurn).toBe(true)
    })
  })

  describe("B25C Fangkeeper's Familiar", () => {
    it('counter target creature spell (the spell is asked as the trigger goes on the stack)', () => {
      const game = table()
      const bears = theirSpell(game, 'Grizzly Bears')
      expect(game.cast("Fangkeeper's Familiar").ok).toBe(true)
      game.resolve()
      answer(game, '2', bears.id)
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toEqual(['Grizzly Bears-spell'])
    })
    it('gain 3 life and surveil 3; or destroy target enchantment', () => {
      const game = familyTable(cards) as any
      game.enter("Fangkeeper's Familiar", 'fang')
      // With no enchantment and no creature spell, the first mode is the only one (its others have no legal target).
      for (let guard = 0; guard < 5 && game.state.stack.length && !Number.isSafeInteger(game.state.pendingInspectionSeatId); guard += 1) game.resolve()
      expect(game.seats[0].lifeTotal).toBe(23)
      expect(game.state.pendingInspectionSeatId).toBe(1)
      expect(JSON.stringify(game.seats[0].pendingInspection ?? game.seats[0])).toContain('surveil')
      const other = table(); other.put(2, 'Pacifism', 'paci')
      other.enter("Fangkeeper's Familiar", 'fang')
      answer(other, '1', 'paci')
      other.drain()
      expect(other.zone(2, 'graveyardCards')).toEqual(['paci'])
    })
  })

  describe('B25C Titan of Industry', () => {
    it('choose two: a Rhino token and a shield counter on a creature you control', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.enter('Titan of Industry', 'titan')
      toChoice(game)
      const options = game.state.pendingKeywordChoice.decision.options
      expect(options.length).toBe(3) // no artifact or enchantment: the destroy mode can't be chosen
      const index = options.findIndex((option: any) => /Rhino/.test(option.name) && /shield/.test(option.name))
      answer(game, String(options[index].id))
      game.drain(['bears'])
      expect(game.tokens(1, 'Rhino Warrior').length).toBe(1)
      expect(getCounterAmount(game.find('bears'), 'shield') + getCounterAmount(game.find('titan'), 'shield')).toBe(1)
    })
    it('destroy target artifact and target player gains 5 life', () => {
      const game = table()
      game.put(2, 'Sol Ring', 'ring')
      game.enter('Titan of Industry', 'titan')
      toChoice(game)
      const options = game.state.pendingKeywordChoice.decision.options
      const index = options.findIndex((option: any) => /Destroy/.test(option.name) && /gains 5/.test(option.name))
      answer(game, String(options[index].id))
      game.drain(['ring', 'seat:1'])
      expect(game.zone(2, 'graveyardCards')).toEqual(['ring'])
      expect(game.seats[0].lifeTotal).toBe(25)
    })
  })
})

describe("b25d-modes-at-random", () => {
  // B25D: "choose one at random" (modesAtRandom): the mode is picked with node:crypto randomInt, mocked here.
  const random = { next: 0, calls: 0 }
  beforeAll(() => {
    setRandomIntForTests((max: number) => { random.calls += 1; return Math.min(random.next, max - 1) })
  })

  const NAMES = ['Umaro, Raging Yeti', 'Cult of Skaro', 'Typhoid Mary, Fractured', 'Grizzly Bears', 'Hill Giant', 'Island', 'Sol Ring', 'Ornithopter']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const pick = (index: number) => { random.next = index; random.calls = 0 }
  const attackWith = (game: any, id: string) => { game.find(id).enteredTurnNumber = 0; game.attack(id) }

  describe('B25D Umaro, Raging Yeti', () => {
    it('at the beginning of combat on your turn, a random mode: other creatures get +3/+0 and trample', () => {
      const game = table(); pick(0)
      const umaro = game.put(1, 'Umaro, Raging Yeti', 'umaro'); const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.step('precombatMain')
      game.drain()
      expect(random.calls).toBe(1)
      expect(game.view(bears).power).toBe(5)
      expect(game.view(bears).keywords).toContain('Trample')
      expect(game.view(umaro).power).toBe(6)
    })
    it('discard your hand, then draw four', () => {
      const game = table(); pick(1)
      game.put(1, 'Umaro, Raging Yeti', 'umaro'); game.put(1, 'Sol Ring', 'h1', 'handCards'); game.put(1, 'Island', 'h2', 'handCards')
      for (let i = 0; i < 4; i += 1) game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Island')), id: `d${i}`, ownerSeatId: 1 })
      game.step('precombatMain')
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['h1', 'h2']))
      expect(game.seats[0].handCards.length).toBe(4)
    })
    it('5 damage to any target (the target is asked after the random mode)', () => {
      const game = table(); pick(2)
      game.put(1, 'Umaro, Raging Yeti', 'umaro')
      game.step('precombatMain')
      game.drain(['2'])
      expect(game.seats[1].lifeTotal).toBe(15)
    })
    it('not on an opponent\'s turn', () => {
      const game = table(); pick(2)
      game.put(1, 'Umaro, Raging Yeti', 'umaro')
      game.step('precombatMain', 2)
      game.drain()
      expect(random.calls).toBe(0)
      expect(game.seats[1].lifeTotal).toBe(20)
    })
  })

  describe('B25D Cult of Skaro', () => {
    const modes: [number, (game: any) => void][] = [
      [0, (game) => expect(getCounterAmount(game.find('thopter'), '+1/+1')).toBe(1)],
      [1, (game) => expect(game.seats[0].handCards.length).toBe(2)],
      [2, (game) => expect(game.tokens(1, 'Dalek').length).toBe(1)],
      [3, (game) => expect(game.seats[1].lifeTotal).toBe(16 - 4)],
    ]
    for (const [index, check] of modes) {
      it(`attacking, random mode ${index}`, () => {
        const game = table(); pick(index)
        game.put(1, 'Cult of Skaro', 'cult'); game.put(1, 'Ornithopter', 'thopter')
        attackWith(game, 'cult')
        game.drain()
        expect(random.calls).toBe(1)
        game.dealCombatDamage()
        check(game)
        if (index !== 0) expect(getCounterAmount(game.find('thopter'), '+1/+1')).toBe(0)
      })
    }
  })

  describe('B25D Typhoid Mary, Fractured', () => {
    it('attacking without a discard this turn: a random mode', () => {
      const game = table(); pick(2)
      game.put(1, 'Typhoid Mary, Fractured', 'mary')
      attackWith(game, 'mary')
      game.drain()
      expect(random.calls).toBe(1)
      expect([game.seats[0].lifeTotal, game.seats[1].lifeTotal]).toEqual([22, 18])
    })
    it('after you discarded a card this turn (across a step change), you choose the mode', () => {
      const game = table(); pick(2)
      game.put(1, 'Typhoid Mary, Fractured', 'mary'); game.put(1, 'Island', 'h', 'handCards')
      game.trigger([{ type: 'card-discarded', seatId: 1, cardId: 'h', cardName: 'Island' }])
      game.seats[0].handCards = []; game.put(1, 'Island', 'h', 'graveyardCards')
      attackWith(game, 'mary')
      const options = game.offered()
      expect(random.calls).toBe(0)
      expect(options.length).toBe(3)
      game.drain(['0'])
      expect(game.tokens(1, 'Treasure').length).toBe(1)
    })
  })
  afterAll(() => { resetRandomIntForTests() })
})

describe("b26t-game-of-chaos", () => {
  const flips: number[] = []
  beforeAll(() => {
    setRandomIntForTests((...args: any[]) => (args.length === 1 && args[0] === 2 && flips.length ? flips.shift() : (defaultRandomInt as any)(...args)))
  })


  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Game of Chaos', 'Island']) })

  describe('B26T Game of Chaos', () => {
    it('stakes double each flip; the winner of each flip decides', () => {
      const game = familyTable(cards) as any
      const cast = game.cast('Game of Chaos', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      // Which value wins: try a win first.
      flips.push(0, 1, 0)
      game.resolve()
      const first = game.choice()
      const won = first.chooserSeatId === 1
      game.answer(first.chooserSeatId, { value: 'yes' })
      const second = game.choice()
      game.answer(second.chooserSeatId, { value: 'yes' })
      const third = game.choice()
      expect(third.chooserSeatId).toBe(first.chooserSeatId)
      game.answer(third.chooserSeatId, { value: 'no' })
      expect(game.choice()).toBeFalsy()
      // Flips: A (1), B (2), A (4): the first flip's winner nets +1 -2 +4 = +3.
      const [mine, theirs] = game.seats.map((s: any) => s.lifeTotal)
      expect(won ? mine : theirs).toBe(23)
      expect(won ? theirs : mine).toBe(17)
      expect(second.chooserSeatId).not.toBe(first.chooserSeatId)
    })
  })
  afterAll(() => { resetRandomIntForTests() })
})

describe("b2a-craft-basic", () => {
  const activateKeywordAbility = __imp_1_activateKeywordAbility
  // B2A: Craft double-faced artifacts (11 names) and the Craft piece (engine/craft.mjs).
  const NAMES = [
    'Oteclan Landmark // Oteclan Levitator',
    'Tithing Blade // Consuming Sepulcher',
    'Clay-Fired Bricks // Cosmium Kiln',
    "Idol of the Deep King // Sovereign's Macuahuitl",
    'Inverted Iceberg // Iceberg Titan',
    'Lodestone Needle // Guidestone Compass',
    "Master's Guide-Mural // Master's Manufactory",
    'Spring-Loaded Sawblades // Bladewheel Chariot',
    "Kaslem's Stonetree // Kaslem's Strider",
    'Waterlogged Hulk // Watertight Gondola',
    'Visage of Dread // Dread Osseosaur',
    'Ornithopter', 'Grizzly Bears', 'Serra Angel', 'Plains', 'Island', 'Forest', 'Hidden Courtyard', 'Divination', 'Pacifism',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const table = () => b2Table(cards)

  describe('B2A: the Craft piece', () => {
    it('exiles the source and the materials as the cost, returns the card transformed as a new object and links the materials', () => {
      const game = table()
      game.put(1, 'Oteclan Landmark // Oteclan Levitator', 'landmark')
      game.put(1, 'Ornithopter', 'thopter')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Ornithopter', 'gy-thopter', 'graveyardCards')
      expect(getCardKeywordAbilitySummary(game.onBattlefield(1, 'landmark'), game.seats)?.craft).toMatchObject({ manaCost: { generic: 2, white: 1 } })
      // Not an artifact; two materials for "artifact"; no material.
      expect(game.craft('landmark', ['bears']).ok).toBe(false)
      expect(game.craft('landmark', ['thopter', 'gy-thopter']).ok).toBe(false)
      expect(game.craft('landmark', []).ok).toBe(false)
      // Sorcery speed only.
      game.state.step = 'upkeep'
      expect(game.craft('landmark', ['gy-thopter']).ok).toBe(false)
      game.state.step = 'precombatMain'
      const levitator = game.craftPaid('landmark', ['gy-thopter'], { white: 1, colorless: 2 })
      expect(game.view(levitator).typeLine).toBe('Artifact Creature — Golem')
      expect(game.view(levitator).keywords).toContain('Flying')
      expect(craftMaterialsOf(game.seats, levitator).map((card: any) => card.id)).toEqual(['gy-thopter'])
      // A transformed permanent has no Craft ability.
      expect(getCardKeywordAbilitySummary(levitator, game.seats)?.craft).toBeUndefined()
      expect(game.craft('landmark', ['thopter']).ok).toBe(false)
    })
  })

  describe('B2A: Craft cards', () => {
    it('Oteclan Landmark scries 2 on entering; Oteclan Levitator gives an attacking creature without flying flying', () => {
      const game = table()
      game.castFrom('Oteclan Landmark // Oteclan Levitator', 'landmark', { white: 1 })
      game.drain(['top'])
      expect(game.state.stack.length).toBe(0)
      game.put(1, 'Ornithopter', 'thopter')
      game.craftPaid('landmark', ['thopter'], { white: 1, colorless: 2 })
      game.state.turnNumber += 1
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Serra Angel', 'angel')
      attack(game, 'landmark', 'bears', 'angel')
      // The flying Serra Angel isn't a legal target.
      expect(game.state.stack.length).toBe(1)
      game.drain()
      expect(game.view(game.onBattlefield(1, 'bears')).keywords).toContain('Flying')
    })

    it('Tithing Blade makes each opponent sacrifice a creature; Consuming Sepulcher drains 1 each upkeep', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'their-bears')
      game.castFrom('Tithing Blade // Consuming Sepulcher', 'blade', { black: 1, colorless: 1 })
      game.drain()
      expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toContain('their-bears')
      game.put(1, 'Grizzly Bears', 'mine', 'graveyardCards')
      // Craft with creature: an artifact isn't one.
      game.put(1, 'Ornithopter', 'thopter')
      expect(game.craft('blade', ['thopter']).ok).toBe(false)
      game.craftPaid('blade', ['mine'], { black: 1, colorless: 4 })
      nextStep(game, 'untap', 1)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(21)
      expect(game.seats[1].lifeTotal).toBe(19)
    })

    it('Clay-Fired Bricks finds a basic Plains and gains 2 life; Cosmium Kiln makes two Gnomes and pumps your creatures', () => {
      const game = table()
      game.seats[0].mainDeck = [{ ...structuredClone(cards.get('Plains')), id: 'lib-plains', ownerSeatId: 1 }]
      game.castFrom('Clay-Fired Bricks // Cosmium Kiln', 'bricks', { white: 1, colorless: 1 })
      game.drain(['lib-plains'])
      expect(game.seats[0].handCards.map((card: any) => card.id)).toContain('lib-plains')
      expect(game.seats[0].lifeTotal).toBe(22)
      game.put(1, 'Ornithopter', 'thopter')
      game.put(1, 'Grizzly Bears', 'bears')
      game.craftPaid('bricks', ['thopter'], { white: 2, colorless: 5 })
      const gnomes = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Gnome')
      expect(gnomes.length).toBe(2)
      expect(game.view(gnomes[0])).toMatchObject({ power: 2, toughness: 2 })
      expect(game.view(game.onBattlefield(1, 'bears'))).toMatchObject({ power: 3, toughness: 3 })
    })

    it("Idol of the Deep King deals 2 damage on entering; Sovereign's Macuahuitl attaches itself on entering and equips for {2}", () => {
      const game = table()
      game.castFrom("Idol of the Deep King // Sovereign's Macuahuitl", 'idol', { red: 1, colorless: 2 })
      game.drain(['2'])
      expect(game.seats[1].lifeTotal).toBe(18)
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Serra Angel', 'angel')
      game.put(1, 'Ornithopter', 'thopter', 'graveyardCards')
      game.seats[0].manaCounters = pool({ red: 1, colorless: 2 })
      expect(game.craft('idol', ['thopter']).ok).toBe(true)
      game.drain(['bears'])
      expect(game.onBattlefield(1, 'idol').attachedToCardId ?? game.onBattlefield(1, 'idol').attachedTo).toBeTruthy()
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(4)
      // Equip {2}: moves to Serra Angel.
      game.seats[0].manaCounters = pool({ colorless: 1 })
      expect(activateKeywordAbility(game.seats, game.state, 1, 'idol', 'equip', 'angel').ok).toBe(false)
      game.seats[0].manaCounters = pool({ colorless: 2 })
      const equip: any = activateKeywordAbility(game.seats, game.state, 1, 'idol', 'equip', 'angel')
      expect(equip.ok, equip.error).toBe(true)
      game.drain()
      expect(game.view(game.onBattlefield(1, 'angel')).power).toBe(6)
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(2)
    })

    it('Inverted Iceberg mills then draws; Iceberg Titan may tap or untap an artifact or creature on attacking', () => {
      const game = table()
      game.seats[0].mainDeck = ['Island', 'Divination'].map((name, i) => ({ ...structuredClone(cards.get(name)), id: `lib-${i}`, ownerSeatId: 1 }))
      game.castFrom('Inverted Iceberg // Iceberg Titan', 'iceberg', { blue: 1, colorless: 1 })
      game.drain()
      expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['lib-1'])
      expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['lib-0'])
      game.put(1, 'Ornithopter', 'thopter')
      game.craftPaid('iceberg', ['thopter'], { blue: 2, colorless: 4 })
      game.state.turnNumber += 1
      const blocker = game.put(2, 'Grizzly Bears', 'their-bears')
      attack(game, 'iceberg')
      game.drain(['their-bears', 'tap'])
      expect(blocker.rotation).toBe(90)
    })

    it('Lodestone Needle taps and stuns up to one artifact or creature; Guidestone Compass makes a creature you control explore', () => {
      const game = table()
      const target = game.put(2, 'Grizzly Bears', 'their-bears')
      game.castFrom('Lodestone Needle // Guidestone Compass', 'needle', { blue: 1, colorless: 1 })
      game.drain(['their-bears'])
      expect(target.rotation).toBe(90)
      expect(game.view(target).counters?.stun ?? target.counters?.stun ?? target.stunCounters).toBe(2)
      game.put(1, 'Ornithopter', 'thopter')
      game.craftPaid('needle', ['thopter'], { blue: 1, colorless: 2 })
      game.put(1, 'Grizzly Bears', 'bears')
      game.seats[0].mainDeck = [{ ...structuredClone(cards.get('Divination')), id: 'lib-div', ownerSeatId: 1 }]
      game.seats[0].manaCounters = pool({})
      expect(game.act('needle', 0, 'bears').ok).toBe(false)
      game.seats[0].manaCounters = pool({ colorless: 1 })
      const explored = game.act('needle', 0, 'bears')
      expect(explored.ok, explored.error).toBe(true)
      game.drain(['graveyard'])
      expect(game.onBattlefield(1, 'bears').plusOneCounters).toBe(1)
    })

    it("Master's Guide-Mural makes a Golem; Master's Manufactory makes one only if an artifact entered under your control this turn", () => {
      const game = table()
      game.castFrom("Master's Guide-Mural // Master's Manufactory", 'mural', { white: 1, blue: 1, colorless: 3 })
      game.drain()
      const golems = () => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Golem')
      expect(golems().length).toBe(1)
      expect(game.view(golems()[0])).toMatchObject({ power: 4, toughness: 4 })
      game.put(1, 'Ornithopter', 'thopter')
      game.craftPaid('mural', ['thopter'], { white: 2, blue: 1, colorless: 4 })
      // It entered this turn: the ability can be activated.
      expect(game.act('mural', 0).ok).toBe(true)
      game.drain()
      expect(golems().length).toBe(2)
      // Next turn, nothing has entered.
      game.state.turnNumber += 5
      game.onBattlefield(1, 'mural').rotation = 0
      expect(game.act('mural', 0).ok).toBe(false)
    })

    it('Spring-Loaded Sawblades deals 5 damage to a tapped opposing creature; Bladewheel Chariot animates by tapping two other artifacts', () => {
      const game = table()
      const angel = game.put(2, 'Serra Angel', 'their-angel')
      game.put(2, 'Grizzly Bears', 'untapped-bears')
      angel.rotation = 90
      game.castFrom('Spring-Loaded Sawblades // Bladewheel Chariot', 'saw', { white: 1, colorless: 1 })
      // Only the tapped creature is a legal target.
      expect((game.state.pendingKeywordChoice?.decision?.options ?? game.state.pendingKeywordChoice?.options ?? []).map((o: any) => o.value ?? o.id)).not.toContain('untapped-bears')
      game.drain(['their-angel'])
      expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toContain('their-angel')
      game.put(1, 'Ornithopter', 'thopter')
      const chariot = game.craftPaid('saw', ['thopter'], { white: 1, colorless: 3 })
      expect(game.view(chariot).types ?? game.view(chariot).typeLine).not.toContain('Creature')
      game.put(1, 'Ornithopter', 'a1')
      expect(game.act('saw', 0, undefined, [{ cardIds: ['a1'] }]).ok).toBe(false)
      game.put(1, 'Ornithopter', 'a2')
      const animated = game.act('saw', 0, undefined, [{ cardIds: ['a1', 'a2'] }])
      expect(animated.ok, animated.error).toBe(true)
      game.drain()
      expect(game.view(chariot).typeLine).toContain('Creature')
      expect(game.view(chariot)).toMatchObject({ power: 5, toughness: 5 })
      // Crew 1 (the back face's).
      game.state.turnNumber += 1
      game.state.continuousEffects = []
      expect(game.view(chariot).typeLine).not.toContain('Creature')
      game.put(1, 'Grizzly Bears', 'crew')
      const crewed: any = activateKeywordAbility(game.seats, game.state, 1, 'saw', 'crew', undefined, [], ['crew'])
      expect(crewed.ok, crewed.error).toBe(true)
      game.drain()
      expect(game.view(chariot).typeLine).toContain('Creature')
    })

    it("Kaslem's Stonetree puts a land from the top six onto the battlefield tapped; crafts with a Cave into a 5/5 Kaslem's Strider", () => {
      const game = table()
      game.seats[0].mainDeck = ['Divination', 'Forest', 'Divination'].map((name, i) => ({ ...structuredClone(cards.get(name)), id: `lib-${i}`, ownerSeatId: 1 })).reverse()
      game.castFrom("Kaslem's Stonetree // Kaslem's Strider", 'stonetree', { green: 1, colorless: 2 })
      game.drain(['lib-1'])
      const forest = game.onBattlefield(1, 'lib-1')
      expect(forest?.rotation).toBe(90)
      expect(game.seats[0].mainDeck.length).toBe(2)
      // A land that isn't a Cave isn't a material.
      expect(game.craft('stonetree', ['lib-1']).ok).toBe(false)
      game.put(1, 'Hidden Courtyard', 'cave', 'graveyardCards')
      const strider = game.craftPaid('stonetree', ['cave'], { green: 1, colorless: 5 })
      expect(game.view(strider)).toMatchObject({ typeLine: 'Artifact Creature — Golem', power: 5, toughness: 5 })
    })

    it('Waterlogged Hulk mills for {T}; Watertight Gondola has vigilance and is unblockable with eight permanent cards in your graveyard', () => {
      const game = table()
      game.castFrom('Waterlogged Hulk // Watertight Gondola', 'hulk', { blue: 1 })
      game.drain()
      game.seats[0].mainDeck = [{ ...structuredClone(cards.get('Divination')), id: 'lib-div', ownerSeatId: 1 }]
      expect(game.act('hulk', 0).ok).toBe(true)
      game.drain()
      expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['lib-div'])
      game.onBattlefield(1, 'hulk').rotation = 0
      game.put(1, 'Plains', 'plains')
      expect(game.craft('hulk', ['plains']).ok).toBe(false)
      game.put(1, 'Island', 'island')
      const gondola = game.craftPaid('hulk', ['island'], { blue: 1, colorless: 3 })
      expect(game.view(gondola).keywords).toContain('Vigilance')
      for (let i = 0; i < 7; i += 1) game.put(1, 'Ornithopter', `gy-${i}`, 'graveyardCards')
      expect(game.view(gondola).keywords).not.toContain("Can't be blocked")
      game.put(1, 'Ornithopter', 'gy-7', 'graveyardCards')
      expect(game.view(gondola).keywords).toContain("Can't be blocked")
      game.put(1, 'Grizzly Bears', 'crew')
      const crewed: any = activateKeywordAbility(game.seats, game.state, 1, 'hulk', 'crew', undefined, [], ['crew'])
      expect(crewed.ok, crewed.error).toBe(true)
      game.drain()
      expect(game.view(gondola)).toMatchObject({ power: 4, toughness: 4 })
      expect(game.view(gondola).typeLine).toContain('Creature')
    })

    it('Visage of Dread makes an opponent discard an artifact or creature card you choose; Dread Osseosaur may mill two on entering and attacking', () => {
      const game = table()
      game.put(2, 'Divination', 'their-div', 'handCards')
      game.put(2, 'Grizzly Bears', 'their-bears', 'handCards')
      game.castFrom('Visage of Dread // Dread Osseosaur', 'visage', { black: 1, colorless: 1 })
      game.drain(['2', 'their-bears'])
      expect(game.seats[1].handCards.map((card: any) => card.id)).toEqual(['their-div'])
      expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['their-bears'])
      game.put(1, 'Grizzly Bears', 'b1')
      expect(game.craft('visage', ['b1']).ok).toBe(false)
      game.put(1, 'Serra Angel', 'b2', 'graveyardCards')
      game.seats[0].mainDeck = ['Island', 'Island', 'Island', 'Island'].map((name, i) => ({ ...structuredClone(cards.get(name)), id: `lib-${i}`, ownerSeatId: 1 }))
      game.seats[0].manaCounters = pool({ black: 1, colorless: 5 })
      expect(game.craft('visage', ['b1', 'b2']).ok).toBe(true)
      game.drain(['yes'])
      const osseosaur = game.onBattlefield(1, 'visage')
      expect(game.view(osseosaur)).toMatchObject({ power: 5, toughness: 4 })
      expect(game.seats[0].graveyardCards.length).toBe(2)
      expect(craftMaterialsOf(game.seats, osseosaur).length).toBe(2)
      game.state.turnNumber += 1
      attack(game, 'visage')
      game.drain(['no'])
      expect(game.seats[0].graveyardCards.length).toBe(2)
    })
  })
})

describe("b6a-library-order", () => {
  // B6A: library positions (bottom of the library) and a search that exiles land cards.
  const NAMES = ['Nissa\'s Chosen', 'Spell Crumple', 'Mana Severance', 'Long-Term Plans', 'Lost Hours', 'Seasoned Tactician', 'Isleback Spawn', 'Stomping Slabs', 'Petals of Insight', 'Grenzo, Dungeon Warden', 'Serra Angel', 'Grizzly Bears', 'Dark Ritual', 'Lightning Bolt', 'Island', 'Forest', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('B6A Nissa\'s Chosen', () => {
    it('goes to the bottom of its owner\'s library instead of dying (destroyed or sacrificed)', () => {
      const game = table()
      game.put(1, 'Nissa\'s Chosen', 'chosen')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      game.kill('chosen')
      expect(game.find('chosen')).toBeUndefined()
      expect(game.zone(1, 'graveyardCards')).not.toContain('chosen')
      expect(game.seats[0].mainDeck[0].id).toBe('chosen')
      expect(game.seats[0].mainDeck).toHaveLength(5)
      const sac = table()
      sac.put(1, 'Nissa\'s Chosen', 'chosen')
      refreshBattlefieldRuleEffects(sac.seats, sac.state)
      expect(sacrificePermanentForRules(sac.seats, sac.state, 'chosen')).toBeTruthy()
      expect(sac.seats[0].mainDeck[0].id).toBe('chosen')
      expect(sac.zone(1, 'graveyardCards')).not.toContain('chosen')
    })
    it('does not replace another creature dying', () => {
      const game = table()
      game.put(1, 'Nissa\'s Chosen', 'chosen')
      game.put(1, 'Grizzly Bears', 'bears')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      game.kill('bears')
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
      expect(game.zone(1, 'mainDeck')).not.toContain('bears')
    })
  })

  describe('B6A Spell Crumple', () => {
    it('counters a spell, puts it on the bottom of its owner\'s library, and puts itself on the bottom of its owner\'s library', () => {
      const game = table()
      const ritual = game.cast('Dark Ritual', {}, {}, 2)
      expect(ritual.ok, ritual.error).toBe(true)
      const crumple = game.cast('Spell Crumple', { stackObjectId: game.state.stack[0].id })
      expect(crumple.ok, crumple.error).toBe(true)
      expect(game.seats[0].manaCounters.blue).toBe(18)
      expect(game.seats[0].manaCounters.colorless).toBe(19)
      game.resolve()
      expect(game.state.stack).toHaveLength(0)
      expect(game.seats[1].mainDeck[0].name).toBe('Dark Ritual')
      expect(game.seats[1].graveyardCards.map((card: any) => card.name)).not.toContain('Dark Ritual')
      expect(game.seats[0].mainDeck[0].name).toBe('Spell Crumple')
      expect(game.seats[0].graveyardCards.map((card: any) => card.name)).not.toContain('Spell Crumple')
    })
    it('needs a target spell', () => {
      const game = table()
      expect(game.cast('Spell Crumple', { stackObjectId: 'nothing' }).ok).toBe(false)
    })
  })

  describe('B6A Mana Severance', () => {
    it('searches for any number of land cards and exiles them; nonland cards cannot be chosen', () => {
      const game = table()
      game.seats[0].mainDeck = []
      for (const [name, id] of [['Island', 'island'], ['Forest', 'forest'], ['Grizzly Bears', 'bears'], ['Island', 'island2']]) game.put(1, name, id, 'mainDeck')
      const cast = game.cast('Mana Severance')
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.blue).toBe(19)
      game.resolve()
      const offered = JSON.stringify(game.seats[0].pendingLandcycling?.candidateCardIds ?? [])
      expect(offered).toContain('island'); expect(offered).toContain('forest'); expect(offered).not.toContain('bears')
      for (const found of ['island', 'forest', null]) {
        const done: any = (resolveLandcycling as any)(game.seats[0], found, Math.random, false, game.state, game.seats)
        expect(done.ok, done.error).toBe(true)
      }
      expect(game.zone(1, 'exileCards').sort()).toEqual(['forest', 'island'])
      expect(game.zone(1, 'mainDeck').sort()).toEqual(['bears', 'island2'])
    })
  })

  const deck = (game: any, seatId: number, entries: [string, string][]) => {
    // The first entry is the bottom card.
    game.seats[seatId - 1].mainDeck = []
    for (const [name, id] of entries) game.put(seatId, name, id, 'mainDeck')
  }

  describe('B6A Long-Term Plans', () => {
    it('searches for a card, shuffles, and puts it third from the top', () => {
      const game = table()
      deck(game, 1, [['Island', 'i1'], ['Island', 'i2'], ['Grizzly Bears', 'bears'], ['Island', 'i3'], ['Island', 'i4']])
      const cast = game.cast('Long-Term Plans')
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.blue).toBe(19)
      expect(game.seats[0].manaCounters.colorless).toBe(18)
      game.drain(['bears'])
      const library = game.zone(1, 'mainDeck')
      expect(library).toHaveLength(5)
      expect(library.at(-3)).toBe('bears')
      expect(library.slice(-2)).not.toContain('bears')
    })
    it('with fewer than two other cards, the found card goes to the bottom', () => {
      const game = table()
      deck(game, 1, [['Island', 'i1'], ['Grizzly Bears', 'bears']])
      expect(game.cast('Long-Term Plans').ok).toBe(true)
      game.drain(['bears'])
      expect(game.zone(1, 'mainDeck')).toEqual(['bears', 'i1'])
    })
  })

  describe('B6A Lost Hours', () => {
    it('target player puts the nonland card you choose third from the top of their library', () => {
      const game = table()
      deck(game, 2, [['Island', 'o1'], ['Island', 'o2'], ['Island', 'o3'], ['Island', 'o4']])
      game.put(2, 'Lightning Bolt', 'bolt', 'handCards')
      game.put(2, 'Forest', 'forest', 'handCards')
      game.put(2, 'Grizzly Bears', 'bears', 'handCards')
      const cast = game.cast('Lost Hours', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.black).toBe(19)
      expect(game.seats[0].manaCounters.colorless).toBe(19)
      game.resolve()
      expect(game.offered()).not.toContain('forest')
      expect(game.offered()).toContain('bolt')
      game.drain([['bolt']])
      expect(game.zone(2, 'handCards')).toEqual(['forest', 'bears'])
      expect(game.zone(2, 'mainDeck')).toEqual(['o1', 'o2', 'bolt', 'o3', 'o4'])
    })
    it('does nothing with only lands in hand', () => {
      const game = table()
      game.put(2, 'Forest', 'forest', 'handCards')
      expect(game.cast('Lost Hours', { targetSeatId: 2 }).ok).toBe(true)
      game.drain()
      expect(game.zone(2, 'handCards')).toEqual(['forest'])
      expect(game.seats[1].mainDeck).toHaveLength(4)
    })
  })

  const tap = (game: any, id: string) => (activateLandAbility as any)(game.seats, game.state, 1, id, 0)

  describe('B6A Seasoned Tactician', () => {
    it('pays {3} and exiles the top four cards to prevent the next damage the chosen source would deal to you', () => {
      const game = table()
      game.put(1, 'Seasoned Tactician', 'tactician')
      deck(game, 1, [['Island', 'i1'], ['Island', 'i2'], ['Island', 'i3'], ['Island', 'i4'], ['Island', 'i5']])
      const bolt = game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2)
      expect(bolt.ok, bolt.error).toBe(true)
      const boltId = game.state.stack[0].sourceCardId ?? game.state.stack[0].cardSnapshot?.id
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 }
      game.state.prioritySeatId = 1
      const act = tap(game, 'tactician')
      expect(act.ok, act.error).toBe(true)
      expect(game.seats[0].manaCounters.colorless).toBe(0)
      expect(game.zone(1, 'exileCards').sort()).toEqual(['i2', 'i3', 'i4', 'i5'])
      expect(game.zone(1, 'mainDeck')).toEqual(['i1'])
      game.resolve()
      expect(game.offered()).toContain(boltId)
      game.drain([boltId])
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('cannot be activated with fewer than four cards in the library or without {3}', () => {
      const game = table()
      game.put(1, 'Seasoned Tactician', 'tactician')
      deck(game, 1, [['Island', 'i1'], ['Island', 'i2'], ['Island', 'i3']])
      expect(tap(game, 'tactician').ok).toBe(false)
      expect(game.zone(1, 'mainDeck')).toHaveLength(3)
      const poor = table()
      poor.put(1, 'Seasoned Tactician', 'tactician')
      poor.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
      expect(tap(poor, 'tactician').ok).toBe(false)
      expect(poor.zone(1, 'mainDeck')).toHaveLength(4)
    })
  })

  describe('B6A Isleback Spawn', () => {
    const fill = (game: any, seatId: number, count: number) => {
      game.seats[seatId - 1].mainDeck = []
      for (let i = 0; i < count; i++) game.put(seatId, 'Island', `s${seatId}-${i}`, 'mainDeck')
    }
    it('gets +4/+8 while any library has twenty or fewer cards, an opponent\'s too', () => {
      const game = table()
      const spawn = game.put(1, 'Isleback Spawn', 'spawn')
      fill(game, 1, 25); fill(game, 2, 21)
      expect(game.view(spawn).power).toBe(4)
      expect(game.view(spawn).toughness).toBe(8)
      fill(game, 2, 20)
      expect(game.view(spawn).power).toBe(8)
      expect(game.view(spawn).toughness).toBe(16)
      fill(game, 2, 30); fill(game, 1, 2)
      expect(game.view(spawn).power).toBe(8)
      expect(game.view(spawn).keywords).toContain('Shroud')
    })
  })

  describe('B6A Stomping Slabs', () => {
    it('reveals the top seven, puts them on the bottom in the chosen order, and deals 7 damage when a Stomping Slabs was revealed', () => {
      const game = table()
      deck(game, 1, [['Forest', 'deep'], ['Island', 'r7'], ['Island', 'r6'], ['Stomping Slabs', 'r5'], ['Island', 'r4'], ['Island', 'r3'], ['Island', 'r2'], ['Island', 'r1']])
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 2 }
      const cast = game.castRaw(1, 'Stomping Slabs', 'slabs', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ red: 0, colorless: 0 })
      game.drain([['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7']])
      expect(game.seats[1].lifeTotal).toBe(13)
      // r1 on the very bottom, the unrevealed Forest now on top.
      expect(game.zone(1, 'mainDeck')).toEqual(['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'deep'])
    })
    it('deals no damage without a Stomping Slabs among the seven', () => {
      const game = table()
      deck(game, 1, [['Stomping Slabs', 'eighth'], ['Island', 'r7'], ['Island', 'r6'], ['Island', 'r5'], ['Island', 'r4'], ['Island', 'r3'], ['Island', 'r2'], ['Island', 'r1']])
      game.put(2, 'Hill Giant', 'giant')
      game.run('Stomping Slabs', { targetCardId: 'giant' }, {}, [['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7']])
      expect(game.find('giant').damageMarked).toBe(0)
      expect(game.zone(1, 'mainDeck').at(-1)).toBe('eighth')
    })
  })

  describe('B6A Petals of Insight', () => {
    it('puts the top three on the bottom in the chosen order and returns to its owner\'s hand', () => {
      const game = table()
      deck(game, 1, [['Forest', 'deep'], ['Island', 'p3'], ['Island', 'p2'], ['Island', 'p1']])
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 4 }
      const cast = game.castRaw(1, 'Petals of Insight', 'petals')
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ blue: 0, colorless: 0 })
      game.drain(['yes', ['p2', 'p1', 'p3']])
      expect(game.zone(1, 'mainDeck')).toEqual(['p2', 'p1', 'p3', 'deep'])
      expect(game.zone(1, 'handCards')).toEqual(['petals'])
      expect(game.zone(1, 'graveyardCards')).not.toContain('petals')
    })
    it('otherwise draws three cards and goes to the graveyard', () => {
      const game = table()
      deck(game, 1, [['Forest', 'deep'], ['Island', 'p3'], ['Island', 'p2'], ['Island', 'p1']])
      game.run('Petals of Insight', {}, {}, ['no'])
      expect(game.zone(1, 'handCards').sort()).toEqual(['p1', 'p2', 'p3'])
      expect(game.zone(1, 'graveyardCards')).toContain('Petals of Insight-spell')
    })
  })

  describe('B6A Grenzo, Dungeon Warden', () => {
    it('enters with X +1/+1 counters and pays {2} to put the bottom card into the graveyard, a small enough creature onto the battlefield', () => {
      const game = table()
      deck(game, 1, [['Serra Angel', 'angel'], ['Grizzly Bears', 'bears'], ['Island', 'island'], ['Forest', 'top']])
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 1, red: 1, green: 0, colorless: 2 }
      const cast = game.castRaw(1, 'Grenzo, Dungeon Warden', 'grenzo', {}, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ black: 0, red: 0, colorless: 0 })
      game.drain()
      const grenzo = game.find('grenzo')
      expect(game.view(grenzo).power).toBe(4)
      // Serra Angel (power 4) is the bottom card: power 4 <= 4, onto the battlefield.
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
      expect(tap(game, 'grenzo').ok).toBe(true)
      expect(game.seats[0].manaCounters.colorless).toBe(0)
      game.drain()
      expect(game.seatOf('angel')).toBe(1)
      // Grizzly Bears next; then the Island stays in the graveyard.
      game.act('grenzo')
      expect(game.seatOf('bears')).toBe(1)
      game.act('grenzo')
      expect(game.zone(1, 'graveyardCards')).toEqual(['island'])
      expect(game.zone(1, 'mainDeck')).toEqual(['top'])
    })
    it('a creature with greater power stays in the graveyard; {2} is required', () => {
      const game = table()
      deck(game, 1, [['Serra Angel', 'angel'], ['Forest', 'top']])
      game.put(1, 'Grenzo, Dungeon Warden', 'grenzo')
      game.act('grenzo')
      expect(game.zone(1, 'graveyardCards')).toEqual(['angel'])
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 }
      expect(tap(game, 'grenzo').ok).toBe(false)
    })
  })
})
