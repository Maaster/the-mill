// Consolidated test suite (13 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { table as __imp_table_1 } from './support/c3-table'
import { advance, attack as __imp_attack_2, attackAs, block, drain as __imp_drain_3, finishBlocks, runTo, dealCombatDamage } from './support/combat-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { declareAttacker, declareBlocker, resolveCombatDamage } from '../server/combat-rules.mjs'
import { loadCatalogCards } from '../scripts/load-catalog-cards.mjs'
import { activateLandAbility } from '../server/rules-engine.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, entersTappedByStatic, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { block as __imp_block_4, finishBlocks as __imp_finishBlocks_5 } from './support/combat-table'
import { familyTable } from './support/family-table'
import { dealDamageForRules } from '../server/rules-state/rules-damage.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { answerProliferate } from './support/proliferate'
import { authoredByNames } from './support/authored-lookup'
const family = authoredByNames(["Sapphire Charm"])
const __imp_family_6 = authoredByNames(["Savage Alliance","Isengard Unleashed","Taunt from the Rampart","Hurl into History","Expel the Interlopers","Increasing Confusion","Rites of Initiation"])
const __imp_family_7 = authoredByNames(["Run Wild","Touch of Vitae","Journey of Discovery","Rhystic Lightning","Psychic Transfer","Disharmony"])
const __imp_family_8 = authoredByNames(["Summer Bloom","Solar Blaze","Wave of Reckoning","Mana Vapors","Moonlight Hunt","Ember Gale"])
const __imp_family_9 = authoredByNames(["Malicious Malfunction","Malicious Eclipse","Flaying Tendrils","Worst Fears","Nameless Inversion","Wings of Velis Vel","Blades of Velis Vel"])
const __imp_family_10 = authoredByNames(["Calibrated Blast","Genesis Wave","Expand the Sphere","Slime Against Humanity"])

describe("c47b-authored-creatures-combat", () => {
  const table = __imp_table_1
  const attack = __imp_attack_2
  const drain = __imp_drain_3
  // C47B: authored creatures that trigger on combat damage, attacks and opponent upkeeps, or buff by keyword.
  const NAMES = ['Electryte', 'Virtus the Veiled', 'Rackling', 'Hand of the Praetors', 'Ogre Marauder', 'Kazuul, Tyrant of the Cliffs', 'Grizzly Bears', 'Hill Giant',
    'Phyrexian Hydra', 'Ichorclaw Myr', 'Savannah Lions', 'Island', 'Gorm the Great']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const base = (name: string, stat = 'power') => Number(cards.get(name)[stat])
  const stats = (game: any, id: string, seat = 1) => { const v = game.view(game.onBattlefield(seat, id)); return [v.power, v.toughness] }

  describe('Electryte', () => {
    it('deals damage equal to its power to each blocking creature when it hits the defending player', () => {
      const game = table(cards)
      game.put(1, 'Electryte', 'electryte')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      attack(game, 'electryte', 'bears')
      runTo(game, 'declareBlockers')
      block(game, 'giant', 'bears')
      dealCombatDamage(game)
      expect(game.seats[1].lifeTotal).toBe(20 - base('Electryte'))
      expect(game.state.stack.length).toBe(1)
      drain(game)
      expect(game.ids(game.seats[1].graveyardCards)).toContain('giant')
    })

    it('does nothing when it is blocked and deals no combat damage to the player', () => {
      const game = table(cards)
      game.put(1, 'Electryte', 'electryte')
      game.put(2, 'Hill Giant', 'giant')
      attack(game, 'electryte')
      runTo(game, 'declareBlockers')
      block(game, 'giant', 'electryte')
      dealCombatDamage(game)
      expect(game.state.stack.length).toBe(0)
      expect(game.seats[1].lifeTotal).toBe(20)
    })
  })

  describe('Virtus the Veiled', () => {
    it('makes the player lose half their life, rounded up, after combat damage', () => {
      const game = table(cards)
      game.put(1, 'Virtus the Veiled', 'virtus')
      game.seats[1].lifeTotal = 21
      attack(game, 'virtus')
      finishBlocks(game)
      dealCombatDamage(game)
      const after = 21 - base('Virtus the Veiled')
      expect(game.seats[1].lifeTotal).toBe(after)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(after - Math.ceil(after / 2))
    })

    it('does nothing when it is blocked', () => {
      const game = table(cards)
      game.put(1, 'Virtus the Veiled', 'virtus')
      game.put(2, 'Hill Giant', 'giant')
      attack(game, 'virtus')
      runTo(game, 'declareBlockers')
      block(game, 'giant', 'virtus')
      dealCombatDamage(game)
      expect(game.state.stack.length).toBe(0)
      expect(game.seats[1].lifeTotal).toBe(20)
    })
  })

  describe('Rackling', () => {
    it('deals 3 minus the cards in hand to the opponent at their upkeep, never at its controller\'s upkeep or below zero', () => {
      const game = table(cards)
      game.put(1, 'Rackling', 'rackling')
      game.put(2, 'Island', 'h1', 'handCards')
      advance(game, 'untap', 2)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(18)
      const full = table(cards)
      full.put(1, 'Rackling', 'rackling')
      for (const id of ['a', 'b', 'c', 'd']) full.put(2, 'Island', id, 'handCards')
      advance(full, 'untap', 2)
      drain(full)
      expect(full.seats[1].lifeTotal).toBe(20)
      const own = table(cards)
      own.put(1, 'Rackling', 'rackling')
      advance(own, 'untap', 1)
      drain(own)
      expect(own.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 20])
    })
  })

  describe('Hand of the Praetors', () => {
    it('gives other infect creatures you control +1/+1, not itself or other creatures', () => {
      const game = table(cards)
      game.put(1, 'Hand of the Praetors', 'hand')
      game.put(1, 'Ichorclaw Myr', 'myr')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Ichorclaw Myr', 'theirs')
      expect(stats(game, 'myr')).toEqual([base('Ichorclaw Myr') + 1, base('Ichorclaw Myr', 'toughness') + 1])
      expect(stats(game, 'hand')).toEqual([base('Hand of the Praetors'), base('Hand of the Praetors', 'toughness')])
      expect(stats(game, 'bears')[0]).toBe(base('Grizzly Bears'))
      expect(stats(game, 'theirs', 2)[0]).toBe(base('Ichorclaw Myr'))
    })

    it('gives a target player a poison counter when you cast a creature spell with infect, not another creature spell or an opponent\'s', () => {
      const game = table(cards)
      game.put(1, 'Hand of the Praetors', 'hand')
      expect(game.cast(1, 'Ichorclaw Myr', 'myr').ok).toBe(true)
      drain(game, ['2'])
      expect(game.seats[1].poisonCounters ?? 0).toBe(1)
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(true)
      drain(game)
      expect(game.seats[1].poisonCounters ?? 0).toBe(1)
      game.state.activeSeatId = 2
      expect(game.cast(2, 'Ichorclaw Myr', 'theirs').ok).toBe(true)
      drain(game)
      expect(game.seats[1].poisonCounters ?? 0).toBe(1)
    })
  })

  describe('Ogre Marauder', () => {
    it('can\'t be blocked unless the defending player sacrifices a creature', () => {
      const declined = table(cards)
      declined.put(1, 'Ogre Marauder', 'ogre')
      declined.put(2, 'Hill Giant', 'giant')
      attack(declined, 'ogre')
      expect(declined.state.stack.length).toBe(1)
      declined.resolve()
      declined.answer(2, { values: [] })
      drain(declined)
      expect(declined.view(declined.onBattlefield(1, 'ogre')).keywords).toContain("Can't be blocked")
      expect(declined.ids(declined.seats[1].battlefieldCards)).toContain('giant')
      const paid = table(cards)
      paid.put(1, 'Ogre Marauder', 'ogre')
      paid.put(2, 'Hill Giant', 'giant')
      attack(paid, 'ogre')
      drain(paid, ['giant'])
      expect(paid.view(paid.onBattlefield(1, 'ogre')).keywords).not.toContain("Can't be blocked")
      expect(paid.ids(paid.seats[1].graveyardCards)).toContain('giant')
      const empty = table(cards)
      empty.put(1, 'Ogre Marauder', 'ogre')
      attack(empty, 'ogre')
      drain(empty)
      expect(empty.view(empty.onBattlefield(1, 'ogre')).keywords).toContain("Can't be blocked")
    })
  })

  describe('Kazuul, Tyrant of the Cliffs', () => {
    it('makes a 3/3 Ogre when an opponent\'s creature attacks you and its controller doesn\'t pay {3}', () => {
      const game = table(cards)
      game.put(1, 'Kazuul, Tyrant of the Cliffs', 'kazuul')
      game.put(2, 'Grizzly Bears', 'bears')
      attackAs(game, 2, 'bears')
      game.seats[1].manaCounters = { white: 2, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      drain(game, ['decline'])
      const ogres = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Ogre')
      expect(ogres.length).toBe(1)
    })

    it('makes no Ogre when the attacker\'s controller pays {3}, or when the attacker\'s controller is Kazuul\'s controller', () => {
      const game = table(cards)
      game.put(1, 'Kazuul, Tyrant of the Cliffs', 'kazuul')
      game.put(2, 'Grizzly Bears', 'bears')
      attackAs(game, 2, 'bears')
      game.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 }
      drain(game, ['pay'])
      expect(game.seats[1].manaCounters.colorless).toBe(0)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Ogre').length).toBe(0)
      const own = table(cards)
      own.put(1, 'Kazuul, Tyrant of the Cliffs', 'kazuul')
      own.put(1, 'Grizzly Bears', 'bears')
      attack(own, 'bears')
      drain(own)
      expect(own.seats[0].battlefieldCards.filter((card: any) => card.name === 'Ogre').length).toBe(0)
    })
  })
})

