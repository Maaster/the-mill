// Consolidated test suite (11 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { clientCastOptions, clientCastTargets, findCastCard } from '../server/rules-casting/client-cast.mjs'
import { activateKeywordAbility, activateLandAbility, castSpell, performStateBasedActions } from '../server/rules-engine.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { sacrificePermanentForRules, destroyPermanentForRules, expireEndOfTurnEffects } from '../server/rules-state.mjs'
import { browserCast, blinkPermanentForTest } from './support/table-helpers'
import { castSpell as __imp_castSpell_1 } from '../server/rules-casting.mjs'
import { block, finishBlocks, runTo } from './support/combat-table'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'

describe("a14e-nethergoyf", () => {
  // A14E: Nethergoyf's card-type power and toughness and its escape cost with four or more card types among the exiled cards.
  const NAMES = ['Karfell Harbinger', 'Doomskar', 'Opt', 'Nethergoyf', 'Grizzly Bears', 'Island', 'Lightning Bolt', 'Ornithopter', 'Divination']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const table = () => {
    const game = familyTable(cards) as any
    game.put(1, 'Nethergoyf', 'goyf', 'graveyardCards')
    game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards'); game.put(1, 'Island', 'island', 'graveyardCards')
    game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards'); game.put(1, 'Ornithopter', 'thopter', 'graveyardCards')
    game.put(1, 'Divination', 'div', 'graveyardCards')
    return game
  }
  // The request of a client, as the table server handles it (server/client-cast.mjs).
  const request = (g: any, payload: any): any => {
    const seat = g.seats[0]; g.state.prioritySeatId = 1
    const card = findCastCard(g.seats, g.state, seat, payload.sourceZone ?? 'hand', payload.cardId)
    if (!card) return { ok: false, error: 'not found' }
    return castSpell(g.seats, g.state, 1, payload.cardId, getCardSpellDefinition(card), clientCastTargets(payload), getBattlefieldTriggeredAbilities,
      { ...clientCastOptions(payload), sourceZone: payload.sourceZone ?? 'hand' } as any)
  }
  const escape = (game: any, exiled: string[], mana: Record<string, number> = { black: 1, colorless: 2 }) => {
    game.seats[0].manaCounters = { ...none, ...mana }
    return request(game, { cardId: 'goyf', sourceZone: 'graveyard', costs: { payments: [{ cardIds: exiled }] } })
  }

  describe('A14E Nethergoyf', () => {
    it('escapes for {2}{B} and other graveyard cards with four or more card types among them (client request)', () => {
      const game = table()
      expect(escape(game, ['bears', 'island', 'bolt']).ok).toBe(false)
      expect(escape(game, ['thopter', 'island', 'bolt'], { black: 1, colorless: 1 }).ok).toBe(false)
      expect(escape(game, ['thopter', 'island', 'bolt', 'goyf']).ok).toBe(false)
      const cast = escape(game, ['thopter', 'island', 'bolt'])
      expect(cast.ok, cast.error).toBe(true)
      expect(game.zone(1, 'exileCards').sort()).toEqual(['bolt', 'island', 'thopter'])
      game.drain()
      // Left in the graveyard: Grizzly Bears and Divination: two card types, 2/3.
      expect(game.view(game.find('goyf'))).toMatchObject({ power: 2, toughness: 3 })
    })
    it('its power is the number of card types in your graveyard, its toughness that plus 1 (not an opponent\'s graveyard)', () => {
      const game = table()
      game.seats[0].graveyardCards = game.seats[0].graveyardCards.filter((card: any) => card.id !== 'goyf')
      game.put(1, 'Nethergoyf', 'onfield')
      expect(game.view(game.find('onfield'))).toMatchObject({ power: 5, toughness: 6 })
      game.seats[0].graveyardCards = []
      game.put(2, 'Lightning Bolt', 'theirs', 'graveyardCards')
      expect(game.view(game.find('onfield'))).toMatchObject({ power: 0, toughness: 1 })
    })
  })

  describe('A14E Karfell Harbinger', () => {
    const harbingers = (count: number) => {
      const game = familyTable(cards) as any
      for (let index = 0; index < count; index += 1) game.put(1, 'Karfell Harbinger', `k${index}`)
      game.seats[0].manaCounters = { ...none }
      for (let index = 0; index < count; index += 1) {
        const tapped: any = activateLandAbility(game.seats, game.state, 1, `k${index}`, 0)
        expect(tapped.ok, tapped.error).toBe(true)
      }
      return game
    }
    it('its {U} pays for foretelling a card from your hand (two Harbingers: the {2})', () => {
      const game = harbingers(2)
      game.put(1, 'Doomskar', 'doomskar', 'handCards')
      const foretold: any = activateKeywordAbility(game.seats, game.state, 1, 'doomskar', 'foretell', undefined, getBattlefieldTriggeredAbilities)
      expect(foretold.ok, foretold.error).toBe(true)
      expect(game.zone(1, 'exileCards')).toContain('doomskar')
    })
    it('and instant or sorcery spells, not a creature spell', () => {
      const game = harbingers(1)
      game.put(1, 'Grizzly Bears', 'bears', 'handCards'); game.put(1, 'Opt', 'opt', 'handCards')
      game.seats[0].manaCounters.green = 1
      expect(castSpell(game.seats, game.state, 1, 'bears', getCardSpellDefinition(game.seats[0].handCards[0]), {}, getBattlefieldTriggeredAbilities, {} as any).ok).toBe(false)
      game.seats[0].manaCounters.green = 0
      const opt: any = castSpell(game.seats, game.state, 1, 'opt', getCardSpellDefinition(game.seats[0].handCards.find((card: any) => card.id === 'opt')), {}, getBattlefieldTriggeredAbilities, {} as any)
      expect(opt.ok, opt.error).toBe(true)
    })
  })
})

