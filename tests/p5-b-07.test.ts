// Consolidated test suite (20 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { advanceCombatStep, declareAttacker } from '../server/combat-rules.mjs'
import { getBattlefieldTriggeredAbilities, getPlayerStatics, refreshBattlefieldRuleEffects, getCardSpellDefinition } from '../server/card-rules.mjs'
import { finishBlocks, advance, pass } from './support/combat-table'
import { addSeat } from './support/table-helpers'
import { activateKeywordAbility, castSpell, playBasicLand, activateLandAbility } from '../server/rules-engine.mjs'
import { castOfferTable as b24Table } from './support/family-table'
import { adjustPermanentCounter, getCounterAmount } from '../server/rules-state/rules-counters.mjs'

describe("b22s-saw-in-half", () => {
  // B22S: Saw in Half.
  const NAMES = ['Saw in Half', 'Craw Wurm', 'Hill Giant', 'Giant Growth', 'Darksteel Myr', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const pt = (game: any, card: any) => { const view = game.view(card); return [Number(view.power), Number(view.toughness)] }

  describe('B22S Saw in Half', () => {
    it('its controller gets two copies with half the power and toughness it last had, rounded up ({2}{B} paid)', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      game.run('Giant Growth', { targetCardId: 'giant' })
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 1, red: 0, green: 0, colorless: 2 }
      const cast = game.castRaw(1, 'Saw in Half', 'saw', { targetCardId: 'giant' }, {})
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((n) => n === 0)).toBe(true)
      game.drain()
      expect(game.find('giant')).toBeUndefined()
      const halves = game.tokens(2, 'Hill Giant')
      expect(halves).toHaveLength(2)
      // 6/6 (3/3 + 3/3) halved: 3/3.
      expect(pt(game, halves[0])).toEqual([3, 3])
      const wurm = table()
      wurm.put(1, 'Craw Wurm', 'wurm')
      wurm.run('Saw in Half', { targetCardId: 'wurm' })
      // 6/4 halved: 3/2.
      expect(wurm.tokens(1, 'Craw Wurm').map((card: any) => pt(wurm, card))).toEqual([[3, 2], [3, 2]])
    })
    it('an indestructible creature doesn\'t die: no copies', () => {
      const game = table()
      game.put(2, 'Darksteel Myr', 'myr')
      game.run('Saw in Half', { targetCardId: 'myr' })
      expect(game.find('myr')).toBeTruthy()
      expect(game.tokens(2, 'Darksteel Myr')).toHaveLength(0)
    })
  })
})

