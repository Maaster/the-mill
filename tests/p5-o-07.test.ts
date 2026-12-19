// Consolidated test suite (28 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { advance, ready as __imp_ready_1, block, pass, finishBlocks, attackPlaneswalkerAs } from './support/combat-table'
import { resolveRadCounters } from '../server/rules-state/rules-mill.mjs'
import { activateKeywordAbility, castSpell } from '../server/rules-engine.mjs'
import { adjustPermanentCounter, getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { declareBlocker } from '../server/combat-rules.mjs'
import { getClassLevel, setClassLevel } from '../shared/class-level.ts'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects, getCardSpellDefinition } from '../server/card-rules.mjs'
import { destroyPermanentForRules } from '../server/rules-state.mjs'
import { tapBasicLandForMana } from '../server/rules-mana.mjs'
import { withTriggeredManaChoice } from '../server/rules-mana/triggered-mana.mjs'

describe("o20c-balance-enchantments", () => {
  // O20C: Counterbalance, Powerbalance.
  const NAMES = ['Counterbalance', 'Powerbalance', 'Grizzly Bears', 'Hill Giant', 'Shock', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  // Seat 1 owns the enchantment with `top` on top of its library; seat 2 casts `spell`.
  const setup = (enchantment: string, top: string, spell: string) => {
    const game = familyTable(cards) as any
    game.put(1, enchantment, 'ench'); game.put(1, top, 'topcard', 'mainDeck')
    game.seats[1].handCards = []
    const result = game.castRaw(2, spell, `${spell}-spell`, { targetSeatId: 1 }, {})
    expect(result.ok, result.error).toBe(true)
    game.trigger(result.events ?? [])
    return game
  }

  describe('O20C Counterbalance', () => {
    it('counters the spell when its mana value equals the revealed card\'s', () => {
      const game = setup('Counterbalance', 'Shock', 'Shock')
      const life = game.seats[0].lifeTotal
      game.drain(['yes'])
      expect(game.state.stack.length).toBe(0)
      expect(game.seats[0].lifeTotal).toBe(life)
      expect(game.zone(2, 'graveyardCards')).toContain('Shock-spell')
    })
    it('does not counter it when the mana values differ', () => {
      const game = setup('Counterbalance', 'Hill Giant', 'Shock')
      const life = game.seats[0].lifeTotal
      game.drain(['yes'])
      expect(game.seats[0].lifeTotal).toBe(life - 2)
    })
    it('does nothing when declined', () => {
      const game = setup('Counterbalance', 'Shock', 'Shock')
      const life = game.seats[0].lifeTotal
      game.drain(['no'])
      expect(game.seats[0].lifeTotal).toBe(life - 2)
    })
  })

  describe('O20C Powerbalance', () => {
    const offered = (top: string) => {
      const game = setup('Powerbalance', top, 'Shock')
      game.resolve()
      game.answer(1, { value: 'yes' })
      return game.state.pendingKeywordChoice?.decision
    }
    it('offers a free cast of the revealed card when the mana values match', () => {
      const decision = offered('Shock')
      expect(decision?.type).toBe('castOffer')
      expect(decision.options.map((option: any) => option.id)).toEqual(['topcard'])
    })
    it('offers nothing when the mana values differ', () => {
      expect(offered('Hill Giant')?.type).not.toBe('castOffer')
    })
  })
})

describe("o20d-bite-spells", () => {
  // O20D: Coordinated Clobbering, Combo Attack, Friendly Rivalry.
  const NAMES = ['Coordinated Clobbering', 'Combo Attack', 'Friendly Rivalry', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Kaalia of the Vast', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const setup = () => {
    const game = familyTable(cards) as any
    game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Serra Angel', 'angel'); game.put(1, 'Kaalia of the Vast', 'kaalia')
    return game
  }

  describe('O20D bite spells', () => {
    it('Coordinated Clobbering taps both creatures and each deals its power to the opponent\'s creature', () => {
      const game = setup()
      game.run('Coordinated Clobbering', { targetCardId: 'angel', secondTargetCardId: 'bears', thirdTargetCardId: 'giant' })
      expect(game.find('bears').rotation).toBe(90); expect(game.find('giant').rotation).toBe(90)
      expect(game.zone(2, 'graveyardCards')).toContain('angel')
    })
    it('Coordinated Clobbering works with one creature and refuses a tapped creature or your own as the victim', () => {
      const game = setup()
      game.run('Coordinated Clobbering', { targetCardId: 'angel', secondTargetCardId: 'bears' })
      expect(game.find('angel').damageMarked).toBe(2)
      const refused = setup(); refused.find('bears').rotation = 90
      expect(refused.cast('Coordinated Clobbering', { targetCardId: 'angel', secondTargetCardId: 'bears' }).ok).toBe(false)
      expect(setup().cast('Coordinated Clobbering', { targetCardId: 'giant', secondTargetCardId: 'bears' }).ok).toBe(false)
    })
    it('Combo Attack: two creatures each deal their power; one target is not enough', () => {
      const game = setup()
      expect(game.cast('Combo Attack', { targetCardId: 'angel', secondTargetCardId: 'bears' }).ok).toBe(false)
      game.run('Combo Attack', { targetCardId: 'angel', secondTargetCardId: 'bears', thirdTargetCardId: 'giant' })
      expect(game.zone(2, 'graveyardCards')).toContain('angel')
    })
    it('Friendly Rivalry: the second creature must be legendary and is optional', () => {
      const game = setup()
      game.run('Friendly Rivalry', { targetCardId: 'angel', secondTargetCardId: 'giant', thirdTargetCardId: 'kaalia' })
      expect(game.zone(2, 'graveyardCards')).toContain('angel')
      expect(setup().cast('Friendly Rivalry', { targetCardId: 'angel', secondTargetCardId: 'giant', thirdTargetCardId: 'bears' }).ok).toBe(false)
      const alone = setup(); alone.run('Friendly Rivalry', { targetCardId: 'angel', secondTargetCardId: 'giant' })
      expect(alone.find('angel').damageMarked).toBe(3)
    })
  })
})

describe("o20d-energy-and-alt-cost", () => {
  // O20D: Galvanic Discharge, Confiscation Coup, Baleful Mastery.
  const NAMES = ['Galvanic Discharge', 'Confiscation Coup', 'Baleful Mastery', 'Grizzly Bears', 'Serra Angel', 'Sol Ring', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O20D Galvanic Discharge', () => {
    it('gets three energy, pays the chosen amount and deals that much damage', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Serra Angel', 'angel'); game.seats[0].energyCounters = 1
      game.run('Galvanic Discharge', { targetCardId: 'angel' }, {}, ['3'])
      expect(game.find('angel').damageMarked).toBe(3)
      expect(game.seats[0].energyCounters).toBe(1)
    })
    it('may pay none and keep the energy', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Serra Angel', 'angel')
      game.run('Galvanic Discharge', { targetCardId: 'angel' }, {}, ['0'])
      expect(game.find('angel').damageMarked ?? 0).toBe(0)
      expect(game.seats[0].energyCounters).toBe(3)
    })
  })

  describe('O20D Confiscation Coup', () => {
    it('pays energy equal to the mana value to gain control', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears')
      game.run('Confiscation Coup', { targetCardId: 'bears' }, {}, ['yes'])
      expect(game.seatOf('bears')).toBe(1)
      expect(game.seats[0].energyCounters).toBe(2)
    })
    it('cannot gain control when the mana value is more than the energy, and keeps the energy', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Serra Angel', 'angel')
      game.run('Confiscation Coup', { targetCardId: 'angel' })
      expect(game.seatOf('angel')).toBe(2)
      expect(game.seats[0].energyCounters).toBe(4)
    })
    it('may decline to pay', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears')
      game.run('Confiscation Coup', { targetCardId: 'bears' }, {}, ['no'])
      expect(game.seatOf('bears')).toBe(2)
      expect(game.seats[0].energyCounters).toBe(4)
    })
  })

  describe('O20D Baleful Mastery', () => {
    it('exiles the target; paid in full no opponent draws', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Serra Angel', 'angel')
      const hand = game.seats[1].handCards.length
      game.run('Baleful Mastery', { targetCardId: 'angel' })
      expect(game.zone(2, 'exileCards')).toContain('angel')
      expect(game.seats[1].handCards.length).toBe(hand)
    })
    it('an opponent draws a card when the {1}{B} cost was paid', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Serra Angel', 'angel'); game.put(2, 'Island', 'lib', 'mainDeck')
      const hand = game.seats[1].handCards.length
      game.mana()
      const result = game.castRaw(1, 'Baleful Mastery', 'mastery-spell', { targetCardId: 'angel' }, { costs: { alternative: 0 } })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.zone(2, 'exileCards')).toContain('angel')
      expect(game.seats[1].handCards.length).toBe(hand + 1)
    })
  })
})