describe("c48a-authored-creature-abilities", () => {
  const makeTable = __imp_table_1
  // C48A: authored creatures with activated or static abilities.
  let cards: Map<string, any>
  const NAMES = ['Surging Sentinels', 'Vigean Hydropon', 'Thoughtcutter Agent', 'Gatebreaker Ram', 'Rat Colony', 'Relentless Rats',
    'Grizzly Bears', 'Hill Giant', 'Plains', 'Island', 'Swamp', 'Forest', 'Mountain', 'Command Tower', 'Cabal Stronghold']
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    // loadCommanderCardMap leaves out the catalog's keyword values and costs.
    const catalog = new Map((await loadCatalogCards({ names: NAMES })).map((card: any) => [card.name, card]))
    for (const name of NAMES) {
      const card = catalog.get(name) as any
      Object.assign(cards.get(name), { keywordValues: card.keywordValues, keywordCosts: card.keywordCosts })
    }
  })
  const table = () => makeTable(cards)
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const dry = (game: any, extra: any = {}) => { game.seats[0].manaCounters = { ...none, ...extra } }
  const stats = (game: any, id: string, seat = 1) => { const v = game.view(game.onBattlefield(seat, id)); return [v.power, v.toughness] }
  const keywords = (game: any, id: string, seat = 1) => game.view(game.onBattlefield(seat, id)).keywords
  // Activates the first ability of a permanent with a player target (the shared table's helper takes a card target only).
  const activateOnPlayer = (game: any, cardId: string, targetSeatId: number) => activateLandAbility(game.seats, game.state, 1, cardId, 0,
    undefined, undefined, targetSeatId) as any
  const attack = (game: any, id: string) => {
    game.state.step = 'declareAttackers'
    game.state.attackers = []
    game.onBattlefield(1, id).rotation = 0
    game.view(game.onBattlefield(1, id))
    return (declareAttacker(game.seats, game.state, 1, id, 2) as any).ok === true
  }

  const canBlock = (game: any, attackerId: string, blockerId: string) => {
    game.state.step = 'declareBlockers'
    game.state.attackers = [{ cardId: attackerId, defenderSeatId: 2 }]
    game.state.blockers = []
    game.onBattlefield(1, attackerId).rotation = 90
    game.view(game.onBattlefield(1, attackerId))
    return (declareBlocker(game.seats, game.state, 2, blockerId, attackerId, { probe: true }) as any).ok === true
  }

  // Resolves the stack and answers every choice with its first option (the "may" is taken).
  function drain(game: any) {
    for (let guard = 0; guard < 20 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        const answered = game.answer(choice.chooserSeatId, { value: options[0]?.value ?? options[0]?.id ?? 'yes' })
        if (!answered.queuedTriggerCount) game.trigger(answered.events ?? [])
      } else game.resolve()
    }
  }

  describe('Surging Sentinels', () => {
    it('has first strike and Ripple 4, and queues its ripple trigger when cast', () => {
      const game = table()
      game.put(1, 'Surging Sentinels', 'sentinels')
      expect(keywords(game, 'sentinels')).toEqual(expect.arrayContaining(['First strike', 'Ripple']))
      dry(game, { white: 1, colorless: 2 })
      const cast = game.cast(1, 'Surging Sentinels', 'spell')
      expect(cast.ok, cast.error).toBe(true)
      expect(game.state.stack.length).toBe(2)
      expect(JSON.stringify(game.state.stack.at(-1))).toContain('Ripple 4')
    })
    it("can't be cast without its mana", () => {
      const game = table()
      dry(game, { white: 1 })
      expect(game.cast(1, 'Surging Sentinels', 'spell').ok).toBe(false)
    })
  })

  describe('Vigean Hydropon', () => {
    it('enters with five +1/+1 counters from Graft 5 and can neither attack nor block', () => {
      const game = table()
      dry(game, { green: 1, blue: 1, colorless: 1 })
      const cast = game.cast(1, 'Vigean Hydropon', 'hydropon')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(stats(game, 'hydropon')).toEqual([5, 5])
      expect(attack(game, 'hydropon')).toBe(false)
      game.put(2, 'Grizzly Bears', 'attacker')
      game.state.step = 'declareBlockers'
      game.state.attackers = [{ cardId: 'attacker', defenderSeatId: 1 }]
      game.state.blockers = []
      expect((declareBlocker(game.seats, game.state, 1, 'hydropon', 'attacker', { probe: true }) as any).ok).toBe(false)
    })
    it('may move a +1/+1 counter onto another creature that enters (the Graft trigger)', () => {
      const game = table()
      dry(game, { green: 1, blue: 1, colorless: 1 })
      expect(game.cast(1, 'Vigean Hydropon', 'hydropon').ok).toBe(true)
      game.resolve()
      game.put(1, 'Grizzly Bears', 'bears')
      game.trigger([{ type: 'permanent-entered', cardId: 'bears', seatId: 1 }])
      drain(game)
      expect(stats(game, 'hydropon')).toEqual([4, 4])
      expect(stats(game, 'bears')).toEqual([3, 3])
    })
    it('lets other creatures attack and block normally', () => {
      const game = table()
      game.put(1, 'Vigean Hydropon', 'hydropon')
      game.put(1, 'Grizzly Bears', 'bears')
      expect(attack(game, 'bears')).toBe(true)
    })
  })

  describe('Thoughtcutter Agent', () => {
    it('makes a target player lose 1 life and reveal their hand', () => {
      const game = table()
      game.put(1, 'Thoughtcutter Agent', 'agent')
      game.put(2, 'Hill Giant', 'held', 'handCards')
      dry(game, { blue: 1, black: 1 })
      const done = activateOnPlayer(game, 'agent', 2)
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(1, 'agent').rotation).toBe(90)
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.state.publicHandRevealEvents).toEqual([expect.objectContaining({ seatId: 2, cardNames: ['Hill Giant'] })])
    })
    it("can't be activated without its mana or while tapped", () => {
      const game = table()
      const agent = game.put(1, 'Thoughtcutter Agent', 'agent')
      dry(game, { blue: 1 })
      expect(game.activate('agent').ok).toBe(false)
      dry(game, { blue: 1, black: 1 })
      agent.rotation = 90
      expect(game.activate('agent').ok).toBe(false)
    })
  })

  describe('Gatebreaker Ram', () => {
    it('gets +1/+1 per Gate you control, and vigilance and trample with two or more', () => {
      const game = table()
      game.put(1, 'Gatebreaker Ram', 'ram')
      const [power, toughness] = stats(game, 'ram')
      game.put(1, 'Command Tower', 'gate1')
      game.onBattlefield(1, 'gate1').type_line = 'Land — Gate'
      expect(stats(game, 'ram')).toEqual([power + 1, toughness + 1])
      expect(keywords(game, 'ram')).not.toContain('Vigilance')
      game.put(1, 'Command Tower', 'gate2').type_line = 'Land — Gate'
      game.put(2, 'Command Tower', 'theirs').type_line = 'Land — Gate'
      expect(stats(game, 'ram')).toEqual([power + 2, toughness + 2])
      expect(keywords(game, 'ram')).toEqual(expect.arrayContaining(['Vigilance', 'Trample']))
    })
  })

  describe('Rat Colony', () => {
    it('gets +1/+0 for each other Rat you control, not for opposing Rats', () => {
      const game = table()
      game.put(1, 'Rat Colony', 'one')
      const [power, toughness] = stats(game, 'one')
      game.put(2, 'Rat Colony', 'theirs')
      expect(stats(game, 'one')).toEqual([power, toughness])
      game.put(1, 'Rat Colony', 'two')
      game.put(1, 'Rat Colony', 'three')
      expect(stats(game, 'one')).toEqual([power + 2, toughness])
    })
  })

  describe('Relentless Rats', () => {
    it('gets +1/+1 for each other creature named Relentless Rats on the battlefield', () => {
      const game = table()
      game.put(1, 'Relentless Rats', 'one')
      const [power, toughness] = stats(game, 'one')
      game.put(1, 'Grizzly Bears', 'bears')
      expect(stats(game, 'one')).toEqual([power, toughness])
      game.put(1, 'Relentless Rats', 'two')
      game.put(2, 'Relentless Rats', 'three')
      expect(stats(game, 'one')).toEqual([power + 2, toughness + 2])
    })
  })
})

