// Consolidated test suite (37 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, getPlayerStatics, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { getCounterAmount, adjustPermanentCounter } from '../server/rules-state/rules-counters.mjs'
import { ready } from './support/combat-table'
import { dealDamageForRules } from '../server/rules-state/rules-damage.mjs'
import { castSpell as __imp_castSpell_1, activateLandAbility } from '../server/rules-engine.mjs'
import { resolveInspection } from '../server/table/library-actions.mjs'

describe("n3d-top-cast-and-case", () => {
  // N3D: Eladamri, Korvecdal and Case of the Filched Falcon.
  const NAMES = ['Eladamri, Korvecdal', 'Case of the Filched Falcon', 'Grizzly Bears', 'Hill Giant', 'Llanowar Elves', 'Island', 'Sol Ring', 'Ornithopter', 'Wayfarer\'s Bauble', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const copy = (name: string, id: string, seatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: seatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const view = (game: any, id: string) => game.view(game.find(id))
  const named = (game: any, seatId: number, name: string) => game.seats[seatId - 1].battlefieldCards.filter((card: any) => card.name === name)
  const topCast = (game: any, id: string) => castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(game.seats[0].mainDeck.find((card: any) => card.id === id)), {},
    getBattlefieldTriggeredAbilities, { sourceZone: 'libraryTop' }) as any

  describe('N3D Eladamri, Korvecdal', () => {
    const table = () => {
      const game = familyTable(cards) as any
      game.put(1, 'Eladamri, Korvecdal', 'eladamri')
      game.put(1, 'Grizzly Bears', 'b1'); game.put(1, 'Grizzly Bears', 'b2')
      return game
    }
    it('lets you look at the top card and cast creature spells (not other spells) from the top of your library', () => {
      const game = table()
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const statics = getPlayerStatics(game.seats, game.state, 1) as any
      expect(statics.lookAtTopOfLibrary).toBe(true)
      game.seats[0].mainDeck = [copy('Lightning Bolt', 'bolt')]
      expect(topCast(game, 'bolt').ok).toBe(false)
      game.seats[0].mainDeck = [copy('Hill Giant', 'giant')]
      expect(topCast(game, 'giant').ok).toBe(true)
      const none = familyTable(cards) as any
      none.seats[0].mainDeck = [copy('Hill Giant', 'giant')]
      expect(topCast(none, 'giant').ok).toBe(false)
    })
    it('{G},{T}, tap two creatures: a creature revealed from the top of your library enters the battlefield', () => {
      const game = table()
      game.seats[0].mainDeck = [copy('Island', 'under'), copy('Hill Giant', 'giant')]
      game.act('eladamri', { costPayments: [{ cardIds: ['b1', 'b2'] }] }, ['top'])
      expect(game.zone(1, 'battlefieldCards')).toContain('giant')
      expect(game.find('eladamri').rotation).not.toBe(0); expect(game.find('b1').rotation).not.toBe(0); expect(game.find('b2').rotation).not.toBe(0)
    })
    it('a revealed nonland, noncreature top card stays on top; a revealed hand creature enters, a hand non-creature does not', () => {
      const land = table()
      land.seats[0].mainDeck = [copy('Island', 'under'), copy('Lightning Bolt', 'bolt')]
      land.act('eladamri', { costPayments: [{ cardIds: ['b1', 'b2'] }] }, ['top'])
      expect(land.zone(1, 'battlefieldCards')).not.toContain('bolt')
      expect(land.seats[0].mainDeck.at(-1).id).toBe('bolt')
      const hand = table()
      hand.put(1, 'Llanowar Elves', 'elves', 'handCards'); hand.put(1, 'Lightning Bolt', 'bolt', 'handCards')
      hand.act('eladamri', { costPayments: [{ cardIds: ['b1', 'b2'] }] }, ['hand', ['elves']])
      expect(hand.zone(1, 'battlefieldCards')).toContain('elves')
      const spell = table()
      spell.put(1, 'Lightning Bolt', 'bolt', 'handCards'); spell.put(1, 'Island', 'isle', 'handCards')
      spell.act('eladamri', { costPayments: [{ cardIds: ['b1', 'b2'] }] }, ['hand', ['bolt']])
      expect(spell.zone(1, 'handCards')).toContain('bolt'); expect(spell.zone(1, 'battlefieldCards')).not.toContain('bolt')
    })
    it('refused with fewer than two other untapped creatures, or outside your turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Eladamri, Korvecdal', 'eladamri'); game.put(1, 'Grizzly Bears', 'b1')
      expect(game.activate('eladamri', { costPayments: [{ cardIds: ['b1'] }] }).ok).toBe(false)
      game.put(1, 'Grizzly Bears', 'b2')
      game.state.activeSeatId = 2
      expect(game.activate('eladamri', { costPayments: [{ cardIds: ['b1', 'b2'] }] }).ok).toBe(false)
      game.state.activeSeatId = 1
      expect(game.activate('eladamri', { costPayments: [{ cardIds: ['b1', 'b2'] }] }).ok).toBe(true)
    })
  })

  describe('N3D Case of the Filched Falcon', () => {
    const endStep = (game: any) => { game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }]); game.drain() }
    const solved = (game: any, id: string) => game.find(id).isCaseSolved === true
    it('investigates as it enters; solved at your end step only with three or more artifacts', () => {
      const game = familyTable(cards) as any
      game.run('Case of the Filched Falcon')
      const id = named(game, 1, 'Case of the Filched Falcon')[0].id
      expect(game.tokens(1, 'Clue')).toHaveLength(1)
      endStep(game); expect(solved(game, id)).toBe(false)
      game.put(1, 'Sol Ring', 'ring')
      endStep(game); expect(solved(game, id)).toBe(false)
      game.put(1, 'Ornithopter', 'orni')
      endStep(game); expect(solved(game, id)).toBe(true)
    })
    it('solved: {2}{U}, sacrifice it for four counters and a flying Bird creature on a noncreature artifact', () => {
      const game = familyTable(cards) as any
      game.run('Case of the Filched Falcon')
      const id = named(game, 1, 'Case of the Filched Falcon')[0].id
      game.put(1, 'Sol Ring', 'ring'); game.put(1, 'Ornithopter', 'orni')
      expect(game.activate(id, { targetCardId: 'ring' }).ok).toBe(false)
      endStep(game)
      expect(game.activate(id, { targetCardId: 'orni' }).ok).toBe(false)
      game.act(id, { targetCardId: 'ring' })
      expect(game.zone(1, 'graveyardCards')).toContain(id)
      const ring = view(game, 'ring')
      expect([ring.power, ring.toughness]).toEqual([4, 4]); expect(ring.typeLine).toMatch(/Artifact Creature/); expect(ring.typeLine).toMatch(/Bird/)
      expect(JSON.stringify(ring.keywords)).toMatch(/Flying/)
    })
  })
})

describe("n3e-eowyn-fearless-knight", () => {
  // N3E: Éowyn, Fearless Knight.
  const NAMES = ['Éowyn, Fearless Knight', 'Ghor-Clan Rampager', 'Hill Giant', 'Grizzly Bears', 'Serra Angel', 'Isamaru, Hound of Konda', 'Wurmcoil Engine']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const protections = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? [])

  describe('N3E Éowyn, Fearless Knight', () => {
    it('exiles a creature with greater power and gives your legendary creatures protection from each of its colors (two colors)', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Ghor-Clan Rampager', 'rampager'); game.put(1, 'Isamaru, Hound of Konda', 'isamaru'); game.put(1, 'Grizzly Bears', 'bears')
      game.run('Éowyn, Fearless Knight', {}, {}, ['rampager'])
      expect(game.zone(2, 'exileCards')).toContain('rampager')
      for (const id of ['isamaru', 'Éowyn, Fearless Knight-spell']) {
        expect(protections(game, id)).toMatch(/Protection from red/); expect(protections(game, id)).toMatch(/Protection from green/)
        expect(protections(game, id)).not.toMatch(/Protection from white/)
      }
      expect(protections(game, 'bears')).not.toMatch(/Protection from/)
    })
    it('one color gives one protection; a colorless creature gives none', () => {
      const angel = familyTable(cards) as any
      angel.put(2, 'Serra Angel', 'angel')
      angel.run('Éowyn, Fearless Knight', {}, {}, ['angel'])
      expect(protections(angel, 'Éowyn, Fearless Knight-spell')).toMatch(/Protection from white/)
      expect(protections(angel, 'Éowyn, Fearless Knight-spell')).not.toMatch(/Protection from red/)
      const wurm = familyTable(cards) as any
      wurm.put(2, 'Wurmcoil Engine', 'wurm')
      wurm.run('Éowyn, Fearless Knight', {}, {}, ['wurm'])
      expect(wurm.zone(2, 'exileCards')).toContain('wurm')
      expect(protections(wurm, 'Éowyn, Fearless Knight-spell')).not.toMatch(/Protection from/)
    })
    it('cannot target a creature whose power is not greater than hers, or your own', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Ghor-Clan Rampager', 'mine')
      game.run('Éowyn, Fearless Knight')
      expect(game.zone(2, 'exileCards')).not.toContain('giant'); expect(game.zone(1, 'exileCards')).not.toContain('mine')
      expect(game.zone(2, 'battlefieldCards')).toContain('giant')
    })
  })
})

describe("n3e-vivien-stampede", () => {
  // N3E: Vivien's Stampede.
  const NAMES = ["Vivien's Stampede", 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const keywords = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? [])

  describe("N3E Vivien's Stampede", () => {
    it('each creature you control gains vigilance, trample and melee until end of turn (not an opponent\'s)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Hill Giant', 'theirs')
      game.run("Vivien's Stampede")
      for (const id of ['bears', 'giant']) for (const word of ['Vigilance', 'Trample', 'Melee']) expect(keywords(game, id)).toMatch(new RegExp(word))
      expect(keywords(game, 'theirs')).not.toMatch(/Trample|Melee|Vigilance/)
      game.runTo('postcombatMain'); game.drain(); game.runTo('endStep'); game.runTo('upkeep'); game.drain()
      expect(game.state.turnNumber).toBe(3)
      expect(keywords(game, 'bears')).not.toMatch(/Melee/)
    })
    it('in the next main phase draws a card for each player dealt combat damage (one, then two) and not when nobody was', () => {
      const one = familyTable(cards) as any
      one.put(1, 'Grizzly Bears', 'bears')
      one.run("Vivien's Stampede")
      one.attack('bears'); one.drain(); one.dealCombatDamage(); one.drain()
      const before = one.zone(1, 'handCards').length
      one.runTo('postcombatMain'); one.drain()
      expect(one.zone(1, 'handCards')).toHaveLength(before + 1)
      const two = familyTable(cards) as any
      two.run("Vivien's Stampede")
      two.state.combatDamagedSeatIdsThisTurn = [1, 2]
      two.runTo('postcombatMain'); two.drain()
      expect(two.zone(1, 'handCards')).toHaveLength(2)
      const none = familyTable(cards) as any
      none.run("Vivien's Stampede")
      none.runTo('postcombatMain'); none.drain()
      expect(none.zone(1, 'handCards')).toHaveLength(0)
    })
  })
})

describe("n3f-satya-aetherflux-genius", () => {
  // N3F: Satya, Aetherflux Genius.
  const NAMES = ['Satya, Aetherflux Genius', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const endStep = (game: any, answers: any[] = []) => { game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }]); game.drain(answers) }
  const copies = (game: any, name: string) => game.seats[0].battlefieldCards.filter((card: any) => card.isToken && card.name === name)

  describe('N3F Satya, Aetherflux Genius', () => {
    const attackWith = (target: string, answers: any[] = []) => {
      const game = familyTable(cards) as any
      game.put(1, 'Satya, Aetherflux Genius', 'satya'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'theirs')
      game.attack('satya'); game.drain([target, ...answers])
      return game
    }
    it('makes a tapped and attacking token copy of another nontoken creature you control and gives two energy', () => {
      const game = attackWith('bears')
      const tokens = copies(game, 'Grizzly Bears')
      expect(tokens).toHaveLength(1)
      expect(game.seats[0].energyCounters).toBe(2)
      expect(tokens[0].rotation).not.toBe(0)
      expect(game.state.attackers.some((entry: any) => entry.cardId === tokens[0].id)).toBe(true)
    })
    it('at the next end step the token stays if you pay its mana value in energy (2), else it is sacrificed', () => {
      const paid = attackWith('bears')
      endStep(paid, ['pay'])
      expect(copies(paid, 'Grizzly Bears')).toHaveLength(1); expect(paid.seats[0].energyCounters).toBe(0)
      const declined = attackWith('bears')
      endStep(declined, ['sacrifice'])
      expect(copies(declined, 'Grizzly Bears')).toHaveLength(0); expect(declined.seats[0].energyCounters).toBe(2)
    })
    it('a token whose mana value (4) exceeds your energy (2) is sacrificed without a choice', () => {
      const game = attackWith('giant')
      expect(copies(game, 'Hill Giant')).toHaveLength(1)
      endStep(game)
      expect(copies(game, 'Hill Giant')).toHaveLength(0); expect(game.seats[0].energyCounters).toBe(2)
    })
    it('the target is optional and another player\'s or a token creature is no target', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Satya, Aetherflux Genius', 'satya'); game.put(2, 'Grizzly Bears', 'theirs')
      game.attack('satya'); game.drain()
      expect(game.seats[0].energyCounters).toBe(2)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.isToken)).toHaveLength(0)
    })
  })
})