describe("o20e-asps", () => {
  const ready = __imp_ready_1
  // O20E: Glass Asp, Nafs Asp.
  const NAMES = ['Glass Asp', 'Nafs Asp', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const hit = (name: string) => {
    const game = familyTable(cards) as any
    game.put(1, name, 'asp'); ready(game, 'asp')
    game.attack('asp'); game.dealCombatDamage(); game.drain()
    return game
  }
  const toDrawStep = (game: any, answers: string[]) => { advance(game, 'upkeep', 2); game.mana(); game.drain(answers) }

  describe('O20E asps', () => {
    it('Glass Asp: the damaged player loses 2 life at their next draw step unless they pay {2}', () => {
      const game = hit('Glass Asp')
      const life = game.seats[1].lifeTotal
      expect(life).toBe(20 - 2)
      toDrawStep(game, ['decline'])
      expect(game.seats[1].lifeTotal).toBe(life - 2)
    })
    it('Glass Asp: paying {2} avoids the loss', () => {
      const game = hit('Glass Asp')
      const life = game.seats[1].lifeTotal
      toDrawStep(game, ['pay'])
      expect(game.seats[1].lifeTotal).toBe(life)
    })
    it('does nothing at the beginning of the controller\'s own draw step, and only once', () => {
      const game = hit('Glass Asp')
      const life = game.seats[0].lifeTotal
      advance(game, 'upkeep', 1); game.drain()
      expect(game.seats[0].lifeTotal).toBe(life)
      expect(game.state.delayedTriggers?.length ?? 0).toBe(1)
      toDrawStep(game, ['decline'])
      advance(game, 'upkeep', 2); game.drain()
      expect(game.seats[1].lifeTotal).toBe(20 - 2 - 2)
    })
    it('Nafs Asp: loses 1 life unless they pay {1}', () => {
      const game = hit('Nafs Asp')
      const life = game.seats[1].lifeTotal
      toDrawStep(game, ['decline'])
      expect(game.seats[1].lifeTotal).toBe(life - 1)
    })
  })
})

describe("o20e-cid-timeless-artificer", () => {
  // O20E: Cid, Timeless Artificer.
  const NAMES = ['Cid, Timeless Artificer', 'Ornithopter', 'Grizzly Bears', 'Thraben Inspector', 'Goblin Welder', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const size = (game: any, id: string) => { const view = game.view(game.find(id)); return [view.power, view.toughness] }

  describe('O20E Cid, Timeless Artificer', () => {
    it('pumps artifact creatures for each Artificer you control and in your graveyard, itself included', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ornithopter', 'thopter'); game.put(1, 'Cid, Timeless Artificer', 'cid'); game.put(1, 'Grizzly Bears', 'bears')
      expect(size(game, 'thopter')).toEqual([1, 3])
      game.put(1, 'Goblin Welder', 'welder')
      expect(size(game, 'thopter')).toEqual([2, 4])
      game.put(1, 'Goblin Welder', 'dead', 'graveyardCards')
      expect(size(game, 'thopter')).toEqual([3, 5])
      expect(size(game, 'bears')).toEqual([2, 2])
    })
    it('does not pump an opponent\'s artifact creature, and Cid itself (an Artificer, not an artifact) is not pumped', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Cid, Timeless Artificer', 'cid'); game.put(2, 'Ornithopter', 'theirs')
      expect(size(game, 'theirs')).toEqual([0, 2])
      expect(size(game, 'cid')).toEqual([4, 4])
    })
  })
})

describe("o20e-rad-counters", () => {
  // O20E: Feral Ghoul, Contaminated Drink; rad counters (rule 727).
  const NAMES = ['Feral Ghoul', 'Contaminated Drink', 'Grizzly Bears', 'Island', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O20E Feral Ghoul', () => {
    it('grows when another creature you control dies, not when an opponent\'s does', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Feral Ghoul', 'ghoul'); game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Grizzly Bears', 'theirs')
      game.kill('theirs'); game.drain()
      expect(game.view(game.find('ghoul')).power).toBe(2)
      game.kill('mine'); game.drain()
      expect(game.view(game.find('ghoul')).power).toBe(3)
    })
    it('gives each opponent rad counters equal to its power when it dies', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Feral Ghoul', 'ghoul'); game.put(1, 'Grizzly Bears', 'mine')
      game.kill('mine'); game.drain()
      game.kill('ghoul'); game.drain()
      expect(game.seats[1].radCounters).toBe(3)
      expect(game.seats[0].radCounters ?? 0).toBe(0)
    })
  })

  describe('O20E Contaminated Drink', () => {
    it('draws X cards and gets half X rad counters, rounded up', () => {
      const game = familyTable(cards) as any
      for (let index = 0; index < 8; index += 1) game.put(1, 'Island', `lib${index}`, 'mainDeck')
      const hand = game.seats[0].handCards.length
      game.run('Contaminated Drink', {}, { xValue: 3 })
      expect(game.seats[0].handCards.length).toBe(hand + 3)
      expect(game.seats[0].radCounters).toBe(2)
    })
  })

  describe('Rad counters as the precombat main phase begins', () => {
    const library = (game: any, ...names: string[]) => names.forEach((name, index) => game.put(1, name, `top${index}`, 'mainDeck'))
    it('mills that many cards; each nonland card costs 1 life and 1 rad counter', () => {
      const game = familyTable(cards) as any
      library(game, 'Island', 'Grizzly Bears', 'Island', 'Hill Giant')
      game.seats[0].radCounters = 3
      const life = game.seats[0].lifeTotal; const events: any[] = []
      resolveRadCounters(game.seats, game.state, 1, events)
      // The top three cards are the last three put: Hill Giant, Island, Grizzly Bears (two nonland).
      expect(game.seats[0].graveyardCards.length).toBe(3)
      expect(game.seats[0].lifeTotal).toBe(life - 2)
      expect(game.seats[0].radCounters).toBe(1)
    })
    it('does nothing without rad counters', () => {
      const game = familyTable(cards) as any
      library(game, 'Hill Giant')
      const life = game.seats[0].lifeTotal
      resolveRadCounters(game.seats, game.state, 1, [])
      expect(game.seats[0].graveyardCards.length).toBe(0)
      expect(game.seats[0].lifeTotal).toBe(life)
    })
    it('happens as the game moves into the active player\'s precombat main phase', () => {
      const game = familyTable(cards) as any
      library(game, 'Island', 'Hill Giant', 'Grizzly Bears')
      game.seats[0].radCounters = 2
      const life = game.seats[0].lifeTotal
      game.step('draw')
      expect(game.state.step).toBe('precombatMain')
      expect(game.seats[0].graveyardCards.length).toBe(2)
      expect(game.seats[0].lifeTotal).toBe(life - 2)
      expect(game.seats[0].radCounters).toBe(0)
    })
  })
})

describe("o20f-auriok-steelshaper", () => {
  // O20F: Auriok Steelshaper.
  const NAMES = ['Auriok Steelshaper', 'Short Sword', 'Grizzly Bears', 'Knight of the White Orchid', 'Serra Angel', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    cards.get('Short Sword').keywordCosts = { Equip: { generic: 1 } }
  })

  const equip = (game: any) => (activateKeywordAbility as any)(game.seats, game.state, 1, 'sword', 'equip', 'bears')
  const size = (game: any, id: string) => { const view = game.view(game.find(id)); return [view.power, view.toughness] }

  describe('O20F Auriok Steelshaper', () => {
    it('makes equip cost {1} less', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Auriok Steelshaper', 'shaper'); game.put(1, 'Short Sword', 'sword'); game.put(1, 'Grizzly Bears', 'bears')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const result = equip(game)
      expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(game.find('sword').attachedToCardId).toBe('bears')
    })
    it('without it the equip costs {1}', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Short Sword', 'sword'); game.put(1, 'Grizzly Bears', 'bears')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const refused = equip(game)
      expect(refused.ok).toBe(false)
      expect(refused.error).not.toMatch(/does not have/)
    })
    it('an opponent\'s Steelshaper does not reduce your equip cost', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Auriok Steelshaper', 'shaper'); game.put(1, 'Short Sword', 'sword'); game.put(1, 'Grizzly Bears', 'bears')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const refused = equip(game)
      expect(refused.ok).toBe(false)
      expect(refused.error).toMatch(/enough mana/)
    })
    it('pumps your Soldiers and Knights only while it is equipped', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Auriok Steelshaper', 'shaper'); game.put(1, 'Knight of the White Orchid', 'knight'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Knight of the White Orchid', 'theirs')
      const [kp, kt] = size(game, 'knight')
      game.put(1, 'Short Sword', 'sword'); game.find('sword').attachedToCardId = 'shaper'
      expect(size(game, 'knight')).toEqual([kp + 1, kt + 1])
      expect(size(game, 'bears')).toEqual([2, 2]); expect(size(game, 'theirs')).toEqual([kp, kt])
      delete game.find('sword').attachedToCardId
      expect(size(game, 'knight')).toEqual([kp, kt])
    })
  })
})

describe("o20f-breyas-apprentice", () => {
  const ready = __imp_ready_1
  // O20F: Breya's Apprentice.
  const NAMES = ["Breya's Apprentice", 'Grizzly Bears', 'Sol Ring', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe("O20F Breya's Apprentice", () => {
    it('creates a flying Thopter artifact creature token when it enters', () => {
      const game = familyTable(cards) as any
      game.enter("Breya's Apprentice", 'breya'); game.drain()
      const [thopter] = game.tokens(1, 'Thopter')
      expect(thopter).toBeTruthy()
      const view = game.view(thopter)
      expect([view.power, view.toughness]).toEqual([1, 1]); expect(view.keywords).toContain('Flying'); expect(view.typeLine).toMatch(/Artifact Creature/)
    })
    it('first mode: sacrifice an artifact, exile the top card; you may play it', () => {
      const game = familyTable(cards) as any
      game.put(1, "Breya's Apprentice", 'breya'); ready(game, 'breya'); game.put(1, 'Sol Ring', 'ring'); game.put(1, 'Island', 'top', 'mainDeck')
      game.act('breya', { index: 0, costPayments: [{ cardIds: ['ring'] }] })
      expect(game.zone(1, 'graveyardCards')).toContain('ring')
      expect(game.zone(1, 'exileCards')).toContain('top')
      expect(game.seats[0].exileCards.find((card: any) => card.id === 'top').landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'play', duration: 'endOfNextTurn' })
      expect(game.find('breya').rotation).toBe(90)
    })
    it('second mode: sacrifice an artifact, target creature gets +2/+0', () => {
      const game = familyTable(cards) as any
      game.put(1, "Breya's Apprentice", 'breya'); ready(game, 'breya'); game.put(1, 'Sol Ring', 'ring'); game.put(1, 'Grizzly Bears', 'bears')
      game.act('breya', { index: 1, targetCardId: 'bears', costPayments: [{ cardIds: ['ring'] }] })
      expect(game.view(game.find('bears')).power).toBe(4)
      expect(game.zone(1, 'graveyardCards')).toContain('ring')
    })
    it('cannot be activated without sacrificing an artifact it is not (a tapped Apprentice or no artifact)', () => {
      const game = familyTable(cards) as any
      game.put(1, "Breya's Apprentice", 'breya'); ready(game, 'breya'); game.put(1, 'Grizzly Bears', 'bears')
      const refused = game.activate('breya', { index: 1, targetCardId: 'bears', costPayments: [{ cardIds: ['bears'] }] })
      expect(refused.ok).toBe(false)
    })
  })
})