describe("a15a-cost-reductions", () => {
  const NAMES = ['Power Artifact', 'Basalt Monolith', 'Grim Monolith', 'Grizzly Bears', 'Sol Ring', 'Soul Partition', 'Hill Giant', 'Forest', 'Demilich', 'Shock', 'Divination', 'Opt', 'Island', 'Korvold, Gleeful Glutton', 'Ornithopter', 'Glorious Anthem', 'Swamp', 'Raft Security Officer', 'Colossal Dreadmaw']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const pool = (game: any, seatId = 1) => Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
  // Activate an ability and return the mana it cost.
  const paid = (game: any, cardId: string, index: number, seatId = 1) => {
    refreshBattlefieldRuleEffects(game.seats, game.state)
    game.mana()
    const before = pool(game, seatId)
    const result = game.activate(cardId, { index, seatId })
    expect(result.ok, result.error).toBe(true)
    game.drain()
    return before - pool(game, seatId)
  }

  describe('A15A Power Artifact', () => {
    it('is cast on an artifact only, and its enchanted artifact (only) has its activated abilities cost {2} less, to at least one mana', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Basalt Monolith', 'basalt')
      game.put(1, 'Grim Monolith', 'grim')
      game.put(1, 'Grizzly Bears', 'bears')
      game.find('basalt').rotation = 90
      game.find('grim').rotation = 90
      expect(game.cast('Power Artifact', { targetCardId: 'bears' }).ok).toBe(false)
      game.mana()
      const before = pool(game)
      const cast = game.cast('Power Artifact', { targetCardId: 'basalt' })
      expect(cast.ok, cast.error).toBe(true)
      expect(before - pool(game)).toBe(2) // {U}{U}
      game.drain()
      expect(game.seats[0].battlefieldCards.find((c: any) => c.name === 'Power Artifact').attachedToCardId).toBe('basalt')
      // Basalt Monolith's "{3}: Untap" costs {1}; Grim Monolith (not enchanted) still costs {4}.
      expect(paid(game, 'basalt', 1)).toBe(1)
      expect(game.find('basalt').rotation ?? 0).toBe(0)
      expect(paid(game, 'grim', 1)).toBe(4)
    })

    it("reduces the enchanted artifact's abilities for its controller even when the Aura is an opponent's, never below one mana", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grim Monolith', 'grim')
      game.find('grim').rotation = 90
      const aura = game.put(2, 'Power Artifact', 'pa')
      aura.attachedToCardId = 'grim'
      expect(paid(game, 'grim', 1)).toBe(2) // {4} -> {2}
      // A second Power Artifact: {4} - 4 would be {0}, but the effect can't go below one mana.
      game.find('grim').rotation = 90
      const second = game.put(1, 'Power Artifact', 'pa2')
      second.attachedToCardId = 'grim'
      expect(paid(game, 'grim', 1)).toBe(1)
    })
  })

  describe('A15A Soul Partition', () => {
    const castFromExile = (game: any, seatId: number, cardId: string) => {
      game.mana()
      const before = pool(game, seatId)
      const result = browserCast(game, seatId, cardId, 'landImpulse')
      return { ...result, paid: before - pool(game, seatId) }
    }
    it("({1}{W}) exiles an opponent's nonland permanent; its owner may play it while it stays exiled, for {2} more", () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Forest', 'forest')
      expect(game.cast('Soul Partition', { targetCardId: 'forest' }).ok).toBe(false)
      game.mana()
      const before = pool(game)
      game.put(1, 'Soul Partition', 'partition', 'handCards')
      const cast = browserCast(game, 1, 'partition', 'hand', { targetCardId: 'bears' })
      expect(cast.ok, cast.error).toBe(true)
      expect(before - pool(game)).toBe(2)
      game.drain()
      expect(game.zone(2, 'exileCards')).toContain('bears')
      // Not by its exiler.
      expect(castFromExile(game, 1, 'bears').ok).toBe(false)
      game.state.activeSeatId = 2
      const back = castFromExile(game, 2, 'bears')
      expect(back.ok, back.error).toBe(true)
      expect(back.paid).toBe(4) // {1}{G} + {2}
      game.drain()
      expect(game.seatOf('bears')).toBe(2)
    })

    it('on your own permanent: you may play it back for its mana cost only', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'giant')
      game.run('Soul Partition', { targetCardId: 'giant' })
      expect(game.zone(1, 'exileCards')).toContain('giant')
      const back = castFromExile(game, 1, 'giant')
      expect(back.ok, back.error).toBe(true)
      expect(back.paid).toBe(4) // {3}{R}
    })
  })

  describe('A15A Demilich', () => {
    const blue = (game: any) => game.seats[0].manaCounters.blue
    it('costs {U} less for each instant and sorcery spell you cast this turn (two: {U}{U}); a creature spell does not count', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Shock', { targetSeatId: 2 })
      game.run('Opt')
      game.mana()
      game.seats[0].manaCounters = { white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 0 }
      game.put(1, 'Demilich', 'demi', 'handCards')
      const cast = browserCast(game, 1, 'demi', 'hand')
      expect(cast.ok, cast.error).toBe(true)
      expect(blue(game)).toBe(0)
      const fresh = familyTable(cards) as any
      fresh.run('Shock', { targetSeatId: 2 })
      fresh.mana()
      fresh.seats[0].manaCounters = { white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 9 }
      fresh.put(1, 'Demilich', 'demi', 'handCards')
      expect(browserCast(fresh, 1, 'demi', 'hand').ok).toBe(false) // {U}{U}{U} needed
    })

    it('attacks: exiles up to one target instant or sorcery card from your graveyard and you may cast a copy of it', () => {
      const game = familyTable(cards) as any
      for (let n = 0; n < 4; n += 1) game.put(1, 'Island', `deck-${n}`, 'mainDeck')
      game.put(1, 'Demilich', 'demi')
      game.put(1, 'Divination', 'div', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'gy-bears', 'graveyardCards')
      const hand = game.zone(1, 'handCards').length
      game.attack('demi')
      game.answer(1, { values: ['div'], cardIds: ['div'] })
      game.resolve()
      expect(game.zone(1, 'exileCards')).toContain('div')
      const offer = game.choice()
      expect(offer?.decision?.type).toBe('castOffer')
      expect(offer.decision.options[0].copy).toBe(true)
      game.mana()
      const copy = browserCast(game, 1, offer.decision.options[0].id, 'effect')
      expect(copy.ok, copy.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'handCards').length).toBe(hand + 2)
      expect(game.zone(1, 'graveyardCards')).toContain('gy-bears')
    })

    it('casts from your graveyard by exiling four instant and/or sorcery cards (not three, not a creature card)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Demilich', 'demi', 'graveyardCards')
      for (const [name, id] of [['Shock', 's1'], ['Opt', 's2'], ['Divination', 's3'], ['Shock', 's4']]) game.put(1, name, id, 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'gy-bears', 'graveyardCards')
      expect(browserCast(game, 1, 'demi', 'graveyard', { costs: { payments: [{ cardIds: ['s1', 's2', 's3', 'gy-bears'] }] } }).ok).toBe(false)
      expect(browserCast(game, 1, 'demi', 'graveyard', { costs: { payments: [{ cardIds: ['s1', 's2', 's3'] }] } }).ok).toBe(false)
      game.mana()
      const cast = browserCast(game, 1, 'demi', 'graveyard', { costs: { payments: [{ cardIds: ['s1', 's2', 's3', 's4'] }] } })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.seatOf('demi')).toBe(1)
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['s1', 's2', 's3', 's4']))
      expect(game.zone(1, 'graveyardCards')).toContain('gy-bears')
    })
  })

  describe('A15A Korvold, Gleeful Glutton', () => {
    const sacrifice = (game: any, id: string) => {
      const moved: any = sacrificePermanentForRules(game.seats, game.state, id)
      game.trigger([moved.event].filter(Boolean))
      game.drain()
    }
    const castPaid = (game: any) => {
      game.put(1, 'Korvold, Gleeful Glutton', 'korvold', 'handCards')
      game.mana()
      const before = pool(game)
      const cast = browserCast(game, 1, 'korvold', 'hand')
      return { ...cast, paid: before - pool(game) }
    }
    it('costs {1} less for each card type among permanents you sacrificed this turn (an artifact creature and a land: 3), across a step change', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ornithopter', 'thopter')
      game.put(1, 'Forest', 'forest')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Glorious Anthem', 'their-anthem')
      sacrifice(game, 'thopter')
      sacrifice(game, 'forest')
      sacrifice(game, 'bears') // Creature again: no new type
      sacrifice(game, 'giant')
      game.step('precombatMain')
      game.step('endOfCombat')
      expect(game.state.step).toBe('postcombatMain')
      const cast = castPaid(game)
      expect(cast.ok, cast.error).toBe(true)
      expect(cast.paid).toBe(5)
    })
    it("an opponent's sacrifice doesn't count; none sacrificed: full {5}{B}{R}{G}", () => {
      const game = familyTable(cards) as any
      game.put(2, 'Ornithopter', 'their-thopter')
      sacrifice(game, 'their-thopter')
      const cast = castPaid(game)
      expect(cast.ok, cast.error).toBe(true)
      expect(cast.paid).toBe(8)
    })
    it('combat damage to a player: X +1/+1 counters and X cards, X the permanent types among cards in your graveyard (not instant or sorcery)', () => {
      const game = familyTable(cards) as any
      for (let n = 0; n < 6; n += 1) game.put(1, 'Island', `deck-${n}`, 'mainDeck')
      game.put(1, 'Korvold, Gleeful Glutton', 'korvold')
      game.put(1, 'Ornithopter', 'gy-thopter', 'graveyardCards') // Artifact Creature
      game.put(1, 'Swamp', 'gy-swamp', 'graveyardCards') // Land
      game.put(1, 'Shock', 'gy-shock', 'graveyardCards') // Instant: not a permanent type
      game.put(2, 'Glorious Anthem', 'their-gy-anthem', 'graveyardCards') // not yours
      const hand = game.zone(1, 'handCards').length
      game.attack('korvold')
      game.drain()
      game.dealCombatDamage()
      game.drain()
      expect(game.find('korvold').plusOneCounters ?? game.find('korvold').counters?.['+1/+1']).toBe(3)
      expect(game.zone(1, 'handCards').length).toBe(hand + 3)
    })
  })

  describe('A15A Raft Security Officer', () => {
    const tapPaid = (game: any, targetCardId: string) => {
      refreshBattlefieldRuleEffects(game.seats, game.state)
      game.mana()
      const before = pool(game)
      const result = game.activate('raft', { targetCardId })
      expect(result.ok, result.error).toBe(true)
      game.drain()
      return before - pool(game)
    }
    it('{2}, {T}: tap target creature; {1} less if it targets a creature with power 3 or less (Hill Giant 3: {1}; Dreadmaw 6: {2})', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Raft Security Officer', 'raft')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Colossal Dreadmaw', 'dreadmaw')
      expect(tapPaid(game, 'giant')).toBe(1)
      expect(game.find('giant').rotation).toBe(90)
      expect(game.find('raft').rotation).toBe(90)
      game.find('raft').rotation = 0
      expect(tapPaid(game, 'dreadmaw')).toBe(2)
      expect(game.find('dreadmaw').rotation).toBe(90)
    })
    it('a pumped Hill Giant (power 4) costs the full {2}', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Raft Security Officer', 'raft')
      game.put(2, 'Hill Giant', 'giant').plusOneCounters = 1
      expect(tapPaid(game, 'giant')).toBe(2)
    })
  })
})