describe("n3g-super-adaptoid", () => {
  // N3G: Super-Adaptoid (with the haste counter the characteristics module now reads).
  const NAMES = ['Super-Adaptoid', 'Serra Angel', 'Goblin Guide', 'Grizzly Bears', 'Isamaru, Hound of Konda', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const view = (game: any, id: string) => game.view(game.find(id))
  const keywords = (game: any, id: string) => JSON.stringify(view(game, id).keywords ?? [])

  describe('N3G Super-Adaptoid', () => {
    it("its power is the number of legendary creatures you control (itself, then with another; an opponent's does not count)", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Super-Adaptoid', 'adaptoid')
      expect(view(game, 'adaptoid').power).toBe(1); expect(view(game, 'adaptoid').toughness).toBe(2)
      game.put(1, 'Isamaru, Hound of Konda', 'isamaru'); game.put(2, 'Isamaru, Hound of Konda', 'theirs'); game.put(1, 'Grizzly Bears', 'bears')
      expect(view(game, 'adaptoid').power).toBe(2)
    })
    it('as it enters it gets a counter for each keyword the chosen creature has and it lacks (flying and vigilance; haste)', () => {
      const angel = familyTable(cards) as any
      angel.put(2, 'Serra Angel', 'angel')
      angel.run('Super-Adaptoid', {}, {}, ['angel'])
      const adaptoid = angel.seats[0].battlefieldCards.find((card: any) => card.name === 'Super-Adaptoid')
      expect(getCounterAmount(adaptoid, 'flying')).toBe(1); expect(getCounterAmount(adaptoid, 'vigilance')).toBe(1); expect(getCounterAmount(adaptoid, 'haste')).toBe(0)
      expect(keywords(angel, adaptoid.id)).toMatch(/Flying/); expect(keywords(angel, adaptoid.id)).toMatch(/Vigilance/)
      const goblin = familyTable(cards) as any
      goblin.put(2, 'Goblin Guide', 'guide')
      goblin.run('Super-Adaptoid', {}, {}, ['guide'])
      const second = goblin.seats[0].battlefieldCards.find((card: any) => card.name === 'Super-Adaptoid')
      expect(getCounterAmount(second, 'haste')).toBe(1); expect(keywords(goblin, second.id)).toMatch(/Haste/)
    })
    it('on attacking it adds nothing for a keyword it already has, and nothing for a creature without keywords', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Super-Adaptoid', 'adaptoid'); game.put(2, 'Serra Angel', 'angel'); game.put(2, 'Hill Giant', 'giant')
      game.attack('adaptoid'); game.drain(['angel'])
      expect(getCounterAmount(game.find('adaptoid'), 'flying')).toBe(1)
      game.runTo('endStep'); game.runTo('upkeep'); game.drain(); game.runTo('endStep'); game.runTo('upkeep'); game.drain()
      game.attack('adaptoid'); game.drain(['angel'])
      expect(getCounterAmount(game.find('adaptoid'), 'flying')).toBe(1)
      const plain = familyTable(cards) as any
      plain.put(1, 'Super-Adaptoid', 'adaptoid'); plain.put(2, 'Hill Giant', 'giant')
      plain.attack('adaptoid'); plain.drain(['giant'])
      expect(getCounterAmount(plain.find('adaptoid'), 'flying')).toBe(0); expect(keywords(plain, 'adaptoid')).toBe('[]')
    })
  })
})

describe("n3g-temporal-distortion", () => {
  // N3G: Temporal Distortion.
  const NAMES = ['Temporal Distortion', 'Grizzly Bears', 'Hill Giant', 'Island', 'Sol Ring']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('N3G Temporal Distortion', () => {
    it('puts an hourglass counter on a creature or land as it becomes tapped (an attacker, a land), not on an artifact', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Temporal Distortion', 'td'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Island', 'island'); game.put(1, 'Sol Ring', 'ring')
      game.attack('bears'); game.drain()
      expect(getCounterAmount(game.find('bears'), 'hourglass')).toBe(1)
      game.trigger([{ type: 'permanent-became-tapped', cardId: 'island', seatId: 1 }]); game.drain()
      expect(getCounterAmount(game.find('island'), 'hourglass')).toBe(1)
      game.act('ring')
      expect(getCounterAmount(game.find('ring'), 'hourglass')).toBe(0)
    })
    it("permanents with an hourglass counter don't untap in their controller's untap step; the counters go at that player's upkeep (two counters too)", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Temporal Distortion', 'td'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Hill Giant', 'theirs')
      game.find('bears').rotation = 90; adjustPermanentCounter(game.find('bears'), 'hourglass', 2)
      game.find('giant').rotation = 90
      game.find('theirs').rotation = 90; adjustPermanentCounter(game.find('theirs'), 'hourglass', 1)
      game.view(game.find('theirs'))
      game.runTo('upkeep'); game.drain()
      expect(game.state.activeSeatId).toBe(2)
      expect(getCounterAmount(game.find('theirs'), 'hourglass')).toBe(0)
      expect(getCounterAmount(game.find('bears'), 'hourglass')).toBe(2)
      expect(game.find('theirs').rotation).not.toBe(0)
      game.runTo('endStep'); game.runTo('upkeep'); game.drain()
      expect(game.state.activeSeatId).toBe(1)
      expect(game.find('bears').rotation).not.toBe(0)
      expect(game.find('giant').rotation).toBe(0)
      expect(getCounterAmount(game.find('bears'), 'hourglass')).toBe(0)
    })
  })
})

describe("n3h-meathook-massacre-ii", () => {
  // N3H: Meathook Massacre II.
  const NAMES = ['Meathook Massacre II', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const withMassacre = () => {
    const game = familyTable(cards) as any
    game.put(1, 'Meathook Massacre II', 'mm')
    return game
  }

  describe('N3H Meathook Massacre II', () => {
    // The player's answer returns the events of the sacrifices; the table does not queue their triggers, so the test does.
    const answerSacrifice = (game: any, ids: string[]) => {
      const choice = game.state.pendingKeywordChoice
      expect(choice?.decision?.type).toBe('chooseObjects')
      const answered = game.answer(choice.chooserSeatId, { values: ids, cardIds: ids })
      game.trigger(answered.events ?? [])
    }
    it('as it enters each player sacrifices X creatures of their choice (X 1 and 2)', () => {
      // Your life is too low to pay for the returns, and the opponent pays to keep their creatures dead.
      const one = familyTable(cards) as any
      one.seats[0].lifeTotal = 2; one.seats[1].lifeTotal = 40
      one.put(1, 'Grizzly Bears', 'a1'); one.put(1, 'Hill Giant', 'a2'); one.put(2, 'Grizzly Bears', 'b1'); one.put(2, 'Hill Giant', 'b2')
      const cast = one.cast('Meathook Massacre II', {}, { xValue: 1 }); one.trigger(cast.events ?? [])
      one.resolve(); one.resolve()
      answerSacrifice(one, ['a1'])
      answerSacrifice(one, ['b2'])
      one.drain(['yes'])
      expect(one.zone(1, 'graveyardCards')).toEqual(['a1']); expect(one.zone(2, 'graveyardCards')).toEqual(['b2'])
      expect(one.zone(2, 'battlefieldCards')).toContain('b1'); expect(one.zone(1, 'battlefieldCards')).toContain('a2')
      expect(one.seats[1].lifeTotal).toBe(37)
      const two = familyTable(cards) as any
      two.seats[0].lifeTotal = 2; two.seats[1].lifeTotal = 2
      two.put(1, 'Grizzly Bears', 'a1'); two.put(1, 'Hill Giant', 'a2'); two.put(2, 'Grizzly Bears', 'b1'); two.put(2, 'Hill Giant', 'b2'); two.put(2, 'Island', 'land')
      two.run('Meathook Massacre II', {}, { xValue: 2 })
      // Neither player can pay 3 life: your two creatures stay dead; theirs come back under your control with finality counters.
      expect(two.zone(1, 'graveyardCards').sort()).toEqual(['a1', 'a2'])
      expect(two.zone(2, 'graveyardCards')).toEqual([])
      for (const id of ['b1', 'b2']) { expect(two.zone(1, 'battlefieldCards')).toContain(id); expect(getCounterAmount(two.find(id), 'finality')).toBe(1) }
      expect(two.zone(2, 'battlefieldCards')).toEqual(['land'])
    })
    it('the cost is {X}{X}{B}{B}{B}{B}: X = 1 needs two extra mana', () => {
      const game = familyTable(cards) as any
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 4, red: 0, green: 0, colorless: 1 }
      expect(game.castRaw(1, 'Meathook Massacre II', 'mm1', {}, { xValue: 1 }).ok).toBe(false)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 4, red: 0, green: 0, colorless: 2 }
      expect(game.castRaw(1, 'Meathook Massacre II', 'mm2', {}, { xValue: 1 }).ok).toBe(true)
    })
    it('your creature dies: pay 3 life to return it under your control with a finality counter; decline and it stays', () => {
      const paid = withMassacre()
      paid.put(1, 'Grizzly Bears', 'bears'); paid.kill('bears'); paid.drain(['yes'])
      expect(paid.zone(1, 'battlefieldCards')).toContain('bears'); expect(getCounterAmount(paid.find('bears'), 'finality')).toBe(1)
      expect(paid.seats[0].lifeTotal).toBe(17)
      const declined = withMassacre()
      declined.put(1, 'Grizzly Bears', 'bears'); declined.kill('bears'); declined.drain(['no'])
      expect(declined.zone(1, 'graveyardCards')).toContain('bears'); expect(declined.seats[0].lifeTotal).toBe(20)
    })
    it("an opponent's creature dies: they pay 3 life to keep it dead, otherwise it returns under your control with a finality counter", () => {
      const declined = withMassacre()
      declined.put(2, 'Hill Giant', 'giant'); declined.kill('giant'); declined.drain(['no'])
      expect(declined.zone(1, 'battlefieldCards')).toContain('giant'); expect(getCounterAmount(declined.find('giant'), 'finality')).toBe(1)
      expect(declined.seats[1].lifeTotal).toBe(20)
      const paid = withMassacre()
      paid.put(2, 'Hill Giant', 'giant'); paid.kill('giant'); paid.drain(['yes'])
      expect(paid.zone(2, 'graveyardCards')).toContain('giant'); expect(paid.seats[1].lifeTotal).toBe(17)
      const poor = withMassacre()
      poor.seats[1].lifeTotal = 2
      poor.put(2, 'Hill Giant', 'giant'); poor.kill('giant'); poor.drain()
      expect(poor.zone(1, 'battlefieldCards')).toContain('giant'); expect(poor.seats[1].lifeTotal).toBe(2)
    })
  })
})

describe("n3h-vial-smasher", () => {
  // N3H: Vial Smasher the Fierce.
  const NAMES = ['Vial Smasher the Fierce', 'Hill Giant', 'Grizzly Bears', 'Liliana of the Veil', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('N3H Vial Smasher the Fierce', () => {
    it('your first spell each turn deals damage equal to its mana value to the opponent (4, then a turn with a 2-drop); the second spell does not', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Vial Smasher the Fierce', 'smasher')
      game.run('Hill Giant')
      expect(game.seats[1].lifeTotal).toBe(16)
      game.run('Grizzly Bears')
      expect(game.seats[1].lifeTotal).toBe(16)
      const small = familyTable(cards) as any
      small.put(1, 'Vial Smasher the Fierce', 'smasher')
      small.run('Grizzly Bears')
      expect(small.seats[1].lifeTotal).toBe(18)
    })
    it("an opponent's spell and a spell cast without Vial Smasher deal nothing", () => {
      const none = familyTable(cards) as any
      none.run('Hill Giant')
      expect(none.seats[1].lifeTotal).toBe(20)
      const theirs = familyTable(cards) as any
      theirs.put(1, 'Vial Smasher the Fierce', 'smasher')
      theirs.castRaw(2, 'Hill Giant', 'theirGiant', {})
      theirs.drain()
      expect(theirs.seats[0].lifeTotal).toBe(20); expect(theirs.seats[1].lifeTotal).toBe(20)
    })
    it('may deal the damage to a planeswalker that player controls instead of the player', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Vial Smasher the Fierce', 'smasher'); game.put(2, 'Liliana of the Veil', 'lili'); Object.assign(game.find('lili'), { numberCounter: 5, showNumberCounter: true })
      game.run('Hill Giant', {}, {}, ['walker'])
      expect(game.seats[1].lifeTotal).toBe(20)
      expect(game.find('lili').numberCounter).toBe(1)
      const player = familyTable(cards) as any
      player.put(1, 'Vial Smasher the Fierce', 'smasher'); player.put(2, 'Liliana of the Veil', 'lili'); Object.assign(player.find('lili'), { numberCounter: 5, showNumberCounter: true })
      player.run('Hill Giant', {}, {}, ['player'])
      expect(player.seats[1].lifeTotal).toBe(16); expect(player.find('lili').numberCounter).toBe(5)
    })
  })
})