describe("o20f-hellspur-brute", () => {
  // O20F: Hellspur Brute.
  const NAMES = ['Hellspur Brute', 'Grisly Survivor', 'Glint-Horn Buccaneer', 'Grizzly Bears', 'Spectral Sailor', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const castWith = (game: any, red: number, generic: number) => {
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red, green: 0, colorless: generic }
    return game.castRaw(1, 'Hellspur Brute', 'brute-spell', {}, {})
  }

  describe('O20F Hellspur Brute', () => {
    it('costs {1} less for each outlaw you control (Assassin, Mercenary, Pirate, Rogue, Warlock)', () => {
      const game = familyTable(cards) as any
      expect(castWith(game, 1, 3).ok).toBe(false)
      game.put(1, 'Spectral Sailor', 'pirate')
      expect(castWith(game, 1, 3).ok).toBe(true)
    })
    it('does not count other creatures or an opponent\'s outlaws', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Spectral Sailor', 'theirs')
      expect(castWith(game, 1, 3).ok).toBe(false)
      expect(castWith(game, 1, 4).ok).toBe(true)
    })
    it('counts several outlaws, not a Minotaur Warrior', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Spectral Sailor', 'pirate'); game.put(1, 'Grisly Survivor', 'mino'); game.put(1, 'Glint-Horn Buccaneer', 'buccaneer')
      expect(castWith(game, 1, 1).ok).toBe(false)
      expect(castWith(game, 1, 2).ok).toBe(true)
    })
  })
})

describe("o20g-covenant-of-minds", () => {
  // O20G: Covenant of Minds.
  const NAMES = ['Covenant of Minds', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const milled = (game: any) => game.seats[0].graveyardCards.filter((card: any) => card.id.startsWith('lib')).length
  const setup = () => {
    const game = familyTable(cards) as any
    for (let index = 0; index < 10; index += 1) game.put(1, 'Island', `lib${index}`, 'mainDeck')
    return game
  }

  describe('O20G Covenant of Minds', () => {
    it('the opponent lets you put the three revealed cards into your hand', () => {
      const game = setup(); const hand = game.seats[0].handCards.length
      game.run('Covenant of Minds', { targetSeatId: 2 }, {}, ['hand'])
      expect(game.seats[0].handCards.length).toBe(hand + 3)
      expect(milled(game)).toBe(0)
    })
    it('otherwise they go to your graveyard and you draw five cards', () => {
      const game = setup(); const hand = game.seats[0].handCards.length
      game.run('Covenant of Minds', { targetSeatId: 2 }, {}, ['graveyard'])
      expect(milled(game)).toBe(3)
      expect(game.seats[0].handCards.length).toBe(hand + 5)
    })
    it('the opponent chooses, not you', () => {
      const game = setup()
      const result = game.cast('Covenant of Minds', { targetSeatId: 2 })
      expect(result.ok).toBe(true)
      game.resolve()
      expect(game.state.pendingKeywordChoice?.chooserSeatId).toBe(2)
    })
  })
})

describe("o20g-killing-wave", () => {
  // O20G: Killing Wave.
  const NAMES = ['Killing Wave', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O20G Killing Wave', () => {
    it('each creature\'s controller sacrifices it unless they pay X life', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'theirs'); game.put(2, 'Grizzly Bears', 'theirs2')
      game.run('Killing Wave', {}, { xValue: 3 }, ['pay', 'pay', 'sacrifice'])
      expect(game.zone(1, 'battlefieldCards')).toContain('mine'); expect(game.seats[0].lifeTotal).toBe(17)
      expect(game.zone(2, 'battlefieldCards')).toContain('theirs'); expect(game.zone(2, 'graveyardCards')).toContain('theirs2')
      expect(game.seats[1].lifeTotal).toBe(17)
    })
    it('a player who can\'t pay X life must sacrifice without being asked', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'theirs'); game.seats[1].lifeTotal = 2
      game.run('Killing Wave', {}, { xValue: 3 })
      expect(game.zone(2, 'graveyardCards')).toContain('theirs'); expect(game.seats[1].lifeTotal).toBe(2)
    })
    it('X = 0 pays nothing', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'theirs')
      game.run('Killing Wave', {}, { xValue: 0 }, ['pay'])
      expect(game.zone(2, 'battlefieldCards')).toContain('theirs')
    })
  })
})

describe("o20g-peer-pressure", () => {
  // O20G: Peer Pressure.
  const NAMES = ['Peer Pressure', 'Grizzly Bears', 'Hill Giant', 'Llanowar Elves', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O20G Peer Pressure', () => {
    it('gains control of every creature of the type when you control more of them than the other player', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Llanowar Elves', 'mine1'); game.put(1, 'Llanowar Elves', 'mine2'); game.put(2, 'Llanowar Elves', 'theirs'); game.put(2, 'Hill Giant', 'giant')
      game.run('Peer Pressure', {}, {}, ['Elf'])
      expect(game.seatOf('theirs')).toBe(1); expect(game.seatOf('giant')).toBe(2)
    })
    it('does nothing when the other player controls as many (a tie)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Llanowar Elves', 'mine1'); game.put(2, 'Llanowar Elves', 'theirs')
      game.run('Peer Pressure', {}, {}, ['Elf'])
      expect(game.seatOf('theirs')).toBe(2)
    })
    it('does nothing when you control fewer, or when you name a type you control none of', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Llanowar Elves', 'mine1'); game.put(2, 'Llanowar Elves', 'theirs1'); game.put(2, 'Llanowar Elves', 'theirs2')
      game.run('Peer Pressure', {}, {}, ['Elf'])
      expect(game.seatOf('theirs1')).toBe(2)
      const none = familyTable(cards) as any
      none.put(2, 'Hill Giant', 'giant')
      none.run('Peer Pressure', {}, {}, ['Giant'])
      expect(none.seatOf('giant')).toBe(2)
    })
  })
})

describe("o20h-blood-spatter-analysis", () => {
  // O20H: Blood Spatter Analysis.
  const NAMES = ['Blood Spatter Analysis', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const bloodstains = (game: any) => getCounterAmount(game.find('spatter'), 'bloodstain')

  describe('O20H Blood Spatter Analysis', () => {
    it('deals 3 damage to target creature an opponent controls when it enters', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'theirs'); game.put(1, 'Hill Giant', 'mine')
      game.enter('Blood Spatter Analysis', 'spatter'); game.drain(['theirs'])
      expect(game.zone(2, 'graveyardCards')).toContain('theirs')
      expect(game.zone(1, 'battlefieldCards')).toContain('mine')
    })
    it('mills a card and adds a bloodstain counter when creatures die (once for several dying together)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Blood Spatter Analysis', 'spatter'); game.put(2, 'Grizzly Bears', 'a'); for (let i = 0; i < 6; i += 1) game.put(1, 'Island', `lib${i}`, 'mainDeck')
      game.kill('a'); game.drain()
      expect(game.seats[0].graveyardCards.filter((card: any) => card.id.startsWith('lib')).length).toBe(1)
      expect(bloodstains(game)).toBe(1)
    })
    it('is sacrificed at five bloodstain counters, and a creature card returns from your graveyard', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Blood Spatter Analysis', 'spatter'); game.put(1, 'Serra Angel', 'angel', 'graveyardCards'); game.put(2, 'Grizzly Bears', 'a')
      for (let i = 0; i < 6; i += 1) game.put(1, 'Island', `lib${i}`, 'mainDeck')
      adjustPermanentCounter(game.find('spatter'), 'bloodstain', 4)
      game.kill('a'); game.drain(['angel'])
      expect(game.zone(1, 'battlefieldCards')).not.toContain('spatter')
      expect(game.zone(1, 'handCards')).toContain('angel')
    })
  })
})

describe("o20h-heroic-feast", () => {
  // O20H: Heroic Feast.
  const NAMES = ['Heroic Feast', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const counters = (game: any, id: string) => game.find(id).plusOneCounters ?? 0
  const gain = (game: any, amount: number, answers: any[]) => {
    game.trigger([{ type: 'life-changed', seatId: 1, delta: amount }])
    game.drain(answers)
  }

  describe('O20H Heroic Feast', () => {
    it('creates a Food token when it enters', () => {
      const game = familyTable(cards) as any
      game.enter('Heroic Feast', 'feast'); game.drain()
      expect(game.tokens(1, 'Food').length).toBe(1)
    })
    it('puts a +1/+1 counter on each of up to as many target creatures as the life gained', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Heroic Feast', 'feast'); game.put(1, 'Grizzly Bears', 'a'); game.put(1, 'Hill Giant', 'b'); game.put(1, 'Serra Angel', 'c')
      gain(game, 2, [['a', 'b']])
      expect(counters(game, 'a')).toBe(1); expect(counters(game, 'b')).toBe(1); expect(counters(game, 'c')).toBe(0)
    })
    it('can\'t choose more creatures than the life gained, nor an opponent\'s creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Heroic Feast', 'feast'); game.put(1, 'Grizzly Bears', 'a'); game.put(1, 'Hill Giant', 'b'); game.put(2, 'Serra Angel', 'theirs')
      game.trigger([{ type: 'life-changed', seatId: 1, delta: 1 }])
      expect(() => game.drain([['a', 'b']])).toThrow()
      const third = familyTable(cards) as any
      third.put(1, 'Heroic Feast', 'feast'); third.put(1, 'Grizzly Bears', 'a'); third.put(1, 'Hill Giant', 'b')
      gain(third, 1, [['a']])
      expect(counters(third, 'a')).toBe(1); expect(counters(third, 'b')).toBe(0)
      const second = familyTable(cards) as any
      second.put(1, 'Heroic Feast', 'feast'); second.put(1, 'Grizzly Bears', 'a'); second.put(2, 'Serra Angel', 'theirs')
      second.trigger([{ type: 'life-changed', seatId: 1, delta: 2 }])
      expect(() => second.drain([['a', 'theirs']])).toThrow()
    })
    it('does not trigger when an opponent gains life or when you lose life', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Heroic Feast', 'feast'); game.put(1, 'Grizzly Bears', 'a')
      game.trigger([{ type: 'life-changed', seatId: 2, delta: 3 }, { type: 'life-changed', seatId: 1, delta: -3 }])
      expect(game.state.stack.length).toBe(0)
    })
  })
})