describe("b22t-absorbing-man", () => {
  // B22T: Absorbing Man.
  const NAMES = ['Absorbing Man', 'Sol Ring', 'Pacifism', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const pt = (game: any, card: any) => { const view = game.view(card); return [Number(view.power), Number(view.toughness)] }

  describe('B22T Absorbing Man', () => {
    it('at your first main phase becomes a legendary 4/4 Human Villain artifact creature copy named Absorbing Man until your next turn', () => {
      const game = table()
      game.put(1, 'Absorbing Man', 'man')
      game.put(2, 'Sol Ring', 'ring')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Pacifism', 'pac').attachedToCardId = 'bears'
      game.step('draw')
      expect(game.state.step).toBe('precombatMain')
      expect(game.offered()).toEqual(expect.arrayContaining(['ring']))
      expect(game.offered()).not.toContain('pac')
      expect(game.offered()).not.toContain('bears')
      game.drain(['ring'])
      const man = game.find('man')
      expect(man.name).toBe('Absorbing Man')
      const view = game.view(man)
      const line = String(view.type_line ?? man.type_line)
      for (const word of ['Legendary', 'Artifact', 'Creature']) expect(line.split(' — ')[0].split(' ')).toContain(word)
      expect(line.split(' — ')[1]).toBe('Human Villain')
      expect(pt(game, man)).toEqual([4, 4])
      expect(view.keywords).toContain('Vigilance')
      const pass = (seatId: number, next: number) => {
        Object.assign(game.state, { step: 'cleanup', activeSeatId: seatId, prioritySeatId: seatId, attackers: [], blockers: [] })
        const advanced: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
        expect(advanced.ok, advanced.error).toBe(true)
        Object.assign(game.state, advanced.turnState)
        expect(game.state.activeSeatId).toBe(next)
      }
      pass(1, 2)
      expect(game.find('man').name).toBe('Absorbing Man')
      expect(pt(game, game.find('man'))).toEqual([4, 4])
      pass(2, 1)
      expect(game.view(game.find('man')).type_line ?? game.find('man').type_line).toBe('Legendary Creature — Human Villain')
    })
    it('up to one: choosing nothing changes nothing', () => {
      const game = table()
      game.put(1, 'Absorbing Man', 'man')
      game.put(2, 'Sol Ring', 'ring')
      game.step('draw')
      game.drain([[]])
      expect(game.find('man').type_line).toBe('Legendary Creature — Human Villain')
    })
  })
})

describe("b22u-kimahri", () => {
  // B22U: Kimahri, Valiant Guardian.
  const NAMES = ['Kimahri, Valiant Guardian', 'Serra Angel', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const pt = (game: any, card: any) => { const view = game.view(card); return [Number(view.power), Number(view.toughness)] }

  describe('B22U Kimahri, Valiant Guardian', () => {
    it('counter, tap, then may become a copy named Kimahri with vigilance; the counter stays and the ability is kept', () => {
      const game = table()
      game.put(1, 'Kimahri, Valiant Guardian', 'kimahri')
      game.put(2, 'Serra Angel', 'angel')
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Hill Giant', 'mine')
      game.step('precombatMain')
      expect(game.offered()).toEqual(expect.arrayContaining(['angel', 'giant']))
      expect(game.offered()).not.toContain('mine')
      game.drain(['giant', 'yes'])
      const kimahri = game.find('kimahri')
      expect(game.find('giant').rotation).toBe(90)
      expect(kimahri.name).toBe('Kimahri, Valiant Guardian')
      // Hill Giant 3/3 plus the +1/+1 counter.
      expect(pt(game, kimahri)).toEqual([4, 4])
      expect(game.view(kimahri).keywords).toContain('Vigilance')
      // Next combat: the ability is still there (two counters now), and it may decline.
      game.step('precombatMain')
      game.drain(['angel', 'no'])
      expect(pt(game, game.find('kimahri'))).toEqual([5, 5])
      expect(game.find('angel').rotation).toBe(90)
    })
  })
})

describe("b22v-aurora-shifter", () => {
  // B22V: Aurora Shifter.
  const NAMES = ['Aurora Shifter', 'Serra Angel', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('B22V Aurora Shifter', () => {
    it('gets energy equal to its combat damage; pays {E}{E} to become a copy of another creature you control, keeping both abilities', () => {
      const game = table()
      game.put(1, 'Aurora Shifter', 'shifter')
      game.put(1, 'Serra Angel', 'angel')
      game.put(2, 'Hill Giant', 'theirs')
      game.attack('shifter'); game.drain(); finishBlocks(game); game.drain(); game.dealCombatDamage(); game.drain()
      expect(game.seats[0].energyCounters).toBe(1)
      // Not enough energy: nothing is asked.
      game.step('precombatMain'); game.drain()
      expect(game.find('shifter').name).toBe('Aurora Shifter')
      game.seats[0].energyCounters = 3
      game.step('precombatMain')
      game.drain(['yes', 'angel'])
      expect(game.seats[0].energyCounters).toBe(1)
      const shifter = game.find('shifter')
      expect(shifter.name).toBe('Serra Angel')
      // As a 4/4 Angel it deals 4 combat damage: 4 more energy.
      game.find('shifter').rotation = 0
      game.attack('shifter'); game.drain(); finishBlocks(game); game.drain(); game.dealCombatDamage(); game.drain()
      expect(game.seats[0].energyCounters).toBe(5)
    })
    it('declining keeps it as it is and keeps the energy', () => {
      const game = table()
      game.put(1, 'Aurora Shifter', 'shifter')
      game.put(1, 'Serra Angel', 'angel')
      game.seats[0].energyCounters = 2
      game.step('precombatMain')
      game.drain(['no'])
      expect(game.find('shifter').name).toBe('Aurora Shifter')
      expect(game.seats[0].energyCounters).toBe(2)
    })
  })
})

describe("b22w-reveal-and-become-copy", () => {
  // B22W: Nascent Metamorph, Vesuvan Drifter.
  const NAMES = ['Nascent Metamorph', 'Vesuvan Drifter', 'Serra Angel', 'Hill Giant', 'Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const library = (game: any, seatId: number, entries: [string, string][]) => {
    game.seats[seatId - 1].mainDeck = []
    // The last entry is the top card.
    for (const [name, id] of entries) game.put(seatId, name, id, 'mainDeck')
  }

  describe('B22W reveal and become a copy', () => {
    it('Nascent Metamorph attacking: becomes a copy of the opponent\'s first revealed creature until end of turn; the revealed cards go to the bottom', () => {
      const game = table()
      game.put(1, 'Nascent Metamorph', 'meta')
      library(game, 2, [['Forest', 'bottom'], ['Serra Angel', 'angel'], ['Island', 'i1'], ['Island', 'i2']])
      game.attack('meta')
      game.drain()
      expect(game.find('meta').name).toBe('Serra Angel')
      const deck = game.zone(2, 'mainDeck')
      // Bottom first: the three revealed cards are below the Forest now.
      expect(deck.slice(0, 3).sort()).toEqual(['angel', 'i1', 'i2'])
      expect(deck[3]).toBe('bottom')
      game.step('endStep'); game.drain()
      expect(game.find('meta').name).toBe('Nascent Metamorph')
    })
    it('Vesuvan Drifter: you may look at your top card; a creature on top makes it a flying copy until end of turn, a land does not', () => {
      const game = table()
      game.put(1, 'Vesuvan Drifter', 'drifter')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((getPlayerStatics(game.seats, game.state, 1) as any).lookAtTopOfLibrary).toBe(true)
      library(game, 1, [['Hill Giant', 'giant'], ['Island', 'top']])
      game.step('precombatMain'); game.drain(['yes'])
      expect(game.find('drifter').name).toBe('Vesuvan Drifter')
      library(game, 1, [['Island', 'under'], ['Hill Giant', 'giant']])
      game.step('precombatMain'); game.drain(['yes'])
      const drifter = game.find('drifter')
      expect(drifter.name).toBe('Hill Giant')
      expect(game.view(drifter).keywords).toContain('Flying')
      expect(game.zone(1, 'mainDeck')).toEqual(['under', 'giant'])
    })
  })
})

describe("b22x-amplifire", () => {
  // B22X: Amplifire.
  const NAMES = ['Amplifire', 'Craw Wurm', 'Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const pt = (game: any, id: string) => { const view = game.view(game.find(id)); return [Number(view.power), Number(view.toughness)] }

  describe('B22X Amplifire', () => {
    it('its base P/T become twice the revealed creature\'s until your next turn; a counter stays on top; revealed cards go to the bottom', () => {
      const game = table()
      game.put(1, 'Amplifire', 'amp').plusOneCounters = 1
      game.seats[0].mainDeck = []
      for (const [name, id] of [['Forest', 'bottom'], ['Craw Wurm', 'wurm'], ['Island', 'top']]) game.put(1, name, id, 'mainDeck')
      game.step('untap'); game.drain()
      // Craw Wurm 6/4: 12/8 base, plus the counter.
      expect(pt(game, 'amp')).toEqual([13, 9])
      expect(game.zone(1, 'mainDeck').slice(0, 2).sort()).toEqual(['top', 'wurm'])
      expect(game.zone(1, 'mainDeck')[2]).toBe('bottom')
      const pass = (seatId: number, next: number) => {
        Object.assign(game.state, { step: 'cleanup', activeSeatId: seatId, prioritySeatId: seatId, attackers: [], blockers: [] })
        const advanced: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
        expect(advanced.ok, advanced.error).toBe(true)
        Object.assign(game.state, advanced.turnState)
      }
      pass(1, 2)
      expect(pt(game, 'amp')).toEqual([13, 9])
    })
    it('no creature card in the library: nothing changes', () => {
      const game = table()
      game.put(1, 'Amplifire', 'amp')
      game.seats[0].mainDeck = []
      for (const id of ['l1', 'l2']) game.put(1, 'Island', id, 'mainDeck')
      game.step('untap'); game.drain()
      const view = game.view(game.find('amp'))
      expect([view.power, view.toughness].map(Number)).toEqual([0, 0].map((n) => n + Number(cards.get('Amplifire').power ?? 0)))
    })
  })
})

describe("b22y-jolene", () => {
  // B22Y: Jolene, the Plunder Queen.
  const NAMES = ['Jolene, the Plunder Queen', 'Grizzly Bears', 'Hill Giant', 'Big Score', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('B22Y Jolene, the Plunder Queen', () => {
    it('your attack on an opponent with two creatures: one trigger, a Treasure plus the additional one', () => {
      const game = table()
      game.put(1, 'Jolene, the Plunder Queen', 'jolene')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      game.attack('bears', 'giant'); game.drain()
      expect(game.tokens(1, 'Treasure')).toHaveLength(2)
    })
    it('an opponent attacking you is not attacking your opponents: no Treasure', () => {
      const game = table()
      game.put(1, 'Jolene, the Plunder Queen', 'jolene')
      game.put(2, 'Grizzly Bears', 'bears')
      game.attackAs(2, 'bears'); game.drain()
      expect(game.tokens(2, 'Treasure')).toHaveLength(0)
      expect(game.tokens(1, 'Treasure')).toHaveLength(0)
    })
    it('Treasures you create get one more; sacrificing five Treasures puts five +1/+1 counters on Jolene (four are not enough)', () => {
      const game = table()
      game.put(1, 'Jolene, the Plunder Queen', 'jolene')
      for (const id of ['x1', 'x2']) game.put(1, 'Island', id, 'handCards')
      game.run('Big Score', {}, { costs: { payments: [{ cardIds: ['x1'] }] } })
      game.run('Big Score', {}, { costs: { payments: [{ cardIds: ['x2'] }] } })
      const treasures = game.tokens(1, 'Treasure').map((card: any) => card.id)
      expect(treasures).toHaveLength(6)
      expect(game.activate('jolene', { costPayments: [{ cardIds: treasures.slice(0, 4) }] }).ok).toBe(false)
      game.act('jolene', { costPayments: [{ cardIds: treasures.slice(0, 5) }] })
      expect(game.find('jolene').plusOneCounters).toBe(5)
      expect(game.tokens(1, 'Treasure')).toHaveLength(1)
    })
  })
})

describe("b22z-curie", () => {
  // B22Z: Curie, Emergent Intelligence.
  const NAMES = ['Curie, Emergent Intelligence', 'Myr Enforcer', 'Ornithopter', 'Grizzly Bears', 'Giant Growth', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const deck = (game: any) => { for (const id of ['d1', 'd2', 'd3', 'd4', 'd5', 'd6']) game.put(1, 'Island', id, 'mainDeck') }
  const hit = (game: any, id: string) => { game.attack(id); game.drain(); finishBlocks(game); game.drain(); game.dealCombatDamage(); game.drain() }

  describe('B22Z Curie, Emergent Intelligence', () => {
    it('draws cards equal to its base power (a pump does not count)', () => {
      const game = table()
      deck(game)
      game.put(1, 'Curie, Emergent Intelligence', 'curie')
      const hand = game.seats[0].handCards.length
      hit(game, 'curie')
      expect(game.seats[0].handCards.length).toBe(hand + Number(cards.get('Curie, Emergent Intelligence').power))
    })
    it('{1}{U}, exiling another nontoken artifact creature: becomes a copy of it, keeping the draw trigger (base power 4: four cards)', () => {
      const game = table()
      deck(game)
      game.put(1, 'Curie, Emergent Intelligence', 'curie')
      game.put(1, 'Myr Enforcer', 'myr')
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.activate('curie', { costPayments: [{ cardIds: ['bears'] }] }).ok).toBe(false)
      expect(game.activate('curie', { costPayments: [{ cardIds: ['curie'] }] }).ok).toBe(false)
      game.act('curie', { costPayments: [{ cardIds: ['myr'] }] })
      expect(game.zone(1, 'exileCards')).toContain('myr')
      const curie = game.find('curie')
      expect(curie.name).toBe('Myr Enforcer')
      const hand = game.seats[0].handCards.length
      hit(game, 'curie')
      expect(game.seats[0].handCards.length).toBe(hand + 4)
    })
  })
})

describe("b23b-skip-combat-phases", () => {
  // B23B: skipping combat phases: this turn's next one, or all of a player's next turn.
  const NAMES = ['Moment of Silence', 'Full Throttle', 'Yosei, the Morning Star', 'Hill Giant', 'Forest', 'False Peace', 'Empty City Ruse', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const pay = (game: any) => { game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
  // The step after `from` in a turn of `seatId`.
  const after = (game: any, from: string, seatId: number) => { game.step(from, seatId); return game.state.step }
  // The turn ends (cleanup) and the next player's turn begins.
  const turnTo = (game: any, endingSeatId: number) => { game.step('cleanup', endingSeatId); expect(game.state.activeSeatId).toBe(endingSeatId === 1 ? 2 : 1) }

  describe('B23B Moment of Silence', () => {
    it('{W}: the target player skips their next combat phase this turn (one only)', () => {
      const game: any = familyTable(cards)
      pay(game)
      const cast = game.castRaw(1, 'Moment of Silence', 'moment', { targetSeatId: 1 })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.white).toBe(0)
      game.drain()
      expect(after(game, 'precombatMain', 1)).toBe('postcombatMain')
      // A second combat phase this turn is not skipped.
      game.state.additionalCombatPhasesPending = 1
      expect(after(game, 'postcombatMain', 1)).toBe('beginningOfCombat')
    })
    it('the skip ends with the turn: the target player\'s next turn has its combat phase', () => {
      const game: any = familyTable(cards)
      game.run('Moment of Silence', { targetSeatId: 2 })
      expect(after(game, 'precombatMain', 1)).toBe('beginningOfCombat')
      turnTo(game, 1)
      expect(after(game, 'precombatMain', 2)).toBe('beginningOfCombat')
    })
  })

  describe('B23B False Peace and Empty City Ruse', () => {
    it('False Peace {W} on yourself: not this turn; every combat phase of your next turn; not the turn after', () => {
      const game: any = familyTable(cards)
      pay(game)
      const cast = game.castRaw(1, 'False Peace', 'peace', { targetSeatId: 1 })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.white).toBe(0)
      game.drain()
      expect(after(game, 'precombatMain', 1)).toBe('beginningOfCombat')
      turnTo(game, 1)
      expect(after(game, 'precombatMain', 2)).toBe('beginningOfCombat')
      turnTo(game, 2)
      expect(after(game, 'precombatMain', 1)).toBe('postcombatMain')
      // Two additional combat phases: both skipped.
      game.state.additionalCombatPhasesPending = 2
      expect(after(game, 'postcombatMain', 1)).toBe('endStep')
      turnTo(game, 1)
      turnTo(game, 2)
      expect(after(game, 'precombatMain', 1)).toBe('beginningOfCombat')
    })
    it('Empty City Ruse {W}: an opponent only; their next turn has no combat phase (across its steps)', () => {
      const game: any = familyTable(cards)
      pay(game)
      expect(game.castRaw(1, 'Empty City Ruse', 'self', { targetSeatId: 1 }).ok).toBe(false)
      pay(game)
      const cast = game.castRaw(1, 'Empty City Ruse', 'ruse', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.white).toBe(0)
      game.drain()
      expect(after(game, 'precombatMain', 1)).toBe('beginningOfCombat')
      turnTo(game, 1)
      expect(after(game, 'upkeep', 2)).toBe('draw')
      expect(after(game, 'precombatMain', 2)).toBe('postcombatMain')
      turnTo(game, 2)
      turnTo(game, 1)
      expect(after(game, 'precombatMain', 2)).toBe('beginningOfCombat')
    })
  })

  describe('B23B Yosei, the Morning Star', () => {
    it('dies: target player skips their next untap step; up to five target permanents that player controls are tapped', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Yosei, the Morning Star', 'yosei')
      game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Forest', 'forest'); game.put(1, 'Forest', 'mine')
      game.kill('yosei')
      // Only that player's permanents are offered (not your Forest).
      game.answer(1, { value: 'seat:2' })
      expect(game.offered()).toEqual(['bears', 'giant', 'forest'])
      game.drain([['bears', 'forest']])
      expect(game.find('bears').rotation).toBe(90)
      expect(game.find('forest').rotation).toBe(90)
      expect(game.find('giant').rotation).toBe(0)
      // Their next untap step is skipped; the one after it is not.
      turnTo(game, 1)
      game.step('untap', 2)
      expect(game.find('bears').rotation).toBe(90)
      turnTo(game, 2)
      turnTo(game, 1)
      game.step('untap', 2)
      expect(game.find('bears').rotation).toBe(0)
    })
  })

  describe('B23B Full Throttle', () => {
    it('{4}{R}{R} in a main phase: three combat phases in a row; at the beginning of each, creatures that attacked untap', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 2, green: 0, colorless: 4 }
      const cast = game.castRaw(1, 'Full Throttle', 'throttle')
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((value) => value === 0)).toBe(true)
      game.drain()
      expect(game.state.additionalCombatPhasesPending).toBe(2)
      let combats = 0
      for (let round = 0; round < 3; round += 1) {
        game.attack('bears')
        combats += 1
        expect(game.find('bears').rotation).toBe(90)
        game.dealCombatDamage()
        game.runTo('endOfCombat')
        game.step('endOfCombat', 1)
        if (game.state.step === 'beginningOfCombat') {
          game.drain()
          // The Bears attacked this turn: untapped at the beginning of this combat; the Giant never attacked.
          expect(game.find('bears').rotation).toBe(0)
        }
      }
      expect(combats).toBe(3)
      expect(game.state.step).toBe('postcombatMain')
      expect(game.seats[1].lifeTotal).toBe(14)
    })
    it('outside a main phase: no additional combat phase', () => {
      const game: any = familyTable(cards)
      const cast = game.cast('Full Throttle')
      expect(cast.ok, cast.error).toBe(true)
      game.state.step = 'beginningOfCombat'
      game.drain()
      expect(game.state.additionalCombatPhasesPending ?? 0).toBe(0)
    })
  })
})

describe("b23c-enter-attacking", () => {
  // B23C: putting creatures onto the battlefield tapped and attacking (508.4: never declared as attackers).
  const NAMES = ['Shark Shredder, Killer Clone', 'Zara, Renegade Recruiter', 'Ghired, Conclave Exile', 'Hans Eriksson', 'Loki, the Deceiver', 'Ellie, Brick Master', 'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const empty = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

  describe('B23C Shark Shredder, Killer Clone', () => {
    const sneakIn = (pool: any) => {
      const game: any = familyTable(cards)
      game.put(2, 'Jace Beleren', 'jace')
      game.put(2, 'Hill Giant', 'dead', 'graveyardCards'); game.put(2, 'Grizzly Bears', 'dead-bears', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears').rotation = 90
      Object.assign(game.state, { step: 'declareBlockers', attackersFinalized: true, blockersFinalized: true, attackers: [{ cardId: 'bears', defenderSeatId: 2 }], blockers: [] })
      game.seats[0].manaCounters = { ...empty, ...pool }
      return { game, result: game.castRaw(1, 'Shark Shredder, Killer Clone', 'shark', {}, { sneak: true, sneakReturnCardId: 'bears' }) }
    }
    it('sneak {3}{B}{B}: enters tapped and attacking; its first-strike damage puts a creature card of that player\'s graveyard onto the battlefield attacking that player', () => {
      expect(sneakIn({ black: 2, colorless: 2 }).result.ok).toBe(false)
      const { game, result } = sneakIn({ black: 2, colorless: 3 })
      expect(result.ok, result.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((value) => value === 0)).toBe(true)
      game.drain()
      expect(game.find('shark').rotation).toBe(90)
      expect(game.zone(1, 'handCards')).toContain('bears')
      game.dealCombatDamage('firstStrikeDamage')
      expect(game.seats[1].lifeTotal).toBe(16)
      game.drain(['dead'])
      expect(game.seatOf('dead')).toBe(1)
      expect(game.find('dead').rotation).toBe(90)
      // Attacking that player, not the planeswalker: no choice was asked.
      expect(game.state.attackers.find((attack: any) => attack.cardId === 'dead')).toEqual({ cardId: 'dead', defenderSeatId: 2 })
      game.dealCombatDamage()
      expect(game.seats[1].lifeTotal).toBe(13)
    })
    it('up to one: choosing none puts nothing onto the battlefield', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Shark Shredder, Killer Clone', 'shark')
      game.put(2, 'Hill Giant', 'dead', 'graveyardCards')
      game.attack('shark')
      game.dealCombatDamage('firstStrikeDamage')
      game.drain([[]])
      expect(game.zone(2, 'graveyardCards')).toContain('dead')
    })
  })

  describe('B23C Ellie, Brick Master', () => {
    it('a player attacking one of your opponents creates a tapped 1/1 black Fungus Zombie Cordyceps Infected attacking that opponent', () => {
      const game: any = familyTable(cards)
      addSeat(game, cards)
      game.put(3, 'Ellie, Brick Master', 'ellie')
      game.put(1, 'Grizzly Bears', 'bears')
      advance(game, 'beginningOfCombat', 1)
      game.state.attackers = []; game.state.blockers = []
      expect((declareAttacker(game.seats, game.state, 1, 'bears', 2) as any).ok).toBe(true)
      pass(game, 1); pass(game, 2); pass(game, 3)
      game.drain()
      const [token] = game.tokens(1, 'Cordyceps Infected')
      expect(token).toBeTruthy()
      expect(token.rotation).toBe(90)
      expect(game.view(token).typeLine).toContain('Fungus Zombie')
      expect([game.view(token).power, game.view(token).toughness]).toEqual([1, 1])
      expect(game.view(token).colors).toEqual(['B'])
      expect(game.state.attackers.find((attack: any) => attack.cardId === token.id)?.defenderSeatId).toBe(2)
    })
    it('a player attacking you (not your opponent) creates nothing', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Ellie, Brick Master', 'ellie')
      game.put(1, 'Grizzly Bears', 'bears')
      game.attack('bears')
      game.drain()
      expect(game.tokens(1, 'Cordyceps Infected')).toHaveLength(0)
      // Ellie's controller attacking: they create the token.
      const own: any = familyTable(cards)
      own.put(1, 'Ellie, Brick Master', 'ellie')
      own.attack('ellie')
      own.drain()
      expect(own.tokens(1, 'Cordyceps Infected')).toHaveLength(1)
    })
  })

  describe('B23C Loki, the Deceiver', () => {
    const setup = () => {
      const game: any = familyTable(cards)
      game.put(1, 'Loki, the Deceiver', 'loki')
      Object.assign(game.put(1, 'Hill Giant', 'villain'), { type_line: 'Legendary Creature — Giant Villain' })
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Jace Beleren', 'jace')
      return game
    }
    it('attacks: a tapped attacking nonlegendary Illusion copy of another Villain (it chooses what it attacks), sacrificed at the next end step', () => {
      const game = setup()
      game.attack('loki')
      // Only the other Villain is offered (not Loki, not the Bears).
      expect(game.offered()).toEqual(['villain'])
      game.drain(['villain', 'card:jace'])
      const [copy] = game.tokens(1, 'Hill Giant')
      expect(copy.rotation).toBe(90)
      const view = game.view(copy)
      expect(view.typeLine).not.toContain('Legendary')
      expect(view.typeLine).toContain('Illusion')
      expect(game.state.attackers.find((attack: any) => attack.cardId === copy.id)).toMatchObject({ defenderSeatId: 2, defenderCardId: 'jace' })
      game.dealCombatDamage()
      game.drain()
      // Loki (a Villain) dealt combat damage to the player: one card for the batch.
      expect(game.seats[1].lifeTotal).toBe(16)
      expect(game.seats[0].handCards).toHaveLength(1)
      game.step('postcombatMain', 1)
      game.drain()
      expect(game.tokens(1, 'Hill Giant')).toHaveLength(0)
      expect(game.find('villain')).toBeTruthy()
    })
    it('only another Villain you control can be the target; a non-Villain dealing damage draws nothing', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Loki, the Deceiver', 'loki')
      game.put(1, 'Grizzly Bears', 'bears')
      game.attack('loki', 'bears')
      game.drain()
      expect(game.tokens(1, 'Grizzly Bears')).toHaveLength(0)
      const other: any = familyTable(cards)
      other.put(1, 'Loki, the Deceiver', 'loki')
      other.put(1, 'Grizzly Bears', 'bears')
      other.attack('bears')
      other.dealCombatDamage()
      other.drain()
      expect(other.seats[0].handCards).toHaveLength(0)
    })
  })

  describe('B23C Hans Eriksson', () => {
    const setup = (top: string) => {
      const game: any = familyTable(cards)
      game.put(1, 'Hans Eriksson', 'hans')
      game.seats[0].mainDeck.push({ ...structuredClone(cards.get(top)), id: 'top', ownerSeatId: 1, rotation: 0 })
      return game
    }
    it('a creature card on top enters tapped and attacking (no planeswalker there: the player), then fights Hans', () => {
      const game = setup('Hill Giant')
      game.attack('hans')
      game.drain()
      expect(game.find('top').rotation).toBe(90)
      expect(game.state.attackers.find((attack: any) => attack.cardId === 'top')?.defenderSeatId).toBe(2)
      // Hans (1/4) and the Giant (3/3) fought: 3 damage to Hans, 1 to the Giant.
      expect(game.find('hans').damageMarked).toBe(3)
      expect(game.find('top').damageMarked).toBe(1)
    })
    it('defending player with a planeswalker: the creature may attack it instead', () => {
      const game = setup('Grizzly Bears')
      game.put(2, 'Jace Beleren', 'jace')
      game.attack('hans')
      game.drain(['card:jace'])
      expect(game.state.attackers.find((attack: any) => attack.cardId === 'top')).toMatchObject({ defenderSeatId: 2, defenderCardId: 'jace' })
    })
    it('a noncreature card goes to your hand; nothing fights', () => {
      const game = setup('Island')
      game.attack('hans')
      game.drain()
      expect(game.zone(1, 'handCards')).toContain('top')
      expect(game.find('hans').damageMarked ?? 0).toBe(0)
    })
  })

  describe('B23C Ghired, Conclave Exile', () => {
    it('{2}{R}{G}{W} enters: a 4/4 trample Rhino; attacks: populate, the copy tapped and attacking', () => {
      const game: any = familyTable(cards)
      game.seats[0].manaCounters = { ...empty, red: 1, green: 1, white: 1, colorless: 2 }
      const cast = game.castRaw(1, 'Ghired, Conclave Exile', 'ghired')
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((value) => value === 0)).toBe(true)
      game.drain()
      const [rhino] = game.tokens(1, 'Rhino')
      expect(game.view(rhino).keywords).toContain('Trample')
      expect([game.view(rhino).power, game.view(rhino).toughness]).toEqual([4, 4])
      game.find('ghired').enteredTurnNumber = 0
      game.state.cardsEnteredOrChangedControlThisTurn = []
      game.put(2, 'Jace Beleren', 'jace')
      game.attack('ghired')
      game.drain(['seat:2'])
      const rhinos = game.tokens(1, 'Rhino')
      expect(rhinos).toHaveLength(2)
      const copy = rhinos.find((token: any) => token.id !== rhino.id)
      expect(copy.rotation).toBe(90)
      expect(game.state.attackers.find((attack: any) => attack.cardId === copy.id)?.defenderSeatId).toBe(2)
      // The Rhino that was already there isn't attacking.
      expect(game.state.attackers.some((attack: any) => attack.cardId === rhino.id)).toBe(false)
    })
    it('no creature token: populate makes nothing', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Ghired, Conclave Exile', 'ghired')
      game.attack('ghired')
      game.drain()
      expect(game.seats[0].battlefieldCards).toHaveLength(1)
    })
  })

  describe('B23C Zara, Renegade Recruiter', () => {
    it('attacks: a creature card from defending player\'s hand enters under your control tapped and attacking; it returns to its owner\'s hand at the next end step', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Zara, Renegade Recruiter', 'zara')
      game.put(2, 'Hill Giant', 'giant', 'handCards'); game.put(2, 'Island', 'island', 'handCards')
      game.attack('zara')
      expect(game.offered()).toEqual([])
      game.resolve()
      // Only the creature card is offered.
      expect(game.offered()).toEqual(['giant'])
      game.drain([['giant']])
      expect(game.seatOf('giant')).toBe(1)
      expect(game.find('giant').rotation).toBe(90)
      expect(game.state.attackers.find((attack: any) => attack.cardId === 'giant')?.defenderSeatId).toBe(2)
      game.dealCombatDamage()
      expect(game.seats[1].lifeTotal).toBe(20 - 4 - 3)
      game.step('postcombatMain', 1)
      game.drain()
      expect(game.zone(2, 'handCards')).toContain('giant')
    })
    it('you may decline: nothing enters', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Zara, Renegade Recruiter', 'zara')
      game.put(2, 'Hill Giant', 'giant', 'handCards')
      game.attack('zara')
      game.drain([[]])
      expect(game.zone(2, 'handCards')).toContain('giant')
    })
  })
})