describe("a15b-saddle", () => {
  const NAMES = ['Fortune, Loyal Steed', 'Calamity, Galloping Inferno', 'Isamaru, Hound of Konda', 'The Gitrog, Ravenous Ride', 'Grizzly Bears', 'Hill Giant', 'Forest', 'Island', 'Plains']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const card of cards.values()) {
      const saddle = /^Saddle (\d+)/m.exec(card.oracle_text ?? '')
      if (saddle) card.keywordValues = { Saddle: Number(saddle[1]) }
    }
  })

  const table = () => {
    const game = familyTable(cards) as any
    game.state.step = 'precombatMain'
    const saddle = (mount: string, ...riders: string[]) => {
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const result: any = activateKeywordAbility(game.seats, game.state, 1, mount, 'saddle', undefined, getBattlefieldTriggeredAbilities as any, riders)
      expect(result.ok, result.error).toBe(true)
      game.drain()
    }
    return { ...game, saddle, exits: (id: string) => game.find(id)?.battlefieldExits ?? 0 }
  }

  describe('A15B Fortune, Loyal Steed', () => {
    it('enters: scry 2 (cast for {2}{W})', () => {
      const game = table()
      game.put(1, 'Forest', 'top-1', 'mainDeck'); game.put(1, 'Island', 'top-2', 'mainDeck')
      game.mana()
      const before = Object.values(game.seats[0].manaCounters).reduce((s: number, n: any) => s + n, 0) as number
      const cast = game.cast('Fortune, Loyal Steed')
      expect(cast.ok, cast.error).toBe(true)
      expect(before - (Object.values(game.seats[0].manaCounters).reduce((s: number, n: any) => s + n, 0) as number)).toBe(3)
      game.trigger(cast.events ?? [])
      game.drain()
      game.trigger([])
      expect(game.zone(1, 'battlefieldCards')).toContain('Fortune, Loyal Steed-spell')
    })

    it('attacking while saddled: at end of combat (not before) it and the chosen saddler are exiled and returned as new objects', () => {
      const game = table()
      game.put(1, 'Fortune, Loyal Steed', 'fortune')
      game.put(1, 'Grizzly Bears', 'rider')
      game.put(1, 'Hill Giant', 'other')
      game.saddle('fortune', 'rider')
      game.attack('fortune')
      game.drain()
      expect(game.exits('fortune')).toBe(0)
      game.runTo('endCombat')
      game.drain([['rider']])
      expect(game.exits('fortune')).toBe(1)
      expect(game.exits('rider')).toBe(1)
      expect(game.exits('other')).toBe(0)
      expect(game.seatOf('rider')).toBe(1)
    })

    it('may choose no saddler, can choose only a creature that saddled it, and does nothing unsaddled', () => {
      const game = table()
      game.put(1, 'Fortune, Loyal Steed', 'fortune')
      game.put(1, 'Grizzly Bears', 'rider')
      game.put(1, 'Hill Giant', 'other')
      game.saddle('fortune', 'rider')
      game.attack('fortune')
      game.drain()
      game.runTo('endCombat')
      if (!game.choice()) game.resolve()
      const options = game.offered()
      expect(options).toContain('rider')
      expect(options).not.toContain('other')
      game.drain([[]])
      expect(game.exits('fortune')).toBe(1)
      expect(game.exits('rider')).toBe(0)

      const plain = table()
      plain.put(1, 'Fortune, Loyal Steed', 'fortune')
      plain.attack('fortune')
      plain.drain()
      plain.runTo('endCombat')
      plain.drain()
      expect(plain.exits('fortune')).toBe(0)
    })

    it('400.7: a Fortune flickered before end of combat is a new object and stays; the saddler is still exiled and returned', () => {
      const game = table()
      game.put(1, 'Fortune, Loyal Steed', 'fortune')
      game.put(1, 'Grizzly Bears', 'rider')
      game.saddle('fortune', 'rider')
      game.attack('fortune')
      game.drain()
      blinkPermanentForTest(game, 'fortune')
      game.drain()
      expect(game.exits('fortune')).toBe(1)
      game.runTo('endCombat')
      game.drain([['rider']])
      expect(game.exits('fortune')).toBe(1)
    })
  })

  describe('A15B Calamity, Galloping Inferno', () => {
    it('saddled: twice, a tapped attacking token copy of a chosen nonlegendary saddler (the same one may be chosen again), sacrificed at the next end step', () => {
      const game = table()
      game.put(1, 'Calamity, Galloping Inferno', 'calamity')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Isamaru, Hound of Konda', 'isamaru')
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Grizzly Bears', 'bears2')
      game.saddle('calamity', 'bears', 'bears2', 'isamaru')
      game.attack('calamity')
      if (!game.choice()) game.resolve()
      expect(game.offered()).toContain('bears')
      expect(game.offered()).not.toContain('isamaru') // legendary
      expect(game.offered()).not.toContain('giant') // didn't saddle it
      game.drain([['bears'], ['bears']])
      const copies = game.tokens(1, 'Grizzly Bears')
      expect(copies).toHaveLength(2)
      expect(copies.every((copy: any) => copy.copiedFromCardId === undefined || copy.copiedFromCardId === 'bears')).toBe(true)
      for (const copy of copies) {
        expect(copy.rotation).toBe(90)
        expect(game.state.attackers.some((entry: any) => (entry.cardId ?? entry) === copy.id)).toBe(true)
      }
      game.runTo('endStep')
      game.drain()
      expect(game.tokens(1, 'Grizzly Bears')).toHaveLength(0)
    })

    it('does nothing when it attacks unsaddled, and has haste (cast for {4}{R}{R})', () => {
      const game = table()
      game.put(1, 'Calamity, Galloping Inferno', 'calamity')
      game.put(1, 'Grizzly Bears', 'bears')
      game.attack('calamity')
      expect(game.state.stack.filter((item: any) => item.sourceCardId === 'calamity')).toHaveLength(0)
      expect(game.view(game.find('calamity')).keywords.map((k: string) => k.toLowerCase())).toContain('haste')
      const pool = () => Object.values(game.seats[0].manaCounters).reduce((s: number, n: any) => s + n, 0) as number
      const fresh = table()
      fresh.mana()
      const before = Object.values(fresh.seats[0].manaCounters).reduce((s: number, n: any) => s + n, 0) as number
      expect(fresh.cast('Calamity, Galloping Inferno').ok).toBe(true)
      expect(before - (Object.values(fresh.seats[0].manaCounters).reduce((s: number, n: any) => s + n, 0) as number)).toBe(6)
      void pool
    })
  })

  describe('A15B The Gitrog, Ravenous Ride', () => {
    it('combat damage: sacrifice a creature that saddled it (power 3): draw three, then up to three lands from hand onto the battlefield tapped', () => {
      const game = table()
      for (let n = 0; n < 4; n += 1) game.put(1, 'Island', `deck-${n}`, 'mainDeck')
      game.put(1, 'Forest', 'hand-forest', 'handCards')
      game.put(1, 'The Gitrog, Ravenous Ride', 'gitrog')
      game.put(1, 'Hill Giant', 'rider')
      game.put(1, 'Grizzly Bears', 'other')
      game.saddle('gitrog', 'rider')
      game.attack('gitrog')
      game.drain()
      game.dealCombatDamage()
      game.resolve()
      expect(game.offered()).toContain('rider')
      expect(game.offered()).not.toContain('other')
      game.answer(1, { values: ['rider'], cardIds: ['rider'] })
      expect(game.zone(1, 'graveyardCards')).toContain('rider')
      expect(game.zone(1, 'handCards')).toHaveLength(4)
      expect(game.choice()?.decision?.max).toBe(3)
      game.answer(1, { values: ['hand-forest', 'deck-3', 'deck-2'], cardIds: ['hand-forest', 'deck-3', 'deck-2'] })
      game.drain()
      for (const id of ['hand-forest', 'deck-3', 'deck-2']) expect(game.find(id)?.rotation).toBe(90)
      expect(game.zone(1, 'handCards')).toHaveLength(1)
    })
    it('declined: nothing is sacrificed or drawn', () => {
      const game = table()
      game.put(1, 'The Gitrog, Ravenous Ride', 'gitrog')
      game.put(1, 'Hill Giant', 'rider')
      game.saddle('gitrog', 'rider')
      game.attack('gitrog')
      game.drain()
      game.dealCombatDamage()
      game.drain([[]])
      expect(game.seatOf('rider')).toBe(1)
      expect(game.zone(1, 'handCards')).toHaveLength(0)
    })
  })
})

