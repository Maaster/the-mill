// Consolidated test suite (5 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceCombatStep, advanceTurnWithCombat, declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { isPrepared } from '../server/faces/prepared.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { activateLandAbility, castSpell } from '../server/rules-engine.mjs'
import { cycleCard } from '../server/rules-stack.mjs'
import { expireEndOfTurnEffects } from '../server/rules-state.mjs'
import { resolveInspection } from '../server/table/library-actions.mjs'
import { table as makeTable } from './support/c3-table'
import { advance, attack, attackAs, block, dealCombatDamage, drain as drainAnswers, finishBlocks, offered, ready } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { targetCardIds } from './support/trigger-targets'

describe("c50b-authored-auras", () => {
  // C50B: authored Auras (face form): conditional statics on the enchanted permanent, granted upkeep trigger, Channel, an attack-trigger pump, a dies-return,
  // a counter-fed -1/-1, a sacrifice-then-destroy, doubled combat damage, a damage shield with counters, an unprepare, prevented damage and a count of Auras.
  let cards: Map<string, any>
  const NAMES = ['Short Circuit', 'Favor of Jukai', 'Bonds of Faith', 'Burden of Proof', 'Thunderous Might', 'Fungal Fortitude',
    'Mortal Obstinacy', 'The Sound of Drums', 'Fylgja', 'Infinite Coursework', 'Armament of Nyx', "Sage's Reverie", 'Surging Might', 'Mire Blight',
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Elite Vanguard', 'Island', 'Plains', 'Sol Ring', 'Lightning Bolt', 'Lonely Sandbar', 'Glorious Anthem']
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    const { loadCatalogCards } = await import('../scripts/load-catalog-cards.mjs')
    const catalog = new Map((await loadCatalogCards({ names: NAMES })).map((card: any) => [card.name, card]))
    for (const [name, card] of cards) {
      const entry: any = catalog.get(name)
      if (entry) Object.assign(card, { keywordValues: entry.keywordValues, keywordCosts: entry.keywordCosts })
    }
  })
  const table = () => familyTable(cards)
  const stats = (game: any, id: string) => { const view = game.view(game.find(id)); return [view.power, view.toughness] }
  const keywords = (game: any, id: string) => game.view(game.find(id)).keywords
  const inGraveyard = (game: any, seatId: number, id: string) => game.ids(game.seats[seatId - 1].graveyardCards).includes(id)
  const onBattlefield = (game: any, id: string) => Boolean(game.find(id))
  const castAura = (game: any, name: string, host: string, answers: string[] = [], seatId = 1, id = `${name}-spell`) => {
    game.mana()
    const result = game.castRaw(seatId, name, id, { targetCardId: host })
    expect(result.ok, `${name}: ${result.error}`).toBe(true)
    game.trigger(result.events ?? [])
    game.drain(answers)
    return id
  }
  const bolt = (game: any, host: string) => {
    const result = game.cast('Lightning Bolt', { targetCardId: host })
    expect(result.ok, result.error).toBe(true)
    game.drain()
  }
  // The cleanup step: "until end of turn" effects end (the call the cleanup step makes).
  const toCleanup = (game: any) => expireEndOfTurnEffects(game.state, game.seats)
  const upkeepOf = (game: any, seatId: number) => {
    game.step('untap', seatId)
    game.drain()
  }
  // The attack and block checks run in the combat steps directly: the step is set and the declaration is tried.
  const canAttack = (game: any, id: string, seatId = 1) => {
    game.state.step = 'declareAttackers'
    game.state.activeSeatId = seatId
    game.state.attackers = []
    refreshBattlefieldRuleEffects(game.seats, game.state)
    return (declareAttacker(game.seats, game.state, seatId, id, seatId === 1 ? 2 : 1) as any).ok
  }
  const canBlock = (game: any, blocker: string, attacker: string) => {
    game.state.step = 'declareBlockers'
    return (declareBlocker(game.seats, game.state, 2, blocker, attacker) as any).ok
  }

  describe('C50B casting', () => {
    it('casts each Aura on a legal object and refuses a land', () => {
      for (const name of ['Bonds of Faith', 'Burden of Proof', 'Thunderous Might', 'Fungal Fortitude', 'The Sound of Drums', 'Fylgja', 'Infinite Coursework',
        'Armament of Nyx', "Sage's Reverie", 'Short Circuit', 'Favor of Jukai']) {
        const game = table()
        game.put(1, 'Grizzly Bears', 'bears')
        game.put(1, 'Island', 'island')
        expect(game.cast(name, { targetCardId: 'island' }).ok, name).toBe(false)
        expect(game.find(castAura(game, name, 'bears'))?.attachedToCardId, name).toBe('bears')
      }
    })
    it('casts Mortal Obstinacy only on a creature you control', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Grizzly Bears', 'theirs')
      expect(game.cast('Mortal Obstinacy', { targetCardId: 'theirs' }).ok).toBe(false)
      expect(game.find(castAura(game, 'Mortal Obstinacy', 'mine'))?.attachedToCardId).toBe('mine')
    })
    it('casts the artifact-or-creature Auras on an artifact', () => {
      for (const name of ['Short Circuit', 'Favor of Jukai']) {
        const game = table()
        game.put(1, 'Sol Ring', 'ring')
        expect(game.find(castAura(game, name, 'ring'))?.attachedToCardId, name).toBe('ring')
      }
    })
  })

  describe('C50B artifact-or-creature Auras', () => {
    it('Short Circuit gives a creature -3/-0 and takes its flying, and does nothing to an artifact that is not a creature', () => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel')
      game.put(2, 'Sol Ring', 'ring')
      castAura(game, 'Short Circuit', 'angel')
      expect(stats(game, 'angel')).toEqual([1, 4])
      expect(keywords(game, 'angel')).not.toContain('Flying')
      expect(keywords(game, 'angel')).toContain('Vigilance')
      castAura(game, 'Short Circuit', 'ring', [], 1, 'second')
      expect(game.view(game.find('ring')).power, 'an artifact that is not a creature keeps no power').toBeNull()
      expect(game.view(game.find('ring')).typeLine).toBe('Artifact')
    })

    it('Favor of Jukai gives a creature +3/+3 and reach; Channel pumps a target creature until end of turn from the hand', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Sol Ring', 'ring')
      castAura(game, 'Favor of Jukai', 'bears')
      expect(stats(game, 'bears')).toEqual([5, 5])
      expect(keywords(game, 'bears')).toContain('Reach')
      const channel = table()
      channel.put(1, 'Grizzly Bears', 'bears')
      channel.put(1, 'Favor of Jukai', 'jukai', 'handCards')
      channel.act('jukai', { targetCardId: 'bears' })
      expect(stats(channel, 'bears')).toEqual([5, 5])
      expect(keywords(channel, 'bears')).toContain('Reach')
      expect(channel.zone(1, 'graveyardCards')).toContain('jukai')
      toCleanup(channel)
      expect(stats(channel, 'bears')).toEqual([2, 2])
    })
  })

  describe('C50B conditional statics', () => {
    it("Bonds of Faith gives a Human +2/+2 and stops any other creature from attacking or blocking", () => {
      const game = table()
      game.put(1, 'Elite Vanguard', 'human')
      game.put(1, 'Grizzly Bears', 'bears')
      castAura(game, 'Bonds of Faith', 'human')
      castAura(game, 'Bonds of Faith', 'bears', [], 1, 'second')
      expect(stats(game, 'human')).toEqual([4, 3])
      expect(stats(game, 'bears')).toEqual([2, 2])
      expect(canAttack(game, 'human')).toBe(true)
      expect(canAttack(game, 'bears')).toBe(false)
      const blocking = table()
      blocking.put(2, 'Grizzly Bears', 'bears')
      blocking.put(2, 'Elite Vanguard', 'human')
      blocking.put(1, 'Hill Giant', 'attacker')
      castAura(blocking, 'Bonds of Faith', 'bears')
      castAura(blocking, 'Bonds of Faith', 'human', [], 1, 'second')
      expect(canAttack(blocking, 'attacker')).toBe(true)
      expect(canBlock(blocking, 'bears', 'attacker')).toBe(false)
      expect(canBlock(blocking, 'human', 'attacker')).toBe(true)
    })

    it("Burden of Proof gives a Detective you control +2/+2; any other creature is a base 1/1 that can't block Detectives", () => {
      const game = table()
      const detective = game.put(1, 'Grizzly Bears', 'mine')
      detective.type_line = 'Creature — Bear Detective'
      const theirs = game.put(2, 'Grizzly Bears', 'theirs')
      theirs.type_line = 'Creature — Bear Detective'
      game.put(1, 'Hill Giant', 'giant')
      castAura(game, 'Burden of Proof', 'mine')
      castAura(game, 'Burden of Proof', 'theirs', [], 1, 'second')
      castAura(game, 'Burden of Proof', 'giant', [], 1, 'third')
      expect(stats(game, 'mine')).toEqual([4, 4])
      expect(stats(game, 'theirs'), 'a Detective an opponent controls is not "a Detective you control"').toEqual([1, 1])
      expect(stats(game, 'giant')).toEqual([1, 1])
      // The creature that is not a Detective can't block a Detective, but can block another creature.
      const blocking = table()
      blocking.put(2, 'Hill Giant', 'giant')
      const spy = blocking.put(1, 'Grizzly Bears', 'spy')
      spy.type_line = 'Creature — Bear Detective'
      blocking.put(1, 'Hill Giant', 'plain')
      castAura(blocking, 'Burden of Proof', 'giant')
      expect(canAttack(blocking, 'spy')).toBe(true)
      expect(canBlock(blocking, 'giant', 'spy')).toBe(false)
      const other = table()
      other.put(2, 'Hill Giant', 'giant')
      other.put(1, 'Hill Giant', 'plain')
      castAura(other, 'Burden of Proof', 'giant')
      expect(canAttack(other, 'plain')).toBe(true)
      expect(canBlock(other, 'giant', 'plain')).toBe(true)
    })

    it("Armament of Nyx prevents the damage the creature would deal, unless it is an enchantment, which gets double strike", () => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant')
      castAura(game, 'Armament of Nyx', 'giant')
      expect(keywords(game, 'giant')).not.toContain('Double Strike')
      game.attack('giant')
      game.drain()
      game.dealCombatDamage()
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(20)
      // An enchantment creature: damage is dealt, with double strike.
      const enchanted = table()
      const giant = enchanted.put(1, 'Hill Giant', 'giant')
      giant.type_line = 'Enchantment Creature — Giant'
      castAura(enchanted, 'Armament of Nyx', 'giant')
      expect(keywords(enchanted, 'giant')).toContain('Double Strike')
      enchanted.attack('giant')
      enchanted.drain()
      enchanted.dealCombatDamage('firstStrikeDamage')
      enchanted.drain()
      expect(enchanted.seats[1].lifeTotal).toBe(17)
      enchanted.dealCombatDamage()
      enchanted.drain()
      expect(enchanted.seats[1].lifeTotal).toBe(14)
    })
  })

  describe('C50B triggers', () => {
    it('Thunderous Might gives the creature +X/+0 until end of turn when it attacks, X being your devotion to red', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Hill Giant', 'other')
      castAura(game, 'Thunderous Might', 'giant')
      expect(stats(game, 'giant')).toEqual([3, 3])
      game.attack('giant')
      game.drain()
      // Thunderous Might {1}{R} and Hill Giant {3}{R} twice: three red symbols.
      expect(stats(game, 'giant')).toEqual([6, 3])
      expect(stats(game, 'other')).toEqual([3, 3])
      toCleanup(game)
      expect(stats(game, 'giant')).toEqual([3, 3])
    })

    it("Fungal Fortitude gives +2/+0 and returns the creature tapped under its owner's control when it dies", () => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel')
      castAura(game, 'Fungal Fortitude', 'angel')
      expect(stats(game, 'angel')).toEqual([6, 4])
      game.kill('angel')
      game.drain()
      expect(game.seatOf('angel')).toBe(2)
      expect(game.find('angel').rotation).toBe(90)
      expect(inGraveyard(game, 1, 'Fungal Fortitude-spell')).toBe(true)
      // A creature without the Aura that dies stays dead.
      const other = table()
      other.put(2, 'Serra Angel', 'angel')
      other.put(2, 'Grizzly Bears', 'bears')
      castAura(other, 'Fungal Fortitude', 'angel')
      other.kill('bears')
      other.drain()
      expect(onBattlefield(other, 'bears')).toBe(false)
    })

    it('Mortal Obstinacy gives +1/+1; on combat damage to a player you may sacrifice it to destroy the target enchantment', () => {
      for (const answer of ['yes', 'no']) {
        const game = table()
        game.put(1, 'Grizzly Bears', 'bears')
        game.put(2, 'Glorious Anthem', 'study')
        const aura = castAura(game, 'Mortal Obstinacy', 'bears')
        expect(stats(game, 'bears')).toEqual([3, 3])
        game.attack('bears')
        game.drain()
        game.dealCombatDamage()
        expect(game.seats[1].lifeTotal).toBe(17)
        game.drain(['study', answer])
        expect(onBattlefield(game, 'study'), answer).toBe(answer === 'no')
        expect(onBattlefield(game, aura), answer).toBe(answer === 'no')
        if (answer === 'yes') expect(inGraveyard(game, 1, aura)).toBe(true)
      }
    })

    it('The Sound of Drums goads the creature and doubles the combat damage it deals to a player and to a creature; it returns from the graveyard for {2}{R}', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant')
      castAura(game, 'The Sound of Drums', 'giant')
      game.attack('giant')
      game.drain()
      game.dealCombatDamage()
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(14)
      const blocked = table()
      blocked.put(1, 'Hill Giant', 'giant')
      blocked.put(2, 'Serra Angel', 'angel')
      castAura(blocked, 'The Sound of Drums', 'giant')
      blocked.attack('giant')
      blocked.drain()
      game_block(blocked, 'angel', 'giant')
      blocked.dealCombatDamage()
      blocked.drain()
      expect(blocked.find('angel')).toBeUndefined()
      const grave = table()
      grave.put(1, 'The Sound of Drums', 'drums', 'graveyardCards')
      grave.act('drums', { index: 0 })
      expect(grave.zone(1, 'handCards')).toContain('drums')
    })
  })

  const game_block = (game: any, blockerId: string, attackerId: string) => {
    game.state.step = 'declareBlockers'
    const blocked: any = declareBlocker(game.seats, game.state, 2, blockerId, attackerId)
    expect(blocked.ok, blocked.error).toBe(true)
  }

  describe('C50B Fylgja', () => {
    it('enters with four healing counters; each removed counter prevents the next 1 damage to the enchanted creature; {2}{W} adds a counter', () => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel')
      const fylgja = castAura(game, 'Fylgja', 'angel')
      expect(getCounterAmount(game.find(fylgja), 'healing')).toBe(4)
      game.act(fylgja, { index: 0 })
      game.act(fylgja, { index: 0 })
      expect(getCounterAmount(game.find(fylgja), 'healing')).toBe(2)
      bolt(game, 'angel')
      expect(game.find('angel').damageMarked).toBe(1)
      game.act(fylgja, { index: 1 })
      expect(getCounterAmount(game.find(fylgja), 'healing')).toBe(3)
      // With no counters left the first ability can't be activated.
      const empty = table()
      empty.put(2, 'Serra Angel', 'angel')
      const bare = castAura(empty, 'Fylgja', 'angel')
      empty.find(bare).counters = {}
      for (const key of ['healingCounters']) delete empty.find(bare)[key]
      expect(getCounterAmount(empty.find(bare), 'healing')).toBe(0)
      expect(empty.activate(bare, { index: 0 }).ok).toBe(false)
    })
  })

  describe('C50B Infinite Coursework', () => {
    it("taps the creature as it enters, takes its abilities, keeps it tapped and makes it unprepared", () => {
      const game = table()
      const angel = game.put(2, 'Serra Angel', 'angel')
      game.state.continuousEffects.push({ targetCardId: 'angel', duration: 'permanent', layer: 'ability', operation: { type: 'addKeywords', keywords: ['Prepared'] }, designation: 'prepared', id: 'prep', timestamp: 1 })
      expect(isPrepared(game.state, 'angel')).toBe(true)
      castAura(game, 'Infinite Coursework', 'angel')
      expect(angel.rotation).toBe(90)
      expect(isPrepared(game.state, 'angel')).toBe(false)
      expect(keywords(game, 'angel')).not.toContain('Flying')
      game.state.activeSeatId = 1
      game.state.prioritySeatId = 1
      game.state.step = 'end'
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((advanceTurnWithCombat(game.seats, game.state) as any).activeSeatId).toBe(2)
      expect(angel.rotation).toBe(90)
    })
  })

  describe("C50B Sage's Reverie", () => {
    it('draws a card for each Aura you control attached to a creature and gives +1/+1 for each, not counting an opponent\'s Aura', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Grizzly Bears', 'theirs')
      castAura(game, 'Surging Might', 'bears', ['no'])
      game.put(2, 'Mire Blight', 'blight').attachedToCardId = 'theirs'
      expect(stats(game, 'bears')).toEqual([4, 4])
      const before = game.seats[0].handCards.length
      castAura(game, "Sage's Reverie", 'bears')
      // Surging Might and Sage's Reverie itself: two cards, +2/+2 on top of Surging Might's +2/+2.
      expect(game.seats[0].handCards.length - before).toBe(2)
      expect(stats(game, 'bears')).toEqual([6, 6])
      expect(stats(game, 'theirs')).toEqual([2, 2])
    })
  })
})

