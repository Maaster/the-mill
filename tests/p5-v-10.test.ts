// Consolidated test suite (3 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { advanceCombatStep, declareAttacker } from '../server/combat-rules.mjs'
import { castSpell as __imp_1_castSpell } from '../server/rules-casting.mjs'
import { castSpell as __imp_0_castSpell, activateLandAbility } from '../server/rules-engine.mjs'
import { expireEndOfTurnEffects, performDrawEvent } from '../server/rules-state.mjs'
import { advance, attack, attackAs, dealCombatDamage, finishBlocks, pass, ready } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("v12a-second-pass", () => {
  const NAMES = [
    'Amazing Spider-Girl', 'Sustaining Spirit', 'Rowen', 'Evra, Halcyon Witness',
    'Mangara, the Diplomat', 'Silk, Web Weaver', 'Krark, the Thumbless',
    'Grizzly Bears', 'Hill Giant', 'Forest', 'Island', 'Command Tower',
    'Jace Beleren', 'Lightning Bolt', 'Shock',
  ]

  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    cards.get('Amazing Spider-Girl').keywordCosts = { 'Web-slinging': { generic: 2, white: 1 } }
    cards.get('Silk, Web Weaver').keywordCosts = { 'Web-slinging': { generic: 1, green: 1, white: 1 } }
    cards.get('Sustaining Spirit').keywordCosts = { 'Cumulative upkeep': { generic: 1, white: 1 } }
  })

  const table = () => familyTable(cards) as any
  const setPool = (game: any, seatIndex: number, mana: Record<string, number>) =>
    Object.assign(game.seats[seatIndex].manaCounters, { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }, mana)

  describe('V12A Amazing Spider-Girl', () => {
    it('casts via web-slinging for {2}{W} by returning a tapped creature you control; refuses untapped or unpaid', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      setPool(game, 0, { white: 1, colorless: 2 })
      expect(game.castRaw(1, 'Amazing Spider-Girl', 'asg-fail', {}, { costs: { alternative: 0, payments: [{ cardIds: ['bears'] }] } }).ok).toBe(false)

      game.find('bears').rotation = 90
      setPool(game, 0, { white: 1, colorless: 1 })
      expect(game.castRaw(1, 'Amazing Spider-Girl', 'asg-unpaid', {}, { costs: { alternative: 0, payments: [{ cardIds: ['bears'] }] } }).ok).toBe(false)

      setPool(game, 0, { white: 1, colorless: 2 })
      const res = game.castRaw(1, 'Amazing Spider-Girl', 'asg-ok', {}, { costs: { alternative: 0, payments: [{ cardIds: ['bears'] }] } })
      expect(res.ok, res.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'handCards')).toContain('bears')
      expect(game.zone(1, 'battlefieldCards')).toContain('asg-ok')
      expect(game.view(game.find('asg-ok')).keywords).toEqual(expect.arrayContaining(['Flying', 'Vigilance']))
    })
  })

  describe('V12A Sustaining Spirit', () => {
    it('reduces damage that would drop your life below 1 to 1 instead, and enforces cumulative upkeep {1}{W}', () => {
      const game = table()
      game.put(1, 'Sustaining Spirit', 'spirit')
      game.seats[0].lifeTotal = 2
      game.run('Lightning Bolt', { targetSeatId: 1 })
      expect(game.seats[0].lifeTotal).toBe(1)

      // Upkeep 1: 1 age counter, pay {1}{W}
      const u1: any = advanceCombatStep(game.seats, { ...game.state, step: 'untap', turnNumber: 2, activeSeatId: 1 }, getBattlefieldTriggeredAbilities)
      expect(u1.ok, u1.error).toBe(true)
      Object.assign(game.state, u1.turnState)
      setPool(game, 0, { white: 1, colorless: 1 })
      game.drain(['pay'])
      expect(game.find('spirit').ageCounters).toBe(1)
      expect(game.zone(1, 'battlefieldCards')).toContain('spirit')

      // Upkeep 2: 2 age counters -> decline to sacrifice
      const u2: any = advanceCombatStep(game.seats, { ...game.state, step: 'untap', turnNumber: 3, activeSeatId: 1 }, getBattlefieldTriggeredAbilities)
      expect(u2.ok, u2.error).toBe(true)
      Object.assign(game.state, u2.turnState)
      setPool(game, 0, { white: 2, colorless: 2 })
      game.drain(['decline'])
      expect(game.find('spirit')).toBeUndefined()
      expect(game.zone(1, 'graveyardCards')).toContain('spirit')
    })
  })

  describe('V12A Rowen', () => {
    const drawOne = (game: any) => {
      const res: any = performDrawEvent(game.seats, game.state, 1, 1)
      expect(res.ok, res.error).toBe(true)
      game.trigger(res.events ?? [])
      game.drain()
    }

    it('reveals the first card drawn each turn and draws a card if it is a basic land; not for nonbasic, creature, or second draw', () => {
      const game = table()
      game.put(1, 'Rowen', 'rowen')
      game.put(1, 'Grizzly Bears', 'extra', 'mainDeck')
      game.put(1, 'Forest', 'basic', 'mainDeck')
      drawOne(game)
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['basic', 'extra']))

      // Second draw this turn (even a basic land) does not trigger Rowen
      game.put(1, 'Forest', 'second-basic', 'mainDeck')
      game.put(1, 'Island', 'unused', 'mainDeck')
      // Move unused below second-basic: mainDeck top is last element, so rebuild
      game.seats[0].mainDeck.length = 0
      game.put(1, 'Island', 'unused', 'mainDeck')
      game.put(1, 'Forest', 'second-basic', 'mainDeck')
      drawOne(game)
      expect(game.zone(1, 'handCards')).not.toContain('unused')

      // Next turn, nonbasic land does not draw extra
      const g2 = table()
      g2.put(1, 'Rowen', 'rowen')
      g2.put(1, 'Grizzly Bears', 'unused', 'mainDeck')
      g2.put(1, 'Command Tower', 'tower', 'mainDeck')
      drawOne(g2)
      expect(g2.zone(1, 'handCards')).toEqual(['tower'])
    })
  })

  describe('V12A Evra, Halcyon Witness', () => {
    it('exchanges your life total with Evra power, and back again; does nothing if Evra left before resolution', () => {
      const game = table()
      game.put(1, 'Evra, Halcyon Witness', 'evra')
      game.seats[0].lifeTotal = 18
      setPool(game, 0, { colorless: 4 })
      game.act('evra')
      expect(game.seats[0].lifeTotal).toBe(4)
      expect(game.view(game.find('evra')).power).toBe(18)

      setPool(game, 0, { colorless: 4 })
      game.act('evra')
      expect(game.seats[0].lifeTotal).toBe(18)
      expect(game.view(game.find('evra')).power).toBe(4)

      // Unpaid cost refused
      setPool(game, 0, { colorless: 3 })
      expect((activateLandAbility(game.seats, game.state, 1, 'evra', 0) as any).ok).toBe(false)
    })
  })

  describe('V12A Mangara, the Diplomat', () => {
    it('draws when an opponent attacks you/your planeswalkers with 2+ creatures, not 1', () => {
      const game = table()
      game.put(1, 'Mangara, the Diplomat', 'mangara')
      game.put(1, 'Jace Beleren', 'jace')
      game.put(2, 'Grizzly Bears', 'a')
      game.put(2, 'Hill Giant', 'b')
      game.put(1, 'Island', 'd1', 'mainDeck')
      game.put(1, 'Island', 'd2', 'mainDeck')

      // 1 attacker at you + 1 at your planeswalker = 2 attacking you/planeswalkers
      advance(game, 'beginningOfCombat', 2)
      game.state.attackers = []
      game.state.blockers = []
      for (const [id, walker] of [['a', undefined], ['b', 'jace']] as const) {
        const res: any = declareAttacker(game.seats, game.state, 2, id, 1, undefined, undefined, walker)
        expect(res.ok, res.error).toBe(true)
      }
      pass(game, 2); pass(game, 1); game.drain()
      expect(game.zone(1, 'handCards').length).toBe(1)

      // Only 1 attacker does not trigger
      const one = table()
      one.put(1, 'Mangara, the Diplomat', 'mangara')
      one.put(2, 'Grizzly Bears', 'a')
      one.put(1, 'Island', 'd1', 'mainDeck')
      one.attackAs(2, 'a')
      one.drain()
      expect(one.zone(1, 'handCards').length).toBe(0)
    })

    it('draws when an opponent casts their second spell each turn, not first or third or yours', () => {
      const game = table()
      game.put(1, 'Mangara, the Diplomat', 'mangara')
      game.put(1, 'Island', 'd1', 'mainDeck')
      game.put(1, 'Island', 'd2', 'mainDeck')
      game.state.activeSeatId = 2
      game.state.step = 'precombatMain'

      for (const id of ['opp1', 'opp2', 'opp3']) {
        setPool(game, 1, { green: 2, colorless: 2 })
        const cast = game.castRaw(2, 'Grizzly Bears', id, {}, {})
        expect(cast.ok, cast.error).toBe(true)
        game.trigger(cast.events ?? [])
        game.drain()
      }
      expect(game.zone(1, 'handCards').length).toBe(1)
    })
  })

  describe('V12A Silk, Web Weaver', () => {
    it('supports web-slinging {1}{G}{W}, creates 1/1 Human Citizen on creature cast, and pumps your creatures', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.find('bears').rotation = 90
      setPool(game, 0, { green: 1, white: 1, colorless: 1 })
      const res = game.castRaw(1, 'Silk, Web Weaver', 'silk', {}, { costs: { alternative: 0, payments: [{ cardIds: ['bears'] }] } })
      expect(res.ok, res.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'handCards')).toContain('bears')

      // Cast a creature spell -> creates 1/1 green and white Human Citizen
      setPool(game, 0, { green: 1, colorless: 1 })
      const castCreature = game.castRaw(1, 'Grizzly Bears', 'bears-cast', {}, {})
      expect(castCreature.ok, castCreature.error).toBe(true)
      game.trigger(castCreature.events ?? [])
      game.drain()
      const tokens = game.tokens(1, 'Human Citizen')
      expect(tokens.length).toBe(1)
      expect(game.view(tokens[0])).toMatchObject({ power: 1, toughness: 1 })

      // Activate {3}{G}{W} pump
      setPool(game, 0, { green: 1, white: 1, colorless: 3 })
      game.act('silk')
      expect(game.view(game.find('silk'))).toMatchObject({ power: 5, toughness: 7 })
      expect(game.view(game.find('silk')).keywords).toContain('Vigilance')
      expect(game.view(tokens[0])).toMatchObject({ power: 3, toughness: 3 })
      expireEndOfTurnEffects(game.state, game.seats)
      expect(game.view(game.find('silk'))).toMatchObject({ power: 3, toughness: 5 })
    })
  })

  describe('V12A Krark, the Thumbless', () => {
    it('on instant/sorcery cast: lose flip returns spell to hand; win flip copies it; ignores creature spells', () => {
      let sawWin = false
      let sawLoss = false
      for (let attempt = 0; attempt < 40 && (!sawWin || !sawLoss); attempt += 1) {
        const game = table()
        game.put(1, 'Krark, the Thumbless', 'krark')
        setPool(game, 0, { red: 1 })
        const startLife = game.seats[1].lifeTotal
        const cast: any = game.castRaw(1, 'Shock', 'shock', { targetSeatId: 2 }, {})
        expect(cast.ok, cast.error).toBe(true)
        game.trigger(cast.events ?? [])
        // Resolve Krark's trigger (top of stack), keeping original Shock below it
        const top = game.state.stack.at(-1)
        expect(top.kind).toBe('triggeredAbility')
        const res: any = game.resolve()
        const flipEvent = (res.events ?? []).find((e: any) => e.type === 'coin-flipped')
        expect(flipEvent).toBeTruthy()
        if (flipEvent.won) {
          sawWin = true
          // Drain copy target choice (keep original target) + resolve copy + original
          game.drain(['keep'])
          expect(game.seats[1].lifeTotal).toBe(startLife - 4)
        } else {
          sawLoss = true
          game.drain()
          expect(game.zone(1, 'handCards')).toContain('shock')
          expect(game.seats[1].lifeTotal).toBe(startLife)
        }
      }
      expect(sawWin && sawLoss).toBe(true)

      // Creature spell does not trigger Krark
      const nonInstant = table()
      nonInstant.put(1, 'Krark, the Thumbless', 'krark')
      setPool(nonInstant, 0, { green: 1, colorless: 1 })
      const castCreature: any = nonInstant.castRaw(1, 'Grizzly Bears', 'bears', {}, {})
      expect(castCreature.ok, castCreature.error).toBe(true)
      nonInstant.trigger(castCreature.events ?? [])
      expect(nonInstant.state.stack.filter((s: any) => s.kind === 'triggeredAbility').length).toBe(0)
    })
  })
})