describe("n3i-bloodsky-massacre", () => {
  // N3I: The Bloodsky Massacre.
  const NAMES = ['The Bloodsky Massacre', 'Grizzly Bears', 'Hill Giant', 'Island', 'Elvish Berserker', 'Rakdos Shred-Freak']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const ID = 'The Bloodsky Massacre-spell'

  describe('N3I The Bloodsky Massacre', () => {
    it('I creates a 2/3 red Demon Berserker token with menace', () => {
      const game = familyTable(cards) as any
      game.run('The Bloodsky Massacre')
      const token = game.tokens(1, 'Demon Berserker')[0]
      expect([game.view(token).power, game.view(token).toughness]).toEqual([2, 3])
      expect(JSON.stringify(game.view(token).keywords)).toMatch(/Menace/)
    })
    it('II: each Berserker that attacks this turn draws you a card and costs 1 life (one, then two attacking); other attackers do not', () => {
      const one = familyTable(cards) as any
      for (const index of [1, 2, 3, 4]) one.put(1, 'Island', `lib${index}`, 'mainDeck')
      one.run('The Bloodsky Massacre')
      one.put(1, 'Elvish Berserker', 'cackler'); one.put(1, 'Grizzly Bears', 'bears')
      one.step('draw'); one.drain()
      const before = one.zone(1, 'handCards').length
      one.attack('cackler', 'bears'); one.drain()
      expect(one.seats[0].lifeTotal).toBe(19); expect(one.zone(1, 'handCards')).toHaveLength(before + 1)
      const two = familyTable(cards) as any
      for (const index of [1, 2, 3, 4]) two.put(1, 'Island', `lib${index}`, 'mainDeck')
      two.run('The Bloodsky Massacre')
      two.put(1, 'Elvish Berserker', 'c1'); two.put(1, 'Rakdos Shred-Freak', 'c2')
      two.step('draw'); two.drain()
      const handBefore = two.zone(1, 'handCards').length
      two.attack('c1', 'c2'); two.drain()
      expect(two.seats[0].lifeTotal).toBe(18); expect(two.zone(1, 'handCards')).toHaveLength(handBefore + 2)
      const none = familyTable(cards) as any
      none.run('The Bloodsky Massacre'); none.put(1, 'Grizzly Bears', 'bears')
      none.step('draw'); none.drain()
      none.attack('bears'); none.drain()
      expect(none.seats[0].lifeTotal).toBe(20)
    })
    it('III adds {R} for each Berserker you control (one, then two), kept until end of turn; the Saga is then sacrificed', () => {
      for (const [extra, red] of [[0, 1], [1, 2]] as const) {
        const game = familyTable(cards) as any
        game.run('The Bloodsky Massacre')
        game.put(1, 'Hill Giant', 'giant')
        if (extra) game.put(1, 'Rakdos Shred-Freak', 'freak')
        game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
        game.step('draw'); game.drain(); game.step('draw'); game.drain()
        expect(game.seats[0].manaCounters.red).toBe(red)
        game.runTo('postcombatMain')
        expect(game.seats[0].manaCounters.red).toBe(red)
        expect(game.onBattlefield(1, ID)).toBeUndefined()
      }
    })
  })
})

describe("n3i-summon-good-king-mog", () => {
  // N3I: Summon: Good King Mog XII.
  const NAMES = ['Summon: Good King Mog XII', 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const size = (game: any, id: string) => { const view = game.view(game.find(id)); return [view.power, view.toughness] }
  const ID = 'Summon: Good King Mog XII-spell'

  describe('N3I Summon: Good King Mog XII', () => {
    it('I creates two 1/2 white Moogle tokens with lifelink; it is a 4/4 flying lifelink Saga creature', () => {
      const game = familyTable(cards) as any
      game.run('Summon: Good King Mog XII')
      const moogles = game.tokens(1, 'Moogle')
      expect(moogles).toHaveLength(2)
      expect(size(game, moogles[0].id)).toEqual([1, 2]); expect(JSON.stringify(game.view(moogles[0]).keywords)).toMatch(/Lifelink/)
      expect(size(game, ID)).toEqual([4, 4]); expect(JSON.stringify(game.view(game.find(ID)).keywords)).toMatch(/Flying/)
    })
    it('II: each noncreature spell you cast this turn copies a non-Saga token you control (two spells: two copies); creature spells do not', () => {
      const game = familyTable(cards) as any
      game.run('Summon: Good King Mog XII')
      game.step('draw'); game.drain()
      const first = game.tokens(1, 'Moogle')[0].id
      game.run('Grizzly Bears')
      expect(game.tokens(1, 'Moogle')).toHaveLength(2)
      game.run('Lightning Bolt', { targetSeatId: 2 }, {}, [first])
      expect(game.tokens(1, 'Moogle')).toHaveLength(3)
      game.run('Lightning Bolt', { targetSeatId: 2 }, {}, [first])
      expect(game.tokens(1, 'Moogle')).toHaveLength(4)
    })
    it('II: with no non-Saga token you control nothing is created', () => {
      const game = familyTable(cards) as any
      game.run('Summon: Good King Mog XII')
      for (const token of game.tokens(1, 'Moogle')) game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => card.id !== token.id)
      game.step('draw'); game.drain()
      game.run('Lightning Bolt', { targetSeatId: 2 })
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.isToken)).toHaveLength(0)
    })
    it('IV puts two +1/+1 counters on each other Moogle you control (not an opponent\'s) and the Saga is sacrificed', () => {
      const game = familyTable(cards) as any
      game.run('Summon: Good King Mog XII')
      for (let chapter = 2; chapter <= 4; chapter += 1) { game.step('draw'); game.drain() }
      for (const token of game.tokens(1, 'Moogle')) { expect(getCounterAmount(token, '+1/+1')).toBe(2); expect(size(game, token.id)).toEqual([3, 4]) }
      expect(game.onBattlefield(1, ID)).toBeUndefined()
    })
  })
})

describe("n3j-frodo-saurons-bane", () => {
  // N3J: Frodo, Sauron's Bane.
  const NAMES = ["Frodo, Sauron's Bane", 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const pool = (game: any, mana: Record<string, number>) => { game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana } }
  const info = (game: any) => { const view = game.view(game.find('frodo')); return { size: [view.power, view.toughness], type: view.typeLine, keywords: JSON.stringify(view.keywords ?? []) } }

  describe("N3J Frodo, Sauron's Bane", () => {
    it('{W/B}{W/B} turns a Citizen into a 2/3 lifelink Halfling Scout (paid with white, black or mixed mana)', () => {
      for (const [mana, hybrid] of [[{ white: 2 }, ['white', 'white']], [{ black: 2 }, ['black', 'black']], [{ white: 1, black: 1 }, ['white', 'black']]] as const) {
        const game = familyTable(cards) as any
        game.put(1, "Frodo, Sauron's Bane", 'frodo')
        expect(info(game).size).toEqual([1, 2])
        game.act('frodo', { index: 0, hybrid: [...hybrid] })
        expect([game.seats[0].manaCounters.white, game.seats[0].manaCounters.black]).toEqual([hybrid.filter((c) => c === 'white').length === 2 ? 18 : (hybrid as readonly string[]).includes('white') ? 19 : 20, hybrid.filter((c) => c === 'black').length === 2 ? 18 : (hybrid as readonly string[]).includes('black') ? 19 : 20])
        expect(info(game)).toMatchObject({ size: [2, 3], type: 'Legendary Creature — Halfling Scout' }); expect(info(game).keywords).toMatch(/Lifelink/)
      }
    })
    it('only a Citizen becomes a Scout, and only a Scout becomes a Rogue', () => {
      const game = familyTable(cards) as any
      game.put(1, "Frodo, Sauron's Bane", 'frodo')
      pool(game, { black: 3 }); game.act('frodo', { index: 1 })
      expect(info(game).type).toBe('Legendary Creature — Halfling Citizen')
      pool(game, { white: 2 }); game.act('frodo', { index: 0, hybrid: ['white', 'white'] })
      pool(game, { white: 2 }); game.act('frodo', { index: 0, hybrid: ['white', 'white'] })
      expect(info(game).type).toBe('Legendary Creature — Halfling Scout'); expect(info(game).size).toEqual([2, 3])
      pool(game, { black: 3 }); game.act('frodo', { index: 1 })
      expect(game.seats[0].manaCounters.black).toBe(17)
      expect(info(game).type).toBe('Legendary Creature — Halfling Rogue')
    })
    it('as a Rogue it tempts you on combat damage to a player, and with four temptations that player loses the game', () => {
      const game = familyTable(cards) as any
      game.put(1, "Frodo, Sauron's Bane", 'frodo')
      pool(game, { white: 2 }); game.act('frodo', { index: 0, hybrid: ['white', 'white'] }); pool(game, { black: 3 }); game.act('frodo', { index: 1 })
      game.attack('frodo'); game.dealCombatDamage(); game.drain()
      expect(game.state.ringLevelsBySeatId?.[1]).toBe(1)
      expect(game.seats[1].isEliminated || game.seats[1].pendingLossReason === 'effect').not.toBe(true)
      const late = familyTable(cards) as any
      late.put(1, "Frodo, Sauron's Bane", 'frodo'); late.state.ringLevelsBySeatId = { 1: 4 }
      pool(late, { white: 2 }); late.act('frodo', { index: 0, hybrid: ['white', 'white'] }); pool(late, { black: 3 }); late.act('frodo', { index: 1 })
      late.attack('frodo'); late.dealCombatDamage(); late.drain()
      expect(late.seats[1].isEliminated || late.seats[1].pendingLossReason === 'effect').toBe(true)
    })
  })
})

describe("n3k-master-gallifreys-end", () => {
  // N3K: The Master, Gallifrey's End (and the player filter `mostLifeAmongOpponents`).
  const NAMES = ["The Master, Gallifrey's End", 'Juggernaut', 'Grizzly Bears', 'Sol Ring', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => {
    const game = familyTable(cards) as any
    game.put(1, "The Master, Gallifrey's End", 'master'); game.put(1, 'Juggernaut', 'wurm')
    return game
  }

  describe("N3K The Master, Gallifrey's End", () => {
    it('exile the dying artifact creature; the opponent loses 4 life, or you get a token copy of it', () => {
      const life = table()
      life.kill('wurm'); life.drain(['yes', 'life'])
      expect(life.zone(1, 'exileCards')).toContain('wurm'); expect(life.seats[1].lifeTotal).toBe(16)
      expect(life.tokens(1, 'Juggernaut')).toHaveLength(0)
      const copy = table()
      copy.kill('wurm'); copy.drain(['yes', 'copy'])
      expect(copy.zone(1, 'exileCards')).toContain('wurm'); expect(copy.seats[1].lifeTotal).toBe(20)
      expect(copy.tokens(1, 'Juggernaut')).toHaveLength(1)
    })
    it('you may decline to exile it (then nothing else happens)', () => {
      const game = table()
      game.kill('wurm'); game.drain(['no'])
      expect(game.zone(1, 'graveyardCards')).toContain('wurm'); expect(game.seats[1].lifeTotal).toBe(20); expect(game.tokens(1, 'Juggernaut')).toHaveLength(0)
    })
    it('only a nontoken artifact creature you control triggers it (not a Bear, an opponent\'s Wurm, or a token)', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Juggernaut', 'theirs')
      game.kill('bears'); game.kill('theirs')
      expect(game.state.stack).toHaveLength(0); expect(game.zone(1, 'graveyardCards')).toContain('bears')
      const token = game.put(1, 'Juggernaut', 'tokenWurm'); token.isToken = true
      game.kill('tokenWurm')
      expect(game.state.stack).toHaveLength(0)
    })
    it('the mostLifeAmongOpponents filter picks the opponent with the most life among the controller\'s opponents', () => {
      const game = table()
      game.seats[0].lifeTotal = 40; game.seats[1].lifeTotal = 7
      game.kill('wurm'); game.drain(['yes', 'life'])
      expect(game.seats[1].lifeTotal).toBe(3)
    })
  })
})

describe("n3k-master-mesmerist", () => {
  // N3K: The Master, Mesmerist.
  const NAMES = ['The Master, Mesmerist', 'Hill Giant', 'Grizzly Bears', 'Craw Wurm', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const hasSkulk = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? []).includes('Skulk')

  describe('N3K The Master, Mesmerist', () => {
    it('{T}: an opponent\'s creature with power at most The Master\'s (3) gains skulk and is goaded', () => {
      for (const name of ['Grizzly Bears', 'Hill Giant']) {
        const game = familyTable(cards) as any
        game.put(1, 'The Master, Mesmerist', 'master'); game.put(2, name, 'victim')
        game.act('master', { targetCardId: 'victim' })
        expect(hasSkulk(game, 'victim')).toBe(true); expect(game.find('victim').goadedBySeatIds).toContain(1)
        expect(game.find('master').rotation).not.toBe(0)
      }
    })
    it('refuses a creature with greater power (Craw Wurm 6), your own creature, or a tapped Master', () => {
      const game = familyTable(cards) as any
      game.put(1, 'The Master, Mesmerist', 'master'); game.put(2, 'Craw Wurm', 'wurm'); game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'giant')
      expect(game.activate('master', { targetCardId: 'wurm' }).ok).toBe(false)
      expect(game.activate('master', { targetCardId: 'mine' }).ok).toBe(false)
      game.act('master', { targetCardId: 'giant' })
      expect(game.activate('master', { targetCardId: 'giant' }).ok).toBe(false)
    })
    it('a skulk creature dealing combat damage to an opponent gives The Master a +1/+1 counter and draws a card (two creatures: two of each)', () => {
      const game = familyTable(cards) as any
      for (const index of [1, 2, 3, 4]) game.put(1, 'Island', `lib${index}`, 'mainDeck')
      game.put(1, 'The Master, Mesmerist', 'master'); game.put(1, 'Grizzly Bears', 'a'); game.put(1, 'Hill Giant', 'b'); game.put(1, 'Grizzly Bears', 'plain')
      for (const id of ['a', 'b']) game.view(game.find(id))
      game.state.continuousEffects.push({ id: 'k1', targetCardId: 'a', layer: 'ability', operation: { type: 'addKeyword', keyword: 'Skulk' }, duration: 'untilEndOfTurn', timestamp: 90 })
      game.state.continuousEffects.push({ id: 'k2', targetCardId: 'b', layer: 'ability', operation: { type: 'addKeyword', keyword: 'Skulk' }, duration: 'untilEndOfTurn', timestamp: 91 })
      game.attack('a', 'b', 'plain'); game.dealCombatDamage(); game.drain()
      expect(getCounterAmount(game.find('master'), '+1/+1')).toBe(2)
      expect(game.zone(1, 'handCards')).toHaveLength(2)
    })
  })
})