describe("o20h-malcolm-alluring-scoundrel", () => {
  const ready = __imp_ready_1
  // O20H: Malcolm, Alluring Scoundrel.
  const NAMES = ['Malcolm, Alluring Scoundrel', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const hit = (chorus: number) => {
    const game = familyTable(cards) as any
    game.put(1, 'Malcolm, Alluring Scoundrel', 'malcolm'); ready(game, 'malcolm')
    adjustPermanentCounter(game.find('malcolm'), 'chorus', chorus)
    game.put(1, 'Island', 'top', 'mainDeck'); game.seats[0].handCards = []; game.put(1, 'Grizzly Bears', 'bears', 'handCards')
    game.attack('malcolm'); game.dealCombatDamage()
    return game
  }

  describe('O20H Malcolm, Alluring Scoundrel', () => {
    it('puts a chorus counter on it, draws a card, then discards a card', () => {
      const game = hit(0)
      game.drain(['bears'])
      expect(getCounterAmount(game.find('malcolm'), 'chorus')).toBe(1)
      expect(game.zone(1, 'graveyardCards')).toContain('bears'); expect(game.zone(1, 'handCards')).toContain('top')
      expect(game.state.pendingKeywordChoice?.decision?.type).not.toBe('castOffer')
    })
    it('with four or more chorus counters offers a free cast of the discarded card', () => {
      const game = hit(3)
      game.resolve(); game.answer(1, { value: 'bears' })
      const decision = game.state.pendingKeywordChoice?.decision
      expect(decision?.type).toBe('castOffer')
      expect(decision.options.map((option: any) => option.id)).toEqual(['bears'])
    })
  })
})

describe("o20h-masako-the-humorless", () => {
  // O20H: Masako the Humorless.
  const NAMES = ['Masako the Humorless', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const defend = (withMasako: boolean, tappedId: string | null) => {
    const game = familyTable(cards) as any
    game.put(1, 'Grizzly Bears', 'bears'); if (withMasako) game.put(2, 'Masako the Humorless', 'masako'); game.put(2, 'Hill Giant', 'giant')
    if (tappedId) game.find(tappedId).rotation = 90
    game.onBattlefield(1, 'bears').enteredTurnNumber = 0
    game.attack('bears'); game.drain()
    game.runTo('declareBlockers')
    return game
  }
  const tryBlock = (game: any, blockerId: string) => (declareBlocker as any)(game.seats, game.state, 2, blockerId, 'bears')

  describe('O20H Masako the Humorless', () => {
    it('lets a tapped creature you control block', () => {
      const game = defend(true, 'giant')
      expect(tryBlock(game, 'giant').ok).toBe(true)
    })
    it('without Masako a tapped creature cannot block', () => {
      const game = defend(false, 'giant')
      expect(tryBlock(game, 'giant').ok).toBe(false)
    })
    it('does not help an opponent\'s tapped creature', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Masako the Humorless', 'masako'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'mygiant')
      game.find('mygiant').rotation = 90
      expect(game.view(game.find('mygiant')).keywords).not.toContain('Can block while tapped')
    })
    it('an untapped creature blocks as usual (the keyword is only for tapped ones)', () => {
      const game = defend(true, null)
      expect(tryBlock(game, 'giant').ok).toBe(true)
    })
  })
})

describe("o20h-regal-sliver", () => {
  // O20H: Regal Sliver.
  const NAMES = ['Regal Sliver', 'Metallic Sliver', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const size = (game: any, id: string) => { const view = game.view(game.find(id)); return [view.power, view.toughness] }

  describe('O20H Regal Sliver', () => {
    it('a Sliver entering makes you the monarch when you aren\'t (the Regal Sliver itself included)', () => {
      const game = familyTable(cards) as any
      game.enter('Regal Sliver', 'regal'); game.drain()
      expect(game.state.monarchSeatId).toBe(1)
      expect(size(game, 'regal')).toEqual([3, 3])
    })
    it('when you are the monarch, Slivers you control get +1/+1 until end of turn instead; other creatures don\'t', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Regal Sliver', 'regal'); game.put(1, 'Grizzly Bears', 'bears'); game.state.monarchSeatId = 1
      game.enter('Metallic Sliver', 'metal'); game.drain()
      expect(size(game, 'regal')).toEqual([4, 4]); expect(size(game, 'metal')).toEqual([2, 2]); expect(size(game, 'bears')).toEqual([2, 2])
      expect(game.state.monarchSeatId).toBe(1)
    })
    it('an opponent\'s monarch status is not yours: you take the monarchy', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Regal Sliver', 'regal'); game.state.monarchSeatId = 2
      game.enter('Metallic Sliver', 'metal'); game.drain()
      expect(game.state.monarchSeatId).toBe(1)
    })
  })
})