describe("a15c-dying-look-back", () => {
  const NAMES = ['Xira, the Golden Sting', 'Grizzly Bears', 'Hill Giant', 'Forest', 'Island', 'Tangled Colony', 'Shock', 'Lightning Bolt', 'Spiny Starfish', 'Jason Bright, Glowing Prophet', 'Walking Corpse']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => {
    const game = familyTable(cards) as any
    for (let n = 0; n < 5; n += 1) game.put(1, 'Forest', `deck-${n}`, 'mainDeck')
    return game
  }
  const eggs = (game: any, id: string) => game.find(id)?.eggCounters ?? 0

  describe('A15C Xira, the Golden Sting', () => {
    it('attacks: an egg counter on another target creature; when it dies with it, draw a card and create a 1/1 flying Insect', () => {
      const game = table()
      game.put(1, 'Xira, the Golden Sting', 'xira')
      game.put(2, 'Grizzly Bears', 'bears')
      game.attack('xira')
      game.drain(['bears'])
      expect(eggs(game, 'bears')).toBe(1)
      const hand = game.zone(1, 'handCards').length
      game.kill('bears')
      game.drain()
      expect(game.zone(1, 'handCards').length).toBe(hand + 1)
      const insects = game.tokens(1, 'Insect')
      expect(insects).toHaveLength(1)
      expect(game.view(insects[0]).keywords).toContain('Flying')
      expect(game.view(insects[0]).power).toBe(1)
    })

    it('not a creature with an egg counter or itself; no draw if the counter was removed or the creature came back as a new object (400.7)', () => {
      const game = table()
      game.put(1, 'Xira, the Golden Sting', 'xira')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.find('giant').eggCounters = 1
      game.attack('xira')
      const item = game.state.stack.find((entry: any) => entry.sourceCardId === 'xira')
      expect(item).toBeTruthy()
      expect(game.offered().length === 0 ? true : !game.offered().includes('giant')).toBe(true)
      game.drain(['bears'])
      expect(eggs(game, 'bears')).toBe(1)
      game.find('bears').eggCounters = 0
      const hand = game.zone(1, 'handCards').length
      game.kill('bears')
      game.drain()
      expect(game.zone(1, 'handCards').length).toBe(hand)
      expect(game.tokens(1, 'Insect')).toHaveLength(0)

      const flick = table()
      flick.put(1, 'Xira, the Golden Sting', 'xira')
      flick.put(2, 'Grizzly Bears', 'bears')
      flick.attack('xira')
      flick.drain(['bears'])
      blinkPermanentForTest(flick, 'bears')
      flick.drain()
      flick.find('bears').eggCounters = 1 // another object with its own egg counter
      flick.kill('bears')
      flick.drain()
      expect(flick.tokens(1, 'Insect')).toHaveLength(0)
    })

    it('cannot target a creature that already has an egg counter', () => {
      const game = table()
      game.put(1, 'Xira, the Golden Sting', 'xira')
      game.put(2, 'Hill Giant', 'giant')
      game.find('giant').eggCounters = 1
      game.attack('xira')
      game.drain()
      expect(game.find('giant').eggCounters).toBe(1)
    })
  })

  describe('A15C Tangled Colony', () => {
    it("dies to Lightning Bolt: three 1/1 black Rats that can't block", () => {
      const game = table()
      game.put(1, 'Tangled Colony', 'colony')
      game.run('Lightning Bolt', { targetCardId: 'colony' })
      game.drain()
      const rats = game.tokens(1, 'Rat')
      expect(rats).toHaveLength(3)
      expect(game.view(rats[0]).keywords).toContain("Can't block")
      expect(game.view(rats[0]).colors).toEqual(['B'])
    })
    it('counts all damage this turn (2, survives with a counter, then destroyed: two Rats); none dealt: none', () => {
      const game = table()
      game.put(1, 'Tangled Colony', 'colony').plusOneCounters = 1
      game.run('Shock', { targetCardId: 'colony' })
      expect(game.seatOf('colony')).toBe(1)
      game.kill('colony')
      game.drain()
      expect(game.tokens(1, 'Rat')).toHaveLength(2)
      const clean = table()
      clean.put(1, 'Tangled Colony', 'colony')
      clean.kill('colony')
      clean.drain()
      expect(clean.tokens(1, 'Rat')).toHaveLength(0)
    })
    it('400.7: damage dealt before it left and came back is not dealt to it', () => {
      const game = table()
      game.put(1, 'Tangled Colony', 'colony').plusOneCounters = 1
      game.run('Shock', { targetCardId: 'colony' })
      blinkPermanentForTest(game, 'colony')
      game.drain()
      game.kill('colony')
      game.drain()
      expect(game.tokens(1, 'Rat')).toHaveLength(0)
    })
    it("can't block", () => {
      const game = table()
      game.put(2, 'Tangled Colony', 'colony')
      expect(game.view(game.find('colony')).keywords).toContain("Can't block")
    })
  })

  describe('A15C Spiny Starfish', () => {
    const regenerate = (game: any) => {
      game.mana()
      const before = game.seats[0].manaCounters.blue
      game.act('starfish')
      expect(before - game.seats[0].manaCounters.blue).toBe(1)
    }
    it('{U}: regenerate; at the beginning of each end step, a 0/1 blue Starfish for each time it regenerated this turn (twice: two)', () => {
      const game = table()
      game.put(1, 'Spiny Starfish', 'starfish')
      regenerate(game); game.kill('starfish')
      regenerate(game); game.kill('starfish')
      expect(game.seatOf('starfish')).toBe(1)
      game.runTo('endStep')
      game.drain()
      const tokens = game.tokens(1, 'Starfish')
      expect(tokens).toHaveLength(2)
      expect(game.view(tokens[0]).toughness).toBe(1)
      expect(game.view(tokens[0]).colors).toEqual(['U'])
    })
    it("on an opponent's turn too; a shield never used makes none; a flickered starfish is a new object", () => {
      const game = table()
      game.put(1, 'Spiny Starfish', 'starfish')
      regenerate(game)
      game.runTo('endStep')
      game.drain()
      expect(game.tokens(1, 'Starfish')).toHaveLength(0)

      const theirs = table()
      theirs.put(1, 'Spiny Starfish', 'starfish')
      theirs.state.activeSeatId = 2
      regenerate(theirs); theirs.kill('starfish')
      theirs.step('postcombatMain', 2)
      theirs.drain()
      expect(theirs.tokens(1, 'Starfish')).toHaveLength(1)

      const flick = table()
      flick.put(1, 'Spiny Starfish', 'starfish')
      regenerate(flick); flick.kill('starfish')
      blinkPermanentForTest(flick, 'starfish')
      flick.drain()
      flick.runTo('endStep')
      flick.drain()
      expect(flick.tokens(1, 'Starfish')).toHaveLength(0)
    })
  })

  describe('A15C Jason Bright, Glowing Prophet', () => {
    it('{2}, sacrifice a creature: a +1/+1 counter and flying; that Zombie then dies with power 3 (base 2): draw a card', () => {
      const game = table()
      game.put(1, 'Jason Bright, Glowing Prophet', 'jason')
      game.put(1, 'Walking Corpse', 'corpse')
      game.put(1, 'Grizzly Bears', 'fodder')
      game.mana()
      const before = Object.values(game.seats[0].manaCounters).reduce((s: number, n: any) => s + n, 0) as number
      game.act('jason', { targetCardId: 'corpse', costPayments: [{ cardIds: ['fodder'] }] })
      expect(before - (Object.values(game.seats[0].manaCounters).reduce((s: number, n: any) => s + n, 0) as number)).toBe(2)
      expect(game.zone(1, 'graveyardCards')).toContain('fodder')
      expect(game.find('corpse').plusOneCounters).toBe(1)
      expect(game.view(game.find('corpse')).keywords).toContain('Flying')
      const hand = game.zone(1, 'handCards').length
      game.kill('corpse')
      game.drain()
      expect(game.zone(1, 'handCards').length).toBe(hand + 1)
    })
    it('no draw for a Zombie at its base power, a non-Zombie with a counter, or an opponent\'s Zombie', () => {
      const game = table()
      game.put(1, 'Jason Bright, Glowing Prophet', 'jason')
      game.put(1, 'Walking Corpse', 'corpse')
      game.put(1, 'Grizzly Bears', 'bears').plusOneCounters = 1
      game.put(2, 'Walking Corpse', 'their-corpse').plusOneCounters = 1
      const hand = game.zone(1, 'handCards').length
      for (const id of ['corpse', 'bears', 'their-corpse']) { game.kill(id); game.drain() }
      expect(game.zone(1, 'handCards').length).toBe(hand)
    })
  })
})

describe("a15d-life-costs", () => {
  const castSpell = __imp_castSpell_1
  const NAMES = ['Inside Information', "Xander's Pact", 'Grizzly Bears', 'Hill Giant', 'Forest', 'Lightning Bolt', 'Craw Wurm', 'Bismuth Mindrender']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const pool = (game: any, seatId = 1) => Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
  const exiled = (game: any) => game.seats.flatMap((seat: any) => seat.exileCards).filter((card: any) => card.landImpulsePermission?.controllerSeatId === 1)
  const castExiled = (game: any, cardId: string, targets: any = {}) => {
    const card = game.seats.flatMap((seat: any) => seat.exileCards).find((item: any) => item.id === cardId)
    game.mana()
    const before = pool(game)
    const result: any = (castSpell as any)(game.seats, game.state, 1, cardId, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
    return { ...result, paid: before - pool(game) }
  }

  describe('A15D Inside Information', () => {
    it('X=3 ({3}{B}{B}): exiles the top three of target opponent\'s library; a spell among them costs life equal to its mana value, not mana', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Forest', 'their-forest', 'mainDeck')
      game.put(2, 'Grizzly Bears', 'their-bears', 'mainDeck')
      game.put(2, 'Craw Wurm', 'their-wurm', 'mainDeck')
      game.mana()
      const before = pool(game)
      const cast = game.cast('Inside Information', { targetSeatId: 2 }, { xValue: 3 })
      expect(cast.ok, cast.error).toBe(true)
      expect(before - pool(game)).toBe(5)
      game.drain()
      expect(exiled(game).map((card: any) => card.id).sort()).toEqual(['their-bears', 'their-forest', 'their-wurm'])
      const bears = castExiled(game, 'their-bears')
      expect(bears.ok, bears.error).toBe(true)
      expect(bears.paid).toBe(0)
      expect(game.seats[0].lifeTotal).toBe(18)
      game.drain()
      expect(game.seatOf('their-bears')).toBe(1)
      const wurm = castExiled(game, 'their-wurm')
      expect(wurm.ok, wurm.error).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(12)
    })

    it('targets an opponent only, and not enough life means no cast', () => {
      const game = familyTable(cards) as any
      expect(game.cast('Inside Information', { targetSeatId: 1 }, { xValue: 1 }).ok).toBe(false)
      game.put(2, 'Craw Wurm', 'their-wurm', 'mainDeck')
      game.run('Inside Information', { targetSeatId: 2 }, { xValue: 1 })
      game.seats[0].lifeTotal = 5
      expect(castExiled(game, 'their-wurm').ok).toBe(false)
      expect(game.seats[0].lifeTotal).toBe(5)
    })
  })

  describe("A15D Xander's Pact", () => {
    it('each opponent exiles their top card; you may cast it this turn for life equal to its mana value; the permission ends with the turn', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'their-giant', 'mainDeck')
      game.mana()
      const before = pool(game)
      const cast = game.cast("Xander's Pact")
      expect(cast.ok, cast.error).toBe(true)
      expect(before - pool(game)).toBe(6)
      game.drain()
      expect(exiled(game).map((card: any) => card.id)).toEqual(['their-giant'])
      const giant = castExiled(game, 'their-giant')
      expect(giant.ok, giant.error).toBe(true)
      expect(giant.paid).toBe(0)
      expect(game.seats[0].lifeTotal).toBe(16)

      const later = familyTable(cards) as any
      later.put(2, 'Hill Giant', 'their-giant', 'mainDeck')
      later.run("Xander's Pact")
      later.endTurn()
      expect(castExiled(later, 'their-giant').ok).toBe(false)
    })

    it('a land exiled this way cannot be played (cast spells only); casualty 2 copies it: two of the opponent\'s cards exiled', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Forest', 'their-forest', 'mainDeck')
      game.run("Xander's Pact")
      expect(exiled(game)[0].landImpulsePermission.kind).toBe('castNonland')

      const casualty = familyTable(cards) as any
      casualty.put(2, 'Hill Giant', 'their-giant', 'mainDeck')
      casualty.put(2, 'Grizzly Bears', 'their-bears', 'mainDeck')
      casualty.put(1, 'Grizzly Bears', 'fodder')
      const result = casualty.cast("Xander's Pact", {}, { casualtySacrificeCardId: 'fodder' })
      expect(result.ok, result.error).toBe(true)
      casualty.trigger(result.events ?? [])
      casualty.drain()
      expect(casualty.zone(1, 'graveyardCards')).toContain('fodder')
      expect(exiled(casualty).map((card: any) => card.id).sort()).toEqual(['their-bears', 'their-giant'])
    })
  })

  describe('A15D browser requests (askTargetGroups through server/client-cast.mjs)', () => {
    it('Inside Information with X and a target opponent, then an exiled spell cast for life from exile', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'their-bears', 'mainDeck')
      game.put(2, 'Hill Giant', 'their-giant', 'mainDeck')
      game.put(1, 'Inside Information', 'info', 'handCards')
      game.mana()
      const cast = browserCast(game, 1, 'info', 'hand', { xValue: 2, targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      game.mana()
      const before = pool(game)
      const played = browserCast(game, 1, 'their-giant', 'landImpulse')
      expect(played.ok, played.error).toBe(true)
      expect(pool(game)).toBe(before)
      expect(game.seats[0].lifeTotal).toBe(16)
    })
  })

  describe('A15D Bismuth Mindrender', () => {
    it("combat damage: that player exiles until a nonland card; you may cast it for life equal to its mana value", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Bismuth Mindrender', 'bismuth')
      game.put(2, 'Hill Giant', 'their-giant', 'mainDeck')
      game.put(2, 'Forest', 'their-forest', 'mainDeck') // on top
      game.attack('bismuth')
      game.drain()
      game.dealCombatDamage()
      game.resolve()
      expect(game.seats.flatMap((seat: any) => seat.exileCards).map((card: any) => card.id).sort()).toEqual(['their-forest', 'their-giant'])
      const offer = game.choice()
      expect(offer?.decision?.type).toBe('castOffer')
      expect(offer.decision.options.map((option: any) => option.id)).toEqual(['their-giant'])
      game.mana()
      const before = pool(game)
      const cast = browserCast(game, 1, 'their-giant', 'effect')
      expect(cast.ok, cast.error).toBe(true)
      expect(pool(game)).toBe(before)
      expect(game.seats[0].lifeTotal).toBe(16)
      game.drain()
      expect(game.seatOf('their-giant')).toBe(1)
    })
    it('declined: no life paid and the card stays exiled', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Bismuth Mindrender', 'bismuth')
      game.put(2, 'Grizzly Bears', 'their-bears', 'mainDeck')
      game.attack('bismuth')
      game.drain()
      game.dealCombatDamage()
      game.resolve()
      game.answer(1, { value: 'decline' })
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.seats.flatMap((seat: any) => seat.exileCards).map((card: any) => card.id)).toEqual(['their-bears'])
    })
  })
})

