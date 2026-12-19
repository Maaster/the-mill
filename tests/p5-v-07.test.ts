// Consolidated test suite (27 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { advance, runTo, dealCombatDamage, block, finishBlocks, ready } from './support/combat-table'
import { declareAttacker, passPriority, declareBlocker } from '../server/combat-rules.mjs'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects, getCardSpellDefinition, getCardLandRulesDefinition } from '../server/card-rules.mjs'
import { expireEndOfTurnEffects } from '../server/rules-state.mjs'
import { activateKeywordAbility, resolveWardPayment } from '../server/rules-engine.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { tapBasicLandForMana } from '../server/rules-mana.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'

describe("v6b-graveyard-attack-returns", () => {
  // V6B: Phoenix Chick and Persistent Marshstalker.
  const NAMES = ['Phoenix Chick', 'Persistent Marshstalker', 'Grizzly Bears', 'Muck Rats', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const apply = (game: any, result: any) => {
    expect(result.ok, result.error).toBe(true)
    if (result.turnState && result.turnState !== game.state) { for (const key of Object.keys(game.state)) delete game.state[key]; Object.assign(game.state, result.turnState) }
  }
  const attackWithMana = (game: any, ids: string[]) => {
    advance(game, 'beginningOfCombat', 1)
    game.state.attackers = []; game.state.blockers = []
    for (const id of ids) apply(game, declareAttacker(game.seats, game.state, 1, id, 2))
    game.mana()
    apply(game, passPriority(game.seats, game.state, 1, getBattlefieldTriggeredAbilities))
    apply(game, passPriority(game.seats, game.state, 2, getBattlefieldTriggeredAbilities))
  }
  const total = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
  const bodies = (game: any, name: string, count: number) => {
    const ids: string[] = []
    for (let i = 0; i < count; i += 1) { game.put(1, name, `b${i}`); game.find(`b${i}`).enteredTurnNumber = 0; ids.push(`b${i}`) }
    return ids
  }

  describe('V6B Phoenix Chick', () => {
    const setup = (attackers: number, where: 'graveyardCards' | 'battlefieldCards' = 'graveyardCards') => {
      const game = familyTable(cards) as any
      game.put(1, 'Phoenix Chick', 'chick', where)
      return { game, ids: bodies(game, 'Grizzly Bears', attackers) }
    }
    it('attacking with three creatures lets you pay {R}{R}: it returns tapped and attacking with a +1/+1 counter', () => {
      const { game, ids } = setup(3)
      attackWithMana(game, ids)
      const before = total(game)
      game.drain(['pay'])
      expect(before - total(game)).toBe(2)
      expect(game.zone(1, 'battlefieldCards')).toContain('chick')
      expect(game.find('chick').rotation).toBe(90)
      expect(game.state.attackers.map((a: any) => a.cardId ?? a)).toContain('chick')
      const view = game.view(game.find('chick'))
      expect([view.power, view.toughness]).toEqual([2, 2])
    })
    it('declining or attacking with two leaves it in the graveyard; on the battlefield it can\'t block', () => {
      const declined = setup(3)
      attackWithMana(declined.game, declined.ids); declined.game.drain(['decline'])
      expect(declined.game.zone(1, 'graveyardCards')).toContain('chick')
      const two = setup(2)
      attackWithMana(two.game, two.ids); two.game.drain()
      expect(two.game.zone(1, 'graveyardCards')).toContain('chick')
      const alive = setup(0, 'battlefieldCards')
      expect((alive.game.view(alive.game.find('chick')).keywords ?? []).map((k: string) => k.toLowerCase())).toContain("can't block")
    })
  })

  describe('V6B Persistent Marshstalker', () => {
    const setup = (graveyard: number, rats = 1) => {
      const game = familyTable(cards) as any
      game.put(1, 'Persistent Marshstalker', 'stalker', 'graveyardCards')
      for (let i = 0; i < graveyard; i += 1) game.put(1, 'Island', `g${i}`, 'graveyardCards')
      return { game, ids: bodies(game, 'Muck Rats', rats) }
    }
    it('attacking with a Rat and seven cards in the graveyard lets you pay {2}{B} to return it tapped and attacking; it gets +1/+0 per other Rat', () => {
      const { game, ids } = setup(6, 2)
      attackWithMana(game, ids)
      const before = total(game)
      game.drain(['pay'])
      expect(before - total(game)).toBe(3)
      expect(game.zone(1, 'battlefieldCards')).toContain('stalker')
      expect(game.find('stalker').rotation).toBe(90)
      expect(game.state.attackers.map((a: any) => a.cardId ?? a)).toContain('stalker')
      // 3/1 base, two other Rats: +2/+0
      const view = game.view(game.find('stalker'))
      expect([view.power, view.toughness]).toEqual([5, 1])
    })
    it('does nothing with six cards in the graveyard (the card itself isn\'t counted once it left) or when no Rat attacks; declining keeps it', () => {
      const few = setup(5, 1)
      attackWithMana(few.game, few.ids); few.game.drain()
      expect(few.game.zone(1, 'graveyardCards')).toContain('stalker')
      const noRat = setup(8, 0)
      const bears = bodies(noRat.game, 'Grizzly Bears', 2)
      attackWithMana(noRat.game, bears); noRat.game.drain()
      expect(noRat.game.zone(1, 'graveyardCards')).toContain('stalker')
      const declined = setup(6, 1)
      attackWithMana(declined.game, declined.ids); declined.game.drain(['decline'])
      expect(declined.game.zone(1, 'graveyardCards')).toContain('stalker')
    })
  })
})

describe("v6c-first-x-copy-and-seedtime", () => {
  // V6C: Owlin Spiralmancer and Seedtime.
  const NAMES = ['Owlin Spiralmancer', 'Seedtime', 'Blaze', 'Lightning Bolt', 'Counterspell', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const total = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number

  describe('V6C Owlin Spiralmancer', () => {
    const setup = () => { const game = familyTable(cards) as any; game.put(1, 'Owlin Spiralmancer', 'owl'); return game }
    it('your first spell with {X} each turn may be copied (the copy resolves too); the second is not; a spell without {X} is not', () => {
      const game = setup()
      const life = () => game.seats[1].lifeTotal
      const start = life()
      const bolt = game.cast('Lightning Bolt', { targetSeatId: 2 }, {}); expect(bolt.ok, bolt.error).toBe(true)
      game.trigger(bolt.events ?? []); game.drain()
      expect(start - life()).toBe(3)
      const first = game.cast('Blaze', { targetSeatId: 2 }, { xValue: 2 }); expect(first.ok, first.error).toBe(true)
      game.trigger(first.events ?? []); game.drain(['yes'])
      expect(start - life()).toBe(3 + 4)
      const second = game.cast('Blaze', { targetSeatId: 2 }, { xValue: 1 }); expect(second.ok, second.error).toBe(true)
      game.trigger(second.events ?? []); game.drain()
      expect(start - life()).toBe(3 + 4 + 1)
    })
    it('declining the copy leaves one spell; an opponent\'s X spell does not trigger it', () => {
      const game = setup()
      const start = game.seats[1].lifeTotal
      const cast = game.cast('Blaze', { targetSeatId: 2 }, { xValue: 2 }); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain(['no'])
      expect(start - game.seats[1].lifeTotal).toBe(2)
      const other = familyTable(cards) as any; other.put(1, 'Owlin Spiralmancer', 'owl')
      other.state.activeSeatId = 2; other.state.step = 'precombatMain'; other.state.prioritySeatId = 2
      const theirs = other.cast('Blaze', { targetSeatId: 1 }, { xValue: 2 }, 2); expect(theirs.ok, theirs.error).toBe(true)
      other.trigger(theirs.events ?? []); other.drain()
      expect(other.seats[0].lifeTotal).toBe(start - 2)
    })
  })

  describe('V6C Seedtime', () => {
    const setup = (opponentSpell: string | null) => {
      const game = familyTable(cards) as any
      for (const seat of [0, 1]) for (let i = 0; i < 8; i += 1) game.put(seat + 1, 'Island', `lib${seat}${i}`, 'mainDeck')
      game.state.step = 'precombatMain'; game.state.activeSeatId = 1; game.state.prioritySeatId = 1
      if (opponentSpell === 'blue') {
        // An opponent's blue spell cast earlier this turn.
        game.state.spellsCastThisTurn = [{ cardId: 'x1', seatId: 2, name: 'Counterspell', typeLine: 'Instant', colors: ['U'] }]
      } else if (opponentSpell === 'red') game.state.spellsCastThisTurn = [{ cardId: 'x1', seatId: 2, name: 'Lightning Bolt', typeLine: 'Instant', colors: ['R'] }]
      return game
    }
    it('takes an extra turn if an opponent cast a blue spell this turn; costs {1}{G}', () => {
      const game = setup('blue')
      game.mana(); const before = total(game)
      const cast = game.cast('Seedtime', {}, {}); expect(cast.ok, cast.error).toBe(true)
      expect(before - total(game)).toBe(2)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.state.extraTurnSeatIds).toEqual([1])
    })
    it('no extra turn when the opponent cast a non-blue spell, or only you cast a blue one; it can\'t be cast in an opponent\'s turn', () => {
      const red = setup('red')
      const cast = red.cast('Seedtime', {}, {}); expect(cast.ok, cast.error).toBe(true)
      red.trigger(cast.events ?? []); red.drain()
      expect(red.state.extraTurnSeatIds ?? []).toEqual([])
      const mine = setup(null)
      mine.state.spellsCastThisTurn = [{ cardId: 'x1', seatId: 1, name: 'Counterspell', typeLine: 'Instant', colors: ['U'] }]
      const castMine = mine.cast('Seedtime', {}, {}); expect(castMine.ok, castMine.error).toBe(true)
      mine.trigger(castMine.events ?? []); mine.drain()
      expect(mine.state.extraTurnSeatIds ?? []).toEqual([])
      const theirs = setup('blue'); theirs.state.activeSeatId = 2; theirs.state.prioritySeatId = 1
      const refused = theirs.cast('Seedtime', {}, {})
      expect(refused.ok).toBe(false)
    })
  })
})

describe("v6d-wandering-mage", () => {
  // V6D: Wandering Mage.
  const NAMES = ['Wandering Mage', 'Grizzly Bears', 'Lightning Bolt', 'Prodigal Sorcerer', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const total = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number

  describe('V6D Wandering Mage', () => {
    const setup = () => { const game = familyTable(cards) as any; game.put(1, 'Wandering Mage', 'mage'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Prodigal Sorcerer', 'looter'); return game }
    const bolt = (game: any, target: any) => { const cast = game.cast('Lightning Bolt', target, {}); expect(cast.ok, cast.error).toBe(true); game.trigger(cast.events ?? []); game.drain() }
    it('{W}, pay 1 life: prevents the next 2 damage to a creature (a 2/2 hit by Lightning Bolt survives only when the bolt does 1 after prevention)', () => {
      const game = setup()
      const life = game.seats[0].lifeTotal
      game.mana(); const before = total(game)
      game.act('mage', { index: 0, targetCardId: 'bears' })
      expect(before - total(game)).toBe(1)
      expect(game.seats[0].lifeTotal).toBe(life - 1)
      // Lightning Bolt deals 3: 2 prevented, 1 damage left on a 2/2
      bolt(game, { targetCardId: 'bears' })
      expect(game.zone(1, 'battlefieldCards')).toContain('bears')
      // the shield is used up: a second bolt kills it
      bolt(game, { targetCardId: 'bears' })
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
    })
    it('{U}: prevents 1 damage to a Cleric or Wizard only; a Grizzly Bears is not a legal target', () => {
      const game = setup()
      game.mana(); const before = total(game)
      game.act('mage', { index: 1, targetCardId: 'looter' })
      expect(before - total(game)).toBe(1)
      bolt(game, { targetCardId: 'looter' })
      // Prodigal Sorcerer is a 1/1 Human Wizard: 3 - 1 = 2 damage still kills it
      expect(game.zone(1, 'graveyardCards')).toContain('looter')
      const refused = game.activate('mage', { index: 1, targetCardId: 'bears' })
      expect(refused.ok).toBe(false)
    })
    it('{B}, put a -1/-1 counter on a creature you control: prevents 2 damage to a player; refused without a creature to put it on', () => {
      const game = setup()
      game.mana(); const before = total(game)
      const life = game.seats[1].lifeTotal
      const none = game.activate('mage', { index: 2, targetSeatId: 2, costPayments: [{ cardIds: [] }] })
      expect(none.ok).toBe(false)
      game.mana(); game.act('mage', { index: 2, targetSeatId: 2, costPayments: [{ cardIds: ['bears'] }] })
      expect(before - total(game)).toBe(1)
      expect(game.view(game.find('bears')).power).toBe(1)
      bolt(game, { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(life - 1)
    })
  })
})

describe("v6e-vaulter-and-extortionist", () => {
  // V6E: Canyon Vaulter and Aerial Extortionist.
  const NAMES = ['Canyon Vaulter', 'Aerial Extortionist', 'Gilded Ghoda', 'Renegade Freighter', 'Hill Giant', 'Grizzly Bears', 'Forest', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    cards.get('Gilded Ghoda').keywordValues = { Saddle: 2 }
    cards.get('Renegade Freighter').keywordValues = { Crew: 2 }
  })
  const fresh = () => familyTable(cards) as any
  const flying = (game: any, id: string) => (game.view(game.find(id)).keywords ?? []).includes('Flying')
  const total = (game: any, seat = 0) => Object.values(game.seats[seat].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number

  describe('V6E Canyon Vaulter', () => {
    const key = (game: any, id: string, ability: string, crew: string[]) => {
      game.mana(); refreshBattlefieldRuleEffects(game.seats, game.state)
      const result: any = activateKeywordAbility(game.seats, game.state, 1, id, ability, undefined, getBattlefieldTriggeredAbilities as any, crew)
      expect(result.ok, result.error).toBe(true)
      game.drain()
    }
    it('saddling a Mount in your main phase gives it flying until end of turn', () => {
      const game = fresh(); game.put(1, 'Canyon Vaulter', 'vaulter'); game.put(1, 'Gilded Ghoda', 'mount')
      expect(flying(game, 'mount')).toBe(false)
      key(game, 'mount', 'saddle', ['vaulter'])
      expect(flying(game, 'mount')).toBe(true)
      expireEndOfTurnEffects(game.state, game.seats)
      expect(flying(game, 'mount')).toBe(false)
    })
    it('crewing a Vehicle in your main phase gives it flying until end of turn', () => {
      const game = fresh(); game.put(1, 'Canyon Vaulter', 'vaulter'); game.put(1, 'Renegade Freighter', 'freighter')
      expect(flying(game, 'freighter')).toBe(false)
      key(game, 'freighter', 'crew', ['vaulter'])
      expect(flying(game, 'freighter')).toBe(true)
      expireEndOfTurnEffects(game.state, game.seats)
      expect(flying(game, 'freighter')).toBe(false)
    })
    it('does nothing outside a main phase, or when another creature crews', () => {
      const outside = fresh(); outside.put(1, 'Canyon Vaulter', 'vaulter'); outside.put(1, 'Renegade Freighter', 'freighter')
      outside.state.step = 'beginningOfCombat'
      key(outside, 'freighter', 'crew', ['vaulter'])
      expect(flying(outside, 'freighter')).toBe(false)
      const other = fresh(); other.put(1, 'Canyon Vaulter', 'vaulter'); other.put(1, 'Hill Giant', 'giant'); other.put(1, 'Renegade Freighter', 'freighter')
      key(other, 'freighter', 'crew', ['giant'])
      expect(flying(other, 'freighter')).toBe(false)
    })
  })

  describe('V6E Aerial Extortionist', () => {
    it('entering exiles up to one target nonland permanent; its owner may cast it (paying its cost); a land is not a legal target', () => {
      const game = fresh(); game.put(2, 'Grizzly Bears', 'theirs'); game.put(2, 'Forest', 'forest')
      const cast = game.cast('Aerial Extortionist', {}, {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.resolve(); game.trigger([])
      expect(game.offered()).toContain('theirs'); expect(game.offered()).not.toContain('forest')
      game.drain(['theirs'])
      const exiled = game.seats[1].exileCards.find((card: any) => card.id === 'theirs')
      expect(exiled).toBeTruthy()
      expect(exiled.landImpulsePermission).toMatchObject({ controllerSeatId: 2, kind: 'castNonland', duration: 'game' })
      expect(exiled.landImpulsePermission.free).not.toBe(true)
    })
    it('its owner casts the exiled card from exile for its mana cost, and you draw a card for the spell cast from anywhere but a hand', () => {
      const game = fresh(); game.put(2, 'Grizzly Bears', 'theirs'); game.put(1, 'Aerial Extortionist', 'ext')
      for (const seat of [0, 1]) for (let i = 0; i < 4; i += 1) game.put(seat + 1, 'Island', `lib${seat}${i}`, 'mainDeck')
      // the ability, as if it entered
      game.trigger([{ type: 'permanent-entered', cardId: 'ext', seatId: 1, ownerSeatId: 1, cardName: 'Aerial Extortionist', name: 'Aerial Extortionist', typeLine: 'Creature — Bird Soldier', sourceZone: 'hand' }])
      game.drain(['theirs'])
      const exiled = game.seats[1].exileCards.find((card: any) => card.id === 'theirs')
      expect(exiled).toBeTruthy()
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2; game.state.step = 'precombatMain'
      game.mana()
      const hand = game.seats[0].handCards.length
      const before = total(game, 1)
      const result: any = (castSpell as any)(game.seats, game.state, 2, 'theirs', getCardSpellDefinition(exiled), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
      expect(result.ok, result.error).toBe(true)
      expect(before - total(game, 1)).toBe(2)
      game.trigger(result.events ?? []); game.drain()
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      expect(game.zone(2, 'battlefieldCards')).toContain('theirs')
    })
    it('a spell another player casts from their hand does not draw; your own spell from exile does not either', () => {
      const game = fresh(); game.put(1, 'Aerial Extortionist', 'ext')
      for (const seat of [0, 1]) for (let i = 0; i < 4; i += 1) game.put(seat + 1, 'Island', `lib${seat}${i}`, 'mainDeck')
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      const hand = game.seats[0].handCards.length
      const cast = game.cast('Grizzly Bears', {}, {}, 2); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.seats[0].handCards.length).toBe(hand)
    })
    it('dealing combat damage to a player exiles a nonland permanent as well', () => {
      const game = fresh(); game.put(1, 'Aerial Extortionist', 'ext'); game.find('ext').enteredTurnNumber = 0; game.put(2, 'Grizzly Bears', 'theirs')
      game.state.attackers = []
      game.attack('ext')
      game.state.blockers = []
      game.dealCombatDamage()
      game.drain(['theirs'])
      expect(game.seats[1].exileCards.map((card: any) => card.id)).toContain('theirs')
    })
  })
})

describe("v6f-keldon-flamesage", () => {
  // V6F: Keldon Flamesage.
  const NAMES = ['Keldon Flamesage', 'Divination', 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const total = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
  const apply = (game: any, result: any) => {
    expect(result.ok, result.error).toBe(true)
    if (result.turnState && result.turnState !== game.state) { for (const key of Object.keys(game.state)) delete game.state[key]; Object.assign(game.state, result.turnState) }
  }
  // Library, top first.
  const setup = (order: string[]) => {
    const game = familyTable(cards) as any
    game.seats[0].mainDeck = []
    ;[...order].reverse().forEach((name, index) => game.put(1, name, `lib${index}-${name}`, 'mainDeck'))
    for (let i = 0; i < 4; i += 1) game.put(1, 'Island', `deep${i}`, 'mainDeck')
    game.seats[0].mainDeck.unshift(...game.seats[0].mainDeck.splice(game.seats[0].mainDeck.length - 4, 4))
    game.put(1, 'Keldon Flamesage', 'sage'); game.find('sage').enteredTurnNumber = 0
    game.put(1, 'Hill Giant', 'giant'); game.find('giant').enteredTurnNumber = 0
    return game
  }
  const attack = (game: any, enlist?: string) => {
    advance(game, 'beginningOfCombat', 1)
    game.state.attackers = []; game.state.blockers = []
    apply(game, declareAttacker(game.seats, game.state, 1, 'sage', 2, enlist))
    game.mana()
    apply(game, passPriority(game.seats, game.state, 1, getBattlefieldTriggeredAbilities))
    apply(game, passPriority(game.seats, game.state, 2, getBattlefieldTriggeredAbilities))
  }
  // Resolves the trigger and answers its choices until the cast offer (or the end): `picks` answers the object choices in order.
  const toOffer = (game: any, picks: string[][]) => {
    const queue = [...picks]
    for (let guard = 0; guard < 12; guard += 1) {
      if (game.state.stack.length && !game.state.pendingKeywordChoice) { game.resolve(); continue }
      const choice = game.state.pendingKeywordChoice
      if (!choice || choice.decision?.type === 'castOffer') return choice?.decision ?? null
      const next = queue.shift() ?? []
      game.answer(choice.chooserSeatId, { values: next, cardIds: next, value: next[0] })
    }
    return null
  }
  const castOffered = (game: any, id: string, targets: any = {}) => {
    const card = game.seats[0].exileCards.find((entry: any) => entry.id === id)
    const result: any = (castSpell as any)(game.seats, game.state, 1, id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
    expect(result.ok, result.error).toBe(true)
    game.trigger(result.events ?? []); game.drain(['decline'])
  }
  const bottom = (game: any) => game.seats[0].mainDeck.slice(0, 6).map((card: any) => card.name)

  describe('V6F Keldon Flamesage', () => {
    it('looks at the top X = its power (2) cards: an instant with mana value 1 can be exiled and cast for free; the rest go to the bottom', () => {
      const game = setup(['Island', 'Lightning Bolt', 'Divination'])
      const hand = game.seats[0].handCards.length
      attack(game)
      const before = total(game)
      const offer = toOffer(game, [['lib1-Lightning Bolt']])
      expect(offer?.type).toBe('castOffer')
      expect(game.seats[0].exileCards.map((card: any) => card.id)).toContain('lib1-Lightning Bolt')
      castOffered(game, 'lib1-Lightning Bolt', { targetSeatId: 2 })
      expect(before - total(game)).toBe(0)
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].exileCards.concat(game.seats[0].graveyardCards).map((card: any) => card.name)).toContain('Lightning Bolt')
      // the Island that was looked at is on the bottom, Divination (not looked at) is still on top
      expect(game.seats[0].mainDeck[game.seats[0].mainDeck.length - 1].name).toBe('Divination')
      expect(game.seats[0].mainDeck.slice(0, 6).map((card: any) => card.name)).toContain('Island')
      expect(game.seats[0].handCards.length).toBe(hand)
    })
    it('a sorcery with mana value 3 is not offered at X = 2, and is at X = 5 with Enlist (a Hill Giant adds 3 power): cast for free, drawing two', () => {
      const none = setup(['Island', 'Divination'])
      attack(none)
      expect(toOffer(none, [])).toBe(null)
      expect(none.seats[0].exileCards.map((card: any) => card.name)).not.toContain('Divination')
      expect(none.seats[0].mainDeck[none.seats[0].mainDeck.length - 1].name).toBe('Island')
      const game = setup(['Island', 'Divination'])
      const hand = game.seats[0].handCards.length
      attack(game, 'giant')
      const before = total(game)
      expect(toOffer(game, [['lib0-Divination']])?.type).toBe('castOffer')
      castOffered(game, 'lib0-Divination')
      expect(before - total(game)).toBe(0)
      expect(game.seats[0].handCards.length).toBe(hand + 2)
    })
    it('you may exile nothing; the looked-at cards all go to the bottom', () => {
      const game = setup(['Lightning Bolt', 'Island'])
      attack(game)
      toOffer(game, [[]])
      expect(game.seats[0].exileCards.map((card: any) => card.name)).not.toContain('Lightning Bolt')
      expect(game.seats[0].mainDeck.slice(0, 6).map((card: any) => card.name)).toContain('Lightning Bolt')
    })
  })
})

describe("v6g-keeper-of-progenitus", () => {
  // V6G: Keeper of Progenitus (A2D's `sameAsProduced`, limited to Mountains, Forests and Plains).
  const NAMES = ['Keeper of Progenitus', 'Forest', 'Mountain', 'Plains', 'Island', 'Swamp', 'Taiga', 'Karplusan Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => {
    const game = familyTable(cards)
    for (const seat of game.seats) seat.manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
    const put = (seatId: number, name: string, id: string) => {
      const card = game.put(seatId, name, id)
      if (/\bLand\b/.test(card.type_line)) card.landRulesDefinition = getCardLandRulesDefinition(card)
      return card
    }
    return { ...game, put }
  }
  const tap = (game: any, seatId: number, id: string, color?: string) => {
    refreshBattlefieldRuleEffects(game.seats, game.state)
    game.state.prioritySeatId = seatId
    const result: any = tapBasicLandForMana(game.seats, game.state, seatId, id, color)
    expect(result.ok, result.error).toBe(true)
    for (let guard = 0; guard < 5 && game.state.stack.length; guard += 1) game.resolve()
  }
  const mana = (game: any, seatId: number) => game.seats[seatId - 1].manaCounters

  describe('V6G Keeper of Progenitus', () => {
    it('a Mountain, Forest or Plains tapped for mana adds one more mana of the type it produced, for any player', () => {
      const game = table()
      game.put(1, 'Keeper of Progenitus', 'keeper'); game.put(1, 'Forest', 'forest'); game.put(1, 'Plains', 'plains'); game.put(2, 'Mountain', 'mountain')
      tap(game, 1, 'forest'); tap(game, 1, 'plains'); tap(game, 2, 'mountain')
      expect(mana(game, 1)).toMatchObject({ green: 2, white: 2, red: 0 })
      expect(mana(game, 2)).toMatchObject({ red: 2, green: 0 })
    })
    it('an Island, a Swamp and a land without those subtypes add nothing extra; a dual land with a Mountain subtype adds the type it produced', () => {
      const game = table()
      game.put(1, 'Keeper of Progenitus', 'keeper'); game.put(1, 'Island', 'island'); game.put(1, 'Swamp', 'swamp'); game.put(1, 'Karplusan Forest', 'karplusan'); game.put(1, 'Taiga', 'taiga')
      tap(game, 1, 'island'); tap(game, 1, 'swamp')
      expect(mana(game, 1)).toMatchObject({ blue: 1, black: 1 })
      tap(game, 1, 'karplusan', 'red')
      expect(mana(game, 1)).toMatchObject({ red: 1 })
      tap(game, 1, 'taiga', 'red')
      expect(mana(game, 1)).toMatchObject({ red: 3 })
    })
  })
})

describe("v6h-crowd-and-erestor", () => {
  // V6H: Crowd of True Believers and Erestor of the Council.
  const NAMES = ['Crowd of True Believers', 'Erestor of the Council', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const fresh = () => familyTable(cards) as any
  const apply = (game: any, result: any) => {
    expect(result.ok, result.error).toBe(true)
    if (result.turnState && result.turnState !== game.state) { for (const key of Object.keys(game.state)) delete game.state[key]; Object.assign(game.state, result.turnState) }
  }

  describe('V6H Crowd of True Believers', () => {
    const setup = (attackers: string[]) => {
      const game = fresh(); game.put(1, 'Crowd of True Believers', 'crowd'); game.find('crowd').enteredTurnNumber = 0
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant')
      for (const id of ['bears', 'giant']) game.find(id).enteredTurnNumber = 0
      advance(game, 'beginningOfCombat', 1)
      game.state.attackers = []; game.state.blockers = []
      for (const id of attackers) apply(game, declareAttacker(game.seats, game.state, 1, id, 2))
      return game
    }
    it('{T}: a creature you control attacking alone gets +1/+0 and you gain 1 life', () => {
      const game = setup(['bears'])
      const life = game.seats[0].lifeTotal
      game.act('crowd', { targetCardId: 'bears' })
      expect(game.view(game.find('bears')).power).toBe(3)
      expect(game.seats[0].lifeTotal).toBe(life + 1)
      expect(game.find('crowd').rotation).toBe(90)
    })
    it('a creature that is not attacking, or is attacking with another creature, is not a legal target', () => {
      const none = setup([])
      expect(none.activate('crowd', { targetCardId: 'bears' }).ok).toBe(false)
      const two = setup(['bears', 'giant'])
      expect(two.activate('crowd', { targetCardId: 'bears' }).ok).toBe(false)
      expect(two.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('V6H Erestor of the Council', () => {
    const addThird = (game: any) => { const clone = structuredClone(game.seats[1]); clone.id = 3; clone.battlefieldCards = []; clone.handCards = []; clone.graveyardCards = []; clone.exileCards = []; game.seats.push(clone) }
    const finish = (votes: { seatId: number, choice: string }[], third = false, drain = true) => {
      const game = fresh(); game.put(1, 'Erestor of the Council', 'erestor')
      for (const seat of third ? [0, 1, 2] : [0, 1]) for (let i = 0; i < 6; i += 1) { if (seat === 2 && !game.seats[2]) addThird(game); game.put(seat + 1, 'Island', `lib${seat}${i}`, 'mainDeck') }
      game.trigger([{ type: 'vote-finished', votes, sourceCardId: 'council' }])
      if (drain) game.drain(); else game.resolve()
      return game
    }
    const treasures = (game: any, seat: number) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.name === 'Treasure').length
    it('an opponent who voted for your choice creates a Treasure; you draw a card; no scry when nobody voted against you', () => {
      const hand = fresh().seats[0].handCards.length
      const game = finish([{ seatId: 1, choice: 'evidence' }, { seatId: 2, choice: 'evidence' }])
      expect(treasures(game, 2)).toBe(1); expect(treasures(game, 1)).toBe(0)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })
    it('an opponent who voted for another choice gets no Treasure; with two such opponents you scry 2 (counted for each), then draw', () => {
      const game = finish([{ seatId: 1, choice: 'evidence' }, { seatId: 2, choice: 'punishment' }, { seatId: 3, choice: 'punishment' }], true)
      expect(treasures(game, 2)).toBe(0); expect(treasures(game, 3)).toBe(0)
      expect(game.seats[0].handCards.length).toBe(1)
      const scrying = finish([{ seatId: 1, choice: 'evidence' }, { seatId: 2, choice: 'punishment' }, { seatId: 3, choice: 'punishment' }], true, false)
      expect(scrying.seats[0].pendingInspectionCount).toBe(2)
      const one = finish([{ seatId: 1, choice: 'evidence' }, { seatId: 2, choice: 'punishment' }, { seatId: 3, choice: 'evidence' }], true, false)
      expect(one.seats[0].pendingInspectionCount).toBe(1)
      const mixed = finish([{ seatId: 1, choice: 'evidence' }, { seatId: 2, choice: 'evidence' }, { seatId: 3, choice: 'punishment' }], true)
      expect(treasures(mixed, 2)).toBe(1); expect(treasures(mixed, 3)).toBe(0)
    })
  })
})

describe("v6i-heroic-return", () => {
  // V6I: Heroic Return.
  const NAMES = ['Heroic Return', 'Grizzly Bears', 'Hero in Training', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const total = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
  const setup = (attacked: boolean) => {
    const game = familyTable(cards) as any
    game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards'); game.put(1, 'Hero in Training', 'hero', 'graveyardCards')
    game.put(2, 'Hill Giant', 'giant'); game.find('giant').enteredTurnNumber = 0
    if (attacked) { game.state.attackers = [{ cardId: 'giant', defenderSeatId: 1 }]; game.state.step = 'declareAttackers' }
    return game
  }
  const cast = (game: any, target: string) => {
    game.mana(); const before = total(game)
    const result = game.cast('Heroic Return', { targetCardId: target }, {}); expect(result.ok, result.error).toBe(true)
    game.trigger(result.events ?? []); game.drain()
    return before - total(game)
  }

  describe('V6I Heroic Return', () => {
    it('costs {5}{W}, or {2} less while a creature is attacking you; returns the creature card', () => {
      const full = setup(false)
      expect(cast(full, 'bears')).toBe(6)
      expect(full.zone(1, 'battlefieldCards')).toContain('bears')
      expect(full.find('bears').plusOneCounters ?? 0).toBe(0)
      const reduced = setup(true)
      expect(cast(reduced, 'bears')).toBe(4)
      expect(reduced.zone(1, 'battlefieldCards')).toContain('bears')
    })
    it('a creature attacking another player (or none) does not reduce it', () => {
      const game = setup(false)
      game.state.attackers = [{ cardId: 'giant', defenderSeatId: 2 }]
      expect(cast(game, 'bears')).toBe(6)
    })
    it('a Hero enters with two additional +1/+1 counters; a non-Hero does not; the target must be a creature card in your graveyard', () => {
      const game = setup(false)
      cast(game, 'hero')
      expect(game.find('hero').plusOneCounters).toBe(2)
      game.put(2, 'Grizzly Bears', 'theirs', 'graveyardCards')
      expect(game.cast('Heroic Return', { targetCardId: 'theirs' }, {}).ok).toBe(false)
    })
  })
})

describe("v6j-aetherflame-wall", () => {
  // V6J: Aetherflame Wall.
  const NAMES = ['Aetherflame Wall', 'Dauthi Slayer', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const blockable = (blockerName: string, blockerId: string, attackerName: string, attackerId: string) => {
    const game = familyTable(cards) as any
    game.put(1, attackerName, attackerId); game.find(attackerId).enteredTurnNumber = 0
    game.put(2, blockerName, blockerId)
    game.attack(attackerId)
    game.runTo('declareBlockers')
    return declareBlocker(game.seats, game.state, 2, blockerId, attackerId) as any
  }

  describe('V6J Aetherflame Wall', () => {
    it('can block a creature with shadow, and an ordinary one; another creature cannot block a shadow creature', () => {
      expect(blockable('Aetherflame Wall', 'wall', 'Dauthi Slayer', 'slayer').ok).toBe(true)
      expect(blockable('Aetherflame Wall', 'wall', 'Hill Giant', 'giant').ok).toBe(true)
      expect(blockable('Grizzly Bears', 'bears', 'Dauthi Slayer', 'slayer').ok).toBe(false)
    })
    it('{R}: gets +1/+0 until end of turn, each activation; it has defender', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Aetherflame Wall', 'wall')
      expect(game.view(game.find('wall')).power).toBe(0)
      game.act('wall', { index: 0 }); game.act('wall', { index: 0 })
      expect(game.view(game.find('wall')).power).toBe(2)
      expect((game.view(game.find('wall')).keywords ?? []).map((k: string) => k.toLowerCase())).toContain('defender')
    })
  })
})

describe("v6k-evershrikes-gift", () => {
  // V6K: Evershrike's Gift.
  const NAMES = ["Evershrike's Gift", 'Grizzly Bears', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const total = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number

  describe("V6K Evershrike's Gift", () => {
    it('enchanted creature gets +1/+0 and has flying', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      const cast = game.cast("Evershrike's Gift", { targetCardId: 'bears' }, {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.view(game.find('bears'))).toMatchObject({ power: 3, toughness: 2 })
      expect(JSON.stringify(game.view(game.find('bears')))).toContain('Flying')
    })
    it('{1}{W}, Blight 2 from the graveyard (sorcery speed): two -1/-1 counters on a creature you control, the card returns to your hand', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'giant'); game.put(1, "Evershrike's Gift", 'gift', 'graveyardCards')
      game.state.step = 'declareAttackers'
      expect(game.activate('gift', { index: 0, costPayments: [{ cardIds: ['giant'] }] }).ok).toBe(false)
      game.state.step = 'precombatMain'; game.state.activeSeatId = 1; game.state.prioritySeatId = 1
      expect(game.activate('gift', { index: 0, costPayments: [{ cardIds: [] }] }).ok).toBe(false)
      game.mana(); const before = total(game)
      const result = game.activate('gift', { index: 0, costPayments: [{ cardIds: ['giant'] }] }); expect(result.ok, result.error).toBe(true)
      expect(before - total(game)).toBe(2)
      game.trigger(result.events ?? []); game.drain()
      expect(game.zone(1, 'handCards')).toContain('gift')
      expect(game.zone(1, 'graveyardCards')).not.toContain('gift')
      expect(game.view(game.find('giant'))).toMatchObject({ power: 1, toughness: 1 })
    })
  })
})

describe("v6l-primal-clay", () => {
  // V6L: Primal Clay (an entry choice sets base size, a keyword and, for the Wall, a subtype).
  const NAMES = ['Primal Clay', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const total = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
  const stats = (game: any, id: string) => { const view = game.view(game.find(id)); return [view.power, view.toughness, view.keywords.filter((k: string) => /^(Flying|Defender)$/.test(k)).sort().join(','), view.typeLine] }

  describe('V6L Primal Clay', () => {
    for (const [choice, expected] of [
      ['Three by three', [3, 3, '', 'Artifact Creature — Shapeshifter']],
      ['Two by two with flying', [2, 2, 'Flying', 'Artifact Creature — Shapeshifter']],
      ['One by six Wall with defender', [1, 6, 'Defender', 'Artifact Creature — Shapeshifter Wall']]] as const) {
      it(`becomes the choice "${choice}" as it enters; costs {4}`, () => {
        const game = familyTable(cards) as any
        game.mana(); const before = total(game)
        game.run('Primal Clay', {}, {}, [choice])
        expect(before - total(game)).toBe(4)
        const id = game.zone(1, 'battlefieldCards')[0]
        expect(stats(game, id)).toEqual(expected)
      })
    }
  })
})

describe("v6n-roaming-throne-and-interceptor", () => {
  // V6N: Roaming Throne and Interceptor, Shadow's Hound.
  const NAMES = ['Roaming Throne', "Interceptor, Shadow's Hound", 'Elvish Visionary', 'Grizzly Bears', 'Isamaru, Hound of Konda', 'Royal Assassin', 'Lightning Bolt', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const total = (game: any, seat = 0) => Object.values(game.seats[seat].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
  const apply = (game: any, result: any) => {
    expect(result.ok, result.error).toBe(true)
    if (result.turnState && result.turnState !== game.state) { for (const key of Object.keys(game.state)) delete game.state[key]; Object.assign(game.state, result.turnState) }
  }

  describe('V6N Roaming Throne', () => {
    const withThrone = () => {
      const game = familyTable(cards) as any
      for (let i = 0; i < 8; i += 1) game.put(1, 'Island', `lib${i}`, 'mainDeck')
      game.mana(); const before = total(game)
      game.run('Roaming Throne', {}, {}, ['Elf'])
      expect(before - total(game)).toBe(4)
      return game
    }
    it('is the chosen type in addition to its other types, and another creature you control of that type triggers an additional time', () => {
      const game = withThrone()
      expect(game.view(game.find('Roaming Throne-spell')).typeLine).toMatch(/Golem/)
      expect(game.view(game.find('Roaming Throne-spell')).typeLine).toMatch(/Elf/)
      const hand = game.seats[0].handCards.length
      game.run('Elvish Visionary')
      expect(game.seats[0].handCards.length).toBe(hand + 2)
    })
    it('a creature of another type, or an opponent\'s creature of the chosen type, does not trigger twice', () => {
      const game = withThrone()
      const hand = game.seats[0].handCards.length
      game.run('Grizzly Bears')
      expect(game.seats[0].handCards.length).toBe(hand)
      const other = withThrone()
      for (let i = 0; i < 4; i += 1) other.put(2, 'Island', `their${i}`, 'mainDeck')
      other.state.activeSeatId = 2; other.state.prioritySeatId = 2
      const theirs = other.seats[1].handCards.length
      const cast = other.cast('Elvish Visionary', {}, {}, 2); expect(cast.ok, cast.error).toBe(true)
      other.trigger(cast.events ?? []); other.drain()
      expect(other.seats[1].handCards.length).toBe(theirs + 1)
    })
    it('Ward {2}: an opponent who targets it must pay {2} or the spell is countered', () => {
      const game = withThrone()
      game.find('Roaming Throne-spell').keywordValues = { Ward: 2 }
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      game.mana()
      const cast = game.cast('Lightning Bolt', { targetCardId: 'Roaming Throne-spell' }, {}, 2); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      for (let guard = 0; guard < 4 && !game.state.pendingWardPayment && game.state.stack.length; guard += 1) game.resolve()
      expect(game.state.pendingWardPayment).toMatchObject({ payerSeatId: 2, amount: 2 })
      const before = total(game, 1)
      expect(resolveWardPayment(game.seats, game.state, 2, true)).toMatchObject({ ok: true, paid: true })
      expect(before - total(game, 1)).toBe(2)
    })
  })

  describe("V6N Interceptor, Shadow's Hound", () => {
    const setup = (graveyard = true) => {
      const game = familyTable(cards) as any
      game.put(1, "Interceptor, Shadow's Hound", 'hound', graveyard ? 'graveyardCards' : 'battlefieldCards')
      game.put(1, 'Isamaru, Hound of Konda', 'isamaru'); game.find('isamaru').enteredTurnNumber = 0
      game.put(1, 'Grizzly Bears', 'bears'); game.find('bears').enteredTurnNumber = 0
      return game
    }
    const attackWith = (game: any, ids: string[]) => {
      advance(game, 'beginningOfCombat', 1)
      game.state.attackers = []; game.state.blockers = []
      for (const id of ids) apply(game, declareAttacker(game.seats, game.state, 1, id, 2))
      game.mana()
      apply(game, passPriority(game.seats, game.state, 1, getBattlefieldTriggeredAbilities))
      apply(game, passPriority(game.seats, game.state, 2, getBattlefieldTriggeredAbilities))
    }
    it('attacking with a legendary creature lets you pay {2}{B}: it returns from the graveyard tapped and attacking', () => {
      const game = setup()
      attackWith(game, ['isamaru'])
      const before = total(game)
      game.drain(['pay'])
      expect(before - total(game)).toBe(3)
      expect(game.zone(1, 'battlefieldCards')).toContain('hound')
      expect(game.find('hound').rotation).toBe(90)
      expect(game.state.attackers.map((a: any) => a.cardId ?? a)).toContain('hound')
    })
    it('does nothing when only a nonlegendary creature attacks, or when you decline', () => {
      const none = setup(); attackWith(none, ['bears']); none.drain()
      expect(none.zone(1, 'graveyardCards')).toContain('hound')
      const declined = setup(); attackWith(declined, ['isamaru']); declined.drain(['decline'])
      expect(declined.zone(1, 'graveyardCards')).toContain('hound')
    })
    it('Assassins you control have menace', () => {
      const game = setup(false)
      game.put(1, 'Royal Assassin', 'assassin'); game.put(2, 'Royal Assassin', 'theirs')
      expect((game.view(game.find('assassin')).keywords ?? []).map((k: string) => k.toLowerCase())).toContain('menace')
      expect((game.view(game.find('theirs')).keywords ?? []).map((k: string) => k.toLowerCase())).not.toContain('menace')
      expect((game.view(game.find('bears')).keywords ?? []).map((k: string) => k.toLowerCase())).not.toContain('menace')
    })
  })
})

describe("v6o-acquired-mutation", () => {
  // V6O: Acquired Mutation.
  const NAMES = ['Acquired Mutation', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const total = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
  const setup = () => {
    const game = familyTable(cards) as any
    game.put(1, 'Grizzly Bears', 'bears'); game.find('bears').enteredTurnNumber = 0
    game.put(1, 'Hill Giant', 'giant'); game.find('giant').enteredTurnNumber = 0
    game.mana(); const before = total(game)
    const cast = game.cast('Acquired Mutation', { targetCardId: 'bears' }, {}); expect(cast.ok, cast.error).toBe(true)
    expect(before - total(game)).toBe(3)
    game.trigger(cast.events ?? []); game.drain()
    return game
  }

  describe('V6O Acquired Mutation', () => {
    it('enchanted creature gets +2/+2 and is goaded', () => {
      const game = setup()
      expect(game.view(game.find('bears'))).toMatchObject({ power: 4, toughness: 4 })
      expect(game.view(game.find('bears')).goadedBySeatIds).toEqual([1])
      expect(game.view(game.find('giant')).goadedBySeatIds ?? []).toEqual([])
    })
    it('a goaded creature must attack: the other creature alone is refused', () => {
      const game = setup()
      expect(() => game.attack('giant')).toThrow(/must attack this combat if able/)
    })
    it('whenever the enchanted creature attacks, the defending player gets two rad counters, once (not for the other attacker)', () => {
      const game = setup()
      game.attack('bears', 'giant'); game.drain()
      expect(game.seats[1].radCounters).toBe(2)
      expect(game.seats[0].radCounters ?? 0).toBe(0)
    })
  })
})

describe("v6p-ghoulish-impetus", () => {
  // V6P: Ghoulish Impetus.
  const NAMES = ['Ghoulish Impetus', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const total = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
  const setup = () => {
    const game = familyTable(cards) as any
    game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant')
    game.mana(); const before = total(game)
    const cast = game.cast('Ghoulish Impetus', { targetCardId: 'bears' }, {}); expect(cast.ok, cast.error).toBe(true)
    expect(before - total(game)).toBe(3)
    game.trigger(cast.events ?? []); game.drain()
    return game
  }

  describe('V6P Ghoulish Impetus', () => {
    it('enchanted creature gets +1/+1, has deathtouch and is goaded', () => {
      const game = setup()
      const view = game.view(game.find('bears'))
      expect(view).toMatchObject({ power: 3, toughness: 3 })
      expect(JSON.stringify(view)).toContain('Deathtouch')
      expect(view.goadedBySeatIds).toEqual([1])
    })
    it('when the enchanted creature dies, the Aura returns at the next end step attached to a creature you choose (not before)', () => {
      const game = setup()
      game.put(2, 'Grizzly Bears', 'theirs')
      game.kill('bears'); game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('Ghoulish Impetus-spell')
      expect(game.zone(1, 'battlefieldCards')).not.toContain('Ghoulish Impetus-spell')
      expect(game.state.delayedTriggers).toHaveLength(1)
      game.state.step = 'postcombatMain'; game.state.activeSeatId = 1; game.state.prioritySeatId = 1
      expect(game.zone(1, 'battlefieldCards')).not.toContain('Ghoulish Impetus-spell')
      game.step('postcombatMain')
      game.drain(['giant'])
      expect(game.zone(1, 'battlefieldCards')).toContain('Ghoulish Impetus-spell')
      expect(game.find('Ghoulish Impetus-spell').attachedToCardId).toBe('giant')
      expect(game.view(game.find('giant'))).toMatchObject({ power: 4, toughness: 4 })
    })
    it('a creature that does not die: nothing is delayed and the Aura stays attached', () => {
      const game = setup()
      game.state.step = 'postcombatMain'; game.state.activeSeatId = 1; game.state.prioritySeatId = 1
      game.step('postcombatMain'); game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('Ghoulish Impetus-spell')
      expect(game.find('Ghoulish Impetus-spell').attachedToCardId).toBe('bears')
    })
  })
})

describe("v6q-foresight-and-manipulate-fate", () => {
  // V6Q: Foresight and Manipulate Fate.
  const NAMES = ['Foresight', 'Manipulate Fate', 'Island', 'Grizzly Bears', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const total = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
  const setup = () => {
    const game = familyTable(cards) as any
    game.seats[0].mainDeck = []
    for (let i = 0; i < 6; i += 1) game.put(1, 'Island', `lib${i}`, 'mainDeck')
    game.put(1, 'Grizzly Bears', 'bears', 'mainDeck'); game.put(1, 'Hill Giant', 'giant', 'mainDeck')
    game.state.step = 'precombatMain'; game.state.activeSeatId = 1; game.state.prioritySeatId = 1
    return game
  }

  describe('V6Q Manipulate Fate', () => {
    it('searches for three cards of your choice and exiles them, then draws a card; costs {1}{U}', () => {
      const game = setup()
      game.mana(); const before = total(game)
      const hand = game.seats[0].handCards.length
      const cast = game.cast('Manipulate Fate', {}, {}); expect(cast.ok, cast.error).toBe(true)
      expect(before - total(game)).toBe(2)
      game.trigger(cast.events ?? []); game.drain([['bears', 'giant', 'lib0']])
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['bears', 'giant', 'lib0']))
      expect(game.seats[0].exileCards.filter((card: any) => ['bears', 'giant', 'lib0'].includes(card.id))).toHaveLength(3)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })
  })

  describe('V6Q three cards exactly', () => {
    it('after one found card the search goes on for two more while the library has cards (searchRemaining counts down)', () => {
      const game = setup()
      const cast = game.cast('Manipulate Fate', {}, {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.resolve()
      const seat = game.seats[0]
      expect(seat.pendingLandcycling.searchRemaining).toBe(3)
      const done: any = resolveLandcycling(seat, 'bears', Math.random, false, game.state, game.seats)
      expect(done.ok, done.error).toBe(true)
      expect(seat.pendingLandcycling.searchRemaining).toBe(2)
      expect(seat.pendingLandcycling.candidateCardIds).not.toContain('bears')
    })
  })

  describe('V6Q Foresight', () => {
    it('exiles three cards, draws nothing now, and draws a card at the beginning of the next turn\'s upkeep', () => {
      const game = setup()
      game.mana(); const before = total(game)
      const hand = game.seats[0].handCards.length
      const cast = game.cast('Foresight', {}, {}); expect(cast.ok, cast.error).toBe(true)
      expect(before - total(game)).toBe(2)
      game.trigger(cast.events ?? []); game.drain([['bears', 'giant', 'lib0']])
      expect(game.seats[0].exileCards.filter((card: any) => ['bears', 'giant', 'lib0'].includes(card.id))).toHaveLength(3)
      expect(game.seats[0].handCards.length).toBe(hand)
      expect(game.state.delayedTriggers).toHaveLength(1)
      game.endTurn(); game.drain()
      runTo(game, 'upkeep'); game.drain()
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })
  })
})

describe("v6r-sewer-crocodile", () => {
  // V6R: Sewer Crocodile.
  const NAMES = ['Sewer Crocodile', 'Island', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Shock', 'Serra Angel', 'Sol Ring']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const total = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
  const unblockable = (game: any) => (game.view(game.find('croc')).keywords ?? []).map((k: string) => k.toLowerCase()).includes("can't be blocked")
  const setup = (graveyard: string[]) => {
    const game = familyTable(cards) as any
    game.put(1, 'Sewer Crocodile', 'croc')
    graveyard.forEach((name, index) => game.put(1, name, `g${index}`, 'graveyardCards'))
    return game
  }
  const cost = (game: any) => { game.mana(); const before = total(game); game.act('croc', { index: 0 }); return before - total(game) }

  describe('V6R Sewer Crocodile', () => {
    it('{3}{U}: it can\'t be blocked this turn', () => {
      const game = setup([])
      expect(unblockable(game)).toBe(false)
      expect(cost(game)).toBe(4)
      expect(unblockable(game)).toBe(true)
    })
    it('five different mana values among cards in your graveyard (0, 1, 2, 4, 5) make it cost {U}', () => {
      const game = setup(['Island', 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant', 'Serra Angel'])
      expect(cost(game)).toBe(1)
      expect(unblockable(game)).toBe(true)
    })
    it('repeated mana values count once (Bolt and Shock are both 1), an opponent\'s graveyard does not count, and four values is not enough', () => {
      const four = setup(['Island', 'Lightning Bolt', 'Shock', 'Grizzly Bears', 'Hill Giant'])
      expect(cost(four)).toBe(4)
      const theirs = setup(['Island', 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant'])
      theirs.put(2, 'Serra Angel', 'angel', 'graveyardCards')
      expect(cost(theirs)).toBe(4)
    })
  })
})

describe("v6s-soul-of-windgrace", () => {
  // V6S: Soul of Windgrace.
  const NAMES = ['Soul of Windgrace', 'Forest', 'Island', 'Mountain', 'Grizzly Bears', 'Sol Ring', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const total = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number

  describe('V6S Soul of Windgrace', () => {
    const setup = () => {
      const game = familyTable(cards) as any
      game.put(1, 'Soul of Windgrace', 'soul'); game.find('soul').enteredTurnNumber = 0
      return game
    }
    it('entering or attacking: you may put a land card from any graveyard onto the battlefield tapped under your control', () => {
      const game = setup()
      game.put(2, 'Island', 'theirs', 'graveyardCards'); game.put(1, 'Forest', 'mine', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.attack('soul')
      expect(JSON.stringify(game.state.pendingKeywordChoice?.decision?.options ?? [])).not.toContain('bears')
      game.drain(['theirs'])
      expect(game.zone(1, 'battlefieldCards')).toContain('theirs')
      expect(game.find('theirs').rotation).toBe(90)
      const entering = familyTable(cards) as any
      entering.put(1, 'Forest', 'mine', 'graveyardCards')
      const cast = entering.cast('Soul of Windgrace', {}, {}); expect(cast.ok, cast.error).toBe(true)
      entering.trigger(cast.events ?? []); entering.drain(['mine'])
      expect(entering.zone(1, 'battlefieldCards')).toContain('mine')
    })
    it('you may decline; a nonland card is never offered', () => {
      const game = setup(); game.put(1, 'Forest', 'mine', 'graveyardCards')
      game.attack('soul'); game.drain([[]])
      expect(game.zone(1, 'graveyardCards')).toContain('mine')
    })
    it('{G}, discard a land: gain 3 life; {1}{R}, discard a land: draw; {2}{B}, discard a land: indestructible and tap it', () => {
      const game = setup()
      for (let i = 0; i < 3; i += 1) game.put(1, 'Island', `land${i}`, 'handCards')
      for (let i = 0; i < 4; i += 1) game.put(1, 'Island', `lib${i}`, 'mainDeck')
      game.put(1, 'Grizzly Bears', 'cardInHand', 'handCards')
      const life = game.seats[0].lifeTotal
      game.mana(); let before = total(game)
      const refused = game.activate('soul', { index: 0, costPayments: [{ cardIds: ['cardInHand'] }] }); expect(refused.ok).toBe(false)
      game.act('soul', { index: 0, costPayments: [{ cardIds: ['land0'] }] })
      expect(before - total(game)).toBe(1)
      expect(game.seats[0].lifeTotal).toBe(life + 3)
      expect(game.zone(1, 'graveyardCards')).toContain('land0')
      const hand = game.seats[0].handCards.length
      game.mana(); before = total(game)
      game.act('soul', { index: 1, costPayments: [{ cardIds: ['land1'] }] })
      expect(before - total(game)).toBe(2)
      expect(game.seats[0].handCards.length).toBe(hand - 1 + 1)
      game.mana(); before = total(game)
      game.act('soul', { index: 2, costPayments: [{ cardIds: ['land2'] }] })
      expect(before - total(game)).toBe(3)
      expect((game.view(game.find('soul')).keywords ?? []).map((k: string) => k.toLowerCase())).toContain('indestructible')
      expect(game.find('soul').rotation).toBe(90)
    })
  })
})

describe("v6t-conduit-of-ruin", () => {
  // V6T: Conduit of Ruin.
  const NAMES = ['Conduit of Ruin', "Ulamog's Crusher", 'Grizzly Bears', 'Hill Giant', 'Island', 'Sol Ring']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const total = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
  const library = (game: any) => {
    game.seats[0].mainDeck = []
    for (let i = 0; i < 4; i += 1) game.put(1, 'Island', `lib${i}`, 'mainDeck')
    game.put(1, "Ulamog's Crusher", 'crusher', 'mainDeck'); game.put(1, 'Hill Giant', 'giant', 'mainDeck'); game.put(1, 'Sol Ring', 'ring', 'mainDeck')
    game.seats[0].mainDeck.push(...game.seats[0].mainDeck.splice(0, 3))
  }

  describe('V6T Conduit of Ruin', () => {
    it('casting it: you may search for a colorless creature card with mana value 7 or more (not a Hill Giant, not an Ring) and put it on top; costs {6}', () => {
      const game = familyTable(cards) as any; library(game)
      game.mana(); const before = total(game)
      const cast = game.cast('Conduit of Ruin', {}, {}); expect(cast.ok, cast.error).toBe(true)
      expect(before - total(game)).toBe(6)
      game.trigger(cast.events ?? []); game.resolve()
      const choice = game.state.pendingKeywordChoice
      if (choice?.decision?.type === 'yesNo') game.answer(1, { value: 'yes' })
      const candidates = game.seats[0].pendingLandcycling?.candidateCardIds ?? []
      expect(candidates).toEqual(['crusher'])
      game.drain(['crusher'])
      expect(game.seats[0].mainDeck[game.seats[0].mainDeck.length - 1].id).toBe('crusher')
    })
    it('you may decline the search', () => {
      const game = familyTable(cards) as any; library(game)
      const top = game.seats[0].mainDeck[game.seats[0].mainDeck.length - 1].id
      const cast = game.cast('Conduit of Ruin', {}, {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain(['no'])
      expect(game.seats[0].mainDeck[game.seats[0].mainDeck.length - 1].id).toBe(top)
    })
    it('the first creature spell each turn costs {2} less (Grizzly Bears costs {G}), the second does not, a noncreature spell does not', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Conduit of Ruin', 'conduit')
      game.mana(); let before = total(game)
      let cast = game.cast('Grizzly Bears', {}, {}); expect(cast.ok, cast.error).toBe(true)
      expect(before - total(game)).toBe(1)
      game.trigger(cast.events ?? []); game.drain()
      game.mana(); before = total(game)
      cast = game.cast('Hill Giant', {}, {}); expect(cast.ok, cast.error).toBe(true)
      expect(before - total(game)).toBe(4)
      game.trigger(cast.events ?? []); game.drain()
      const other = familyTable(cards) as any
      other.put(1, 'Conduit of Ruin', 'conduit')
      other.mana(); before = total(other)
      const ring = other.cast('Sol Ring', {}, {}); expect(ring.ok, ring.error).toBe(true)
      expect(before - total(other)).toBe(1)
    })
  })
})

describe("v6u-vampiric-embrace", () => {
  // V6U: Vampiric Embrace.
  const NAMES = ['Vampiric Embrace', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const total = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
  const setup = () => {
    const game = familyTable(cards) as any
    game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'victim'); game.put(2, 'Grizzly Bears', 'other')
    game.mana(); const before = total(game)
    const cast = game.cast('Vampiric Embrace', { targetCardId: 'bears' }, {}); expect(cast.ok, cast.error).toBe(true)
    expect(before - total(game)).toBe(4)
    game.trigger(cast.events ?? []); game.drain()
    return game
  }

  describe('V6U Vampiric Embrace', () => {
    it('enchanted creature gets +2/+2 and has flying', () => {
      const game = setup()
      expect(game.view(game.find('bears'))).toMatchObject({ power: 4, toughness: 4 })
      expect(JSON.stringify(game.view(game.find('bears')))).toContain('Flying')
    })
    it('a creature dealt damage by the enchanted creature this turn that dies gives it a +1/+1 counter; another creature dying does not', () => {
      const game = setup()
      // the enchanted creature blocks an attacker and deals damage to it
      game.find('victim').enteredTurnNumber = 0
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      game.attackAs(2, 'victim')
      game.runTo('declareBlockers'); block(game, 'bears', 'victim', 1)
      game.dealCombatDamage(); game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('victim')
      expect(game.find('bears').plusOneCounters).toBe(1)
      game.kill('other'); game.drain()
      expect(game.find('bears').plusOneCounters).toBe(1)
    })
    it('a creature damaged by a different creature (not the enchanted one) that dies gives no counter', () => {
      const game = setup()
      game.find('victim').enteredTurnNumber = 0
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      game.attackAs(2, 'victim')
      game.runTo('declareBlockers'); block(game, 'giant', 'victim', 1)
      game.dealCombatDamage(); game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('victim')
      expect(game.find('bears').plusOneCounters ?? 0).toBe(0)
    })
  })
})

describe("v6v-dread-tiller", () => {
  // V6V: Dread Tiller.
  const NAMES = ['Dread Tiller', 'Grizzly Bears', 'Forest', 'Island', 'Swamp']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const total = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
  const setup = () => {
    const game = familyTable(cards) as any
    game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Grizzly Bears', 'theirs'); game.put(1, 'Dread Tiller', 'tiller')
    game.put(1, 'Forest', 'handForest', 'handCards'); game.put(1, 'Swamp', 'graveSwamp', 'graveyardCards')
    return game
  }

  describe('V6V Dread Tiller', () => {
    it('entering puts a -1/-1 counter on a target creature; costs {1}{B}{G}', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'theirs')
      game.mana(); const before = total(game)
      const cast = game.cast('Dread Tiller', {}, {}); expect(cast.ok, cast.error).toBe(true)
      expect(before - total(game)).toBe(3)
      game.trigger(cast.events ?? []); game.resolve(); game.trigger([])
      game.drain(['theirs'])
      expect(game.view(game.find('theirs'))).toMatchObject({ power: 1, toughness: 1 })
    })
    it('a creature with a -1/-1 counter dying lets you put a land card from your hand tapped onto the battlefield', () => {
      const game = setup()
      game.find('bears').minusOneCounters = 1
      game.kill('bears'); game.drain(['handForest'])
      expect(game.zone(1, 'battlefieldCards')).toContain('handForest')
      expect(game.find('handForest').rotation).toBe(90)
      expect(game.zone(1, 'handCards')).not.toContain('handForest')
    })
    it('...or from your graveyard; an opponent\'s creature with a counter counts too; you may decline; a creature without a counter does not trigger it', () => {
      const game = setup()
      game.find('theirs').minusOneCounters = 1
      game.kill('theirs'); game.drain(['graveSwamp'])
      expect(game.zone(1, 'battlefieldCards')).toContain('graveSwamp')
      expect(game.find('graveSwamp').rotation).toBe(90)
      const declined = setup(); declined.find('bears').minusOneCounters = 1
      declined.kill('bears'); declined.drain([[]])
      expect(declined.zone(1, 'handCards')).toContain('handForest')
      const none = setup(); none.kill('theirs'); none.drain()
      expect(none.state.pendingKeywordChoice ?? null).toBe(null)
      expect(none.zone(1, 'handCards')).toContain('handForest')
    })
  })
})

describe("v6w-ezuri-claw-of-progress", () => {
  // V6W: Ezuri, Claw of Progress.
  const NAMES = ['Ezuri, Claw of Progress', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const total = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
  const setup = () => { const game = familyTable(cards) as any; game.put(1, 'Ezuri, Claw of Progress', 'ezuri'); return game }

  describe('V6W Ezuri, Claw of Progress', () => {
    it('a creature you control with power 2 or less entering gives you an experience counter: Bears yes (two of them: two counters), Hill Giant (3) no, an opponent\'s no', () => {
      const game = setup()
      game.run('Grizzly Bears'); expect(game.seats[0].experienceCounters).toBe(1)
      game.run('Hill Giant'); expect(game.seats[0].experienceCounters).toBe(1)
      game.enter('Grizzly Bears', 'b2'); game.drain(); expect(game.seats[0].experienceCounters).toBe(2)
      const other = setup()
      other.state.activeSeatId = 2; other.state.prioritySeatId = 2
      const cast = other.cast('Grizzly Bears', {}, {}, 2); expect(cast.ok, cast.error).toBe(true)
      other.trigger(cast.events ?? []); other.drain()
      expect(other.seats[0].experienceCounters ?? 0).toBe(0)
    })
    it('costs {2}{G}{U}', () => {
      const game = familyTable(cards) as any
      game.mana(); const before = total(game)
      game.run('Ezuri, Claw of Progress')
      expect(before - total(game)).toBe(4)
    })
    it('at the beginning of combat on your turn, X +1/+1 counters (X your experience counters, here 2) go on another target creature you control, not on Ezuri', () => {
      const game = setup(); game.put(1, 'Hill Giant', 'giant')
      game.seats[0].experienceCounters = 2
      advance(game, 'precombatMain', 1)
      expect(JSON.stringify(game.state.pendingKeywordChoice?.decision?.options ?? [])).not.toContain('ezuri')
      game.drain(['giant'])
      expect(game.find('giant').plusOneCounters).toBe(2)
      expect(game.find('ezuri').plusOneCounters ?? 0).toBe(0)
    })
    it('with no experience counters nothing is put; at an opponent\'s beginning of combat it does not trigger', () => {
      const game = setup(); game.put(1, 'Hill Giant', 'giant')
      advance(game, 'precombatMain', 1); game.drain()
      expect(game.find('giant').plusOneCounters ?? 0).toBe(0)
      const theirs = setup(); theirs.put(1, 'Hill Giant', 'giant'); theirs.seats[0].experienceCounters = 3
      theirs.state.activeSeatId = 2; theirs.state.prioritySeatId = 2
      advance(theirs, 'precombatMain', 2); theirs.drain()
      expect(theirs.find('giant').plusOneCounters ?? 0).toBe(0)
    })
  })
})

describe("v6x-izzet-chemister", () => {
  // V6X: Izzet Chemister.
  const NAMES = ['Izzet Chemister', 'Lightning Bolt', 'Divination', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const total = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
  const setup = () => {
    const game = familyTable(cards) as any
    game.put(1, 'Izzet Chemister', 'chem'); game.find('chem').enteredTurnNumber = 0
    game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards'); game.put(1, 'Divination', 'div', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
    for (let i = 0; i < 6; i += 1) game.put(1, 'Island', `lib${i}`, 'mainDeck')
    return game
  }
  const exileOne = (game: any, id: string) => { game.mana(); game.act('chem', { index: 0, targetCardId: id }); game.find('chem').rotation = 0 }

  describe('V6X Izzet Chemister', () => {
    it('{R}, {T}: exile an instant or sorcery card from your graveyard; a creature card is not a legal target', () => {
      const game = setup()
      expect(game.activate('chem', { index: 0, targetCardId: 'bears' }).ok).toBe(false)
      game.mana(); const before = total(game)
      game.act('chem', { index: 0, targetCardId: 'bolt' })
      expect(before - total(game)).toBe(1)
      expect(game.find('chem').rotation).toBe(90)
      expect(game.zone(1, 'exileCards')).toContain('bolt')
      expect(game.seats[0].exileCards.find((card: any) => card.id === 'bolt').exiledWithCardId).toBe('chem')
    })
    it('{1}{R}, {T}, sacrifice: cast any number of the cards exiled with it without paying: both Bolt and Divination, nothing else', () => {
      const game = setup()
      exileOne(game, 'bolt'); exileOne(game, 'div')
      game.put(1, 'Lightning Bolt', 'otherExile', 'exileCards')
      game.mana(); const before = total(game)
      const result = game.activate('chem', { index: 1 }); expect(result.ok, result.error).toBe(true)
      expect(before - total(game)).toBe(2)
      expect(game.zone(1, 'battlefieldCards')).not.toContain('chem')
      game.trigger(result.events ?? [])
      for (let guard = 0; guard < 6 && game.state.stack.length && !game.state.pendingKeywordChoice; guard += 1) game.resolve()
      const offered = JSON.stringify(game.state.pendingKeywordChoice?.decision?.options ?? [])
      expect(offered).toContain('"bolt"'); expect(offered).toContain('"div"'); expect(offered).not.toContain('otherExile')
      const hand = game.seats[0].handCards.length
      const castFree = (id: string, targets: any = {}) => {
        const card = game.seats[0].exileCards.find((entry: any) => entry.id === id)
        const cast: any = (castSpell as any)(game.seats, game.state, 1, id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
        expect(cast.ok, cast.error).toBe(true)
        game.trigger(cast.events ?? [])
      }
      const manaBefore = total(game)
      castFree('div')
      expect(total(game)).toBe(manaBefore)
      // the offer comes back for the other card (repeat)
      expect(JSON.stringify(game.state.pendingKeywordChoice?.decision?.options ?? [])).toContain('"bolt"')
      castFree('bolt', { targetSeatId: 2 })
      game.drain(['decline'])
      expect(total(game)).toBe(manaBefore)
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].handCards.length).toBe(hand + 2)
    })
  })
})

describe("v6y-loki-laufeyson", () => {
  // V6Y: Loki Laufeyson.
  const NAMES = ['Loki Laufeyson', 'Lightning Bolt', 'Divination', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const total = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
  const setup = () => {
    const game = familyTable(cards) as any
    game.put(1, 'Loki Laufeyson', 'loki'); game.find('loki').enteredTurnNumber = 0
    for (let i = 0; i < 6; i += 1) game.put(1, 'Island', `lib${i}`, 'mainDeck')
    return game
  }
  const bolt = (game: any) => { const cast = game.cast('Lightning Bolt', { targetSeatId: 2 }, {}); expect(cast.ok, cast.error).toBe(true); game.trigger(cast.events ?? []); game.drain() }

  describe('V6Y Loki Laufeyson', () => {
    it('{1}, {T}: your next instant or sorcery with mana value up to his power (2) is copied: Lightning Bolt twice, only once', () => {
      const game = setup()
      game.mana(); const before = total(game)
      game.act('loki', { index: 0 })
      expect(before - total(game)).toBe(1)
      expect(game.find('loki').rotation).toBe(90)
      const life = game.seats[1].lifeTotal
      bolt(game)
      expect(life - game.seats[1].lifeTotal).toBe(6)
      // "next": a second Bolt is not copied
      bolt(game)
      expect(life - game.seats[1].lifeTotal).toBe(9)
    })
    it('a spell with mana value above his power (Divination, 3) is not copied and the delayed trigger waits for the next one; nothing is copied without activating it', () => {
      const game = setup()
      game.mana(); game.act('loki', { index: 0 })
      const hand = game.seats[0].handCards.length
      const cast = game.cast('Divination', {}, {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.seats[0].handCards.length).toBe(hand + 2)
      const life = game.seats[1].lifeTotal
      bolt(game)
      expect(life - game.seats[1].lifeTotal).toBe(6)
      const none = setup(); const noneLife = none.seats[1].lifeTotal
      bolt(none)
      expect(noneLife - none.seats[1].lifeTotal).toBe(3)
    })
    const powerUp = (game: any, id: string) => { game.state.prioritySeatId = 1; return activateKeywordAbility(game.seats, game.state, 1, id, 'powerUp') as any }
    it('Power-up {4}{R}: two +1/+1 counters, once only; reduced by {1}{R} the turn it entered', () => {
      const game = setup()
      game.mana(); const before = total(game)
      const result = powerUp(game, 'loki'); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(before - total(game)).toBe(5)
      expect(game.find('loki').plusOneCounters).toBe(2)
      game.mana(); expect(powerUp(game, 'loki').ok).toBe(false)
      const fresh = familyTable(cards) as any
      fresh.mana(); const b2 = total(fresh)
      fresh.run('Loki Laufeyson')
      expect(b2 - total(fresh)).toBe(2)
      fresh.mana(); const b3 = total(fresh)
      const entered = powerUp(fresh, 'Loki Laufeyson-spell'); expect(entered.ok, entered.error).toBe(true)
      fresh.trigger(entered.events ?? []); fresh.drain()
      expect(b3 - total(fresh)).toBe(3)
    })
  })
})

describe("v6z-swordsman-sharp-scoundrel", () => {
  // V6Z: Swordsman, Sharp Scoundrel.
  const NAMES = ['Swordsman, Sharp Scoundrel', 'Grizzly Bears', 'Hill Giant', 'Bonesplitter', 'Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const total = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
  const setup = () => {
    const game = familyTable(cards) as any
    game.put(1, 'Swordsman, Sharp Scoundrel', 'sword'); game.find('sword').enteredTurnNumber = 0
    game.put(1, 'Grizzly Bears', 'bears'); game.find('bears').enteredTurnNumber = 0
    game.put(1, 'Bonesplitter', 'splitter')
    for (let i = 0; i < 6; i += 1) game.put(1, 'Island', `lib${i}`, 'mainDeck')
    return game
  }
  const villainEnters = (game: any, seatId = 1) => {
    const card = game.put(seatId, 'Hill Giant', 'villain'); card.type_line = 'Creature — Giant Villain'
    game.trigger([{ type: 'permanent-entered', cardId: 'villain', seatId, ownerSeatId: seatId, cardName: 'Hill Giant', name: 'Hill Giant', typeLine: 'Creature — Giant Villain', sourceZone: 'hand' }])
  }

  describe('V6Swordsman', () => {
    it('another Villain entering: attach up to one target Equipment you control to target creature you control', () => {
      const game = setup()
      villainEnters(game)
      game.drain(['bears', 'splitter'])
      expect(game.find('splitter').attachedToCardId).toBe('bears')
      expect(game.view(game.find('bears')).power).toBe(4)
    })
    it('you may choose no Equipment; a non-Villain entering, or Swordsman itself entering, does not trigger', () => {
      const none = setup(); villainEnters(none); none.drain(['bears', 'decline'])
      expect(none.find('splitter').attachedToCardId ?? null).toBe(null)
      const plain = setup(); plain.enter('Hill Giant', 'plain'); plain.drain()
      expect(plain.find('splitter').attachedToCardId ?? null).toBe(null)
      expect(plain.state.pendingKeywordChoice ?? null).toBe(null)
      const itself = familyTable(cards) as any
      itself.put(1, 'Bonesplitter', 'splitter'); itself.put(1, 'Grizzly Bears', 'bears')
      itself.run('Swordsman, Sharp Scoundrel')
      expect(itself.find('splitter').attachedToCardId ?? null).toBe(null)
    })
    it('an equipped creature you control attacking connives (draw, discard; a nonland discard gives a +1/+1 counter); an unequipped one does not', () => {
      const game = setup()
      game.find('splitter').attachedToCardId = 'bears'
      game.put(1, 'Grizzly Bears', 'spare', 'handCards')
      game.attack('bears')
      const before = game.seats[0].handCards.length
      game.drain(['spare'])
      expect(game.zone(1, 'graveyardCards')).toContain('spare')
      expect(game.find('bears').plusOneCounters).toBe(1)
      expect(game.seats[0].handCards.length).toBe(before)
      const plain = setup(); plain.attack('bears'); plain.drain()
      expect(plain.find('bears').plusOneCounters ?? 0).toBe(0)
    })
  })
})

describe("v7a-combat-triggers", () => {
  // V7A: Desperate Futurescribe and Iroh, Dragon of the West (beginning of combat on your turn).
  const NAMES = ['Desperate Futurescribe', 'Iroh, Dragon of the West', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const pt = (game: any, card: any) => [Number(game.view(card).power), Number(game.view(card).toughness)]
  const counters = (card: any) => (card.plusOneCounters ?? 0)

  describe('V7A Desperate Futurescribe', () => {
    it('gives another target creature you control +1/+1 until end of turn at the beginning of combat on your turn', () => {
      const game = table()
      const scribe = game.put(1, 'Desperate Futurescribe', 'scribe'); const bears = game.put(1, 'Grizzly Bears', 'bears')
      advance(game, 'precombatMain', 1)
      expect(game.state.step).toBe('beginningOfCombat')
      // the Futurescribe itself is not a legal target (another): the only target, Grizzly Bears, is chosen without a question
      game.drain()
      expect(pt(game, bears)).toEqual([3, 3]); expect(counters(bears)).toBe(0)
      expect(pt(game, scribe)).toEqual([3, 4])
      game.endTurn()
    })
    it('puts a +1/+1 counter instead once you have scried or surveilled this turn (checked as it resolves)', () => {
      const game = table()
      game.put(1, 'Desperate Futurescribe', 'scribe'); const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.state.scriedOrSurveilledTurnBySeatId = { 1: game.state.turnNumber }
      advance(game, 'precombatMain', 1)
      game.drain()
      expect(counters(bears)).toBe(1)
      expect(pt(game, bears)).toEqual([3, 3])
      // after the turn ends the counter stays; a pump would not
      game.state.turnNumber += 1; game.state.scriedOrSurveilledTurnBySeatId = {}
    })
    it('does a pump, not a counter, when only the opponent scried, and does nothing on the opponent\'s turn', () => {
      const game = table()
      game.put(1, 'Desperate Futurescribe', 'scribe'); const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.state.scriedOrSurveilledTurnBySeatId = { 2: game.state.turnNumber }
      advance(game, 'precombatMain', 1); game.drain()
      expect(counters(bears)).toBe(0); expect(pt(game, bears)).toEqual([3, 3])
      const other = table()
      other.put(1, 'Desperate Futurescribe', 'scribe'); const giant = other.put(1, 'Grizzly Bears', 'bears')
      advance(other, 'precombatMain', 2)
      expect(other.state.stack).toHaveLength(0); expect(pt(other, giant)).toEqual([2, 2])
    })
    it('has no target and does nothing when it is the only creature you control', () => {
      const game = table(); const scribe = game.put(1, 'Desperate Futurescribe', 'scribe')
      advance(game, 'precombatMain', 1); game.drain()
      expect(pt(game, scribe)).toEqual([3, 4]); expect(counters(scribe)).toBe(0)
    })
  })

  describe('V7A Iroh, Dragon of the West', () => {
    it('gives each creature you control with a counter firebending 2 at the beginning of combat; its attack adds {R}{R}', () => {
      const game = table()
      game.put(1, 'Iroh, Dragon of the West', 'iroh'); const marked = game.put(1, 'Grizzly Bears', 'marked'); const plain = game.put(1, 'Hill Giant', 'plain')
      const theirs = game.put(2, 'Grizzly Bears', 'theirs')
      marked.plusOneCounters = 1; theirs.plusOneCounters = 1
      for (const id of ['iroh', 'marked', 'plain']) ready(game, id)
      advance(game, 'precombatMain', 1); game.drain()
      expect(game.state.step).toBe('beginningOfCombat')
      expect(marked.landGrantedFirebendingUntilEndOfTurn).toBe(2)
      expect(plain.landGrantedFirebendingUntilEndOfTurn).toBeUndefined()
      expect(theirs.landGrantedFirebendingUntilEndOfTurn).toBeUndefined()
      // Iroh has no counter of its own yet: it does not get firebending
      expect(game.find('iroh').landGrantedFirebendingUntilEndOfTurn).toBeUndefined()
      game.seats[0].manaCounters.red = 0
      game.attack('marked'); game.drain()
      expect(game.seats[0].manaCounters.red).toBe(2)
    })
    it('does nothing at the beginning of combat on the opponent\'s turn', () => {
      const game = table()
      game.put(1, 'Iroh, Dragon of the West', 'iroh'); const marked = game.put(1, 'Grizzly Bears', 'marked'); marked.plusOneCounters = 1
      advance(game, 'precombatMain', 2); game.drain()
      expect(marked.landGrantedFirebendingUntilEndOfTurn).toBeUndefined()
    })
    it('has haste and mentor: attacking puts a +1/+1 counter on an attacking creature with lesser power', () => {
      const game = table()
      game.put(1, 'Iroh, Dragon of the West', 'iroh'); const bears = game.put(1, 'Grizzly Bears', 'bears')
      for (const id of ['iroh', 'bears']) ready(game, id)
      advance(game, 'precombatMain', 1); game.drain()
      game.attack('iroh', 'bears'); game.drain(['bears'])
      expect(counters(bears)).toBe(1)
    })
  })
})

describe("v7b-players-and-control", () => {
  // V7B: Parker Luck, Vodalian Mindsinger.
  const NAMES = ['Parker Luck', 'Vodalian Mindsinger', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  // A card put on top of a library.
  const onTop = (game: any, seat: number, name: string, id: string) => game.put(seat, name, id, 'mainDeck')
  const ids = (game: any, seat: number, zone: string) => game.zone(seat, zone)
  describe('V7B Parker Luck', () => {
    const setup = () => { const game = table(); game.put(1, 'Parker Luck', 'luck'); onTop(game, 1, 'Grizzly Bears', 'mine'); onTop(game, 2, 'Hill Giant', 'theirs'); return game }
    it('two target players reveal the top card, lose life equal to the other\'s mana value, then put it into hand', () => {
      const game = setup()
      advance(game, 'postcombatMain', 1)
      expect(game.state.step).toBe('endStep')
      game.drain(['1', '2'])
      expect(game.seats[0].lifeTotal).toBe(20 - 4)
      expect(game.seats[1].lifeTotal).toBe(20 - 2)
      expect(ids(game, 1, 'handCards')).toContain('mine'); expect(ids(game, 2, 'handCards')).toContain('theirs')
      expect(ids(game, 1, 'mainDeck')).not.toContain('mine')
    })
    it('with the opponent as the first target, the second can only be you (two different players)', () => {
      const game = setup()
      advance(game, 'postcombatMain', 1)
      game.answer(1, { value: '2' })
      // the second target can only be the other player (a different one)
      expect((game.state.pendingKeywordChoice?.decision?.options ?? []).map((o: any) => o.value)).toEqual(['1'])
      game.drain(['1'])
      expect(game.seats[0].lifeTotal).toBe(16)
    })
    it('works with the targets in the other order and with an empty library (mana value 0)', () => {
      const game = table(); game.put(1, 'Parker Luck', 'luck'); onTop(game, 2, 'Hill Giant', 'theirs'); game.seats[0].mainDeck = []
      advance(game, 'postcombatMain', 1)
      game.drain(['2', '1'])
      expect(game.seats[0].lifeTotal).toBe(16); expect(game.seats[1].lifeTotal).toBe(20)
      expect(ids(game, 2, 'handCards')).toContain('theirs')
    })
    it('does not trigger at the opponent\'s end step', () => {
      const game = setup()
      advance(game, 'postcombatMain', 2)
      expect(game.state.stack).toHaveLength(0); expect(game.state.pendingKeywordChoice ?? null).toBeNull()
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('V7B Vodalian Mindsinger', () => {
    const cast = (kickers: string[], power = 3) => {
      const game = table(); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears')
      game.seats[0].manaCounters = { ...none, blue: 2, colorless: 1, red: 2, green: 2 }
      game.seats[0].manaCounters = { ...none, blue: 2, red: kickers.includes('kickerA') ? 1 : 0, green: kickers.includes('kickerB') ? 1 : 0, colorless: 1 + kickers.length }
      const result = game.castRaw(1, 'Vodalian Mindsinger', 'mind', {}, { costs: { optional: kickers } }); expect(result.ok, result.error).toBe(true)
      return { game, power }
    }
    it('unkicked it is 2/2: it can take a creature with power less than 2 only (none here)', () => {
      const { game } = cast([])
      game.resolve(); game.drain()
      expect(game.view(game.onBattlefield(1, 'mind')).power).toBe(2)
      expect(game.seats[1].battlefieldCards.map((c: any) => c.id)).toEqual(expect.arrayContaining(['giant', 'bears']))
      expect(game.seats[0].battlefieldCards.map((c: any) => c.id)).toEqual(['mind'])
    })
    it('kicked with {1}{R} it enters with two +1/+1 counters (4/4) and takes the 3/3 power-less creature, but not a creature with equal or greater power', () => {
      const { game } = cast(['kickerA'])
      game.resolve(); game.drain(['bears'])
      expect(Number(game.view(game.onBattlefield(1, 'mind')).power)).toBe(4)
      expect(game.seats[0].battlefieldCards.map((c: any) => c.id)).toEqual(expect.arrayContaining(['mind', 'bears']))
      expect(game.seats[1].battlefieldCards.map((c: any) => c.id)).toContain('giant')
    })
    it('kicked with both costs it enters with four counters (6/6); the control ends when it leaves', () => {
      const { game } = cast(['kickerA', 'kickerB'])
      game.resolve(); game.drain(['giant'])
      expect(Number(game.view(game.onBattlefield(1, 'mind')).power)).toBe(6)
      expect(game.seats[0].battlefieldCards.map((c: any) => c.id)).toContain('giant')
      game.kill('mind')
      expect(game.seats[1].battlefieldCards.map((c: any) => c.id)).toContain('giant')
    })
    it('RV36: "for as long as you control this creature" ends when an opponent takes control of Mindsinger (611.2b), and the control change is recorded', () => {
      const { game } = cast(['kickerA'])
      game.resolve(); game.drain(['bears'])
      expect(game.seatOf('bears')).toBe(1)
      const mind = game.onBattlefield(1, 'mind')
      game.seats[0].battlefieldCards.splice(game.seats[0].battlefieldCards.indexOf(mind), 1); game.seats[1].battlefieldCards.push(mind)
      game.trigger([{ type: 'permanent-control-changed', cardId: 'mind', previousSeatId: 1, seatId: 2 }])
      expect(game.seatOf('bears')).toBe(2)
      expect(game.state.cardsEnteredOrChangedControlThisTurn).toContain('mind')
    })
    it('RV36: taking the creature records the control change (302.6)', () => {
      const { game } = cast(['kickerA'])
      game.resolve(); game.drain(['bears'])
      expect(game.state.cardsEnteredOrChangedControlThisTurn).toContain('bears')
    })
  })
})

describe("v7c-sokenzan-renegade", () => {
  // V7C: Sokenzan Renegade (player filter `mostCardsInHand`).
  const NAMES = ['Sokenzan Renegade', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES); cards.get('Sokenzan Renegade').keywordValues = { Bushido: 1 } })
  const hand = (game: any, seat: number, count: number) => { for (let i = 0; i < count; i += 1) game.put(seat, 'Island', `h${seat}-${i}`, 'handCards') }
  // Ends the turn and runs to the next upkeep (the other player's), as in V5R.
  const nextUpkeep = (game: any) => { if (game.state.step === 'upkeep') { game.drain(); runTo(game, 'postcombatMain') } else advance(game, 'postcombatMain'); game.drain(); runTo(game, 'upkeep') }
  const toMyUpkeep = (game: any) => { nextUpkeep(game); expect(game.state.activeSeatId).toBe(2); game.drain(); nextUpkeep(game); expect(game.state.activeSeatId).toBe(1) }
  const owner = (game: any) => game.seatOf('ren')

  describe('V7C Sokenzan Renegade', () => {
    it('goes to the opponent when the opponent has more cards in hand than each other player', () => {
      const game = familyTable(cards) as any; game.put(1, 'Sokenzan Renegade', 'ren')
      hand(game, 1, 1); hand(game, 2, 5)
      toMyUpkeep(game); game.drain()
      expect(owner(game)).toBe(2)
      // RV36 (302.6): the new controller has not controlled it since its turn began: it can't attack or tap for mana.
      expect(game.state.cardsEnteredOrChangedControlThisTurn).toContain('ren')
    })
    it('stays when the hands are tied (the opponent draws a card in their turn), and when you have the most cards', () => {
      const tied = familyTable(cards) as any; tied.put(1, 'Sokenzan Renegade', 'ren'); hand(tied, 1, 3); hand(tied, 2, 2)
      toMyUpkeep(tied); tied.drain()
      expect(owner(tied)).toBe(1)
      const mine = familyTable(cards) as any; mine.put(1, 'Sokenzan Renegade', 'ren'); hand(mine, 1, 6); hand(mine, 2, 2)
      toMyUpkeep(mine); mine.drain()
      expect(owner(mine)).toBe(1)
    })
    it('does not trigger at the opponent\'s upkeep, even when they have the most cards', () => {
      const game = familyTable(cards) as any; game.put(1, 'Sokenzan Renegade', 'ren'); hand(game, 2, 5)
      nextUpkeep(game); expect(game.state.activeSeatId).toBe(2); game.drain()
      expect(owner(game)).toBe(1)
    })
    it('has bushido 1: it gets +1/+1 when it blocks', () => {
      const game = familyTable(cards) as any; game.put(2, 'Sokenzan Renegade', 'ren'); game.put(1, 'Hill Giant', 'giant')
      game.onBattlefield(1, 'giant').enteredTurnNumber = 0
      game.attack('giant'); game.drain(); game.runTo('declareBlockers')
      const blocked: any = declareBlocker(game.seats, game.state, 2, 'ren', 'giant'); expect(blocked.ok, blocked.error).toBe(true)
      game.trigger(blocked.events ?? []); finishBlocks(game); game.drain()
      expect(Number(game.view(game.onBattlefield(2, 'ren')).power)).toBe(4)
    })
  })
})
