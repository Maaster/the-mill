// Consolidated test suite (11 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { destroyCreatureForRules } from '../server/rules-state/rules-destruction.mjs'
import { findBattlefieldCard } from '../server/rules-characteristics.mjs'
import { table as __imp_table_1 } from './support/c3-table'
import { loadCommanderCardMap, loadCommanderCardProfiles } from './support/game-fixtures'
import { activateLandAbility, createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { declareAttacker, declareBlocker, advanceCombatStep, resolveCombatDamage } from '../server/combat-rules.mjs'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects, getCardSpellDefinition } from '../server/card-rules.mjs'
import { activateKeywordAbility, castSpell } from '../server/rules-casting.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { applyReplacementEffects, performStateBasedActions } from '../server/rules-state.mjs'
import { activateLandAbility as __imp_activateLandAbility_2 } from '../server/rules-stack.mjs'
import { resolveInspection } from '../server/table/library-actions.mjs'

describe("c24a-authored-creature-triggers", () => {
  const table = __imp_table_1
  // C24A: authored creatures with enter and death triggers, played through the rules engine.
  const NAMES = ['Sandstone Oracle', 'Skulking Killer', 'Wakandan Royal Guard', 'Noxious Gearhulk', 'Carrion Locust',
    'Resolute Archangel', 'Elder Cathar', 'Graft Surgeon', 'Iron Apprentice', 'Grizzly Bears', 'Hill Giant',
    'Hellcat, Undying Vigilante', 'Veteran Explorer', 'Island', 'Forest']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack, answering each pending choice with `answers` in order (a value, or the first option).
  function drain(game: any, answers: string[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 30 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        game.answer(choice.chooserSeatId, { value: wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes' })
      } else game.resolve()
    }
  }
  const offered = (game: any) => (game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.id ?? option.value)
  const entered = (game: any, id: string, seatId = 1) => game.trigger([{ type: 'permanent-entered', cardId: id, seatId }])
  const kill = (game: any, id: string) => {
    const events: any[] = []
    destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, id), {}, events)
    game.trigger(events)
  }
  const counters = (game: any, card: any) => game.view(card).power - Number(cards.get(card.name).power)
  // Cast a card from hand and resolve it so it enters through the real path.
  const castAndResolve = (game: any, name: string, id: string) => {
    const cast = game.cast(1, name, id)
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
  }
  const fillHand = (game: any, seatIndex: number, count: number) => {
    for (let index = 0; index < count; index += 1) game.put(seatIndex + 1, 'Island', `hand-${seatIndex}-${index}`, 'handCards')
  }

  describe('C24A enter triggers', () => {
    it('Sandstone Oracle draws the difference when the chosen opponent has more cards in hand', () => {
      const game = table(cards)
      game.put(1, 'Sandstone Oracle', 'oracle')
      fillHand(game, 0, 1); fillHand(game, 1, 4)
      entered(game, 'oracle')
      drain(game)
      expect(game.seats[0].handCards.length).toBe(4)
      // Not more cards than you: nothing is drawn.
      const second = table(cards)
      second.put(1, 'Sandstone Oracle', 'oracle')
      fillHand(second, 0, 3); fillHand(second, 1, 3)
      entered(second, 'oracle')
      drain(second)
      expect(second.seats[0].handCards.length).toBe(3)
    })

    it('Skulking Killer shrinks the target only when its controller has no other creature', () => {
      const game = table(cards)
      game.put(1, 'Skulking Killer', 'killer')
      const lone = game.put(2, 'Hill Giant', 'lone')
      game.put(1, 'Grizzly Bears', 'mine')
      entered(game, 'killer')
      expect(offered(game)).toEqual(['lone'])
      drain(game)
      expect(game.view(lone).power).toBe(Number(cards.get('Hill Giant').power) - 2)
      expect(game.view(lone).toughness).toBe(Number(cards.get('Hill Giant').toughness) - 2)
      const crowded = table(cards)
      crowded.put(1, 'Skulking Killer', 'killer')
      const giant = crowded.put(2, 'Hill Giant', 'giant')
      crowded.put(2, 'Grizzly Bears', 'bears')
      entered(crowded, 'killer')
      drain(crowded, ['giant'])
      expect(crowded.view(giant).power).toBe(Number(cards.get('Hill Giant').power))
    })

    it('Wakandan Royal Guard puts one counter on a creature, two on another Hero', () => {
      const game = table(cards)
      game.put(1, 'Wakandan Royal Guard', 'guard')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const hero = game.put(1, 'Hellcat, Undying Vigilante', 'hero')
      entered(game, 'guard')
      drain(game, ['bears'])
      expect(counters(game, bears)).toBe(1)
      entered(game, 'guard')
      drain(game, ['hero'])
      expect(counters(game, hero)).toBe(2)
      // The Guard itself is a Hero, but not "another" one.
      entered(game, 'guard')
      drain(game, ['guard'])
      expect(counters(game, game.onBattlefield(1, 'guard'))).toBe(1)
    })

    it('Noxious Gearhulk may destroy another creature and gain life equal to its toughness', () => {
      const game = table(cards)
      game.put(1, 'Noxious Gearhulk', 'hulk')
      game.put(2, 'Hill Giant', 'giant')
      entered(game, 'hulk')
      expect(offered(game)).toEqual(['giant'])
      drain(game, ['giant', 'no'])
      expect(game.onBattlefield(2, 'giant')).toBeTruthy()
      expect(game.seats[0].lifeTotal).toBe(20)
      entered(game, 'hulk')
      drain(game, ['giant', 'yes'])
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      expect(game.seats[0].lifeTotal).toBe(20 + Number(cards.get('Hill Giant').toughness))
    })

    it('Carrion Locust exiles an opponent card and costs them 1 life only for a creature card', () => {
      const game = table(cards)
      game.put(1, 'Carrion Locust', 'locust')
      game.put(1, 'Hill Giant', 'mine', 'graveyardCards')
      game.put(2, 'Island', 'land', 'graveyardCards')
      game.put(2, 'Hill Giant', 'dead', 'graveyardCards')
      entered(game, 'locust')
      expect(offered(game).sort()).toEqual(['dead', 'land'])
      drain(game, ['land'])
      expect(game.ids(game.seats[1].exileCards)).toEqual(['land'])
      expect(game.seats[1].lifeTotal).toBe(20)
      entered(game, 'locust')
      drain(game, ['dead'])
      expect(game.ids(game.seats[1].exileCards)).toEqual(['land', 'dead'])
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['mine'])
    })

    it('Resolute Archangel sets your life to your starting life total only if it is lower', () => {
      const game = table(cards)
      game.seats[0].startingLifeTotal = 20
      game.seats[0].lifeTotal = 7
      game.put(1, 'Resolute Archangel', 'angel')
      entered(game, 'angel')
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(20)
      // At or above the starting life total the trigger doesn't go on the stack.
      game.seats[0].lifeTotal = 25
      entered(game, 'angel')
      expect(game.state.stack.length).toBe(0)
      expect(game.seats[0].lifeTotal).toBe(25)
    })
  })

  describe('C24A death triggers', () => {
    it('Elder Cathar puts one counter on a creature you control, two on a Human', () => {
      const game = table(cards)
      game.put(1, 'Elder Cathar', 'cathar')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'theirs')
      kill(game, 'cathar')
      expect(offered(game)).toEqual(['bears'])
      drain(game)
      expect(counters(game, bears)).toBe(1)
      const second = table(cards)
      second.put(1, 'Elder Cathar', 'cathar')
      const human = second.put(1, 'Veteran Explorer', 'human')
      kill(second, 'cathar')
      drain(second)
      expect(counters(second, human)).toBe(2)
    })

    it('Graft Surgeon enters with a counter and moves its counters to up to one creature when it dies', () => {
      const game = table(cards)
      castAndResolve(game, 'Graft Surgeon', 'surgeon')
      const surgeon = game.onBattlefield(1, 'surgeon')
      expect(counters(game, surgeon)).toBe(1)
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      kill(game, 'surgeon')
      drain(game, ['bears'])
      expect(counters(game, bears)).toBe(1)
      // Up to one: it can die with no target.
      const lone = table(cards)
      castAndResolve(lone, 'Graft Surgeon', 'surgeon')
      kill(lone, 'surgeon')
      drain(lone)
      expect(lone.ids(lone.seats[0].graveyardCards)).toEqual(['surgeon'])
    })

    it('Iron Apprentice moves its counters only if it had counters when it died', () => {
      const game = table(cards)
      castAndResolve(game, 'Iron Apprentice', 'apprentice')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      kill(game, 'apprentice')
      drain(game, ['bears'])
      expect(counters(game, bears)).toBe(1)
      // Without counters it doesn't trigger.
      const bare = table(cards)
      bare.put(1, 'Iron Apprentice', 'apprentice')
      const other = bare.put(1, 'Grizzly Bears', 'bears')
      kill(bare, 'apprentice')
      expect(bare.state.stack.length).toBe(0)
      expect(counters(bare, other)).toBe(0)
    })
  })
})