describe("a15e-zero-piece", () => {
  const NAMES = ['Flowstone Flood', 'Forest', 'Grizzly Bears', 'Shock', 'Astral Confrontation', 'Hill Giant', 'Island', "Lullmage's Domination", 'Flamebreak', 'Serra Angel', 'Colossal Dreadmaw', 'On Thin Ice', 'Snow-Covered Forest', 'Arcanum Wings', 'Pacifism']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    // The catalog's keyword cost (loadCommanderCardMap leaves keywordCosts out).
    cards.get('Arcanum Wings').keywordCosts = { 'Aura Swap': { generic: 2, blue: 1 } }
  })
  const pool = (game: any, seatId = 1) => Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number

  describe('A15E Flowstone Flood', () => {
    it('{3}{R}: destroys target land; with buyback (3 life and a random discard) it returns to your hand', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Forest', 'forest')
      game.put(1, 'Shock', 'held', 'handCards')
      game.put(1, 'Flowstone Flood', 'flood', 'handCards')
      game.mana()
      const before = pool(game)
      const cast = browserCast(game, 1, 'flood', 'hand', { targetCardId: 'forest', costs: { optional: ['buyback'] } })
      expect(cast.ok, cast.error).toBe(true)
      expect(before - pool(game)).toBe(4)
      expect(game.seats[0].lifeTotal).toBe(17)
      expect(game.zone(1, 'graveyardCards')).toContain('held')
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('forest')
      expect(game.zone(1, 'handCards')).toContain('flood')
    })

    it('without buyback it goes to the graveyard; not a nonland target; no buyback without a card to discard', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Forest', 'forest')
      game.put(2, 'Grizzly Bears', 'bears')
      expect(game.cast('Flowstone Flood', { targetCardId: 'bears' }).ok).toBe(false)
      const poor = familyTable(cards) as any
      poor.put(2, 'Forest', 'forest')
      poor.put(1, 'Flowstone Flood', 'flood', 'handCards')
      expect(browserCast(poor, 1, 'flood', 'hand', { targetCardId: 'forest', costs: { optional: ['buyback'] } }).ok).toBe(false)
      expect(poor.seats[0].lifeTotal).toBe(20)
      const plain = familyTable(cards) as any
      plain.put(2, 'Forest', 'forest')
      plain.run('Flowstone Flood', { targetCardId: 'forest' })
      expect(plain.zone(2, 'graveyardCards')).toContain('forest')
      expect(plain.zone(1, 'graveyardCards')).toContain('Flowstone Flood-spell')
      expect(plain.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('A15E Astral Confrontation', () => {
    const castPaid = (game: any, targetCardId: string) => {
      game.put(1, 'Astral Confrontation', 'astral', 'handCards')
      game.mana()
      const before = pool(game)
      const cast = browserCast(game, 1, 'astral', 'hand', { targetCardId })
      return { ...cast, paid: before - pool(game) }
    }
    it('exiles target creature for {4}{W}, {1} less for each opponent you are attacking (two opponents: {2}{W})', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      const plain = castPaid(game, 'giant')
      expect(plain.ok, plain.error).toBe(true)
      expect(plain.paid).toBe(5)
      game.drain()
      expect(game.zone(2, 'exileCards')).toContain('giant')

      const three = familyTable(cards) as any
      three.seats.push({ ...structuredClone(three.seats[1]), id: 3, resumeToken: 'seat-3', battlefieldCards: [], handCards: [], graveyardCards: [], exileCards: [] })
      three.put(1, 'Grizzly Bears', 'a1')
      three.put(1, 'Grizzly Bears', 'a2')
      three.put(1, 'Grizzly Bears', 'a3')
      three.put(2, 'Hill Giant', 'giant')
      three.state.step = 'declareBlockers'
      three.state.attackers = [{ cardId: 'a1', defenderSeatId: 2 }, { cardId: 'a2', defenderSeatId: 3 }, { cardId: 'a3', defenderSeatId: 3 }]
      const cheap = castPaid(three, 'giant')
      expect(cheap.ok, cheap.error).toBe(true)
      expect(cheap.paid).toBe(3)
    })
    it("an opponent's attack does not reduce it; not a noncreature target", () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'their-bears')
      game.put(2, 'Forest', 'forest')
      game.state.step = 'declareBlockers'
      game.state.attackers = [{ cardId: 'their-bears', defenderSeatId: 1 }]
      expect(castPaid(game, 'forest').ok).toBe(false)
      const cast = castPaid(game, 'their-bears')
      expect(cast.ok, cast.error).toBe(true)
      expect(cast.paid).toBe(5)
    })
  })

  describe("A15E Lullmage's Domination", () => {
    const castPaid = (game: any, targetCardId: string, xValue: number) => {
      game.put(1, "Lullmage's Domination", 'lull', 'handCards')
      game.mana()
      const before = pool(game)
      const cast = browserCast(game, 1, 'lull', 'hand', { targetCardId, xValue })
      return { ...cast, paid: before - pool(game) }
    }
    it('X=4 gains control of a creature with mana value 4 for {4}{U}{U}{U}; {3} less when its controller has eight cards in their graveyard', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'bears')
      expect(castPaid(game, 'bears', 4).ok).toBe(false) // mana value 2, not X
      const full = castPaid(game, 'giant', 4)
      expect(full.ok, full.error).toBe(true)
      expect(full.paid).toBe(7)
      game.drain()
      expect(game.seatOf('giant')).toBe(1)

      const cheap = familyTable(cards) as any
      cheap.put(2, 'Hill Giant', 'giant')
      for (let n = 0; n < 7; n += 1) cheap.put(2, 'Island', `gy-${n}`, 'graveyardCards')
      expect(castPaid(cheap, 'giant', 4).paid).toBe(7) // seven: no reduction
      cheap.state.stack = []
      cheap.put(2, 'Island', 'gy-7', 'graveyardCards')
      cheap.put(1, 'Island', 'mine-1', 'graveyardCards')
      const reduced = castPaid(cheap, 'giant', 4)
      expect(reduced.ok, reduced.error).toBe(true)
      expect(reduced.paid).toBe(4)
      cheap.drain()
      expect(cheap.seatOf('giant')).toBe(1)
    })
  })

  describe('A15E Flamebreak', () => {
    it('{R}{R}{R}: 3 damage to each creature without flying and each player; a creature dealt damage this way can\'t be regenerated', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'giant').regenerationShields = 1
      game.put(2, 'Colossal Dreadmaw', 'dreadmaw')
      game.put(2, 'Serra Angel', 'angel').regenerationShields = 1
      game.put(1, 'Flamebreak', 'flame', 'handCards')
      game.mana()
      const before = pool(game)
      const cast = browserCast(game, 1, 'flame', 'hand')
      expect(cast.ok, cast.error).toBe(true)
      expect(before - pool(game)).toBe(3)
      game.drain()
      performStateBasedActions(game.seats, game.state)
      expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([17, 17])
      expect(game.zone(1, 'graveyardCards')).toContain('giant') // its shield couldn't save it
      expect(game.find('dreadmaw').damageMarked).toBe(3)
      expect(game.find('angel').damageMarked ?? 0).toBe(0)
      expect(game.view(game.find('angel')).keywords).not.toContain("Can't be regenerated")
      expect(game.view(game.find('dreadmaw')).keywords).toContain("Can't be regenerated")
    })
  })

  describe('A15E On Thin Ice', () => {
    it('({W}) enchants a snow land you control only; enters: exiles target creature an opponent controls until it leaves', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Snow-Covered Forest', 'snow')
      game.put(1, 'Forest', 'plain-forest')
      game.put(2, 'Snow-Covered Forest', 'their-snow')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'mine')
      expect(game.cast('On Thin Ice', { targetCardId: 'plain-forest' }).ok).toBe(false)
      expect(game.cast('On Thin Ice', { targetCardId: 'their-snow' }).ok).toBe(false)
      game.put(1, 'On Thin Ice', 'ice', 'handCards')
      game.mana()
      const before = pool(game)
      const cast = browserCast(game, 1, 'ice', 'hand', { targetCardId: 'snow' })
      expect(cast.ok, cast.error).toBe(true)
      expect(before - pool(game)).toBe(1)
      game.resolve()
      if (!game.choice()) game.resolve()
      expect(game.offered()).toContain('bears')
      expect(game.offered()).not.toContain('mine')
      game.drain(['bears'])
      expect(game.zone(2, 'exileCards')).toContain('bears')
      const moved: any = (destroyPermanentForRules as any)(game.seats, game.state, 'ice')
      game.trigger([moved?.event].filter(Boolean))
      game.drain()
      expect(game.seatOf('bears')).toBe(2)
    })
  })

  describe('A15E Arcanum Wings', () => {
    it('({1}{U}) enchanted creature has flying; Aura swap {2}{U} exchanges it with an Aura card in your hand', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Pacifism', 'held-aura', 'handCards')
      game.put(1, 'Arcanum Wings', 'wings', 'handCards')
      game.mana()
      const before = pool(game)
      const cast = browserCast(game, 1, 'wings', 'hand', { targetCardId: 'bears' })
      expect(cast.ok, cast.error).toBe(true)
      expect(before - pool(game)).toBe(2)
      game.drain()
      expect(game.view(game.find('bears')).keywords).toContain('Flying')
      game.mana()
      const swapBefore = pool(game)
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const swap: any = activateKeywordAbility(game.seats, game.state, 1, 'wings', 'auraSwap', 'held-aura', getBattlefieldTriggeredAbilities as any)
      expect(swap.ok, swap.error).toBe(true)
      expect(swapBefore - pool(game)).toBe(3)
      game.drain()
      expect(game.zone(1, 'handCards')).toContain('wings')
      expect(game.find('held-aura')?.attachedToCardId).toBe('bears')
      expect(game.view(game.find('bears')).keywords).not.toContain('Flying')
    })
  })
})