describe("b23e-equip-crew", () => {
  // B23E: equip and crew variants.
  const NAMES = ['Balthier and Fran', 'Thorin, Mountain-king', 'Short Sword', 'Bonesplitter', 'Sleek Schooner', 'Irontread Crusher', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    cards.get('Sleek Schooner').keywordValues = { Crew: 1 }
    cards.get('Irontread Crusher').keywordValues = { Crew: 3 }
  })

  const empty = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const crew = (game: any, vehicle: string, crewIds: string[]) => {
    const result: any = activateKeywordAbility(game.seats, game.state, 1, vehicle, 'crew', undefined, getBattlefieldTriggeredAbilities as any, crewIds)
    expect(result.ok, result.error).toBe(true)
    game.drain()
  }

  describe('B23E Balthier and Fran', () => {
    const setup = () => {
      const game: any = familyTable(cards)
      game.put(1, 'Balthier and Fran', 'bf'); game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Sleek Schooner', 'schooner'); game.put(1, 'Irontread Crusher', 'crusher')
      game.step('upkeep', 1); game.step('draw', 1); game.step('precombatMain', 1)
      expect(game.state.combatPhaseNumber).toBe(1)
      return game
    }
    it('Vehicles you control get +1/+1, reach and vigilance', () => {
      const game = setup()
      crew(game, 'schooner', ['bears'])
      const view = game.view(game.find('schooner'))
      expect([view.power, view.toughness]).toEqual([5, 4])
      expect(view.keywords).toEqual(expect.arrayContaining(['Reach', 'Vigilance']))
    })
    it('a Vehicle it crewed attacks in the first combat: pay {1}{R}{G} for an additional combat phase; not for a Vehicle another creature crewed', () => {
      const game = setup()
      crew(game, 'crusher', ['bf'])
      crew(game, 'schooner', ['bears'])
      game.attack('crusher', 'schooner')
      expect(game.stacked('bf')).toBe(1)
      game.seats[0].manaCounters = { ...empty, red: 1, green: 1, colorless: 1 }
      game.drain(['pay'])
      expect(Object.values(game.seats[0].manaCounters).every((value) => value === 0)).toBe(true)
      expect(game.state.additionalCombatPhasesPending).toBe(1)
      // Vigilance: the Crusher stays untapped.
      expect(game.find('crusher').rotation).toBe(0)
    })
    it('declining (or no mana) adds nothing; in a later combat phase it doesn\'t trigger', () => {
      const game = setup()
      crew(game, 'crusher', ['bf'])
      game.attack('crusher')
      game.drain(['decline'])
      expect(game.state.additionalCombatPhasesPending ?? 0).toBe(0)
      const later = setup()
      crew(later, 'crusher', ['bf'])
      later.state.combatPhaseNumber = 2
      later.attack('crusher')
      expect(later.stacked('bf')).toBe(0)
    })
  })

  describe('B23E Thorin, Mountain-king', () => {
    it('{3}{R} enters: attach two target Equipment you control to target creature you control; it then deals damage equal to its power to up to one target creature', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Short Sword', 'sword'); game.put(1, 'Bonesplitter', 'splitter'); game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Bonesplitter', 'their-splitter')
      game.seats[0].manaCounters = { ...empty, red: 1, colorless: 3 }
      const cast = game.castRaw(1, 'Thorin, Mountain-king', 'thorin')
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((value) => value === 0)).toBe(true)
      game.resolve()
      // Only your Equipment are offered.
      expect(game.offered()).toEqual(['sword', 'splitter'])
      game.drain([['sword', 'splitter'], 'bears', 'giant'])
      expect(game.find('sword').attachedToCardId).toBe('bears')
      expect(game.find('splitter').attachedToCardId).toBe('bears')
      // Bears 2 + 1 + 2 = 5 power: the 3/3 Giant dies.
      expect(game.find('giant')).toBeUndefined()
    })
    it('no Equipment chosen (or already attached there): no damage', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Short Sword', 'sword'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Grizzly Bears', 'theirs')
      game.find('sword').attachedToCardId = 'bears'
      game.enter('Thorin, Mountain-king', 'thorin')
      game.drain([['sword'], 'bears'])
      expect(game.find('theirs')).toBeTruthy()
      expect(game.state.stack).toHaveLength(0)
    })
  })
})

