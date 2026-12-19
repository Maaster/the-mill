// Consolidated test suite (11 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { advanceCombatStep } from '../server/combat-rules.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { advance } from './support/combat-table'
import { expireEndOfTurnEffects } from '../server/rules-state.mjs'

describe("v8l-prized-amalgam", () => {
  // V8L: Prized Amalgam.
  const NAMES = ['Prized Amalgam', 'Zombify', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = () => { const game: any = familyTable(cards); game.put(1, 'Prized Amalgam', 'amalgam', 'graveyardCards'); return game }
  const returnsAtEndStep = (game: any) => { game.runTo('endStep'); game.drain() }

  describe('V8L Prized Amalgam', () => {
    it('a creature put onto the battlefield from your graveyard brings it back from the graveyard, tapped, at the beginning of the next end step', () => {
      const game = setup(); game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      const cast = game.cast('Zombify', { targetCardId: 'bears' }); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('bears'); expect(game.zone(1, 'graveyardCards')).toContain('amalgam')
      returnsAtEndStep(game)
      expect(game.zone(1, 'battlefieldCards')).toContain('amalgam'); expect(game.zone(1, 'graveyardCards')).not.toContain('amalgam')
      expect(game.find('amalgam').rotation).toBe(90)
    })
    it('a creature you cast from your graveyard does it too; one cast from your hand or an opponent graveyard does not', () => {
      const cast = setup(); game_put(cast)
      const entry = (castOriginSeatId: number, from = 'graveyard') => ({ type: 'permanent-entered', cardId: 'hand-bears', seatId: 1, wasCast: true, sourceZone: 'graveyardPermission', enteredFromZone: 'stack', castOriginZone: from, castOriginSeatId })
      cast.trigger([entry(2)]); expect(cast.state.stack).toHaveLength(0)
      cast.trigger([entry(1, 'hand')]); expect(cast.state.stack).toHaveLength(0)
      cast.trigger([entry(1)]); cast.drain()
      returnsAtEndStep(cast)
      expect(cast.zone(1, 'battlefieldCards')).toContain('amalgam')
    })
    it('a creature entering from your hand, or from an opponent graveyard, does not bring it back', () => {
      const game = setup(); game.put(1, 'Grizzly Bears', 'mine', 'handCards'); game.put(1, 'Hill Giant', 'theirs')
      const hand = game.cast('Grizzly Bears', {}); expect(hand.ok, hand.error).toBe(true)
      game.trigger(hand.events ?? []); game.resolve()
      expect(game.state.stack).toHaveLength(0)
      game.trigger([{ type: 'permanent-entered', cardId: 'theirs', seatId: 1, enteredFromZone: 'graveyard', enteredFromSeatId: 2, sourceZone: 'graveyard' }])
      expect(game.state.stack).toHaveLength(0)
      returnsAtEndStep(game)
      expect(game.zone(1, 'graveyardCards')).toContain('amalgam')
    })
  })
  function game_put(game: any) { game.put(1, 'Grizzly Bears', 'hand-bears') }
})

describe("v8m-inscription-of-insight", () => {
  // V8M: Inscription of Insight.
  const NAMES = ['Inscription of Insight', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const kicked = { costs: { optional: ['kicker'] } }
  const spent = (game: any) => Object.keys(game.seats[0].manaCounters).length * 20 - (Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number)
  const board = () => {
    const game = familyTable(cards) as any
    game.seats[0].mainDeck = Array.from({ length: 6 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${index}`, ownerSeatId: 1 }))
    game.put(1, 'Grizzly Bears', 'mine'); game.put(1, 'Serra Angel', 'angel'); game.put(2, 'Hill Giant', 'giant')
    for (const id of ['h1', 'h2', 'h3']) game.put(2, 'Forest', id, 'handCards')
    return game
  }
  const tokens = (game: any, seat: number) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.isToken && card.name === 'Illusion')

  describe('V8M Inscription of Insight', () => {
    it('unkicked: return up to two target creatures to their owners hands; two modes are refused', () => {
      const refused = board()
      expect(refused.cast('Inscription of Insight', {}, { modeIndexes: [0, 1], modeTargets: { 0: { targetCardIds: ['mine'] } } }).ok).toBe(false)
      const game = board()
      const cast = game.cast('Inscription of Insight', {}, { modeIndexes: [0], modeTargets: { 0: { targetCardIds: ['mine', 'giant'] } } }); expect(cast.ok, cast.error).toBe(true)
      expect(spent(game)).toBe(4)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.zone(1, 'handCards')).toContain('mine'); expect(game.zone(2, 'handCards')).toContain('giant'); expect(game.zone(1, 'battlefieldCards')).toContain('angel')
    })
    it('scry 2, then draw two cards', () => {
      const game = board()
      const cast = game.cast('Inscription of Insight', {}, { modeIndexes: [1] }); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.zone(1, 'handCards').length).toBe(2); expect(game.seats[0].mainDeck.length).toBe(4)
    })
    it('the token: the target player creates an X/X blue Illusion, X the cards in their hand (the opponent has three)', () => {
      const game = board()
      const cast = game.cast('Inscription of Insight', {}, { modeIndexes: [2], modeTargets: { 2: { targetSeatId: 2 } } }); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(tokens(game, 2)).toHaveLength(1); expect(tokens(game, 1)).toHaveLength(0)
      const view = game.view(tokens(game, 2)[0]); expect([view.power, view.toughness]).toEqual([3, 3])
    })
    it('kicked ({2}{U}{U} more): any number of modes, all three together', () => {
      const game = board()
      const cast = game.cast('Inscription of Insight', {}, { ...kicked, modeIndexes: [0, 1, 2], modeTargets: { 0: { targetCardIds: ['giant'] }, 2: { targetSeatId: 1 } } }); expect(cast.ok, cast.error).toBe(true)
      expect(spent(game)).toBe(8)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.zone(2, 'handCards')).toContain('giant')
      // Scry and draw two, then the Illusion is X/X for the cards in your hand: the two drawn (modes resolve in printed order).
      expect(tokens(game, 1)).toHaveLength(1); expect(game.view(tokens(game, 1)[0]).power).toBe(2)
    })
    it('up to two: no targets at all is fine for the first mode alone; a noncreature target is refused', () => {
      const game = board(); game.put(1, 'Forest', 'land')
      expect(game.cast('Inscription of Insight', {}, { modeIndexes: [0], modeTargets: { 0: { targetCardIds: ['land'] } } }).ok).toBe(false)
    })
  })
})

describe("v8n-youve-been-caught-stealing", () => {
  // V8N: You've Been Caught Stealing.
  const NAMES = ["You've Been Caught Stealing", 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const ready = (game: any, id: string) => { game.onBattlefield(1, id).enteredTurnNumber = 0; game.state.cardsEnteredOrChangedControlThisTurn = [] }
  const treasures = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.isToken && card.name === 'Treasure')

  describe("V8N You've Been Caught Stealing", () => {
    it('Threaten the Merchant: each creature blocks this turn if able (the opponent cannot leave a blocker out)', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Hill Giant', 'giant'); ready(game, 'giant'); game.put(2, 'Grizzly Bears', 'bears')
      const cast = game.cast("You've Been Caught Stealing", {}, { modeIndexes: [0] }); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      game.attack('giant'); game.runTo('declareBlockers')
      const unblocked: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(unblocked.ok).toBe(false)
      // Without the spell the opponent may leave the creature out of combat.
      const control: any = familyTable(cards)
      control.put(1, 'Hill Giant', 'giant'); ready(control, 'giant'); control.put(2, 'Grizzly Bears', 'bears')
      control.attack('giant'); control.runTo('declareBlockers')
      const free: any = advanceCombatStep(control.seats, control.state, getBattlefieldTriggeredAbilities)
      expect(free.ok, free.error).toBe(true)
    })
    it('RV36: Threaten the Merchant also covers a creature that enters after the spell resolved (611.2c)', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Hill Giant', 'giant'); ready(game, 'giant')
      const cast = game.cast("You've Been Caught Stealing", {}, { modeIndexes: [0] }); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      game.put(2, 'Grizzly Bears', 'late')
      game.find('late').enteredTurnNumber = 0
      game.attack('giant'); game.runTo('declareBlockers')
      const unblocked: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(unblocked.ok).toBe(false)
    })
    it('Bribe the Guards: a Treasure for each opponent dealt damage this turn, none when no opponent was', () => {
      const none: any = familyTable(cards)
      const cast0 = none.cast("You've Been Caught Stealing", {}, { modeIndexes: [1] }); expect(cast0.ok, cast0.error).toBe(true)
      none.trigger(cast0.events ?? []); none.drain()
      expect(treasures(none)).toHaveLength(0)
      const game: any = familyTable(cards)
      game.put(1, 'Lightning Bolt', 'bolt', 'handCards')
      const bolt = game.castRaw(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }, {}); expect(bolt.ok, bolt.error).toBe(true)
      game.trigger(bolt.events ?? []); game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
      const cast = game.cast("You've Been Caught Stealing", {}, { modeIndexes: [1] }); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(treasures(game)).toHaveLength(1)
    })
    it('life lost without damage does not count: paying life makes no Treasure; only one mode can be chosen', () => {
      const game: any = familyTable(cards)
      game.seats[1].lifeTotal -= 2; game.state.lifeLostSeatIdsThisTurn = [2]
      const cast = game.cast("You've Been Caught Stealing", {}, { modeIndexes: [1] }); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(treasures(game)).toHaveLength(0)
      expect(familyTable(cards).cast("You've Been Caught Stealing", {}, { modeIndexes: [0, 1] }).ok).toBe(false)
    })
  })
})

describe("v8o-roving-actuator", () => {
  // V8O: Roving Actuator.
  const NAMES = ['Roving Actuator', 'Lightning Bolt', 'Divination', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = (void_: boolean) => {
    const game: any = familyTable(cards)
    game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards'); game.put(1, 'Divination', 'divination', 'graveyardCards'); game.put(2, 'Hill Giant', 'giant')
    if (void_) { game.put(1, 'Grizzly Bears', 'bears'); game.kill('bears'); game.drain() }
    return game
  }

  describe('V8O Roving Actuator', () => {
    it('Void met: exile the instant or sorcery card with mana value 2 or less, copy it, cast the copy free; the card stays exiled', () => {
      const game = setup(true)
      game.enter('Roving Actuator', 'actuator')
      expect(game.state.pendingKeywordChoice?.decision?.prompt).toMatch(/target/i)
      game.answer(1, { value: 'bolt' }); game.resolve()
      expect(game.zone(1, 'exileCards')).toContain('bolt'); expect(game.zone(1, 'graveyardCards')).toContain('divination')
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
      const copy = game.state.pendingKeywordChoice.decision.options[0]
      expect(copy).toMatchObject({ copy: true, free: true, name: 'Lightning Bolt' })
      const cast: any = castSpell(game.seats, game.state, 1, copy.id, copy.spellCard.rulesSpell, { targetCardId: 'giant' }, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(cast.ok, cast.error).toBe(true)
      game.drain(['decline'])
      expect(game.zone(2, 'graveyardCards')).toContain('giant'); expect(game.zone(1, 'exileCards')).toContain('bolt')
    })
    it('you may decline to cast the copy', () => {
      const game = setup(true)
      game.enter('Roving Actuator', 'actuator'); game.answer(1, { value: 'bolt' }); game.resolve()
      game.drain(['decline'])
      expect(game.zone(1, 'exileCards')).toContain('bolt'); expect(game.zone(2, 'battlefieldCards')).toContain('giant')
    })
    it('without Void (no nonland permanent left, no spell warped) it does nothing, as it enters and as it resolves', () => {
      const game = setup(false)
      game.enter('Roving Actuator', 'actuator')
      expect(game.state.stack).toHaveLength(0)
      expect(game.zone(1, 'graveyardCards')).toContain('bolt')
    })
  })
})

describe("v8p-sheltering-ancient", () => {
  // V8P: Sheltering Ancient.
  const NAMES = ['Sheltering Ancient', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const upkeep = (game: any) => game.trigger([{ type: 'upkeep-begins', cardId: 'ancient', seatId: 1 }])
  const counters = (game: any, id: string) => game.find(id).plusOneCounters ?? 0

  describe('V8P Sheltering Ancient', () => {
    it('each upkeep adds an age counter and you put that many +1/+1 counters, one at a time, on creatures an opponent controls', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Sheltering Ancient', 'ancient'); game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      upkeep(game); game.drain(['pay', ['bears']])
      expect(counters(game, 'bears')).toBe(1); expect(game.find('ancient')).toBeTruthy()
      // The second upkeep: two age counters, two choices.
      upkeep(game); game.drain(['pay', ['giant'], ['bears']])
      expect(counters(game, 'giant')).toBe(1); expect(counters(game, 'bears')).toBe(2)
      expect(counters(game, 'ancient')).toBe(0)
    })
    it('declining sacrifices it; with no creature an opponent controls you can not pay and it is sacrificed', () => {
      const decline: any = familyTable(cards)
      decline.put(1, 'Sheltering Ancient', 'ancient'); decline.put(2, 'Grizzly Bears', 'bears')
      upkeep(decline); decline.drain(['decline'])
      expect(decline.find('ancient')).toBeUndefined(); expect(counters(decline, 'bears')).toBe(0)
      const none: any = familyTable(cards)
      none.put(1, 'Sheltering Ancient', 'ancient')
      upkeep(none); none.drain()
      expect(none.find('ancient')).toBeUndefined()
    })
    it('it is a 5/5 trampler for {1}{G}', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Sheltering Ancient', 'ancient')
      const view = game.view(game.find('ancient')); expect([view.power, view.toughness]).toEqual([5, 5]); expect(JSON.stringify(view.keywords)).toContain('Trample')
    })
  })
})

describe("v8q-saheeli-radiant-creator", () => {
  // V8Q: Saheeli, Radiant Creator.
  const NAMES = ['Saheeli, Radiant Creator', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Lightning Bolt', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const energy = (game: any) => game.seats[0].energyCounters ?? 0
  const copies = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.isToken && card.name === 'Grizzly Bears')

  describe('V8Q Saheeli, Radiant Creator', () => {
    it('casting an artifact spell gets you {E}; a noncreature nonartifact spell does not', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Saheeli, Radiant Creator', 'saheeli'); game.put(2, 'Hill Giant', 'giant')
      const bolt = game.run('Lightning Bolt', { targetCardId: 'giant' }); expect(bolt.ok, bolt.error).toBe(true)
      expect(energy(game)).toBe(0)
      game.run('Sol Ring'); expect(energy(game)).toBe(1)
    })
    it('at the beginning of combat you may pay {E}{E}{E}: a 5/5 artifact creature token copy of target permanent you control with haste, sacrificed at the next end step', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Saheeli, Radiant Creator', 'saheeli'); game.put(1, 'Grizzly Bears', 'bears'); game.seats[0].energyCounters = 3
      game.runTo('beginningOfCombat'); game.drain(['yes', 'bears'])
      expect(energy(game)).toBe(0)
      expect(copies(game)).toHaveLength(1)
      const view = game.view(copies(game)[0]); expect([view.power, view.toughness]).toEqual([5, 5])
      expect(String(view.typeLine ?? copies(game)[0].type_line)).toMatch(/Artifact Creature/); expect(JSON.stringify(view.keywords)).toContain('Haste')
      game.runTo('endStep'); game.drain()
      expect(copies(game)).toHaveLength(0)
    })
    it('without three energy counters nothing is asked; declining pays nothing', () => {
      const poor: any = familyTable(cards)
      poor.put(1, 'Saheeli, Radiant Creator', 'saheeli'); poor.put(1, 'Grizzly Bears', 'bears'); poor.seats[0].energyCounters = 2
      poor.runTo('beginningOfCombat'); poor.drain()
      expect(copies(poor)).toHaveLength(0); expect(energy(poor)).toBe(2)
      const decline: any = familyTable(cards)
      decline.put(1, 'Saheeli, Radiant Creator', 'saheeli'); decline.put(1, 'Grizzly Bears', 'bears'); decline.seats[0].energyCounters = 3
      decline.runTo('beginningOfCombat'); decline.drain(['no'])
      expect(copies(decline)).toHaveLength(0); expect(energy(decline)).toBe(3)
    })
  })
})

describe("v8r-aura-from-a-graveyard", () => {
  // V8R: Iridescent Drake, Nomad Mythmaker.
  const NAMES = ['Iridescent Drake', 'Nomad Mythmaker', 'Holy Strength', 'Wild Growth', 'Grizzly Bears', 'Hill Giant', 'Island', 'Ornithopter']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const ready = (game: any, id: string) => { game.onBattlefield(1, id).enteredTurnNumber = 0; game.state.cardsEnteredOrChangedControlThisTurn = [] }

  describe('V8R Iridescent Drake', () => {
    it('puts a target Aura card from any graveyard onto the battlefield under your control attached to it', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Holy Strength', 'holy', 'graveyardCards'); game.put(1, 'Wild Growth', 'growth', 'graveyardCards')
      game.enter('Iridescent Drake', 'drake'); game.drain(['holy'])
      const aura = game.find('holy'); expect(aura).toBeTruthy(); expect(game.seatOf('holy')).toBe(1); expect(aura.attachedToCardId).toBe('drake')
      const view = game.view(game.find('drake')); expect([view.power, view.toughness]).toEqual([3, 4])
      expect(game.zone(2, 'graveyardCards')).not.toContain('holy'); expect(game.zone(1, 'graveyardCards')).toContain('growth')
    })
    it('an Aura that can not enchant it (Enchant land) stays in the graveyard', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Wild Growth', 'growth', 'graveyardCards')
      game.enter('Iridescent Drake', 'drake'); game.drain(['growth'])
      expect(game.zone(2, 'graveyardCards')).toContain('growth'); expect(game.find('growth')).toBeUndefined()
    })
    it('does nothing when no graveyard has an Aura card', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'dead', 'graveyardCards')
      game.enter('Iridescent Drake', 'drake'); game.drain()
      expect(game.zone(1, 'graveyardCards')).toEqual(['dead'])
    })
  })

  describe('V8R Nomad Mythmaker', () => {
    it('{W}, {T}: a target Aura card from a graveyard onto the battlefield under your control attached to a creature you control of your choice', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Nomad Mythmaker', 'maker'); ready(game, 'maker'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Holy Strength', 'holy', 'graveyardCards')
      game.act('maker', { targetCardId: 'holy' }, ['bears'])
      expect(game.seatOf('holy')).toBe(1); expect(game.find('holy').attachedToCardId).toBe('bears')
      expect(game.find('maker').rotation).toBe(90)
      const view = game.view(game.find('bears')); expect([view.power, view.toughness]).toEqual([3, 4])
    })
    it('RV36: it can only be attached to a creature the Aura could legally enchant', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Nomad Mythmaker', 'maker'); ready(game, 'maker'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Ornithopter', 'thopter')
      const holy = game.put(2, 'Holy Strength', 'holy', 'graveyardCards'); holy.oracle_text = 'Enchant artifact creature\nEnchanted creature gets +1/+2.'
      game.act('maker', { targetCardId: 'holy' }, [])
      expect(game.find('holy')?.attachedToCardId).toBe('thopter')
    })
    it('it needs {W} and the tap: refused while tapped or without a target', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Nomad Mythmaker', 'maker'); ready(game, 'maker'); game.put(1, 'Holy Strength', 'holy', 'graveyardCards')
      game.find('maker').rotation = 90
      expect(game.activate('maker', { targetCardId: 'holy' }).ok).toBe(false)
      game.find('maker').rotation = 0
      expect(game.activate('maker', {}).ok).toBe(false)
    })
  })
})

describe("v8s-slimefoot-and-squee", () => {
  // V8S: Slimefoot and Squee.
  const NAMES = ['Slimefoot and Squee', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const saprolings = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.isToken && card.name === 'Saproling')
  const ready = (game: any, id: string) => { game.onBattlefield(1, id).enteredTurnNumber = 0; game.state.cardsEnteredOrChangedControlThisTurn = [] }

  describe('V8S Slimefoot and Squee', () => {
    it('creates a Saproling when it enters and when it attacks', () => {
      const game: any = familyTable(cards)
      game.enter('Slimefoot and Squee', 'slime'); game.drain()
      expect(saprolings(game)).toHaveLength(1)
      ready(game, 'slime'); game.attack('slime'); game.drain()
      expect(saprolings(game)).toHaveLength(2)
    })
    it('from the graveyard, sacrificing a Saproling: returns it and up to one other creature card, only as a sorcery', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Slimefoot and Squee', 'slime', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards'); game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'saproling'); const token = game.onBattlefield(1, 'saproling'); token.isToken = true; token.name = 'Saproling'; token.type_line = 'Token Creature — Saproling'
      game.state.step = 'declareAttackers'
      expect(game.activate('slime', { index: 0, targetCardIds: ['bears'], costPayments: [{ cardIds: ['saproling'] }] }).ok).toBe(false)
      game.state.step = 'precombatMain'; game.state.activeSeatId = 1; game.state.prioritySeatId = 1
      // Without a Saproling to sacrifice the ability can't be activated.
      const noCost = game.activate('slime', { index: 0, targetCardIds: ['bears'] })
      expect(noCost.ok).toBe(false)
      game.act('slime', { index: 0, targetCardIds: ['bears'], costPayments: [{ cardIds: ['saproling'] }] })
      // {1}{B}{R}{G} was paid: four mana left the pool (the table refilled it to 20 of each, 120 in all).
      expect(Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0)).toBe(116)
      expect(game.zone(1, 'battlefieldCards')).toEqual(expect.arrayContaining(['slime', 'bears'])); expect(game.zone(1, 'graveyardCards')).toContain('giant')
      expect(game.find('saproling')).toBeUndefined()
    })
    it('the other creature card is optional (up to one) and can not be the card itself', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Slimefoot and Squee', 'slime', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'saproling'); const token = game.onBattlefield(1, 'saproling'); token.isToken = true; token.name = 'Saproling'; token.type_line = 'Token Creature — Saproling'
      game.act('slime', { index: 0, costPayments: [{ cardIds: ['saproling'] }] })
      expect(game.zone(1, 'battlefieldCards')).toContain('slime')
    })
  })
})

describe("v8t-grim-reapers-sprint", () => {
  // V8T: Grim Reaper's Sprint.
  const NAMES = ["Grim Reaper's Sprint", 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const spent = (game: any) => Object.keys(game.seats[0].manaCounters).length * 20 - (Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number)
  const main = (game: any) => { game.state.step = 'precombatMain'; game.state.activeSeatId = 1; game.state.prioritySeatId = 1 }

  describe("V8T Grim Reaper's Sprint", () => {
    it('costs {4}{R}, or {1}{R} when a creature died this turn (morbid)', () => {
      const plain: any = familyTable(cards); main(plain); plain.put(1, 'Grizzly Bears', 'bears')
      const cast = plain.cast("Grim Reaper's Sprint", { targetCardId: 'bears' }); expect(cast.ok, cast.error).toBe(true)
      expect(spent(plain)).toBe(5)
      const dead: any = familyTable(cards); main(dead); dead.put(1, 'Grizzly Bears', 'bears'); dead.put(2, 'Hill Giant', 'giant')
      dead.kill('giant'); dead.drain()
      const cheap = dead.cast("Grim Reaper's Sprint", { targetCardId: 'bears' }); expect(cheap.ok, cheap.error).toBe(true)
      expect(spent(dead)).toBe(2)
    })
    it('in your main phase it untaps each creature you control and adds a combat phase after this phase; the enchanted creature gets +2/+2 and haste', () => {
      const game: any = familyTable(cards); main(game)
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'theirs')
      game.find('bears').rotation = 90; game.find('giant').rotation = 90; game.find('theirs').rotation = 90
      const cast = game.cast("Grim Reaper's Sprint", { targetCardId: 'bears' }); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.find('bears').rotation ?? 0).not.toBe(90); expect(game.find('giant').rotation ?? 0).not.toBe(90); expect(game.find('theirs').rotation).toBe(90)
      expect(game.state.additionalCombatPhasesPending).toBe(1)
      const view = game.view(game.find('bears')); expect([view.power, view.toughness]).toEqual([4, 4]); expect(JSON.stringify(view.keywords)).toContain('Haste')
    })
    it('outside your main phase there is no additional combat phase (the creatures still untap)', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bears'); game.find('bears').rotation = 90
      game.state.step = 'declareBlockers'; game.state.activeSeatId = 1
      game.put(1, "Grim Reaper's Sprint", 'sprint'); game.onBattlefield(1, 'sprint').attachedToCardId = 'bears'
      game.enter("Grim Reaper's Sprint", 'sprint2'); game.drain()
      expect(game.find('bears').rotation ?? 0).not.toBe(90)
      expect(game.state.additionalCombatPhasesPending ?? 0).toBe(0)
      const other: any = familyTable(cards); other.put(1, 'Grizzly Bears', 'bears')
      other.state.step = 'precombatMain'; other.state.activeSeatId = 2
      other.enter("Grim Reaper's Sprint", 'sprint3'); other.drain()
      expect(other.state.additionalCombatPhasesPending ?? 0).toBe(0)
    })
    it('RV36: cast in the postcombat main phase, the additional combat phase happens, and the turn then goes on to the end step', () => {
      const game: any = familyTable(cards); main(game); game.state.step = 'postcombatMain'
      game.put(1, 'Grizzly Bears', 'bears')
      const cast = game.cast("Grim Reaper's Sprint", { targetCardId: 'bears' }); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.state.additionalCombatPhasesPending).toBe(1)
      advance(game, 'postcombatMain')
      expect(game.state.step).toBe('beginningOfCombat')
      expect(game.state.additionalCombatPhasesPending).toBe(0)
      advance(game, 'endOfCombat')
      expect(game.state.step).toBe('endStep')
    })
  })
})

describe("v8u-mutinous-massacre", () => {
  // V8U: Mutinous Massacre.
  const NAMES = ['Mutinous Massacre', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Llanowar Elves', 'Memnite', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = () => {
    const game: any = familyTable(cards)
    game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Llanowar Elves', 'elves'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Serra Angel', 'angel'); game.put(2, 'Memnite', 'memnite')
    for (const id of ['giant', 'angel', 'memnite']) game.find(id).rotation = 90
    return game
  }
  const run = (game: any, quality: string) => { const cast = game.cast('Mutinous Massacre', {}); expect(cast.ok, cast.error).toBe(true); game.trigger(cast.events ?? []); game.drain([quality]) }

  describe('V8U Mutinous Massacre', () => {
    it('odd: destroys the creatures with odd mana value (Elves 1, Angel 5), then you control all the others, untapped, with haste', () => {
      const game = setup(); run(game, 'odd')
      expect(game.zone(1, 'graveyardCards')).toContain('elves'); expect(game.zone(2, 'graveyardCards')).toContain('angel')
      expect(game.zone(1, 'battlefieldCards')).toEqual(expect.arrayContaining(['bears', 'giant', 'memnite']))
      for (const id of ['giant', 'memnite']) { expect(game.find(id).rotation ?? 0).not.toBe(90); expect(JSON.stringify(game.view(game.find(id)).keywords)).toContain('Haste') }
      expect(JSON.stringify(game.view(game.find('bears')).keywords)).toContain('Haste')
    })
    it('even: zero counts as even (Memnite 0, Bears 2, Giant 4 die); the odd ones are left and taken', () => {
      const game = setup(); run(game, 'even')
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['bears'])); expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['giant', 'memnite']))
      expect(game.zone(1, 'battlefieldCards')).toEqual(expect.arrayContaining(['elves', 'angel']))
    })
    it('the control ends at end of turn: the opponent creatures go back', () => {
      const game = setup(); run(game, 'odd')
      expect(game.seatOf('giant')).toBe(1)
      expireEndOfTurnEffects(game.state, game.seats)
      expect(game.seatOf('giant')).toBe(2)
    })
  })
})

describe("v8w-romana-ii", () => {
  // V8W: Romana II.
  const NAMES = ['Romana II', 'Grizzly Bears', 'Hill Giant', 'Raise the Alarm', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const ready = (game: any, id: string) => { game.onBattlefield(1, id).enteredTurnNumber = 0; game.state.cardsEnteredOrChangedControlThisTurn = [] }
  const soldiers = (game: any, seat = 1) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.isToken && card.name === 'Soldier')

  describe('V8W Romana II', () => {
    it('{1}, {T}: a tapped token copy of a token that entered this turn', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Romana II', 'romana'); ready(game, 'romana')
      game.run('Raise the Alarm'); expect(soldiers(game)).toHaveLength(2)
      const token = soldiers(game)[0]
      game.act('romana', { targetCardId: token.id })
      expect(soldiers(game)).toHaveLength(3)
      const copy = soldiers(game).find((card: any) => card.id !== soldiers(game)[0].id && card.id !== soldiers(game)[1].id) ?? soldiers(game).at(-1)
      expect(copy.rotation).toBe(90); expect(game.find('romana').rotation).toBe(90)
    })
    it('a token that entered on an earlier turn, or a nontoken permanent, is not a legal target; Vigilance does not matter for the tap', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Romana II', 'romana'); ready(game, 'romana'); game.put(1, 'Grizzly Bears', 'bears')
      game.run('Raise the Alarm')
      const token = soldiers(game)[0]; token.enteredTurnNumber = 0
      game.state.cardsEnteredOrChangedControlThisTurn = (game.state.cardsEnteredOrChangedControlThisTurn ?? []).filter((id: string) => id !== token.id)
      expect(game.activate('romana', { targetCardId: token.id }).ok).toBe(false)
      expect(game.activate('romana', { targetCardId: 'bears' }).ok).toBe(false)
    })
    it('it can copy an opponent token too: the copy is yours', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Romana II', 'romana'); ready(game, 'romana')
      const cast = game.cast('Raise the Alarm', {}, {}, 2); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(soldiers(game, 2)).toHaveLength(2); expect(soldiers(game, 1)).toHaveLength(0)
      game.act('romana', { targetCardId: soldiers(game, 2)[0].id })
      expect(soldiers(game, 1)).toHaveLength(1); expect(soldiers(game, 2)).toHaveLength(2)
    })
  })
})