describe("a15f-hideaway", () => {
  const NAMES = ['Fight Rigging', 'Cemetery Tampering', 'Divination', 'Grizzly Bears', 'Colossal Dreadmaw', 'Hill Giant', 'Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const card of cards.values()) { const hide = /^Hideaway (\d+)/m.exec(card.oracle_text ?? ''); if (hide) card.keywordValues = { Hideaway: Number(hide[1]) } }
  })
  const table = () => familyTable(cards) as any
  const hide = (game: any, sourceId: string, name: string, id = 'hidden') => {
    const card = game.put(1, name, id, 'exileCards')
    Object.assign(card, { isHideawayFaceDown: true, hideawaySourceCardId: sourceId })
    game.find(sourceId).hideawayCardId = id
    return card
  }
  const castOffered = (game: any, id = 'hidden') => {
    for (const color of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[color] = 0
    return browserCast(game, 1, id, 'effect')
  }

  describe('A15F Fight Rigging', () => {
    it('cast ({2}{G}): hideaway 5 exiles one of the top five face down', () => {
      const game = table()
      for (let n = 0; n < 6; n += 1) game.put(1, 'Island', `deck-${n}`, 'mainDeck')
      game.put(1, 'Fight Rigging', 'rig', 'handCards')
      game.mana()
      const cast = browserCast(game, 1, 'rig', 'hand')
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.resolve()
      game.resolve()
      game.drain()
      expect(game.seats[0].exileCards.filter((card: any) => card.isHideawayFaceDown)).toHaveLength(1)
    })
    it('beginning of combat on your turn: a +1/+1 counter on target creature you control; with power 7 or greater, play the hidden card free', () => {
      for (const [creature, base, offered] of [['Colossal Dreadmaw', 6, true], ['Hill Giant', 3, false]] as const) {
        const game = table()
        game.put(1, 'Fight Rigging', 'rig')
        hide(game, 'rig', 'Divination')
        game.put(1, creature, 'big')
        game.put(2, 'Colossal Dreadmaw', 'their-dreadmaw')
        game.step('precombatMain')
        expect(game.state.step).toBe('beginningOfCombat')
        if (game.choice()?.decision?.type === 'chooseOption') game.answer(1, { value: 'big' })
        game.resolve()
        expect(game.find('big').plusOneCounters).toBe(1)
        expect(game.view(game.find('big')).power).toBe(base + 1)
        expect(game.choice()?.decision?.type === 'castOffer', creature).toBe(offered)
        if (offered) {
          const hand = game.zone(1, 'handCards').length
          const cast = castOffered(game)
          expect(cast.ok, cast.error).toBe(true)
          game.drain()
          expect(game.zone(1, 'handCards').length).toBe(hand + 2)
        }
      }
    })
    it("not on an opponent's turn", () => {
      const game = table()
      game.put(1, 'Fight Rigging', 'rig')
      hide(game, 'rig', 'Divination')
      game.put(1, 'Colossal Dreadmaw', 'big')
      game.step('precombatMain', 2)
      expect(game.state.stack.filter((item: any) => item.sourceCardId === 'rig')).toHaveLength(0)
    })
  })

  describe('A15F Cemetery Tampering', () => {
    const upkeep = (graveyard: number, mill: boolean) => {
      const game = table()
      for (let n = 0; n < 5; n += 1) game.put(1, 'Forest', `deck-${n}`, 'mainDeck')
      game.put(1, 'Cemetery Tampering', 'tamper')
      hide(game, 'tamper', 'Divination')
      for (let n = 0; n < graveyard; n += 1) game.put(1, 'Island', `gy-${n}`, 'graveyardCards')
      game.step('untap')
      expect(game.state.step).toBe('upkeep')
      game.resolve()
      expect(game.choice()?.decision).toBeTruthy()
      game.answer(1, { value: mill ? 'yes' : 'no' })
      return game
    }
    it('your upkeep: you may mill three; then with twenty or more cards in your graveyard, play the hidden card free', () => {
      const game = upkeep(17, true)
      expect(game.zone(1, 'graveyardCards')).toHaveLength(20)
      expect(game.choice()?.decision?.type).toBe('castOffer')
      const cast = castOffered(game)
      expect(cast.ok, cast.error).toBe(true)
    })
    it('declining the mill with seventeen: no offer; nineteen after milling: no offer', () => {
      const declined = upkeep(17, false)
      expect(declined.zone(1, 'graveyardCards')).toHaveLength(17)
      expect(declined.choice()?.decision?.type).not.toBe('castOffer')
      const short = upkeep(16, true)
      expect(short.zone(1, 'graveyardCards')).toHaveLength(19)
      expect(short.choice()?.decision?.type).not.toBe('castOffer')
    })
  })
})