describe("c51a-authored-enchantments", () => {
  // C51A: authored enchantments with restricted activated abilities.
  let cards: Map<string, any>
  const NAMES = ['Security Detail', 'Gate to Phyrexia', 'Court of Grace', 'Court of Embereth', 'Court of Ambition', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Island', 'Plains', 'Prayer of Binding', 'Brisela, Voice of Nightmares', 'Radiant Essence', 'Seasoned Hallowblade',
    'Thunderhead Gunner', 'Dimir Cutpurse', 'Gregor, Shrewd Magistrate', 'Chittering Host', 'Typhoid Rats', 'Serra Angel', 'Disenchant', 'Hired Claw', 'Elmar, Ulvenwald Informant', 'Zealous Conscripts', 'Sophina, Spearsage Deserter']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const run = (game: any, id: string, options: any = {}) => {
    const activated = game.activate(id, options)
    if (activated.ok && game.state.stack.length) game.resolve()
    return activated
  }

  describe('C51A Security Detail', () => {
    it('creates a Soldier only with no creatures, once each turn', () => {
      const game = table()
      game.put(1, 'Security Detail', 'detail')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      expect(run(game, 'detail').ok).toBe(false)
      game.seats[0].battlefieldCards.splice(game.seats[0].battlefieldCards.indexOf(bears), 1)
      const before = game.seats[0].manaCounters.white
      const activated = run(game, 'detail')
      expect(activated.ok, activated.error).toBe(true)
      expect(before - game.seats[0].manaCounters.white).toBe(2)
      const soldiers = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Soldier')
      expect(soldiers).toHaveLength(1)
      // Now that you control a creature the condition fails; it also is once per turn.
      expect(run(game, 'detail').ok).toBe(false)
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => card.name !== 'Soldier')
      expect(run(game, 'detail').ok).toBe(false)
    })
  })

  describe('C51A Gate to Phyrexia', () => {
    it('sacrifices a creature to destroy an artifact during your upkeep, once each turn', () => {
      const game = table()
      game.put(1, 'Gate to Phyrexia', 'gate')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Sol Ring', 'ring')
      game.put(2, 'Sol Ring', 'ring2')
      // Wrong step.
      expect(run(game, 'gate', { targetCardId: 'ring', costPayments: [{ cardIds: ['bears'] }] }).ok).toBe(false)
      game.state.step = 'upkeep'
      // Not your upkeep.
      game.state.activeSeatId = 2
      expect(run(game, 'gate', { targetCardId: 'ring', costPayments: [{ cardIds: ['bears'] }] }).ok).toBe(false)
      game.state.activeSeatId = 1
      const activated = run(game, 'gate', { targetCardId: 'ring', costPayments: [{ cardIds: ['bears'] }] })
      expect(activated.ok, activated.error).toBe(true)
      expect(game.onBattlefield(1, 'bears')).toBeUndefined()
      expect(game.onBattlefield(2, 'ring')).toBeUndefined()
      expect(game.ids(game.seats[1].graveyardCards)).toContain('ring')
      // Only once each turn.
      expect(run(game, 'gate', { targetCardId: 'ring2', costPayments: [{ cardIds: ['giant'] }] }).ok).toBe(false)
      expect(game.onBattlefield(2, 'ring2')).toBeDefined()
    })
  })

  const drain = (game: any, answers: any[] = []) => {
    for (let guard = 0; guard < 30 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? []).map((option: any) => option.value)
        game.answer(choice.chooserSeatId, answers.length ? answers.shift() : { value: options.includes('no') || !options.length ? 'no' : options[0] })
      }
      else game.resolve()
    }
  }
  // Moves the game one real step on: the step's triggers go on the stack.
  const nextStep = (game: any, step: string, activeSeatId: number) => {
    game.state.step = step
    game.state.activeSeatId = activeSeatId
    game.state.prioritySeatId = activeSeatId
    const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(next.ok, next.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next.turnState)
  }
  const named = (game: any, seatId: number, name: string) => game.seats[seatId - 1].battlefieldCards.filter((card: any) => card.name === name)

  describe('C51A Courts', () => {
    it('each Court makes you the monarch as it enters', () => {
      for (const name of ['Court of Grace', 'Court of Embereth', 'Court of Ambition']) {
        const game = table()
        expect(game.cast(1, name, 'court').ok).toBe(true)
        drain(game)
        expect(game.state.monarchSeatId, name).toBe(1)
      }
    })
    it('Court of Grace: a Spirit normally, an Angel instead while you are the monarch, only on your upkeep', () => {
      const game = table()
      game.put(1, 'Court of Grace', 'court')
      nextStep(game, 'untap', 2)
      drain(game)
      expect(named(game, 1, 'Spirit')).toHaveLength(0)
      nextStep(game, 'untap', 1)
      drain(game)
      expect(named(game, 1, 'Spirit')).toHaveLength(1)
      expect(named(game, 1, 'Angel')).toHaveLength(0)
      game.state.monarchSeatId = 1
      nextStep(game, 'untap', 1)
      drain(game)
      expect(named(game, 1, 'Angel')).toHaveLength(1)
      expect(named(game, 1, 'Spirit')).toHaveLength(1)
    })
    it('Court of Embereth: a Knight, then damage equal to your creatures only while you are the monarch', () => {
      const game = table()
      game.put(1, 'Court of Embereth', 'court')
      game.put(1, 'Grizzly Bears', 'bears')
      nextStep(game, 'untap', 1)
      drain(game)
      expect(named(game, 1, 'Knight')).toHaveLength(1)
      expect(game.seats[1].lifeTotal).toBe(20)
      game.state.monarchSeatId = 1
      nextStep(game, 'untap', 1)
      drain(game)
      expect(named(game, 1, 'Knight')).toHaveLength(2)
      expect(game.seats[1].lifeTotal).toBe(20 - 3)
      expect(game.seats[0].lifeTotal).toBe(20)
      game.state.monarchSeatId = 2
      nextStep(game, 'untap', 1)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(17)
    })
    it('Court of Ambition: the opponent loses 3 life or discards, 6 or two cards while you are the monarch', () => {
      const game = table()
      game.put(1, 'Court of Ambition', 'court')
      game.put(2, 'Island', 'h1', 'handCards')
      game.put(2, 'Island', 'h2', 'handCards')
      nextStep(game, 'untap', 1)
      drain(game, [{ value: 'no' }])
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[1].handCards).toHaveLength(2)
      nextStep(game, 'untap', 1)
      drain(game, [{ value: 'yes' }])
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[1].handCards).toHaveLength(1)
      game.state.monarchSeatId = 1
      // One card in hand: two can't be discarded, so the opponent loses 6.
      nextStep(game, 'untap', 1)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(11)
      game.put(2, 'Island', 'h3', 'handCards')
      nextStep(game, 'untap', 1)
      drain(game, [{ value: 'yes' }])
      expect(game.seats[1].lifeTotal).toBe(11)
      expect(game.seats[1].handCards).toHaveLength(0)
    })
  })

  describe('C51A Prayer of Binding', () => {
    it('exiles an opponent\'s nonland permanent until it leaves, and gains 2 life; the target is optional', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears')
      expect(game.cast(1, 'Prayer of Binding', 'prayer').ok).toBe(true)
      game.resolve()
      expect(offered(game)).toContain('bears')
      drainAnswers(game, ['bears'])
      expect(game.ids(game.seats[1].exileCards)).toContain('bears')
      expect(game.seats[0].lifeTotal).toBe(22)
      expect(game.cast(1, 'Disenchant', 'dis', { targetCardId: 'prayer' }).ok).toBe(true)
      game.resolve()
      drainAnswers(game)
      expect(game.onBattlefield(2, 'bears')).toBeDefined()
    })
    it('does not target your own permanents, and with no target still gains 2 life', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine')
      expect(game.cast(1, 'Prayer of Binding', 'prayer').ok).toBe(true)
      game.resolve()
      expect(offered(game)).not.toContain('mine')
      drainAnswers(game, [offered(game).find((id: string) => id !== 'mine') ?? 'none'])
      expect(game.onBattlefield(1, 'mine')).toBeDefined()
      expect(game.seats[0].lifeTotal).toBe(22)
    })
  })

  describe('C51A creatures', () => {
    it('Brisela stops only the opponents\' spells with mana value 3 or less', () => {
      const without = table()
      without.state.activeSeatId = 2
      expect(without.cast(2, 'Grizzly Bears', 'cheap').ok).toBe(true)
      const game = table()
      game.put(1, 'Brisela, Voice of Nightmares', 'brisela')
      game.state.activeSeatId = 2
      expect(game.cast(2, 'Grizzly Bears', 'cheap').ok).toBe(false)
      const angel = game.cast(2, 'Serra Angel', 'angel')
      expect(angel.ok, angel.error).toBe(true)
      game.resolve()
      game.state.activeSeatId = 1
      const mine = game.cast(1, 'Grizzly Bears', 'mine')
      expect(mine.ok, mine.error).toBe(true)
    })
    it('Radiant Essence gets +1/+2 only while an opponent controls a black permanent', () => {
      const game = table()
      const essence = game.put(1, 'Radiant Essence', 'essence')
      const base = game.view(essence)
      game.put(1, 'Typhoid Rats', 'mine')
      expect(game.view(essence).power).toBe(base.power)
      game.put(2, 'Typhoid Rats', 'theirs')
      expect(game.view(essence)).toMatchObject({ power: Number(base.power) + 1, toughness: Number(base.toughness) + 2 })
    })
    it('Seasoned Hallowblade discards a card to tap itself and gain indestructible', () => {
      const game = table()
      const blade = game.put(1, 'Seasoned Hallowblade', 'blade')
      expect(game.activate('blade').ok).toBe(false)
      game.put(1, 'Island', 'spare', 'handCards')
      const activated = game.activate('blade', { discardCard: 'spare' })
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.ids(game.seats[0].graveyardCards)).toContain('spare')
      expect(blade.rotation).not.toBe(0)
      expect(game.view(blade).keywords).toContain('Indestructible')
    })
    it('Thunderhead Gunner loots once each turn, at sorcery speed only', () => {
      const game = table()
      game.put(1, 'Thunderhead Gunner', 'gunner')
      game.put(1, 'Island', 'a', 'handCards')
      game.put(1, 'Island', 'b', 'handCards')
      game.state.step = 'declareAttackers'
      expect(game.activate('gunner', { discardCard: 'a' }).ok).toBe(false)
      game.state.step = 'precombatMain'
      const hand = game.seats[0].handCards.length
      expect(game.activate('gunner', { discardCard: 'a' }).ok).toBe(true)
      game.resolve()
      expect(game.seats[0].handCards.length).toBe(hand)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('a')
      expect(game.activate('gunner', { discardCard: 'b' }).ok).toBe(false)
    })
    it('Dimir Cutpurse makes the damaged player discard and you draw', () => {
      const game = table()
      game.put(1, 'Dimir Cutpurse', 'cutpurse')
      game.put(2, 'Island', 'theirs', 'handCards')
      const hand = game.seats[0].handCards.length
      attack(game, 'cutpurse')
      drainAnswers(game)
      finishBlocks(game)
      dealCombatDamage(game)
      drainAnswers(game)
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.ids(game.seats[1].graveyardCards)).toContain('theirs')
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })
    it('Gregor draws cards equal to its power on combat damage, not when blocked', () => {
      const game = table()
      game.put(1, 'Gregor, Shrewd Magistrate', 'gregor')
      const hand = game.seats[0].handCards.length
      const power = Number(game.view(game.onBattlefield(1, 'gregor')).power)
      attack(game, 'gregor')
      drainAnswers(game)
      finishBlocks(game)
      dealCombatDamage(game)
      drainAnswers(game)
      expect(game.seats[1].lifeTotal).toBe(20 - power)
      expect(game.seats[0].handCards.length).toBe(hand + power)
    })
    it('Chittering Host gives your other creatures +1/+0 and menace until end of turn', () => {
      const game = table()
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const theirs = game.put(2, 'Hill Giant', 'giant')
      const base = game.view(bears).power
      const giant = game.view(theirs).power
      expect(game.cast(1, 'Chittering Host', 'host').ok).toBe(true)
      game.resolve()
      drainAnswers(game)
      expect(game.view(bears)).toMatchObject({ power: Number(base) + 1 })
      expect(game.view(bears).keywords).toContain('Menace')
      expect(game.view(theirs).power).toBe(giant)
      expect(game.view(game.onBattlefield(1, 'host')).power).toBe(Number(cards.get('Chittering Host').power))
    })
  })

  describe('C51A creatures with attack, cast and enters triggers', () => {
    it('Hired Claw pings an opponent when Lizards attack; its counter ability needs an opponent to have lost life, once each turn', () => {
      const game = table()
      game.put(1, 'Hired Claw', 'claw')
      game.state.step = 'precombatMain'
      expect(game.activate('claw').ok).toBe(false)
      attack(game, 'claw')
      drainAnswers(game, [offered(game)[0] ?? 'x'])
      expect(game.seats[1].lifeTotal).toBe(19)
      const counters = () => game.onBattlefield(1, 'claw').plusOneCounters ?? 0
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 1 }
      const activated = game.activate('claw')
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(counters()).toBe(1)
      expect(game.activate('claw').ok).toBe(false)
    })
    it('Hired Claw does not trigger when a non-Lizard attacks alone', () => {
      const game = table()
      game.put(1, 'Hired Claw', 'claw')
      game.put(1, 'Grizzly Bears', 'bears')
      attack(game, 'bears')
      drainAnswers(game)
      expect(game.seats[1].lifeTotal).toBe(20)
    })
    it('Elmar untaps a target creature and investigates on your second spell each turn only', () => {
      const game = table()
      game.put(1, 'Elmar, Ulvenwald Informant', 'elmar')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      bears.rotation = 90
      expect(game.cast(1, 'Grizzly Bears', 's1').ok).toBe(true)
      game.resolve()
      drainAnswers(game)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Clue')).toHaveLength(0)
      expect(game.cast(1, 'Hill Giant', 's2').ok).toBe(true)
      drainAnswers(game, ['bears'])
      expect(game.onBattlefield(1, 'bears').rotation).toBe(0)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Clue')).toHaveLength(1)
    })
    it('Zealous Conscripts gains control of any target permanent, untapped and with haste', () => {
      const game = table()
      const ring = game.put(2, 'Sol Ring', 'ring')
      ring.rotation = 90
      expect(game.cast(1, 'Zealous Conscripts', 'conscripts').ok).toBe(true)
      game.resolve()
      expect(offered(game)).toContain('ring')
      drainAnswers(game, ['ring'])
      const stolen = game.onBattlefield(1, 'ring')
      expect(stolen).toBeDefined()
      expect(stolen.rotation).toBe(0)
      expect(game.onBattlefield(2, 'ring')).toBeUndefined()
    })
    it('Sophina investigates once for each nontoken attacking creature', () => {
      const game = table()
      game.put(1, 'Sophina, Spearsage Deserter', 'sophina')
      game.put(1, 'Grizzly Bears', 'bears')
      const token = game.put(1, 'Hill Giant', 'token')
      token.isToken = true
      attack(game, 'sophina', 'bears', 'token')
      drainAnswers(game)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Clue')).toHaveLength(2)
    })
  })
})