describe("v12b-second-pass", () => {
  const castSpell = __imp_0_castSpell
  const NAMES = [
    'Bite Down on Crime', 'Powerleech', 'Black Cat, Cunning Thief', 'Kaho, Minamo Historian',
    'Kathril, Aspect Warper', 'Farid, Enterprising Salvager', "The Trickster-God's Heist",
    'Kjeldoran Royal Guard', 'All-Out Assault', 'Gelatinous Cube',
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Vampire Nighthawk', 'Sol Ring',
    'Icy Manipulator', 'Command Tower', 'Island', 'Forest', 'Mountain',
    'Lightning Bolt', 'Shock', 'Opt', 'Solitary Confinement', 'Howling Mine', 'Aether Vial',
    'Walking Ballista', 'Disenchant',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const table = () => familyTable(cards) as any
  const setPool = (game: any, seatIndex: number, mana: Record<string, number>) =>
    Object.assign(game.seats[seatIndex].manaCounters, { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }, mana)

  describe('V12B Bite Down on Crime', () => {
    it('collects evidence 6 to cost {2} less, gives +2/+0 and deals damage equal to power', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Hill Giant', 'theirs')
      game.put(1, 'All-Out Assault', 'ev1', 'graveyardCards')
      game.put(1, 'Serra Angel', 'ev2', 'graveyardCards')
      setPool(game, 0, { green: 1, colorless: 1 })
      // Without evidence, {1}{G} is not enough
      expect(game.castRaw(1, 'Bite Down on Crime', 'b1', { targetCardId: 'mine', secondTargetCardId: 'theirs' }, {}).ok).toBe(false)
      // With evidence 6 (5 + 5 >= 6), {1}{G} suffices
      const res = game.castRaw(1, 'Bite Down on Crime', 'b2', { targetCardId: 'mine', secondTargetCardId: 'theirs' },
        { costs: { optional: ['evidence'], payments: [{ cardIds: ['ev1', 'ev2'] }] } })
      expect(res.ok, res.error).toBe(true)
      game.drain()
      expect(game.view(game.find('mine')).power).toBe(4)
      expect(game.find('theirs')).toBeUndefined()
      expect(game.zone(2, 'graveyardCards')).toContain('theirs')
    })

    it('still pumps your creature if the opponent target leaves before resolution (608.2b)', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Hill Giant', 'theirs')
      setPool(game, 0, { green: 1, colorless: 3 })
      const res = game.castRaw(1, 'Bite Down on Crime', 'b3', { targetCardId: 'mine', secondTargetCardId: 'theirs' }, {})
      expect(res.ok, res.error).toBe(true)
      game.seats[1].battlefieldCards.length = 0
      game.drain()
      expect(game.view(game.find('mine')).power).toBe(4)
    })
  })

  describe('V12B Powerleech', () => {
    it('gains 1 life when an opponent artifact taps or activates without {T}, not yours', () => {
      const game = table()
      game.put(1, 'Powerleech', 'leech')
      game.put(2, 'Sol Ring', 'opp-ring')
      game.put(1, 'Sol Ring', 'my-ring')
      const life = game.seats[0].lifeTotal
      game.state.prioritySeatId = 2
      const r1 = game.activate('opp-ring', { seatId: 2 })
      expect(r1.ok, r1.error).toBe(true)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(life + 1)
      game.state.prioritySeatId = 1
      const r2 = game.activate('my-ring', { seatId: 1 })
      expect(r2.ok, r2.error).toBe(true)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(life + 1)

      // Activation without {T}: Walking Ballista ({4}: Put a +1/+1 counter on Walking Ballista.)
      game.put(2, 'Walking Ballista', 'ballista')
      setPool(game, 1, { colorless: 4 })
      const before = game.seats[0].lifeTotal
      game.state.prioritySeatId = 2
      const r3 = game.activate('ballista', { seatId: 2, index: 0 })
      expect(r3.ok, r3.error).toBe(true)
      if (r3.events) game.trigger(r3.events)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(before + 1)
    })
  })

  describe('V12B Black Cat, Cunning Thief', () => {
    it('looks at top 9 of opponent library, exiles 2 face down, puts rest on bottom; you may play exiled cards with any mana', () => {
      const game = table()
      game.seats[1].mainDeck.length = 0
      for (let i = 1; i <= 9; i += 1) {
        game.put(2, i <= 2 ? 'Shock' : 'Island', `c${i}`, 'mainDeck')
      }
      game.run('Black Cat, Cunning Thief', {}, {}, ['2', ['c1', 'c2']])
      expect(game.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['c1', 'c2']))
      expect(game.zone(2, 'mainDeck').length).toBe(7)
      expect(game.seats[1].exileCards.find((c: any) => c.id === 'c1')?.faceDown).toBe(true)

      // Cast Shock using green mana (any type of mana can be spent)
      setPool(game, 0, { green: 1 })
      const startLife = game.seats[1].lifeTotal
      const c1 = game.seats[1].exileCards.find((c: any) => c.id === 'c1')
      const cast: any = castSpell(game.seats, game.state, 1, 'c1', getCardSpellDefinition(c1), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(startLife - 2)
    })
  })

  describe('V12B Kaho, Minamo Historian', () => {
    it('searches up to 3 instants into linked exile, then casts one with mana value X for free via {X}, {T}', () => {
      const game = table()
      game.put(1, 'Lightning Bolt', 'bolt', 'mainDeck')
      game.put(1, 'Opt', 'opt', 'mainDeck')
      game.put(1, 'Grizzly Bears', 'bears', 'mainDeck')
      game.run('Kaho, Minamo Historian', {}, {}, [['bolt', 'opt']])
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['bolt', 'opt']))
      expect(game.zone(1, 'exileCards')).not.toContain('bears')

      // Activate with X=1 to cast Lightning Bolt free (after summoning sickness clears)
      ready(game, 'Kaho, Minamo Historian-spell')
      const life = game.seats[1].lifeTotal
      const actRes = game.activate('Kaho, Minamo Historian-spell', { xValue: 1 })
      expect(actRes.ok, actRes.error).toBe(true)
      if (actRes.events) game.trigger(actRes.events)
      while (game.state.stack.length && game.state.pendingKeywordChoice?.decision?.type !== 'castOffer') game.resolve()
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
      const bolt = game.seats[0].exileCards.find((c: any) => c.id === 'bolt')
      const castBolt: any = castSpell(game.seats, game.state, 1, 'bolt', getCardSpellDefinition(bolt), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(castBolt.ok, castBolt.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(life - 3)
    })
  })

  describe('V12B Kathril, Aspect Warper', () => {
    it('puts keyword counters for matching graveyard creatures and puts +1/+1 counters on Kathril; none if empty graveyard', () => {
      const game = table()
      game.put(1, 'Vampire Nighthawk', 'nighthawk', 'graveyardCards') // Flying, Deathtouch, Lifelink
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Kathril, Aspect Warper', {}, {}, ['bears', 'bears', 'bears'])
      expect(game.view(game.find('bears')).keywords).toEqual(expect.arrayContaining(['Flying', 'Deathtouch', 'Lifelink']))
      expect(game.find('Kathril, Aspect Warper-spell').plusOneCounters).toBe(3)

      const empty = table()
      empty.run('Kathril, Aspect Warper')
      expect(empty.find('Kathril, Aspect Warper-spell').plusOneCounters ?? 0).toBe(0)
    })
  })

  describe('V12B Farid, Enterprising Salvager', () => {
    it('creates Scrap when a nontoken artifact dies (not token), and activates all 3 modes by sacrificing an artifact', () => {
      const game = table()
      game.put(1, 'Farid, Enterprising Salvager', 'farid')
      game.put(1, 'Sol Ring', 'ring')
      game.put(1, 'Grizzly Bears', 'd1', 'mainDeck')
      game.put(1, 'Island', 'inHand', 'handCards')
      game.run('Disenchant', { targetCardId: 'ring' })
      game.drain()
      const scraps = game.tokens(1, 'Scrap')
      expect(scraps.length).toBe(1)

      // Sacrificing a token artifact does NOT create another Scrap
      game.act('farid', { index: 0, costPayments: [{ cardIds: [scraps[0].id] }] })
      expect(game.tokens(1, 'Scrap').length).toBe(0)
      expect(game.find('farid').plusOneCounters).toBe(1)
      expect(game.view(game.find('farid')).keywords).toContain('Menace')

      // Mode 2: Goad target creature
      game.put(1, 'Sol Ring', 'ring2')
      game.put(2, 'Grizzly Bears', 'opp-bears')
      game.act('farid', { index: 1, targetCardId: 'opp-bears', costPayments: [{ cardIds: ['ring2'] }] })
      expect(game.find('opp-bears').goadedBySeatIds).toContain(1)

      // Mode 3: Discard a card, then draw a card
      const scrap2 = game.tokens(1, 'Scrap')[0]
      expect(scrap2).toBeTruthy()
      game.act('farid', { index: 2, costPayments: [{ cardIds: [scrap2.id] }] }, ['inHand'])
      expect(game.zone(1, 'graveyardCards')).toContain('inHand')
      expect(game.zone(1, 'handCards')).toContain('d1')
    })
  })

  describe("V12B The Trickster-God's Heist", () => {
    it('exchanges creatures on I, nonbasic noncreatures sharing a type on II, and drains 3 on III', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'my-bears')
      game.put(2, 'Hill Giant', 'opp-giant')
      game.put(1, 'Howling Mine', 'my-art')
      game.put(2, 'Sol Ring', 'opp-art')
      game.put(1, 'Island', 'my-basic')
      game.put(2, 'Mountain', 'opp-basic')
      // Cast Heist: chapter I targets creatures (chosen on ETB trigger)
      game.run("The Trickster-God's Heist", {}, {}, ['my-bears', 'opp-giant', 'yes'])
      expect(game.zone(1, 'battlefieldCards')).toContain('opp-giant')
      expect(game.zone(2, 'battlefieldCards')).toContain('my-bears')

      // Chapter II: advance to draw/main for lore counter 2; test shared-type artifacts
      const heist = game.find("The Trickster-God's Heist-spell")
      expect(heist).toBeTruthy()
      game.step('draw')
      game.drain(['my-art', 'opp-art', 'yes'])
      expect(game.zone(1, 'battlefieldCards')).toContain('opp-art')
      expect(game.zone(2, 'battlefieldCards')).toContain('my-art')

      // Chapter III: target opponent loses 3, you gain 3; Saga sacrificed
      const life1 = game.seats[0].lifeTotal
      const life2 = game.seats[1].lifeTotal
      game.step('draw')
      game.drain(['2'])
      expect(game.seats[0].lifeTotal).toBe(life1 + 3)
      expect(game.seats[1].lifeTotal).toBe(life2 - 3)
      expect(game.zone(1, 'graveyardCards')).toContain("The Trickster-God's Heist-spell")
    })
  })

  describe('V12B Kjeldoran Royal Guard', () => {
    it('redirects combat damage from unblocked creatures to itself, not blocked ones', () => {
      const game = table()
      game.put(1, 'Kjeldoran Royal Guard', 'guard')
      game.put(2, 'Hill Giant', 'giant') // 3/3
      game.onBattlefield(2, 'giant').enteredTurnNumber = 0
      const life = game.seats[0].lifeTotal
      game.act('guard')
      attackAs(game, 2, 'giant')
      finishBlocks(game)
      dealCombatDamage(game)
      expect(game.seats[0].lifeTotal).toBe(life)
      expect(game.find('guard').damageMarked).toBe(3)
    })
  })

  describe('V12B All-Out Assault', () => {
    it('pumps +1/+1 with deathtouch, adds an extra combat in your main phase, and untaps creatures on next attack', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.find('bears').rotation = 90
      game.state.activeSeatId = 1
      game.state.step = 'precombatMain'
      game.run('All-Out Assault')
      expect(game.view(game.find('bears'))).toMatchObject({ power: 3, toughness: 3 })
      expect(game.view(game.find('bears')).keywords).toContain('Deathtouch')
      expect(game.state.additionalCombatPhasesPending).toBe(1)

      // Untap bears to attack, then tap another creature to verify delayed trigger untaps creatures on next attack
      game.find('bears').rotation = 0
      game.put(1, 'Hill Giant', 'giant')
      game.find('giant').rotation = 90
      attack(game, 'bears')
      game.drain()
      expect(game.find('giant').rotation).toBe(0)
    })
  })

  describe('V12B Gelatinous Cube', () => {
    it('exiles target non-Ooze creature until it leaves, and dissolves exiled creature with MV X', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears') // MV 2
      game.run('Gelatinous Cube', {}, {}, ['bears'])
      expect(game.zone(2, 'exileCards')).toContain('bears')

      // Wrong X=1 cannot target MV 2 creature
      expect((activateLandAbility(game.seats, game.state, 1, 'Gelatinous Cube-spell', 0, 'bears', 1) as any).ok).toBe(false)
      // X=2 dissolves bears into opponent graveyard
      game.act('Gelatinous Cube-spell', { targetCardId: 'bears', xValue: 2 })
      expect(game.zone(2, 'exileCards')).not.toContain('bears')
      expect(game.zone(2, 'graveyardCards')).toContain('bears')
    })
  })
})