describe("a15g-amass", () => {
  const NAMES = ['Bolg of the North', 'Colossal Dreadmaw', 'Grizzly Bears', 'Hill Giant', 'Island', 'Lazotep Sliver', 'Muscle Sliver', 'Widespread Brutality', "Azog, Moria's Ruin", 'Fall of Cair Andros', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const armies = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => /Army/.test(card.type_line ?? ''))

  describe('A15G Bolg of the North', () => {
    it('cast ({3}{B}{R}); sacrifice a 6-power creature: 6 damage to a 2/2, amass Goblins 4 for the excess', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Colossal Dreadmaw', 'dreadmaw')
      game.put(2, 'Grizzly Bears', 'bears')
      game.mana()
      const before = Object.values(game.seats[0].manaCounters).reduce((s: number, n: any) => s + n, 0) as number
      const cast = game.cast('Bolg of the North')
      expect(cast.ok, cast.error).toBe(true)
      expect(before - (Object.values(game.seats[0].manaCounters).reduce((s: number, n: any) => s + n, 0) as number)).toBe(5)
      game.trigger(cast.events ?? [])
      game.drain([['dreadmaw'], 'bears'])
      performStateBasedActions(game.seats, game.state)
      expect(game.zone(1, 'graveyardCards')).toContain('dreadmaw')
      expect(game.zone(2, 'graveyardCards')).toContain('bears')
      const [army] = armies(game)
      expect(army).toBeTruthy()
      expect(army.plusOneCounters).toBe(4)
      expect(game.view(army).typeLine ?? army.type_line).toMatch(/Goblin/)
    })
    it('no excess: no amass; declined: nothing happens; it cannot target itself', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Hill Giant', 'giant')
      game.enter('Bolg of the North', 'bolg')
      game.resolve()
      game.answer(1, { values: ['mine'], cardIds: ['mine'] })
      const offered = game.offered()
      expect(offered).toContain('giant')
      expect(offered).not.toContain('bolg')
      game.drain(['giant'])
      expect(game.find('giant').damageMarked).toBe(2)
      expect(armies(game)).toHaveLength(0)

      const declined = familyTable(cards) as any
      declined.put(1, 'Grizzly Bears', 'mine')
      declined.put(2, 'Hill Giant', 'giant')
      declined.enter('Bolg of the North', 'bolg')
      declined.drain([[]])
      expect(declined.seatOf('mine')).toBe(1)
      expect(declined.find('giant').damageMarked ?? 0).toBe(0)
    })
  })

  describe('A15G Lazotep Sliver', () => {
    it('Slivers you control have afflict 2: blocked, the defending player loses 2 (two blocked Slivers: 4)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Lazotep Sliver', 'lazotep')
      game.put(1, 'Muscle Sliver', 'muscle')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'g1')
      game.put(2, 'Hill Giant', 'g2')
      game.put(2, 'Hill Giant', 'g3')
      game.attack('lazotep', 'muscle', 'bears')
      game.drain()
      runTo(game, 'declareBlockers')
      block(game, 'g1', 'lazotep'); block(game, 'g2', 'muscle'); block(game, 'g3', 'bears')
      finishBlocks(game)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(16)
    })
    it("a nontoken Sliver you control dying: amass Slivers 2 (twice: four counters on one Army); not a token, another creature or an opponent's", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Lazotep Sliver', 'lazotep')
      game.put(1, 'Muscle Sliver', 'muscle')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Muscle Sliver', 'their-muscle')
      const token = game.put(1, 'Muscle Sliver', 'token-sliver'); token.isToken = true
      game.kill('bears'); game.drain()
      game.kill('their-muscle'); game.drain()
      game.kill('token-sliver'); game.drain()
      expect(armies(game)).toHaveLength(0)
      game.kill('muscle'); game.drain()
      const [army] = armies(game)
      expect(army.plusOneCounters).toBe(2)
      expect(army.type_line).toMatch(/Sliver/)
      game.kill('lazotep'); game.drain() // itself: a nontoken Sliver you controlled
      expect(armies(game)[0].plusOneCounters).toBe(4)
    })
  })

  describe('A15G Widespread Brutality', () => {
    it('({1}{B}{R}{R}) no Army: a 0/0 Zombie Army with two counters, which deals 2 damage to each non-Army creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.put(2, 'Hill Giant', 'giant')
      game.mana()
      const before = Object.values(game.seats[0].manaCounters).reduce((s: number, n: any) => s + n, 0) as number
      const cast = game.castRaw(1, 'Widespread Brutality', 'brutality')
      expect(cast.ok, cast.error).toBe(true)
      expect(before - (Object.values(game.seats[0].manaCounters).reduce((s: number, n: any) => s + n, 0) as number)).toBe(4)
      game.drain()
      performStateBasedActions(game.seats, game.state)
      const [army] = armies(game)
      expect(army.plusOneCounters).toBe(2)
      expect(army.type_line).toMatch(/Zombie/)
      expect(army.damageMarked ?? 0).toBe(0)
      expect(game.zone(1, 'graveyardCards')).toContain('mine')
      expect(game.zone(2, 'graveyardCards')).toContain('theirs')
      expect(game.find('giant').damageMarked).toBe(2)
      const sources = (game.state[Symbol.for('mtg.damageEventsThisTurn')]?.events ?? []).map((entry: any) => entry.sourceCardId)
      expect(new Set(sources)).toEqual(new Set([army.id]))
    })
    it('an Army with two counters already gets two more and deals 4', () => {
      const game = familyTable(cards) as any
      game.run('Widespread Brutality')
      const [army] = armies(game)
      game.put(2, 'Colossal Dreadmaw', 'dreadmaw')
      game.run('Widespread Brutality') // the only Army is the one amassed
      expect(armies(game)).toHaveLength(1)
      expect(army.plusOneCounters).toBe(4)
      expect(game.find('dreadmaw').damageMarked).toBe(4)
    })
  })

  describe('A15G amass onto an existing Army (701.47a)', () => {
    it("the Army that gets the counters is also the amass subtype: Bolg's Goblins onto a Zombie Army", () => {
      const game = familyTable(cards) as any
      game.run('Widespread Brutality')
      const [army] = armies(game)
      game.put(1, 'Colossal Dreadmaw', 'dreadmaw')
      game.put(2, 'Grizzly Bears', 'bears')
      game.enter('Bolg of the North', 'bolg')
      game.drain([['dreadmaw'], 'bears'])
      expect(armies(game)).toHaveLength(1)
      expect(army.plusOneCounters).toBe(6)
      const typeLine = game.view(army).typeLine
      expect(typeLine).toMatch(/Zombie/)
      expect(typeLine).toMatch(/Goblin/)
    })
  })

  describe("A15G Azog, Moria's Ruin", () => {
    const armiesOf = (game: any, seatId: number) => game.seats[seatId - 1].battlefieldCards.filter((card: any) => /Army/.test(card.type_line ?? ''))
    it("destroys an opponent's creature: that player amasses Goblins 3 (its power); you draw nothing", () => {
      const game = familyTable(cards) as any
      for (let n = 0; n < 3; n += 1) game.put(1, 'Island', `deck-${n}`, 'mainDeck')
      game.put(2, 'Hill Giant', 'giant')
      const hand = game.zone(1, 'handCards').length
      game.enter("Azog, Moria's Ruin", 'azog')
      game.drain([['giant']])
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      const [army] = armiesOf(game, 2)
      expect(army.plusOneCounters).toBe(3)
      expect(army.type_line).toMatch(/Goblin/)
      expect(armiesOf(game, 1)).toHaveLength(0)
      expect(game.zone(1, 'handCards').length).toBe(hand)
    })
    it('your own creature: you amass Goblins 2 and draw a card; no target: nothing happens; not Azog itself', () => {
      const game = familyTable(cards) as any
      for (let n = 0; n < 3; n += 1) game.put(1, 'Island', `deck-${n}`, 'mainDeck')
      game.put(1, 'Grizzly Bears', 'bears')
      const hand = game.zone(1, 'handCards').length
      game.enter("Azog, Moria's Ruin", 'azog')
      if (!game.choice()) game.resolve()
      expect(game.offered()).toContain('bears')
      expect(game.offered()).not.toContain('azog')
      game.drain([['bears']])
      expect(armiesOf(game, 1)[0].plusOneCounters).toBe(2)
      expect(game.zone(1, 'handCards').length).toBe(hand + 1)
      const none = familyTable(cards) as any
      none.put(2, 'Hill Giant', 'giant')
      none.enter("Azog, Moria's Ruin", 'azog')
      none.drain([[]])
      expect(none.seatOf('giant')).toBe(2)
      expect(armiesOf(none, 2)).toHaveLength(0)
    })
  })

  describe('A15G Fall of Cair Andros', () => {
    it('{7}{R}: 7 damage to a 2/2 of an opponent: excess 5, amass Orcs 5; Lightning Bolt on a 3/3 (no excess): nothing', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Fall of Cair Andros', 'cair')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.mana()
      const before = Object.values(game.seats[0].manaCounters).reduce((s: number, n: any) => s + n, 0) as number
      game.act('cair', { targetCardId: 'bears' })
      expect(before - (Object.values(game.seats[0].manaCounters).reduce((s: number, n: any) => s + n, 0) as number)).toBe(8)
      const [army] = armies(game)
      expect(army.plusOneCounters).toBe(5)
      expect(army.type_line).toMatch(/Orc/)
      game.run('Lightning Bolt', { targetCardId: 'giant' })
      expect(armies(game)[0].plusOneCounters).toBe(5)
    })
    it('not your own creature, and not combat damage', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Fall of Cair Andros', 'cair')
      game.put(1, 'Grizzly Bears', 'mine')
      game.act('cair', { targetCardId: 'mine' })
      expect(armies(game)).toHaveLength(0)
      const combat = familyTable(cards) as any
      combat.put(1, 'Fall of Cair Andros', 'cair')
      combat.put(1, 'Colossal Dreadmaw', 'dreadmaw')
      combat.put(2, 'Grizzly Bears', 'bears')
      combat.attack('dreadmaw')
      combat.drain()
      runTo(combat, 'declareBlockers')
      block(combat, 'bears', 'dreadmaw')
      finishBlocks(combat)
      combat.dealCombatDamage()
      combat.drain()
      expect(combat.zone(2, 'graveyardCards')).toContain('bears')
      expect(armies(combat)).toHaveLength(0)
    })
  })
})

describe("a15h-exhaust", () => {
  const NAMES = ['Boom Scholar', 'Elvish Refueler', 'Sabotage Strategist', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const pool = (game: any, seatId = 1) => Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
  const exhaust = (game: any, id: string, seatId = 1) => {
    refreshBattlefieldRuleEffects(game.seats, game.state)
    game.mana()
    const before = pool(game, seatId)
    const result = game.activate(id, { seatId })
    if (result.ok) { game.trigger(result.events ?? []); game.drain() }
    return { ...result, paid: before - pool(game, seatId) }
  }
  const plus = (game: any, id: string) => game.find(id).plusOneCounters ?? 0

  describe('A15H Boom Scholar', () => {
    it("other permanents' exhaust abilities you control cost {2} less; its own costs {4}{R}{G}: trample for creatures and two counters", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Boom Scholar', 'boom')
      game.put(1, 'Sabotage Strategist', 'strategist')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Grizzly Bears', 'their-bears')
      const other = exhaust(game, 'strategist')
      expect(other.ok, other.error).toBe(true)
      expect(other.paid).toBe(5) // {5}{U}{U} - 2
      expect(plus(game, 'strategist')).toBe(3)
      const own = exhaust(game, 'boom')
      expect(own.ok, own.error).toBe(true)
      expect(own.paid).toBe(6)
      expect(plus(game, 'boom')).toBe(2)
      expect(game.view(game.find('bears')).keywords).toContain('Trample')
      expect(game.view(game.find('their-bears')).keywords).not.toContain('Trample')
      expect(exhaust(game, 'boom').ok).toBe(false) // only once
    })
    it("an opponent's Boom Scholar doesn't reduce yours", () => {
      const game = familyTable(cards) as any
      game.put(2, 'Boom Scholar', 'boom')
      game.put(1, 'Sabotage Strategist', 'strategist')
      expect(exhaust(game, 'strategist').paid).toBe(7)
    })
  })

  describe('A15H Elvish Refueler', () => {
    it('exhaust {1}{G}: a counter; on your later turn, before any other exhaust activation, it may be activated again (once)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Elvish Refueler', 'refueler')
      game.put(1, 'Sabotage Strategist', 'strategist')
      const first = exhaust(game, 'refueler')
      expect(first.ok, first.error).toBe(true)
      expect(first.paid).toBe(2)
      expect(plus(game, 'refueler')).toBe(1)
      // This turn an exhaust ability was activated: no reuse.
      expect(exhaust(game, 'refueler').ok).toBe(false)
      game.state.turnNumber += 1
      // Across a step change of the new turn.
      game.step('upkeep')
      game.state.step = 'precombatMain'
      const again = exhaust(game, 'refueler')
      expect(again.ok, again.error).toBe(true)
      expect(plus(game, 'refueler')).toBe(2)
      expect(exhaust(game, 'strategist').ok).toBe(true) // never activated: fine
      expect(exhaust(game, 'refueler').ok).toBe(false) // an exhaust ability was activated this turn
    })
    it("not during an opponent's turn, and not for an opponent's exhaust abilities", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Elvish Refueler', 'refueler')
      game.put(2, 'Sabotage Strategist', 'theirs')
      expect(exhaust(game, 'refueler').ok).toBe(true)
      game.state.turnNumber += 1
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 1
      expect(exhaust(game, 'refueler').ok).toBe(false)
      game.state.prioritySeatId = 2
      expect(exhaust(game, 'theirs', 2).ok).toBe(true)
      game.state.turnNumber += 1
      expect(exhaust(game, 'theirs', 2).ok).toBe(false)
    })
  })
})