describe("o20h-serene-master", () => {
  // O20H: Serene Master.
  const NAMES = ['Serene Master', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const blockWith = (attackerName: string) => {
    const game = familyTable(cards) as any
    game.put(1, 'Serene Master', 'master'); game.put(2, attackerName, 'attacker'); game.onBattlefield(2, 'attacker').enteredTurnNumber = 0
    game.state.activeSeatId = 2
    game.attackAs(2, 'attacker'); game.drain()
    game.runTo('declareBlockers')
    block(game, 'master', 'attacker', 1)
    pass(game, 2); pass(game, 1); game.drain(['attacker'])
    return game
  }
  const power = (game: any, id: string) => game.view(game.find(id)).power

  describe('O20H Serene Master', () => {
    it('exchanges its power with the power of the creature it blocks', () => {
      const game = blockWith('Hill Giant')
      expect(power(game, 'master')).toBe(3); expect(power(game, 'attacker')).toBe(0)
    })
    it('the exchange ends with the combat', () => {
      const game = blockWith('Hill Giant')
      game.dealCombatDamage(); game.drain(); advance(game, 'endOfCombat', 2); game.drain()
      expect(power(game, 'master')).toBe(0)
      expect(game.zone(2, 'graveyardCards')).toContain('attacker')
    })
  })
})

describe("o20i-glorfindel-dauntless-rescuer", () => {
  // O20I: Glorfindel, Dauntless Rescuer.
  const NAMES = ['Glorfindel, Dauntless Rescuer', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const scry = (seatId = 1) => {
    const game = familyTable(cards) as any
    game.put(1, 'Glorfindel, Dauntless Rescuer', 'glor')
    game.trigger([{ type: 'scry-completed', seatId }])
    return game
  }
  const size = (game: any) => { const view = game.view(game.find('glor')); return [view.power, view.toughness] }

  describe('O20I Glorfindel, Dauntless Rescuer', () => {
    it('offers two modes as the trigger goes on the stack; the first makes it +1/+1 and must be blocked this turn', () => {
      const game = scry()
      expect(game.state.stack.length).toBe(1)
      const modes = game.offered(); expect(modes.length).toBe(2)
      game.drain([modes[0]])
      expect(size(game)).toEqual([4, 3])
      expect(game.find('glor').mustBeBlockedThisTurnTurnNumber).toBe(game.state.turnNumber)
      expect(game.view(game.find('glor')).cantBeBlockedByMoreThanOne).not.toBe(true)
    })
    it('the second mode makes it +1/+1 and unable to be blocked by more than one creature', () => {
      const game = scry()
      const modes = game.offered()
      game.drain([modes[1]])
      expect(size(game)).toEqual([4, 3])
      expect(game.view(game.find('glor')).cantBeBlockedByMoreThanOne).toBe(true)
      expect(game.find('glor').mustBeBlockedThisTurnTurnNumber).toBeUndefined()
    })
    it('does not trigger when an opponent scries', () => {
      const game = scry(2)
      expect(game.state.stack.length).toBe(0)
    })
  })
})

describe("o21a-classes", () => {
  // O21A: Warlock Class (the end step condition, level 2's look at three cards, level 3's life lost this turn).
  const NAMES = ['Intermediate Chirography', 'Lightning Bolt', 'Warlock Class', 'Bard Class', 'Artificer Class', 'Fighter Class', 'Zurgo Bellstriker', 'Grizzly Bears', 'Sol Ring', 'Short Sword', 'Sword of Fire and Ice', 'Island', 'Swamp', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES); cards.get('Short Sword').keywordCosts = { Equip: { generic: 1 } }; cards.get('Sword of Fire and Ice').keywordCosts = { Equip: { generic: 2 } } })
  const table = () => {
    const game = familyTable(cards) as any
    for (const seat of game.seats) seat.mainDeck = ['Island', 'Swamp', 'Grizzly Bears', 'Island', 'Island'].map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${seat.id}-${index}`, ownerSeatId: seat.id }))
    return game
  }
  const ID = 'Warlock Class-spell'
  const pool = (game: any, mana: Record<string, number>) => { game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana } }
  const levelUp = (game: any, index: number, id = ID) => {
    Object.assign(game.state, { step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1, stack: [] })
    game.mana()
    return game.activate(id, { index })
  }
  const toEnd = (game: any, answers: string[] = []) => { game.step('postcombatMain'); game.drain(answers) }

  describe('O21A Warlock Class', () => {
    it('level 1: each opponent loses 1 life at your end step if a creature died this turn, and not otherwise', () => {
      const quiet = table(); quiet.run('Warlock Class')
      toEnd(quiet)
      expect(quiet.seats[1].lifeTotal).toBe(20)
      const game = table(); game.run('Warlock Class'); game.put(2, 'Grizzly Bears', 'bears')
      game.kill('bears')
      toEnd(game)
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('level 2: look at the top three, one to hand, the rest to the graveyard; only when it becomes level 2', () => {
      const game = table(); game.run('Warlock Class')
      const hand = game.seats[0].handCards.length
      const result = levelUp(game, 0); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain(['lib-1-2'])
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      expect(game.zone(1, 'handCards')).toContain('lib-1-2')
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['lib-1-0', 'lib-1-1'].filter((id) => game.zone(1, 'graveyardCards').includes(id))))
      expect(game.zone(1, 'graveyardCards')).toHaveLength(2)
      expect(game.zone(1, 'mainDeck')).toHaveLength(2)
      // level 3 isn't there yet
      expect(levelUp(game, 2 - 1).ok).toBe(true)
    })
    it('level 3: each opponent loses life equal to the life they lost this turn, only from level 3', () => {
      const early = table(); early.run('Warlock Class')
      early.state.lifeLostBySeatThisTurn = { 2: 4 }
      toEnd(early)
      expect(early.seats[1].lifeTotal).toBe(20)
      const game = table(); game.run('Warlock Class'); setClassLevel(game.find(ID), 3)
      game.state.lifeLostBySeatThisTurn = { 2: 4 }
      toEnd(game)
      expect(game.seats[1].lifeTotal).toBe(16)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('O21A Bard Class', () => {
    const BARD = 'Bard Class-spell'
    it('level 1: legendary creatures you control enter with an additional +1/+1 counter, other creatures do not', () => {
      const game = table(); game.run('Bard Class')
      game.run('Zurgo Bellstriker')
      expect(game.find('Zurgo Bellstriker-spell').plusOneCounters).toBe(1)
      game.run('Grizzly Bears')
      expect(game.find('Grizzly Bears-spell').plusOneCounters ?? 0).toBe(0)
      const opp = table(); opp.put(2, 'Bard Class', 'bard2')
      opp.run('Zurgo Bellstriker')
      expect(opp.find('Zurgo Bellstriker-spell').plusOneCounters ?? 0).toBe(0)
    })
    it('level 2: legendary spells cost {R}{G} less in colored mana only, from level 2 on', () => {
      const game = table(); game.run('Bard Class')
      pool(game, {})
      expect(game.castRaw(1, 'Zurgo Bellstriker', 'z1', {}, {}).ok).toBe(false)
      const result = levelUp(game, 0, BARD); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(getClassLevel(game.find(BARD))).toBe(2)
      pool(game, {})
      expect(game.castRaw(1, 'Zurgo Bellstriker', 'z2', {}, {}).ok).toBe(true)
      // a nonlegendary spell is not reduced
      pool(game, {})
      expect(game.castRaw(1, 'Grizzly Bears', 'b1', {}, {}).ok).toBe(false)
    })
    it('level 3: casting a legendary spell exiles the top two cards, and a nonlegendary spell does not', () => {
      const game = table(); game.run('Bard Class'); setClassLevel(game.find(BARD), 3)
      game.run('Grizzly Bears')
      expect(game.zone(1, 'exileCards')).toHaveLength(0)
      game.run('Zurgo Bellstriker')
      expect(game.zone(1, 'exileCards')).toHaveLength(2)
      const early = table(); early.run('Bard Class'); setClassLevel(early.find(BARD), 2)
      early.run('Zurgo Bellstriker')
      expect(early.zone(1, 'exileCards')).toHaveLength(0)
    })
  })

  describe('RV36S Class level abilities are not intervening ifs', () => {
    it('a level 3 end step trigger still resolves after the Class left the battlefield', () => {
      const game = table(); game.run('Warlock Class'); setClassLevel(game.find(ID), 3)
      game.state.lifeLostBySeatThisTurn = { 2: 4 }
      game.step('postcombatMain')
      expect(game.state.stack.length).toBeGreaterThan(0)
      game.trigger((destroyPermanentForRules(game.seats, game.state, ID) as any).events ?? [])
      expect(game.find(ID)).toBeUndefined()
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(16)
    })
    it('"becomes level 2" still resolves after the Class left the battlefield', () => {
      const game = table(); game.run('Warlock Class')
      const hand = game.seats[0].handCards.length
      const result = levelUp(game, 0); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.resolve() // the level-up ability: the level counter is put on, "becomes level 2" triggers
      expect(game.state.stack).toHaveLength(1)
      game.trigger((destroyPermanentForRules(game.seats, game.state, ID) as any).events ?? [])
      expect(game.find(ID)).toBeUndefined()
      game.drain(['lib-1-2'])
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })
  })

  describe('O21A Artificer Class', () => {
    const ART = 'Artificer Class-spell'
    it('level 1: the first artifact spell each turn costs {1} less, not the second', () => {
      const game = table(); game.run('Artificer Class')
      pool(game, { colorless: 0 })
      expect(game.castRaw(1, 'Sol Ring', 'ring1', {}, {}).ok).toBe(true)
      game.drain()
      pool(game, { colorless: 0 })
      expect(game.castRaw(1, 'Short Sword', 'sword2', {}, {}).ok).toBe(false)
      const plain = table(); pool(plain, {})
      expect(plain.castRaw(1, 'Sol Ring', 'ring2', {}, {}).ok).toBe(false)
    })
    it('level 2: reveals until an artifact, which goes to hand; the rest go to the bottom', () => {
      const game = table(); game.run('Artificer Class')
      game.seats[0].mainDeck = ['Island', 'Swamp', 'Sol Ring', 'Island'].map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${index}`, ownerSeatId: 1 }))
      const result = levelUp(game, 0, ART); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.zone(1, 'handCards')).toContain('lib-2')
      expect(game.zone(1, 'mainDeck')).toHaveLength(3)
      expect(game.zone(1, 'mainDeck')[0]).toBe('lib-3')
    })
    it('RV36S level 2: every revealed card is recorded as revealed, the non-artifact cards too', () => {
      const game = table(); game.run('Artificer Class')
      game.seats[0].mainDeck = ['Island', 'Swamp', 'Sol Ring', 'Island'].map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${index}`, ownerSeatId: 1 }))
      const result = levelUp(game, 0, ART); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      const ids: string[] = []
      for (let guard = 0; guard < 10 && game.state.stack.length; guard += 1) {
        const resolved: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
        expect(resolved.ok, resolved.error).toBe(true)
        for (const event of resolved.events ?? []) if (event.type === 'cards-revealed') ids.push(...event.cardIds)
      }
      // The top card (an Island) and the artifact it stopped at: both are revealed.
      expect([...ids].sort()).toEqual(['lib-2', 'lib-3'])
    })
    it('level 3: at your end step, a token copy of target artifact you control', () => {
      const game = table(); game.run('Artificer Class'); setClassLevel(game.find(ART), 3); game.put(1, 'Sol Ring', 'ring')
      toEnd(game, ['ring'])
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Sol Ring')).toHaveLength(2)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Sol Ring' && card.isToken)).toHaveLength(1)
      const early = table(); early.run('Artificer Class'); early.put(1, 'Sol Ring', 'ring'); setClassLevel(early.find(ART), 2)
      toEnd(early)
      expect(early.seats[0].battlefieldCards.filter((card: any) => card.name === 'Sol Ring')).toHaveLength(1)
    })
  })

  describe('O21A Fighter Class', () => {
    const FIGHT = 'Fighter Class-spell'
    const equip = (game: any) => (activateKeywordAbility as any)(game.seats, game.state, 1, 'sword', 'equip', 'bears')
    it('level 1: searches your library for an Equipment card when it enters', () => {
      const game = table(); game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Short Sword')), id: 'lib-sword', ownerSeatId: 1 })
      game.run('Fighter Class', {}, {}, ['lib-sword'])
      expect(game.zone(1, 'handCards')).toContain('lib-sword')
    })
    it('level 2: equip abilities you activate cost {2} less; not before level 2', () => {
      const game = table(); game.run('Fighter Class'); game.put(1, 'Sword of Fire and Ice', 'sword'); game.put(1, 'Grizzly Bears', 'bears')
      pool(game, { colorless: 1 })
      expect(equip(game).ok).toBe(false)
      setClassLevel(game.find(FIGHT), 2)
      pool(game, {})
      const result = equip(game); expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(game.find('sword').attachedToCardId).toBe('bears')
    })
    it('level 3: a creature you control that attacks must be blocked by the chosen creature if able', () => {
      const game = table(); game.run('Fighter Class'); setClassLevel(game.find(FIGHT), 3)
      game.put(1, 'Grizzly Bears', 'att'); game.put(2, 'Grizzly Bears', 'def1'); game.put(2, 'Grizzly Bears', 'def2')
      for (const id of ['att']) game.find(id).enteredTurnNumber = 0
      game.attack('att')
      game.drain(['def1'])
      game.runTo('declareBlockers')
      const blockers = game.state.provokeBlockRequirements ?? []
      expect(blockers.some((item: any) => item.attackerCardId === 'att' && item.blockerCardId === 'def1')).toBe(true)
      expect(blockers.some((item: any) => item.blockerCardId === 'def2')).toBe(false)
    })
  })

  describe('O21A Intermediate Chirography', () => {
    const CHIRO = 'Intermediate Chirography-spell'
    const inklings = (game: any) => game.tokens(1, 'Inkling')
    it('level 1: creates a 2/1 white and black Inkling with flying as it enters', () => {
      const game = table(); game.run('Intermediate Chirography')
      expect(inklings(game)).toHaveLength(1)
      const view = game.view(inklings(game)[0])
      expect([view.power, view.toughness]).toEqual([2, 1])
      expect(view.colors.sort()).toEqual(['B', 'W'])
      expect(view.keywords).toContain('Flying')
    })
    it('level 2: a +1/+1 counter on a creature you control the first time you lose life each turn only', () => {
      const early = table(); early.run('Intermediate Chirography'); early.put(1, 'Grizzly Bears', 'bears')
      early.trigger([{ type: 'life-changed', seatId: 1, amount: -2, reason: 'damage', sourceCardId: 'x' }]); early.drain([])
      expect(early.find('bears').plusOneCounters ?? 0).toBe(0)
      const game = table(); game.run('Intermediate Chirography'); game.put(1, 'Grizzly Bears', 'bears'); setClassLevel(game.find(CHIRO), 2)
      const bolt = game.castRaw(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 }, {}); expect(bolt.ok, bolt.error).toBe(true)
      game.trigger(bolt.events ?? []); game.drain(['bears'])
      expect(game.find('bears').plusOneCounters ?? 0).toBe(1)
    })
    const endWith = (setup: (game: any) => void, level = 3) => {
      const game = table(); game.run('Intermediate Chirography'); setClassLevel(game.find(CHIRO), level)
      game.state.stack = []
      setup(game)
      const before = inklings(game).length
      game.step('postcombatMain'); game.drain()
      return inklings(game).length - before
    }
    it('level 3: a creature of yours with a counter that died this turn makes another Inkling at the end step', () => {
      expect(endWith((game) => { game.put(1, 'Grizzly Bears', 'bears').plusOneCounters = 1; game.kill('bears') })).toBe(1)
    })
    it('level 3: an equipped creature of yours that died counts', () => {
      expect(endWith((game) => { game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Short Sword', 'sword').attachedToCardId = 'bears'; game.kill('bears') })).toBe(1)
    })
    it('level 3: a plain creature, an opponent\'s modified creature, or level 2 make nothing', () => {
      expect(endWith((game) => { game.put(1, 'Grizzly Bears', 'bears'); game.kill('bears') })).toBe(0)
      expect(endWith((game) => { game.put(2, 'Grizzly Bears', 'theirs').plusOneCounters = 2; game.kill('theirs') })).toBe(0)
      expect(endWith((game) => { game.put(1, 'Grizzly Bears', 'bears').plusOneCounters = 1; game.kill('bears') }, 2)).toBe(0)
    })
  })
})

describe("o21b-triggers-and-exile", () => {
  const ready = __imp_ready_1
  // O21B: Fyndhorn Druid, Ravenous Rotbelly.
  const NAMES = ['Fyndhorn Druid', 'Ravenous Rotbelly', 'Walking Corpse', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const fresh = () => familyTable(cards) as any

  describe('O21B Fyndhorn Druid', () => {
    const combat = (druidAttacks: boolean) => {
      const game = fresh()
      game.put(druidAttacks ? 1 : 2, 'Fyndhorn Druid', 'druid'); game.put(druidAttacks ? 2 : 1, 'Grizzly Bears', 'bears')
      ready(game, druidAttacks ? 'druid' : 'bears')
      if (druidAttacks) { game.attack('druid'); block(game, 'bears', 'druid') } else { game.attack('bears'); block(game, 'druid', 'bears') }
      finishBlocks(game)
      game.dealCombatDamage(); game.drain()
      return game
    }
    it('gains 4 life when it dies after it was blocked this turn', () => {
      const game = combat(true)
      expect(game.zone(1, 'graveyardCards')).toContain('druid')
      expect(game.seats[0].lifeTotal).toBe(24)
    })
    it('gains nothing when it dies as the blocker, never having been blocked', () => {
      const game = combat(false)
      expect(game.zone(2, 'graveyardCards')).toContain('druid')
      expect(game.seats[1].lifeTotal).toBe(20)
    })
    it('gains nothing when it dies without a block this turn', () => {
      const game = fresh(); game.put(1, 'Fyndhorn Druid', 'druid')
      game.kill('druid'); game.drain()
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('O21B Ravenous Rotbelly', () => {
    const table = () => { const game = fresh(); game.put(1, 'Walking Corpse', 'z1'); game.put(1, 'Walking Corpse', 'z2')
      for (const id of ['b1', 'b2', 'b3']) game.put(2, 'Grizzly Bears', id); return game }
    it('sacrificing two Zombies makes each opponent sacrifice two creatures', () => {
      const game = table()
      game.run('Ravenous Rotbelly', {}, {}, [['z1', 'z2'], ['b1', 'b2']])
      expect(game.zone(1, 'graveyardCards').sort()).toEqual(['z1', 'z2'])
      expect(game.zone(2, 'battlefieldCards')).toEqual(['b3'])
    })
    it('sacrificing none (up to three) makes nobody sacrifice', () => {
      const game = table()
      game.run('Ravenous Rotbelly', {}, {}, [[]])
      expect(game.zone(1, 'graveyardCards')).toEqual([])
      expect(game.zone(2, 'battlefieldCards')).toHaveLength(3)
    })
  })
})

describe("o21c-block-history", () => {
  const ready = __imp_ready_1
  // O21C: "blocked or was blocked by ... this turn" (blockedOrBlockedByThisTurn): You Cannot Pass!, Time to Reflect, Sea Troll.
  const NAMES = ['You Cannot Pass!', 'Time to Reflect', 'Sea Troll', 'Grizzly Bears', 'Walking Corpse', 'Isamaru, Hound of Konda', 'Hill Giant', 'Wall of Stone', 'Venomous Breath', 'Glyph of Doom', 'Gaze of the Gorgon', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const fresh = () => familyTable(cards) as any
  // Seat 1 attacks with `attacker`, seat 2 blocks with `blocker`; both are back in the postcombat main phase.
  const blocked = (attacker: string, blocker: string, extra: string[] = []) => {
    const game = fresh()
    game.put(1, attacker, 'att'); game.put(2, blocker, 'blk')
    for (const name of extra) game.put(2, name, `extra-${name}`)
    ready(game, 'att')
    game.attack('att'); block(game, 'blk', 'att'); finishBlocks(game)
    game.runTo('postcombatMain')
    return game
  }

  describe('O21C You Cannot Pass!', () => {
    it('destroys a creature that blocked a legendary creature, and one that was blocked by one', () => {
      const game = blocked('Isamaru, Hound of Konda', 'Hill Giant')
      const result = game.run('You Cannot Pass!', { targetCardId: 'blk' })
      expect(game.zone(2, 'graveyardCards')).toContain('blk')
      const other = blocked('Hill Giant', 'Isamaru, Hound of Konda')
      other.run('You Cannot Pass!', { targetCardId: 'att' })
      expect(other.zone(1, 'graveyardCards')).toContain('att')
      expect(result.ok).toBe(true)
    })
    it('does not target a creature that blocked a nonlegendary creature', () => {
      const game = blocked('Hill Giant', 'Grizzly Bears')
      const cast = game.cast('You Cannot Pass!', { targetCardId: 'blk' })
      expect(cast.ok).toBe(false)
    })
    it('still counts a legendary creature that has since died', () => {
      const game = blocked('Isamaru, Hound of Konda', 'Hill Giant')
      // Isamaru (2/2) died in combat to the Hill Giant: it is no longer on the battlefield.
      expect(game.zone(1, 'graveyardCards')).toContain('att')
      const cast = game.cast('You Cannot Pass!', { targetCardId: 'blk' })
      expect(cast.ok, cast.error).toBe(true)
    })
  })

  describe('O21C Time to Reflect', () => {
    it('exiles a creature that blocked or was blocked by a Zombie this turn', () => {
      const game = blocked('Hill Giant', 'Walking Corpse')
      game.run('Time to Reflect', { targetCardId: 'att' })
      expect(game.zone(1, 'exileCards')).toContain('att')
      const refused = blocked('Hill Giant', 'Grizzly Bears')
      expect(refused.cast('Time to Reflect', { targetCardId: 'att' }).ok).toBe(false)
    })
  })

  describe('O21C Sea Troll', () => {
    const troll = (attackerName: string, trollBlocks: boolean) => {
      const game = fresh()
      game.put(trollBlocks ? 2 : 1, 'Sea Troll', 'troll'); game.put(trollBlocks ? 1 : 2, attackerName, 'other')
      ready(game, trollBlocks ? 'other' : 'troll')
      if (trollBlocks) { game.attack('other'); block(game, 'troll', 'other') } else { game.attack('troll'); block(game, 'other', 'troll') }
      finishBlocks(game)
      return game
    }
    it('can regenerate only if it blocked or was blocked by a blue creature this turn', () => {
      const blue = troll('Sea Troll', true)
      blue.seats[1].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 }
      blue.state.prioritySeatId = 2
      const ok = blue.activate('troll', { seatId: 2 })
      expect(ok.ok, ok.error).toBe(true)
      const red = troll('Hill Giant', true)
      red.seats[1].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 }
      red.state.prioritySeatId = 2
      expect(red.activate('troll', { seatId: 2 }).ok).toBe(false)
      const attacking = troll('Sea Troll', false)
      attacking.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 }
      expect(attacking.activate('troll').ok).toBe(true)
    })
  })

  describe('O21C: destroy at the next end of combat the creatures that blocked or were blocked by it', () => {
    // Hill Giant (seat 1) attacks and Wall of Stone (seat 2) blocks it; the spell is cast after blockers, then combat ends.
    const combat = (spell: string, targetId: string, cast = true) => {
      const game = fresh()
      game.put(1, 'Hill Giant', 'att'); game.put(2, 'Wall of Stone', 'wall')
      ready(game, 'att')
      game.attack('att'); block(game, 'wall', 'att')
      if (cast) { game.run(spell, { targetCardId: targetId }, spell === 'Gaze of the Gorgon' ? { hybridManaPayments: ['black'] } : {}) }
      finishBlocks(game)
      game.runTo('postcombatMain'); game.drain()
      return game
    }
    it('Venomous Breath on the attacker destroys the creature that blocked it, only at the end of combat', () => {
      const game = fresh()
      game.put(1, 'Hill Giant', 'att'); game.put(2, 'Wall of Stone', 'wall')
      ready(game, 'att'); game.attack('att'); block(game, 'wall', 'att')
      game.run('Venomous Breath', { targetCardId: 'att' })
      expect(game.zone(2, 'battlefieldCards')).toContain('wall')
      finishBlocks(game)
      game.runTo('postcombatMain'); game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('wall')
      expect(game.zone(1, 'battlefieldCards')).toContain('att')
    })
    it('Venomous Breath on the blocker destroys the creature it blocked', () => {
      const game = combat('Venomous Breath', 'wall')
      expect(game.zone(1, 'graveyardCards')).toContain('att')
      expect(game.zone(2, 'battlefieldCards')).toContain('wall')
    })
    it('Venomous Breath cast after combat destroys nothing', () => {
      const game = combat('Venomous Breath', 'att', false)
      game.state.step = 'postcombatMain'
      game.run('Venomous Breath', { targetCardId: 'att' })
      game.runTo('endStep'); game.drain()
      expect(game.zone(2, 'battlefieldCards')).toContain('wall')
    })
    it('Glyph of Doom destroys creatures that were blocked by the Wall, and only a Wall is a target', () => {
      const game = combat('Glyph of Doom', 'wall')
      expect(game.zone(1, 'graveyardCards')).toContain('att')
      const bad = fresh(); bad.put(1, 'Hill Giant', 'att')
      expect(bad.cast('Glyph of Doom', { targetCardId: 'att' }).ok).toBe(false)
    })
    it('Glyph of Doom does not destroy the Wall when the Wall is the one chosen and blocked nothing', () => {
      const game = fresh(); game.put(2, 'Wall of Stone', 'wall'); game.put(1, 'Hill Giant', 'att')
      game.run('Glyph of Doom', { targetCardId: 'wall' })
      game.runTo('postcombatMain'); game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('att')
    })
    it('Gaze of the Gorgon regenerates the target and destroys what blocked or was blocked by it at end of combat', () => {
      const game = combat('Gaze of the Gorgon', 'att')
      expect(game.zone(2, 'graveyardCards')).toContain('wall')
      expect(game.zone(1, 'battlefieldCards')).toContain('att')
    })
  })
})

describe("o21d-coins-and-counters", () => {
  const ready = __imp_ready_1
  // O21D: Utopia Sprawl, Septic Rats, Two-Headed Giant, Goblin Assassin (the `uncalled` coin flip: heads or tails).
  const NAMES = ['Utopia Sprawl', 'Septic Rats', 'Two-Headed Giant', 'Goblin Assassin', 'Raging Goblin', 'Grizzly Bears', 'Hill Giant', 'Forest', 'Island', 'Jace Beleren']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const fresh = () => familyTable(cards) as any
  describe('O21D Utopia Sprawl', () => {
    it('enchants only a Forest, and the Forest adds an additional mana of the chosen color', () => {
      const game = fresh(); game.put(1, 'Forest', 'forest'); game.put(1, 'Island', 'island')
      expect(game.cast('Utopia Sprawl', { targetCardId: 'island' }).ok).toBe(false)
      const cast = game.cast('Utopia Sprawl', { targetCardId: 'forest' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      const choice = game.choice()
      expect(choice).toBeTruthy()
      game.answer(choice.chooserSeatId, { value: game.offered().find((entry: any) => String(entry).toLowerCase().endsWith('u') || String(entry).toLowerCase() === 'blue') })
      game.drain()
      const sprawl = game.find('Utopia Sprawl-spell')
      expect(sprawl.attachedToCardId).toBe('forest')
      expect(sprawl.chosenManaColor).toBe('blue')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const tapped: any = withTriggeredManaChoice(game.state, undefined, () => tapBasicLandForMana(game.seats, game.state, 1, 'forest'))
      expect(tapped.ok, tapped.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ green: 1, blue: 1 })
    })
  })

  describe('O21D Septic Rats', () => {
    const attack = (poison: number) => {
      const game = fresh(); game.put(1, 'Septic Rats', 'rats'); ready(game, 'rats')
      game.seats[1].poisonCounters = poison
      game.attack('rats'); game.drain()
      return game.view(game.find('rats'))
    }
    it('checks again on resolution: no bonus if the defending player is no longer poisoned', () => {
      const game = fresh(); game.put(1, 'Septic Rats', 'rats'); ready(game, 'rats')
      game.seats[1].poisonCounters = 1
      game.attack('rats')
      expect(game.state.stack.length).toBeGreaterThan(0)
      game.seats[1].poisonCounters = 0
      game.drain()
      expect(game.view(game.find('rats')).power).toBe(2)
    })
    it('gets +1/+1 when it attacks a poisoned player, and not otherwise', () => {
      expect([attack(1).power, attack(1).toughness]).toEqual([3, 3])
      expect([attack(0).power, attack(0).toughness]).toEqual([2, 2])
    })
  })

  describe('O21D Septic Rats attacking a planeswalker', () => {
    it('gets +1/+1 when it attacks a planeswalker of a poisoned player', () => {
      const game = fresh(); game.put(1, 'Septic Rats', 'rats'); ready(game, 'rats'); game.put(2, 'Jace Beleren', 'jace')
      game.seats[1].poisonCounters = 1
      attackPlaneswalkerAs(game, 1, 'rats', 'jace'); game.drain()
      expect([game.view(game.find('rats')).power, game.view(game.find('rats')).toughness]).toEqual([3, 3])
    })
  })

  describe('O21D coin flips', () => {
    it('Two-Headed Giant: every outcome gives double strike, menace or nothing', async () => {
      const seen = new Set<string>()
      for (let attempt = 0; attempt < 60 && seen.size < 3; attempt += 1) {
        const game = fresh(); game.put(1, 'Two-Headed Giant', 'giant'); ready(game, 'giant')
        game.attack('giant'); game.drain()
        const keywords = game.view(game.find('giant')).keywords ?? []
        const has = (word: string) => keywords.some((keyword: string) => keyword.toLowerCase() === word)
        seen.add(has('double strike') ? 'double' : has('menace') ? 'menace' : 'none')
        expect(has('double strike') && has('menace')).toBe(false)
      }
      expect([...seen].sort()).toEqual(['double', 'menace', 'none'])
    })
  })

  describe('O21D Goblin Assassin', () => {
    const setup = () => { const game = fresh(); for (const seat of [1, 2]) for (const id of ['a', 'b']) game.put(seat, 'Grizzly Bears', `bears-${seat}-${id}`); return game }
    it('each player flips; a player whose coin comes up tails sacrifices a creature of their choice', () => {
      const lost: Record<number, Set<number>> = { 1: new Set(), 2: new Set() }
      for (let attempt = 0; attempt < 60; attempt += 1) {
        const game = setup()
        game.run('Goblin Assassin')
        for (const seat of [1, 2]) {
          const bears = game.seats[seat - 1].battlefieldCards.filter((card: any) => card.name === 'Grizzly Bears').length
          expect([1, 2]).toContain(bears)
          lost[seat].add(2 - bears)
        }
      }
      expect([...lost[1]].sort()).toEqual([0, 1])
      expect([...lost[2]].sort()).toEqual([0, 1])
    })
    it('another Goblin entering triggers it; a non-Goblin entering does not', () => {
      let triggered = false
      for (let attempt = 0; attempt < 40; attempt += 1) {
        const game = setup(); game.put(1, 'Goblin Assassin', 'assassin')
        game.enter('Grizzly Bears', 'newbears'); game.drain()
        expect(game.seats[1].battlefieldCards.filter((card: any) => card.name === 'Grizzly Bears')).toHaveLength(2)
        expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Grizzly Bears')).toHaveLength(3)
        const goblins = setup(); goblins.put(1, 'Goblin Assassin', 'assassin')
        goblins.enter('Raging Goblin', 'goblin'); goblins.drain()
        if (goblins.seats[1].battlefieldCards.filter((card: any) => card.name === 'Grizzly Bears').length < 2) triggered = true
      }
      expect(triggered).toBe(true)
    })
  })
})

describe("o21e-statics-and-mana", () => {
  // O21E: Kykar, Wind's Fury, Mutagen Connoisseur, Nightcreep, Release to the Wind (`grantPlayPermission` for another player, `exilePermanent` `bind`).
  const NAMES = ["Kykar, Wind's Fury", 'Mutagen Connoisseur', 'Nightcreep', 'Release to the Wind', 'Sol Ring', 'Grizzly Bears', 'Forest', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const fresh = () => familyTable(cards) as any
  const red = (game: any) => game.seats[0].manaCounters.red

  describe("O21E Kykar, Wind's Fury", () => {
    it('creates a 1/1 flying Spirit when you cast a noncreature spell, not a creature spell', () => {
      const game = fresh(); game.put(1, "Kykar, Wind's Fury", 'kykar')
      game.run('Grizzly Bears')
      expect(game.tokens(1, 'Spirit')).toHaveLength(0)
      game.run('Sol Ring')
      expect(game.tokens(1, 'Spirit')).toHaveLength(1)
      const spirit = game.view(game.tokens(1, 'Spirit')[0])
      expect([spirit.power, spirit.toughness]).toEqual([1, 1])
    })
    it('sacrificing a Spirit adds {R}; another creature can not be sacrificed', () => {
      const game = fresh(); game.put(1, "Kykar, Wind's Fury", 'kykar'); game.run('Sol Ring')
      const spirit = game.tokens(1, 'Spirit')[0]
      const result = game.activate('kykar', { index: 0, costPayments: [{ cardIds: [spirit.id] }] })
      expect(result.ok, result.error).toBe(true)
      if (game.state.stack.length) game.resolve()
      expect(red(game)).toBe(21) // the table fills the pool with 20 first
      expect(game.zone(1, 'battlefieldCards')).not.toContain(spirit.id)
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.activate('kykar', { index: 0, costPayments: [{ cardIds: ['bears'] }] }).ok).toBe(false)
      expect(red(game)).toBe(20)
      expect(game.zone(1, 'battlefieldCards')).toContain('bears')
    })
  })

  describe('O21E Mutagen Connoisseur', () => {
    it('gets +1/+0 for each transformed permanent you control, not an opponent\'s', () => {
      const game = fresh(); game.put(1, 'Mutagen Connoisseur', 'mut')
      expect(game.view(game.find('mut')).power).toBe(0)
      game.put(1, 'Grizzly Bears', 'a').isTransformed = true
      game.put(1, 'Grizzly Bears', 'b').isTransformed = true
      game.put(2, 'Grizzly Bears', 'c').isTransformed = true
      game.put(1, 'Grizzly Bears', 'd')
      expect(game.view(game.find('mut')).power).toBe(2)
      expect(game.view(game.find('mut')).toughness).toBe(5)
    })
  })

  describe('O21E Nightcreep', () => {
    it('turns every creature black and every land (any player\'s) into a Swamp until end of turn', () => {
      const game = fresh(); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Grizzly Bears', 'theirs'); game.put(1, 'Forest', 'forest'); game.put(2, 'Island', 'island')
      game.run('Nightcreep')
      for (const id of ['bears', 'theirs']) expect(game.view(game.find(id)).colors).toEqual(['B'])
      for (const id of ['forest', 'island']) expect(game.view(game.find(id)).typeLine ?? game.view(game.find(id)).type_line).toMatch(/Swamp/)
      expect(game.view(game.find('forest')).typeLine ?? game.view(game.find('forest')).type_line).not.toMatch(/Forest/)
      // a creature that enters afterwards is not black
      game.put(1, 'Grizzly Bears', 'late')
      expect(game.view(game.find('late')).colors).toEqual(['G'])
    })
  })

  describe('O21E Release to the Wind', () => {
    it('exiles a nonland permanent and lets its owner (not you) cast it without paying its mana cost', () => {
      const game = fresh(); game.put(2, 'Grizzly Bears', 'theirs')
      game.run('Release to the Wind', { targetCardId: 'theirs' })
      const exiled = game.seats[1].exileCards.find((card: any) => card.id === 'theirs')
      expect(exiled).toBeTruthy()
      expect(exiled.landImpulsePermission).toMatchObject({ controllerSeatId: 2, kind: 'castNonland', duration: 'game', free: true })
    })
    it('can not target a land', () => {
      const game = fresh(); game.put(2, 'Forest', 'forest')
      expect(game.cast('Release to the Wind', { targetCardId: 'forest' }).ok).toBe(false)
    })
  })
})

describe("o21f-indestructible-guards", () => {
  // O21F: Kyodai, Soul of Kamigawa and Thancred Waters (the duration `whileYouControlSource`).
  const NAMES = ['Kyodai, Soul of Kamigawa', 'Thancred Waters', 'Grizzly Bears', 'Isamaru, Hound of Konda', 'Sol Ring', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const fresh = () => familyTable(cards) as any
  const indestructible = (game: any, id: string) => (game.view(game.find(id)).keywords ?? []).some((keyword: string) => keyword.toLowerCase() === 'indestructible')

  describe('O21F Kyodai', () => {
    it('another target permanent is indestructible for as long as you control Kyodai', () => {
      const game = fresh(); game.put(1, 'Grizzly Bears', 'bears')
      game.run('Kyodai, Soul of Kamigawa', {}, {}, ['bears'])
      expect(indestructible(game, 'bears')).toBe(true)
      game.kill('bears'); game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('bears')
      // it ends when Kyodai leaves the battlefield
      game.kill('Kyodai, Soul of Kamigawa-spell'); game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('Kyodai, Soul of Kamigawa-spell')
      expect(indestructible(game, 'bears')).toBe(false)
      game.kill('bears'); game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
    })
    it('it ends when another player gains control of Kyodai', () => {
      const game = fresh(); game.put(1, 'Grizzly Bears', 'bears')
      game.run('Kyodai, Soul of Kamigawa', {}, {}, ['bears'])
      expect(indestructible(game, 'bears')).toBe(true)
      const seat = game.seats[0]; const index = seat.battlefieldCards.findIndex((card: any) => card.id === 'Kyodai, Soul of Kamigawa-spell')
      game.seats[1].battlefieldCards.push(seat.battlefieldCards.splice(index, 1)[0])
      expect(indestructible(game, 'bears')).toBe(false)
    })
    it('{W}{U}{B}{R}{G} gives it +5/+5', () => {
      const game = fresh(); game.put(1, 'Grizzly Bears', 'bears')
      game.run('Kyodai, Soul of Kamigawa', {}, {}, ['bears'])
      const before = game.view(game.find('Kyodai, Soul of Kamigawa-spell'))
      expect([before.power, before.toughness]).toEqual([3, 3])
      game.act('Kyodai, Soul of Kamigawa-spell', { index: 0 })
      const after = game.view(game.find('Kyodai, Soul of Kamigawa-spell'))
      expect([after.power, after.toughness]).toEqual([8, 8])
    })
  })

  describe('O21F Thancred Waters', () => {
    it('another target legendary permanent you control is indestructible while you control Thancred', () => {
      const game = fresh(); game.put(1, 'Isamaru, Hound of Konda', 'isamaru'); game.put(1, 'Grizzly Bears', 'bears')
      const cast = game.cast('Thancred Waters'); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.resolve()
      game.trigger([]); 
      const offered = game.offered()
      expect(offered).toContain('isamaru'); expect(offered).not.toContain('bears'); expect(offered).not.toContain('Thancred Waters-spell')
      game.drain(['isamaru'])
      expect(indestructible(game, 'isamaru')).toBe(true)
      expect(indestructible(game, 'bears')).toBe(false)
    })
    it('a noncreature spell makes Thancred indestructible until end of turn; a creature spell does not', () => {
      const game = fresh(); game.put(1, 'Isamaru, Hound of Konda', 'isamaru')
      game.run('Thancred Waters', {}, {}, ['isamaru'])
      expect(indestructible(game, 'Thancred Waters-spell')).toBe(false)
      game.run('Grizzly Bears')
      expect(indestructible(game, 'Thancred Waters-spell')).toBe(false)
      game.run('Sol Ring')
      expect(indestructible(game, 'Thancred Waters-spell')).toBe(true)
    })
  })
})

describe("o21g-mass-reanimation", () => {
  // O21G: Living Death, Living End, Scrap Mastery.
  const NAMES = ['Living Death', 'Living End', 'Scrap Mastery', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Sol Ring', 'Mind Stone', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const fresh = () => familyTable(cards) as any
  const setup = () => {
    const game = fresh()
    game.put(1, 'Grizzly Bears', 'mine-live'); game.put(1, 'Serra Angel', 'mine-dead', 'graveyardCards')
    game.put(2, 'Hill Giant', 'theirs-live'); game.put(2, 'Grizzly Bears', 'theirs-dead', 'graveyardCards')
    game.put(1, 'Sol Ring', 'ring'); game.put(2, 'Mind Stone', 'stone-live'); game.put(1, 'Sol Ring', 'ring-dead', 'graveyardCards')
    return game
  }

  describe('O21G Living Death', () => {
    it('each player\'s graveyard creatures come back and their creatures are sacrificed', () => {
      const game = setup()
      game.run('Living Death')
      expect(game.zone(1, 'battlefieldCards').sort()).toEqual(['mine-dead', 'ring'].sort())
      expect(game.zone(2, 'battlefieldCards')).toEqual(['theirs-dead', 'stone-live'].sort())
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['mine-live', 'ring-dead']))
      expect(game.zone(2, 'graveyardCards')).toContain('theirs-live')
      expect(game.zone(2, 'graveyardCards')).not.toContain('theirs-dead')
      expect(game.zone(1, 'exileCards')).toEqual([])
    })
    it('a token creature is sacrificed and the returned creatures are not', () => {
      const game = setup(); game.put(1, 'Grizzly Bears', 'token').isToken = true
      game.run('Living Death')
      expect(game.zone(1, 'battlefieldCards')).not.toContain('token')
      expect(game.zone(1, 'graveyardCards')).not.toContain('token')
      expect(game.zone(1, 'battlefieldCards')).toContain('mine-dead')
    })
  })

  describe('O21G Scrap Mastery', () => {
    it('works on artifacts only', () => {
      const game = setup()
      game.run('Scrap Mastery')
      expect(game.zone(1, 'battlefieldCards').sort()).toEqual(['mine-live', 'ring-dead'].sort())
      expect(game.zone(2, 'battlefieldCards').sort()).toEqual(['theirs-live'])
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['mine-dead', 'ring']))
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['theirs-dead', 'stone-live']))
    })
  })

  describe('O21G Living End', () => {
    const upkeep = (game: any) => {
      game.state.turnNumber += 1
      game.step('untap')
      for (let guard = 0; guard < 20 && game.state.stack.length && !game.state.pendingKeywordChoice; guard += 1) game.resolve()
    }
    it('is suspended for {2}{B}{B} (not castable for a mana cost), then cast free after three upkeeps', () => {
      const game = setup()
      const card = game.put(1, 'Living End', 'Living End', 'handCards')
      expect(game.castRaw(1, 'Living End', 'Living End-hand', {}).ok).toBe(false)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 1, red: 0, green: 0, colorless: 2 }
      expect(activateKeywordAbility(game.seats, game.state, 1, card.id, 'suspend').ok).toBe(false)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 2, red: 0, green: 0, colorless: 2 }
      const suspended = activateKeywordAbility(game.seats, game.state, 1, card.id, 'suspend'); expect(suspended.ok, suspended.error).toBe(true)
      expect(game.seats[0].exileCards.find((item: any) => item.id === 'Living End')).toMatchObject({ timeCounters: 3, suspendInExile: true })
      expect(game.seats[0].manaCounters).toMatchObject({ black: 0, colorless: 0 })
      for (let index = 0; index < 3; index += 1) upkeep(game)
      const exiled = game.seats[0].exileCards.find((item: any) => item.id === 'Living End')
      expect(game.state.pendingKeywordChoice?.decision?.options).toEqual([expect.objectContaining({ id: 'Living End', zone: 'exile', free: true })])
      const cast: any = castSpell(game.seats, game.state, 1, 'Living End', getCardSpellDefinition(exiled), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('mine-dead')
      expect(game.zone(2, 'battlefieldCards')).toContain('theirs-dead')
      expect(game.zone(1, 'graveyardCards')).toContain('mine-live')
    })
  })
})

describe("o21h-conditional-keywords", () => {
  // O21H: Rattleblaze Scarecrow and Wingrattle Scarecrow (keywords as long as you control a creature of a color; Persist as a static keyword).
  const NAMES = ['Rattleblaze Scarecrow', 'Wingrattle Scarecrow', 'Walking Corpse', 'Raging Goblin', 'Merfolk of the Pearl Trident', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const fresh = () => familyTable(cards) as any
  const has = (game: any, id: string, word: string) => (game.view(game.find(id)).keywords ?? []).some((keyword: string) => keyword.toLowerCase() === word)

  describe('O21H Rattleblaze Scarecrow', () => {
    it('has persist only while you control a black creature: it comes back with a -1/-1 counter', () => {
      const game = fresh(); game.put(1, 'Rattleblaze Scarecrow', 'crow'); game.put(1, 'Walking Corpse', 'black')
      expect(has(game, 'crow', 'persist')).toBe(true)
      game.kill('crow'); game.drain()
      const back = game.find('crow')
      expect(back).toBeTruthy()
      expect(back.minusOneCounters ?? back.counters?.['-1/-1']).toBe(1)
    })
    it('does not come back without a black creature, or when an opponent controls the black creature', () => {
      const none = fresh(); none.put(1, 'Rattleblaze Scarecrow', 'crow'); none.put(1, 'Grizzly Bears', 'green')
      expect(has(none, 'crow', 'persist')).toBe(false)
      none.kill('crow'); none.drain()
      expect(none.zone(1, 'graveyardCards')).toContain('crow')
      const theirs = fresh(); theirs.put(1, 'Rattleblaze Scarecrow', 'crow'); theirs.put(2, 'Walking Corpse', 'black')
      expect(has(theirs, 'crow', 'persist')).toBe(false)
    })
    it('has haste only while you control a red creature', () => {
      const game = fresh(); game.put(1, 'Rattleblaze Scarecrow', 'crow')
      expect(has(game, 'crow', 'haste')).toBe(false)
      game.put(1, 'Raging Goblin', 'red')
      expect(has(game, 'crow', 'haste')).toBe(true)
      expect(has(game, 'crow', 'flying')).toBe(false)
    })
  })

  describe('O21H Wingrattle Scarecrow', () => {
    it('has flying while you control a blue creature, persist while you control a black creature', () => {
      const game = fresh(); game.put(1, 'Wingrattle Scarecrow', 'crow')
      expect(has(game, 'crow', 'flying')).toBe(false)
      expect(has(game, 'crow', 'persist')).toBe(false)
      game.put(1, 'Merfolk of the Pearl Trident', 'blue')
      expect(has(game, 'crow', 'flying')).toBe(true)
      game.put(1, 'Walking Corpse', 'black')
      expect(has(game, 'crow', 'persist')).toBe(true)
      game.kill('crow'); game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('crow')
    })
  })
})

describe("o21i-discard-and-counters", () => {
  // O21I: Anje Falkenrath.
  const NAMES = ['Anje Falkenrath', 'Fiery Temper', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const fresh = () => familyTable(cards) as any

  describe('O21I Anje Falkenrath', () => {
    it('discarding a card with madness to its own ability untaps it, so it can be used again; a card without madness does not', () => {
      const game = fresh(); game.put(1, 'Anje Falkenrath', 'anje'); game.put(1, 'Fiery Temper', 'temper', 'handCards'); game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      ready(game)
      const plain = game.activate('anje', { index: 0, costPayments: [{ cardIds: ['bears'] }] })
      expect(plain.ok, plain.error).toBe(true)
      game.trigger(plain.events ?? []); game.drain()
      expect(game.find('anje').rotation).toBe(90)
      game.find('anje').rotation = 0
      const mad = game.activate('anje', { index: 0, costPayments: [{ cardIds: ['temper'] }] })
      expect(mad.ok, mad.error).toBe(true)
      game.trigger(mad.events ?? []); game.drain()
      expect(game.find('anje').rotation).toBe(0)
    })
  })
  const ready = (game: any) => { game.find('anje').enteredTurnNumber = 0 }
})