describe("c48b-authored-creature-abilities", () => {
  const makeTable = __imp_table_1
  // C48B: authored creatures with activated or static abilities.
  let cards: Map<string, any>
  const NAMES = ['Underworld Charger', 'Owen Grady, Raptor Trainer', 'Magus of the Mirror', 'Sly Instigator', 'Boldwyr Intimidator',
    'Colossadactyl', 'Grizzly Bears', 'Hill Giant', 'Forest', 'Island']
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    // loadCommanderCardMap leaves out the catalog's keyword values and costs.
    const catalog = new Map((await loadCatalogCards({ names: NAMES })).map((card: any) => [card.name, card]))
    for (const name of NAMES) {
      const card = catalog.get(name) as any
      Object.assign(cards.get(name), { keywordValues: card.keywordValues, keywordCosts: card.keywordCosts })
    }
  })
  const table = () => makeTable(cards)
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const dry = (game: any, extra: any = {}) => { game.seats[0].manaCounters = { ...none, ...extra } }
  const stats = (game: any, id: string, seat = 1) => { const v = game.view(game.onBattlefield(seat, id)); return [v.power, v.toughness] }
  const keywords = (game: any, id: string, seat = 1) => game.view(game.onBattlefield(seat, id)).keywords
  const canBlock = (game: any, attackerId: string, blockerId: string, attackerSeat = 1) => {
    game.state.step = 'declareBlockers'
    game.state.attackers = [{ cardId: attackerId, defenderSeatId: attackerSeat === 1 ? 2 : 1 }]
    game.state.blockers = []
    game.onBattlefield(attackerSeat, attackerId).rotation = 90
    game.view(game.onBattlefield(attackerSeat, attackerId))
    return (declareBlocker(game.seats, game.state, attackerSeat === 1 ? 2 : 1, blockerId, attackerId, { probe: true }) as any).ok === true
  }
  // Activates the first ability of a permanent with a player target.
  const activateOnPlayer = (game: any, cardId: string, targetSeatId: number) => activateLandAbility(game.seats, game.state, 1, cardId, 0,
    undefined, undefined, targetSeatId) as any

  describe('Underworld Charger', () => {
    const escape = (game: any, fodder: number) => {
      const charger = game.put(1, 'Underworld Charger', 'charger', 'graveyardCards')
      const ids = Array.from({ length: fodder }, (_, index) => `g${index}`)
      for (const id of ids) game.put(1, 'Forest', id, 'graveyardCards')
      dry(game, { black: 1, colorless: 4 })
      game.state.prioritySeatId = 1
      const choices = { sourceZone: 'escape', escapeCardIds: ids } as any
      return castSpell(game.seats, game.state, 1, charger.id, getCardSpellDefinition(charger), choices, getBattlefieldTriggeredAbilities, choices) as any
    }
    it('escapes for {4}{B} and three other cards with two +1/+1 counters, and cannot block', () => {
      const game = table()
      const cast = escape(game, 3)
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(stats(game, 'charger')).toEqual([Number(cards.get('Underworld Charger').power) + 2, Number(cards.get('Underworld Charger').toughness) + 2])
      expect(game.seats[0].graveyardCards).toHaveLength(0)
      game.put(2, 'Grizzly Bears', 'attacker')
      game.state.step = 'declareBlockers'
      game.state.attackers = [{ cardId: 'attacker', defenderSeatId: 1 }]
      game.state.blockers = []
      expect((declareBlocker(game.seats, game.state, 1, 'charger', 'attacker', { probe: true }) as any).ok).toBe(false)
    })
    it('enters without counters when cast from hand, and cannot escape with too few other cards', () => {
      const game = table()
      dry(game, { black: 1, colorless: 2 })
      expect(game.cast(1, 'Underworld Charger', 'hand').ok).toBe(true)
      game.resolve()
      expect(stats(game, 'hand')).toEqual([Number(cards.get('Underworld Charger').power), Number(cards.get('Underworld Charger').toughness)])
      expect(escape(makeTable(cards), 2).ok).toBe(false)
    })
  })

  describe('Owen Grady, Raptor Trainer', () => {
    it('puts your choice of a keyword counter on target Dinosaur, at sorcery speed', () => {
      const game = table()
      game.put(1, 'Owen Grady, Raptor Trainer', 'owen')
      game.put(1, 'Colossadactyl', 'dino')
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.activate('owen', { targetCardId: 'bears' }).ok).toBe(false)
      game.state.step = 'declareAttackers'
      expect(game.activate('owen', { targetCardId: 'dino' }).ok).toBe(false)
      game.state.step = 'precombatMain'
      const done = game.activate('owen', { targetCardId: 'dino' })
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(1, 'owen').rotation).toBe(90)
      game.resolve()
      const choice = game.state.pendingKeywordChoice
      expect(choice.decision.options.map((option: any) => option.value)).toEqual(['reach', 'menace', 'trample', 'haste'])
      game.answer(1, { value: 'menace' })
      expect(keywords(game, 'dino')).toContain('Menace')
      expect(keywords(game, 'dino')).not.toContain('Haste')
    })
  })

  describe('Magus of the Mirror', () => {
    const setup = () => {
      const game = table()
      game.put(1, 'Magus of the Mirror', 'magus')
      game.seats[0].lifeTotal = 3
      game.seats[1].lifeTotal = 17
      return game
    }
    it('exchanges life totals with an opponent during your upkeep, sacrificing itself', () => {
      const game = setup()
      game.state.step = 'upkeep'
      const done = activateOnPlayer(game, 'magus', 2)
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(1, 'magus')).toBeUndefined()
      game.resolve()
      expect([game.seats[0].lifeTotal, game.seats[1].lifeTotal]).toEqual([17, 3])
    })
    it("can't be activated outside your upkeep or during an opponent's upkeep", () => {
      const game = setup()
      expect(activateOnPlayer(game, 'magus', 2).ok).toBe(false)
      game.state.step = 'upkeep'
      game.state.activeSeatId = 2
      expect(activateOnPlayer(game, 'magus', 2).ok).toBe(false)
      expect(game.onBattlefield(1, 'magus')).toBeDefined()
      expect(game.seats[0].lifeTotal).toBe(3)
    })
  })

  describe('Sly Instigator', () => {
    it("makes an opponent's creature unblockable until your next turn and goads it", () => {
      const game = table()
      game.put(1, 'Sly Instigator', 'instigator')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.put(1, 'Hill Giant', 'mine')
      game.put(1, 'Grizzly Bears', 'blocker')
      dry(game, { blue: 1 })
      expect(game.activate('instigator', { targetCardId: 'mine' }).ok).toBe(false)
      const done = game.activate('instigator', { targetCardId: 'theirs' })
      expect(done.ok, done.error).toBe(true)
      game.resolve()
      expect(game.onBattlefield(2, 'theirs').goadedBySeatIds).toEqual([1])
      expect(keywords(game, 'theirs', 2)).toContain("Can't be blocked")
      expect(canBlock(game, 'theirs', 'blocker', 2)).toBe(false)
      expect(game.onBattlefield(1, 'instigator').rotation).toBe(90)
    })
  })

  describe('Boldwyr Intimidator', () => {
    it('lets a creature become a Coward, and Cowards cannot block Warriors', () => {
      const game = table()
      game.put(1, 'Boldwyr Intimidator', 'giant')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'warrior')
      dry(game, { red: 4 })
      const warrior = game.activate('giant', { index: 1, targetCardId: 'warrior' })
      expect(warrior.ok, warrior.error).toBe(true)
      game.resolve()
      expect(canBlock(game, 'warrior', 'bears')).toBe(true)
      const coward = game.activate('giant', { index: 0, targetCardId: 'bears' })
      expect(coward.ok, coward.error).toBe(true)
      game.resolve()
      expect(canBlock(game, 'warrior', 'bears')).toBe(false)
    })
    it("can't pay for the Warrior ability without {2}{R}", () => {
      const game = table()
      game.put(1, 'Boldwyr Intimidator', 'giant')
      game.put(1, 'Hill Giant', 'target')
      dry(game, { red: 2 })
      expect(game.activate('giant', { index: 1, targetCardId: 'target' }).ok).toBe(false)
    })
  })
})