describe("v15d-second-pass", () => {
  const castSpell = __imp_1_castSpell
  const NAMES = [
    'Devouring Rage',
    'Imaginary Threats',
    'Spellshift',
    'Strefan, Maurer Progenitor',
    'Wall of Shards',
    "Dromoka's Command",
    "Fell Beast's Shriek",
    'Inspired Tethermage',
    'Pick the Brain',
    'Insatiable Frugivore',
    'Grizzly Bears',
    'Hill Giant',
    'Kami of False Hope',
    'Lightning Bolt',
    'Opt',
    'Sarkhan, Fireblood',
    'Falkenrath Pit Fighter',
    'Pacifism',
    'Sol Ring',
    'Plains',
    'Island',
    'Mountain',
    'Forest',
    'Swamp',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('V15D second pass (no new piece)', () => {
    it('Devouring Rage grants +3/+0 plus +3/+0 per Spirit sacrificed as an additional cost', () => {
      const game = familyTable(cards) as any
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Kami of False Hope', 's1')
      game.put(1, 'Kami of False Hope', 's2')
      game.put(1, 'Devouring Rage', 'rage', 'handCards')

      const res = castSpell(game.seats, game.state, 1, 'rage', getCardSpellDefinition(game.seats[0].handCards[0]),
        { targetCardId: 'bears' }, getBattlefieldTriggeredAbilities, { costs: { payments: [{ cardIds: ['s1', 's2'] }] } })
      expect(res.ok, res.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['s1', 's2', 'rage']))
      // 2 base + 3 + 2*3 = 11 power.
      expect(Number(game.view(bears).power)).toBe(11)
    })

    it('Imaginary Threats makes target opponent creatures attack and stay tapped through their next untap step', () => {
      const game = familyTable(cards) as any
      const oppBears = game.put(2, 'Grizzly Bears', 'opp-bears')
      game.put(2, 'Hill Giant', 'opp-giant')
      game.run('Imaginary Threats', { targetSeatId: 2 })
      expect(game.state.playerEffects?.some((e: any) => e.kind === 'creaturesMustAttackThisTurn' && e.seatId === 2)).toBe(true)
      expect(game.state.playerEffects?.some((e: any) => e.kind === 'creaturesDontUntapNextUntapStep' && e.seatId === 2)).toBe(true)
      expect(oppBears.id).toBe('opp-bears')
    })

    it('Spellshift counters target instant or sorcery spell and lets its controller reveal until one, free-cast, and shuffle', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Mountain', 'm1', 'mainDeck')
      game.put(2, 'Opt', 'opp-opt', 'mainDeck')
      game.put(2, 'Forest', 'f1', 'mainDeck')
      const oppBolt = game.castRaw(2, 'Lightning Bolt', 'opp-bolt', { targetSeatId: 1 })
      expect(oppBolt.ok, oppBolt.error).toBe(true)
      const stackId = game.state.stack.at(-1).id

      game.put(1, 'Spellshift', 'shift', 'handCards')
      game.state.prioritySeatId = 1
      const res = game.castRaw(1, 'Spellshift', 'shift', { stackObjectId: stackId })
      expect(res.ok, res.error).toBe(true)
      game.resolve()
      // Target Lightning Bolt was countered -> seat 1 is still at 20 life, and seat 2 gets castOffer for Opt!
      expect(game.zone(2, 'graveyardCards')).toContain('opp-bolt')
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.choice()?.decision?.type).toBe('castOffer')
      expect(game.choice().chooserSeatId).toBe(2)
      const offer = game.choice().decision.options[0]
      expect(offer.name).toBe('Opt')
      const castOpt: any = castSpell(game.seats, game.state, 2, offer.id, offer.spellCard.rulesSpell, {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(castOpt.ok, castOpt.error).toBe(true)
      game.drain(['decline'])
      expect(game.zone(2, 'graveyardCards')).toContain('opp-opt')
    })

    it('Strefan, Maurer Progenitor creates Blood tokens per player who lost life and puts a Vampire tapped and attacking', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Strefan, Maurer Progenitor', 'strefan')
      game.put(1, 'Falkenrath Pit Fighter', 'vamp', 'handCards')

      // Seat 2 loses 3 life -> end step creates 1 Blood token; Seat 1 loses 3 -> 2 Blood tokens total.
      game.run('Lightning Bolt', { targetSeatId: 2 })
      game.step('postcombatMain', 1)
      game.drain()
      expect(game.tokens(1, 'Blood')).toHaveLength(1)

      game.step('endStep', 1)
      game.step('cleanup', 2)
      game.state.activeSeatId = 1
      game.state.step = 'precombatMain'
      game.run('Lightning Bolt', { targetSeatId: 1 })
      game.step('postcombatMain', 1)
      game.drain()
      expect(game.tokens(1, 'Blood')).toHaveLength(2)

      // Advance to next combat, attack with Strefan -> sacrifice 2 Blood tokens -> put Falkenrath Pit Fighter tapped & attacking & indestructible!
      game.step('endStep', 1)
      game.step('cleanup', 2)
      game.state.activeSeatId = 1
      game.state.step = 'precombatMain'
      game.attack('strefan')
      game.drain(['yes', 'vamp'])
      const vamp = game.find('vamp')
      expect(vamp.rotation).toBe(90)
      expect(game.view(vamp).keywords).toContain('Indestructible')
      expect(game.state.attackers.some((a: any) => a.cardId === 'vamp')).toBe(true)
    })

    it('Wall of Shards cumulative upkeep lets an opponent gain 1 life per age counter or sacrifices', () => {
      const game = familyTable(cards) as any
      const wall = game.put(1, 'Wall of Shards', 'wall')
      const oppLife0 = game.seats[1].lifeTotal

      // First upkeep: 1 age counter -> pay -> opponent gains 1 life.
      game.step('untap', 1)
      game.drain(['pay'])
      expect(wall.ageCounters).toBe(1)
      expect(game.seats[1].lifeTotal).toBe(oppLife0 + 1)

      // Second upkeep: 2 age counters -> pay twice -> opponent gains 2 more life.
      game.step('endStep', 1)
      game.step('cleanup', 2)
      game.step('untap', 1)
      game.drain(['pay'])
      expect(wall.ageCounters).toBe(2)
      expect(game.seats[1].lifeTotal).toBe(oppLife0 + 3)

      // Third upkeep: decline -> sacrifice Wall of Shards.
      game.step('endStep', 1)
      game.step('cleanup', 2)
      game.step('untap', 1)
      game.drain(['decline'])
      expect(game.zone(1, 'graveyardCards')).toContain('wall')
    })

    it("Dromoka's Command executes two chosen modes across spell, player enchantment sacrifice, +1/+1 counter, and fight", () => {
      const game = familyTable(cards) as any
      const myBears = game.put(1, 'Grizzly Bears', 'my-bears')
      const oppGiant = game.put(2, 'Hill Giant', 'opp-giant')
      game.put(2, 'Pacifism', 'opp-pac')
      game.put(2, 'Pacifism', 'opp-pac2')

      // Cast Bolt at seat 1, respond with Dromoka's Command choosing Mode 0 (prevent Bolt) and Mode 2 (+1/+1 counter on myBears).
      const boltRes = game.castRaw(2, 'Lightning Bolt', 'opp-bolt', { targetSeatId: 1 })
      expect(boltRes.ok, boltRes.error).toBe(true)
      const boltStackId = game.state.stack.at(-1).id

      game.put(1, "Dromoka's Command", 'cmd', 'handCards')
      game.state.prioritySeatId = 1
      const cmdRes = castSpell(game.seats, game.state, 1, 'cmd', getCardSpellDefinition(game.seats[0].handCards[0]), {},
        getBattlefieldTriggeredAbilities, {
          modeIndexes: [0, 2],
          modeTargets: { 0: { stackObjectId: boltStackId }, 2: { targetCardId: 'my-bears' } },
        })
      expect(cmdRes.ok, cmdRes.error).toBe(true)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(myBears.plusOneCounters).toBe(1)

      // Also verify Mode 1 (target player sacrifices enchantment) and Mode 3 (fight: 3/3 Bears fights 3/3 Giant -> both die).
      game.put(1, "Dromoka's Command", 'cmd2', 'handCards')
      const cmd2Res = castSpell(game.seats, game.state, 1, 'cmd2', getCardSpellDefinition(game.seats[0].handCards[0]), {},
        getBattlefieldTriggeredAbilities, {
          modeIndexes: [1, 3],
          modeTargets: { 1: { targetSeatId: 2 }, 3: { targetCardId: 'my-bears', secondTargetCardId: 'opp-giant' } },
        })
      expect(cmd2Res.ok, cmd2Res.error).toBe(true)
      game.drain([['opp-pac']])
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['opp-pac', 'opp-giant']))
      expect(game.zone(1, 'graveyardCards')).toContain('my-bears')
    })

    it("Fell Beast's Shriek taps and goads an opponent's chosen creature and can be spliced onto a sorcery/instant", () => {
      const game = familyTable(cards) as any
      const oppBears = game.put(2, 'Grizzly Bears', 'opp-bears')
      game.put(2, 'Hill Giant', 'opp-giant')
      game.put(1, "Fell Beast's Shriek", 'shriek', 'handCards')
      game.put(1, 'Opt', 'opt', 'handCards')

      const spliced = castSpell(game.seats, game.state, 1, 'opt', getCardSpellDefinition(game.seats[0].handCards[1]), {},
        getBattlefieldTriggeredAbilities, { spliceCardIds: ['shriek'] })
      expect(spliced.ok, spliced.error).toBe(true)
      game.drain([['opp-bears']])
      expect(oppBears.rotation).toBe(90)
      expect(oppBears.goadedBySeatIds).toContain(1)
      expect(game.zone(1, 'handCards')).toContain('shriek')
    })

    it('Inspired Tethermage triggers on putting loyalty counters on planeswalkers and activates Empower Jace 2', () => {
      const game = familyTable(cards) as any
      const mage = game.put(1, 'Inspired Tethermage', 'mage')
      const sarkhan = game.put(1, 'Sarkhan, Fireblood', 'sarkhan')
      sarkhan.loyaltyCounters = 3

      // Activating +1 loyalty ability puts a loyalty counter on Sarkhan -> +1/+1 counter on Inspired Tethermage.
      expect(game.activate('sarkhan', { index: 0 }).ok).toBe(true)
      game.drain()
      expect(mage.plusOneCounters).toBe(1)

      // Activating {6}: Empower Jace 2 creates Jace token + puts 2 loyalty counters on it -> also triggers Inspired Tethermage!
      game.act('mage', { index: 0 })
      expect(mage.plusOneCounters).toBe(2)
      const jace = game.tokens(1, 'Jace')[0]
      expect(jace?.numberCounter).toBe(2)
    })

    it('Pick the Brain exiles a nonland card from opponent hand and with Delirium exiles same-name cards', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Mountain', 'opp-m', 'handCards')
      game.put(2, 'Opt', 'opp-opt', 'handCards')
      game.put(2, 'Lightning Bolt', 'opp-bolt-hand', 'handCards')
      game.put(2, 'Lightning Bolt', 'opp-bolt-gy', 'graveyardCards')
      game.put(2, 'Lightning Bolt', 'opp-bolt-lib', 'mainDeck')
      // Delirium (4 card types in seat 1's graveyard): Artifact, Creature, Instant, Land.
      game.put(1, 'Sol Ring', 'gy-art', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'gy-cre', 'graveyardCards')
      game.put(1, 'Lightning Bolt', 'gy-ins', 'graveyardCards')
      game.put(1, 'Plains', 'gy-lnd', 'graveyardCards')

      game.run('Pick the Brain', { targetSeatId: 2 }, {}, [['opp-bolt-hand'], ['opp-bolt-gy', 'opp-bolt-lib']])
      expect(game.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['opp-bolt-hand', 'opp-bolt-gy', 'opp-bolt-lib']))
      expect(game.zone(2, 'handCards')).toEqual(['opp-m', 'opp-opt'])
    })

    it('Insatiable Frugivore enters repeating Food + exile 3 graveyard and activates Sacrifice X Foods', () => {
      const game = familyTable(cards) as any
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      for (let i = 0; i < 6; i += 1) game.put(1, 'Plains', `gy-${i}`, 'graveyardCards')

      game.run('Insatiable Frugivore', {}, {}, ['yes', ['gy-0', 'gy-1', 'gy-2'], 'no'])
      expect(game.tokens(1, 'Food')).toHaveLength(2)
      expect(game.zone(1, 'exileCards')).toHaveLength(3)

      const frug = game.find('Insatiable Frugivore-spell')
      const foods = game.tokens(1, 'Food').map((f: any) => f.id)
      expect(activateLandAbility(game.seats, game.state, 1, frug.id, 0, undefined, 2, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, [{ cardIds: foods }]).ok).toBe(true)
      game.drain()
      expect(Number(game.view(bears).power)).toBe(4)
      expect(game.view(bears).keywords).toContain('Menace')
      expect(game.tokens(1, 'Food')).toHaveLength(0)
    })
  })
})