describe("c25a-authored-creature-abilities", () => {
  const makeTable = __imp_table_1
  // C25A: authored creatures with mana and tap abilities.
  let cards: Map<string, any>
  const NAMES = ['Magus of the Coffers', 'Grave Robbers', 'Loot, the Nexus', 'Selfless Exorcist', 'Brigid, Hero of Kinsbaile', 'Swamp', 'Island', 'Grizzly Bears', 'Hill Giant', 'Llanowar Elves',
    'Sol Ring', 'Serra Angel']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const dry = (game: any, extra: any = {}) => { game.seats[0].manaCounters = { ...none, ...extra } }
  const activate = (game: any, id: string, o: { target?: string, second?: string, third?: string, seat?: number, color?: string } = {}) =>
    activateLandAbility(game.seats, game.state, 1, id, 0, o.target, undefined, o.seat, undefined, undefined, undefined, undefined, undefined,
      undefined, o.second, undefined, o.color, undefined, undefined, o.third ? [o.target, o.second, o.third] : undefined) as any
  const run = (game: any, id: string, o: any = {}) => {
    const activated = activate(game, id, o)
    if (activated.ok && game.state.stack.length) game.resolve()
    return activated
  }

  describe('Magus of the Coffers', () => {
    it('pays {2} and taps for {B} per Swamp', () => {
      const game = table()
      game.put(1, 'Magus of the Coffers', 'src')
      for (const id of ['s1', 's2', 's3']) game.put(1, 'Swamp', id)
      game.put(1, 'Island', 'island')
      dry(game, { colorless: 2 })
      expect(run(game, 'src').ok).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ ...none, black: 3 })
    })
    it("can't be activated without {2}", () => {
      const game = table()
      game.put(1, 'Magus of the Coffers', 'src')
      dry(game, { colorless: 1 })
      expect(run(game, 'src').ok).toBe(false)
    })
  })

  describe('Loot, the Nexus', () => {
    it('adds one mana of the chosen color per different power', () => {
      const game = table()
      game.put(1, 'Loot, the Nexus', 'src')
      game.put(1, 'Grizzly Bears', 'b1')
      game.put(1, 'Grizzly Bears', 'b2')
      game.put(1, 'Hill Giant', 'giant')
      dry(game)
      expect(run(game, 'src', { color: 'red' }).ok).toBe(true)
      // Loot 3, Bears 2, Hill Giant 3: powers 2 and 3.
      expect(game.seats[0].manaCounters).toMatchObject({ ...none, red: 2 })
    })
    it("doesn't count the opponent's creatures", () => {
      const game = table()
      game.put(1, 'Loot, the Nexus', 'src')
      game.put(2, 'Serra Angel', 'angel')
      dry(game)
      expect(run(game, 'src', { color: 'green' }).ok).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ ...none, green: 1 })
    })
  })

  describe('Grave Robbers', () => {
    it('exiles an artifact card from a graveyard and gains 2 life', () => {
      const game = table()
      game.put(1, 'Grave Robbers', 'src')
      game.put(2, 'Sol Ring', 'ring', 'graveyardCards')
      dry(game, { black: 1 })
      const done = run(game, 'src', { target: 'ring' })
      expect(done.ok, done.error).toBe(true)
      expect(game.ids(game.seats[1].exileCards)).toContain('ring')
      expect(game.seats[0].lifeTotal).toBe(22)
    })
    it("can't target a nonartifact card", () => {
      const game = table()
      game.put(1, 'Grave Robbers', 'src')
      game.put(2, 'Grizzly Bears', 'bears', 'graveyardCards')
      dry(game, { black: 1 })
      expect(run(game, 'src', { target: 'bears' }).ok).toBe(false)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('Selfless Exorcist', () => {
    it('exiles a creature card and takes damage equal to its power', () => {
      const game = table()
      game.put(1, 'Selfless Exorcist', 'src')
      game.put(2, 'Hill Giant', 'giant', 'graveyardCards')
      const done = run(game, 'src', { target: 'giant' })
      expect(done.ok, done.error).toBe(true)
      expect(game.ids(game.seats[1].exileCards)).toContain('giant')
      expect(game.onBattlefield(1, 'src').damageMarked).toBe(3)
    })
    it("can't target a noncreature card", () => {
      const game = table()
      game.put(1, 'Selfless Exorcist', 'src')
      game.put(2, 'Sol Ring', 'ring', 'graveyardCards')
      expect(run(game, 'src', { target: 'ring' }).ok).toBe(false)
    })
  })

  describe('Brigid, Hero of Kinsbaile', () => {
    it('damages only the attacking and blocking creatures of the target player', () => {
      const game = table()
      game.put(1, 'Brigid, Hero of Kinsbaile', 'src')
      game.put(2, 'Grizzly Bears', 'att')
      game.put(2, 'Grizzly Bears', 'blk')
      game.put(2, 'Hill Giant', 'idle')
      game.put(1, 'Hill Giant', 'mine')
      game.state.step = 'declareBlockers'
      game.state.attackers = [{ cardId: 'att', seatId: 2, defenderSeatId: 1 }, { cardId: 'mine', seatId: 1, defenderSeatId: 2 }]
      game.state.blockers = [{ cardId: 'blk', attackerId: 'mine' }]
      const done = run(game, 'src', { seat: 2 })
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(2, 'att')).toBeUndefined()
      expect(game.onBattlefield(2, 'blk')).toBeUndefined()
      expect(game.onBattlefield(2, 'idle').damageMarked).toBe(0)
      expect(game.onBattlefield(1, 'mine').damageMarked).toBe(0)
    })
  })
})

describe("c25b-authored-creature-abilities", () => {
  const makeTable = __imp_table_1
  // C25B: authored creatures with custom activated and static abilities.
  let cards: Map<string, any>
  const NAMES = ['Vile Manifestation', 'Mine Worker', 'Power Plant Worker', 'Tower Worker', 'Wakestone Gargoyle', 'Wall of Corpses', 'Urborg Phantom',
    'Jungle Patrol', 'Sylvan Advocate', 'Akron Legionnaire', 'Wellgabber Apothecary', 'Grizzly Bears', 'Hill Giant', 'Forest', 'Island',
    'Wall of Omens', 'Cloudkin Seer', 'Sol Ring', 'Merfolk of the Pearl Trident', 'Kithkin Zephyrnaut',
    'Plains', 'Mountain', 'Giant Growth', 'Llanowar Elves', 'Shivan Dragon', 'Serra Angel']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const dry = (game: any, extra: any = {}) => { game.seats[0].manaCounters = { ...none, ...extra } }
  const activate = (game: any, id: string, o: { index?: number, target?: string, costPayments?: any[] } = {}) =>
    activateLandAbility(game.seats, game.state, 1, id, o.index ?? 0, o.target, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, o.costPayments) as any
  const run = (game: any, id: string, o: any = {}) => {
    const activated = activate(game, id, o)
    if (activated.ok && game.state.stack.length) game.resolve()
    return activated
  }
  const attack = (game: any, id: string) => {
    game.state.step = 'declareAttackers'
    game.onBattlefield(1, id).enteredTurnNumber = 0
    game.view(game.onBattlefield(1, id)) // refreshes the static effects
    return (declareAttacker(game.seats, game.state, 1, id, 2) as any).ok
  }

  describe('Vile Manifestation', () => {
    it('gets +1/+0 for each card with cycling in your graveyard', () => {
      const game = table()
      game.put(1, 'Vile Manifestation', 'src')
      expect(game.view(game.onBattlefield(1, 'src')).power).toBe(0)
      game.put(1, 'Vile Manifestation', 'g1', 'graveyardCards')
      game.put(1, 'Cloudkin Seer', 'g2', 'graveyardCards')
      game.put(2, 'Vile Manifestation', 'g3', 'graveyardCards')
      expect(game.view(game.onBattlefield(1, 'src')).power).toBe(1)
    })
  })

  describe('Mine Worker', () => {
    it('gains 1 life, or 3 with Power Plant Worker and Tower Worker', () => {
      const game = table()
      game.put(1, 'Mine Worker', 'src')
      expect(run(game, 'src').ok).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(21)
      const second = table()
      second.put(1, 'Mine Worker', 'src')
      second.put(1, 'Power Plant Worker', 'pp')
      expect(run(second, 'src').ok).toBe(true)
      expect(second.seats[0].lifeTotal).toBe(21)
      const third = table()
      third.put(1, 'Mine Worker', 'src')
      third.put(1, 'Power Plant Worker', 'pp')
      third.put(1, 'Tower Worker', 'tw')
      expect(run(third, 'src').ok).toBe(true)
      expect(third.seats[0].lifeTotal).toBe(23)
    })
    it("doesn't count the opponent's creatures", () => {
      const game = table()
      game.put(1, 'Mine Worker', 'src')
      game.put(2, 'Power Plant Worker', 'pp')
      game.put(2, 'Tower Worker', 'tw')
      expect(run(game, 'src').ok).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(21)
    })
  })

  describe('Wakestone Gargoyle', () => {
    it('lets creatures with defender attack this turn', () => {
      const game = table()
      game.put(1, 'Wakestone Gargoyle', 'src')
      game.put(1, 'Wall of Omens', 'wall')
      game.put(1, 'Grizzly Bears', 'bears')
      dry(game, { white: 1, colorless: 1 })
      expect(attack(game, 'wall')).toBe(false)
      game.state.step = 'precombatMain'
      expect(run(game, 'src').ok).toBe(true)
      expect(attack(game, 'wall')).toBe(true)
    })
    it("can't be activated without {1}{W}", () => {
      const game = table()
      game.put(1, 'Wakestone Gargoyle', 'src')
      dry(game, { white: 1 })
      expect(run(game, 'src').ok).toBe(false)
    })
  })

  describe('Wall of Corpses', () => {
    it('sacrifices itself to destroy the creature it is blocking', () => {
      const game = table()
      game.put(1, 'Wall of Corpses', 'src')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'other')
      game.state.step = 'declareBlockers'
      game.state.attackers = [{ cardId: 'giant', seatId: 2, defenderSeatId: 1 }, { cardId: 'other', seatId: 2, defenderSeatId: 1 }]
      game.state.blockers = [{ cardId: 'src', attackerId: 'giant' }]
      dry(game, { black: 1 })
      expect(run(game, 'src', { target: 'other' }).ok).toBe(false)
      expect(game.onBattlefield(1, 'src')).toBeDefined()
      const done = run(game, 'src', { target: 'giant' })
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      expect(game.onBattlefield(1, 'src')).toBeUndefined()
      expect(game.onBattlefield(2, 'other')).toBeDefined()
    })
  })

  describe('Urborg Phantom', () => {
    it("can't block and can prevent combat damage to and by itself", () => {
      const game = table()
      game.put(1, 'Urborg Phantom', 'src')
      expect(game.view(game.onBattlefield(1, 'src')).keywords).toContain("Can't block")
      dry(game, { blue: 1 })
      expect(run(game, 'src').ok).toBe(true)
      expect(game.state.replacementEffects?.some((effect: any) => effect.damageToOrByCardId === 'src' && effect.combatDamageOnly)).toBe(true)
      dry(game)
      expect(run(game, 'src').ok).toBe(false)
    })
  })

  describe('Jungle Patrol', () => {
    it('makes a Wood token, and sacrifices only a token named Wood for {R}', () => {
      const game = table()
      game.put(1, 'Jungle Patrol', 'src')
      dry(game, { green: 1, colorless: 1 })
      expect(run(game, 'src').ok).toBe(true)
      const wood = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Wood')
      expect(wood).toBeDefined()
      expect(wood.isToken ?? wood.token).toBeTruthy()
      game.put(1, 'Grizzly Bears', 'bears')
      dry(game)
      expect(run(game, 'src', { index: 1, costPayments: [{ cardIds: ['bears'] }] }).ok).toBe(false)
      const done = run(game, 'src', { index: 1, costPayments: [{ cardIds: [wood.id] }] })
      expect(done.ok, done.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ ...none, red: 1 })
      expect(game.onBattlefield(1, wood.id)).toBeUndefined()
    })
  })

  describe('Sylvan Advocate', () => {
    it('gets +2/+2 with six lands, and so do your land creatures', () => {
      const game = table()
      game.put(1, 'Sylvan Advocate', 'src')
      for (let index = 0; index < 5; index += 1) game.put(1, 'Forest', `f${index}`)
      expect(game.view(game.onBattlefield(1, 'src')).power).toBe(2)
      game.put(1, 'Forest', 'f5')
      expect(game.view(game.onBattlefield(1, 'src')).power).toBe(4)
      expect(game.view(game.onBattlefield(1, 'src')).toughness).toBe(5)
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(2)
    })
  })

  describe('Akron Legionnaire', () => {
    it("stops other nonartifact creatures you control from attacking, but not the opponent's", () => {
      const game = table()
      game.put(1, 'Akron Legionnaire', 'src')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Sol Ring', 'ring')
      expect(attack(game, 'bears')).toBe(false)
      expect(attack(game, 'src')).toBe(true)
    })
  })

  describe('Wellgabber Apothecary', () => {
    it('prevents all damage to a tapped Merfolk or Kithkin creature only', () => {
      const game = table()
      game.put(1, 'Wellgabber Apothecary', 'src')
      game.put(1, 'Merfolk of the Pearl Trident', 'merfolk').rotation = 90
      game.put(1, 'Kithkin Zephyrnaut', 'kithkin').rotation = 90
      game.put(1, 'Grizzly Bears', 'bears').rotation = 90
      game.put(1, 'Merfolk of the Pearl Trident', 'untapped')
      dry(game, { white: 3, colorless: 3 })
      expect(run(game, 'src', { target: 'bears' }).ok).toBe(false)
      expect(run(game, 'src', { target: 'untapped' }).ok).toBe(false)
      expect(run(game, 'src', { target: 'merfolk' }).ok).toBe(true)
      expect(run(game, 'src', { target: 'kithkin' }).ok).toBe(true)
      const shields = (game.state.replacementEffects ?? []).filter((effect: any) => effect.operation?.type === 'prevent')
      expect(shields.map((effect: any) => effect.targetCardId).sort()).toEqual(['kithkin', 'merfolk'])
    })
  })
})