describe("c51b-authored-creatures-and-enchantments", () => {
  // C51B: authored creatures and enchantments: tap, graveyard, sacrifice and cost-change abilities, a chosen color, flash and attach, Walker tokens, a spell-targeted trigger.
  let cards: Map<string, any>
  const NAMES = ['Hargilde, Kindly Runechanter', 'Nimbleclaw Adept', 'Suspicious Shambler', 'Akul the Unrepentant', 'Licia, Sanguine Tribune', 'Rashel, Fist of Torm', 'Defend the Celestus', 'Pacifism', "Teferi's Moat", "Sigarda's Aid",
    'Hansk, Slayer Zealot', 'Enkira, Hostile Scavenger', 'The Howling Abomination', 'Savannah Lions', 'Short Sword', 'Walking Corpse', 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Island', 'Serra Angel']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const run = (game: any, id: string, options: any = {}) => {
    const activated = game.activate(id, options)
    if (activated.ok && game.state.stack.length) game.resolve()
    return activated
  }

  const drain = (game: any, answers: any[] = []) => {
    for (let guard = 0; guard < 30 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? []).map((option: any) => option.value)
        game.answer(choice.chooserSeatId, answers.length ? answers.shift() : { value: options.includes('no') || !options.length ? 'no' : options[0] })
      }
      else game.resolve()
    }
  }
  // Moves the game one real step on: the step's triggers go on the stack.
  const nextStep = (game: any, step: string, activeSeatId: number) => {
    game.state.step = step
    game.state.activeSeatId = activeSeatId
    game.state.prioritySeatId = activeSeatId
    const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(next.ok, next.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next.turnState)
  }
  const named = (game: any, seatId: number, name: string) => game.seats[seatId - 1].battlefieldCards.filter((card: any) => card.name === name)

  // C51B: tap, graveyard, sacrifice and cost-change abilities.
  describe('C51B', () => {
    const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
    it('Hargilde adds {C}{C} that can be spent only on artifacts', () => {
      for (const [spell, expected] of [['Sol Ring', true], ['Grizzly Bears', false]] as const) {
        const game = table()
        game.put(1, 'Hargilde, Kindly Runechanter', 'hargilde')
        game.seats[0].manaCounters = { ...none }
        const tapped = game.activate('hargilde')
        expect(tapped.ok, tapped.error).toBe(true)
        if (game.state.stack.length) game.resolve()
        const result = game.cast(1, spell, 'spell')
        expect(result.ok, spell + ': ' + result.error + ' ' + JSON.stringify(game.seats[0].restrictedManaCounters)).toBe(expected)
      }
    })
    it('Nimbleclaw Adept untaps exactly two other target permanents, once each turn at sorcery speed', () => {
      const game = table()
      game.put(1, 'Nimbleclaw Adept', 'adept')
      const a = game.put(1, 'Sol Ring', 'a'); const b = game.put(1, 'Sol Ring', 'b'); const c = game.put(2, 'Grizzly Bears', 'c')
      for (const card of [a, b, c]) card.rotation = 90
      expect(game.activate('adept', { targetCardIds: ['a'] }).ok).toBe(false)
      expect(game.activate('adept', { targetCardIds: ['a', 'adept'] }).ok).toBe(false)
      const activated = game.activate('adept', { targetCardIds: ['a', 'c'] })
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect([a.rotation, c.rotation, b.rotation]).toEqual([0, 0, 90])
      game.onBattlefield(1, 'adept').rotation = 0
      expect(game.activate('adept', { targetCardIds: ['a', 'b'] }).ok).toBe(false)
    })
    it('Suspicious Shambler makes two Zombies from the graveyard at sorcery speed, and only from there', () => {
      const game = table()
      const shambler = game.put(1, 'Suspicious Shambler', 'shambler', 'graveyardCards')
      game.seats[0].manaCounters = { ...none, black: 2, colorless: 3 }
      expect(game.activate('shambler').ok).toBe(false)
      game.seats[0].manaCounters = { ...none, black: 2, colorless: 4 }
      game.state.step = 'declareAttackers'
      expect(game.activate('shambler').ok).toBe(false)
      game.state.step = 'precombatMain'
      const activated = game.activate('shambler')
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Zombie')).toHaveLength(2)
      expect(game.ids(game.seats[0].exileCards)).toContain('shambler')
      expect(game.ids(game.seats[0].graveyardCards)).not.toContain(shambler.id)
    })
    it('Akul sacrifices three other creatures to put a creature card from hand onto the battlefield, once each turn', () => {
      const game = table()
      game.put(1, 'Akul the Unrepentant', 'akul')
      for (const id of ['x1', 'x2', 'x3']) game.put(1, 'Grizzly Bears', id)
      game.put(1, 'Hill Giant', 'giant', 'handCards')
      game.put(1, 'Island', 'island', 'handCards')
      expect(game.activate('akul', { costPayments: [{ cardIds: ['x1', 'x2'] }] }).ok).toBe(false)
      expect(game.activate('akul', { costPayments: [{ cardIds: ['x1', 'x2', 'akul'] }] }).ok).toBe(false)
      const activated = game.activate('akul', { costPayments: [{ cardIds: ['x1', 'x2', 'x3'] }] })
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(offered(game)).toEqual(expect.arrayContaining(['giant']))
      expect(offered(game)).not.toContain('island')
      drainAnswers(game, ['giant'])
      expect(game.onBattlefield(1, 'giant')).toBeDefined()
      expect(game.ids(game.seats[0].graveyardCards).sort()).toEqual(['x1', 'x2', 'x3'])
      for (const id of ['y1', 'y2', 'y3']) game.put(1, 'Grizzly Bears', id)
      expect(game.activate('akul', { costPayments: [{ cardIds: ['y1', 'y2', 'y3'] }] }).ok).toBe(false)
    })
    it('Licia costs {1} less for each life gained this turn, and pays 5 life for three counters on your turn once', () => {
      const base = table()
      base.cast(1, 'Licia, Sanguine Tribune', 'licia')
      const full = 9 - base.seats[0].manaCounters.colorless
      const game = table()
      game.state.lifeGainedBySeatThisTurn = { 1: 3 }
      const cast = game.cast(1, 'Licia, Sanguine Tribune', 'licia')
      expect(cast.ok, cast.error).toBe(true)
      expect(9 - game.seats[0].manaCounters.colorless).toBe(full - 3)
      game.resolve()
      const licia = game.onBattlefield(1, 'licia')
      game.state.activeSeatId = 2
      expect(game.activate('licia').ok).toBe(false)
      game.state.activeSeatId = 1
      const activated = game.activate('licia')
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(licia.plusOneCounters).toBe(3)
      expect(game.seats[0].lifeTotal).toBe(15)
      expect(game.activate('licia').ok).toBe(false)
    })
    it('Rashel gives Auras you control exalted: a lone attacker gets +1/+1 for each one, and not for the opponent\'s Aura', () => {
      const run = (mine: number, theirs: number) => {
        const game = table()
        game.put(1, 'Rashel, Fist of Torm', 'rashel')
        const bears = game.put(1, 'Grizzly Bears', 'bears')
        for (let index = 0; index < mine; index += 1) game.put(1, 'Pacifism', `mine-${index}`).attachedToCardId = 'rashel'
        for (let index = 0; index < theirs; index += 1) game.put(2, 'Pacifism', `theirs-${index}`).attachedToCardId = 'bears'
        attack(game, 'bears')
        drainAnswers(game)
        return Number(game.view(bears).power)
      }
      const base = run(0, 0)
      expect(run(2, 0)).toBe(base + 2)
      expect(run(0, 2)).toBe(base)
    })
    it('Defend the Celestus divides three +1/+1 counters among up to three target creatures you control', () => {
      const game = table()
      const bears = game.put(1, 'Grizzly Bears', 'bears'); const giant = game.put(1, 'Hill Giant', 'giant'); const theirs = game.put(2, 'Hill Giant', 'theirs')
      expect(game.cast(1, 'Defend the Celestus', 'celestus', { targetCardIds: ['bears', 'theirs'], divisions: [2, 1] }).ok).toBe(false)
      const cast = game.cast(1, 'Defend the Celestus', 'celestus', { targetCardIds: ['bears', 'giant'], divisions: [2, 1] })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect([bears.plusOneCounters, giant.plusOneCounters, theirs.plusOneCounters ?? 0]).toEqual([2, 1, 0])
    })
  })

  // C51C: a chosen color, flash and attach, Walker tokens, and a spell-targeted trigger.
  describe('C51B part 2', () => {
    const count = (game: any, seatId: number, name: string) => named(game, seatId, name).length
    it('Teferi\'s Moat stops creatures of the chosen color without flying from attacking you', () => {
      const game = table()
      expect(game.cast(1, "Teferi's Moat", 'moat').ok).toBe(true)
      game.resolve()
      expect(offered(game)).toEqual(['W', 'U', 'B', 'R', 'G'])
      drainAnswers(game, ['W'])
      for (const [name, id] of [['Savannah Lions', 'lions'], ['Serra Angel', 'angel'], ['Hill Giant', 'giant']]) game.put(2, name, id)
      advance(game, 'beginningOfCombat', 2)
      game.state.attackers = []
      const tries = Object.fromEntries(['lions', 'angel', 'giant'].map((id) => [id, (declareAttacker(game.seats, game.state, 2, id, 1) as any).ok]))
      expect(tries).toEqual({ lions: false, angel: true, giant: true })
      // The Moat does not stop attacks against nobody else: its controller can still attack with white creatures.
      const mine = table()
      mine.cast(1, "Teferi's Moat", 'moat'); mine.resolve(); drainAnswers(mine, ['W'])
      mine.put(1, 'Savannah Lions', 'mine')
      advance(mine, 'beginningOfCombat', 1)
      mine.state.attackers = []
      expect((declareAttacker(mine.seats, mine.state, 1, 'mine', 2) as any).ok).toBe(true)
    })
    it('Sigarda\'s Aid gives Auras and Equipment flash and attaches your entering Equipment', () => {
      const without = table()
      without.state.step = 'declareAttackers'
      expect(without.cast(1, 'Short Sword', 'sword').ok).toBe(false)
      const game = table()
      game.put(1, 'Sigarda\'s Aid', 'aid')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.state.step = 'declareAttackers'
      const cast = game.cast(1, 'Short Sword', 'sword')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      drainAnswers(game, ['bears', 'yes'])
      expect(game.onBattlefield(1, 'sword').attachedToCardId).toBe('bears')
      expect(game.view(bears).power).toBe(Number(cards.get('Grizzly Bears').power) + 1)
      // Declined: it stays unattached. An opponent's Equipment doesn't trigger it.
      const declined = table()
      declined.put(1, "Sigarda's Aid", 'aid'); declined.put(1, 'Grizzly Bears', 'bears')
      declined.cast(1, 'Short Sword', 'sword'); declined.resolve(); drainAnswers(declined, ['bears', 'no'])
      expect(declined.onBattlefield(1, 'sword').attachedToCardId ?? null).toBeNull()
      const theirs = table()
      theirs.put(1, "Sigarda's Aid", 'aid'); theirs.put(1, 'Grizzly Bears', 'bears')
      theirs.state.activeSeatId = 2
      theirs.cast(2, 'Short Sword', 'sword'); theirs.resolve()
      expect(theirs.state.pendingKeywordChoice ?? null).toBeNull()
    })
    it('Hansk gives an opponent three Walkers at your upkeep, pings creatures, and draws when an opponent\'s Zombie dies', () => {
      const game = table()
      game.put(1, 'Hansk, Slayer Zealot', 'hansk')
      nextStep(game, 'untap', 2)
      drainAnswers(game)
      expect(count(game, 2, 'Walker')).toBe(0)
      game.state.step = 'untap'
      nextStep(game, 'untap', 1)
      drainAnswers(game, ['2'])
      expect(count(game, 2, 'Walker')).toBe(3)
      expect(count(game, 1, 'Walker')).toBe(0)
      const hand = game.seats[0].handCards.length
      const walker = named(game, 2, 'Walker')[0]
      const activated = game.activate('hansk', { targetCardId: walker.id })
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      drainAnswers(game)
      expect(count(game, 2, 'Walker')).toBe(2)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      // A non-Zombie opponent creature dying draws nothing.
      game.put(2, 'Grizzly Bears', 'bears')
      game.onBattlefield(1, 'hansk').rotation = 0
      expect(game.activate('hansk', { targetCardId: 'bears' }).ok).toBe(true)
      game.resolve()
      drainAnswers(game)
      expect(game.onBattlefield(2, 'bears')).toBeUndefined()
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })
    it('Enkira makes two Walkers, must be blocked only while equipped, and gains indestructible with two Zombies attacking', () => {
      const game = table()
      expect(game.cast(1, 'Enkira, Hostile Scavenger', 'enkira').ok).toBe(true)
      game.resolve()
      drainAnswers(game)
      expect(count(game, 1, 'Walker')).toBe(2)
      const enkira = game.onBattlefield(1, 'enkira')
      expect(game.view(enkira).keywords ?? []).not.toContain('Must be blocked if able')
      game.put(1, 'Short Sword', 'sword').attachedToCardId = 'enkira'
      expect(game.view(enkira).keywords).toContain('Must be blocked if able')
      for (const zombies of [1, 2]) {
        const run = table()
        run.put(1, 'Enkira, Hostile Scavenger', 'enkira')
        const ids = ['enkira']
        for (let index = 0; index < zombies; index += 1) { run.put(1, 'Walking Corpse', `z${index}`); ids.push(`z${index}`) }
        attack(run, ...ids)
        drainAnswers(run)
        expect(run.view(run.onBattlefield(1, 'enkira')).keywords ?? []).toEqual(zombies === 2 ? expect.arrayContaining(['Indestructible']) : expect.not.arrayContaining(['Indestructible']))
      }
    })
    it('The Howling Abomination has trample after three spells, and punishes a spell that targets it', () => {
      const game = table()
      const abomination = game.put(1, 'The Howling Abomination', 'abom')
      expect(game.view(abomination).keywords).not.toContain('Trample')
      for (const id of ['a', 'b', 'c']) { expect(game.cast(1, 'Grizzly Bears', id).ok).toBe(true); game.resolve(); drainAnswers(game) }
      expect(game.view(abomination).keywords).toContain('Trample')
      const base = Number(cards.get('The Howling Abomination').power)
      const targeted = table()
      const target = targeted.put(1, 'The Howling Abomination', 'abom')
      targeted.state.activeSeatId = 2
      const cast = targeted.cast(2, 'Lightning Bolt', 'bolt', { targetCardId: 'abom' })
      expect(cast.ok, cast.error).toBe(true)
      drainAnswers(targeted)
      expect(targeted.view(target).power).toBe(base + 2)
      expect(targeted.seats[1].lifeTotal).toBe(18)
      expect(targeted.seats[0].lifeTotal).toBe(20)
    })
  })
})