describe("c48c-authored-creature-abilities", () => {
  const makeTable = __imp_table_1
  // C48C: authored creatures with activated or static abilities.
  let cards: Map<string, any>
  const NAMES = ['Hazduhr the Abbot', 'Sanctuary Wall', 'Zhao, the Moon Slayer', 'Tomik, Izzet Sparkmage', 'Serra Angel', 'Hill Giant',
    'Grizzly Bears', 'Lightning Bolt', 'Command Tower', 'Forest', 'Island']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const dry = (game: any, extra: any = {}) => { game.seats[0].manaCounters = { ...none, ...extra } }
  const stats = (game: any, id: string, seat = 1) => { const v = game.view(game.onBattlefield(seat, id)); return [v.power, v.toughness] }
  const activateX = (game: any, cardId: string, targetCardId: string, xValue: number) => activateLandAbility(game.seats, game.state, 1, cardId, 0,
    targetCardId, xValue) as any

  describe('Hazduhr the Abbot', () => {
    it('redirects the next X damage to a white creature you control to itself', () => {
      const game = table()
      game.put(1, 'Hazduhr the Abbot', 'abbot')
      game.put(1, 'Serra Angel', 'angel')
      dry(game, { white: 2, colorless: 2 })
      const done = activateX(game, 'abbot', 'angel', 2)
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(1, 'abbot').rotation).toBe(90)
      game.resolve()
      game.seats[1].manaCounters = { ...none, red: 1 }
      const bolt = game.cast(2, 'Lightning Bolt', 'bolt', { targetCardId: 'angel' })
      expect(bolt.ok, bolt.error).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'abbot').damageMarked).toBe(2)
      expect(game.onBattlefield(1, 'angel').damageMarked).toBe(1)
    })
    it("can't target a creature that isn't white or isn't yours", () => {
      const game = table()
      game.put(1, 'Hazduhr the Abbot', 'abbot')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Serra Angel', 'theirs')
      dry(game, { white: 2, colorless: 2 })
      expect(activateX(game, 'abbot', 'bears', 1).ok).toBe(false)
      expect(activateX(game, 'abbot', 'theirs', 1).ok).toBe(false)
    })
  })

  describe('Sanctuary Wall', () => {
    const setup = (answer: string) => {
      const game = table()
      game.put(1, 'Sanctuary Wall', 'wall')
      game.put(2, 'Hill Giant', 'giant')
      dry(game, { white: 1, colorless: 2 })
      const done = game.activate('wall', { targetCardId: 'giant' })
      expect(done.ok, done.error).toBe(true)
      game.resolve()
      game.answer(1, { value: answer })
      return game
    }
    it('taps a creature and, if you put a stun counter on it, puts one on itself too', () => {
      const game = setup('yes')
      expect(game.onBattlefield(2, 'giant').rotation).toBe(90)
      expect(game.onBattlefield(2, 'giant').stunCounters).toBe(1)
      expect(game.onBattlefield(1, 'wall').stunCounters).toBe(1)
    })
    it('puts no stun counter on itself when you decline', () => {
      const game = setup('no')
      expect(game.onBattlefield(2, 'giant').rotation).toBe(90)
      expect(game.onBattlefield(2, 'giant').stunCounters ?? 0).toBe(0)
      expect(game.onBattlefield(1, 'wall').stunCounters ?? 0).toBe(0)
    })
    it("can't be activated without its mana or while tapped", () => {
      const game = table()
      const wall = game.put(1, 'Sanctuary Wall', 'wall')
      game.put(2, 'Hill Giant', 'giant')
      dry(game, { white: 1, colorless: 1 })
      expect(game.activate('wall', { targetCardId: 'giant' }).ok).toBe(false)
      dry(game, { white: 1, colorless: 2 })
      wall.rotation = 90
      expect(game.activate('wall', { targetCardId: 'giant' }).ok).toBe(false)
    })
  })

  describe('Zhao, the Moon Slayer', () => {
    // The land is on the battlefield as the check reads its characteristics there.
    const entersTapped = (game: any, name: string, id: string) => entersTappedByStatic(game.seats, game.state, game.put(1, name, id))
    it('makes nonbasic lands of any player enter tapped, and not basic lands', () => {
      const game = table()
      game.view(game.put(1, 'Grizzly Bears', 'bears'))
      expect(entersTapped(game, 'Command Tower', 'tower-before')).toBe(false)
      game.put(2, 'Zhao, the Moon Slayer', 'zhao')
      game.view(game.onBattlefield(2, 'zhao'))
      expect(entersTapped(game, 'Command Tower', 'tower')).toBe(true)
      expect(entersTapped(game, 'Forest', 'forest')).toBe(false)
    })
    it('puts a conqueror counter on itself for {7}, and only then are nonbasic lands Mountains', () => {
      const game = table()
      game.put(1, 'Zhao, the Moon Slayer', 'zhao')
      game.put(1, 'Command Tower', 'tower')
      game.put(1, 'Forest', 'forest')
      expect(JSON.stringify(game.view(game.onBattlefield(1, 'tower')))).not.toContain('Mountain')
      dry(game, { colorless: 6 })
      expect(game.activate('zhao').ok).toBe(false)
      dry(game, { colorless: 7 })
      const done = game.activate('zhao')
      expect(done.ok, done.error).toBe(true)
      game.resolve()
      expect(JSON.stringify(game.view(game.onBattlefield(1, 'tower')))).toContain('Mountain')
      expect(JSON.stringify(game.view(game.onBattlefield(1, 'forest')))).not.toContain('Mountain')
    })
  })

  let boltCount = 0
  describe('Tomik, Izzet Sparkmage', () => {
    const bolt = (game: any, seatId: number, target: any) => {
      game.seats[seatId - 1].manaCounters = { ...none, red: 1 }
      const cast = game.cast(seatId, 'Lightning Bolt', `bolt-${boltCount += 1}`, target)
      expect(cast.ok, cast.error).toBe(true)
      // Prowess triggers when the Bolt is cast: resolve every object on the stack.
      for (let guard = 0; guard < 6 && game.state.stack.length; guard += 1) game.resolve()
      expect(game.state.stack).toHaveLength(0)
    }
    it('adds 1 to noncombat damage a source you control deals to an opponent or their permanent', () => {
      const game = table()
      game.put(1, 'Tomik, Izzet Sparkmage', 'tomik')
      game.put(2, 'Serra Angel', 'angel')
      bolt(game, 1, { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(20 - 4)
      // 4 damage kills the 4/4 Angel; the plain 3 damage would not.
      bolt(game, 1, { targetCardId: 'angel' })
      expect(game.onBattlefield(2, 'angel')).toBeUndefined()
    })
    it("doesn't change damage to you or your permanents, or damage from an opponent's source", () => {
      const game = table()
      game.put(1, 'Tomik, Izzet Sparkmage', 'tomik')
      bolt(game, 1, { targetSeatId: 1 })
      expect(game.seats[0].lifeTotal).toBe(20 - 3)
      bolt(game, 2, { targetSeatId: 1 })
      expect(game.seats[0].lifeTotal).toBe(20 - 3 - 3)
      bolt(game, 2, { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(20 - 3)
      game.put(1, 'Serra Angel', 'mine')
      bolt(game, 1, { targetCardId: 'mine' })
      expect(game.onBattlefield(1, 'mine').damageMarked).toBe(3)
    })
    it('does not change combat damage', () => {
      const game = table()
      game.put(1, 'Tomik, Izzet Sparkmage', 'tomik')
      game.put(1, 'Hill Giant', 'giant')
      game.state.step = 'combatDamage'
      game.state.attackers = [{ cardId: 'giant', defenderSeatId: 2 }]
      game.state.blockers = []
      game.onBattlefield(1, 'giant').rotation = 90
      const damage: any = resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(damage.ok, damage.error).toBe(true)
      expect(game.seats[1].lifeTotal).toBe(20 - 3)
    })
  })
})

describe("c48d-authored-creature-abilities", () => {
  const block = __imp_block_4
  const finishBlocks = __imp_finishBlocks_5
  // C48D: authored creatures with activated or static abilities.
  let cards: Map<string, any>
  const NAMES = ['Zul Ashur, Lich Lord', 'Walking Desecration', 'Fumiko the Lowblood', 'Titania, Rugged Rumbler', 'Walking Corpse', 'Hill Giant',
    'Grizzly Bears', 'Serra Angel', 'Murder', 'Island', 'Forest', 'Swamp']
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    // loadCommanderCardMap leaves out the catalog's keyword values and costs.
    const catalog = new Map((await loadCatalogCards({ names: NAMES })).map((card: any) => [card.name, card]))
    for (const name of NAMES) {
      const card = catalog.get(name) as any
      Object.assign(cards.get(name), { keywordValues: card.keywordValues, keywordCosts: card.keywordCosts })
    }
  })
  const table = () => familyTable(cards)
  const stats = (game: any, id: string, seat = 1) => { const v = game.view(game.onBattlefield(seat, id)); return [v.power, v.toughness] }
  const life = (game: any, seatId: number) => game.seats[seatId - 1].lifeTotal
  // Seat 2 casts Murder at the permanent; the ward trigger resolves with the answers.
  const murder = (game: any, id: string, answers: any[] = []) => {
    game.state.activeSeatId = 2
    const cast = game.cast('Murder', { targetCardId: id }, {}, 2)
    expect(cast.ok, cast.error).toBe(true)
    if (game.state.stack.length === 1) game.trigger(cast.events ?? [])
    game.drain(answers)
  }

  describe('Zul Ashur, Lich Lord', () => {
    it('has ward—pay 2 life: paying lets the spell resolve, declining counters it', () => {
      const paid = table()
      paid.put(1, 'Zul Ashur, Lich Lord', 'zul')
      murder(paid, 'zul', ['pay'])
      expect([life(paid, 2), paid.find('zul')]).toEqual([18, undefined])
      const declined = table()
      declined.put(1, 'Zul Ashur, Lich Lord', 'zul')
      murder(declined, 'zul', ['decline'])
      expect([life(declined, 2), Boolean(declined.find('zul'))]).toEqual([20, true])
    })
    it('taps to let you cast a Zombie creature card from your graveyard this turn, and no other card', () => {
      const game = table()
      game.put(1, 'Zul Ashur, Lich Lord', 'zul')
      game.put(1, 'Walking Corpse', 'zombie', 'graveyardCards')
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      game.put(1, 'Walking Corpse', 'theirs', 'graveyardCards')
      game.seats[1].graveyardCards.push(game.seats[0].graveyardCards.pop())
      expect(game.activate('zul', { targetCardId: 'giant' }).ok).toBe(false)
      expect(game.activate('zul', { targetCardId: 'theirs' }).ok).toBe(false)
      const castFromGraveyard = () => {
        game.mana()
        const card = game.seats[0].graveyardCards.find((entry: any) => entry.id === 'zombie')
        return castSpell(game.seats, game.state, 1, 'zombie', getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities,
          { sourceZone: 'graveyardPermission' } as any) as any
      }
      expect(castFromGraveyard().ok).toBe(false)
      game.act('zul', { targetCardId: 'zombie' })
      expect(game.find('zul').rotation).toBe(90)
      const cast = castFromGraveyard()
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('zombie')
    })
  })

  describe('Walking Desecration', () => {
    it('makes creatures of the chosen creature type attack this turn if able, and only those', () => {
      const game = table()
      game.put(1, 'Walking Desecration', 'desecration')
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Hill Giant', 'theirs')
      game.put(1, 'Grizzly Bears', 'bears')
      game.act('desecration', { index: 0 }, ['Giant'])
      expect(game.find('desecration').rotation).toBe(90)
      expect(game.find('giant').mustAttackTurnNumber).toBe(game.state.turnNumber)
      expect(game.find('theirs').mustAttackTurnNumber).toBe(game.state.turnNumber)
      expect(game.find('bears').mustAttackTurnNumber).toBeUndefined()
    })
    it("can't be activated while tapped", () => {
      const game = table()
      game.put(1, 'Walking Desecration', 'desecration').rotation = 90
      expect(game.activate('desecration').ok).toBe(false)
    })
  })

  describe('Fumiko the Lowblood', () => {
    it('forces opponents\' creatures to attack each combat, not its controller\'s', () => {
      const game = table()
      game.put(1, 'Fumiko the Lowblood', 'fumiko')
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Grizzly Bears', 'theirs')
      expect(JSON.stringify(game.view(game.onBattlefield(2, 'theirs')))).toContain('mustAttack')
      expect(JSON.stringify(game.view(game.onBattlefield(1, 'mine')))).not.toContain('mustAttack')
    })
    it('gets +X/+X, X the number of attacking creatures, when it blocks (bushido X)', () => {
      const game = table()
      game.put(2, 'Fumiko the Lowblood', 'fumiko')
      game.put(1, 'Grizzly Bears', 'a')
      game.put(1, 'Hill Giant', 'b')
      game.put(1, 'Serra Angel', 'c')
      game.state.activeSeatId = 1
      game.attack('a', 'b', 'c')
      game.runTo('declareBlockers')
      block(game, 'fumiko', 'a')
      finishBlocks(game)
      game.drain()
      const base = Number(cards.get('Fumiko the Lowblood').power)
      expect(game.view(game.onBattlefield(2, 'fumiko')).power).toBe(base + 3)
    })
  })

  describe('Titania, Rugged Rumbler', () => {
    it('needs an additional cost: discard a card or pay {2}', () => {
      const none = table()
      none.mana()
      const spell = none.put(1, 'Titania, Rugged Rumbler', 'titania', 'handCards')
      none.state.prioritySeatId = 1
      expect(spell).toBeDefined()
      const paid = none.cast('Titania, Rugged Rumbler', {}, { costs: { additionalChoice: 1 }, hybridManaPayments: ['black'] })
      expect(paid.ok, paid.error).toBe(true)
    })
    it('has ward—discard a card or pay {2}', () => {
      const discard = table()
      discard.put(1, 'Titania, Rugged Rumbler', 'titania')
      discard.put(2, 'Hill Giant', 'card', 'handCards')
      murder(discard, 'titania', ['discard'])
      expect(discard.zone(2, 'graveyardCards')).toContain('card')
      expect(discard.find('titania')).toBeUndefined()
      const mana = table()
      mana.put(1, 'Titania, Rugged Rumbler', 'titania')
      murder(mana, 'titania', ['pay', 'pay'])
      expect(mana.find('titania')).toBeUndefined()
      const declined = table()
      declined.put(1, 'Titania, Rugged Rumbler', 'titania')
      murder(declined, 'titania', ['decline'])
      expect(Boolean(declined.find('titania'))).toBe(true)
    })
  })
})