describe("c25c-authored-creature-abilities", () => {
  const makeTable = __imp_table_1
  // C25C: authored creatures that change targets, count Auras, reduce costs, or pay a mill cost.
  let cards: Map<string, any>
  const NAMES = ['Spellskite', 'Aura Gnarlid', 'It That Heralds the End', 'Millikin', 'Deranged Assistant', 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant',
    'Pacifism', 'Kozilek, Butcher of Truth', 'Darksteel Colossus', 'Mistfolk', 'Sol Ring', 'Island', 'Forest']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const dry = (game: any, extra: any = {}) => { game.seats[0].manaCounters = { ...none, ...extra } }
  const mana = (game: any, id: string) => activateLandAbility(game.seats, game.state, 1, id, 0) as any

  describe('Spellskite', () => {
    it('changes a target of a spell to itself', () => {
      const game = table()
      game.put(1, 'Spellskite', 'skite')
      game.put(1, 'Grizzly Bears', 'bears')
      const cast = game.cast(2, 'Lightning Bolt', 'bolt', { targetCardId: 'bears' })
      expect(cast.ok, cast.error).toBe(true)
      const spell = game.state.stack[0]
      game.state.prioritySeatId = 1
      const activated = activateLandAbility(game.seats, game.state, 1, 'skite', 0, undefined, undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, spell.id, undefined, undefined, ['blue']) as any
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      game.resolve()
      expect(game.onBattlefield(1, 'bears').damageMarked).toBe(0)
      expect(game.onBattlefield(1, 'skite')?.damageMarked ?? 3).toBe(3)
    })
    it("can't change a target without a spell or ability to target", () => {
      const game = table()
      game.put(1, 'Spellskite', 'skite')
      expect(activateLandAbility(game.seats, game.state, 1, 'skite', 0).ok).toBe(false)
    })
  })

  describe('Aura Gnarlid', () => {
    it('gets +1/+1 for each Aura on the battlefield, yours or not', () => {
      const game = table()
      game.put(1, 'Aura Gnarlid', 'src')
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.view(game.onBattlefield(1, 'src')).power).toBe(2)
      game.put(1, 'Pacifism', 'p1').attachedToCardId = 'bears'
      game.put(2, 'Pacifism', 'p2').attachedToCardId = 'bears'
      expect(game.view(game.onBattlefield(1, 'src')).power).toBe(4)
      expect(game.view(game.onBattlefield(1, 'src')).toughness).toBe(4)
    })
    it("can't be blocked by creatures with lesser power", () => {
      const game = table()
      game.put(1, 'Aura Gnarlid', 'src')
      game.put(2, 'Mistfolk', 'small')
      game.put(2, 'Grizzly Bears', 'equal')
      game.put(2, 'Hill Giant', 'big')
      game.state.step = 'declareBlockers'
      game.state.attackers = [{ cardId: 'src', defenderSeatId: 2 }]
      game.state.blockers = []
      game.onBattlefield(1, 'src').rotation = 90
      game.view(game.onBattlefield(1, 'src'))
      const canBlock = (id: string) => (declareBlocker(game.seats, game.state, 2, id, 'src', { probe: true }) as any).ok === true
      expect(canBlock('small')).toBe(false)
      expect(canBlock('equal')).toBe(true)
      expect(canBlock('big')).toBe(true)
    })
  })

  describe('It That Heralds the End', () => {
    it('gives other colorless creatures you control +1/+1', () => {
      const game = table()
      game.put(1, 'It That Heralds the End', 'src')
      game.put(1, 'Kozilek, Butcher of Truth', 'koz')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Kozilek, Butcher of Truth', 'theirs')
      expect(game.view(game.onBattlefield(1, 'koz')).power).toBe(13)
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(2)
      expect(game.view(game.onBattlefield(2, 'theirs')).power).toBe(12)
      expect(game.view(game.onBattlefield(1, 'src')).power).toBe(2)
    })
    it('makes colorless spells with mana value 7 or greater cost {1} less', () => {
      const base = table()
      base.seats[0].manaCounters = { ...none, colorless: 10 }
      expect(base.cast(1, 'Darksteel Colossus', 'colossus').ok).toBe(false)
      const game = table()
      game.put(1, 'It That Heralds the End', 'src')
      game.seats[0].manaCounters = { ...none, colorless: 10 }
      const cast = game.cast(1, 'Darksteel Colossus', 'colossus')
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.colorless).toBe(0)
    })
    it("doesn't reduce a spell with a lesser mana value or a color", () => {
      const game = table()
      game.put(1, 'It That Heralds the End', 'src')
      game.seats[0].manaCounters = { ...none, green: 1 }
      expect(game.cast(1, 'Hill Giant', 'giant').ok).toBe(false)
    })
  })

  describe('Mill cost mana abilities', () => {
    it.each(['Millikin', 'Deranged Assistant'])('%s taps and mills a card for {C}', (name) => {
      const game = table()
      game.put(1, name, 'src')
      dry(game)
      const decks = game.seats[0].mainDeck.length
      const activated = mana(game, 'src')
      expect(activated.ok, activated.error).toBe(true)
      if (game.state.stack.length) game.resolve()
      expect(game.seats[0].manaCounters).toMatchObject({ ...none, colorless: 1 })
      expect(game.seats[0].mainDeck).toHaveLength(decks - 1)
      expect(game.seats[0].graveyardCards).toHaveLength(1)
      expect(mana(game, 'src').ok).toBe(false)
    })
    it("can't pay the cost with an empty library", () => {
      const game = table()
      game.put(1, 'Millikin', 'src')
      game.seats[0].mainDeck = []
      expect(mana(game, 'src').ok).toBe(false)
    })
  })
})