describe("c51c-authored-creatures-and-enchantments", () => {
  // C51C: authored creatures and enchantments: combat-start boosts, graveyard returns, exile-to-play, optional investigating, goad, counters on Birds and the monarch's counters.
  let cards: Map<string, any>
  const NAMES = ['Aurelia, Exemplar of Justice', 'Othelm, Sigardian Outcast', 'Snowslope Hunter', "Wernog, Rider's Chaplain", 'Bjorna, Nightfall Alchemist', "Soulcatchers' Aerie",
    'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Island', 'Lightning Bolt', 'Storm Crow', 'Birds of Paradise', 'Political Triumph', 'Boon of the Spirit Realm', 'Crescendo of War', 'In Search of Greatness', 'Serra Angel', 'Court of Grace', "Volrath's Dungeon", "Gaea's Touch", 'Forest']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const run = (game: any, id: string, options: any = {}) => {
    const activated = game.activate(id, options)
    if (activated.ok && game.state.stack.length) game.resolve()
    return activated
  }

  const drain = (game: any, answers: any[] = []) => {
    for (let guard = 0; guard < 30 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? []).map((option: any) => option.value)
        game.answer(choice.chooserSeatId, answers.length ? answers.shift() : { value: options.includes('no') || !options.length ? 'no' : options[0] })
      }
      else game.resolve()
    }
  }
  // Moves the game one real step on: the step's triggers go on the stack.
  const nextStep = (game: any, step: string, activeSeatId: number) => {
    game.state.step = step
    game.state.activeSeatId = activeSeatId
    game.state.prioritySeatId = activeSeatId
    const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(next.ok, next.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next.turnState)
  }
  const named = (game: any, seatId: number, name: string) => game.seats[seatId - 1].battlefieldCards.filter((card: any) => card.name === name)

  // Resolves a pending scry (keeping the cards on top) and lets the rest of the stack finish.
  const finishScry = (game: any) => {
    expect(game.seats[0].pendingInspection).toBeTruthy()
    expect((resolveInspection(game.seats[0], ['top'], [0]) as any).ok).toBe(true)
    delete game.state.pendingInspectionSeatId
    delete game.state.pendingInspectionStackObjectId
  }
  const clues = (game: any, seatId: number) => named(game, seatId, 'Clue').length
  const bolt = (game: any, seatId: number, id: string, target: string, answers: any[] = []) => {
    const previous = game.state.activeSeatId
    const cast = game.cast(seatId, 'Lightning Bolt', id, { targetCardId: target })
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    drainAnswers(game, answers)
    game.state.activeSeatId = previous
  }

  describe('C51C', () => {
    it('Aurelia boosts up to one target creature: +2/+0, trample if red, vigilance if white', () => {
      for (const [target, trample, vigilance, bonus] of [['bears', false, false, 2], ['aurelia', true, true, 2]] as const) {
        const game = table()
        const aurelia = game.put(1, 'Aurelia, Exemplar of Justice', 'aurelia')
        const bears = game.put(1, 'Grizzly Bears', 'bears')
        const base = Number(game.view(target === 'bears' ? bears : aurelia).power)
        advance(game, 'precombatMain', 1)
        expect(game.state.step).toBe('beginningOfCombat')
        drainAnswers(game, [target])
        const view = game.view(target === 'bears' ? bears : aurelia)
        expect(Number(view.power), target).toBe(base + bonus)
        expect((view.keywords ?? []).includes('Trample'), target).toBe(trample)
        expect((view.keywords ?? []).includes('Vigilance'), target).toBe(vigilance)
      }
    })
    it('Aurelia can choose no creature, and does nothing on the opponent\'s turn', () => {
      const game = table()
      game.put(1, 'Aurelia, Exemplar of Justice', 'aurelia')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const base = Number(game.view(bears).power)
      advance(game, 'precombatMain', 2)
      expect(game.state.step).toBe('beginningOfCombat')
      expect(game.state.pendingKeywordChoice ?? null).toBeNull()
      expect(game.state.stack).toHaveLength(0)
      expect(Number(game.view(bears).power)).toBe(base)
    })
    it('Aurelia\'s target is optional: choosing none changes nothing', () => {
      const game = table()
      const aurelia = game.put(1, 'Aurelia, Exemplar of Justice', 'aurelia')
      const base = Number(game.view(aurelia).power)
      advance(game, 'precombatMain', 1)
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('chooseObjects')
      game.answer(1, { values: [] })
      drain(game)
      expect(Number(game.view(aurelia).power)).toBe(base)
      expect(game.view(aurelia).keywords ?? []).not.toContain('Vigilance')
    })
    it('Othelm returns, tapped, only a creature that was put into your graveyard from the battlefield this turn', () => {
      const game = table()
      game.put(1, 'Othelm, Sigardian Outcast', 'othelm')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'old', 'graveyardCards')
      bolt(game, 1, 'bolt', 'bears')
      expect(game.ids(game.seats[0].graveyardCards)).toContain('bears')
      expect(game.activate('othelm', { targetCardId: 'old' }).ok).toBe(false)
      const activated = game.activate('othelm', { targetCardId: 'bears' })
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'bears')).toBeDefined()
      expect(game.onBattlefield(1, 'bears').rotation).not.toBe(0)
      expect(game.ids(game.seats[0].graveyardCards).sort()).toEqual(['bolt', 'old'])
    })
    it('Snowslope Hunter sacrifices another creature or artifact to exile the top card, on your turn once each turn', () => {
      const game = table()
      game.put(1, 'Snowslope Hunter', 'hunter')
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Sol Ring', 'ring')
      expect(game.activate('hunter', { costPayments: [{ cardIds: ['hunter'] }] }).ok).toBe(false)
      game.state.activeSeatId = 2
      expect(game.activate('hunter', { costPayments: [{ cardIds: ['bears'] }] }).ok).toBe(false)
      game.state.activeSeatId = 1
      const top = game.seats[0].mainDeck.at(-1).id
      const activated = game.activate('hunter', { costPayments: [{ cardIds: ['bears'] }] })
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.ids(game.seats[0].exileCards)).toEqual([top])
      expect(game.ids(game.seats[0].mainDeck)).not.toContain(top)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('bears')
      expect(game.activate('hunter', { costPayments: [{ cardIds: ['ring'] }] }).ok).toBe(false)
    })
    it('Wernog: each opponent may investigate, otherwise loses 1 life; you investigate one plus the number who did, on entering and leaving', () => {
      for (const [answer, theirClues, myClues, theirLife] of [['yes', 1, 2, 20], ['no', 0, 1, 19]] as const) {
        const game = table()
        expect(game.cast(1, "Wernog, Rider's Chaplain", 'wernog').ok).toBe(true)
        game.resolve()
        drainAnswers(game, [answer])
        expect([clues(game, 2), clues(game, 1), game.seats[1].lifeTotal], answer).toEqual([theirClues, myClues, theirLife])
        bolt(game, 2, 'bolt', 'wernog', [answer])
        expect(game.onBattlefield(1, 'wernog')).toBeUndefined()
        expect([clues(game, 2), clues(game, 1)], answer).toEqual([theirClues * 2, myClues * 2])
      }
    })
    it('Bjorna sacrifices an artifact to ping and goad a creature', () => {
      const game = table()
      game.put(1, 'Bjorna, Nightfall Alchemist', 'bjorna')
      game.put(1, 'Sol Ring', 'ring')
      const giant = game.put(2, 'Hill Giant', 'giant')
      expect(game.activate('bjorna', { targetCardId: 'giant' }).ok).toBe(false)
      const before = JSON.stringify(giant)
      const activated = game.activate('bjorna', { targetCardId: 'giant', costPayments: [{ cardIds: ['ring'] }] })
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'ring')).toBeUndefined()
      expect(giant.damageMarked).toBe(1)
      expect(JSON.stringify(giant)).not.toBe(before)
      expect(JSON.stringify(giant).toLowerCase()).toContain('goad')
    })
    it('Soulcatchers\' Aerie gets a feather counter when your Bird dies, not an opponent\'s, and Birds get +1/+1 for each', () => {
      const game = table()
      const aerie = game.put(1, "Soulcatchers' Aerie", 'aerie')
      const mine = game.put(1, 'Storm Crow', 'mine')
      const survivor = game.put(1, 'Birds of Paradise', 'survivor')
      const theirs = game.put(2, 'Storm Crow', 'theirs')
      const base = Number(game.view(survivor).toughness)
      bolt(game, 1, 'b1', 'theirs')
      expect(aerie.featherCounters ?? 0).toBe(0)
      bolt(game, 1, 'b2', 'mine')
      expect(aerie.featherCounters).toBe(1)
      expect(Number(game.view(survivor).toughness)).toBe(base + 1)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('mine')
      expect(theirs).toBeDefined()
    })
    it('Political Triumph scries and counts only your creatures, then is sacrificed at the fourth counter for a card and counters', () => {
      const game = table()
      game.put(1, 'Political Triumph', 'triumph')
      const mine = game.put(1, 'Hill Giant', 'mine')
      const hand = game.seats[0].handCards.length
      game.state.activeSeatId = 2
      game.cast(2, 'Grizzly Bears', 'theirs'); game.resolve(); drainAnswers(game)
      expect(game.onBattlefield(1, 'triumph').planCounters ?? 0).toBe(0)
      game.state.activeSeatId = 1
      for (let index = 0; index < 3; index += 1) {
        expect(game.cast(1, 'Grizzly Bears', `bears-${index}`).ok).toBe(true)
        game.resolve(); game.resolve(); finishScry(game); drainAnswers(game)
        expect(game.onBattlefield(1, 'triumph')?.planCounters).toBe(index + 1)
      }
      expect(mine.plusOneCounters ?? 0).toBe(0)
      game.cast(1, 'Grizzly Bears', 'bears-3'); game.resolve(); game.resolve(); finishScry(game); drainAnswers(game)
      expect(game.onBattlefield(1, 'triumph')).toBeUndefined()
      expect(game.ids(game.seats[0].graveyardCards)).toContain('triumph')
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      expect(mine.plusOneCounters).toBe(1)
      expect(game.onBattlefield(1, 'bears-3').plusOneCounters).toBe(1)
      expect(game.onBattlefield(2, 'theirs').plusOneCounters ?? 0).toBe(0)
    })
    it('Boon of the Spirit Realm gets a blessing counter from each enchantment you control entering, and pumps your creatures only', () => {
      const game = table()
      const mine = game.put(1, 'Grizzly Bears', 'mine'); const theirs = game.put(2, 'Grizzly Bears', 'theirs')
      const base = Number(game.view(mine).power)
      expect(game.cast(1, 'Boon of the Spirit Realm', 'boon').ok).toBe(true)
      game.resolve(); drainAnswers(game)
      expect(game.onBattlefield(1, 'boon').blessingCounters).toBe(1)
      expect(game.cast(1, 'Court of Grace', 'court').ok).toBe(true)
      game.resolve(); drainAnswers(game)
      expect(game.onBattlefield(1, 'boon').blessingCounters).toBe(2)
      expect(Number(game.view(mine).power)).toBe(base + 2)
      expect(Number(game.view(theirs).power)).toBe(base)
      game.cast(1, 'Grizzly Bears', 'more'); game.resolve(); drainAnswers(game)
      expect(game.onBattlefield(1, 'boon').blessingCounters).toBe(2)
      game.put(2, 'Court of Grace', 'theirCourt')
      expect(game.onBattlefield(1, 'boon').blessingCounters).toBe(2)
    })
    it('Crescendo of War adds a strife counter each upkeep and pumps attackers, and only your blockers', () => {
      const run = (attackerSeat: number) => {
        const game = table()
        game.put(1, 'Crescendo of War', 'war')
        game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'theirs')
        nextStep(game, 'untap', 1); drain(game)
        nextStep(game, 'untap', 2); drain(game)
        expect(game.onBattlefield(1, 'war').strifeCounters).toBe(2)
        return game
      }
      const first = run(1)
      const bearsBase = Number(cards.get('Grizzly Bears').power); const giantBase = Number(cards.get('Hill Giant').power)
      expect(Number(first.view(first.onBattlefield(1, 'mine')).power)).toBe(bearsBase)
      first.state.activeSeatId = 1
      attack(first, 'mine')
      drainAnswers(first)
      expect(Number(first.view(first.onBattlefield(1, 'mine')).power)).toBe(bearsBase + 2)
      block(first, 'theirs', 'mine')
      expect(Number(first.view(first.onBattlefield(2, 'theirs')).power)).toBe(giantBase)
      const second = run(2)
      attackAs(second, 2, 'theirs')
      drainAnswers(second)
      block(second, 'mine', 'theirs', 1)
      expect(Number(second.view(second.onBattlefield(2, 'theirs')).power)).toBe(giantBase + 2)
      expect(Number(second.view(second.onBattlefield(1, 'mine')).power)).toBe(bearsBase + 2)
    })
    it('In Search of Greatness casts a permanent card of exactly one more mana value free, otherwise scries', () => {
      const run = (hand: string[]) => {
        const game = table()
        game.put(1, 'In Search of Greatness', 'search'); game.put(1, 'Hill Giant', 'giant')
        hand.forEach((name, index) => game.put(1, name, `h${index}`, 'handCards'))
        nextStep(game, 'untap', 1)
        game.resolve()
        return game
      }
      const cast = run(['Serra Angel', 'Grizzly Bears'])
      expect(cast.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
      expect(offered(cast)).toEqual(['h0'])
      cast.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const card = cast.seats[0].handCards.find((entry: any) => entry.id === 'h0')
      const played: any = castSpell(cast.seats, cast.state, 1, 'h0', getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(played.ok, played.error).toBe(true)
      drainAnswers(cast)
      expect(cast.onBattlefield(1, 'h0')).toBeDefined()
      expect(cast.onBattlefield(1, 'h1')).toBeUndefined()
      expect(cast.seats[0].pendingInspection).toBeFalsy()
      const declined = run(['Serra Angel'])
      declined.answer(1, { value: 'decline' })
      expect(declined.seats[0].pendingInspection).toBeTruthy()
      expect(declined.onBattlefield(1, 'h0')).toBeUndefined()
      const none = run(['Grizzly Bears'])
      expect(none.state.pendingKeywordChoice?.decision?.type).not.toBe('castOffer')
      expect(none.seats[0].pendingInspection).toBeTruthy()
      expect(none.onBattlefield(1, 'h0')).toBeUndefined()
    })
    it('Volrath\'s Dungeon: any player may pay 5 life to destroy it, only during their own turn', () => {
      const game = table()
      game.put(1, "Volrath's Dungeon", 'dungeon')
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 2
      // Seat 1 can't during seat 2's turn; seat 2 can, paying its own life.
      expect(game.activate('dungeon', { index: 0 }).ok).toBe(false)
      const theirs: any = activateLandAbility(game.seats, game.state, 2, 'dungeon', 0)
      expect(theirs.ok, theirs.error).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'dungeon')).toBeUndefined()
      expect(game.seats[1].lifeTotal).toBe(15)
      expect(game.seats[0].lifeTotal).toBe(20)
      const mine = table()
      mine.put(1, "Volrath's Dungeon", 'dungeon')
      mine.seats[0].lifeTotal = 4
      expect(mine.activate('dungeon', { index: 0 }).ok).toBe(false)
      mine.seats[0].lifeTotal = 20
      expect(mine.activate('dungeon', { index: 0 }).ok).toBe(true)
      mine.resolve()
      expect(mine.seats[0].lifeTotal).toBe(15)
      expect(mine.onBattlefield(1, 'dungeon')).toBeUndefined()
    })
    it('Volrath\'s Dungeon: discard a card to make a target player put a card from their hand on top of their library, at sorcery speed', () => {
      const game = table()
      game.put(1, "Volrath's Dungeon", 'dungeon')
      game.put(1, 'Island', 'discard', 'handCards')
      game.put(2, 'Hill Giant', 'giant', 'handCards'); game.put(2, 'Grizzly Bears', 'bears', 'handCards')
      game.state.step = 'declareAttackers'
      expect((activateLandAbility(game.seats, game.state, 1, 'dungeon', 1, undefined, undefined, 2, 'discard') as any).ok).toBe(false)
      game.state.step = 'precombatMain'
      const activated: any = activateLandAbility(game.seats, game.state, 1, 'dungeon', 1, undefined, undefined, 2, 'discard')
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.state.pendingKeywordChoice?.chooserSeatId).toBe(2)
      drainAnswers(game, ['bears'])
      expect(game.ids(game.seats[0].graveyardCards)).toContain('discard')
      expect(game.ids(game.seats[1].handCards)).toEqual(['giant'])
      expect(game.seats[1].mainDeck.at(-1).id).toBe('bears')
    })
    it('Gaea\'s Touch puts a basic Forest from hand onto the battlefield once each turn at sorcery speed, and sacrifices for {G}{G}', () => {
      const game = table()
      game.put(1, "Gaea's Touch", 'touch')
      game.put(1, 'Forest', 'forest', 'handCards'); game.put(1, 'Island', 'island', 'handCards'); game.put(1, 'Forest', 'forest2', 'handCards')
      game.state.step = 'declareAttackers'
      expect(game.activate('touch', { index: 0 }).ok).toBe(false)
      game.state.step = 'precombatMain'
      const activated = game.activate('touch', { index: 0 })
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(offered(game)).toEqual(expect.arrayContaining(['forest']))
      expect(offered(game)).not.toContain('island')
      drainAnswers(game, ['forest'])
      expect(game.onBattlefield(1, 'forest')).toBeDefined()
      expect(game.activate('touch', { index: 0 }).ok).toBe(false)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const sacrificed = game.activate('touch', { index: 1 })
      expect(sacrificed.ok, sacrificed.error).toBe(true)
      if (game.state.stack.length) game.resolve()
      expect(game.onBattlefield(1, 'touch')).toBeUndefined()
      expect(game.seats[0].manaCounters.green).toBe(2)
    })
  })
})