describe("c48e-authored-creature-abilities", () => {
  // C48E: authored creatures with activated or static abilities.
  let cards: Map<string, any>
  const NAMES = ['Khorvath Brightflame', 'Sylvia Brightspear', 'Tonberry', 'Evie Frye', "Varchild's War-Riders", 'White Knight', 'Shivan Dragon',
    'Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Mountain']
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    // loadCommanderCardMap leaves out the catalog's keyword values and costs.
    const catalog = new Map((await loadCatalogCards({ names: NAMES })).map((card: any) => [card.name, card]))
    for (const name of NAMES) {
      const card = catalog.get(name) as any
      Object.assign(cards.get(name), { keywordValues: card.keywordValues, keywordCosts: card.keywordCosts })
    }
  })
  const table = () => familyTable(cards)
  const keywords = (game: any, id: string, seat = 1) => game.view(game.onBattlefield(seat, id)).keywords

  describe('Khorvath Brightflame', () => {
    it('gives Knights you control flying and haste, and no one else', () => {
      const game = table()
      game.put(1, 'Khorvath Brightflame', 'khorvath')
      game.put(1, 'White Knight', 'knight')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'White Knight', 'theirs')
      expect(keywords(game, 'knight')).toEqual(expect.arrayContaining(['Flying', 'Haste']))
      expect(keywords(game, 'bears')).not.toContain('Flying')
      expect(keywords(game, 'theirs', 2)).not.toContain('Flying')
      expect(keywords(game, 'khorvath')).toEqual(expect.arrayContaining(['Flying', 'Haste']))
    })
    it('stops giving them once it leaves', () => {
      const game = table()
      game.put(1, 'Khorvath Brightflame', 'khorvath')
      game.put(1, 'White Knight', 'knight')
      game.kill('khorvath')
      game.drain()
      expect(keywords(game, 'knight')).not.toContain('Flying')
    })
  })

  describe('Sylvia Brightspear', () => {
    it('gives Dragons you control double strike, and no one else', () => {
      const game = table()
      game.put(1, 'Sylvia Brightspear', 'sylvia')
      game.put(1, 'Shivan Dragon', 'dragon')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Shivan Dragon', 'theirs')
      expect(keywords(game, 'dragon')).toContain('Double Strike')
      expect(keywords(game, 'bears')).not.toContain('Double Strike')
      expect(keywords(game, 'theirs', 2)).not.toContain('Double Strike')
      expect(keywords(game, 'sylvia').map((keyword: string) => keyword.toLowerCase())).toContain('double strike')
    })
  })

  describe('Tonberry', () => {
    it('enters tapped with a stun counter', () => {
      const game = table()
      game.run('Tonberry')
      const tonberry = game.find('Tonberry-spell')
      expect(tonberry.rotation).toBe(90)
      expect(tonberry.stunCounters).toBe(1)
    })
    it('has first strike and deathtouch only during your turn', () => {
      const game = table()
      game.put(1, 'Tonberry', 'tonberry')
      expect(keywords(game, 'tonberry')).toEqual(expect.arrayContaining(['First Strike', 'Deathtouch']))
      game.state.activeSeatId = 2
      expect(keywords(game, 'tonberry')).not.toContain('First Strike')
      expect(keywords(game, 'tonberry')).not.toContain('Deathtouch')
    })
  })

  describe('Evie Frye', () => {
    it("makes a creature you control unblockable when you discard a creature card, and not for another card", () => {
      const game = table()
      game.put(1, 'Evie Frye', 'evie')
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      game.put(1, 'Island', 'spare', 'handCards')
      game.act('evie', {}, ['bears', 'giant'])
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
      expect(game.find('evie').rotation).toBe(90)
      expect(keywords(game, 'giant')).toContain("Can't be blocked")
    })
    it("doesn't trigger when the discarded card is not a creature, and costs {1} and a tap", () => {
      const game = table()
      game.put(1, 'Evie Frye', 'evie')
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Island', 'spare', 'handCards')
      game.act('evie', {}, ['spare'])
      expect(game.zone(1, 'graveyardCards')).toContain('spare')
      expect(keywords(game, 'giant')).not.toContain("Can't be blocked")
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      game.find('evie').rotation = 0
      expect(game.activate('evie').ok).toBe(true)
    })
  })

  describe("Varchild's War-Riders", () => {
    const upkeep = (game: any) => { game.step('untap'); }
    it('has an opponent create a Survivor for each age counter, or is sacrificed', () => {
      const game = table()
      game.put(1, "Varchild's War-Riders", 'riders')
      upkeep(game)
      game.drain(['pay'])
      expect(game.find('riders').ageCounters ?? game.find('riders').counters?.age).toBe(1)
      expect(game.tokens(2, 'Survivor')).toHaveLength(1)
      upkeep(game)
      game.drain(['pay'])
      expect(game.tokens(2, 'Survivor')).toHaveLength(3)
      expect(game.tokens(1, 'Survivor')).toHaveLength(0)
      upkeep(game)
      game.drain(['decline'])
      expect(game.find('riders')).toBeUndefined()
      expect(game.tokens(2, 'Survivor')).toHaveLength(3)
    })
  })
})

describe("c48f-authored-creature-abilities", () => {
  // C48F: authored creatures with activated or static abilities.
  let cards: Map<string, any>
  const NAMES = ['Valentina Allegra de Fontaine', 'Boomerang, Blade Flinger', 'Black Widow, Natasha Romanoff', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Swamp']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards)
  const subtypes = (game: any, id: string, seat = 1) => JSON.stringify(game.view(game.onBattlefield(seat, id)))

  describe('Valentina Allegra de Fontaine', () => {
    it('makes your other Villains Heroes in addition to their other types, and not itself or an opponent\'s', () => {
      const game = table()
      game.put(1, 'Valentina Allegra de Fontaine', 'valentina')
      game.put(1, 'Boomerang, Blade Flinger', 'villain')
      game.put(2, 'Boomerang, Blade Flinger', 'theirs')
      expect(subtypes(game, 'villain')).toContain('Hero')
      expect(subtypes(game, 'villain')).toContain('Villain')
      expect(subtypes(game, 'valentina')).not.toContain('Hero')
      expect(subtypes(game, 'theirs', 2)).not.toContain('Hero')
    })
    it('has a target Hero you control connive: draw, discard, and a +1/+1 counter for a nonland card', () => {
      const game = table()
      game.put(1, 'Valentina Allegra de Fontaine', 'valentina')
      game.put(1, 'Black Widow, Natasha Romanoff', 'hero')
      game.put(1, 'Hill Giant', 'nonland', 'handCards')
      const handBefore = game.seats[0].handCards.length
      game.act('valentina', { targetCardId: 'hero' }, ['nonland'])
      expect(game.find('valentina').rotation).toBe(90)
      expect(game.seats[0].handCards).toHaveLength(handBefore)
      expect(game.zone(1, 'graveyardCards')).toContain('nonland')
      expect(game.find('hero').plusOneCounters).toBe(1)
    })
    it('gives no counter for a land card, and cannot target a non-Hero or run outside sorcery speed', () => {
      const game = table()
      game.put(1, 'Valentina Allegra de Fontaine', 'valentina')
      game.put(1, 'Black Widow, Natasha Romanoff', 'hero')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Forest', 'land', 'handCards')
      expect(game.activate('valentina', { targetCardId: 'bears' }).ok).toBe(false)
      game.state.step = 'declareAttackers'
      expect(game.activate('valentina', { targetCardId: 'hero' }).ok).toBe(false)
      game.state.step = 'precombatMain'
      game.act('valentina', { targetCardId: 'hero' }, ['land'])
      expect(game.zone(1, 'graveyardCards')).toContain('land')
      expect(game.find('hero').plusOneCounters ?? 0).toBe(0)
    })
  })
})

describe("c49a-authored-spells-charms-and-ties", () => {
  // C49A: Sapphire Charm's three modes.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })
  const table = () => familyTable(cards)

  describe('C49A Sapphire Charm', () => {
    it('draws a card for the target player at the next upkeep', () => {
      const game = table()
      game.run('Sapphire Charm', { targetSeatId: 2 }, { modeIndexes: [0] })
      expect(game.seats[1].handCards).toHaveLength(0)
      game.trigger([{ type: 'turn-upkeep-begins', seatId: 1 }])
      game.drain()
      expect(game.seats[1].handCards).toHaveLength(1)
      expect(game.seats[0].handCards).toHaveLength(0)
    })
    it('gives a creature flying until end of turn', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      game.run('Sapphire Charm', { targetCardId: 'giant' }, { modeIndexes: [1] })
      expect(game.view(game.find('giant')).keywords).toContain('Flying')
    })
    it('phases out only a creature an opponent controls', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast('Sapphire Charm', { targetCardId: 'mine' }, { modeIndexes: [2] }).ok).toBe(false)
      game.seats[0].handCards = []
      game.run('Sapphire Charm', { targetCardId: 'giant' }, { modeIndexes: [2] })
      // It left the battlefield's view (phased out) and waits in its controller's phased-out group.
      expect(game.find('giant')).toBeUndefined()
      expect(game.seats[1].phasedOutPermanentGroups.map((group: any) => group.id)).toEqual(['giant'])
      expect(game.find('mine')).toBeDefined()
      expect(game.seats[0].phasedOutPermanentGroups ?? []).toHaveLength(0)
    })
  })
})