describe("b23f-auras-and-control", () => {
  // B23F: Auras moving between creatures, and control-changing Auras.
  const NAMES = ['Breath of Fury', 'Soul Ransom', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const empty = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

  describe('B23F Breath of Fury', () => {
    const setup = () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant').rotation = 90
      game.put(2, 'Grizzly Bears', 'theirs')
      game.seats[0].manaCounters = { ...empty, red: 2, colorless: 1 }
      expect(game.castRaw(1, 'Breath of Fury', 'short', { targetCardId: 'bears' }).ok).toBe(false)
      game.seats[0].manaCounters = { ...empty, red: 2, colorless: 2 }
      expect(game.castRaw(1, 'Breath of Fury', 'theirs-target', { targetCardId: 'theirs' }).ok).toBe(false)
      game.seats[0].manaCounters = { ...empty, red: 2, colorless: 2 }
      const cast = game.castRaw(1, 'Breath of Fury', 'breath', { targetCardId: 'bears' })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.find('breath').attachedToCardId).toBe('bears')
      return game
    }
    it('{2}{R}{R}: combat damage to a player: sacrifice it, move the Aura to another creature you control, untap them all, one more combat', () => {
      const game = setup()
      game.put(1, 'Grizzly Bears', 'other').rotation = 90
      game.attack('bears')
      game.dealCombatDamage()
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.offered()).toEqual([])
      game.drain(['giant'])
      expect(game.find('other').rotation).toBe(0)
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
      expect(game.find('breath').attachedToCardId).toBe('giant')
      expect(game.find('giant').rotation).toBe(0)
      expect(game.state.additionalCombatPhasesPending).toBe(1)
    })
    it('no other creature to attach to: the creature is sacrificed, nothing else happens (the Aura then goes to the graveyard)', () => {
      const game = setup()
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => card.id !== 'giant')
      game.attack('bears')
      game.dealCombatDamage()
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
      expect(game.state.additionalCombatPhasesPending ?? 0).toBe(0)
    })
  })

  describe('B23F Soul Ransom', () => {
    const setup = () => {
      const game: any = familyTable(cards)
      game.put(2, 'Hill Giant', 'giant')
      game.seats[0].manaCounters = { ...empty, blue: 1, black: 1, colorless: 2 }
      const cast = game.castRaw(1, 'Soul Ransom', 'ransom', { targetCardId: 'giant' })
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((value) => value === 0)).toBe(true)
      game.drain()
      return game
    }
    it('{2}{U}{B}: you control the enchanted creature', () => {
      const game = setup()
      game.view(game.find('giant'))
      expect(game.seatOf('giant')).toBe(1)
    })
    it('only an opponent may discard two cards: the Aura\'s controller sacrifices it and draws two; the creature goes back', () => {
      const game = setup()
      game.put(1, 'Island', 'mine1', 'handCards'); game.put(1, 'Island', 'mine2', 'handCards')
      expect(game.activate('ransom', { costPayments: [{ cardIds: ['mine1', 'mine2'] }] }).ok).toBe(false)
      game.put(2, 'Island', 'd1', 'handCards'); game.put(2, 'Island', 'd2', 'handCards')
      game.state.prioritySeatId = 2
      expect(game.activate('ransom', { seatId: 2, costPayments: [{ cardIds: ['d1'] }] }).ok).toBe(false)
      game.act('ransom', { seatId: 2, costPayments: [{ cardIds: ['d1', 'd2'] }] })
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['d1', 'd2']))
      expect(game.zone(1, 'graveyardCards')).toContain('ransom')
      expect(game.seats[0].handCards).toHaveLength(4)
      expect(game.seats[1].handCards).toHaveLength(0)
      game.view(game.find('giant'))
      expect(game.seatOf('giant')).toBe(2)
    })
  })
})