describe("n4a-counter-markers", () => {
  // N4A: Aurification, Sporogenesis, Mine Layer.
  const NAMES = ['Aurification', 'Sporogenesis', 'Mine Layer', 'Grizzly Bears', 'Hill Giant', 'Mountain', 'Plains', 'Disenchant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const counters = (game: any, id: string, type: string) => game.find(id)?.[`${type}Counters`] ?? 0

  describe('N4A Aurification', () => {
    it('a creature that deals damage to you gets a gold counter, becomes a Wall with defender, and loses it when the Aurification leaves', () => {
      const game = table(); game.put(1, 'Aurification', 'aur'); game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      for (const id of ['bears', 'giant']) game.onBattlefield(2, id).enteredTurnNumber = 0
      game.attackAs(2, 'bears'); game.dealCombatDamage(); game.drain()
      expect(counters(game, 'bears', 'gold')).toBe(1)
      expect(counters(game, 'giant', 'gold')).toBe(0)
      expect(JSON.stringify(game.view(game.find('bears')).subtypes ?? game.view(game.find('bears')).typeLine)).toMatch(/Wall/)
      expect(JSON.stringify(game.view(game.find('bears')).keywords)).toMatch(/Defender/i)
      expect(JSON.stringify(game.view(game.find('giant')).keywords ?? [])).not.toMatch(/Defender/i)
      game.run('Disenchant', { targetCardId: 'aur' })
      expect(counters(game, 'bears', 'gold')).toBe(0)
    })
    it('damage dealt to the opponent puts no counter', () => {
      const game = table(); game.put(1, 'Aurification', 'aur'); game.put(1, 'Grizzly Bears', 'bears'); ready(game, 'bears')
      game.attack('bears'); game.dealCombatDamage(); game.drain()
      expect(counters(game, 'bears', 'gold')).toBe(0)
    })
  })

  describe('N4A Sporogenesis', () => {
    it('at your upkeep you may put a fungus counter on a nontoken creature; declining puts none', () => {
      const game = table(); game.put(1, 'Sporogenesis', 'spore'); game.put(2, 'Grizzly Bears', 'bears')
      game.step('untap'); game.drain(['bears', 'yes'])
      expect(counters(game, 'bears', 'fungus')).toBe(1)
      const declined = table(); declined.put(1, 'Sporogenesis', 'spore'); declined.put(2, 'Grizzly Bears', 'bears')
      declined.step('untap'); declined.drain(['bears', 'no'])
      expect(counters(declined, 'bears', 'fungus')).toBe(0)
    })
    it('a creature with fungus counters dies: one Saproling per counter (two counters, one counter, none); a token cannot be targeted', () => {
      const game = table(); game.put(1, 'Sporogenesis', 'spore'); game.put(2, 'Grizzly Bears', 'two'); game.put(2, 'Hill Giant', 'one'); game.put(2, 'Grizzly Bears', 'none')
      game.find('two').fungusCounters = 2; game.find('one').fungusCounters = 1
      game.kill('none'); game.drain(); expect(game.tokens(1, 'Saproling')).toHaveLength(0)
      game.kill('one'); game.drain(); expect(game.tokens(1, 'Saproling')).toHaveLength(1)
      game.kill('two'); game.drain(); expect(game.tokens(1, 'Saproling')).toHaveLength(3)
    })
    it('when it leaves the battlefield every fungus counter is removed from all creatures', () => {
      const game = table(); game.put(1, 'Sporogenesis', 'spore'); game.put(2, 'Grizzly Bears', 'a'); game.put(1, 'Hill Giant', 'b')
      game.find('a').fungusCounters = 2; game.find('b').fungusCounters = 1
      game.run('Disenchant', { targetCardId: 'spore' })
      expect(counters(game, 'a', 'fungus')).toBe(0); expect(counters(game, 'b', 'fungus')).toBe(0)
    })
  })

  describe('N4A Mine Layer', () => {
    it('{1}{R},{T}: a mine counter on a land; that land becoming tapped is destroyed; the others are not', () => {
      const game = table(); game.put(1, 'Mine Layer', 'layer'); game.put(1, 'Mountain', 'rock'); game.put(1, 'Plains', 'plains')
      game.onBattlefield(1, 'layer').enteredTurnNumber = 0
      game.act('layer', { targetCardId: 'rock' })
      expect(counters(game, 'rock', 'mine')).toBe(1)
      game.trigger([{ type: 'permanent-became-tapped', cardId: 'plains', seatId: 1 }]); game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('plains')
      game.trigger([{ type: 'permanent-became-tapped', cardId: 'rock', seatId: 1 }]); game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('rock')
    })
    it('when it leaves the battlefield all mine counters are removed from lands', () => {
      const game = table(); game.put(1, 'Mine Layer', 'layer'); game.put(1, 'Mountain', 'a'); game.put(1, 'Plains', 'b')
      game.find('a').mineCounters = 1; game.find('b').mineCounters = 2
      game.kill('layer'); game.drain()
      expect(counters(game, 'a', 'mine')).toBe(0); expect(counters(game, 'b', 'mine')).toBe(0)
      game.trigger([{ type: 'permanent-became-tapped', cardId: 'a', seatId: 1 }]); game.drain(); expect(game.zone(1, 'battlefieldCards')).toContain('a')
    })
  })
})

describe("n4a-level-creatures", () => {
  // N4A: Figure of Destiny, Warden of the First Tree, Ascendant Spirit.
  const NAMES = ['Figure of Destiny', 'Warden of the First Tree', 'Ascendant Spirit', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const look = (game: any, id: string) => game.view(game.find(id))
  const types = (game: any, id: string) => String(look(game, id).typeLine ?? look(game, id).type_line ?? '')
  const kw = (game: any, id: string) => JSON.stringify(look(game, id).keywords ?? [])

  describe('N4A Figure of Destiny', () => {
    it('climbs Kithkin → Spirit 2/2 → Warrior 4/4 → Avatar 8/8 flying and first strike; a step does nothing out of order', () => {
      const game = table(); game.put(1, 'Figure of Destiny', 'fig')
      expect(look(game, 'fig')).toMatchObject({ power: 1, toughness: 1 })
      game.act('fig', { index: 1, hybrid: ['red', 'white', 'red'] }); game.act('fig', { index: 2, hybrid: ['red', 'white', 'red', 'white', 'red', 'white'] })
      expect(look(game, 'fig')).toMatchObject({ power: 1, toughness: 1 })
      game.act('fig', { index: 0, hybrid: ['white'] })
      expect(look(game, 'fig')).toMatchObject({ power: 2, toughness: 2 }); expect(types(game, 'fig')).toMatch(/Kithkin Spirit/)
      game.act('fig', { index: 2, hybrid: ['red', 'white', 'red', 'white', 'red', 'white'] })
      expect(look(game, 'fig')).toMatchObject({ power: 2, toughness: 2 })
      game.act('fig', { index: 1, hybrid: ['red', 'white', 'red'] })
      expect(look(game, 'fig')).toMatchObject({ power: 4, toughness: 4 }); expect(types(game, 'fig')).toMatch(/Warrior/)
      game.act('fig', { index: 2, hybrid: ['red', 'white', 'red', 'white', 'red', 'white'] })
      expect(look(game, 'fig')).toMatchObject({ power: 8, toughness: 8 }); expect(types(game, 'fig')).toMatch(/Avatar/)
      expect(kw(game, 'fig')).toMatch(/Flying/i); expect(kw(game, 'fig')).toMatch(/First Strike/i)
    })
  })

  describe('N4A Warden of the First Tree', () => {
    it('Human Warrior 3/3, then Human Spirit Warrior with trample and lifelink, then five +1/+1 counters only as a Spirit', () => {
      const game = table(); game.put(1, 'Warden of the First Tree', 'w')
      game.act('w', { index: 2, hybrid: ['white', 'black', 'white'] }); expect(game.find('w').plusOnePlusOneCounters ?? 0).toBe(0)
      game.act('w', { index: 1, hybrid: ['white', 'black'] }); expect(look(game, 'w')).toMatchObject({ power: 1, toughness: 1 })
      game.act('w', { index: 0, hybrid: ['white'] }); expect(look(game, 'w')).toMatchObject({ power: 3, toughness: 3 })
      game.act('w', { index: 2, hybrid: ['white', 'black', 'white'] }); expect(look(game, 'w')).toMatchObject({ power: 3, toughness: 3 })
      game.act('w', { index: 1, hybrid: ['white', 'black'] })
      expect(kw(game, 'w')).toMatch(/Trample/i); expect(kw(game, 'w')).toMatch(/Lifelink/i); expect(types(game, 'w')).toMatch(/Spirit/)
      game.act('w', { index: 2, hybrid: ['white', 'black', 'white'] }); expect(look(game, 'w')).toMatchObject({ power: 8, toughness: 8 })
    })
  })

  describe('N4A Ascendant Spirit', () => {
    it('Spirit Warrior 2/3, then a flying counter and 4/4 Angel, then two counters and a draw trigger only as an Angel', () => {
      const game = table(); game.put(1, 'Ascendant Spirit', 's')
      const snow = (index: number) => { for (const seat of game.seats) seat.snowManaCounters = { white: 0, blue: 20, black: 0, red: 0, green: 0, colorless: 0 }; game.act('s', { index }) }
      snow(2); expect(look(game, 's')).toMatchObject({ power: 1, toughness: 1 })
      snow(1); expect(look(game, 's')).toMatchObject({ power: 1, toughness: 1 })
      snow(0); expect(look(game, 's')).toMatchObject({ power: 2, toughness: 3 })
      snow(2); expect(look(game, 's')).toMatchObject({ power: 2, toughness: 3 })
      snow(1); expect(look(game, 's')).toMatchObject({ power: 4, toughness: 4 }); expect(kw(game, 's')).toMatch(/Flying/i)
      const hand = game.seats[0].handCards.length
      snow(2); expect(look(game, 's')).toMatchObject({ power: 6, toughness: 6 })
      ready(game, 's'); game.attack('s'); game.dealCombatDamage(); game.drain()
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })
  })
})

describe("n4c-entry-choice-enchantments", () => {
  // N4C: Mirrodin Besieged, Hollowmurk Siege, Struggle for Project Purity.
  const NAMES = ['Mirrodin Besieged', 'Hollowmurk Siege', 'Struggle for Project Purity', 'Coral Reef', 'Wind Drake', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Island', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const enter = (game: any, name: string, choice: string) => {
    const result = game.cast(name); expect(result.ok, result.error).toBe(true)
    game.trigger(result.events ?? []); game.resolve()
    expect(game.offered()).toEqual(expect.arrayContaining([choice]))
    game.drain([choice])
  }
  const artifacts = (game: any, seat: number, count: number) => { for (let i = 0; i < count; i += 1) game.seats[seat - 1].graveyardCards.push({ ...structuredClone(cards.get('Sol Ring')), id: `art${seat}-${i}`, ownerSeatId: seat }) }

  describe('N4C Mirrodin Besieged', () => {
    it('Mirran: an artifact spell makes a Myr; a creature spell or the other mode does not', () => {
      const game = table(); enter(game, 'Mirrodin Besieged', 'Mirran')
      const solRing = game.cast('Sol Ring'); expect(solRing.ok, solRing.error).toBe(true); game.trigger(solRing.events ?? []); game.drain()
      expect(game.tokens(1, 'Myr')).toHaveLength(1)
      const bears = game.cast('Grizzly Bears'); game.trigger(bears.events ?? []); game.drain(); expect(game.tokens(1, 'Myr')).toHaveLength(1)
      const other = table(); enter(other, 'Mirrodin Besieged', 'Phyrexian')
      const ring = other.cast('Sol Ring'); other.trigger(ring.events ?? []); other.drain(); expect(other.tokens(1, 'Myr')).toHaveLength(0)
    })
    it('Phyrexian: at your end step draw then discard; with fifteen artifact cards in your graveyard the target opponent loses the game, with fourteen they do not', () => {
      const game = table(); enter(game, 'Mirrodin Besieged', 'Phyrexian'); artifacts(game, 1, 14)
      const hand = game.seats[0].handCards.length
      game.step('postcombatMain'); game.drain(['2'])
      expect(game.seats[0].handCards.length).toBe(hand); expect(game.state.gameOver ?? game.seats[1].lost ?? false).toBeFalsy()
      const lethal = table(); enter(lethal, 'Mirrodin Besieged', 'Phyrexian'); artifacts(lethal, 1, 15)
      lethal.step('postcombatMain'); lethal.drain(['2'])
      expect(lethal.seats[1].isEliminated || lethal.seats[1].pendingLossReason === 'effect').toBe(true); expect(game.seats[1].isEliminated || game.seats[1].pendingLossReason === 'effect').toBeFalsy()
    })
  })

  describe('N4C Hollowmurk Siege', () => {
    it('Sultai: a counter put on a creature you control draws a card; a counter on an opponent\'s creature does not', () => {
      const game = table(); enter(game, 'Hollowmurk Siege', 'Sultai'); game.put(1, 'Coral Reef', 'reef').polypCounters = 4; game.put(1, 'Wind Drake', 'blue'); game.put(1, 'Grizzly Bears', 'mine')
      const hand = game.seats[0].handCards.length
      game.act('reef', { index: 1, targetCardId: 'mine', costPayments: [{ cardIds: ['blue'] }] })
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      const theirs = table(); enter(theirs, 'Hollowmurk Siege', 'Sultai'); theirs.put(1, 'Coral Reef', 'reef').polypCounters = 4; theirs.put(1, 'Wind Drake', 'blue'); theirs.put(2, 'Grizzly Bears', 'theirs')
      const h2 = theirs.seats[0].handCards.length
      theirs.act('reef', { index: 1, targetCardId: 'theirs', costPayments: [{ cardIds: ['blue'] }] }); expect(theirs.seats[0].handCards.length).toBe(h2)
      const abzan = table(); enter(abzan, 'Hollowmurk Siege', 'Abzan'); abzan.put(1, 'Coral Reef', 'reef').polypCounters = 4; abzan.put(1, 'Wind Drake', 'blue'); abzan.put(1, 'Grizzly Bears', 'mine')
      const h3 = abzan.seats[0].handCards.length
      abzan.act('reef', { index: 1, targetCardId: 'mine', costPayments: [{ cardIds: ['blue'] }] }); expect(abzan.seats[0].handCards.length).toBe(h3)
    })
    it('Abzan: when you attack, a +1/+1 counter and menace on an attacking creature; Sultai mode does nothing when attacking', () => {
      const game = table(); enter(game, 'Hollowmurk Siege', 'Abzan'); game.put(1, 'Grizzly Bears', 'a'); game.put(1, 'Hill Giant', 'b'); ready(game, 'a'); ready(game, 'b')
      game.attack('a'); game.drain(['a'])
      expect(game.find('a').plusOneCounters).toBe(1); expect(JSON.stringify(game.view(game.find('a')).keywords)).toMatch(/Menace/i)
      expect(game.find('b').plusOneCounters ?? 0).toBe(0)
      const sultai = table(); enter(sultai, 'Hollowmurk Siege', 'Sultai'); sultai.put(1, 'Grizzly Bears', 'a'); ready(sultai, 'a')
      sultai.attack('a'); sultai.drain(); expect(sultai.find('a').plusOneCounters ?? 0).toBe(0)
    })
  })

  describe('N4C Struggle for Project Purity', () => {
    it('Brotherhood: at your upkeep each opponent draws and you draw a card for each card drawn', () => {
      const game = table(); enter(game, 'Struggle for Project Purity', 'Brotherhood')
      const mine = game.seats[0].handCards.length; const theirs = game.seats[1].handCards.length
      game.step('untap'); game.drain()
      expect(game.seats[1].handCards.length).toBe(theirs + 1); expect(game.seats[0].handCards.length).toBe(mine + 1)
    })
    it('Enclave: a player attacking you with two creatures gets four rad counters; attacking someone else gets none', () => {
      const game = table(); enter(game, 'Struggle for Project Purity', 'Enclave'); game.put(2, 'Grizzly Bears', 'x'); game.put(2, 'Hill Giant', 'y')
      game.attackAs(2, 'x', 'y'); game.drain()
      expect(game.seats[1].radCounters).toBe(4)
      const brother = table(); enter(brother, 'Struggle for Project Purity', 'Brotherhood'); brother.put(2, 'Grizzly Bears', 'x')
      brother.attackAs(2, 'x'); brother.drain(); expect(brother.seats[1].radCounters ?? 0).toBe(0)
    })
  })
})

describe("n4d-sauron-dino-devotee", () => {
  // N4D: Sauron, Dino Devotee.
  const NAMES = ['Sauron, Dino Devotee', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const look = (game: any, id: string) => game.view(game.find(id))

  describe('N4D Sauron, Dino Devotee', () => {
    it('entering: Cure Cancer gains 3 life', () => {
      const game = table(); const life = game.seats[0].lifeTotal
      const result = game.cast('Sauron, Dino Devotee'); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain(); expect(game.seats[0].lifeTotal).toBe(life + 3)
    })
    it('attacking: Turn People into Dinosaurs puts a saurian counter on another creature, which is a green Dinosaur 5/5 even after Sauron leaves', () => {
      const game = table(); game.put(1, 'Sauron, Dino Devotee', 'sauron'); game.put(2, 'Grizzly Bears', 'bears'); ready(game, 'sauron')
      game.attack('sauron'); const choice = game.offered(); expect(choice.length).toBeGreaterThanOrEqual(2); game.drain([choice[1], 'bears'])
      expect(game.find('bears').saurianCounters).toBe(1)
      expect(look(game, 'bears')).toMatchObject({ power: 5, toughness: 5 }); expect(look(game, 'bears').typeLine).toMatch(/Dinosaur/); expect(look(game, 'bears').typeLine).not.toMatch(/Bear/)
      game.kill('sauron'); expect(look(game, 'bears')).toMatchObject({ power: 5, toughness: 5 })
      game.find('bears').saurianCounters = 0; expect(look(game, 'bears')).toMatchObject({ power: 2, toughness: 2 })
    })
    it('Sauron cannot be its own target; with no other creature the life mode is the only one that works', () => {
      const game = table(); game.put(1, 'Sauron, Dino Devotee', 'sauron'); ready(game, 'sauron'); const life = game.seats[0].lifeTotal
      game.attack('sauron'); game.drain()
      expect(game.find('sauron').saurianCounters ?? 0).toBe(0)
      expect(game.seats[0].lifeTotal).toBe(life + 3)
    })
  })
})

describe("n4e-melira-sylvok-outcast", () => {
  // N4E: Melira, Sylvok Outcast.
  const NAMES = ['Melira, Sylvok Outcast', 'Ichor Rats', 'Glistener Elf', 'Scar', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('N4E Melira, Sylvok Outcast', () => {
    it('you get no poison counters (an opponent still does); without Melira you do', () => {
      const game = table(); game.put(1, 'Melira, Sylvok Outcast', 'melira'); game.run('Ichor Rats')
      expect(game.seats[0].poisonCounters ?? 0).toBe(0); expect(game.seats[1].poisonCounters).toBe(1)
      const bare = table(); bare.run('Ichor Rats'); expect(bare.seats[0].poisonCounters).toBe(1); expect(bare.seats[1].poisonCounters).toBe(1)
    })
    it("your creatures can't have -1/-1 counters put on them; an opponent's can", () => {
      const game = table(); game.put(1, 'Melira, Sylvok Outcast', 'melira'); game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Grizzly Bears', 'theirs')
      game.run('Scar', { targetCardId: 'mine' }, { hybridManaPayments: ['black'] }); expect(game.find('mine').minusOneCounters ?? 0).toBe(0)
      game.run('Scar', { targetCardId: 'theirs' }, { hybridManaPayments: ['black'] }); expect(game.find('theirs').minusOneCounters).toBe(1)
      const bare = table(); bare.put(1, 'Grizzly Bears', 'mine'); bare.run('Scar', { targetCardId: 'mine' }, { hybridManaPayments: ['black'] }); expect(bare.find('mine').minusOneCounters).toBe(1)
    })
    it("creatures your opponents control lose infect; yours keep it", () => {
      const game = table(); game.put(1, 'Melira, Sylvok Outcast', 'melira'); game.put(1, 'Glistener Elf', 'mine'); game.put(2, 'Glistener Elf', 'theirs')
      expect(JSON.stringify(game.view(game.find('theirs')).keywords)).not.toMatch(/Infect/i)
      expect(JSON.stringify(game.view(game.find('mine')).keywords)).toMatch(/Infect/i)
      const bare = table(); bare.put(2, 'Glistener Elf', 'theirs'); expect(JSON.stringify(bare.view(bare.find('theirs')).keywords)).toMatch(/Infect/i)
    })
  })
})

describe("n4f-livio-oathsworn-sentinel", () => {
  // N4F: Livio, Oathsworn Sentinel.
  const NAMES = ['Livio, Oathsworn Sentinel', 'Grizzly Bears', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('N4F Livio, Oathsworn Sentinel', () => {
    it("{1}{W}: another creature's controller may exile it with an aegis counter; declining leaves it; Livio cannot target itself", () => {
      const game = table(); game.put(1, 'Livio, Oathsworn Sentinel', 'livio'); game.put(2, 'Grizzly Bears', 'bears')
      expect(game.activate('livio', { index: 0, targetCardId: 'livio' }).ok).toBe(false)
      game.act('livio', { index: 0, targetCardId: 'bears' }, ['yes'])
      expect(game.zone(2, 'exileCards')).toContain('bears')
      expect(game.seats[1].exileCards.find((card: any) => card.id === 'bears').counters.aegis).toBe(1)
      const declined = table(); declined.put(1, 'Livio, Oathsworn Sentinel', 'livio'); declined.put(2, 'Hill Giant', 'giant')
      declined.act('livio', { index: 0, targetCardId: 'giant' }, ['no']); expect(declined.zone(2, 'battlefieldCards')).toContain('giant')
    })
    it("{2}{W},{T}: returns every exiled card with an aegis counter under its owner's control, and no other exiled card", () => {
      const game = table(); game.put(1, 'Livio, Oathsworn Sentinel', 'livio'); game.put(2, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Hill Giant', 'plain')
      game.act('livio', { index: 0, targetCardId: 'bears' }, ['yes'])
      game.act('livio', { index: 0, targetCardId: 'giant' }, ['yes'])
      game.act('livio', { index: 0, targetCardId: 'plain' }, ['yes'])
      game.seats[1].exileCards.find((card: any) => card.id === 'plain').counters = {}
      expect(game.zone(1, 'exileCards')).toContain('giant')
      game.act('livio', { index: 1 })
      expect(game.zone(2, 'battlefieldCards')).toContain('bears'); expect(game.zone(1, 'battlefieldCards')).toContain('giant')
      expect(game.zone(2, 'exileCards')).toContain('plain'); expect(game.zone(2, 'battlefieldCards')).not.toContain('plain')
      expect(game.find('livio').rotation).toBe(90)
    })
  })
})

describe("n4g-raggadragga-goreguts-boss", () => {
  // N4G: Raggadragga, Goreguts Boss.
  const NAMES = ['Raggadragga, Goreguts Boss', 'Llanowar Elves', 'Grizzly Bears', 'Hornet Queen', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const look = (game: any, id: string) => game.view(game.find(id))

  describe('N4G Raggadragga, Goreguts Boss', () => {
    it('creatures you control with a mana ability get +2/+2; others, and opponents\' mana creatures, do not', () => {
      const game = table(); game.put(1, 'Raggadragga, Goreguts Boss', 'ragga'); game.put(1, 'Llanowar Elves', 'elf'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Llanowar Elves', 'theirs')
      expect(look(game, 'elf')).toMatchObject({ power: 3, toughness: 3 }); expect(look(game, 'bears')).toMatchObject({ power: 2, toughness: 2 })
      expect(look(game, 'theirs')).toMatchObject({ power: 1, toughness: 1 }); expect(look(game, 'ragga')).toMatchObject({ power: 4, toughness: 4 })
    })
    it('a mana creature of yours attacking untaps; a creature without a mana ability stays tapped', () => {
      const game = table(); game.put(1, 'Raggadragga, Goreguts Boss', 'ragga'); game.put(1, 'Llanowar Elves', 'elf'); game.put(1, 'Grizzly Bears', 'bears'); ready(game, 'elf'); ready(game, 'bears')
      game.attack('elf', 'bears'); game.drain()
      expect(game.find('elf').rotation ?? 0).toBe(0); expect(game.find('bears').rotation).toBe(90)
    })
    it('casting a spell with seven or more mana spent untaps a target creature, +7/+7 and trample; a four-mana spell does nothing', () => {
      const game = table(); game.put(1, 'Raggadragga, Goreguts Boss', 'ragga'); game.put(2, 'Grizzly Bears', 'bears'); game.find('bears').rotation = 90
      const queen = game.cast('Hornet Queen'); expect(queen.ok, queen.error).toBe(true); game.trigger(queen.events ?? []); game.drain(['bears'])
      expect(game.find('bears').rotation ?? 0).toBe(0); expect(look(game, 'bears')).toMatchObject({ power: 9, toughness: 9 }); expect(JSON.stringify(look(game, 'bears').keywords)).toMatch(/Trample/i)
      const small = table(); small.put(1, 'Raggadragga, Goreguts Boss', 'ragga'); small.put(2, 'Grizzly Bears', 'bears')
      const giant = small.cast('Hill Giant'); small.trigger(giant.events ?? []); small.drain(); expect(look(small, 'bears')).toMatchObject({ power: 2, toughness: 2 })
    })
  })
})

describe("n4h-fangorn-tree-shepherd", () => {
  // N4H: Fangorn, Tree Shepherd.
  const NAMES = ['Fangorn, Tree Shepherd', 'Rowan Treefolk', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const green = (game: any) => game.seats[0].manaCounters.green

  describe('N4H Fangorn, Tree Shepherd', () => {
    it('Treefolk you control have vigilance (attacking does not tap them); other creatures do not', () => {
      const game = table(); game.put(1, 'Fangorn, Tree Shepherd', 'fangorn'); game.put(1, 'Grizzly Bears', 'bears'); ready(game, 'fangorn'); ready(game, 'bears')
      expect(JSON.stringify(game.view(game.find('fangorn')).keywords)).toMatch(/Vigilance/i); expect(JSON.stringify(game.view(game.find('bears')).keywords)).not.toMatch(/Vigilance/i)
      game.attack('fangorn', 'bears'); game.drain()
      expect(game.find('fangorn').rotation ?? 0).toBe(0); expect(game.find('bears').rotation).toBe(90)
    })
    it('attacking with one Treefolk adds {G}{G}; with two Treefolk adds four; a non-Treefolk attacker adds nothing', () => {
      const base = table(); base.put(1, 'Fangorn, Tree Shepherd', 'fangorn'); ready(base, 'fangorn'); base.seats[0].manaCounters.green = 0
      base.attack('fangorn'); base.drain(); expect(green(base)).toBe(2)
      const two = table(); two.put(1, 'Fangorn, Tree Shepherd', 'fangorn'); two.put(1, 'Rowan Treefolk', 'rowan'); ready(two, 'fangorn'); ready(two, 'rowan'); two.seats[0].manaCounters.green = 0
      two.attack('fangorn', 'rowan'); two.drain(); expect(green(two)).toBe(4)
      const none = table(); none.put(1, 'Fangorn, Tree Shepherd', 'fangorn'); none.put(1, 'Grizzly Bears', 'bears'); ready(none, 'bears'); none.seats[0].manaCounters.green = 0
      none.attack('bears'); none.drain(); expect(green(none)).toBe(0)
    })
    it("green mana is not lost as the step ends (the Oracle line), other colors are", () => {
      const game = table(); game.put(1, 'Fangorn, Tree Shepherd', 'fangorn'); ready(game, 'fangorn')
      for (const color of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[color] = 0
      game.attack('fangorn'); game.drain(); game.seats[0].manaCounters.red = 3
      game.step('declareAttackers'); game.drain()
      expect(green(game)).toBe(2); expect(game.seats[0].manaCounters.red).toBe(0)
    })
  })
})

describe("n4i-case-of-the-gorgons-kiss", () => {
  // N4I: Case of the Gorgon's Kiss.
  const NAMES = ["Case of the Gorgon's Kiss", 'Grizzly Bears', 'Hill Giant', 'Air Elemental', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const CASE = "Case of the Gorgon's Kiss"
  const look = (game: any, id: string) => game.view(game.find(id))

  describe("N4I Case of the Gorgon's Kiss", () => {
    it('entering destroys a creature that was dealt damage this turn; an undamaged creature is not a legal target; up to one allows none', () => {
      const game = table(); game.put(2, 'Air Elemental', 'air'); game.put(2, 'Grizzly Bears', 'bears')
      const bolt = game.cast('Lightning Bolt', { targetCardId: 'air' }); game.trigger(bolt.events ?? []); game.drain()
      expect(game.seats[1].battlefieldCards.map((card: any) => card.id)).toContain('air')
      const result = game.cast(CASE); expect(result.ok, result.error).toBe(true); game.trigger(result.events ?? []); game.resolve()
      expect(game.offered()).toContain('air'); expect(game.offered()).not.toContain('bears'); game.drain(['air'])
      expect(game.zone(2, 'graveyardCards')).toContain('air'); expect(game.zone(2, 'battlefieldCards')).toContain('bears')
      const none = table(); none.put(2, 'Grizzly Bears', 'bears'); none.run(CASE); expect(none.zone(2, 'battlefieldCards')).toContain('bears')
    })
    it('three creature cards put into graveyards this turn solve it at your end step: a 4/4 Gorgon creature with deathtouch and lifelink; two do not', () => {
      const game = table(); game.put(1, CASE, 'case'); for (const id of ['a', 'b', 'c']) game.put(2, 'Grizzly Bears', id)
      expect(look(game, 'case').typeLine).not.toMatch(/Creature/)
      game.kill('a'); game.kill('b'); game.step('postcombatMain'); game.drain()
      expect(look(game, 'case').typeLine).not.toMatch(/Creature/)
      const solved = table(); solved.put(1, CASE, 'case'); for (const id of ['a', 'b', 'c']) solved.put(2, 'Grizzly Bears', id)
      solved.kill('a'); solved.kill('b'); solved.kill('c'); solved.step('postcombatMain'); solved.drain()
      expect(look(solved, 'case')).toMatchObject({ power: 4, toughness: 4 }); expect(look(solved, 'case').typeLine).toMatch(/Gorgon/); expect(look(solved, 'case').typeLine).toMatch(/Enchantment/)
      expect(JSON.stringify(look(solved, 'case').keywords)).toMatch(/Deathtouch/i); expect(JSON.stringify(look(solved, 'case').keywords)).toMatch(/Lifelink/i)
    })
  })
})

describe("n4j-athreos-god-of-passage", () => {
  // N4J: Athreos, God of Passage.
  const NAMES = ['Athreos, God of Passage', 'Grizzly Bears', 'Hill Giant', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const look = (game: any, id: string) => game.view(game.find(id))

  describe('N4J Athreos, God of Passage', () => {
    it("is not a creature while your devotion to white and black is under seven; a creature when it is seven or more", () => {
      const game = table(); game.put(1, 'Athreos, God of Passage', 'athreos')
      expect(look(game, 'athreos').typeLine).not.toMatch(/Creature/); expect(look(game, 'athreos').typeLine).toMatch(/Enchantment/)
      const high = table(); high.put(1, 'Athreos, God of Passage', 'athreos'); high.put(1, 'Serra Angel', 'angel'); high.put(1, 'Serra Angel', 'angel2'); high.put(1, 'Serra Angel', 'angel3')
      expect(look(high, 'athreos')).toMatchObject({ power: 5, toughness: 4 }); expect(look(high, 'athreos').typeLine).toMatch(/Creature/)
    })
    it("another creature you own dies: it returns to your hand unless the opponent pays 3 life; paid: it stays, they lose 3", () => {
      const game = table(); game.put(1, 'Athreos, God of Passage', 'athreos'); game.put(1, 'Grizzly Bears', 'bears')
      game.kill('bears'); game.drain(['2', 'decline'])
      expect(game.zone(1, 'handCards')).toContain('bears'); expect(game.zone(1, 'graveyardCards')).not.toContain('bears')
      const paid = table(); paid.put(1, 'Athreos, God of Passage', 'athreos'); paid.put(1, 'Hill Giant', 'giant'); const life = paid.seats[1].lifeTotal
      paid.kill('giant'); paid.drain(['2', 'pay'])
      expect(paid.zone(1, 'graveyardCards')).toContain('giant'); expect(paid.seats[1].lifeTotal).toBe(life - 3)
    })
    it("an opponent with less than 3 life cannot pay (the creature returns); a creature you control but don't own does not trigger it", () => {
      const poor = table(); poor.put(1, 'Athreos, God of Passage', 'athreos'); poor.put(1, 'Grizzly Bears', 'bears'); poor.seats[1].lifeTotal = 2
      poor.kill('bears'); poor.drain(['2']); expect(poor.zone(1, 'handCards')).toContain('bears')
      const stolen = table(); stolen.put(1, 'Athreos, God of Passage', 'athreos'); stolen.put(1, 'Grizzly Bears', 'bears'); stolen.find('bears').ownerSeatId = 2
      stolen.kill('bears'); stolen.drain(); expect(stolen.zone(1, 'handCards')).not.toContain('bears')
    })
  })
})

describe("n4k-rose-cutthroat-raider", () => {
  // N4K: Rose, Cutthroat Raider.
  const NAMES = ['Rose, Cutthroat Raider', 'Grizzly Bears', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('N4K Rose, Cutthroat Raider', () => {
    it('after you attack, at end of combat you get a Junk token for each opponent you attacked; nothing if you did not attack', () => {
      const game = table(); game.put(1, 'Rose, Cutthroat Raider', 'rose'); game.put(1, 'Grizzly Bears', 'bears'); ready(game, 'bears')
      game.attack('bears'); game.drain(); game.dealCombatDamage(); game.runTo('endOfCombat'); game.drain()
      expect(game.tokens(1, 'Junk').length).toBe(1)
      const quiet = table(); quiet.put(1, 'Rose, Cutthroat Raider', 'rose'); quiet.runTo('endOfCombat'); quiet.drain()
      expect(quiet.tokens(1, 'Junk')).toHaveLength(0)
    })
    it("the opponent's attack does not give you a Junk (only on your turn)", () => {
      const game = table(); game.put(1, 'Rose, Cutthroat Raider', 'rose'); game.put(2, 'Grizzly Bears', 'theirs'); game.onBattlefield(2, 'theirs').enteredTurnNumber = 0
      game.attackAs(2, 'theirs'); game.drain(); game.dealCombatDamage(); game.runTo('endOfCombat'); game.drain()
      expect(game.tokens(1, 'Junk')).toHaveLength(0)
    })
    it('whenever you sacrifice a Junk you add {R}; sacrificing something else adds none', () => {
      const game = table(); game.put(1, 'Rose, Cutthroat Raider', 'rose'); game.put(1, 'Grizzly Bears', 'bears'); ready(game, 'bears')
      game.attack('bears'); game.drain(); game.dealCombatDamage(); game.runTo('endOfCombat'); game.drain()
      const junk = game.tokens(1, 'Junk')[0]; expect(junk).toBeTruthy()
      game.state.step = 'postcombatMain'; game.seats[0].manaCounters.red = 0
      game.mana(); const sac = game.activate(junk.id); expect(sac.ok, sac.error).toBe(true); game.drain()
      expect(game.zone(1, 'battlefieldCards')).not.toContain(junk.id); expect(game.seats[0].manaCounters.red).toBe(21)
      const other = table(); other.put(1, 'Rose, Cutthroat Raider', 'rose'); other.put(1, 'Grizzly Bears', 'bears'); other.kill('bears'); other.drain()
      expect(other.seats[0].manaCounters.red).toBe(20)
    })
  })
})

describe("n4l-embiggen", () => {
  // N4L: Embiggen (the quantity typeCountOf).
  const NAMES = ['Embiggen', 'Grizzly Bears', 'Alpha Myr', "Thalia, Guardian of Thraben", 'Brushwagg', 'Air Elemental']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const look = (game: any, id: string) => game.view(game.find(id))

  describe('N4L Embiggen', () => {
    it('gives +1/+1 for each supertype, card type and subtype: Creature + Bear = 2, Artifact Creature + Myr = 3, Legendary Creature + Human Soldier = 4', () => {
      for (const [name, bonus] of [['Grizzly Bears', 2], ['Alpha Myr', 3], ['Thalia, Guardian of Thraben', 4]] as const) {
        const game = table(); game.put(2, name, 'target'); const before = look(game, 'target')
        game.run('Embiggen', { targetCardId: 'target' })
        expect(look(game, 'target')).toMatchObject({ power: before.power + bonus, toughness: before.toughness + bonus })
      }
    })
    it('lasts until end of turn only; a Brushwagg is not a legal target', () => {
      const game = table(); game.put(2, 'Grizzly Bears', 'bears'); game.run('Embiggen', { targetCardId: 'bears' }); expect(look(game, 'bears').power).toBe(4)
      game.step('endStep'); game.endTurn(); expect(look(game, 'bears')).toMatchObject({ power: 2, toughness: 2 })
      const wagg = table(); wagg.put(2, 'Brushwagg', 'wagg'); expect(wagg.cast('Embiggen', { targetCardId: 'wagg' }).ok).toBe(false)
    })
  })
})

describe("n4m-sivriss-nightmare-speaker", () => {
  // N4M: Sivriss, Nightmare Speaker.
  const NAMES = ['Sivriss, Nightmare Speaker', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Island', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const top = (game: any, name: string, id: string) => game.seats[0].mainDeck.push({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1 })
  const setup = () => { const game = table(); game.put(1, 'Sivriss, Nightmare Speaker', 'sivriss'); game.put(1, 'Grizzly Bears', 'fodder'); game.onBattlefield(1, 'sivriss').enteredTurnNumber = 0; top(game, 'Lightning Bolt', 'milled'); return game }

  describe('N4M Sivriss, Nightmare Speaker', () => {
    it('{T}, sacrifice another creature: mill a card, and it returns to your hand unless the opponent pays 3 life (declined)', () => {
      const game = setup()
      game.act('sivriss', { costPayments: [{ cardIds: ['fodder'] }] }, ['decline'])
      expect(game.zone(1, 'graveyardCards')).toContain('fodder'); expect(game.zone(1, 'handCards')).toContain('milled'); expect(game.zone(1, 'graveyardCards')).not.toContain('milled')
      expect(game.find('sivriss').rotation).toBe(90)
    })
    it('the opponent pays 3 life and the milled card stays in the graveyard; with fewer than 3 life they cannot pay', () => {
      const game = setup(); const life = game.seats[1].lifeTotal
      game.act('sivriss', { costPayments: [{ cardIds: ['fodder'] }] }, ['pay'])
      expect(game.seats[1].lifeTotal).toBe(life - 3); expect(game.zone(1, 'graveyardCards')).toContain('milled'); expect(game.zone(1, 'handCards')).not.toContain('milled')
      const poor = setup(); poor.seats[1].lifeTotal = 2; poor.act('sivriss', { costPayments: [{ cardIds: ['fodder'] }] }); expect(poor.zone(1, 'handCards')).toContain('milled')
    })
    it('an artifact can be sacrificed too; Sivriss itself cannot; an untapped Sivriss is needed', () => {
      const game = setup(); game.put(1, 'Sol Ring', 'ring')
      expect(game.activate('sivriss', { costPayments: [{ cardIds: ['sivriss'] }] }).ok).toBe(false)
      game.act('sivriss', { costPayments: [{ cardIds: ['ring'] }] }, ['decline']); expect(game.zone(1, 'graveyardCards')).toContain('ring')
      expect(game.activate('sivriss', { costPayments: [{ cardIds: ['fodder'] }] }).ok).toBe(false)
    })
  })
})

describe("n4n-explosion-of-riches", () => {
  // N4N: Explosion of Riches.
  const NAMES = ['Explosion of Riches']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('N4N Explosion of Riches', () => {
    it('you draw a card, the opponent draws too: two cards drawn this way deal 5 damage each to an opponent (10)', () => {
      const game = table(); const mine = game.seats[0].handCards.length; const theirs = game.seats[1].handCards.length; const life = game.seats[1].lifeTotal
      game.run('Explosion of Riches', {}, {}, ['yes'])
      expect(game.seats[0].handCards.length).toBe(mine + 1); expect(game.seats[1].handCards.length).toBe(theirs + 1); expect(game.seats[1].lifeTotal).toBe(life - 10)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('an opponent who declines draws nothing: only your own card deals the 5 damage', () => {
      const game = table(); const theirs = game.seats[1].handCards.length; const life = game.seats[1].lifeTotal
      game.run('Explosion of Riches', {}, {}, ['no'])
      expect(game.seats[1].handCards.length).toBe(theirs); expect(game.seats[1].lifeTotal).toBe(life - 5)
    })
    it('an empty library draws nothing and so deals no damage for that card', () => {
      const game = table(); game.seats[0].mainDeck.length = 0; const life = game.seats[1].lifeTotal
      game.run('Explosion of Riches', {}, {}, ['no']); expect(game.seats[1].lifeTotal).toBe(life)
    })
  })
})

describe("n4o-over-the-top", () => {
  // N4O: Over the Top.
  const NAMES = ['Over the Top', 'Grizzly Bears', 'Hill Giant', 'Island', 'Lightning Bolt', 'Sol Ring']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const top = (game: any, seat: number, name: string, id: string) => game.seats[seat - 1].mainDeck.push({ ...structuredClone(cards.get(name)), id, ownerSeatId: seat })

  describe('N4O Over the Top', () => {
    it("each player reveals as many cards as they have nonland permanents; permanent cards enter, the rest go to the graveyard (two for you, one for them)", () => {
      const game = table(); game.put(1, 'Grizzly Bears', 'a'); game.put(1, 'Hill Giant', 'b'); game.put(1, 'Island', 'land'); game.put(2, 'Grizzly Bears', 'c')
      top(game, 1, 'Island', 'deep'); top(game, 1, 'Lightning Bolt', 'bolt'); top(game, 1, 'Sol Ring', 'ring')
      top(game, 2, 'Lightning Bolt', 'deep2'); top(game, 2, 'Hill Giant', 'giant')
      game.run('Over the Top')
      expect(game.zone(1, 'battlefieldCards')).toContain('ring'); expect(game.zone(1, 'graveyardCards')).toContain('bolt'); expect(game.zone(1, 'mainDeck')).toContain('deep')
      expect(game.zone(2, 'battlefieldCards')).toContain('giant'); expect(game.zone(2, 'mainDeck')).toContain('deep2')
    })
    it('a player with no nonland permanents reveals nothing', () => {
      const game = table(); game.put(2, 'Island', 'land'); top(game, 2, 'Hill Giant', 'giant'); const library = game.seats[1].mainDeck.length
      game.run('Over the Top'); expect(game.zone(2, 'battlefieldCards')).not.toContain('giant'); expect(game.seats[1].mainDeck.length).toBe(library)
    })
  })
})

describe("n4p-nelly-borca-impulsive-accuser", () => {
  // N4P: Nelly Borca, Impulsive Accuser.
  const NAMES = ['Nelly Borca, Impulsive Accuser', 'Grizzly Bears', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('N4P Nelly Borca, Impulsive Accuser', () => {
    it('attacking suspects the target creature, then goads every suspected creature (an already suspected one too, an unsuspected one not)', () => {
      const game = table(); game.put(1, 'Nelly Borca, Impulsive Accuser', 'nelly'); ready(game, 'nelly')
      game.put(2, 'Grizzly Bears', 'target'); game.put(2, 'Hill Giant', 'old'); game.put(2, 'Grizzly Bears', 'plain')
      game.state.continuousEffects.push({ targetCardId: 'old', duration: 'permanent', layer: 'ability', operation: { type: 'addKeywords', keywords: ['Menace', "Can't block"] }, designation: 'suspected', id: 'sus-old', timestamp: 1 })
      game.attack('nelly'); game.drain(['target'])
      expect(game.state.continuousEffects.some((effect: any) => effect.designation === 'suspected' && effect.targetCardId === 'target')).toBe(true)
      expect(JSON.stringify(game.view(game.find('target')).keywords)).toMatch(/Menace/i)
      expect(game.find('target').goadedBySeatIds).toContain(1); expect(game.find('old').goadedBySeatIds).toContain(1)
      expect(game.find('plain').goadedBySeatIds ?? []).not.toContain(1)
      expect(game.find('nelly').rotation ?? 0).toBe(0)
    })
    it('combat damage dealt by a creature an opponent controls to one of your opponents: you and that creature\'s controller each draw once for the batch', () => {
      const game = table(); game.put(1, 'Nelly Borca, Impulsive Accuser', 'nelly'); game.put(2, 'Grizzly Bears', 'theirs')
      const mine = game.seats[0].handCards.length; const theirs = game.seats[1].handCards.length
      const events: any[] = []
      dealDamageForRules(game.seats, game.state, { sourceCardId: 'theirs', controllerSeatId: 2 }, { targetSeatId: 2, combatDamage: true }, events, () => 2)
      for (const event of events) if (event.type === 'damage-dealt') event.combatDamage = true
      game.trigger(events); game.drain()
      expect(game.seats[0].handCards.length).toBe(mine + 1); expect(game.seats[1].handCards.length).toBe(theirs + 1)
    })
    it('damage to you, or damage that is not combat damage, draws nothing', () => {
      const game = table(); game.put(1, 'Nelly Borca, Impulsive Accuser', 'nelly'); game.put(2, 'Grizzly Bears', 'theirs')
      const mine = game.seats[0].handCards.length
      const toYou: any[] = []; dealDamageForRules(game.seats, game.state, { sourceCardId: 'theirs', controllerSeatId: 2 }, { targetSeatId: 1, combatDamage: true }, toYou, () => 2)
      for (const event of toYou) if (event.type === 'damage-dealt') event.combatDamage = true
      game.trigger(toYou); game.drain()
      const plain: any[] = []; dealDamageForRules(game.seats, game.state, { sourceCardId: 'theirs', controllerSeatId: 2 }, { targetSeatId: 2 }, plain, () => 2)
      game.trigger(plain); game.drain()
      expect(game.seats[0].handCards.length).toBe(mine)
    })
  })
})

describe("n4q-liege-of-the-tangle", () => {
  // N4Q: Liege of the Tangle.
  const NAMES = ['Liege of the Tangle', 'Forest', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const look = (game: any, id: string) => game.view(game.find(id))

  describe('N4Q Liege of the Tangle', () => {
    it('combat damage to a player: each chosen land (two of three) gets an awakening counter and is an 8/8 green Elemental creature that is still a land', () => {
      const game = table(); game.put(1, 'Liege of the Tangle', 'liege'); ready(game, 'liege')
      for (const id of ['f1', 'f2', 'f3']) game.put(1, 'Forest', id); game.put(2, 'Island', 'theirs')
      game.attack('liege'); game.dealCombatDamage(); game.drain([['f1', 'f2']])
      for (const id of ['f1', 'f2']) {
        expect(game.find(id).awakeningCounters).toBe(1); expect(look(game, id)).toMatchObject({ power: 8, toughness: 8 })
        expect(look(game, id).typeLine).toMatch(/Land/); expect(look(game, id).typeLine).toMatch(/Creature/); expect(look(game, id).typeLine).toMatch(/Elemental/)
      }
      expect(game.find('f3').awakeningCounters ?? 0).toBe(0); expect(look(game, 'f3').typeLine).not.toMatch(/Creature/); expect(look(game, 'theirs').typeLine).not.toMatch(/Creature/)
      game.find('f1').awakeningCounters = 0; expect(look(game, 'f1').typeLine).not.toMatch(/Creature/)
    })
    it('choosing no land is allowed; an opponent\'s land is not a legal choice', () => {
      const game = table(); game.put(1, 'Liege of the Tangle', 'liege'); ready(game, 'liege'); game.put(1, 'Forest', 'f1'); game.put(2, 'Island', 'theirs')
      game.attack('liege'); game.dealCombatDamage(); game.drain([[]])
      expect(game.find('f1').awakeningCounters ?? 0).toBe(0); expect(game.find('theirs').awakeningCounters ?? 0).toBe(0)
    })
  })
})

describe("n4s-genku-future-shaper", () => {
  // N4S: Genku, Future Shaper.
  const NAMES = ['Genku, Future Shaper', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Air Elemental']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const look = (game: any, id: string) => game.view(game.find(id))

  describe('N4S Genku, Future Shaper', () => {
    it('another nontoken permanent of yours leaves: choose a token mode; a mode already chosen this turn is not offered (three leave: three different tokens, the fourth makes none)', () => {
      const game = table(); game.put(1, 'Genku, Future Shaper', 'genku')
      for (const id of ['a', 'b', 'c', 'd']) game.put(1, 'Grizzly Bears', id)
      game.kill('a'); game.resolve(); expect(game.offered()).toEqual(expect.arrayContaining(['fox', 'moonfolk', 'rat'])); game.drain(['fox'])
      expect(game.tokens(1, 'Fox')).toHaveLength(1)
      game.kill('b'); game.resolve(); expect(game.offered()).not.toContain('fox'); expect(game.offered()).toEqual(expect.arrayContaining(['moonfolk', 'rat'])); game.drain(['rat'])
      expect(game.tokens(1, 'Rat')).toHaveLength(1)
      game.kill('c'); game.drain() // the one mode left is taken without asking
      expect(JSON.stringify(look(game, game.tokens(1, 'Moonfolk')[0].id).keywords)).toMatch(/Flying/i)
      game.kill('d'); game.drain(); expect(game.tokens(1, 'Fox')).toHaveLength(1); expect(game.tokens(1, 'Rat')).toHaveLength(1); expect(game.tokens(1, 'Moonfolk')).toHaveLength(1)
    })
    it("a token leaving, an opponent's permanent leaving or Genku itself leaving does not trigger it", () => {
      const game = table(); game.put(1, 'Genku, Future Shaper', 'genku'); game.put(2, 'Grizzly Bears', 'theirs'); game.kill('theirs'); game.drain()
      expect(game.tokens(1, 'Fox')).toHaveLength(0)
      game.kill('genku'); game.drain(); expect(game.state.stack.length).toBe(0)
    })
    it('{3}{W}{U}: a +1/+1 counter on each creature you control (not the opponent\'s)', () => {
      const game = table(); game.put(1, 'Genku, Future Shaper', 'genku'); game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'theirs')
      game.act('genku')
      expect(game.find('giant').plusOnePlusOneCounters ?? game.find('giant').plusOneCounters).toBe(1); expect(look(game, 'genku')).toMatchObject({ power: 3, toughness: 6 })
      expect(look(game, 'theirs')).toMatchObject({ power: 2, toughness: 2 })
    })
  })
})

describe("n4t-tetsuo-imperial-champion", () => {
  const castSpell = __imp_castSpell_1
  // N4T: Tetsuo, Imperial Champion.
  const NAMES = ['Tetsuo, Imperial Champion', 'Bonesplitter', 'Lightning Greaves', 'Lightning Bolt', 'Divination', 'Grizzly Bears', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const hand = (game: any, name: string, id: string) => game.seats[0].handCards.push({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1 })
  const setup = (...equipment: string[]) => {
    const game = table(); game.put(1, 'Tetsuo, Imperial Champion', 'tetsuo'); ready(game, 'tetsuo')
    equipment.forEach((name, index) => { game.put(1, name, `eq${index}`).attachedToCardId = 'tetsuo' })
    return game
  }

  describe('N4T Tetsuo, Imperial Champion', () => {
    it('equipped: damage equal to the greatest mana value among attached Equipment (Bonesplitter 1, Lightning Greaves 2: 2 damage)', () => {
      const game = setup('Bonesplitter', 'Lightning Greaves'); const life = game.seats[1].lifeTotal
      game.attack('tetsuo'); const modes = game.offered(); expect(modes.length).toBeGreaterThanOrEqual(2)
      game.drain([modes[0], '2'])
      expect(game.seats[1].lifeTotal).toBe(life - 2)
    })
    it('not equipped: nothing triggers; Equipment that is not attached does not count', () => {
      const bare = table(); bare.put(1, 'Tetsuo, Imperial Champion', 'tetsuo'); ready(bare, 'tetsuo'); bare.put(1, 'Lightning Greaves', 'loose')
      const life = bare.seats[1].lifeTotal; bare.attack('tetsuo'); bare.drain(); expect(bare.seats[1].lifeTotal).toBe(life)
      expect(bare.state.stack.length).toBe(0)
    })
    it('the other mode offers only instant and sorcery cards in hand with mana value at most the greatest Equipment value', () => {
      const game = setup('Bonesplitter', 'Lightning Greaves'); hand(game, 'Lightning Bolt', 'bolt'); hand(game, 'Divination', 'divination'); hand(game, 'Grizzly Bears', 'bears')
      game.attack('tetsuo'); const modes = game.offered(); game.answer(1, { value: modes[1] }); game.resolve()
      const offered = JSON.stringify(game.state.pendingKeywordChoice ?? {}); expect(offered).toMatch(/Lightning Bolt|bolt/); expect(offered).not.toMatch(/Divination|divination/); expect(offered).not.toMatch(/Grizzly|bears/)
      const life = game.seats[1].lifeTotal; for (const seat of game.seats) for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = 0
      const bolt = game.seats[0].handCards.find((card: any) => card.id === 'bolt')
      const response: any = castSpell(game.seats, game.state, 1, 'bolt', getCardSpellDefinition(bolt), { targetSeatId: 2 }, [], { sourceZone: 'effect' })
      expect(response.ok, response.error).toBe(true); game.trigger(response.events ?? []); game.drain()
      expect(game.seats[1].lifeTotal).toBe(life - 3); expect(game.zone(1, 'handCards')).not.toContain('bolt'); expect(game.zone(1, 'handCards')).toContain('divination')
    })
  })
})

describe("n4u-the-seventh-doctor", () => {
  const castSpell = __imp_castSpell_1
  // N4U: The Seventh Doctor.
  const NAMES = ['The Seventh Doctor', 'Lightning Bolt', 'Sol Ring', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const hand = (game: any, name: string, id: string) => game.seats[0].handCards.push({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1 })
  const setup = () => { const game = table(); game.seats[0].handCards.length = 0; game.put(1, 'The Seventh Doctor', 'doctor'); ready(game, 'doctor'); hand(game, 'Lightning Bolt', 'bolt'); return game }
  // The defending player (seat 2) answers the guess; the offer to cast it free is then pending for you.
  const guess = (game: any, value: string) => {
    game.attack('doctor'); game.resolve()
    expect(game.state.pendingKeywordChoice?.chooserSeatId).toBe(2); game.answer(2, { value })
    expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
  }
  const castFree = (game: any) => {
    for (const seat of game.seats) for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = 0
    const bolt = game.seats[0].handCards.find((card: any) => card.id === 'bolt')
    const response: any = castSpell(game.seats, game.state, 1, 'bolt', getCardSpellDefinition(bolt), { targetSeatId: 2 }, [], { sourceZone: 'effect' })
    expect(response.ok, response.error).toBe(true); game.trigger(response.events ?? []); game.drain()
  }

  describe('N4U The Seventh Doctor', () => {
    it('a right guess (1 > 0 artifacts, "greater") gives no free cast and investigates', () => {
      const game = setup(); game.attack('doctor'); game.drain(['greater'])
      expect(game.tokens(1, 'Clue')).toHaveLength(1); expect(game.zone(1, 'handCards')).toContain('bolt')
    })
    it('a wrong guess offers the free cast: casting it (no mana) deals 3 and makes no Clue; declining the offer investigates', () => {
      const game = setup(); const life = game.seats[1].lifeTotal
      guess(game, 'notGreater'); castFree(game)
      expect(game.seats[1].lifeTotal).toBe(life - 3); expect(game.tokens(1, 'Clue')).toHaveLength(0)
      const declined = setup(); guess(declined, 'notGreater')
      declined.answer(1, { value: 'decline' }); declined.drain(); expect(declined.tokens(1, 'Clue')).toHaveLength(1); expect(declined.zone(1, 'handCards')).toContain('bolt')
    })
    it('the count of artifacts you control is compared: with two artifacts, a mana value 1 card is not greater (a "greater" guess is wrong)', () => {
      const game = setup(); game.put(1, 'Sol Ring', 'ring1'); game.put(1, 'Sol Ring', 'ring2'); guess(game, 'greater')
    })
    it('with no card in hand it just investigates', () => {
      const game = table(); game.seats[0].handCards.length = 0; game.put(1, 'The Seventh Doctor', 'doctor'); ready(game, 'doctor'); game.attack('doctor'); game.drain()
      expect(game.tokens(1, 'Clue')).toHaveLength(1)
    })
  })
})

describe("n4v-sift-through-sands", () => {
  // N4V: Sift Through Sands (the quantity spellsCastNamed).
  const NAMES = ['Sift Through Sands', 'Peer Through Depths', 'Reach Through Mists', 'The Unspeakable', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => { const game = familyTable(cards) as any; game.seats[0].mainDeck.unshift({ ...structuredClone(cards.get('The Unspeakable')), id: 'unspeakable', ownerSeatId: 1 }); return game }

  // Peer Through Depths asks for an order of the cards it puts back, which the test table cannot answer: its cast is recorded the way the engine records it.
  const named = (game: any, name: string) => { game.state.spellCastNamesBySeatThisTurn ??= {}; game.state.spellCastNamesBySeatThisTurn[1] = [...(game.state.spellCastNamesBySeatThisTurn[1] ?? []), name] }

  describe('N4V Sift Through Sands', () => {
    it('draws two and discards a card; without both named spells cast this turn there is no search', () => {
      const game = table(); const hand = game.seats[0].handCards.length
      game.run('Sift Through Sands'); expect(game.seats[0].handCards.length).toBe(hand + 1); expect(game.zone(1, 'battlefieldCards')).not.toContain('unspeakable')
      const one = table(); one.run('Reach Through Mists'); one.run('Sift Through Sands'); expect(one.zone(1, 'battlefieldCards')).not.toContain('unspeakable')
      const other = table(); named(other, 'Peer Through Depths'); other.run('Sift Through Sands'); expect(other.zone(1, 'battlefieldCards')).not.toContain('unspeakable')
    })
    it('with both a Peer Through Depths and a Reach Through Mists cast this turn you may fetch The Unspeakable onto the battlefield', () => {
      const game = table(); game.run('Reach Through Mists'); named(game, 'Peer Through Depths')
      game.run('Sift Through Sands', {}, {}, [undefined as any, 'yes', 'unspeakable'])
      expect(game.zone(1, 'battlefieldCards')).toContain('unspeakable')
      const declined = table(); declined.run('Reach Through Mists'); named(declined, 'Peer Through Depths'); declined.run('Sift Through Sands', {}, {}, [undefined as any, 'no'])
      expect(declined.zone(1, 'battlefieldCards')).not.toContain('unspeakable')
    })
  })
})

describe("p2a-chandra-flameshaper", () => {
  // P2A: Chandra, Flameshaper.
  let cards: Map<string, any>
  const NAMES = ['Chandra, Flameshaper', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Mountain', 'Shock', 'Lightning Bolt']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = () => familyTable(cards)
  const walker = (game: any, id = 'chandra', loyalty = 6) => {
    const pw = game.put(1, 'Chandra, Flameshaper', id)
    pw.numberCounter = loyalty
    return pw
  }
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = names.map((name, index) => game.put(seatId, name, `lib-${seatId}-${index}`, 'mainDeck'))
  }
  const actDivided = (game: any, cardId: string, index: number, targetCardIds: string[], divided: number[], ok = true) => {
    game.mana()
    const args: any[] = new Array(31).fill(undefined)
    Object.assign(args, { 0: game.seats, 1: game.state, 2: 1, 3: cardId, 4: index, 19: targetCardIds, 27: divided })
    const result = (activateLandAbility as any)(...args)
    if (!ok) return result
    expect(result.ok, result.error).toBe(true)
    if (result.events) game.trigger(result.events)
    game.drain()
    return result
  }

  describe('Chandra, Flameshaper (P2A)', () => {
    it('casts and enters as a planeswalker', () => {
      const game = setup()
      game.run('Chandra, Flameshaper')
      expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Chandra, Flameshaper')).toBe(true)
    })

    it('+2 adds {R}{R}{R}, exiles top 3 cards, lets you choose one to play this turn, and refuses second activation', () => {
      const game = setup()
      const chandra = walker(game, 'chandra', 6)
      library(game, 1, ['Mountain', 'Shock', 'Lightning Bolt'])
      const res = game.activate('chandra', { index: 0 })
      expect(res.ok, res.error).toBe(true)
      game.seats[0].manaCounters.red = 0
      game.drain([['lib-1-1']])
      expect(chandra.numberCounter).toBe(8)
      expect(game.seats[0].manaCounters.red).toBe(3)
      expect(game.zone(1, 'exileCards')).toHaveLength(3)
      const chosen = game.seats[0].exileCards.find((c: any) => c.id === 'lib-1-1')
      expect(chosen?.landImpulsePermission).toMatchObject({ kind: 'play', duration: 'endOfCurrentTurn', controllerSeatId: 1 })
      const other = game.seats[0].exileCards.find((c: any) => c.id === 'lib-1-2')
      expect(other?.landImpulsePermission).toBeUndefined()
      expect(game.activate('chandra', { index: 0 }).ok).toBe(false)
    })

    it('+1 creates a hasty token copy of target creature you control (refuses opponent creature) and schedules end-step sacrifice', () => {
      const game = setup()
      const chandra = walker(game, 'chandra', 6)
      game.put(1, 'Grizzly Bears', 'bear')
      game.act('chandra', { index: 1, targetCardId: 'bear' })
      expect(chandra.numberCounter).toBe(7)
      const copies = game.tokens(1, 'Grizzly Bears')
      expect(copies).toHaveLength(1)
      expect(game.view(game.find(copies[0].id)).keywords).toContain('Haste')
      expect(copies[0].sacrificeAtNextEndStepTurnNumber).toBe(game.state.turnNumber)

      const bad = setup()
      walker(bad, 'chandra', 6)
      bad.put(2, 'Grizzly Bears', 'opp-bear')
      expect(bad.activate('chandra', { index: 1, targetCardId: 'opp-bear' }).ok).toBe(false)
    })

    it('−4 deals 8 damage divided among target creatures/planeswalkers; refuses low loyalty', () => {
      const game = setup()
      const chandra = walker(game, 'chandra', 6)
      game.put(2, 'Serra Angel', 'angel') // 4/4
      game.put(2, 'Hill Giant', 'giant') // 3/3
      actDivided(game, 'chandra', 2, ['angel', 'giant'], [4, 4])
      expect(chandra.numberCounter).toBe(2)
      expect(game.zone(2, 'graveyardCards')).toContain('angel')
      expect(game.zone(2, 'graveyardCards')).toContain('giant')

      const low = setup()
      walker(low, 'chandra', 3)
      low.put(2, 'Grizzly Bears', 'bear')
      expect(actDivided(low, 'chandra', 2, ['bear'], [8], false).ok).toBe(false)
    })
  })
})

describe("p2a-chandra-legacy-of-fire", () => {
  // P2A: Chandra, Legacy of Fire.
  let cards: Map<string, any>
  const NAMES = ['Chandra, Legacy of Fire', 'Jace Beleren', 'Mountain', 'Shock', 'Lightning Bolt']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = () => familyTable(cards)
  const walker = (game: any, name = 'Chandra, Legacy of Fire', id = 'chandra', loyalty = 3, seatId = 1) => {
    const pw = game.put(seatId, name, id)
    pw.numberCounter = loyalty
    return pw
  }
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = names.map((name, index) => game.put(seatId, name, `lib-${seatId}-${index}`, 'mainDeck'))
  }

  describe('Chandra, Legacy of Fire (P2A)', () => {
    it('casts and enters as a planeswalker', () => {
      const game = setup()
      game.run('Chandra, Legacy of Fire')
      expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Chandra, Legacy of Fire')).toBe(true)
    })

    it('end step trigger deals damage to each opponent equal to the number of planeswalkers you control (ignoring opponent planeswalkers)', () => {
      const game = setup()
      walker(game, 'Chandra, Legacy of Fire', 'chandra', 3, 1)
      walker(game, 'Jace Beleren', 'jace', 3, 1)
      walker(game, 'Jace Beleren', 'opp-jace', 3, 2)
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(18)
      // Opponent's end step does NOT trigger.
      game.trigger([{ type: 'turn-end-step-begins', seatId: 2 }])
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(18)
    })

    it('+1 adds {R} for each planeswalker you control and refuses second activation in the same turn', () => {
      const game = setup()
      const chandra = walker(game, 'Chandra, Legacy of Fire', 'chandra', 3, 1)
      walker(game, 'Jace Beleren', 'jace', 3, 1)
      walker(game, 'Jace Beleren', 'opp-jace', 3, 2)
      const res = game.activate('chandra', { index: 0 })
      expect(res.ok, res.error).toBe(true)
      game.seats[0].manaCounters.red = 0
      game.drain()
      expect(chandra.numberCounter).toBe(4)
      expect(game.seats[0].manaCounters.red).toBe(2)
      expect(game.activate('chandra', { index: 0 }).ok).toBe(false)
    })

    it('0 removes a loyalty counter from any number of permanents you control and exiles that many top cards playable this turn (0 allowed)', () => {
      const game = setup()
      const chandra = walker(game, 'Chandra, Legacy of Fire', 'chandra', 3, 1)
      const jace = walker(game, 'Jace Beleren', 'jace', 3, 1)
      library(game, 1, ['Mountain', 'Shock', 'Lightning Bolt'])
      game.act('chandra', { index: 1 }, [['chandra', 'jace']])
      expect(chandra.numberCounter).toBe(2)
      expect(jace.numberCounter).toBe(2)
      expect(game.zone(1, 'exileCards')).toHaveLength(2)
      for (const card of game.seats[0].exileCards) {
        expect(card.landImpulsePermission).toMatchObject({ kind: 'play', duration: 'endOfCurrentTurn', controllerSeatId: 1 })
      }

      // Choosing 0 permanents exiles nothing.
      const zeroGame = setup()
      const c2 = walker(zeroGame, 'Chandra, Legacy of Fire', 'chandra', 3, 1)
      library(zeroGame, 1, ['Mountain', 'Shock'])
      zeroGame.act('chandra', { index: 1 }, [[]])
      expect(c2.numberCounter).toBe(3)
      expect(zeroGame.zone(1, 'exileCards')).toHaveLength(0)
    })
  })
})

describe("p2a-elminster", () => {
  // P2A: Elminster.
  let cards: Map<string, any>
  const NAMES = ['Elminster', 'Divination', 'Grizzly Bears', 'Serra Angel', 'Island', 'Plains']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = () => familyTable(cards)
  const walker = (game: any, id = 'elminster', loyalty = 5) => {
    const pw = game.put(1, 'Elminster', id)
    pw.numberCounter = loyalty
    return pw
  }
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = names.map((name, index) => game.put(seatId, name, `lib-${seatId}-${index}`, 'mainDeck'))
  }

  describe('Elminster (P2A)', () => {
    it('casts and enters as a planeswalker', () => {
      const game = setup()
      game.run('Elminster')
      expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Elminster')).toBe(true)
    })

    it('+2 draws a card, scries 2, triggers cost reduction of {2} on your next instant/sorcery only (not creature), and refuses second activation', () => {
      const game = setup()
      const elminster = walker(game, 'elminster', 5)
      library(game, 1, ['Island', 'Plains', 'Island', 'Plains'])
      // Activate +2 -> resolves draw 1 + opens scry 2 inspection
      const actRes = game.activate('elminster', { index: 0 })
      expect(actRes.ok, actRes.error).toBe(true)
      game.resolve()
      expect(game.seats[0].pendingInspection).toBe('scry')
      const scryRes: any = resolveInspection(game.seats[0], ['top', 'top'], [0, 1])
      expect(scryRes.ok, scryRes.error).toBe(true)
      delete game.state.pendingInspectionSeatId
      game.trigger(scryRes.ruleEvents ?? [])
      game.drain()
      expect(elminster.numberCounter).toBe(7)
      expect(game.seats[0].handCards).toHaveLength(1)
      // Next sorcery (Divination {2}{U}) should cost only {U}!
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 }
      const castRes = game.castRaw(1, 'Divination', 'div', {}, {})
      expect(castRes.ok, castRes.error).toBe(true)
      game.drain()
      expect(game.seats[0].handCards).toHaveLength(3)
      // Second loyalty activation same turn is refused.
      expect(game.activate('elminster', { index: 0 }).ok).toBe(false)
    })

    it('−3 exiles top card and creates 1/1 blue Faerie Dragon tokens with flying equal to its mana value; refuses low loyalty', () => {
      const game = setup()
      const elminster = walker(game, 'elminster', 5)
      // Top card is Serra Angel (MV 5)
      library(game, 1, ['Island', 'Serra Angel'])
      game.act('elminster', { index: 1 })
      expect(elminster.numberCounter).toBe(2)
      expect(game.zone(1, 'exileCards')).toContain('lib-1-1')
      const dragons = game.tokens(1, 'Faerie Dragon')
      expect(dragons).toHaveLength(5)
      const view = game.view(game.find(dragons[0].id))
      expect(view).toMatchObject({ power: 1, toughness: 1 })
      expect(view.colors).toEqual(['U'])
      expect(view.keywords).toContain('Flying')

      // Refuses when loyalty < 3
      const low = setup()
      walker(low, 'elminster', 2)
      expect(low.activate('elminster', { index: 1 }).ok).toBe(false)
    })
  })
})