describe("c49a-authored-spells-escalate-damage-and-counts", () => {
  const family = __imp_family_6
  // C49A: escalate modes, tripled damage, a goad with a block lock, a counter that discovers, a chosen number against power, a flashback X mill and a random discard that pumps.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Ornithopter', 'Craw Wurm', 'Wind Drake', 'Shock', 'Lightning Bolt', 'Forest', 'Island', 'Mountain', 'Ethereal Haze', 'Sol Ring', 'Elite Vanguard']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })
  const table = () => familyTable(cards)
  const deckOf = (game: any, names: string[]) => { game.seats[0].mainDeck = names.map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${index}`, ownerSeatId: 1 })) }

  describe('C49A spells', () => {
    it('Savage Alliance: any of three modes, each with its own target', () => {
      const game = table()
      game.put(2, 'Craw Wurm', 'wurm')
      game.put(2, 'Elite Vanguard', 'vanguard')
      game.put(1, 'Grizzly Bears', 'mine')
      const cast = game.cast('Savage Alliance', {}, { modeIndexes: [0, 1, 2], modeTargets: { 0: { targetSeatId: 2 }, 1: { targetCardId: 'wurm' }, 2: { targetSeatId: 2 } } })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.view(game.find('wurm')).keywords).toContain('Trample')
      expect(game.find('wurm').damageMarked).toBe(3)
      expect(game.find('vanguard')).toBeUndefined()
      expect(game.find('mine').damageMarked).toBe(0)
      expect(game.view(game.find('mine')).keywords ?? []).not.toContain('Trample')
      const lone = table()
      lone.put(1, 'Grizzly Bears', 'mine')
      lone.put(2, 'Craw Wurm', 'wurm')
      lone.run('Savage Alliance', {}, { modeIndexes: [1], modeTargets: { 1: { targetCardId: 'wurm' } } })
      expect(lone.find('wurm').damageMarked).toBe(2)
      // The third mode needs an opponent; two modes cost {1} more than one.
      expect(lone.cast('Savage Alliance', {}, { modeIndexes: [2], modeTargets: { 2: { targetSeatId: 1 } } }).ok).toBe(false)
      const poor = table()
      poor.put(2, 'Craw Wurm', 'wurm')
      for (const seat of poor.seats) for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = 0
      poor.seats[0].manaCounters.red = 1
      poor.seats[0].manaCounters.colorless = 2
      const spell = { ...structuredClone(cards.get('Savage Alliance')), id: 'sa-hand', ownerSeatId: 1 }
      poor.seats[0].handCards.push(spell)
      const two = castSpell(poor.seats, poor.state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities,
        { modeIndexes: [0, 1], modeTargets: { 0: { targetSeatId: 2 }, 1: { targetCardId: 'wurm' } } }) as any
      expect(two.ok).toBe(false)
    })
    it("Isengard Unleashed: damage can't be prevented, and your sources deal triple to opponents and their permanents", () => {
      const game = table()
      game.put(1, 'Hill Giant', 'mine')
      game.put(2, 'Hill Giant', 'theirs')
      game.put(2, 'Craw Wurm', 'wurm')
      game.run('Ethereal Haze')
      game.run('Isengard Unleashed')
      const hit = (sourceCardId: string, to: { seat?: number, card?: string }, amount: number) => {
        refreshBattlefieldRuleEffects(game.seats, game.state)
        const events: any[] = []
        expect(dealDamageForRules(game.seats, game.state, { sourceCardId, controllerSeatId: game.seatOf(sourceCardId) },
          { sourceCardId, ...(to.card ? { targetCardId: to.card } : { targetSeatId: to.seat }) }, events, () => amount)).toBeUndefined()
      }
      hit('mine', { seat: 2 }, 2)
      expect(game.seats[1].lifeTotal).toBe(14)
      hit('mine', { card: 'wurm' }, 1)
      expect(game.find('wurm').damageMarked).toBe(3)
      hit('theirs', { seat: 1 }, 2)
      expect(game.seats[0].lifeTotal).toBe(18)
      hit('theirs', { card: 'mine' }, 2)
      expect(game.find('mine').damageMarked).toBe(2)
      // Flashback {4}{R}{R}{R} from the graveyard.
      const back = table()
      const card = { ...structuredClone(cards.get('Isengard Unleashed')), id: 'iu-gy', ownerSeatId: 1 }
      back.seats[0].graveyardCards.push(card)
      back.seats[0].manaCounters.red = 7
      back.seats[0].manaCounters.colorless = 7
      const cast = castSpell(back.seats, back.state, 1, card.id, getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'graveyard' }) as any
      expect(cast.ok, cast.error).toBe(true)
    })
    it("Taunt from the Rampart: goads and locks blocks for only the opponents' creatures", () => {
      const game = table()
      game.put(2, 'Hill Giant', 'theirs')
      game.put(2, 'Serra Angel', 'angel')
      game.put(1, 'Grizzly Bears', 'mine')
      game.run('Taunt from the Rampart')
      for (const id of ['theirs', 'angel']) {
        expect(game.view(game.find(id)).keywords).toContain("Can't block")
        expect(game.find(id).goadedBySeatIds).toEqual([1])
      }
      expect(game.view(game.find('mine')).keywords ?? []).not.toContain("Can't block")
      expect(game.find('mine').goadedBySeatIds ?? []).toEqual([])
    })
    it("Hurl into History: counters an artifact or creature spell and discovers its mana value", () => {
      const game = table()
      deckOf(game, ['Island', 'Lightning Bolt', 'Grizzly Bears', 'Mountain'])
      game.state.activeSeatId = 2
      const bears = game.castRaw(2, 'Grizzly Bears', 'bears-spell')
      expect(bears.ok, bears.error).toBe(true)
      const stackId = game.state.stack[0].id
      const shock = game.castRaw(2, 'Shock', 'shock-spell', { targetSeatId: 1 })
      expect(shock.ok, shock.error).toBe(true)
      const shockId = game.state.stack[1].id
      expect(game.cast('Hurl into History', { targetStackObjectId: shockId, stackObjectId: shockId }).ok).toBe(false)
      const cast = game.cast('Hurl into History', { targetStackObjectId: stackId, stackObjectId: stackId })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.state.stack.map((item: any) => item.sourceCardId)).not.toContain('bears-spell')
      expect(game.seats[1].graveyardCards.map((card: any) => card.name)).toContain('Grizzly Bears')
      // Discover 2 (the Bears' mana value): the first nonland card within 2 is exiled and offered; the Mountain on top is a land.
      expect(game.seats[0].pendingDiscover).toMatchObject({ manaValue: 2, card: { name: 'Grizzly Bears' }, exiledCount: 2 })
    })
    it('Expel the Interlopers destroys the creatures with power at least the chosen number', () => {
      for (const [chosen, left] of [[3, ['bears', 'wall']], [0, []], [5, ['bears', 'wall', 'giant', 'angel']]] as const) {
        const game = table()
        game.put(1, 'Grizzly Bears', 'bears')
        game.put(1, 'Ornithopter', 'wall')
        game.put(2, 'Hill Giant', 'giant')
        game.put(2, 'Serra Angel', 'angel')
        game.run('Expel the Interlopers', {}, {}, [String(chosen)])
        const alive = ['bears', 'wall', 'giant', 'angel'].filter((id) => game.find(id))
        expect(alive, `chosen ${chosen}`).toEqual(chosen === 3 ? ['bears', 'wall'] : left)
      }
    })
    it('Increasing Confusion mills X, or twice X when flashed back', () => {
      const hand = table()
      deckOf(hand, ['Island', 'Island', 'Island', 'Island', 'Island', 'Island', 'Island', 'Island'])
      const cast = hand.cast('Increasing Confusion', { targetSeatId: 1 }, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      hand.drain()
      expect(hand.seats[0].mainDeck).toHaveLength(6)
      const back = table()
      deckOf(back, ['Island', 'Island', 'Island', 'Island', 'Island', 'Island', 'Island', 'Island'])
      const card = { ...structuredClone(cards.get('Increasing Confusion')), id: 'ic-gy', ownerSeatId: 1 }
      back.seats[0].graveyardCards.push(card)
      const flashed = castSpell(back.seats, back.state, 1, card.id, getCardSpellDefinition(card), { targetSeatId: 1 }, getBattlefieldTriggeredAbilities, { sourceZone: 'graveyard', xValue: 2 }) as any
      expect(flashed.ok, flashed.error).toBe(true)
      back.drain()
      expect(back.seats[0].mainDeck).toHaveLength(4)
    })
    it('Rites of Initiation discards the chosen number at random and pumps for each', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      for (const id of ['a', 'b', 'c']) game.put(1, 'Forest', id, 'handCards')
      const power = game.view(game.find('bears')).power
      game.run('Rites of Initiation', {}, {}, ['2'])
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(game.seats[0].graveyardCards.filter((card: any) => card.name === 'Forest')).toHaveLength(2)
      expect(game.view(game.find('bears')).power).toBe(power + 2)
      expect(game.view(game.find('giant')).power).toBe(3)
      const none = table()
      none.put(1, 'Grizzly Bears', 'bears')
      none.put(1, 'Forest', 'a', 'handCards')
      none.run('Rites of Initiation', {}, {}, ['0'])
      expect(none.seats[0].handCards).toHaveLength(1)
      expect(none.view(none.find('bears')).power).toBe(power)
    })
  })
})

describe("c49a-authored-spells-grants-modes-and-payments", () => {
  const family = __imp_family_7
  // C49A: grants until end of turn, entwine modes, a payment that changes the damage, an exchange of life totals and a combat steal.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Wind Drake', 'Craw Wurm', 'Forest', 'Island', 'Mountain', 'Plains', 'Swamp', 'Elite Vanguard']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })
  const table = () => familyTable(cards)

  describe('C49A spells', () => {
    it('Run Wild: trample and a regeneration ability until end of turn', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast('Run Wild', {}).ok).toBe(false)
      game.run('Run Wild', { targetCardId: 'bears' })
      expect(game.view(game.find('bears')).keywords).toContain('Trample')
      expect(game.view(game.find('giant')).keywords ?? []).not.toContain('Trample')
      // The granted "{G}: Regenerate this creature.": paid, the next destruction taps it instead.
      game.act('bears')
      game.kill('bears')
      expect(game.find('bears')).toBeDefined()
      expect(game.find('bears').rotation).toBe(90)
      game.kill('bears')
      expect(game.find('bears')).toBeUndefined()
      const other = table()
      other.put(2, 'Hill Giant', 'giant')
      other.put(1, 'Grizzly Bears', 'bears')
      other.run('Run Wild', { targetCardId: 'bears' })
      expect(other.activate('giant').ok).toBe(false)
    })
    it("Touch of Vitae: haste, a once-only untap, and a card at the next upkeep", () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Touch of Vitae', { targetCardId: 'bears' })
      expect(game.view(game.find('bears')).keywords).toContain('Haste')
      // The granted "{0}: Untap this creature. Activate only once.".
      game.find('bears').rotation = 90
      game.act('bears')
      expect(game.find('bears').rotation).toBe(0)
      game.find('bears').rotation = 90
      expect(game.activate('bears').ok).toBe(false)
      expect(game.find('bears').rotation).toBe(90)
      // The card comes at the next turn's upkeep, not now.
      expect(game.seats[0].handCards).toHaveLength(0)
      const library = game.seats[0].mainDeck.length
      game.trigger([{ type: 'turn-upkeep-begins', seatId: 2 }])
      game.drain()
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(game.seats[0].mainDeck).toHaveLength(library - 1)
      game.trigger([{ type: 'turn-upkeep-begins', seatId: 1 }])
      game.drain()
      expect(game.seats[0].handCards).toHaveLength(1)
    })
    it('Journey of Discovery: one mode, or both with entwine', () => {
      const deck = (game: any, names: string[]) => { game.seats[0].mainDeck = names.map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${index}`, ownerSeatId: 1 })) }
      const found = (game: any) => {
        const pending = game.seats[0].pendingLandcycling
        expect(pending).toBeTruthy()
        expect(pending.candidateCardIds).toEqual(['lib-0', 'lib-1', 'lib-2'])
        expect(pending.candidateCardIds).not.toContain('lib-3')
        for (const id of ['lib-0', 'lib-2']) expect(resolveLandcycling(game.seats[0], id, () => 0, false, game.state, game.seats).ok).toBe(true)
        if (game.seats[0].pendingLandcycling) resolveLandcycling(game.seats[0], null, () => 0, true, game.state, game.seats)
        if (game.state.stack.length) game.resolve()
      }
      const search = table()
      deck(search, ['Forest', 'Forest', 'Island', 'Hill Giant'])
      const cast = search.cast('Journey of Discovery', {}, { modeIndexes: [0] })
      expect(cast.ok, cast.error).toBe(true)
      search.resolve()
      found(search)
      expect(search.seats[0].handCards.map((card: any) => card.id).sort()).toEqual(['lib-0', 'lib-2'])
      expect(search.state.additionalLandPlaysThisTurn ?? 0).toBe(0)
      const lands = table()
      lands.run('Journey of Discovery', {}, { modeIndexes: [1] })
      expect(lands.state.additionalLandPlaysThisTurn).toBe(2)
      expect(lands.seats[0].handCards).toHaveLength(0)
      const both = table()
      deck(both, ['Forest', 'Forest', 'Island', 'Hill Giant'])
      const entwined = both.cast('Journey of Discovery', {}, { entwine: true })
      expect(entwined.ok, entwined.error).toBe(true)
      both.resolve()
      found(both)
      expect(both.state.additionalLandPlaysThisTurn).toBe(2)
      expect(both.seats[0].handCards).toHaveLength(2)
    })
    it('Rhystic Lightning: 4 damage, or 2 if the controller pays {2}', () => {
      for (const [answer, damage] of [['decline', 4], ['pay', 2]] as const) {
        const creature = table()
        creature.put(2, 'Craw Wurm', 'wurm')
        creature.run('Rhystic Lightning', { targetCardId: 'wurm' }, {}, [answer])
        expect(creature.find('wurm') ? creature.find('wurm').damageMarked : 4, answer).toBe(damage)
        const player = table()
        player.run('Rhystic Lightning', { targetSeatId: 2 }, {}, [answer])
        expect(player.seats[1].lifeTotal, answer).toBe(20 - damage)
      }
    })
    it("Psychic Transfer: exchanges life totals only when the difference is 5 or less", () => {
      const close = table()
      close.seats[0].lifeTotal = 12
      close.seats[1].lifeTotal = 17
      close.run('Psychic Transfer', { targetSeatId: 2 })
      expect([close.seats[0].lifeTotal, close.seats[1].lifeTotal]).toEqual([17, 12])
      const far = table()
      far.seats[0].lifeTotal = 12
      far.seats[1].lifeTotal = 18
      far.run('Psychic Transfer', { targetSeatId: 2 })
      expect([far.seats[0].lifeTotal, far.seats[1].lifeTotal]).toEqual([12, 18])
      const reverse = table()
      reverse.seats[0].lifeTotal = 17
      reverse.seats[1].lifeTotal = 12
      reverse.run('Psychic Transfer', { targetSeatId: 2 })
      expect([reverse.seats[0].lifeTotal, reverse.seats[1].lifeTotal]).toEqual([12, 17])
    })
    it('Disharmony: only before blockers; untaps, removes from combat and steals the attacker', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      game.state.step = 'declareAttackers'
      game.state.activeSeatId = 2
      game.state.attackers = [{ cardId: 'giant', seatId: 2 }]
      game.find('giant').rotation = 90
      const cast = game.cast('Disharmony', { targetCardId: 'giant' })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.seatOf('giant')).toBe(1)
      expect(game.find('giant').rotation).toBe(0)
      expect(JSON.stringify(game.state.attackers)).not.toContain('giant')
      const late = table()
      late.put(2, 'Hill Giant', 'giant')
      late.state.step = 'declareBlockers'
      late.state.attackers = [{ cardId: 'giant', seatId: 2 }]
      expect(late.cast('Disharmony', { targetCardId: 'giant' }).ok).toBe(false)
    })
  })
})