describe("b23g-additional-steps", () => {
  // B23G: additional upkeep and end steps (queued after this step or this phase; each is a real step with its triggers).
  const NAMES = ['Obeka, Splitter of Seconds', 'Sphinx of the Second Sun', 'Shadow of the Second Sun', 'Paradox Haze', "Y'shtola Rhul", 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const empty = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const next = (game: any) => { game.step(game.state.step, game.state.activeSeatId); return game.state.step }

  describe('B23G Obeka, Splitter of Seconds', () => {
    it('combat damage to a player (2): two additional upkeep steps after the combat phase, then the postcombat main phase', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Obeka, Splitter of Seconds', 'obeka')
      game.find('obeka').power = '2'
      game.attack('obeka')
      game.dealCombatDamage()
      expect(game.seats[1].lifeTotal).toBe(18)
      game.drain()
      expect(next(game)).toBe('endOfCombat')
      expect(next(game)).toBe('upkeep')
      expect(next(game)).toBe('upkeep')
      expect(next(game)).toBe('postcombatMain')
      expect(next(game)).toBe('endStep')
    })
    it('no damage dealt (blocked): no additional step', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Obeka, Splitter of Seconds', 'obeka')
      game.attack('obeka')
      game.state.attackers = []
      game.dealCombatDamage()
      game.drain()
      expect(next(game)).toBe('endOfCombat')
      expect(next(game)).toBe('postcombatMain')
    })
  })

  describe('B23G Paradox Haze', () => {
    it('{2}{U} enchanting a player: at their first upkeep each turn, one additional upkeep step (not a third)', () => {
      const game: any = familyTable(cards)
      game.seats[0].manaCounters = { ...empty, blue: 1, colorless: 2 }
      const cast = game.castRaw(1, 'Paradox Haze', 'haze', { targetSeatId: 1 })
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((value) => value === 0)).toBe(true)
      game.drain()
      game.step('cleanup', 2)
      expect(game.state.activeSeatId).toBe(1)
      expect(next(game)).toBe('upkeep')
      expect(game.stacked('haze')).toBe(1)
      game.drain()
      expect(next(game)).toBe('upkeep')
      // The additional upkeep is not the first: nothing triggers.
      expect(game.stacked('haze')).toBe(0)
      expect(next(game)).toBe('draw')
    })
    it('the other player\'s upkeep: no trigger', () => {
      const game: any = familyTable(cards)
      game.run('Paradox Haze', { targetSeatId: 1 })
      game.step('cleanup', 1)
      expect(game.state.activeSeatId).toBe(2)
      expect(next(game)).toBe('upkeep')
      expect(game.stacked('haze')).toBe(0)
      expect(next(game)).toBe('draw')
    })
  })

  describe("B23G Y'shtola Rhul", () => {
    it('your end step: flicker target creature you control (a new object); the first end step adds one more end step, which flickers again but adds none', () => {
      const game: any = familyTable(cards)
      game.put(1, "Y'shtola Rhul", 'yshtola')
      game.put(1, 'Grizzly Bears', 'bears').rotation = 90
      game.put(2, 'Hill Giant', 'giant')
      game.step('postcombatMain', 1)
      expect(game.state.step).toBe('endStep')
      game.drain(['bears'])
      expect(game.find('bears').rotation).toBe(0)
      expect(game.find('bears').battlefieldExits).toBe(1)
      expect(next(game)).toBe('endStep')
      expect(game.stacked('yshtola')).toBe(1)
      game.drain(['bears'])
      expect(game.find('bears').battlefieldExits).toBe(2)
      expect(next(game)).toBe('cleanup')
    })
  })

  describe('B23G Sphinx of the Second Sun and Shadow of the Second Sun', () => {
    it('Sphinx: your postcombat main phase adds a beginning phase (untap, upkeep with its triggers, draw) before the end step; not on an opponent\'s turn', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Sphinx of the Second Sun', 'sphinx')
      game.put(1, 'Grizzly Bears', 'bears').rotation = 90
      game.step('endOfCombat', 1)
      expect(game.state.step).toBe('postcombatMain')
      expect(game.stacked('sphinx')).toBe(1)
      game.drain()
      const hand = game.seats[0].handCards.length
      expect(next(game)).toBe('untap')
      expect(game.find('bears').rotation).toBe(0)
      expect(next(game)).toBe('upkeep')
      expect(next(game)).toBe('draw')
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      expect(next(game)).toBe('endStep')
      const theirs: any = familyTable(cards)
      theirs.put(1, 'Sphinx of the Second Sun', 'sphinx')
      theirs.step('endOfCombat', 2)
      expect(theirs.stacked('sphinx')).toBe(0)
      expect(next(theirs)).toBe('endStep')
    })
    it('Shadow {4}{U}{U}: the enchanted player\'s postcombat main phase adds a beginning phase', () => {
      const game: any = familyTable(cards)
      game.seats[0].manaCounters = { ...empty, blue: 2, colorless: 4 }
      const cast = game.castRaw(1, 'Shadow of the Second Sun', 'shadow', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((value) => value === 0)).toBe(true)
      game.drain()
      game.step('endOfCombat', 1)
      expect(game.stacked('shadow')).toBe(0)
      expect(next(game)).toBe('endStep')
      game.step('endOfCombat', 2)
      expect(game.stacked('shadow')).toBe(1)
      game.drain()
      expect(next(game)).toBe('untap')
      expect(next(game)).toBe('upkeep')
      expect(next(game)).toBe('draw')
      expect(next(game)).toBe('endStep')
    })
  })
})