describe("c5a-authored-permanents", () => {
  // C5A: authored definitions for permanents (round 18).
  let cards: Map<string, any>
  const NAMES = ['Gyre Engineer', "Dromar's Attendant", 'Undead Slayer', 'Metathran Elite', 'Whimwader', 'Godhunter Octopus',
    'Tectonic Instability', 'Relic Bane', 'Street Sweeper', 'Eiganjo Free-Riders', 'Graveyard Marshal',
    'Saprazzan Breaker', 'Grizzly Bears', 'Hill Giant', 'Walking Corpse', 'Pacifism', 'Island', 'Forest', 'Plains', 'Swamp',
    'Mountain', 'Serra Angel', 'Pegasus Charger', 'Coral Merfolk', 'Sol Ring', 'Cathedral of Serra']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const tapped = (card: any) => (card.rotation ?? 0) !== 0

  describe('C5A permanent spells', () => {
    it('casts each card for its mana cost', () => {
      for (const [name, cost] of [['Gyre Engineer', { green: 8, blue: 8 }], ["Dromar's Attendant", { colorless: 4 }],
        ['Undead Slayer', { white: 8 }], ['Metathran Elite', { blue: 7 }], ['Whimwader', { blue: 8 }],
        ['Godhunter Octopus', { blue: 8 }], ['Tectonic Instability', { red: 8 }],
        ['Street Sweeper', { colorless: 3 }], ['Eiganjo Free-Riders', { white: 8 }],
        ['Graveyard Marshal', { black: 7 }], ['Saprazzan Breaker', { blue: 8 }]] as const) {
        const game = table()
        const result = game.cast(1, name, 'card')
        expect(result?.ok, name).toBe(true)
        expect(game.seats[0].manaCounters, name).toMatchObject(cost)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
    })
  })

  describe('Gyre Engineer and Dromar\'s Attendant', () => {
    it('Gyre Engineer taps for {G}{U}', () => {
      const game = table()
      game.put(1, 'Gyre Engineer', 'engineer')
      const result = game.activate('engineer')
      expect(result.ok, result.error).toBe(true)
      if (game.state.stack.length > 0) game.resolve()
      expect(game.seats[0].manaCounters).toMatchObject({ green: 10, blue: 10 })
      expect(tapped(game.onBattlefield(1, 'engineer'))).toBe(true)
      expect(game.activate('engineer').ok).toBe(false)
    })

    it("Dromar's Attendant sacrifices itself for {W}{U}{B}", () => {
      const game = table()
      game.put(1, "Dromar's Attendant", 'attendant')
      const before = Object.values(game.seats[0].manaCounters).reduce((total: number, amount: any) => total + amount, 0) as number
      const result = game.activate('attendant')
      expect(result.ok, result.error).toBe(true)
      expect(game.state.stack).toEqual([]) // a mana ability doesn't use the stack (605.3b)
      const after = Object.values(game.seats[0].manaCounters).reduce((total: number, amount: any) => total + amount, 0) as number
      expect(after).toBe(before + 2)
      expect(game.seats[0].manaCounters).toMatchObject({ white: 10, blue: 10, black: 10 })
      expect(game.onBattlefield(1, 'attendant')).toBeUndefined()
      expect(game.ids(game.seats[0].graveyardCards)).toContain('attendant')
    })

    it("Dromar's Attendant can't be activated without {1}", () => {
      const game = table()
      game.put(1, "Dromar's Attendant", 'attendant')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      expect(game.activate('attendant').ok).toBe(false)
      expect(game.onBattlefield(1, 'attendant')).toBeDefined()
    })
  })

  describe('Undead Slayer', () => {
    it('exiles a Zombie, and offers nothing else', () => {
      const game = table()
      game.put(1, 'Undead Slayer', 'slayer')
      game.put(2, 'Walking Corpse', 'zombie')
      game.put(2, 'Grizzly Bears', 'bears')
      expect(game.activate('slayer', { targetCardId: 'bears' }).ok).toBe(false)
      const result = game.activate('slayer', { targetCardId: 'zombie' })
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      expect(game.onBattlefield(2, 'zombie')).toBeUndefined()
      expect(game.ids(game.seats[1].exileCards)).toEqual(['zombie'])
      expect(game.onBattlefield(2, 'bears')).toBeDefined()
      expect(tapped(game.onBattlefield(1, 'slayer'))).toBe(true)
    })
  })

  describe('Metathran Elite', () => {
    it("can't be blocked only while it's enchanted", () => {
      const game = table()
      game.put(1, 'Metathran Elite', 'elite')
      expect(game.view(game.onBattlefield(1, 'elite')).keywords).not.toContain("Can't be blocked")
      const aura = game.put(2, 'Pacifism', 'aura')
      aura.attachedToCardId = 'elite'
      expect(game.view(game.onBattlefield(1, 'elite')).keywords).toContain("Can't be blocked")
    })
  })

  describe('Whimwader and Godhunter Octopus', () => {
    const attack = (game: any, id: string, defender: number) => {
      game.state.step = 'declareAttackers'
      game.view(game.onBattlefield(1, id))
      return declareAttacker(game.seats, game.state, 1, id, defender) as any
    }

    it("Whimwader attacks only a player who controls a blue permanent", () => {
      const game = table()
      game.put(1, 'Whimwader', 'wader')
      game.put(1, 'Island', 'mine')
      game.put(2, 'Forest', 'forest')
      expect(attack(game, 'wader', 2).ok).toBe(false)
      game.put(2, 'Pegasus Charger', 'white-card')
      game.put(2, 'Island', 'island')
      // A white creature and an Island (a colorless land) are not blue permanents.
      expect(attack(game, 'wader', 2).ok).toBe(false)
      game.put(2, 'Coral Merfolk', 'blue-card')
      expect(attack(game, 'wader', 2).ok).toBe(true)
    })

    it('Godhunter Octopus attacks only a player who controls an enchantment or an enchanted permanent', () => {
      const game = table()
      game.put(1, 'Godhunter Octopus', 'octopus')
      game.put(2, 'Grizzly Bears', 'bears')
      expect(attack(game, 'octopus', 2).ok).toBe(false)
      const aura = game.put(1, 'Pacifism', 'aura')
      aura.attachedToCardId = 'bears'
      expect(attack(game, 'octopus', 2).ok).toBe(true)
    })

    it('Godhunter Octopus attacks a player who controls an enchantment', () => {
      const game = table()
      game.put(1, 'Godhunter Octopus', 'octopus')
      game.put(2, 'Tectonic Instability', 'enchantment')
      expect(attack(game, 'octopus', 2).ok).toBe(true)
    })
  })

  describe('Tectonic Instability', () => {
    it("taps all lands of the controller of the land that entered", () => {
      const game = table()
      game.put(1, 'Tectonic Instability', 'instability')
      game.put(1, 'Island', 'mine')
      game.put(2, 'Forest', 'f1')
      game.put(2, 'Forest', 'f2')
      game.put(2, 'Grizzly Bears', 'bears')
      game.trigger([{ type: 'permanent-entered', cardId: 'f1', seatId: 2 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(tapped(game.onBattlefield(2, 'f1'))).toBe(true)
      expect(tapped(game.onBattlefield(2, 'f2'))).toBe(true)
      expect(tapped(game.onBattlefield(1, 'mine'))).toBe(false)
      expect(tapped(game.onBattlefield(2, 'bears'))).toBe(false)
    })

    it('ignores a creature entering', () => {
      const game = table()
      game.put(1, 'Tectonic Instability', 'instability')
      game.put(2, 'Grizzly Bears', 'bears')
      game.trigger([{ type: 'permanent-entered', cardId: 'bears', seatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Relic Bane', () => {
    it('makes its controller lose 2 life at their upkeep while enchanting an artifact', () => {
      const game = table()
      game.put(1, 'Sol Ring', 'ring')
      game.put(2, 'Relic Bane', 'bane').attachedToCardId = 'ring'
      game.trigger([{ type: 'upkeep-begins', cardId: 'ring', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(18)
      expect(game.seats[1].lifeTotal).toBe(20)
    })

    it('is cast targeting an artifact for its mana cost', () => {
      const game = table()
      game.put(1, 'Sol Ring', 'ring')
      expect(game.cast(1, 'Relic Bane', 'bane', { targetCardId: 'ring' })?.ok).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ black: 7 })
      game.resolve()
      expect(game.onBattlefield(1, 'bane')?.attachedToCardId).toBe('ring')
    })

    it("can't enchant a creature", () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.cast(1, 'Relic Bane', 'bane', { targetCardId: 'bears' })?.ok).toBe(false)
    })
  })

  describe('Street Sweeper', () => {
    it('destroys all Auras attached to the target land when it attacks', () => {
      const game = table()
      game.put(1, 'Street Sweeper', 'sweeper')
      game.put(2, 'Forest', 'forest')
      game.put(2, 'Island', 'island')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(1, 'Pacifism', 'aura-one').attachedToCardId = 'forest'
      game.put(2, 'Pacifism', 'aura-two').attachedToCardId = 'forest'
      game.put(1, 'Pacifism', 'aura-other').attachedToCardId = 'bears'
      game.trigger([{ type: 'creature-attacks', cardId: 'sweeper', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])
      expect(game.state.stack).toHaveLength(1)
      expect(targetCardIds(game.state)?.sort()).toEqual(['forest', 'island'])
      game.answer(1, { value: 'forest' })
      game.resolve()
      expect(game.onBattlefield(1, 'aura-one')).toBeUndefined()
      expect(game.onBattlefield(2, 'aura-two')).toBeUndefined()
      expect(game.onBattlefield(1, 'aura-other')).toBeDefined()
      expect(game.onBattlefield(2, 'forest')).toBeDefined()
    })
  })

  describe('Eiganjo Free-Riders', () => {
    it('returns a white creature you control at your upkeep', () => {
      const game = table()
      game.put(1, 'Eiganjo Free-Riders', 'riders')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Serra Angel', 'angel')
      game.trigger([{ type: 'upkeep-begins', cardId: 'riders', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      game.answer(1, { value: 'angel' })
      expect(game.onBattlefield(1, 'angel')).toBeUndefined()
      expect(game.ids(game.seats[0].handCards)).toEqual(['angel'])
      expect(game.onBattlefield(1, 'riders')).toBeDefined()
      expect(game.onBattlefield(1, 'bears')).toBeDefined()
    })
  })

  describe('Graveyard Marshal', () => {
    it('exiles a creature card from your graveyard to create a tapped Zombie', () => {
      const game = table()
      game.put(1, 'Graveyard Marshal', 'marshal')
      game.put(1, 'Grizzly Bears', 'dead', 'graveyardCards')
      const result = game.activate('marshal', { costPayments: [{ cardIds: ['dead'] }] })
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      expect(game.ids(game.seats[0].exileCards)).toEqual(['dead'])
      const zombie = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Zombie')
      expect(zombie).toBeDefined()
      expect(tapped(zombie)).toBe(true)
      expect(game.view(zombie).power).toBe(2)
      expect(game.view(zombie).colors).toEqual(['B'])
    })

    it('needs a creature card in the graveyard', () => {
      const game = table()
      game.put(1, 'Graveyard Marshal', 'marshal')
      game.put(1, 'Island', 'land', 'graveyardCards')
      expect(game.activate('marshal', { costPayments: [{ cardIds: ['land'] }] }).ok).toBe(false)
      expect(game.activate('marshal').ok).toBe(false)
    })
  })

  describe('Saprazzan Breaker', () => {
    it("mills a card and can't be blocked this turn only when a land was milled", () => {
      const game = table()
      game.put(1, 'Saprazzan Breaker', 'breaker')
      const result = game.activate('breaker')
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      expect(game.seats[0].graveyardCards).toHaveLength(1)
      expect(game.view(game.onBattlefield(1, 'breaker')).keywords).toContain("Can't be blocked")
    })

    it('stays blockable when a nonland card was milled', () => {
      const game = table()
      game.put(1, 'Saprazzan Breaker', 'breaker')
      game.seats[0].mainDeck = [{ ...structuredClone(cards.get('Grizzly Bears')), id: 'top', ownerSeatId: 1 }]
      const result = game.activate('breaker')
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['top'])
      expect(game.view(game.onBattlefield(1, 'breaker')).keywords).not.toContain("Can't be blocked")
    })
  })
})