describe("c25d-authored-creature-abilities", () => {
  const makeTable = __imp_table_1
  // C25D: authored creatures with conditional evasion and attack restrictions, and spell-copying abilities.
  let cards: Map<string, any>
  const NAMES = ['Relic Runner', 'Flowering Lumberknot', 'Meletis Charlatan', 'Sigil Tracer', 'Lightning Bolt', 'Sol Ring', 'Grizzly Bears', 'Hill Giant',
    'Silverblade Paladin', 'Island', 'Mountain']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const canBlock = (game: any, attackerId: string, blockerId: string) => {
    game.state.step = 'declareBlockers'
    game.state.attackers = [{ cardId: attackerId, defenderSeatId: 2 }]
    game.state.blockers = []
    game.onBattlefield(1, attackerId).rotation = 90
    game.view(game.onBattlefield(1, attackerId))
    return (declareBlocker(game.seats, game.state, 2, blockerId, attackerId, { probe: true }) as any).ok === true
  }
  const attack = (game: any, id: string) => {
    game.state.step = 'declareAttackers'
    game.state.attackers = []
    game.view(game.onBattlefield(1, id))
    const declared = declareAttacker(game.seats, game.state, 1, id, 2) as any
    return declared.ok === true
  }

  describe('Relic Runner', () => {
    it("can't be blocked once you have cast a historic spell this turn", () => {
      const game = table()
      game.put(1, 'Relic Runner', 'runner')
      game.put(2, 'Grizzly Bears', 'blocker')
      expect(canBlock(game, 'runner', 'blocker')).toBe(true)
      game.state.step = 'precombatMain'
      game.state.attackers = []
      const bears = game.cast(1, 'Grizzly Bears', 'cast-bears')
      expect(bears.ok, bears.error).toBe(true)
      game.resolve()
      expect(canBlock(game, 'runner', 'blocker')).toBe(true)
      game.state.step = 'precombatMain'
      game.state.attackers = []
      const ring = game.cast(1, 'Sol Ring', 'ring')
      expect(ring.ok, ring.error).toBe(true)
      game.resolve()
      expect(canBlock(game, 'runner', 'blocker')).toBe(false)
    })
    it("doesn't count a historic spell the opponent cast", () => {
      const game = table()
      game.put(1, 'Relic Runner', 'runner')
      game.put(2, 'Grizzly Bears', 'blocker')
      game.state.activeSeatId = 2
      const cast = game.cast(2, 'Sol Ring', 'ring')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      game.state.activeSeatId = 1
      expect(canBlock(game, 'runner', 'blocker')).toBe(true)
    })
  })

  describe('Flowering Lumberknot', () => {
    it("can't attack or block unless it is paired with a creature with soulbond", () => {
      const game = table()
      const lumberknot = game.put(1, 'Flowering Lumberknot', 'knot')
      const paladin = game.put(1, 'Silverblade Paladin', 'paladin')
      game.put(2, 'Grizzly Bears', 'foe')
      expect(attack(game, 'knot')).toBe(false)
      lumberknot.pairedCardId = 'paladin'
      paladin.pairedCardId = 'knot'
      expect(attack(game, 'knot')).toBe(true)
      // Blocking: the knot belongs to seat 1, so it blocks an attacker of seat 2.
      const blocks = (id: string) => {
        game.state.step = 'declareBlockers'
        game.state.attackers = [{ cardId: 'foe', defenderSeatId: 1 }]
        game.state.blockers = []
        game.onBattlefield(2, 'foe').rotation = 90
        game.onBattlefield(1, id).rotation = 0
        game.view(game.onBattlefield(1, id))
        const probe = declareBlocker(game.seats, game.state, 1, id, 'foe', { probe: true }) as any
        return probe.ok === true
      }
      expect(blocks('knot')).toBe(true)
      lumberknot.pairedCardId = undefined
      paladin.pairedCardId = undefined
      expect(blocks('knot')).toBe(false)
    })
    it('needs the partner to have soulbond', () => {
      const game = table()
      const lumberknot = game.put(1, 'Flowering Lumberknot', 'knot')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      lumberknot.pairedCardId = 'bears'
      bears.pairedCardId = 'knot'
      expect(attack(game, 'knot')).toBe(false)
    })
  })

  describe('Meletis Charlatan', () => {
    it('lets the controller of an instant or sorcery spell copy it', () => {
      const game = table()
      game.put(1, 'Meletis Charlatan', 'src')
      game.put(2, 'Hill Giant', 'giant')
      const cast = game.cast(2, 'Lightning Bolt', 'bolt', { targetCardId: 'giant' })
      expect(cast.ok, cast.error).toBe(true)
      game.state.prioritySeatId = 1
      game.seats[0].manaCounters = { ...none, blue: 1, colorless: 2 }
      const spell = game.state.stack[0]
      const activated = activateLandAbility(game.seats, game.state, 1, 'src', 0, undefined, undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, spell.id) as any
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      const copies = game.state.stack.filter((object: any) => object.kind === 'spell' && object.id !== spell.id)
      expect(copies).toHaveLength(1)
      expect(copies[0].controllerSeatId).toBe(2)
    })
    it("can't target a permanent spell", () => {
      const game = table()
      game.put(1, 'Meletis Charlatan', 'src')
      game.state.activeSeatId = 2
      expect(game.cast(2, 'Grizzly Bears', 'bears').ok).toBe(true)
      game.state.activeSeatId = 1
      game.state.prioritySeatId = 1
      game.seats[0].manaCounters = { ...none, blue: 1, colorless: 2 }
      const activated = activateLandAbility(game.seats, game.state, 1, 'src', 0, undefined, undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, game.state.stack[0].id) as any
      expect(activated.ok).toBe(false)
    })
  })

  describe('Sigil Tracer', () => {
    const copy = (taps: string[]) => {
      const game = table()
      game.put(1, 'Sigil Tracer', 'src')
      game.put(1, 'Sigil Tracer', 'wizard')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      const cast = game.cast(1, 'Lightning Bolt', 'bolt', { targetCardId: 'giant' })
      expect(cast.ok, cast.error).toBe(true)
      game.state.prioritySeatId = 1
      game.seats[0].manaCounters = { ...none, blue: 1, colorless: 1 }
      const spell = game.state.stack[0]
      const activated = activateLandAbility(game.seats, game.state, 1, 'src', 0, undefined, undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, spell.id, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, [{ cardIds: taps }]) as any
      return { game, activated, spell }
    }
    it('taps two untapped Wizards and copies an instant or sorcery spell', () => {
      const { game, activated, spell } = copy(['src', 'wizard'])
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'wizard').rotation).not.toBe(0)
      expect(game.state.stack.filter((object: any) => object.kind === 'spell' && object.id !== spell.id)).toHaveLength(1)
    })
    it("can't tap a non-Wizard for the cost", () => {
      const { game, activated } = copy(['src', 'bears'])
      expect(activated.ok).toBe(false)
      expect(game.onBattlefield(1, 'bears').rotation).toBe(0)
    })
  })

  describe('Beastbreaker of Bala Ged', () => {
    it('levels up into a 4/4, then a 6/6 with trample', async () => {
      const [profile] = await loadCommanderCardProfiles(['Beastbreaker of Bala Ged'])
      const creature: any = { ...structuredClone(profile), id: 'leveler', ownerSeatId: 1, power: '2', toughness: '2', enteredTurnNumber: 0, rotation: 0, x: 0, y: 0 }
      const game = table()
      game.seats[0].battlefieldCards.push(creature)
      game.seats[0].manaCounters = { ...none, green: 4, colorless: 8 }
      const keywords = () => game.view(creature).keywords.map((entry: string) => entry.toLowerCase())
      const level = () => {
        const result = activateKeywordAbility(game.seats, game.state, 1, 'leveler', 'levelUp', undefined, [], [], undefined, getBattlefieldTriggeredAbilities) as any
        if (result.ok) expect(resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities).ok).toBe(true)
        return result
      }
      expect(game.view(creature)).toMatchObject({ power: 2, toughness: 2 })
      expect(keywords()).not.toContain('trample')
      for (let count = 1; count <= 3; count += 1) {
        expect(level().ok).toBe(true)
        expect(game.view(creature)).toMatchObject({ power: 4, toughness: 4 })
        expect(keywords()).not.toContain('trample')
      }
      expect(level().ok).toBe(true)
      expect(creature.levelCounters).toBe(4)
      expect(game.view(creature)).toMatchObject({ power: 6, toughness: 6 })
      expect(keywords()).toContain('trample')
      expect(game.seats[0].manaCounters).toMatchObject({ green: 0, colorless: 0 })
      expect(level().ok).toBe(false)
    })
  })
})