describe("b24b-no-piece", () => {
  // B24B: no-piece names: Invasive Surgery, Chronomantic Escape, Ecstatic Beauty, Theater of Horrors, Hedonist's Trove.
  const NAMES = ['Invasive Surgery', 'Chronomantic Escape', 'Ecstatic Beauty', 'Theater of Horrors', "Hedonist's Trove",
    'Divination', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Mountain', 'Lightning Bolt', 'Sol Ring', 'Mind Stone', 'Shivan Sand-Mage',
    'Liliana of the Veil', 'Rancor', 'Wild Growth', 'Shambling Swarm', 'Smirking Spelljacker']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0 })
  const table = () => {
    const game = b24Table(cards)
    for (const seat of game.seats) seat.mainDeck = Array.from({ length: 6 }, (_, index) => copy('Island', `lib-${seat.id}-${index}`, seat.id))
    return game
  }
  const onTop = (game: any, seatId: number, name: string, id: string) => {
    const card = copy(name, id, seatId)
    game.seats[seatId - 1].mainDeck.push(card)
    return card
  }
  const exiled = (game: any, id: string, seatId = 1) => game.seats[seatId - 1].exileCards.find((card: any) => card.id === id)
  const castFrom = (game: any, seatId: number, id: string, sourceZone: string, targets: any = {}) => {
    game.mana()
    game.state.prioritySeatId = seatId
    const card = game.seats.flatMap((seat: any) => seat.exileCards).find((entry: any) => entry.id === id)
    return castSpell(game.seats, game.state, seatId, id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, { sourceZone }) as any
  }

  describe('B24B Invasive Surgery', () => {
    // Seat 2 casts Divination; seat 1 answers.
    const setup = (delirium: boolean) => {
      const game = table()
      game.put(2, 'Divination', 'their-gy', 'graveyardCards'); game.put(2, 'Divination', 'their-hand', 'handCards')
      game.seats[1].mainDeck.push(copy('Divination', 'their-lib', 2))
      if (delirium) for (const [name, id] of [['Grizzly Bears', 'c'], ['Island', 'l'], ['Lightning Bolt', 'i'], ['Sol Ring', 'a']]) game.put(1, name, `gy-${id}`, 'graveyardCards')
      game.state.activeSeatId = 2
      const divination = game.cast('Divination', {}, {}, 2)
      expect(divination.ok, divination.error).toBe(true)
      const spell = game.state.stack.find((item: any) => item.kind === 'spell')
      game.state.prioritySeatId = 1
      const surgery = game.cast('Invasive Surgery', { stackObjectId: spell.id })
      expect(surgery.ok, surgery.error).toBe(true)
      return game
    }
    it('counters target sorcery; with delirium it exiles the chosen cards of that name from the spell controller\'s graveyard, hand and library', () => {
      const game = setup(true)
      game.drain([['their-gy', 'their-hand', 'their-lib', 'Divination-spell']])
      expect(game.zone(2, 'exileCards').sort()).toEqual(['Divination-spell', 'their-gy', 'their-hand', 'their-lib'])
      expect(game.zone(2, 'handCards')).not.toContain('their-hand')
    })
    it('without delirium it only counters the spell', () => {
      const game = setup(false)
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['their-gy', 'Divination-spell']))
      expect(game.zone(2, 'handCards')).toContain('their-hand')
      expect(game.zone(2, 'exileCards')).toEqual([])
    })
    it('can\'t target an instant', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant')
      const bolt = game.cast('Lightning Bolt', { targetCardId: 'giant' }, {}, 2)
      expect(bolt.ok, bolt.error).toBe(true)
      const spell = game.state.stack.find((item: any) => item.kind === 'spell')
      game.state.prioritySeatId = 1
      expect(game.cast('Invasive Surgery', { stackObjectId: spell.id }).ok).toBe(false)
    })
  })

  describe('B24B Chronomantic Escape', () => {
    it('until your next turn creatures can\'t attack you; it exiles itself with three time counters', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'late', 'handCards')
      game.run('Chronomantic Escape')
      expect(exiled(game, 'Chronomantic Escape-spell')).toMatchObject({ timeCounters: 3, suspendInExile: true })
      Object.assign(game.state, { turnNumber: game.state.turnNumber + 1, activeSeatId: 2, step: 'declareAttackers', prioritySeatId: 2, attackers: [], blockers: [] })
      expect((declareAttacker(game.seats, game.state, 2, 'bears', 1) as any).ok).toBe(false)
      // A creature that entered later can't attack either.
      game.seats[1].handCards = []; game.put(2, 'Hill Giant', 'late')
      expect((declareAttacker(game.seats, game.state, 2, 'late', 1) as any).ok).toBe(false)
    })
    it('is suspended from the hand for {2}{W}; the restriction ends at your next turn', () => {
      const game = table()
      const card = game.put(1, 'Chronomantic Escape', 'escape', 'handCards')
      game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 1 }
      expect((activateKeywordAbility(game.seats, game.state, 1, card.id, 'suspend') as any).ok).toBe(false)
      game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
      expect((activateKeywordAbility(game.seats, game.state, 1, card.id, 'suspend') as any).ok).toBe(true)
      expect(exiled(game, 'escape')).toMatchObject({ timeCounters: 3, suspendInExile: true })
      const other = table()
      other.put(2, 'Grizzly Bears', 'bears')
      other.run('Chronomantic Escape')
      other.state.turnNumber += 1
      other.step('cleanup', 2)
      other.step('cleanup', 1)
      Object.assign(other.state, { turnNumber: other.state.turnNumber + 2, activeSeatId: 2, step: 'declareAttackers', prioritySeatId: 2, attackers: [], blockers: [] })
      expect((declareAttacker(other.seats, other.state, 2, 'bears', 1) as any).ok).toBe(true)
    })
  })

  describe('B24B Ecstatic Beauty', () => {
    it('exiles the top three, lets you play them this turn, and suspends the one with suspend with four time counters', () => {
      const game = table()
      onTop(game, 1, 'Shivan Sand-Mage', 'mage'); onTop(game, 1, 'Grizzly Bears', 'top-bears'); onTop(game, 1, 'Mountain', 'top-land')
      game.run('Ecstatic Beauty')
      expect(game.zone(1, 'exileCards').sort()).toEqual(['mage', 'top-bears', 'top-land'])
      expect(exiled(game, 'mage')).toMatchObject({ timeCounters: 4, suspendInExile: true })
      expect(exiled(game, 'top-bears').timeCounters ?? 0).toBe(0)
      expect(castFrom(game, 1, 'top-bears', 'landImpulse').ok).toBe(true)
      game.drain()
      expect((playBasicLand(game.seats, game.state, 1, 'top-land', { sourceZone: 'landImpulse' }) as any).ok).toBe(true)
    })
    it('is suspended for {R} with four time counters', () => {
      const game = table()
      const card = game.put(1, 'Ecstatic Beauty', 'beauty', 'handCards')
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 }
      expect((activateKeywordAbility(game.seats, game.state, 1, card.id, 'suspend') as any).ok).toBe(false)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 }
      expect((activateKeywordAbility(game.seats, game.state, 1, card.id, 'suspend') as any).ok).toBe(true)
      expect(exiled(game, 'beauty')).toMatchObject({ timeCounters: 4, suspendInExile: true })
    })
  })

  describe('B24B Theater of Horrors', () => {
    it('exiles the top card at your upkeep; it is playable during your turn only once an opponent lost life this turn', () => {
      const game = table()
      game.put(1, 'Theater of Horrors', 'theater')
      onTop(game, 1, 'Grizzly Bears', 'top-bears')
      game.state.turnNumber += 1
      game.step('untap')
      game.drain()
      expect(exiled(game, 'top-bears')?.exiledWithCardId).toBe('theater')
      Object.assign(game.state, { step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1 })
      expect(castFrom(game, 1, 'top-bears', 'landImpulse').ok).toBe(false)
      game.act('theater', { index: 0, targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(castFrom(game, 1, 'top-bears', 'landImpulse').ok).toBe(true)
    })
    it('{3}{R} can hit a planeswalker; it is not playable on an opponent\'s turn, and lands play too', () => {
      const game = table()
      game.put(1, 'Theater of Horrors', 'theater')
      game.put(2, 'Liliana of the Veil', 'lili').numberCounter = 3
      game.act('theater', { index: 0, targetCardId: 'lili' })
      expect(game.find('lili').numberCounter).toBe(2)
      game.put(1, 'Mountain', 'top-land', 'exileCards').exiledWithCardId = 'theater'
      onTop(game, 1, 'Grizzly Bears', 'top-bears')
      game.state.turnNumber += 1
      game.step('untap')
      game.drain()
      Object.assign(game.state, { step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1 })
      game.act('theater', { index: 0, targetSeatId: 2 })
      Object.assign(game.state, { activeSeatId: 2, prioritySeatId: 1 })
      expect(castFrom(game, 1, 'top-bears', 'landImpulse').ok).toBe(false)
      Object.assign(game.state, { activeSeatId: 1, prioritySeatId: 1 })
      expect((playBasicLand(game.seats, game.state, 1, 'top-land', { sourceZone: 'landImpulse' }) as any).ok).toBe(true)
    })
  })

  describe("B24B Hedonist's Trove", () => {
    const setup = () => {
      const game = table()
      for (const [name, id] of [['Grizzly Bears', 'their-bears'], ['Hill Giant', 'their-giant'], ['Mountain', 'their-land']]) game.put(2, name, id, 'graveyardCards')
      game.put(1, 'Island', 'my-gy', 'graveyardCards')
      game.run("Hedonist's Trove", {}, {}, ['2'])
      const trove = game.seats[0].battlefieldCards.find((card: any) => card.name === "Hedonist's Trove")
      return { game, trove }
    }
    it('exiles target opponent\'s graveyard linked to it; you may cast one spell from among them each turn and play their lands', () => {
      const { game, trove } = setup()
      expect(game.zone(2, 'exileCards').sort()).toEqual(['their-bears', 'their-giant', 'their-land'])
      expect(game.zone(1, 'graveyardCards')).toEqual(['my-gy'])
      expect(exiled(game, 'their-bears', 2).exiledWithCardId).toBe(trove.id)
      expect(castFrom(game, 1, 'their-bears', 'landImpulse').ok).toBe(true)
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('their-bears')
      expect(castFrom(game, 1, 'their-giant', 'landImpulse').ok).toBe(false)
      expect((playBasicLand(game.seats, game.state, 1, 'their-land', { sourceZone: 'landImpulse' }) as any).ok).toBe(true)
      game.state.turnNumber += 1
      expect(castFrom(game, 1, 'their-giant', 'landImpulse').ok).toBe(true)
    })
  })

  describe('B24B Shambling Swarm', () => {
    it('dying, it distributes three -1/-1 counters among up to three creatures; they are removed at the next end step', () => {
      const other = table()
      other.put(1, 'Shambling Swarm', 'swarm'); other.put(2, 'Serra Angel', 'angel'); other.put(2, 'Hill Giant', 'giant')
      other.kill('swarm')
      other.drain([['angel', 'giant'], '2,1'])
      const view = (id: string) => other.view(other.find(id))
      expect(other.find('angel').counters?.['-1/-1'] ?? other.find('angel').minusOneCounters).toBe(2)
      expect([view('angel').power, view('giant').power]).toEqual([2, 2])
      other.step('postcombatMain', 1)
      other.drain()
      expect([view('angel').power, view('giant').power]).toEqual([4, 3])
    })
  })

  describe('B24B Smirking Spelljacker', () => {
    it('exiles an opponent\'s spell as it enters; attacking, it may cast that card free', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine')
      game.state.activeSeatId = 2
      const bolt = game.cast('Lightning Bolt', { targetCardId: 'mine' }, {}, 2)
      expect(bolt.ok, bolt.error).toBe(true)
      const spell = game.state.stack.find((item: any) => item.kind === 'spell')
      game.state.prioritySeatId = 1
      const jacker = game.cast('Smirking Spelljacker')
      expect(jacker.ok, jacker.error).toBe(true)
      game.resolve()
      game.drain([spell.id])
      expect(game.zone(2, 'exileCards')).toEqual(['Lightning Bolt-spell'])
      expect(game.find('mine')).toBeDefined()
      Object.assign(game.state, { activeSeatId: 1, turnNumber: game.state.turnNumber + 1, step: 'precombatMain', prioritySeatId: 1 })
      game.find('Smirking Spelljacker-spell').enteredTurnNumber = 0
      game.put(2, 'Hill Giant', 'giant')
      game.attack('Smirking Spelljacker-spell')
      game.drain()
      game.castOffer('Lightning Bolt-spell', { targetCardId: 'giant' })
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['Lightning Bolt-spell', 'giant']))
    })
    it('can\'t exile your own spell; with nothing exiled the attack trigger does nothing', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      const bolt = game.cast('Lightning Bolt', { targetCardId: 'giant' })
      expect(bolt.ok, bolt.error).toBe(true)
      game.put(1, 'Smirking Spelljacker', 'jacker').enteredTurnNumber = 0
      game.trigger([{ type: 'permanent-entered', cardId: 'jacker', seatId: 1, ownerSeatId: 1, cardName: 'Smirking Spelljacker', name: 'Smirking Spelljacker', sourceZone: 'hand' }])
      expect(game.state.stack.filter((item: any) => item.sourceCardId === 'jacker').length).toBe(0)
      game.drain()
      game.state.cardsEnteredOrChangedControlThisTurn = []
      game.attack('jacker')
      expect(game.state.stack.filter((item: any) => item.sourceCardId === 'jacker').length).toBe(0)
    })
  })
})