describe("a16a-life-per-target", () => {
  const NAMES = ['Phyrexian Purge', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const pool = (game: any, seatId = 1) => Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number

  describe('A16A Phyrexian Purge', () => {
    it('two targets cost {2}{B}{R} and 6 life; both are destroyed', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Phyrexian Purge', 'purge', 'handCards')
      game.mana()
      const before = pool(game)
      const cast = browserCast(game, 1, 'purge', 'hand', { targetCardIds: ['bears', 'giant'] })
      expect(cast.ok, cast.error).toBe(true)
      expect(before - pool(game)).toBe(4)
      expect(game.seats[0].lifeTotal).toBe(14)
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['bears', 'giant']))
    })

    it('three targets cost 9 life; zero targets cost no life; not without enough life; not a noncreature', () => {
      const three = familyTable(cards) as any
      for (const id of ['a', 'b', 'c']) three.put(2, 'Grizzly Bears', id)
      three.put(1, 'Phyrexian Purge', 'purge', 'handCards')
      const cast = browserCast(three, 1, 'purge', 'hand', { targetCardIds: ['a', 'b', 'c'] })
      expect(cast.ok, cast.error).toBe(true)
      expect(three.seats[0].lifeTotal).toBe(11)
      three.drain()
      expect(three.zone(2, 'battlefieldCards')).toEqual([])

      const none = familyTable(cards) as any
      none.put(2, 'Grizzly Bears', 'bears')
      none.put(1, 'Phyrexian Purge', 'purge', 'handCards')
      const empty = browserCast(none, 1, 'purge', 'hand', { targetCardIds: [] })
      expect(empty.ok, empty.error).toBe(true)
      expect(none.seats[0].lifeTotal).toBe(20)

      const poor = familyTable(cards) as any
      poor.seats[0].lifeTotal = 6
      poor.put(2, 'Grizzly Bears', 'a')
      poor.put(2, 'Hill Giant', 'b')
      poor.put(1, 'Phyrexian Purge', 'purge', 'handCards')
      // Paying 6 life at 6 life is allowed (119.4); a third target would need 9.
      poor.put(2, 'Serra Angel', 'c')
      expect(browserCast(poor, 1, 'purge', 'hand', { targetCardIds: ['a', 'b', 'c'] }).ok).toBe(false)
      expect(poor.seats[0].lifeTotal).toBe(6)
      const two = browserCast(poor, 1, 'purge', 'hand', { targetCardIds: ['a', 'b'] })
      expect(two.ok, two.error).toBe(true)
      expect(poor.seats[0].lifeTotal).toBe(0)

      const land = familyTable(cards) as any
      land.put(2, 'Forest', 'forest')
      land.put(1, 'Phyrexian Purge', 'purge', 'handCards')
      expect(browserCast(land, 1, 'purge', 'hand', { targetCardIds: ['forest'] }).ok).toBe(false)
      expect(land.seats[0].lifeTotal).toBe(20)
    })
  })
})

describe("a16b-regeneration-shields", () => {
  const NAMES = ['Matopi Golem', 'Soldevi Sentry', 'Debt of Loyalty', 'Lightning Bolt', 'Doom Blade', 'Grizzly Bears', 'Hill Giant', 'Island', 'Act of Treason']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const pool = (game: any, seatId = 1) => Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
  const counters = (card: any, kind: string) => getCounterAmount(card, kind)
  const bolt = (game: any, targetCardId: string, seatId = 2) => {
    game.put(seatId, 'Lightning Bolt', `bolt-${targetCardId}-${Math.random()}`, 'handCards')
    const id = game.seats[seatId - 1].handCards.at(-1).id
    game.mana()
    const cast = browserCast(game, seatId, id, 'hand', { targetCardId })
    expect(cast.ok, cast.error).toBe(true)
    game.drain()
  }

  describe('A16B Matopi Golem', () => {
    it('{1}: regenerates it; when it regenerates this way, a -1/-1 counter goes on it (twice: two counters)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Matopi Golem', 'golem')
      game.mana()
      const before = pool(game)
      game.act('golem')
      expect(before - pool(game)).toBe(1)
      bolt(game, 'golem')
      expect(game.find('golem')).toBeTruthy()
      expect(counters(game.find('golem'), '-1/-1')).toBe(1)
      expect(game.find('golem').rotation).toBe(90)
      // A second shield and a destroy effect: a second counter.
      game.act('golem')
      game.put(2, 'Doom Blade', 'blade', 'handCards')
      expect(browserCast(game, 2, 'blade', 'hand', { targetCardId: 'golem' }).ok).toBe(true)
      game.drain()
      expect(game.find('golem')).toBeTruthy()
      expect(counters(game.find('golem'), '-1/-1')).toBe(2)
    })

    it('an unused shield puts no counter; a plain shield is used first; a flickered Golem has no shield (400.7)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Matopi Golem', 'golem')
      game.act('golem')
      expect(counters(game.find('golem'), '-1/-1')).toBe(0)
      blinkPermanentForTest(game, 'golem')
      game.drain()
      bolt(game, 'golem')
      // RV47: no shield of any kind is left, so the lethal damage kills it.
      expect(game.find('golem')).toBeFalsy()

      const plain = familyTable(cards) as any
      plain.put(1, 'Matopi Golem', 'golem')
      plain.act('golem')
      // A plain shield from another effect (as from a "Regenerate target creature" spell) besides the Golem's own.
      plain.find('golem').regenerationShields += 1
      bolt(plain, 'golem')
      expect(counters(plain.find('golem'), '-1/-1')).toBe(0)
      bolt(plain, 'golem')
      expect(counters(plain.find('golem'), '-1/-1')).toBe(1)
    })
  })

  describe('A16B Soldevi Sentry', () => {
    it('{1}: choose target opponent and regenerate it; when it regenerates this way, that player may draw a card', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Soldevi Sentry', 'sentry')
      game.put(2, 'Island', 'deck-a', 'mainDeck')
      game.put(2, 'Island', 'deck-b', 'mainDeck')
      game.mana()
      const before = pool(game)
      game.act('sentry', { targetSeatId: 2 })
      expect(before - pool(game)).toBe(1)
      const hand = game.seats[1].handCards.length
      bolt(game, 'sentry')
      expect(game.find('sentry')).toBeTruthy()
      expect(game.seats[1].handCards.length).toBe(hand + 1)
      expect(game.seats[0].handCards.length).toBe(0)
    })

    it('the opponent may decline; not yourself as the target; nothing without a regeneration', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Soldevi Sentry', 'sentry')
      game.put(2, 'Island', 'deck-a', 'mainDeck')
      expect(game.activate('sentry', { targetSeatId: 1 }).ok).toBe(false)
      game.act('sentry', { targetSeatId: 2 })
      const hand = game.seats[1].handCards.length
      game.put(2, 'Lightning Bolt', 'bolt', 'handCards')
      expect(browserCast(game, 2, 'bolt', 'hand', { targetCardId: 'sentry' }).ok).toBe(true)
      game.drain(['no'])
      expect(game.find('sentry')).toBeTruthy()
      expect(game.seats[1].handCards.length).toBe(hand)

      const idle = familyTable(cards) as any
      idle.put(1, 'Soldevi Sentry', 'sentry')
      idle.put(2, 'Island', 'deck-a', 'mainDeck')
      idle.act('sentry', { targetSeatId: 2 })
      expect(idle.seats[1].handCards.length).toBe(0)
      expect(idle.state.delayedTriggers?.length ?? 0).toBe(1)
    })
  })

  describe('A16B Debt of Loyalty', () => {
    it('{1}{W}{W}: regenerate target creature; you gain control of it if it regenerates this way', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Debt of Loyalty', 'debt', 'handCards')
      game.mana()
      const before = pool(game)
      const cast = browserCast(game, 1, 'debt', 'hand', { targetCardId: 'giant' })
      expect(cast.ok, cast.error).toBe(true)
      expect(before - pool(game)).toBe(3)
      game.drain()
      expect(game.seatOf('giant')).toBe(2)
      bolt(game, 'giant')
      expect(game.seatOf('giant')).toBe(1)
      expect(game.find('giant').rotation).toBe(90)
      // The control lasts (no duration): it is still yours on the next turn.
      expireEndOfTurnEffects(game.state, game.seats)
      game.endTurn()
      expect(game.seatOf('giant')).toBe(1)
    })

    it('no regeneration, no control; your own creature stays yours; not a noncreature target', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Debt of Loyalty', 'debt', 'handCards')
      expect(browserCast(game, 1, 'debt', 'hand', { targetCardId: 'giant' }).ok).toBe(true)
      game.drain()
      // The shield ends at cleanup (701.19): through the end step into the next turn.
      expireEndOfTurnEffects(game.state, game.seats)
      game.endTurn()
      expect(game.seatOf('giant')).toBe(2)
      bolt(game, 'giant', 1)
      expect(game.zone(2, 'graveyardCards')).toContain('giant')

      const mine = familyTable(cards) as any
      mine.put(1, 'Grizzly Bears', 'bears')
      mine.put(1, 'Debt of Loyalty', 'debt', 'handCards')
      expect(browserCast(mine, 1, 'debt', 'hand', { targetCardId: 'bears' }).ok).toBe(true)
      mine.drain()
      bolt(mine, 'bears')
      expect(mine.seatOf('bears')).toBe(1)

      const land = familyTable(cards) as any
      land.put(2, 'Island', 'island')
      land.put(1, 'Debt of Loyalty', 'debt', 'handCards')
      expect(browserCast(land, 1, 'debt', 'hand', { targetCardId: 'island' }).ok).toBe(false)
    })
  })
})