describe("c49a-authored-spells-turn-effects", () => {
  const family = __imp_family_8
  // C49A: instants and sorceries with a turn-long or one-shot effect.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Wind Drake', 'Craw Wurm', 'Russet Wolves', 'Werewolf Pack Leader', 'Forest', 'Island', 'Mountain', 'Cloud Sprite', 'White Knight']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })
  const table = () => familyTable(cards)
  const life = (game: any, seatId: number) => game.seats[seatId - 1].lifeTotal

  describe('C49A spells', () => {
    it('Summer Bloom allows three additional land plays', () => {
      const game = table()
      expect(game.state.additionalLandPlaysThisTurn ?? 0).toBe(0)
      game.run('Summer Bloom')
      expect(game.state.additionalLandPlaysThisTurn).toBe(3)
    })
    it('Solar Blaze and Wave of Reckoning: each creature deals damage to itself equal to its power', () => {
      for (const name of ['Solar Blaze', 'Wave of Reckoning']) {
        const game = table()
        game.put(1, 'Grizzly Bears', 'bears')
        game.put(2, 'Ornithopter', 'wall')
        game.put(2, 'Serra Angel', 'angel')
        game.put(2, 'Hill Giant', 'giant')
        game.run(name)
        expect(game.find('bears'), name).toBeUndefined()
        expect(game.find('giant'), name).toBeUndefined()
        expect(game.find('angel'), name).toBeUndefined()
        expect(game.find('wall'), name).toBeDefined()
        expect(game.find('wall').damageMarked, name).toBe(0)
      }
    })
    it("Mana Vapors: the target player's lands skip their next untap", () => {
      const game = table()
      expect(game.cast('Mana Vapors', {}).ok).toBe(false)
      game.run('Mana Vapors', { targetSeatId: 2 })
      expect(JSON.stringify(game.state.playerEffects ?? game.state)).toContain('landsDontUntapNextUntapStep')
    })
    it('Moonlight Hunt: only your Wolves and Werewolves deal damage, to a creature you do not control', () => {
      const game = table()
      game.put(1, 'Russet Wolves', 'wolves')
      game.put(1, 'Werewolf Pack Leader', 'leader')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Ornithopter', 'flyer')
      game.put(2, 'Russet Wolves', 'theirs')
      game.put(2, 'Craw Wurm', 'wurm')
      expect(game.cast('Moonlight Hunt', { targetCardId: 'bears' }).ok).toBe(false)
      game.seats[0].handCards = []
      // Wolves 3 power, Werewolf Pack Leader 3 power: 6 damage kills a 6/4; the Grizzly Bears (2) and their Wolves do not count.
      const power = game.view(game.find('wolves')).power + game.view(game.find('leader')).power
      expect(power).toBeGreaterThanOrEqual(4)
      game.run('Moonlight Hunt', { targetCardId: 'wurm' })
      expect(game.find('wurm')).toBeUndefined()
      expect(game.find('theirs').damageMarked).toBe(0)
      const lone = table()
      lone.put(1, 'Russet Wolves', 'wolves')
      lone.put(1, 'Grizzly Bears', 'bears')
      lone.put(2, 'Craw Wurm', 'wurm')
      lone.run('Moonlight Hunt', { targetCardId: 'wurm' })
      expect(lone.find('wurm').damageMarked).toBe(lone.view(lone.find('wolves')).power)
    })
    it("Ember Gale: the player's creatures can't block and white and blue ones take 1 damage", () => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel')
      game.put(2, 'Wind Drake', 'sprite')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(1, 'Wind Drake', 'mine')
      game.run('Ember Gale', { targetSeatId: 2 })
      expect(game.find('angel').damageMarked).toBe(1)
      expect(game.find('sprite').damageMarked).toBe(1)
      expect(game.find('bears').damageMarked).toBe(0)
      expect(game.find('mine').damageMarked).toBe(0)
      expect(game.view(game.find('bears')).keywords).toContain("Can't block")
      expect(game.view(game.find('mine')).keywords ?? []).not.toContain("Can't block")
    })
  })
})

describe("c49b-authored-spells-exile-instead-and-control", () => {
  const family = __imp_family_9
  // C49B: sweepers that exile what dies this turn, Worst Fears, and the Changeling spells that give or take all creature types.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Elite Vanguard', 'Ornithopter', 'Island', 'Swamp']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })
  const table = () => familyTable(cards)
  const names = (game: any, seatId: number, zone: 'graveyardCards' | 'exileCards') => game.seats[seatId - 1][zone].map((card: any) => card.name)

  describe('C49B -2/-2 and exile instead', () => {
    it('Malicious Malfunction and Flaying Tendrils: every creature that would die this turn is exiled, ones that enter later too', () => {
      for (const name of ['Malicious Malfunction', 'Flaying Tendrils']) {
        const game = table()
        game.put(1, 'Grizzly Bears', 'mine')
        game.put(2, 'Elite Vanguard', 'theirs')
        game.put(2, 'Serra Angel', 'angel')
        game.run(name)
        expect(game.find('mine'), name).toBeUndefined()
        expect(game.find('theirs'), name).toBeUndefined()
        expect(names(game, 1, 'exileCards'), name).toContain('Grizzly Bears')
        expect(names(game, 2, 'exileCards'), name).toContain('Elite Vanguard')
        expect(names(game, 1, 'graveyardCards'), name).not.toContain('Grizzly Bears')
        expect(game.view(game.find('angel')).toughness, name).toBe(2)
        // A creature that enters later this turn is exiled too.
        game.put(2, 'Hill Giant', 'late')
        game.kill('late')
        expect(names(game, 2, 'exileCards'), name).toContain('Hill Giant')
        game.kill('angel')
        expect(names(game, 2, 'exileCards'), name).toContain('Serra Angel')
      }
    })
    it("Malicious Eclipse: only a creature an opponent controls is exiled", () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(1, 'Serra Angel', 'angel')
      game.put(2, 'Elite Vanguard', 'theirs')
      game.run('Malicious Eclipse')
      expect(names(game, 1, 'graveyardCards')).toContain('Grizzly Bears')
      expect(names(game, 1, 'exileCards')).not.toContain('Grizzly Bears')
      expect(names(game, 2, 'exileCards')).toContain('Elite Vanguard')
      game.kill('angel')
      expect(names(game, 1, 'graveyardCards')).toContain('Serra Angel')
    })
    it("Worst Fears: you control the target player's next turn and the spell is exiled", () => {
      const game = table()
      expect(game.cast('Worst Fears', {}).ok).toBe(false)
      game.run('Worst Fears', { targetSeatId: 2 })
      expect(game.state.pendingPlayerControlEffects).toMatchObject([{ controllerSeatId: 1, targetSeatId: 2 }])
      expect(names(game, 1, 'exileCards')).toContain('Worst Fears')
      expect(names(game, 1, 'graveyardCards')).not.toContain('Worst Fears')
    })
  })

  describe('C49B all creature types until end of turn', () => {
    const view = (game: any, id: string) => game.view(game.find(id))
    it('Nameless Inversion: +3/-3 and no creature types, on one target', () => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel')
      game.put(2, 'Elite Vanguard', 'other')
      expect(view(game, 'angel').typeLine).toContain('Angel')
      expect(game.cast('Nameless Inversion', {}).ok).toBe(false)
      game.run('Nameless Inversion', { targetCardId: 'angel' })
      expect([view(game, 'angel').power, view(game, 'angel').toughness]).toEqual([7, 1])
      expect(view(game, 'angel').typeLine).not.toContain('Angel')
      expect(view(game, 'other').typeLine).toContain('Soldier')
      expect([view(game, 'other').power, view(game, 'other').toughness]).toEqual([2, 1])
    })
    it('Wings of Velis Vel: base 4/4, flying and every creature type', () => {
      const game = table()
      game.put(2, 'Elite Vanguard', 'guard')
      game.put(2, 'Hill Giant', 'giant')
      game.run('Wings of Velis Vel', { targetCardId: 'guard' })
      const guard = view(game, 'guard')
      expect([guard.power, guard.toughness]).toEqual([4, 4])
      expect(guard.keywords).toContain('Flying')
      expect(guard.allCreatureTypes).toBe(true)
      expect(view(game, 'giant').allCreatureTypes).toBeFalsy()
      expect(view(game, 'giant').keywords ?? []).not.toContain('Flying')
    })
    it('Blades of Velis Vel: up to two targets each get +2/+0 and every creature type', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Serra Angel', 'angel')
      game.run('Blades of Velis Vel', { targetCardIds: ['bears', 'giant'] })
      expect([view(game, 'bears').power, view(game, 'giant').power, view(game, 'angel').power]).toEqual([4, 5, 4])
      expect(view(game, 'bears').allCreatureTypes).toBe(true)
      expect(view(game, 'giant').allCreatureTypes).toBe(true)
      expect(view(game, 'angel').allCreatureTypes).toBeFalsy()
    })
  })
})