describe("b24c-foretold", () => {
  // B24C: "it becomes foretold": Ethereal Valkyrie, The Foretold Soldier.
  const NAMES = ['Ethereal Valkyrie', 'The Foretold Soldier', 'Serra Angel', 'Grizzly Bears', 'Hill Giant', 'Island', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const table = () => {
    const game = b24Table(cards)
    for (const seat of game.seats) seat.mainDeck = Array.from({ length: 6 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${seat.id}-${index}`, ownerSeatId: seat.id }))
    return game
  }
  const exiled = (game: any, id: string, seatId = 1) => game.seats[seatId - 1].exileCards.find((card: any) => card.id === id)
  const castForetold = (game: any, id: string, pool: Record<string, number>, targets: any = {}) => {
    game.seats[0].manaCounters = { ...none, ...pool }
    game.state.prioritySeatId = 1
    return castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(exiled(game, id)), targets, getBattlefieldTriggeredAbilities, { sourceZone: 'foretell' }) as any
  }

  describe('B24C Ethereal Valkyrie', () => {
    it('entering, it draws, then a card from your hand is foretold face down; cast it on a later turn for its mana cost reduced by {2}', () => {
      const game = table()
      game.put(1, 'Serra Angel', 'angel', 'handCards')
      game.enter('Ethereal Valkyrie', 'valkyrie')
      game.drain(['angel'])
      expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['lib-1-5'])
      expect(exiled(game, 'angel')).toMatchObject({ faceDown: true, isForetoldFaceDown: true, foretoldBySeatId: 1, foretoldCostReduction: 2 })
      // Not the same turn.
      expect(castForetold(game, 'angel', { white: 1, colorless: 2 }).ok).toBe(false)
      game.state.turnNumber += 1
      // Serra Angel {3}{W}{W} reduced by {2}: {1}{W}{W}.
      expect(castForetold(game, 'angel', { white: 2 }).ok).toBe(false)
      const cast = castForetold(game, 'angel', { white: 2, colorless: 1 })
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0)).toBe(0)
      game.drain()
      expect(game.find('angel')).toBeDefined()
      expect(game.find('angel').isForetoldFaceDown).toBeUndefined()
    })
    it('attacking, it does it again, even after the Valkyrie left the battlefield the foretold card stays castable', () => {
      const game = table()
      game.put(1, 'Ethereal Valkyrie', 'valkyrie'); game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      game.attack('valkyrie')
      game.drain(['bears'])
      expect(exiled(game, 'bears')).toMatchObject({ isForetoldFaceDown: true, foretoldCostReduction: 2 })
      game.seats[0].battlefieldCards = []
      game.state.turnNumber += 1
      game.state.step = 'precombatMain'; game.state.stack = []
      // Grizzly Bears {1}{G} reduced by {2}: {G}.
      const cast = castForetold(game, 'bears', { green: 1 })
      expect(cast.ok, cast.error).toBe(true)
    })
  })

  describe('B24C The Foretold Soldier', () => {
    it('dealing damage, it is exiled face down and foretold; it is cast on a later turn for {1}{G}', () => {
      const game = table()
      game.put(1, 'The Foretold Soldier', 'soldier')
      game.attack('soldier')
      game.dealCombatDamage()
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(14)
      expect(game.find('soldier')).toBeUndefined()
      expect(exiled(game, 'soldier')).toMatchObject({ faceDown: true, isForetoldFaceDown: true, foretoldBySeatId: 1 })
      Object.assign(game.state, { turnNumber: game.state.turnNumber + 1, step: 'precombatMain', activeSeatId: 1, stack: [] })
      expect(castForetold(game, 'soldier', { green: 1 }).ok).toBe(false)
      const cast = castForetold(game, 'soldier', { green: 1, colorless: 1 })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.find('soldier')).toBeDefined()
    })
    it('the foretell action pays {2} from the hand; it must be blocked and only by one creature', () => {
      const game = table()
      game.put(1, 'The Foretold Soldier', 'hand-soldier', 'handCards')
      game.seats[0].manaCounters = { ...none, colorless: 2 }
      expect((activateKeywordAbility(game.seats, game.state, 1, 'hand-soldier', 'foretell') as any).ok).toBe(true)
      expect(exiled(game, 'hand-soldier')).toMatchObject({ isForetoldFaceDown: true })
      const view = game.view(game.put(1, 'The Foretold Soldier', 'soldier'))
      expect(view.keywords).toContain('Must be blocked if able')
    })
  })
})

describe("b24d-exile-cast-costs", () => {
  // B24D: Aven Interrupter, Doc Aurlock, Cosmos Charger.
  const NAMES = ['Aven Interrupter', 'Doc Aurlock, Grizzled Genius', 'Cosmos Charger', 'Divination', 'Think Twice', 'Aloe Alchemist', 'Grizzly Bears',
    'Island', 'Hill Giant', 'Doomskar']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const table = () => {
    const game = b24Table(cards)
    for (const seat of game.seats) seat.mainDeck = Array.from({ length: 6 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${seat.id}-${index}`, ownerSeatId: seat.id }))
    return game
  }
  const pool = (game: any, seatId: number, mana: Record<string, number>) => { game.seats[seatId - 1].manaCounters = { ...none, ...mana } }
  const left = (game: any, seatId: number) => Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, n: any) => sum + n, 0)
  const castFromZone = (game: any, seatId: number, id: string, sourceZone: string, targets: any = {}) => {
    const card = game.seats.flatMap((seat: any) => [...seat.exileCards, ...seat.graveyardCards, ...seat.handCards]).find((entry: any) => entry.id === id)
    game.state.prioritySeatId = seatId
    return castSpell(game.seats, game.state, seatId, id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, { sourceZone }) as any
  }
  const keyword = (game: any, seatId: number, id: string, name: string) => activateKeywordAbility(game.seats, game.state, seatId, id, name, undefined, getBattlefieldTriggeredAbilities) as any

  describe('B24D Aven Interrupter', () => {
    // Seat 2 casts Divination; seat 1 flashes in Aven Interrupter and exiles it.
    const interrupt = () => {
      const game = table()
      game.state.activeSeatId = 2
      const divination = game.cast('Divination', {}, {}, 2)
      expect(divination.ok, divination.error).toBe(true)
      const spell = game.state.stack.find((item: any) => item.kind === 'spell')
      game.state.prioritySeatId = 1
      const aven = game.cast('Aven Interrupter')
      expect(aven.ok, aven.error).toBe(true)
      game.resolve()
      game.drain([spell.id])
      return game
    }
    it('exiles target spell; it becomes plotted: its owner casts it as a sorcery on a later turn without its mana cost, plus the {2} tax', () => {
      const game = interrupt()
      expect(game.zone(2, 'exileCards')).toEqual(['Divination-spell'])
      expect(game.zone(2, 'graveyardCards')).toEqual([])
      expect(game.state.stack).toEqual([])
      // Not this turn.
      pool(game, 2, { colorless: 2 })
      expect(castFromZone(game, 2, 'Divination-spell', 'landImpulse').ok).toBe(false)
      Object.assign(game.state, { turnNumber: game.state.turnNumber + 1, activeSeatId: 2, step: 'precombatMain' })
      pool(game, 2, { colorless: 1 })
      expect(castFromZone(game, 2, 'Divination-spell', 'landImpulse').ok).toBe(false)
      pool(game, 2, { colorless: 2 })
      const cast = castFromZone(game, 2, 'Divination-spell', 'landImpulse')
      expect(cast.ok, cast.error).toBe(true)
      expect(left(game, 2)).toBe(0)
    })
    it('the tax is on opponents\' spells cast from a graveyard (flashback), not on yours or on spells cast from a hand', () => {
      const game = table()
      game.put(1, 'Aven Interrupter', 'aven')
      game.put(2, 'Think Twice', 'their-twice', 'graveyardCards')
      game.put(1, 'Think Twice', 'my-twice', 'graveyardCards')
      game.state.activeSeatId = 2
      pool(game, 2, { blue: 1, colorless: 2 })
      expect(castFromZone(game, 2, 'their-twice', 'graveyard').ok).toBe(false)
      pool(game, 2, { blue: 1, colorless: 4 })
      expect(castFromZone(game, 2, 'their-twice', 'graveyard').ok).toBe(true)
      expect(left(game, 2)).toBe(0)
      game.drain()
      game.state.activeSeatId = 1
      pool(game, 1, { blue: 1, colorless: 2 })
      expect(castFromZone(game, 1, 'my-twice', 'graveyard').ok).toBe(true)
      game.drain()
      game.put(2, 'Grizzly Bears', 'their-bears', 'handCards')
      Object.assign(game.state, { activeSeatId: 2, step: 'precombatMain', stack: [] })
      pool(game, 2, { green: 1, colorless: 1 })
      expect(castFromZone(game, 2, 'their-bears', 'hand').ok).toBe(true)
    })
  })

  describe('B24D Doc Aurlock, Grizzled Genius', () => {
    it('spells you cast from your graveyard or from exile cost {2} less; plotting costs {2} less', () => {
      const game = table()
      game.put(1, 'Doc Aurlock, Grizzled Genius', 'doc')
      game.put(1, 'Think Twice', 'twice', 'graveyardCards')
      pool(game, 1, { blue: 1 })
      const flashback = castFromZone(game, 1, 'twice', 'graveyard')
      expect(flashback.ok, flashback.error).toBe(true)
      expect(left(game, 1)).toBe(0)
      game.drain()
      // Aloe Alchemist's plot {1}{G} costs {G}.
      game.put(1, 'Aloe Alchemist', 'aloe', 'handCards')
      game.put(1, 'Grizzly Bears', 'bears')
      pool(game, 1, { green: 1 })
      const plotted = keyword(game, 1, 'aloe', 'plot')
      expect(plotted.ok, plotted.error).toBe(true)
      expect(left(game, 1)).toBe(0)
      game.drain()
    })
    it('spells from the hand cost the same; without Doc, plotting costs its full cost', () => {
      const game = table()
      game.put(1, 'Doc Aurlock, Grizzled Genius', 'doc')
      game.put(1, 'Hill Giant', 'giant', 'handCards')
      pool(game, 1, { red: 1, colorless: 1 })
      expect(castFromZone(game, 1, 'giant', 'hand').ok).toBe(false)
      const other = table()
      other.put(1, 'Aloe Alchemist', 'aloe', 'handCards')
      pool(other, 1, { green: 1 })
      expect(keyword(other, 1, 'aloe', 'plot').ok).toBe(false)
    })
  })

  describe('B24D Cosmos Charger', () => {
    it('foretelling costs {1} and can be done on an opponent\'s turn; its own foretell {2}{U} is cast on a later turn', () => {
      const game = table()
      game.put(1, 'Cosmos Charger', 'charger')
      game.put(1, 'Doomskar', 'doomskar', 'handCards')
      game.put(1, 'Cosmos Charger', 'hand-charger', 'handCards')
      Object.assign(game.state, { activeSeatId: 2, step: 'precombatMain' })
      pool(game, 1, { colorless: 1 })
      const foretold = keyword(game, 1, 'doomskar', 'foretell')
      expect(foretold.ok, foretold.error).toBe(true)
      expect(left(game, 1)).toBe(0)
      pool(game, 1, { colorless: 1 })
      expect(keyword(game, 1, 'hand-charger', 'foretell').ok).toBe(true)
      Object.assign(game.state, { turnNumber: game.state.turnNumber + 1, activeSeatId: 1 })
      pool(game, 1, { blue: 1, colorless: 1 })
      expect(castFromZone(game, 1, 'hand-charger', 'foretell').ok).toBe(false)
      pool(game, 1, { blue: 1, colorless: 2 })
      const cast = castFromZone(game, 1, 'hand-charger', 'foretell')
      expect(cast.ok, cast.error).toBe(true)
    })
    it('without Cosmos Charger, foretelling costs {2} and only during your turn', () => {
      const game = table()
      game.put(1, 'Doomskar', 'doomskar', 'handCards')
      Object.assign(game.state, { activeSeatId: 2, step: 'precombatMain' })
      pool(game, 1, { colorless: 2 })
      expect(keyword(game, 1, 'doomskar', 'foretell').ok).toBe(false)
      game.state.activeSeatId = 1
      pool(game, 1, { colorless: 1 })
      expect(keyword(game, 1, 'doomskar', 'foretell').ok).toBe(false)
      pool(game, 1, { colorless: 2 })
      expect(keyword(game, 1, 'doomskar', 'foretell').ok).toBe(true)
    })
  })
})