describe("c26c-authored-enchantments", () => {
  const makeTable = __imp_table_1
  // C26C: authored enchantments (face form, AS3): spell-cast triggers counting same-named graveyard cards, random hand reveals, Auras with keywords.
  let cards: Map<string, any>
  const NAMES = ['Aven Shrine', 'Cabal Shrine', 'Dwarven Shrine', 'Nantuko Shrine', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Forest', 'Mountain', 'Plains', 'Swamp', "Planeswalker's Fury", 'Temporal Isolation', 'Treetop Bracers', 'Court of Ire', 'Smile at Death', 'Goblin Piker']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const find = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const stats = (game: any, id: string) => { const view = game.view(find(game, id)); return [view.power, view.toughness] }
  const keywords = (game: any, id: string) => game.view(find(game, id)).keywords
  const aura = (game: any, seatId: number, name: string, host: string, id = `aura-${name}-${host}`) => {
    const card = game.put(seatId, name, id)
    card.attachedToCardId = host
    return card
  }
  const drain = (game: any, answer = 'yes') => {
    for (let guard = 0; guard < 20 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        // A yes/no answer, or the first listed option (a card to discard, a target).
        const options = (choice.decision?.options ?? []).map((option: any) => option.value)
        game.answer(choice.chooserSeatId, { value: options.length && !options.includes(answer) ? options[0] : answer })
      } else game.resolve()
    }
  }
  // Moves the game one real step on: the step's triggers go on the stack.
  const nextStep = (game: any, step: string, activeSeatId: number) => {
    game.state.step = step
    game.state.activeSeatId = activeSeatId
    game.state.prioritySeatId = activeSeatId
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(next.ok, next.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next.turnState)
  }

  describe('C26C Shrines', () => {
    // Two Grizzly Bears cards sit in graveyards (one each) and a Hill Giant: casting Grizzly Bears counts the two.
    const setup = (shrine: string) => {
      const game = table()
      game.put(1, shrine, 'shrine')
      game.put(1, 'Grizzly Bears', 'gy-1', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'gy-2', 'graveyardCards')
      game.put(2, 'Hill Giant', 'gy-3', 'graveyardCards')
      return game
    }
    const castAs = (game: any, seatId: number, name: string) => {
      game.state.activeSeatId = seatId
      const cast = game.cast(seatId, name, `cast-${name}`)
      expect(cast.ok, cast.error).toBe(true)
      expect(game.state.stack.length).toBeGreaterThan(0)
      // The shrine's trigger is above the spell: resolve it first.
      for (let guard = 0; guard < 5 && game.state.stack[game.state.stack.length - 1]?.kind === 'triggeredAbility'; guard += 1) drain1(game)
      // Then the spell itself resolves, leaving the stack empty for the next cast.
      drain(game)
    }
    const drain1 = (game: any) => {
      const choice = game.state.pendingKeywordChoice
      if (choice) game.answer(choice.chooserSeatId, { value: (choice.decision?.options ?? [{ value: 'yes' }])[0].value })
      else game.resolve()
    }
    it('Aven Shrine gains the caster life equal to the same-named cards in all graveyards', () => {
      const game = setup('Aven Shrine')
      castAs(game, 2, 'Grizzly Bears')
      expect(game.seats[1].lifeTotal).toBe(22)
      expect(game.seats[0].lifeTotal).toBe(20)
      castAs(game, 1, 'Serra Angel')
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('Cabal Shrine makes the caster discard that many cards', () => {
      const game = setup('Cabal Shrine')
      for (let i = 0; i < 3; i += 1) game.put(2, 'Island', `hand-${i}`, 'handCards')
      castAs(game, 2, 'Grizzly Bears')
      expect(game.seats[1].handCards).toHaveLength(3 - 2)
      // Their two graveyard cards plus the two discarded.
      expect(game.seats[1].graveyardCards.length).toBe(2 + 2)
    })
    it('Dwarven Shrine deals the caster twice that many damage', () => {
      const game = setup('Dwarven Shrine')
      castAs(game, 1, 'Grizzly Bears')
      expect(game.seats[0].lifeTotal).toBe(16)
      expect(game.seats[1].lifeTotal).toBe(20)
      castAs(game, 1, 'Hill Giant')
      expect(game.seats[0].lifeTotal).toBe(14)
    })
    it('Nantuko Shrine gives the caster that many Squirrel tokens', () => {
      const game = setup('Nantuko Shrine')
      castAs(game, 2, 'Grizzly Bears')
      expect(game.seats[1].battlefieldCards.filter((card: any) => card.name === 'Squirrel')).toHaveLength(2)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Squirrel')).toHaveLength(0)
      const none = setup('Nantuko Shrine')
      castAs(none, 2, 'Serra Angel')
      expect(none.seats[1].battlefieldCards.filter((card: any) => card.name === 'Squirrel')).toHaveLength(0)
    })
  })

  describe("C26C Planeswalker's Fury", () => {
    const activateOn = (game: any, id: string, targetCardId?: string, targetSeatId = 2) =>
      (activateLandAbility as any)(game.seats, game.state, 1, id, 0, targetCardId, undefined, targetSeatId) as any
    const withHand = (name: string, handName?: string) => {
      const game = table()
      game.put(1, name, 'card')
      if (handName) game.put(2, handName, 'revealed', 'handCards')
      return game
    }
    it('Fury deals damage equal to the mana value of the random card the opponent reveals, only as a sorcery', () => {
      const game = withHand("Planeswalker's Fury", 'Serra Angel')
      game.state.step = 'declareAttackers'
      expect(activateOn(game, 'card').ok).toBe(false)
      game.state.step = 'precombatMain'
      const result = activateOn(game, 'card')
      expect(result.ok, result.error).toBe(true)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(15)
      expect(game.seats[1].handCards).toHaveLength(1)
      const empty = withHand("Planeswalker's Fury")
      expect(activateOn(empty, 'card').ok).toBe(true)
      drain(empty)
      expect(empty.seats[1].lifeTotal).toBe(20)
      expect(activateOn(withHand("Planeswalker's Fury", 'Serra Angel'), 'card', undefined, 1).ok).toBe(false)
    })
  })

  describe('C26C Temporal Isolation and Treetop Bracers', () => {
    it('Temporal Isolation gives shadow and prevents all damage dealt by the enchanted creature, combat or not', () => {
      expect(cards.get('Temporal Isolation').keywords).toContain('Flash')
      const game = table()
      game.put(1, 'Hill Giant', 'host')
      game.put(2, 'Hill Giant', 'src')
      game.put(2, 'Grizzly Bears', 'victim')
      aura(game, 1, 'Temporal Isolation', 'host')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(keywords(game, 'host')).toContain('Shadow')
      const amount = (sourceCardId: string, targetCardId: string, combatDamage: boolean) => (applyReplacementEffects(game.seats, game.state,
        { type: 'damage', sourceCardId, sourceControllerSeatId: 1, targetCardId, amount: 3, combatDamage, sourceIsCreature: true, sourceColors: [] }) as any).event.amount
      expect(amount('host', 'victim', true)).toBe(0)
      expect(amount('host', 'victim', false)).toBe(0)
      expect(amount('src', 'host', true)).toBe(3)
      expect(amount('src', 'victim', true)).toBe(3)
    })
    it('Treetop Bracers gives +1/+1 and only creatures with flying can block the enchanted creature', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      aura(game, 1, 'Treetop Bracers', 'bears')
      expect(stats(game, 'bears')).toEqual([3, 3])
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Serra Angel', 'angel')
      game.state.step = 'declareAttackers'
      game.state.activeSeatId = 1
      game.state.attackers = []
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((declareAttacker(game.seats, game.state, 1, 'bears', 2) as any).ok).toBe(true)
      game.state.step = 'declareBlockers'
      expect((declareBlocker(game.seats, game.state, 2, 'giant', 'bears') as any).ok).toBe(false)
      expect((declareBlocker(game.seats, game.state, 2, 'angel', 'bears') as any).ok).toBe(true)
    })
  })

  describe('C26C Court of Ire', () => {
    it('makes you the monarch as it enters and deals 2 damage at your upkeep, or 7 while you are the monarch', () => {
      const game = table()
      expect(game.cast(1, 'Court of Ire', 'court').ok).toBe(true)
      game.resolve()
      drain(game)
      expect(game.state.monarchSeatId).toBe(1)
      nextStep(game, 'untap', 2)
      expect(game.state.stack).toHaveLength(0)
      nextStep(game, 'untap', 1)
      drain(game, '2')
      expect(game.seats[1].lifeTotal).toBe(13)
      game.state.monarchSeatId = 2
      game.state.stack = []
      nextStep(game, 'untap', 1)
      drain(game, '2')
      expect(game.seats[1].lifeTotal).toBe(11)
    })
  })

  describe('C26C Smile at Death', () => {
    it('returns up to two target creature cards with power 2 or less from your graveyard, each with a +1/+1 counter', () => {
      const game = table()
      game.put(1, 'Smile at Death', 'smile')
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.put(1, 'Goblin Piker', 'piker', 'graveyardCards')
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'their-bears', 'graveyardCards')
      nextStep(game, 'untap', 2)
      expect(game.state.stack).toHaveLength(0)
      nextStep(game, 'untap', 1)
      const choice = game.state.pendingKeywordChoice
      // Hill Giant (power 3) is not offered.
      expect(choice.decision.options.map((option: any) => option.id).sort()).toEqual(['bears', 'piker'])
      game.answer(1, { cardIds: ['bears', 'piker'] })
      drain(game)
      const back = game.seats[0].battlefieldCards.filter((card: any) => ['bears', 'piker', 'giant'].includes(card.id)).map((card: any) => card.id).sort()
      expect(back).toEqual(['bears', 'piker'])
      // Each came back with one +1/+1 counter.
      expect(stats(game, 'bears')).toEqual([3, 3])
      expect(stats(game, 'piker')).toEqual([3, 2])
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['their-bears'])
      expect(game.ids(game.seats[0].graveyardCards)).toContain('giant')
    })
  })
})