describe("c49b-authored-spells-reveals-and-reflexive-damage", () => {
  const family = __imp_family_10
  // C49B: Calibrated Blast reveals to a nonland card and its reflexive trigger chooses a target; Genesis Wave reveals X cards and puts permanents with mana value X or less onto the battlefield.
  const OTHERS = ['Island', 'Forest', 'Lightning Bolt', 'Serra Angel', 'Hill Giant', 'Grizzly Bears', 'Sol Ring', 'Acidic Slime', 'Divination', 'Elite Vanguard', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })
  const table = () => familyTable(cards)
  // The top of the library is the end of the array.
  const library = (game: any, names: string[]) => { game.seats[0].mainDeck = names.map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${index}`, ownerSeatId: 1 })).reverse() }

  describe('C49B Calibrated Blast', () => {
    const cast = (game: any, answers: string[]) => {
      const result = game.cast('Calibrated Blast', {})
      expect(result.ok, result.error).toBe(true)
      const resolved = game.resolve()
      game.trigger(resolved.events ?? [])
      expect(game.offered().length).toBeGreaterThan(0)
      game.drain(answers)
    }
    it('reveals to the first nonland card and deals damage equal to its mana value', () => {
      for (const [name, damage] of [['Lightning Bolt', 1], ['Serra Angel', 5]] as const) {
        const game = table()
        library(game, ['Island', 'Island', name, 'Forest', 'Forest'])
        cast(game, ['2'])
        expect(game.seats[1].lifeTotal, name).toBe(20 - damage)
        // The revealed cards (two Islands and the nonland card) are the bottom three; the Forests stay on top.
        const deck = game.seats[0].mainDeck.map((card: any) => card.name)
        expect(deck.slice(0, 3).sort(), name).toEqual(['Island', 'Island', name].sort())
        expect(deck.slice(3), name).toEqual(['Forest', 'Forest'])
      }
    })
    it('can target a creature, and does nothing when no nonland card is revealed', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      library(game, ['Island', 'Lightning Bolt', 'Forest'])
      cast(game, ['giant'])
      expect(game.find('giant').damageMarked).toBe(1)
      const lands = table()
      library(lands, ['Island', 'Forest', 'Island'])
      const result = lands.cast('Calibrated Blast', {})
      expect(result.ok, result.error).toBe(true)
      lands.trigger(lands.resolve().events ?? [])
      expect(lands.state.pendingKeywordChoice).toBeNull()
      expect(lands.state.stack).toHaveLength(0)
      expect(lands.seats[0].mainDeck).toHaveLength(3)
      expect(lands.seats[1].lifeTotal).toBe(20)
    })
  })

  describe('C49B Genesis Wave', () => {
    const wave = (x: number, answers: (string | string[])[]) => {
      const game = table()
      // The top of the library first: Grizzly Bears (2), Serra Angel (5), Divination (a sorcery, 3), Sol Ring (1), Island (0), then cards below the revealed ones.
      library(game, ['Grizzly Bears', 'Serra Angel', 'Divination', 'Sol Ring', 'Island', 'Hill Giant', 'Forest'])
      const cast = game.cast('Genesis Wave', {}, { xValue: x })
      expect(cast.ok, cast.error).toBe(true)
      game.drain(answers)
      return game
    }
    const onField = (game: any) => game.seats[0].battlefieldCards.map((card: any) => card.name).sort()
    const yard = (game: any) => game.seats[0].graveyardCards.map((card: any) => card.name).filter((name: string) => name !== 'Genesis Wave').sort()
    it('X = 3 reveals three cards and may put the permanents with mana value 3 or less onto the battlefield', () => {
      const game = wave(3, [['lib-0']])
      expect(onField(game)).toEqual(['Grizzly Bears'])
      // The Serra Angel (mana value 5) and the Divination (not a permanent) were revealed and go to the graveyard.
      expect(yard(game)).toEqual(['Divination', 'Serra Angel'])
      expect(game.seats[0].mainDeck.map((card: any) => card.name)).toEqual(['Forest', 'Hill Giant', 'Island', 'Sol Ring'])
    })
    it('X = 5 reveals five cards; a card above X or not a permanent can not be chosen, and choosing none sends all to the graveyard', () => {
      const all = wave(5, [['lib-0', 'lib-1', 'lib-3', 'lib-4']])
      expect(onField(all)).toEqual(['Grizzly Bears', 'Island', 'Serra Angel', 'Sol Ring'])
      expect(yard(all)).toEqual(['Divination'])
      const none = wave(5, [[]])
      expect(onField(none)).toEqual([])
      expect(yard(none)).toEqual(['Divination', 'Grizzly Bears', 'Island', 'Serra Angel', 'Sol Ring'])
      const refused = table()
      library(refused, ['Grizzly Bears', 'Serra Angel', 'Divination', 'Sol Ring', 'Island'])
      expect(refused.cast('Genesis Wave', {}, { xValue: 3 }).ok).toBe(true)
      refused.resolve()
      // Serra Angel (mana value 5) and Divination are not offered at X = 3.
      expect(refused.offered()).toEqual(['lib-0'])
    })
  })

  describe('C49B Expand the Sphere', () => {
    // The top six: Island, Forest, Mountain (lands) and Grizzly Bears, Sol Ring, Divination, then Hill Giant below.
    const sphere = (chosen: string[]) => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.find('bears').plusOneCounters = 1
      library(game, ['Island', 'Forest', 'Grizzly Bears', 'Mountain', 'Sol Ring', 'Divination', 'Hill Giant'])
      const cast = game.cast('Expand the Sphere', {})
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.offered()).toEqual(['lib-0', 'lib-1', 'lib-3'])
      game.answer(1, { values: chosen, cardIds: chosen })
      if (game.state.stack.length && !game.state.pendingKeywordChoice) game.resolve()
      return game
    }
    it('puts two lands onto the battlefield tapped and does not proliferate', () => {
      const game = sphere(['lib-0', 'lib-3'])
      expect(game.state.pendingKeywordChoice).toBeNull()
      const lands = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Island' || card.name === 'Mountain')
      expect(lands).toHaveLength(2)
      expect(lands.every((card: any) => card.rotation === 90)).toBe(true)
      expect(game.find('bears').plusOneCounters).toBe(1)
      // The other four go to the bottom; the Hill Giant stays on top of the library.
      expect(game.seats[0].mainDeck.map((card: any) => card.name).slice(-1)).toEqual(['Hill Giant'])
      expect(game.seats[0].mainDeck).toHaveLength(5)
    })
    it('proliferates once for one land and twice for none', () => {
      const one = sphere(['lib-1'])
      expect(answerProliferate(one.seats, one.state, 1, ['bears'], [])).toBe(true)
      expect(one.state.pendingKeywordChoice).toBeNull()
      expect(one.find('bears').plusOneCounters).toBe(2)
      const none = sphere([])
      expect(answerProliferate(none.seats, none.state, 1, ['bears'], [])).toBe(true)
      expect(answerProliferate(none.seats, none.state, 1, ['bears'], [])).toBe(true)
      expect(none.find('bears').plusOneCounters).toBe(3)
    })
  })

  describe('C49B Slime Against Humanity', () => {
    it('puts two plus the Oozes and copies you own in exile and in your graveyard as counters on a trampling Ooze', () => {
      const base = table()
      base.run('Slime Against Humanity')
      const ooze = base.tokens(1, 'Ooze')[0]
      expect(base.view(ooze).keywords).toContain('Trample')
      expect(ooze.plusOneCounters).toBe(2)
      const game = table()
      game.put(1, 'Slime Against Humanity', 'copy', 'graveyardCards')
      game.put(1, 'Acidic Slime', 'ooze-gy', 'graveyardCards')
      game.put(1, 'Acidic Slime', 'ooze-ex', 'exileCards')
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.put(2, 'Acidic Slime', 'theirs', 'graveyardCards')
      game.run('Slime Against Humanity')
      const counters = game.tokens(1, 'Ooze')[0].plusOneCounters
      expect(counters).toBe(2 + 2 + 1)
      expect(game.view(game.tokens(1, 'Ooze')[0]).power).toBe(5)
    })
  })
})