describe("b24e-granted-escape", () => {
  // B24E: Desdemona, Freedom's Edge.
  const NAMES = ["Desdemona, Freedom's Edge", 'Grizzly Bears', 'Serra Angel', 'Hill Giant', 'Island', 'Solemn Simulacrum', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const table = () => {
    const game = b24Table(cards)
    game.put(1, "Desdemona, Freedom's Edge", 'desdemona')
    for (const [name, id] of [['Grizzly Bears', 'gy-bears'], ['Serra Angel', 'gy-angel'], ['Island', 'gy-island'], ['Lightning Bolt', 'gy-bolt'], ['Solemn Simulacrum', 'gy-solemn']]) game.put(1, name, id, 'graveyardCards')
    return game
  }
  const escape = (game: any, id: string, exiled: string[], mana: Record<string, number>) => {
    game.seats[0].manaCounters = { ...none, ...mana }
    Object.assign(game.state, { step: 'postcombatMain', prioritySeatId: 1, stack: [] })
    const card = game.seats[0].graveyardCards.find((entry: any) => entry.id === id)
    return castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'escape', escapeCardIds: exiled }) as any
  }

  describe("B24E Desdemona, Freedom's Edge", () => {
    it('attacking, a creature card with mana value 3 or less gains escape this turn: its mana cost plus two other cards exiled', () => {
      const game = table()
      game.attack('desdemona')
      game.drain(['gy-bears'])
      expect(escape(game, 'gy-bears', ['gy-island'], { green: 1, colorless: 1 }).ok).toBe(false)
      expect(escape(game, 'gy-bears', ['gy-island', 'gy-bolt'], { green: 1 }).ok).toBe(false)
      const cast = escape(game, 'gy-bears', ['gy-island', 'gy-bolt'], { green: 1, colorless: 1 })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.zone(1, 'exileCards').sort()).toEqual(['gy-bolt', 'gy-island'])
      game.drain()
      expect(game.find('gy-bears')).toBeDefined()
    })
    it('an artifact creature card of any mana value can be targeted; the escape lasts only this turn', () => {
      const game = table()
      game.attack('desdemona')
      game.drain(['gy-solemn'])
      game.state.turnNumber += 1
      expect(escape(game, 'gy-solemn', ['gy-island', 'gy-bolt'], { colorless: 4 }).ok).toBe(false)
    })
    it('a nonartifact creature card with mana value 4 or more is not a legal target, and nothing else gains escape', () => {
      const game = table()
      game.attack('desdemona')
      const choice = game.state.pendingKeywordChoice
      const options = (choice?.decision?.options ?? []).map((option: any) => option.id ?? option.value)
      expect(options).not.toContain('gy-angel')
      expect(options).toEqual(expect.arrayContaining(['gy-bears', 'gy-solemn']))
      game.drain(['gy-bears'])
      expect(escape(game, 'gy-angel', ['gy-island', 'gy-bolt'], { white: 2, colorless: 3 }).ok).toBe(false)
    })
  })
})

describe("b24f-jhoira", () => {
  // B24F: Jhoira of the Ghitu.
  const NAMES = ['Jhoira of the Ghitu', 'Grizzly Bears', 'Island', 'Shivan Sand-Mage', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const table = () => {
    const game = b24Table(cards)
    for (const seat of game.seats) seat.mainDeck = Array.from({ length: 8 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${seat.id}-${index}`, ownerSeatId: seat.id }))
    game.put(1, 'Jhoira of the Ghitu', 'jhoira')
    return game
  }
  const exiled = (game: any, id: string) => game.seats[0].exileCards.find((card: any) => card.id === id)
  const activate = (game: any, cardId: string, mana: Record<string, number>) => {
    game.seats[0].manaCounters = { ...none, ...mana }
    return activateLandAbility(game.seats, game.state, 1, 'jhoira', 0, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, [{ cardIds: [cardId] }]) as any
  }
  const upkeep = (game: any) => {
    game.state.turnNumber += 1
    game.step('untap')
    for (let guard = 0; guard < 20 && game.state.stack.length && !game.state.pendingKeywordChoice; guard += 1) game.resolve()
  }

  describe('B24F Jhoira of the Ghitu', () => {
    it('{2}, exile a nonland card from your hand: it gets four time counters and suspend; cast free with haste when the last is removed', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      expect(activate(game, 'bears', { colorless: 1 }).ok).toBe(false)
      const result = activate(game, 'bears', { colorless: 2 })
      expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(exiled(game, 'bears')).toMatchObject({ timeCounters: 4, suspendInExile: true })
      for (let turn = 0; turn < 3; turn += 1) upkeep(game)
      expect(exiled(game, 'bears').timeCounters).toBe(1)
      upkeep(game)
      expect(game.state.pendingKeywordChoice?.decision?.options).toEqual([expect.objectContaining({ id: 'bears', free: true })])
      const cast: any = castSpell(game.seats, game.state, 1, 'bears', getCardSpellDefinition(exiled(game, 'bears')), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.view(game.find('bears')).keywords).toContain('Haste')
    })
    it('a land can\'t pay the cost; a card that already has suspend gets four time counters', () => {
      const game = table()
      game.put(1, 'Island', 'land', 'handCards')
      expect(activate(game, 'land', { colorless: 2 }).ok).toBe(false)
      game.put(1, 'Shivan Sand-Mage', 'mage', 'handCards')
      const result = activate(game, 'mage', { colorless: 2 })
      expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(exiled(game, 'mage')).toMatchObject({ timeCounters: 4, suspendInExile: true })
    })
  })
})

describe("b24g-polukranos", () => {
  // B24G: Polukranos, Unchained.
  const NAMES = ['Polukranos, Unchained', 'Grizzly Bears', 'Serra Angel', 'Hill Giant', 'Island', 'Lightning Bolt', 'Craterhoof Behemoth']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const table = () => b24Table(cards)
  const plus = (card: any) => getCounterAmount(card, '+1/+1')

  describe('B24G Polukranos, Unchained', () => {
    it('cast from the hand it enters with six +1/+1 counters; damage is prevented and removes that many counters', () => {
      const game = table()
      game.run('Polukranos, Unchained')
      const hydra = game.find('Polukranos, Unchained-spell')
      expect(plus(hydra)).toBe(6)
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 2
      const bolt = game.cast('Lightning Bolt', { targetCardId: hydra.id }, {}, 2)
      expect(bolt.ok, bolt.error).toBe(true)
      game.drain()
      expect(plus(hydra)).toBe(3)
      expect(hydra.damageMarked ?? 0).toBe(0)
    })
    it('it escapes with twelve counters for {4}{B}{G} and six other cards exiled', () => {
      const game = table()
      const ids = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => `gy-${id}`)
      for (const id of ids) game.put(1, 'Island', id, 'graveyardCards')
      const hydra = game.put(1, 'Polukranos, Unchained', 'hydra', 'graveyardCards')
      game.seats[0].manaCounters = { ...none, black: 1, green: 1, colorless: 4 }
      expect((castSpell(game.seats, game.state, 1, 'hydra', getCardSpellDefinition(hydra), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'escape', escapeCardIds: ids.slice(0, 5) }) as any).ok).toBe(false)
      const cast: any = castSpell(game.seats, game.state, 1, 'hydra', getCardSpellDefinition(hydra), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'escape', escapeCardIds: ids })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(plus(game.find('hydra'))).toBe(12)
    })
    it('put onto the battlefield without being cast it has six; with no counter left, damage is dealt', () => {
      const game = table()
      const hydra = game.enter('Polukranos, Unchained', 'hydra')
      game.drain()
      // Six counters as it enters without a cast (614.1c), not twelve.
      expect(plus(hydra)).toBe(6)
      adjustPermanentCounter(hydra, '+1/+1', -5)
      expect(game.castRaw(2, 'Lightning Bolt', 'bolt-1', { targetCardId: 'hydra' }).ok).toBe(true)
      game.drain()
      // The damage was prevented and its last counter removed: a 0/0, it dies.
      expect(game.find('hydra')).toBeUndefined()
      expect(game.zone(1, 'graveyardCards')).toContain('hydra')
    })
    it('with no +1/+1 counter on it (here a 5/5 base), damage is dealt, not prevented', () => {
      const game = table()
      const hydra = game.enter('Polukranos, Unchained', 'hydra')
      game.drain()
      adjustPermanentCounter(hydra, '+1/+1', -6)
      hydra.power = '5'; hydra.toughness = '5'
      expect(game.castRaw(2, 'Lightning Bolt', 'bolt-1', { targetCardId: 'hydra' }).ok).toBe(true)
      game.drain()
      expect(game.find('hydra').damageMarked).toBe(3)
    })
    it('{1}{B}{G}: it fights another target creature, not itself', () => {
      const game = table()
      game.run('Polukranos, Unchained')
      const hydra = game.find('Polukranos, Unchained-spell')
      game.put(2, 'Hill Giant', 'giant')
      expect(game.activate(hydra.id, { targetCardId: hydra.id }).ok).toBe(false)
      game.act(hydra.id, { targetCardId: 'giant' })
      expect(game.find('giant')).toBeUndefined()
      expect(plus(hydra)).toBe(3)
    })
  })
})

describe("b24h-freestrider-commando", () => {
  // B24H: Freestrider Commando.
  const NAMES = ['Freestrider Commando', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const plus = (card: any) => getCounterAmount(card, '+1/+1')

  describe('B24H Freestrider Commando', () => {
    it('cast for its mana cost it enters without counters', () => {
      const game = b24Table(cards)
      game.run('Freestrider Commando')
      expect(plus(game.find('Freestrider Commando-spell'))).toBe(0)
    })
    it('plotted for {3}{G} and cast free on a later turn, it enters with two +1/+1 counters', () => {
      const game = b24Table(cards)
      game.put(1, 'Freestrider Commando', 'commando', 'handCards')
      game.seats[0].manaCounters = { ...none, green: 1, colorless: 2 }
      expect((activateKeywordAbility(game.seats, game.state, 1, 'commando', 'plot') as any).ok).toBe(false)
      game.seats[0].manaCounters = { ...none, green: 1, colorless: 3 }
      expect((activateKeywordAbility(game.seats, game.state, 1, 'commando', 'plot') as any).ok).toBe(true)
      game.state.turnNumber += 2
      const card = game.seats[0].exileCards.find((entry: any) => entry.id === 'commando')
      const cast: any = castSpell(game.seats, game.state, 1, 'commando', getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(plus(game.find('commando'))).toBe(2)
    })
    it('put onto the battlefield without being cast, it enters with two +1/+1 counters', () => {
      const game = b24Table(cards)
      const commando = game.enter('Freestrider Commando', 'commando')
      game.drain()
      expect(plus(commando)).toBe(2)
    })
  })
})