describe("c26d-authored-enchantments", () => {
  const makeTable = __imp_table_1
  // C26D: authored enchantments (face form, AS3): sacrifice and tap costs, an unless-sacrifice trigger, milling, attack triggers, a life reset, a returned creature.
  let cards: Map<string, any>
  const NAMES = ["Veteran's Voice", 'Curse Artifact', 'Fae Offering', 'Patient Rebuilding', 'Strategic Intervention', 'Form of the Dragon',
    "Shade's Form", 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Forest', 'Sol Ring', 'Mountain', 'Swamp', 'Plains']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const find = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const stats = (game: any, id: string) => { const view = game.view(find(game, id)); return [view.power, view.toughness] }
  const keywords = (game: any, id: string) => game.view(find(game, id)).keywords
  const aura = (game: any, seatId: number, name: string, host: string, id = `aura-${name}-${host}`) => {
    const card = game.put(seatId, name, id)
    card.attachedToCardId = host
    return card
  }
  const drain = (game: any, answer = 'yes') => {
    for (let guard = 0; guard < 20 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? []).map((option: any) => option.value ?? option.id)
        game.answer(choice.chooserSeatId, { value: options.length && !options.includes(answer) ? options[0] : answer })
      } else game.resolve()
    }
  }
  const nextStep = (game: any, step: string, activeSeatId: number) => {
    game.state.step = step
    game.state.activeSeatId = activeSeatId
    game.state.prioritySeatId = activeSeatId
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(next.ok, next.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next.turnState)
  }

  describe('C26D casting', () => {
    it('casts each Aura on a legal creature (or artifact) and each enchantment for its mana cost', () => {
      for (const [name, cost] of [["Veteran's Voice", { red: 1 }]] as const) {
        const game = table()
        game.put(1, 'Grizzly Bears', 'bears')
        game.put(1, 'Island', 'island')
        expect(game.cast(1, name, 'bad', { targetCardId: 'island' }).ok, name).toBe(false)
        const before = structuredClone(game.seats[0].manaCounters)
        expect(game.cast(1, name, 'aura', { targetCardId: 'bears' }).ok, name).toBe(true)
        for (const [color, amount] of Object.entries(cost)) expect(before[color] - game.seats[0].manaCounters[color], `${name} ${color}`).toBe(amount)
        game.resolve()
        expect(find(game, 'aura')?.attachedToCardId, name).toBe('bears')
      }
      const game = table()
      game.put(2, 'Sol Ring', 'ring')
      game.put(2, 'Grizzly Bears', 'bears')
      expect(game.cast(1, 'Curse Artifact', 'bad', { targetCardId: 'bears' }).ok).toBe(false)
      expect(game.cast(1, 'Curse Artifact', 'curse', { targetCardId: 'ring' }).ok).toBe(true)
      game.resolve()
      expect(find(game, 'curse')?.attachedToCardId).toBe('ring')
      for (const name of ['Fae Offering', 'Patient Rebuilding', 'Strategic Intervention', 'Form of the Dragon']) {
        const plain = table()
        const result = plain.cast(1, name, 'card')
        expect(result?.ok, `${name}: ${result?.error}`).toBe(true)
        plain.resolve()
        expect(plain.ids(plain.seats[0].battlefieldCards), name).toContain('card')
      }
    })
  })

  describe("C26D Veteran's Voice", () => {
    it('taps the enchanted creature to give another target creature +2/+1; not itself and not while tapped', () => {
      const game = table()
      const host = game.put(1, 'Grizzly Bears', 'host')
      game.put(2, 'Hill Giant', 'other')
      aura(game, 1, "Veteran's Voice", 'host', 'voice')
      expect(game.activate('voice', { targetCardId: 'host', costPayments: [{ cardIds: ['host'] }] }).ok).toBe(false)
      expect(host.rotation).toBe(0)
      const result = game.activate('voice', { targetCardId: 'other', costPayments: [{ cardIds: ['host'] }] })
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      expect(host.rotation).toBe(90)
      expect(stats(game, 'other')).toEqual([5, 4])
      expect(game.activate('voice', { targetCardId: 'other', costPayments: [{ cardIds: ['host'] }] }).ok).toBe(false)
    })
  })

  describe('C26D Curse Artifact', () => {
    const setup = () => {
      const game = table()
      game.put(2, 'Sol Ring', 'ring')
      aura(game, 1, 'Curse Artifact', 'ring', 'curse')
      return game
    }
    it("deals 2 damage to the artifact's controller at their upkeep unless they sacrifice it", () => {
      const take = setup()
      nextStep(take, 'untap', 1)
      expect(take.state.stack).toHaveLength(0)
      nextStep(take, 'untap', 2)
      expect(take.state.stack).toHaveLength(1)
      take.resolve()
      const choice = take.state.pendingKeywordChoice
      expect(choice?.chooserSeatId).toBe(2)
      take.answer(2, { cardIds: [] })
      drain(take)
      expect(take.seats[1].lifeTotal).toBe(18)
      expect(find(take, 'ring')).toBeDefined()
      const give = setup()
      nextStep(give, 'untap', 2)
      give.resolve()
      expect(give.state.pendingKeywordChoice?.chooserSeatId).toBe(2)
      give.answer(2, { cardIds: ['ring'] })
      drain(give)
      expect(give.seats[1].lifeTotal).toBe(20)
      expect(find(give, 'ring')).toBeUndefined()
    })
  })

  describe('C26D Fae Offering', () => {
    const cast = (entries: Array<[number, string]>) => entries.map(([seatId, typeLine], index) => ({ seatId, cardId: `c${index}`, name: `Spell ${index}`, typeLine, colors: [] }))
    it('creates a Clue, a Food and a Treasure at each end step if you cast a creature and a noncreature spell this turn', () => {
      const game = table()
      game.put(1, 'Fae Offering', 'fo')
      game.state.spellsCastThisTurn = cast([[1, 'Creature — Bear'], [1, 'Sorcery']])
      nextStep(game, 'postcombatMain', 2)
      drain(game)
      expect(game.seats[0].battlefieldCards.map((card: any) => card.name).sort()).toEqual(['Clue', 'Fae Offering', 'Food', 'Treasure'])
    })
    it('does nothing with only one kind, or when only an opponent cast them', () => {
      for (const spells of [cast([[1, 'Creature — Bear']]), cast([[1, 'Sorcery'], [1, 'Instant']]), cast([[2, 'Creature — Bear'], [2, 'Sorcery']]), []]) {
        const game = table()
        game.put(1, 'Fae Offering', 'fo')
        game.state.spellsCastThisTurn = spells
        nextStep(game, 'postcombatMain', 1)
        expect(game.state.stack).toHaveLength(0)
        expect(game.seats[0].battlefieldCards).toHaveLength(1)
      }
    })
  })

  describe('C26D Patient Rebuilding', () => {
    const deck = (game: any, names: string[]) => {
      game.seats[1].mainDeck = names.map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${index}`, ownerSeatId: 2 }))
    }
    it('mills three from the target opponent and draws a card for each land milled; none for nonlands', () => {
      const game = table()
      game.put(1, 'Patient Rebuilding', 'pr')
      deck(game, ['Island', 'Grizzly Bears', 'Forest'])
      nextStep(game, 'untap', 2)
      expect(game.state.stack).toHaveLength(0)
      nextStep(game, 'untap', 1)
      drain(game)
      expect(game.seats[1].mainDeck).toHaveLength(0)
      expect(game.seats[1].graveyardCards).toHaveLength(3)
      expect(game.seats[0].handCards).toHaveLength(2)
      const none = table()
      none.put(1, 'Patient Rebuilding', 'pr')
      deck(none, ['Grizzly Bears', 'Hill Giant', 'Serra Angel'])
      nextStep(none, 'untap', 1)
      drain(none)
      expect(none.seats[1].graveyardCards).toHaveLength(3)
      expect(none.seats[0].handCards).toHaveLength(0)
    })
  })

  describe('C26D Strategic Intervention', () => {
    it("gives the creature that attacks alone +1/+1 and taps up to one of the defending player's creatures; not when attacking with two", () => {
      const game = table()
      game.put(1, 'Strategic Intervention', 'si')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.trigger([{ type: 'creature-attacks-alone', cardId: 'bears', seatId: 1, defenderSeatId: 2 }])
      drain(game, 'giant')
      expect(stats(game, 'bears')).toEqual([3, 3])
      expect(find(game, 'giant').rotation).toBe(90)
      const other = table()
      other.put(1, 'Strategic Intervention', 'si')
      other.put(2, 'Grizzly Bears', 'theirs')
      other.trigger([{ type: 'creature-attacks-alone', cardId: 'theirs', seatId: 2, defenderSeatId: 1 }])
      expect(other.state.stack).toHaveLength(0)
    })
  })

  describe('C26D Form of the Dragon', () => {
    it('deals 5 damage to any target at your upkeep, sets your life to 5 at each end step, and stops creatures without flying attacking you', () => {
      const game = table()
      game.put(1, 'Form of the Dragon', 'form')
      nextStep(game, 'untap', 2)
      expect(game.state.stack).toHaveLength(0)
      nextStep(game, 'untap', 1)
      drain(game, '2')
      expect(game.seats[1].lifeTotal).toBe(15)
      nextStep(game, 'postcombatMain', 2)
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(5)
      game.seats[0].lifeTotal = 12
      nextStep(game, 'postcombatMain', 1)
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(5)
      expect(game.seats[1].lifeTotal).toBe(15)
    })
    it("refuses attackers without flying against its controller only", () => {
      const game = table()
      game.put(1, 'Form of the Dragon', 'form')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Serra Angel', 'angel')
      game.put(1, 'Grizzly Bears', 'bears')
      game.state.step = 'declareAttackers'
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 2
      game.state.attackers = []
      game.state.passedPrioritySeatIds = []
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((declareAttacker(game.seats, game.state, 2, 'giant', 1) as any).ok).toBe(false)
      const angelAttack: any = declareAttacker(game.seats, game.state, 2, 'angel', 1)
      expect(angelAttack.ok, angelAttack.error).toBe(true)
      game.state.activeSeatId = 1
      game.state.prioritySeatId = 1
      game.state.attackers = []
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((declareAttacker(game.seats, game.state, 1, 'bears', 2) as any).ok).toBe(true)
    })
  })

  describe("C26D Shade's Form", () => {
    it('gives the enchanted creature "{B}: +1/+1 until end of turn"', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'host')
      aura(game, 1, "Shade's Form", 'host', 'form')
      const activated = game.activate('host')
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(stats(game, 'host')).toEqual([3, 3])
    })
    it("returns the creature to the battlefield under the Aura's controller when it dies", () => {
      const game = table()
      const host = game.put(2, 'Grizzly Bears', 'host')
      aura(game, 1, "Shade's Form", 'host', 'form')
      host.damageMarked = 2
      const sba: any = performStateBasedActions(game.seats, game.state)
      game.trigger(sba.events ?? [])
      expect(game.state.stack).toHaveLength(1)
      drain(game)
      expect(game.ids(game.seats[0].battlefieldCards)).toContain('host')
      expect(game.ids(game.seats[1].battlefieldCards)).not.toContain('host')
      expect(game.ids(game.seats[0].graveyardCards)).toContain('form')
    })
  })
})

describe("c27a-authored-leftovers", () => {
  const activateLandAbility = __imp_activateLandAbility_2
  // C27A: authored leftovers (round 22): Synapse Sliver, Brood Sliver, Broodmate Tyrant, Fresh Meat, Abu Ja'far.
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Synapse Sliver', 'Muscle Sliver', 'Brood Sliver', 'Broodmate Tyrant', 'Fresh Meat', "Abu Ja'far", 'Murder', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Island', 'Forest'])
  })

  function table() {
    const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
      mainDeck: Array.from({ length: 12 }, (_, index) => copy('Island', `lib-${id}-${index}`, id)),
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], attackers: [], blockers: [] }
    const put = (seat: number, name: string, id: string, zone = 'battlefieldCards') => {
      const card = copy(name, id, seat)
      seats[seat - 1][zone].push(card)
      return card
    }
    const resolveAll = (answers: any[] = []) => {
      for (let guard = 0; guard < 40 && (state.stack.length > 0 || state.pendingKeywordChoice); guard += 1) {
        if (state.pendingKeywordChoice) {
          const choice = state.pendingKeywordChoice
          const decision = choice.decision ?? choice
          const options = decision.options ?? []
          const next = answers.length ? answers.shift() : undefined
          const answer = next ?? (decision.type === 'yesNo' ? { value: 'yes' } : options[0]?.value !== undefined ? { value: options[0].value }
            : { cardIds: options.slice(0, decision.min ?? 1).map((option: any) => option.cardId ?? option.id) })
          const answered: any = resolvePendingKeywordChoice(seats, state, decision.chooserSeatId ?? choice.chooserSeatId, answer)
          expect(answered.ok, answered.error).toBe(true)
          continue
        }
        const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
        expect(resolved.ok, resolved.error).toBe(true)
      }
    }
    const cast = (name: string, id: string, targets: any = {}) => {
      const card = put(1, name, id, 'handCards')
      return castSpell(seats, state, 1, id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, {}) as any
    }
    const attack = (seat: number, attackerIds: string[]) => {
      state.activeSeatId = seat
      state.attackers = attackerIds.map((cardId) => ({ cardId, defenderSeatId: seat === 1 ? 2 : 1 }))
      state.blockers = []
      state.step = 'combatDamage'
      const result: any = resolveCombatDamage(seats, state, (s: any, e: any, t: any) => getBattlefieldTriggeredAbilities(s, e, t))
      expect(result.ok, result.error).toBe(true)
    }
    const activate = (cardId: string, options: { targetCardId?: string, secondTargetCardId?: string, targetSeatId?: number } = {}) => {
      const args: any[] = new Array(31).fill(undefined)
      args[0] = seats; args[1] = state; args[2] = 1; args[3] = cardId; args[4] = 0; args[5] = options.targetCardId; args[7] = options.targetSeatId; args[14] = options.secondTargetCardId
      return (activateLandAbility as any)(...args) as any
    }
    return { seats, state, put, cast, resolveAll, attack, activate }
  }

  describe('Synapse Sliver', () => {
    it('lets the controller of any Sliver that deals combat damage to a player draw', () => {
      const game = table()
      game.put(1, 'Synapse Sliver', 'syn-1')
      game.put(2, 'Muscle Sliver', 'syn-2')
      game.attack(2, ['syn-2'])
      game.resolveAll([{ value: 'yes' }])
      // Seat 2's Muscle Sliver hit seat 1: seat 2 (the Sliver's controller, not Synapse Sliver's) may draw, and seat 1 does not.
      expect(game.seats[1].handCards).toHaveLength(1)
      expect(game.seats[0].handCards).toHaveLength(0)
      expect(game.seats[1].mainDeck).toHaveLength(11)
    })

    it('draws nothing when the controller declines, or for a creature that is not a Sliver', () => {
      const declined = table()
      declined.put(1, 'Synapse Sliver', 'syn-1')
      declined.attack(1, ['syn-1'])
      declined.resolveAll([{ value: 'no' }])
      expect(declined.seats[0].handCards).toHaveLength(0)
      const bears = table()
      bears.put(1, 'Synapse Sliver', 'syn-1')
      bears.put(1, 'Grizzly Bears', 'bears-1')
      bears.attack(1, ['bears-1'])
      bears.resolveAll()
      expect(bears.seats[0].handCards).toHaveLength(0)
    })
  })

  describe('Brood Sliver', () => {
    it('lets the controller of the Sliver that dealt combat damage make a 1/1 Sliver token', () => {
      const game = table()
      game.put(1, 'Brood Sliver', 'brood')
      game.put(2, 'Muscle Sliver', 'muscle-2')
      game.attack(2, ['muscle-2'])
      game.resolveAll([{ value: 'yes' }])
      const tokens = game.seats[1].battlefieldCards.filter((card: any) => card.token === true || card.isToken === true || card.id !== 'muscle-2')
      expect(tokens).toHaveLength(1)
      expect(tokens[0]).toMatchObject({ name: 'Sliver' })
      expect(game.seats[0].battlefieldCards.map((card: any) => card.name)).toEqual(['Brood Sliver'])
    })

    it('makes no token when declined or when a non-Sliver deals the damage', () => {
      const declined = table()
      declined.put(1, 'Brood Sliver', 'brood')
      declined.attack(1, ['brood'])
      declined.resolveAll([{ value: 'no' }])
      expect(declined.seats[0].battlefieldCards).toHaveLength(1)
      const other = table()
      other.put(1, 'Brood Sliver', 'brood')
      other.put(1, 'Grizzly Bears', 'bears')
      other.attack(1, ['bears'])
      other.resolveAll()
      expect(other.seats[0].battlefieldCards).toHaveLength(2)
    })
  })

  describe('Broodmate Tyrant', () => {
    it('creates a 5/5 red Dragon with flying when it enters', () => {
      const game = table()
      const cast = game.cast('Broodmate Tyrant', 'tyrant')
      expect(cast.ok, cast.error).toBe(true)
      game.resolveAll()
      const names = game.seats[0].battlefieldCards.map((card: any) => card.name)
      expect(names).toEqual(expect.arrayContaining(['Broodmate Tyrant', 'Dragon']))
      const dragon = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Dragon')
      expect(dragon).toMatchObject({ power: 5, toughness: 5 })
    })
  })

  describe('Fresh Meat', () => {
    it('creates a Beast for each creature put into your graveyard from the battlefield this turn', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears-a')
      game.put(1, 'Grizzly Bears', 'bears-b')
      for (const target of ['bears-a', 'bears-b']) {
        expect(game.cast('Murder', `murder-${target}`, { targetCardId: target }).ok).toBe(true)
        game.resolveAll()
      }
      expect(game.cast('Fresh Meat', 'meat').ok).toBe(true)
      game.resolveAll()
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Beast')).toHaveLength(2)
    })

    it('creates nothing when no creature of yours was put into your graveyard', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears-2')
      expect(game.cast('Murder', 'murder', { targetCardId: 'bears-2' }).ok).toBe(true)
      game.resolveAll()
      expect(game.cast('Fresh Meat', 'meat').ok).toBe(true)
      game.resolveAll()
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Beast')).toHaveLength(0)
    })
  })

  describe("Abu Ja'far", () => {
    it('destroys the creature it was blocking when it dies, leaving other creatures', () => {
      const game = table()
      game.put(1, "Abu Ja'far", 'abu')
      game.put(2, 'Hill Giant', 'giant-2')
      game.put(2, 'Grizzly Bears', 'bystander-2')
      game.state.activeSeatId = 2
      game.state.attackers = [{ cardId: 'giant-2', defenderSeatId: 1 }]
      game.state.blockers = [{ cardId: 'abu', attackerId: 'giant-2' }]
      game.state.step = 'combatDamage'
      const result: any = resolveCombatDamage(game.seats, game.state, (s: any, e: any, t: any) => getBattlefieldTriggeredAbilities(s, e, t))
      expect(result.ok, result.error).toBe(true)
      game.resolveAll()
      expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).not.toContain('abu')
      expect(game.seats[1].battlefieldCards.map((card: any) => card.id)).not.toContain('giant-2')
      expect(game.seats[1].battlefieldCards.map((card: any) => card.id)).toContain('bystander-2')
    })

    it('destroys nothing when it dies without anything blocking or blocked by it', () => {
      const game = table()
      game.put(1, "Abu Ja'far", 'abu')
      game.put(2, 'Grizzly Bears', 'bears-2')
      expect(game.cast('Murder', 'murder', { targetCardId: 'abu' }).ok).toBe(true)
      game.resolveAll()
      expect(game.seats[1].battlefieldCards.map((card: any) => card.id)).toContain('bears-2')
    })
  })
})

describe("c27b-authored-leftovers", () => {
  const makeTable = __imp_table_1
  // C27B: authored leftovers (round 22): Study the Classics, Blood Lust, Second Sunrise.
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Study the Classics', 'Blood Lust', 'Second Sunrise', 'Murder', 'Grizzly Bears', 'Hill Giant', 'Gigantosaurus',
      'Sol Ring', 'Island', 'Forest', 'Mountain'])
  })
  const table = () => makeTable(cards)

  describe('Study the Classics', () => {
    it('adds a counter, doubles the counters and gains life for the counters afterwards', () => {
      const game = table()
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      bears.plusOneCounters = 2
      const cast = game.cast(1, 'Study the Classics', 'classics', { targetCardId: 'bears' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'bears').plusOneCounters).toBe(6)
      expect(game.seats[0].lifeTotal).toBe(26)
      expect(game.view(game.onBattlefield(1, 'bears'))).toMatchObject({ power: 8, toughness: 8 })
    })

    it('doubles a single new counter on a creature that had none, and needs a creature target', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Sol Ring', 'ring')
      expect(game.cast(1, 'Study the Classics', 'bad', { targetCardId: 'ring' }).ok).toBe(false)
      expect(game.cast(1, 'Study the Classics', 'classics', { targetCardId: 'bears' }).ok).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'bears').plusOneCounters).toBe(2)
      expect(game.seats[0].lifeTotal).toBe(22)
    })
  })

  describe('Blood Lust', () => {
    it('gives +4/-4 to a creature with toughness 5 or greater', () => {
      const game = table()
      game.put(2, 'Gigantosaurus', 'dino')
      expect(game.cast(1, 'Blood Lust', 'lust', { targetCardId: 'dino' }).ok).toBe(true)
      game.resolve()
      expect(game.view(game.onBattlefield(2, 'dino'))).toMatchObject({ power: 14, toughness: 6 })
    })

    it('gives +4/-X, X being toughness minus 1, to a smaller creature, so it survives with toughness 1', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'bears')
      expect(game.cast(1, 'Blood Lust', 'lust-a', { targetCardId: 'giant' }).ok).toBe(true)
      game.resolve()
      expect(game.view(game.onBattlefield(2, 'giant'))).toMatchObject({ power: 7, toughness: 1 })
      expect(game.cast(1, 'Blood Lust', 'lust-b', { targetCardId: 'bears' }).ok).toBe(true)
      game.resolve()
      expect(game.view(game.onBattlefield(2, 'bears'))).toMatchObject({ power: 6, toughness: 1 })
    })

    it('cannot target a noncreature permanent', () => {
      const game = table()
      game.put(2, 'Sol Ring', 'ring')
      expect(game.cast(1, 'Blood Lust', 'lust', { targetCardId: 'ring' }).ok).toBe(false)
    })
  })

  describe('Second Sunrise', () => {
    it('returns each player\'s permanents that went from the battlefield to their graveyard this turn, and no others', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears-1')
      game.put(2, 'Hill Giant', 'giant-2')
      game.put(2, 'Grizzly Bears', 'bears-2')
      for (const target of ['bears-1', 'giant-2']) {
        expect(game.cast(1, 'Murder', `murder-${target}`, { targetCardId: target }).ok).toBe(true)
        game.resolve()
      }
      game.put(2, 'Mountain', 'old-land', 'graveyardCards')
      expect(game.cast(1, 'Second Sunrise', 'sunrise').ok).toBe(true)
      game.resolve()
      expect(game.ids(game.seats[0].battlefieldCards)).toContain('bears-1')
      expect(game.ids(game.seats[1].battlefieldCards)).toEqual(expect.arrayContaining(['giant-2', 'bears-2']))
      expect(game.ids(game.seats[1].graveyardCards)).toContain('old-land')
      expect(game.ids(game.seats[1].battlefieldCards)).not.toContain('old-land')
    })

    it('returns nothing when no permanent was put into a graveyard from the battlefield this turn', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears-1', 'graveyardCards')
      expect(game.cast(1, 'Second Sunrise', 'sunrise').ok).toBe(true)
      game.resolve()
      expect(game.ids(game.seats[0].battlefieldCards)).not.toContain('bears-1')
    })
  })
})

describe("c27c-authored-leftovers", () => {
  const makeTable = __imp_table_1
  // C27C: authored leftovers (round 22): Riddle of Lightning, Seeds of Innocence.
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Riddle of Lightning', 'Seeds of Innocence', 'Murder', 'Grizzly Bears', 'Hill Giant',
      'Sol Ring', 'Juggernaut', 'Island', 'Forest', 'Mountain'])
  })
  const table = () => makeTable(cards)
  // A scry: keep every card on top, then let the program go on with the rest of its steps.
  const finishScry = (game: any) => {
    const seat = game.seats.find((candidate: any) => candidate.pendingInspection)
    expect(seat, 'a scry is waiting').toBeDefined()
    const count = seat.pendingInspectionCount ?? 1
    expect(resolveInspection(seat, Array(count).fill('top'), [...Array(count).keys()]).ok).toBe(true)
    delete game.state.pendingInspectionSeatId
    delete game.state.pendingInspectionStackObjectId
    game.resolve()
  }

  // The scry keeps the top three in some order: make all three Hill Giants (mana value 4).
  const topGiants = (game: any) => {
    game.seats[0].mainDeck.splice(0, 3, ...[1, 2, 3].map((index) => game.put(1, 'Hill Giant', `top-${index}`, 'handCards')))
    game.seats[0].handCards.length = 0
  }

  describe('Riddle of Lightning', () => {
    it('deals damage equal to the mana value of the revealed top card to a player', () => {
      const game = table()
      topGiants(game)
      const cast = game.cast(1, 'Riddle of Lightning', 'riddle', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      finishScry(game)
      expect(game.seats[1].lifeTotal).toBe(16)
    })

    it('deals no damage for a land on top (mana value 0)', () => {
      const game = table()
      expect(game.cast(1, 'Riddle of Lightning', 'riddle', { targetSeatId: 2 }).ok).toBe(true)
      game.resolve()
      finishScry(game)
      expect(game.seats[1].lifeTotal).toBe(20)
    })

    it('deals damage to a creature target', () => {
      const game = table()
      topGiants(game)
      game.put(2, 'Grizzly Bears', 'bears-2')
      expect(game.cast(1, 'Riddle of Lightning', 'riddle', { targetCardId: 'bears-2' }).ok).toBe(true)
      game.resolve()
      finishScry(game)
      expect(game.ids(game.seats[1].battlefieldCards)).not.toContain('bears-2')
    })
  })

  describe('Seeds of Innocence', () => {
    it('destroys every artifact and gains each controller life equal to its mana value', () => {
      const game = table()
      game.put(1, 'Sol Ring', 'ring')
      game.put(2, 'Juggernaut', 'jug')
      game.put(2, 'Grizzly Bears', 'bears-2')
      expect(game.cast(1, 'Seeds of Innocence', 'seeds').ok).toBe(true)
      game.resolve()
      expect(game.ids(game.seats[0].battlefieldCards)).not.toContain('ring')
      expect(game.ids(game.seats[1].battlefieldCards)).not.toContain('jug')
      expect(game.ids(game.seats[1].battlefieldCards)).toContain('bears-2')
      expect(game.seats[0].lifeTotal).toBe(21)
      expect(game.seats[1].lifeTotal).toBe(24)
    })

    it('does nothing when there are no artifacts', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears-2')
      expect(game.cast(1, 'Seeds of Innocence', 'seeds').ok).toBe(true)
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.seats[1].lifeTotal).toBe(20)
      expect(game.ids(game.seats[1].battlefieldCards)).toContain('bears-2')
    })
  })
})

describe("c27d-authored-leftovers", () => {
  const makeTable = __imp_table_1
  const activateLandAbility = __imp_activateLandAbility_2
  // C27D: authored leftovers (round 22): Lasting Tarfire, Coalition Victory, Shard of the Nightbringer, Noble Vestige, Winnow.
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Lasting Tarfire', 'Coalition Victory', 'Shard of the Nightbringer', 'Study the Classics', 'Noble Vestige', 'Winnow', 'Shock', 'Jace Beleren', 'Atogatog', 'Grizzly Bears',
      'Plains', 'Island', 'Swamp', 'Mountain', 'Forest'])
  })
  const table = () => makeTable(cards)
  // Activate ability 0 of a permanent of seat 1 on a player (the table's activate has no player target).
  const activateOnPlayer = (game: any, cardId: string, targetSeatId: number) => {
    const args: any[] = new Array(31).fill(undefined)
    args[0] = game.seats; args[1] = game.state; args[2] = 1; args[3] = cardId; args[4] = 0; args[7] = targetSeatId
    return (activateLandAbility as any)(...args) as any
  }
  const endStep = (game: any) => {
    game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
    while (game.state.stack.length) game.resolve()
  }

  describe('Lasting Tarfire', () => {
    it('deals 2 damage to each opponent at the end step if you put a counter on a creature this turn', () => {
      const game = table()
      game.put(1, 'Lasting Tarfire', 'tarfire')
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.cast(1, 'Study the Classics', 'classics', { targetCardId: 'bears' }).ok).toBe(true)
      game.resolve()
      endStep(game)
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].lifeTotal).toBe(22)
    })

    it('does nothing at the end step when you put no counter on a creature this turn', () => {
      const game = table()
      game.put(1, 'Lasting Tarfire', 'tarfire')
      endStep(game)
      expect(game.seats[1].lifeTotal).toBe(20)
    })
  })

  describe('Coalition Victory', () => {
    const lands = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest']
    it('wins the game when you control every basic land type and a creature of each color', () => {
      const game = table()
      lands.forEach((name, index) => game.put(1, name, `land-${index}`))
      game.put(1, 'Atogatog', 'rainbow')
      const cast = game.cast(1, 'Coalition Victory', 'victory')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.state.gameOver).toBe(true)
      expect(game.state.winnerSeatId).toBe(1)
    })

    it('does not win when a basic land type or a creature color is missing', () => {
      const noSwamp = table()
      lands.filter((name) => name !== 'Swamp').forEach((name, index) => noSwamp.put(1, name, `land-${index}`))
      noSwamp.put(1, 'Atogatog', 'rainbow')
      expect(noSwamp.cast(1, 'Coalition Victory', 'victory').ok).toBe(true)
      noSwamp.resolve()
      expect(noSwamp.state.gameOver).toBeFalsy()
      const noColors = table()
      lands.forEach((name, index) => noColors.put(1, name, `land-${index}`))
      noColors.put(1, 'Grizzly Bears', 'bears')
      expect(noColors.cast(1, 'Coalition Victory', 'victory').ok).toBe(true)
      noColors.resolve()
      expect(noColors.state.gameOver).toBeFalsy()
    })
  })

  describe('Shard of the Nightbringer', () => {
    it('drains half the target opponent\'s life, rounded up, when you cast it', () => {
      const game = table()
      game.seats[1].lifeTotal = 15
      const cast = game.cast(1, 'Shard of the Nightbringer', 'shard')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      for (let guard = 0; guard < 6 && (game.state.pendingKeywordChoice || game.state.stack.length); guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (choice) game.answer(choice.chooserSeatId, { value: String(choice.decision?.options?.[0]?.value ?? 2) })
        else game.resolve()
      }
      expect(game.seats[1].lifeTotal).toBe(7)
      expect(game.seats[0].lifeTotal).toBe(28)
      expect(game.ids(game.seats[0].battlefieldCards)).toContain('shard')
    })
  })

  describe('Noble Vestige', () => {
    it('prevents the next 1 damage to the target player, tapping to activate', () => {
      const game = table()
      game.put(1, 'Noble Vestige', 'vestige')
      const used = activateOnPlayer(game, 'vestige', 1)
      expect(used.ok, used.error).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'vestige').rotation).toBe(90)
      expect(game.cast(2, 'Shock', 'shock', { targetSeatId: 1 }).ok).toBe(true)
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(19)
    })

    it('can target a planeswalker but not a creature, and does not activate while tapped', () => {
      const game = table()
      game.put(1, 'Noble Vestige', 'vestige')
      game.put(2, 'Jace Beleren', 'jace')
      game.put(2, 'Grizzly Bears', 'bears')
      expect(game.activate('vestige', { targetCardId: 'bears' }).ok).toBe(false)
      expect(game.activate('vestige', { targetCardId: 'jace' }).ok).toBe(true)
      game.resolve()
      expect(activateOnPlayer(game, 'vestige', 1).ok).toBe(false)
    })
  })

  describe('Winnow', () => {
    it('destroys the target when another permanent has the same name, and draws a card', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears-1')
      game.put(2, 'Grizzly Bears', 'bears-2')
      expect(game.cast(1, 'Winnow', 'winnow', { targetCardId: 'bears-2' }).ok).toBe(true)
      game.resolve()
      expect(game.ids(game.seats[1].battlefieldCards)).not.toContain('bears-2')
      expect(game.ids(game.seats[0].battlefieldCards)).toContain('bears-1')
      expect(game.seats[0].handCards).toHaveLength(1)
    })

    it('only draws when no other permanent shares the name, and cannot target a land', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears-2')
      game.put(2, 'Forest', 'forest-2')
      const refused = table()
      refused.put(2, 'Forest', 'forest-2')
      expect(refused.cast(1, 'Winnow', 'bad', { targetCardId: 'forest-2' }).ok).toBe(false)
      expect(game.cast(1, 'Winnow', 'winnow', { targetCardId: 'bears-2' }).ok).toBe(true)
      game.resolve()
      expect(game.ids(game.seats[1].battlefieldCards)).toContain('bears-2')
      expect(game.seats[0].handCards).toHaveLength(1)
    })
  })
})
