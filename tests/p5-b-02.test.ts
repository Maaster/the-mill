// Consolidated test suite (13 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { castSpell, playBasicLand, resolvePendingKeywordChoice, performStateBasedActions } from '../server/rules-engine.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { putCardIntoGraveyard } from '../server/rules-state/graveyard-moves.mjs'
import { ready, block, finishBlocks } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { resolveInspection, resolveLandcycling } from '../server/table/library-actions.mjs'
import { expireEndOfTurnEffects } from '../server/rules-state.mjs'
import { declareBlocker } from '../server/combat-rules.mjs'

describe("b14e-exile-counters-and-rest", () => {
  // B14E (8 cards): Tinybones, Bauble Burglar; Evelyn, the Covetous; Grolnok, the Omnivore;
  // Ian Malcolm, Chaotician; Lara Croft, Tomb Raider; Muse Vortex; Ghost of Ramirez DePietro;
  // Abyssal Harvester.
  const NAMES = [
    'Tinybones, Bauble Burglar', 'Evelyn, the Covetous', 'Grolnok, the Omnivore', 'Ian Malcolm, Chaotician',
    'Lara Croft, Tomb Raider', 'Muse Vortex', 'Ghost of Ramirez DePietro', 'Abyssal Harvester', 'Haldan, Avid Arcanist',
    'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Divination', 'Mox Amber', 'Island', 'Mountain', 'Forest',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const table = () => {
    const game = familyTable(cards) as any
    for (const seat of game.seats) {
      for (let i = 0; i < 10; i += 1) {
        seat.mainDeck.push({ ...structuredClone(cards.get('Island')), id: `lib-${seat.id}-${i}`, ownerSeatId: seat.id })
      }
    }
    return game
  }
  const onTop = (game: any, seatId: number, name: string, id: string) => {
    const c = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId, rotation: 0, damageMarked: 0 }
    game.seats[seatId - 1].mainDeck.push(c)
    return c
  }
  const castFrom = (game: any, seatId: number, card: any, sourceZone: string, targets: any = {}) => {
    game.state.prioritySeatId = seatId
    return castSpell(game.seats, game.state, seatId, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, { sourceZone }) as any
  }

  describe('B14E Tinybones, Bauble Burglar', () => {
    it('exiles opponent discarded cards with stash counters and lets you play them on your turn with any type mana', () => {
      const game = table()
      game.put(1, 'Tinybones, Bauble Burglar', 'tiny'); ready(game, 'tiny')
      game.put(2, 'Lightning Bolt', 'opp-bolt', 'handCards')
      const act = game.activate('tiny')
      expect(act.ok, act.error).toBe(true)
      game.resolve()
      if (game.state.pendingKeywordChoice) {
        const r: any = resolvePendingKeywordChoice(game.seats, game.state, 2, { value: 'opp-bolt' }, getBattlefieldTriggeredAbilities)
        expect(r.ok, r.error).toBe(true)
      }
      game.drain()
      const bolt = game.seats[1].exileCards.find((c: any) => c.id === 'opp-bolt')
      expect(bolt?.counters?.stash).toBe(1)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 }
      const cast = castFrom(game, 1, bolt, 'landImpulse', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
    })
  })

  describe('B14E Evelyn, the Covetous', () => {
    it('exiles top of each library with collection counters and lets you play one per turn with any color mana', () => {
      const game = table()
      onTop(game, 1, 'Lightning Bolt', 'my-bolt')
      onTop(game, 2, 'Lightning Bolt', 'opp-bolt')
      game.enter('Evelyn, the Covetous', 'evelyn'); game.drain()
      const oppBolt = game.seats[1].exileCards.find((c: any) => c.id === 'opp-bolt')
      const myBolt = game.seats[0].exileCards.find((c: any) => c.id === 'my-bolt')
      expect(oppBolt?.counters?.collection).toBe(1)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 0 }
      const cast1 = castFrom(game, 1, oppBolt, 'landImpulse', { targetSeatId: 2 })
      expect(cast1.ok, cast1.error).toBe(true)
      game.drain()
      // Second cast same turn is refused (once each turn).
      game.mana()
      expect(castFrom(game, 1, myBolt, 'landImpulse', { targetSeatId: 2 }).ok).toBe(false)
    })
  })

  describe('B14E Grolnok, the Omnivore', () => {
    it('mills 3 on Frog attack, exiles milled permanent cards with croak counters, and lets you play them', () => {
      const game = table()
      game.put(1, 'Grolnok, the Omnivore', 'grolnok'); ready(game, 'grolnok')
      onTop(game, 1, 'Grizzly Bears', 'm-bear')
      onTop(game, 1, 'Lightning Bolt', 'm-bolt')
      onTop(game, 1, 'Mountain', 'm-mtn')
      game.attack('grolnok'); game.drain()
      const bear = game.seats[0].exileCards.find((c: any) => c.id === 'm-bear')
      const mtn = game.seats[0].exileCards.find((c: any) => c.id === 'm-mtn')
      expect(bear?.counters?.croak).toBe(1)
      expect(mtn?.counters?.croak).toBe(1)
      // Nonpermanent (Lightning Bolt) stays in GY.
      expect(game.zone(1, 'graveyardCards')).toContain('m-bolt')
      game.mana()
      Object.assign(game.state, { step: 'postcombatMain', activeSeatId: 1, prioritySeatId: 1 })
      const playedLand = playBasicLand(game.seats, game.state, 1, 'm-mtn', { sourceZone: 'landImpulse' }) as any
      expect(playedLand.ok, playedLand.error).toBe(true)
      const castBear = castFrom(game, 1, bear, 'landImpulse')
      expect(castBear.ok, castBear.error).toBe(true)
    })
  })

  describe('B14E Ian Malcolm, Chaotician', () => {
    it('exiles top card on a player\'s second draw and lets the active player cast spells they don\'t own with any type mana', () => {
      const game = table()
      game.put(1, 'Ian Malcolm, Chaotician', 'ian')
      onTop(game, 2, 'Lightning Bolt', 'opp-bolt')
      game.trigger([{ type: 'card-drawn', seatId: 2, cardId: 'd1' }, { type: 'card-drawn', seatId: 2, cardId: 'd2' }])
      game.drain()
      const bolt = game.seats[1].exileCards.find((c: any) => c.id === 'opp-bolt')
      expect(bolt?.exiledWithCardId).toBe('ian')
      // Active player (seat 1) doesn't own opp-bolt -> can cast with colorless mana!
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 }
      const cast = castFrom(game, 1, bolt, 'landImpulse', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
    })
  })

  describe('B14E Lara Croft, Tomb Raider', () => {
    it('exiles legendary artifact from GY with discovery counter on attack, lets you play it this turn, and Raid makes a Treasure', () => {
      const game = table()
      game.put(1, 'Lara Croft, Tomb Raider', 'lara'); ready(game, 'lara')
      game.put(1, 'Mox Amber', 'mox', 'graveyardCards')
      game.attack('lara'); game.drain(['mox'])
      const mox = game.seats[0].exileCards.find((c: any) => c.id === 'mox')
      expect(mox?.counters?.discovery).toBe(1)
      game.runTo('endOfCombat'); game.drain()
      expect(game.tokens(1, 'Treasure').length).toBe(1)
      Object.assign(game.state, { step: 'postcombatMain', activeSeatId: 1, prioritySeatId: 1 })
      const cast = castFrom(game, 1, mox, 'landImpulse')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('mox')
    })
  })

  describe('B14E Muse Vortex', () => {
    it('exiles top X, offers casting 1 instant/sorcery MV<=X free, puts remaining instant/sorceries in hand and rest on bottom', () => {
      const game = table()
      onTop(game, 1, 'Grizzly Bears', 'v-bear')
      onTop(game, 1, 'Divination', 'v-div')     // MV 3
      onTop(game, 1, 'Lightning Bolt', 'v-bolt') // MV 1
      const res = game.cast('Muse Vortex', {}, { xValue: 3 })
      expect(res.ok, res.error).toBe(true)
      game.trigger(res.events ?? [])
      game.resolve()
      // Cast Lightning Bolt free!
      const bolt = game.seats[0].exileCards.find((c: any) => c.id === 'v-bolt')
      const castBolt = castFrom(game, 1, bolt, 'effect', { targetSeatId: 2 })
      expect(castBolt.ok, castBolt.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.zone(1, 'handCards')).toContain('v-div')
      expect(game.seats[0].mainDeck[0].id).toBe('v-bear')
    })
  })

  describe('B14E Ghost of Ramirez DePietro', () => {
    it('returns a card discarded or milled this turn from a GY to its owner\'s hand on combat damage', () => {
      const game = table()
      game.put(1, 'Ghost of Ramirez DePietro', 'ghost'); ready(game, 'ghost')
      const disc = { ...structuredClone(cards.get('Lightning Bolt')), id: 'disc-bolt', ownerSeatId: 1 }
      putCardIntoGraveyard(game.seats[0], disc, { from: 'hand', seats: game.seats, turnState: game.state })
      game.attack('ghost'); game.dealCombatDamage(); game.drain(['disc-bolt'])
      expect(game.zone(1, 'handCards')).toContain('disc-bolt')
    })
  })

  describe('B14E Abyssal Harvester', () => {
    it('exiles a creature put into GY this turn, creates a Nightmare token copy, and exiles other Nightmare tokens', () => {
      const game = table()
      game.put(1, 'Abyssal Harvester', 'harv'); ready(game, 'harv')
      const bear = { ...structuredClone(cards.get('Grizzly Bears')), id: 'dead-bear', ownerSeatId: 1 }
      putCardIntoGraveyard(game.seats[0], bear, { from: 'battlefield', seats: game.seats, turnState: game.state })
      game.act('harv', { targetCardId: 'dead-bear' })
      expect(game.zone(1, 'exileCards')).toContain('dead-bear')
      const tokens = game.seats[0].battlefieldCards.filter((c: any) => c.isToken)
      expect(tokens.length).toBe(1)
      expect(tokens[0].type_line).toContain('Nightmare')
      // Second activation exiles the first Nightmare token!
      const giant = { ...structuredClone(cards.get('Hill Giant')), id: 'dead-giant', ownerSeatId: 1 }
      putCardIntoGraveyard(game.seats[0], giant, { from: 'battlefield', seats: game.seats, turnState: game.state })
      game.find('harv').rotation = 0
      game.act('harv', { targetCardId: 'dead-giant' })
      const tokens2 = game.seats[0].battlefieldCards.filter((c: any) => c.isToken)
      expect(tokens2.length).toBe(1)
      expect(tokens2[0].name).toBe('Hill Giant')
    })
  })

  describe('B14E Haldan, Avid Arcanist', () => {
    it('lets you play lands and cast noncreature spells (not creatures) you exiled with fetch counters using any color mana', () => {
      const game = table()
      game.put(1, 'Haldan, Avid Arcanist', 'haldan')
      const bolt = game.put(2, 'Lightning Bolt', 'f-bolt', 'exileCards')
      bolt.counters = { fetch: 1 }; bolt.exiledBySeatId = 1
      const bear = game.put(2, 'Grizzly Bears', 'f-bear', 'exileCards')
      bear.counters = { fetch: 1 }; bear.exiledBySeatId = 1
      // Creature refused!
      game.mana()
      expect(castFrom(game, 1, bear, 'landImpulse').ok).toBe(false)
      // Noncreature allowed with any color mana ({G} for Lightning Bolt)!
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 0 }
      const cast = castFrom(game, 1, bolt, 'landImpulse', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
    })
  })
})

describe("b15d-player-facts-and-triggers", () => {
  // B15D: Imposing Grandeur, River Song.
  const NAMES = [
    'Imposing Grandeur', 'River Song',
    'Craw Wurm', 'Grizzly Bears', 'Island', 'Mountain', 'Forest',
    'Opt', 'Consider', 'Rampant Growth',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function setDeck(game: any, seatId: number, entries: [string, string][]) {
    const seat = game.seats[seatId - 1]
    seat.mainDeck = []
    for (const [name, id] of entries) game.put(seatId, name, id, 'mainDeck')
  }

  describe('B15D Imposing Grandeur', () => {
    it('lets each player optionally discard their hand and draw equal to their commander\'s greatest mana value', () => {
      const game = familyTable(cards) as any
      // Seat 1 has a 6-MV commander (Craw Wurm) on battlefield, seat 2 has a 2-MV commander in command zone
      const cmd1 = game.put(1, 'Craw Wurm', 'cmd1')
      cmd1.isCommander = true
      game.seats[0].commanderCardIds = ['cmd1']
      const cmd2 = game.put(2, 'Grizzly Bears', 'cmd2', 'battlefieldCards')
      cmd2.isCommander = true
      game.seats[1].commanderCardIds = ['cmd2']

      game.put(1, 'Island', 'h1', 'handCards')
      game.put(2, 'Mountain', 'h2', 'handCards')
      setDeck(game, 1, [
        ['Island', 'd1'], ['Island', 'd2'], ['Island', 'd3'],
        ['Island', 'd4'], ['Island', 'd5'], ['Island', 'd6'],
      ])
      setDeck(game, 2, [['Mountain', 'o1'], ['Mountain', 'o2']])

      // Seat 1 says yes (discards h1, draws 6); Seat 2 says no (keeps h2)
      game.run('Imposing Grandeur', {}, {}, ['yes', 'no'])
      expect(game.zone(1, 'graveyardCards')).toContain('h1')
      expect(game.zone(1, 'handCards').length).toBe(6)
      expect(game.zone(2, 'handCards')).toEqual(['h2'])
    })
  })

  describe('B15D River Song', () => {
    it('draws from the bottom of your library instead of the top, and triggers on opponent scry, surveil, and search', () => {
      const game = familyTable(cards) as any
      const river = game.put(1, 'River Song', 'river') // 2/2
      setDeck(game, 1, [['Craw Wurm', 'bottomCard'], ['Island', 'topCard']])
      setDeck(game, 2, [['Forest', 'oppForest'], ['Island', 'oppTop1'], ['Mountain', 'oppTop2']])

      // Meet in Reverse: draw step draws bottomCard instead of topCard
      game.step('upkeep', 1)
      game.drain()
      expect(game.zone(1, 'handCards')).toEqual(['bottomCard'])
      expect(game.zone(1, 'mainDeck')).toEqual(['topCard'])

      // Opponent scries (Opt): River Song gets +1/+1 (3/3) and deals 3 to seat 2 (20 -> 17)
      game.state.step = 'precombatMain'; game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      const opt = game.cast('Opt', {}, {}, 2)
      expect(opt.ok, opt.error).toBe(true)
      game.trigger(opt.events ?? []); game.resolve()
      const scryDone: any = resolveInspection(game.seats[1], ['top'], [0])
      expect(scryDone.ok, scryDone.error).toBe(true)
      delete game.state.pendingInspectionSeatId
      game.trigger([{ type: 'scry-completed', seatId: 2, count: 1 }])
      game.drain()
      expect(river.plusOneCounters).toBe(1)
      expect(game.seats[1].lifeTotal).toBe(17)

      // Opponent surveils (Consider): River Song gets +1/+1 (4/4) and deals 4 to seat 2 (17 -> 13)
      const cons = game.cast('Consider', {}, {}, 2)
      expect(cons.ok, cons.error).toBe(true)
      game.trigger(cons.events ?? []); game.resolve()
      const survDone: any = resolveInspection(game.seats[1], ['top'], [0])
      expect(survDone.ok, survDone.error).toBe(true)
      delete game.state.pendingInspectionSeatId
      game.trigger([{ type: 'surveil-completed', seatId: 2, count: 1 }])
      game.drain()
      expect(river.plusOneCounters).toBe(2)
      expect(game.seats[1].lifeTotal).toBe(13)

      // Opponent searches library (Rampant Growth): River Song gets +1/+1 (5/5) and deals 5 to seat 2 (13 -> 8)
      const rg = game.cast('Rampant Growth', {}, {}, 2)
      expect(rg.ok, rg.error).toBe(true)
      game.trigger(rg.events ?? []); game.resolve()
      const searchDone: any = resolveLandcycling(game.seats[1], 'oppForest', Math.random, false, game.state, game.seats)
      expect(searchDone.ok, searchDone.error).toBe(true)
      game.trigger([{ type: 'library-searched', seatId: 2 }])
      game.drain()
      expect(river.plusOneCounters).toBe(3)
      expect(game.seats[1].lifeTotal).toBe(8)
    })
  })
})

describe("b16a-granted-keywords", () => {
  // B16A (round 42): keywords granted by statics and effects that the engine reads as triggers (server/engine/keyword-counters.mjs).
  let cards: Map<string, any>
  const NAMES = ['Sidewinder Sliver', 'Hunter Sliver', 'Legion Loyalty', 'Cybermen Squadron', 'Afterlife Insurance', 'Rapid Fire',
    'Aragorn, Hornburg Hero', 'Emissary of Soulfire', 'Indebted Spirit', 'Grizzly Bears', 'Hill Giant', 'Muscle Sliver', 'Ornithopter',
    'Island', 'Craw Wurm', 'Silvercoat Lion']
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    // loadCommanderCardMap leaves out keywordValues (RULES.md §4.5).
    cards.get('Indebted Spirit').keywordValues = { Afterlife: 1 }
    cards.get('Afterlife Insurance').keywordValues = { Afterlife: 1 }
    cards.get('Rapid Fire').keywordValues = { Rampage: 2 }
  })
  const table = () => familyTable(cards) as any
  const size = (game: any, id: string) => { const view = game.view(game.find(id)); return [view.power, view.toughness] }
  const addThirdSeat = (game: any) => {
    game.seats.push({ id: 3, resumeToken: 'seat-3', lifeTotal: 20, occupied: true, handCards: [], battlefieldCards: [], graveyardCards: [],
      exileCards: [], mainDeck: [], manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } })
  }

  describe('B16A Sidewinder Sliver', () => {
    it('gives every Sliver flanking: a non-flanking blocker of a Sliver gets -1/-1', () => {
      const game = table()
      game.put(1, 'Sidewinder Sliver', 'side'); game.put(1, 'Muscle Sliver', 'muscle'); game.put(2, 'Hill Giant', 'giant')
      expect(game.view(game.find('muscle')).keywords).toContain('Flanking')
      game.attack('muscle'); game.runTo('declareBlockers')
      block(game, 'giant', 'muscle'); finishBlocks(game); game.drain()
      expect(size(game, 'giant')).toEqual([2, 2])
    })
    it('does not give a non-Sliver flanking', () => {
      const game = table()
      game.put(1, 'Sidewinder Sliver', 'side'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      expect(game.view(game.find('bears')).keywords).not.toContain('Flanking')
      game.attack('bears'); game.runTo('declareBlockers')
      block(game, 'giant', 'bears'); finishBlocks(game); game.drain()
      expect(size(game, 'giant')).toEqual([3, 3])
    })
  })

  describe('B16A Hunter Sliver', () => {
    it('gives an attacking Sliver provoke: the targeted creature untaps and must block it', () => {
      const game = table()
      game.put(1, 'Hunter Sliver', 'hunter'); game.put(2, 'Hill Giant', 'giant')
      game.find('giant').tapped = true
      game.attack('hunter'); game.drain(['giant'])
      const triggers = (game.state.provokeBlockRequirements ?? [])
      expect(triggers).toEqual([expect.objectContaining({ attackerCardId: 'hunter', blockerCardId: 'giant', defendingSeatId: 2 })])
    })
    it('gives a non-Sliver no provoke', () => {
      const game = table()
      game.put(1, 'Hunter Sliver', 'hunter'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      game.attack('bears'); game.drain()
      expect(game.state.provokeBlockRequirements ?? []).toEqual([])
    })
  })

  describe('B16A Legion Loyalty and Cybermen Squadron (granted myriad)', () => {
    it('Legion Loyalty: an attacking creature makes a token copy attacking each other opponent', () => {
      const game = table(); addThirdSeat(game)
      game.put(1, 'Legion Loyalty', 'loyalty'); game.put(1, 'Grizzly Bears', 'bears')
      expect(game.view(game.find('bears')).keywords).toContain('Myriad')
      game.attack('bears'); game.pass(3); game.drain()
      const copies = game.seats[0].battlefieldCards.filter((card: any) => card.isToken && card.name === 'Grizzly Bears')
      expect(copies).toHaveLength(1)
      expect(game.state.attackers.some((attack: any) => attack.cardId === copies[0].id && attack.defenderSeatId === 3)).toBe(true)
    })
    it('Legion Loyalty: an opponent\'s creature has no myriad', () => {
      const game = table(); addThirdSeat(game)
      game.put(1, 'Legion Loyalty', 'loyalty'); game.put(2, 'Grizzly Bears', 'theirs')
      expect(game.view(game.find('theirs')).keywords).not.toContain('Myriad')
    })
    it('Cybermen Squadron: nonlegendary artifact creatures you control have myriad, other creatures not', () => {
      const game = table(); addThirdSeat(game)
      game.put(1, 'Cybermen Squadron', 'cyber'); game.put(1, 'Ornithopter', 'thopter'); game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Ornithopter', 'theirs')
      expect(game.view(game.find('cyber')).keywords).toContain('Myriad')
      expect(game.view(game.find('thopter')).keywords).toContain('Myriad')
      expect(game.view(game.find('bears')).keywords).not.toContain('Myriad')
      expect(game.view(game.find('theirs')).keywords).not.toContain('Myriad')
      game.attack('thopter'); game.pass(3); game.drain()
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.isToken && card.name === 'Ornithopter')).toHaveLength(1)
    })
  })

  describe('B16A Afterlife Insurance', () => {
    it('gives creatures you control afterlife 1 this turn and draws: two dying creatures make two Spirits', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Silvercoat Lion', 'lion')
      const hand = game.seats[0].handCards.length
      game.run('Afterlife Insurance', {}, { hybridManaPayments: ['black'] })
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      expect(game.seats[0].manaCounters.white + game.seats[0].manaCounters.black).toBe(39)
      game.kill('bears'); game.drain(); game.kill('giant'); game.drain(); game.kill('lion'); game.drain()
      expect(game.tokens(1, 'Spirit')).toHaveLength(2)
      expect(game.tokens(2, 'Spirit')).toHaveLength(0)
    })
    it('lasts only until end of turn', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Afterlife Insurance', {}, { hybridManaPayments: ['white'] })
      expireEndOfTurnEffects(game.state, game.seats)
      game.kill('bears'); game.drain()
      expect(game.tokens(1, 'Spirit')).toHaveLength(0)
    })
  })

  describe('B16A Rapid Fire', () => {
    it('gives first strike and rampage 2: blocked by two creatures it gets +2/+2', () => {
      const game = table()
      game.put(1, 'Craw Wurm', 'wurm'); game.put(2, 'Grizzly Bears', 'b1'); game.put(2, 'Silvercoat Lion', 'b2')
      game.run('Rapid Fire', { targetCardId: 'wurm' })
      expect(game.seats[0].manaCounters.white).toBe(19)
      expect(game.view(game.find('wurm')).keywords).toEqual(expect.arrayContaining(['First strike', 'Rampage']))
      game.attack('wurm'); game.runTo('declareBlockers')
      block(game, 'b1', 'wurm'); block(game, 'b2', 'wurm'); finishBlocks(game); game.drain()
      expect(size(game, 'wurm')).toEqual([8, 6])
    })
    it('can\'t be cast after blockers are declared', () => {
      const game = table()
      game.put(1, 'Craw Wurm', 'wurm'); game.put(2, 'Grizzly Bears', 'b1')
      game.attack('wurm'); game.runTo('declareBlockers')
      block(game, 'b1', 'wurm'); finishBlocks(game)
      expect(game.cast('Rapid Fire', { targetCardId: 'wurm' }).ok).toBe(false)
    })
  })

  describe('B16A Aragorn, Hornburg Hero', () => {
    it('attacking creatures have first strike and renown 1; a renowned one doubles its counters on combat damage', () => {
      const game = table()
      game.put(1, 'Aragorn, Hornburg Hero', 'aragorn'); game.put(1, 'Grizzly Bears', 'bears')
      expect(game.view(game.find('bears')).keywords).not.toContain('Renown')
      game.attack('bears'); game.drain()
      expect(game.view(game.find('bears')).keywords).toEqual(expect.arrayContaining(['First Strike', 'Renown']))
      game.runTo('endOfCombat'); game.drain()
      expect(game.find('bears').isRenowned).toBe(true)
      expect(game.find('bears').plusOneCounters ?? game.find('bears').counters?.['+1/+1']).toBe(1)
      expect(game.seats[1].lifeTotal).toBe(18)
      // Next combat: already renowned: renown doesn't trigger, Aragorn doubles: 1 -> 2.
      game.find('bears').plusOneCounters = 2; game.find('bears').rotation = 0
      game.attack('bears'); game.drain(); game.runTo('endOfCombat'); game.drain()
      expect(game.find('bears').plusOneCounters).toBe(4)
    })
    it('a non-attacking creature has neither first strike nor renown', () => {
      const game = table()
      game.put(1, 'Aragorn, Hornburg Hero', 'aragorn'); game.put(1, 'Grizzly Bears', 'bears')
      expect(game.view(game.find('bears')).keywords).not.toContain('First Strike')
    })
  })

  describe('B16A Emissary of Soulfire', () => {
    it('enters with three energy; paying {E}{E} puts an exalted counter, which pumps a creature attacking alone', () => {
      const game = table()
      game.enter('Emissary of Soulfire', 'emissary'); game.drain()
      expect(game.seats[0].energyCounters).toBe(3)
      game.put(1, 'Grizzly Bears', 'bears')
      game.act('emissary', { targetCardId: 'bears' })
      expect(game.seats[0].energyCounters).toBe(1)
      expect(game.find('bears').exaltedCounters ?? game.find('bears').counters?.exalted).toBe(1)
      expect(game.activate('emissary', { targetCardId: 'bears' }).ok).toBe(false)
      game.find('bears').exaltedCounters = 2
      game.attack('bears'); game.drain()
      expect(size(game, 'bears')).toEqual([4, 4])
    })
    it('can\'t target an opponent\'s creature, nor be activated at instant speed', () => {
      const game = table()
      game.put(1, 'Emissary of Soulfire', 'emissary'); game.seats[0].energyCounters = 4
      game.put(2, 'Grizzly Bears', 'theirs'); game.put(1, 'Grizzly Bears', 'bears')
      expect(game.activate('emissary', { targetCardId: 'theirs' }).ok).toBe(false)
      game.state.step = 'upkeep'
      expect(game.activate('emissary', { targetCardId: 'bears' }).ok).toBe(false)
    })
  })

  describe('B16A Indebted Spirit', () => {
    it('bestowed for {2}{W}: enchanted creature gets +1/+1 and has afterlife 1', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Indebted Spirit', { targetCardId: 'bears' }, { bestow: true })
      expect(game.seats[0].manaCounters.white).toBe(19)
      expect(Object.values(game.seats[0].manaCounters as Record<string, number>).reduce((a, b) => a + b, 0)).toBe(117)
      expect(size(game, 'bears')).toEqual([3, 3])
      game.kill('bears'); game.drain()
      expect(game.tokens(1, 'Spirit')).toHaveLength(1)
    })
    it('as a creature has afterlife 1 of its own; a creature it does not enchant has none', () => {
      const game = table()
      game.put(1, 'Indebted Spirit', 'spirit'); game.put(1, 'Grizzly Bears', 'bears')
      game.kill('bears'); game.drain()
      expect(game.tokens(1, 'Spirit')).toHaveLength(0)
      game.kill('spirit'); game.drain()
      expect(game.tokens(1, 'Spirit')).toHaveLength(1)
    })
  })
})

describe("b16b-cumulative-upkeep", () => {
  // B16B (round 42): cumulative upkeep variants ({S}, age-counter quantities, a granted cumulative upkeep, "whenever you pay ... cumulative upkeep").
  let cards: Map<string, any>
  const NAMES = ['Glacial Plating', 'Magmatic Core', 'Mana Chains', 'Breath of Dreams', "Hibernation's End", 'Grizzly Bears', 'Hill Giant',
    'Craw Wurm', 'Silvercoat Lion', 'Island', 'Llanowar Elves']
  const ZERO = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    // loadCommanderCardMap leaves out keywordCosts (RULES.md §4.5): the catalog's cumulative upkeep costs.
    cards.get('Glacial Plating').keywordCosts = { 'Cumulative upkeep': { ...ZERO, generic: 0, snow: 1 } }
    cards.get('Magmatic Core').keywordCosts = { 'Cumulative upkeep': { ...ZERO, generic: 1 } }
    cards.get('Breath of Dreams').keywordCosts = { 'Cumulative upkeep': { ...ZERO, generic: 0, blue: 1 } }
    cards.get("Hibernation's End").keywordCosts = { 'Cumulative upkeep': { ...ZERO, generic: 1 } }
  })
  const table = () => familyTable(cards) as any
  const size = (game: any, id: string) => { const view = game.view(game.find(id)); return [view.power, view.toughness] }
  const pool = (game: any, mana: Record<string, number>, seatId = 1) => { game.seats[seatId - 1].manaCounters = { ...ZERO, ...mana } }
  const total = (game: any, seatId = 1) => Object.values(game.seats[seatId - 1].manaCounters as Record<string, number>).reduce((a, b) => a + b, 0)
  // The mana pool empties as the steps change: the payment's mana is set in the upkeep, then the choices are answered.
  const upkeep = (game: any, answers: string[] = [], seatId = 1, mana: Record<string, number> = {}, snow?: Record<string, number>) => {
    game.step('untap', seatId); pool(game, mana, seatId); if (snow) game.seats[seatId - 1].snowManaCounters = snow; game.drain(answers)
  }

  describe('B16B Glacial Plating', () => {
    it('is cast for {2}{W}{W} on a creature: +3/+3 per age counter, its {S} upkeep paid with snow mana for each counter', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Glacial Plating', { targetCardId: 'bears' })
      expect(game.seats[0].manaCounters.white).toBe(18)
      expect(total(game)).toBe(116)
      const plating = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Glacial Plating')
      expect(size(game, 'bears')).toEqual([2, 2])
      upkeep(game, ['pay'], 1, { blue: 1 }, { blue: 1 })
      expect(plating.ageCounters).toBe(1)
      expect(game.seats[0].manaCounters.blue).toBe(0)
      expect(size(game, 'bears')).toEqual([5, 5])
      // Two age counters: two snow mana.
      upkeep(game, ['pay'], 1, { blue: 2 }, { blue: 2 })
      expect(plating.ageCounters).toBe(2)
      expect(size(game, 'bears')).toEqual([8, 8])
    })
    it('can\'t be paid with mana that is not from a snow source: it is sacrificed', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      const plating = game.put(1, 'Glacial Plating', 'plating'); plating.attachedToCardId = 'bears'
      upkeep(game, ['decline'], 1, { blue: 3 }, {})
      expect(game.find('plating')).toBeUndefined()
      expect(game.seats[0].manaCounters.blue).toBe(3)
      expect(size(game, 'bears')).toEqual([2, 2])
    })
  })

  describe('B16B Magmatic Core', () => {
    it('deals X damage divided among target creatures at your end step, X its age counters (two counters: 1 and 1)', () => {
      const game = table()
      const core = game.put(1, 'Magmatic Core', 'core')
      game.put(2, 'Grizzly Bears', 'b1'); game.put(2, 'Silvercoat Lion', 'b2')
      ;(globalThis as any).__dbg2 = true; upkeep(game, ['pay'], 1, { colorless: 1 })
      expect(core.ageCounters).toBe(1)
      upkeep(game, ['pay'], 1, { colorless: 2 })
      expect(core.ageCounters).toBe(2)
      expect(total(game)).toBe(0)
      game.step('postcombatMain'); game.drain([['b1', 'b2'], '1,1'])
      expect(game.find('b1').damageMarked).toBe(1)
      expect(game.find('b2').damageMarked).toBe(1)
    })
    it('is sacrificed when its upkeep is not paid', () => {
      const game = table()
      game.put(1, 'Magmatic Core', 'core')
      upkeep(game, ['decline'])
      expect(game.find('core')).toBeUndefined()
    })
  })

  describe('B16B Mana Chains', () => {
    it('gives the enchanted creature cumulative upkeep {1}: its controller pays once per age counter or sacrifices it', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      game.run('Mana Chains', { targetCardId: 'giant' })
      expect(game.seats[0].manaCounters.blue).toBe(19)
      // Seat 1's upkeep: the creature is seat 2's, nothing happens.
      upkeep(game)
      expect(game.find('giant').ageCounters ?? 0).toBe(0)
      upkeep(game, ['pay'], 2, { colorless: 1 })
      expect(game.find('giant').ageCounters).toBe(1)
      expect(total(game, 2)).toBe(0)
      upkeep(game, ['decline'], 2, { colorless: 1 })
      expect(game.find('giant')).toBeUndefined()
      expect(game.seats[1].graveyardCards.some((card: any) => card.id === 'giant')).toBe(true)
    })
  })

  describe('B16B Breath of Dreams', () => {
    it('has cumulative upkeep {U}; green creatures have cumulative upkeep {1}, other creatures not', () => {
      const game = table()
      game.put(1, 'Breath of Dreams', 'breath')
      game.put(1, 'Llanowar Elves', 'elves'); game.put(1, 'Hill Giant', 'giant')
      upkeep(game, ['pay', 'pay'], 1, { blue: 1, colorless: 1 })
      expect(game.find('breath').ageCounters).toBe(1)
      expect(game.find('elves').ageCounters).toBe(1)
      expect(game.find('giant').ageCounters ?? 0).toBe(0)
      expect(total(game)).toBe(0)
      // Next upkeep, two counters each: neither is paid, both are sacrificed.
      upkeep(game, ['decline', 'decline'])
      expect(game.find('breath')).toBeUndefined()
      expect(game.find('elves')).toBeUndefined()
      expect(game.find('giant')).toBeTruthy()
    })
  })

  // The live server answers a decision with the battlefield's trigger definitions (server.mjs), so an event of the resumed effect
  // (the cumulative upkeep payment) triggers.
  const payUpkeep = (game: any, mana: Record<string, number>, answers: string[]) => {
    game.step('untap', 1); pool(game, mana)
    game.resolve()
    const choice = game.state.pendingKeywordChoice
    expect(choice?.decision?.type).toBe('payCost')
    const answered: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'pay' }, getBattlefieldTriggeredAbilities)
    expect(answered.ok, answered.error).toBe(true)
    game.drain(answers)
  }

  describe("B16B Hibernation's End", () => {
    it('when its upkeep is paid, may search for a creature card with mana value equal to its age counters', () => {
      const game = table()
      game.put(1, "Hibernation's End", 'end')
      game.put(1, 'Grizzly Bears', 'deck-bears', 'mainDeck'); game.put(1, 'Craw Wurm', 'deck-wurm', 'mainDeck')
      payUpkeep(game, { colorless: 1 }, ['no'])
      expect(game.seats[0].battlefieldCards.some((card: any) => card.name === 'Grizzly Bears')).toBe(false)
      payUpkeep(game, { colorless: 2 }, ['yes', 'deck-bears'])
      expect(game.find('deck-bears')).toBeTruthy()
      expect(game.seats[0].mainDeck.some((card: any) => card.id === 'deck-wurm')).toBe(true)
    })
    it('does not trigger when the upkeep is not paid', () => {
      const game = table()
      game.put(1, "Hibernation's End", 'end')
      game.put(1, 'Grizzly Bears', 'deck-bears', 'mainDeck')
      upkeep(game, ['decline'])
      expect(game.find('end')).toBeUndefined()
      expect(game.state.stack).toHaveLength(0)
      expect(game.find('deck-bears')).toBeUndefined()
    })
  })
})

describe("b16c-aura-filters-and-returns", () => {
  // B16C (round 42): Aura enchant filters (enchantedByAnotherAura) and Auras / Equipment returned from a graveyard attached (aura-filters.mjs).
  let cards: Map<string, any>
  const NAMES = ['Consecrate Land', 'Daybreak Coronet', 'Unfinished Business', 'One Last Job', 'Forum Filibuster', 'Mantle of the Ancients',
    'Grizzly Bears', 'Hill Giant', 'Rancor', 'Bonesplitter', 'Wild Growth', "Smuggler's Copter", 'Forest', 'Shatter', 'Stone Rain', 'Pacifism', 'Island']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const size = (game: any, id: string) => { const view = game.view(game.find(id)); return [view.power, view.toughness] }
  const attach = (game: any, seatId: number, name: string, id: string, host: string) => { const card = game.put(seatId, name, id); card.attachedToCardId = host; return card }
  const sba = (game: any) => (performStateBasedActions as any)(game.seats, game.state)

  describe('B16C Consecrate Land', () => {
    it('gives the enchanted land indestructible: Stone Rain does not destroy it', () => {
      const game = table()
      game.put(2, 'Forest', 'forest')
      game.run('Consecrate Land', { targetCardId: 'forest' })
      expect(game.seats[0].manaCounters.white).toBe(19)
      expect(game.view(game.find('forest')).keywords).toContain('Indestructible')
      game.state.activeSeatId = 2
      const rain = game.cast('Stone Rain', { targetCardId: 'forest' }, {}, 2)
      expect(rain.ok, rain.error).toBe(true); game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('Stone Rain-spell')
      expect(game.find('forest')).toBeTruthy()
    })
    it('the land can\'t be enchanted by other Auras: Wild Growth can\'t target it; another land can be', () => {
      const game = table()
      game.put(1, 'Forest', 'forest'); game.put(1, 'Forest', 'other')
      attach(game, 1, 'Consecrate Land', 'consecrate', 'forest')
      expect(game.cast('Wild Growth', { targetCardId: 'forest' }).ok).toBe(false)
      expect(game.cast('Wild Growth', { targetCardId: 'other' }).ok).toBe(true)
    })
    it('can\'t enchant a creature', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.cast('Consecrate Land', { targetCardId: 'bears' }).ok).toBe(false)
    })
  })

  describe('B16C Daybreak Coronet', () => {
    it('enchants only a creature with another Aura attached: +3/+3, first strike, vigilance, lifelink', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant')
      attach(game, 1, 'Rancor', 'rancor', 'bears')
      expect(game.cast('Daybreak Coronet', { targetCardId: 'giant' }).ok).toBe(false)
      game.run('Daybreak Coronet', { targetCardId: 'bears' })
      expect(game.seats[0].manaCounters.white).toBe(18)
      expect(size(game, 'bears')).toEqual([7, 5])
      expect(game.view(game.find('bears')).keywords).toEqual(expect.arrayContaining(['First Strike', 'Vigilance', 'Lifelink']))
    })
    it('is put into the graveyard when the other Aura leaves (its own attachment does not count)', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      attach(game, 1, 'Rancor', 'rancor', 'bears')
      attach(game, 1, 'Daybreak Coronet', 'coronet', 'bears')
      sba(game)
      expect(game.find('coronet')).toBeTruthy()
      const rancor = game.seats[0].battlefieldCards.findIndex((card: any) => card.id === 'rancor')
      game.seats[0].graveyardCards.push(...game.seats[0].battlefieldCards.splice(rancor, 1))
      sba(game)
      expect(game.find('coronet')).toBeUndefined()
      expect(size(game, 'bears')).toEqual([2, 2])
    })
  })

  describe('B16C Unfinished Business', () => {
    it('returns a creature, then up to two Auras / Equipment attached to it; an Aura that can\'t enchant it stays', () => {
      const game = table()
      for (const [name, id] of [['Hill Giant', 'giant'], ['Rancor', 'rancor'], ['Bonesplitter', 'split'], ['Wild Growth', 'growth']]) game.put(1, name, id, 'graveyardCards')
      game.run('Unfinished Business', { targetGroups: [{ cardId: 'giant' }, { cardIds: ['rancor', 'split'] }] })
      expect(game.seats[0].manaCounters.white).toBe(18)
      expect(game.find('rancor').attachedToCardId).toBe('giant')
      expect(game.find('split').attachedToCardId).toBe('giant')
      expect(size(game, 'giant')).toEqual([7, 3])
      const second = table()
      for (const [name, id] of [['Hill Giant', 'giant'], ['Wild Growth', 'growth']]) second.put(1, name, id, 'graveyardCards')
      second.run('Unfinished Business', { targetGroups: [{ cardId: 'giant' }, { cardIds: ['growth'] }] })
      expect(second.find('giant')).toBeTruthy()
      expect(second.find('growth')).toBeUndefined()
      expect(second.zone(1, 'graveyardCards')).toContain('growth')
    })
    it('can\'t target an opponent\'s graveyard creature', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant', 'graveyardCards')
      expect(game.cast('Unfinished Business', { targetGroups: [{ cardId: 'giant' }, { cardIds: [] }] }).ok).toBe(false)
    })
  })

  describe('B16C One Last Job', () => {
    it('Spree: each chosen mode adds its cost; the Aura mode attaches the card to a creature you control', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards'); game.put(1, "Smuggler's Copter", 'copter', 'graveyardCards'); game.put(1, 'Rancor', 'rancor', 'graveyardCards')
      const cast = game.cast('One Last Job', {}, { modeIndexes: [0, 1, 2], modeTargets: { 0: { targetCardId: 'giant' }, 1: { targetCardId: 'copter' }, 2: { targetCardId: 'rancor' } } })
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters as Record<string, number>).reduce((a: number, b: number) => a + b, 0)).toBe(113)
      game.drain(['bears'])
      expect(game.find('giant')).toBeTruthy()
      expect(game.find('copter')).toBeTruthy()
      expect(game.find('rancor').attachedToCardId).toBe('bears')
    })
    it('a single mode costs {2}{W} plus that mode; the Mount/Vehicle mode can\'t target a creature card', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      expect(game.cast('One Last Job', {}, { modeIndexes: [1], modeTargets: { 1: { targetCardId: 'giant' } } }).ok).toBe(false)
      const cast = game.cast('One Last Job', {}, { modeIndexes: [0], modeTargets: { 0: { targetCardId: 'giant' } } })
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters as Record<string, number>).reduce((a: number, b: number) => a + b, 0)).toBe(115)
    })
  })

  describe('B16C Forum Filibuster', () => {
    it('creates an Inkling at your upkeep; when you do, returns an Aura from your graveyard attached to it', () => {
      const game = table()
      game.put(1, 'Forum Filibuster', 'forum'); game.put(1, 'Rancor', 'rancor', 'graveyardCards')
      game.step('untap', 1); game.drain(['rancor'])
      const [inkling] = game.tokens(1, 'Inkling')
      expect(inkling).toBeTruthy()
      expect(game.find('rancor').attachedToCardId).toBe(inkling.id)
      expect(size(game, inkling.id)).toEqual([4, 1])
    })
    it('up to one: with no Aura or Equipment in your graveyard only the token is made; not at an opponent\'s upkeep', () => {
      const game = table()
      game.put(1, 'Forum Filibuster', 'forum'); game.put(2, 'Rancor', 'theirs', 'graveyardCards')
      game.step('untap', 2); game.drain()
      expect(game.tokens(1, 'Inkling')).toHaveLength(0)
      game.step('untap', 1); game.drain()
      expect(game.tokens(1, 'Inkling')).toHaveLength(1)
      expect(game.zone(2, 'graveyardCards')).toContain('theirs')
    })
  })

  describe('B16C Mantle of the Ancients', () => {
    it('returns Auras and Equipment attached to the enchanted creature; +1/+1 for each Aura and Equipment attached (three: +3/+3)', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Rancor', 'rancor', 'graveyardCards'); game.put(1, 'Bonesplitter', 'split', 'graveyardCards')
      game.run('Mantle of the Ancients', { targetCardId: 'bears' }, {}, [['rancor', 'split']])
      expect(game.seats[0].manaCounters.white).toBe(18)
      const mantle = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Mantle of the Ancients')
      expect(mantle.attachedToCardId).toBe('bears')
      expect(game.find('rancor').attachedToCardId).toBe('bears')
      expect(game.find('split').attachedToCardId).toBe('bears')
      // Bears 2/2 + Rancor +2/+0 + Bonesplitter +2/+0 + three attachments +3/+3.
      expect(size(game, 'bears')).toEqual([9, 5])
    })
    it('can\'t enchant an opponent\'s creature', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'theirs')
      expect(game.cast('Mantle of the Ancients', { targetCardId: 'theirs' }).ok).toBe(false)
    })
  })
})

describe("b16d-aura-hosts-and-upkeep-payments", () => {
  // B16D (round 42): Aura leave triggers reading the enchanted permanent, "unless you pay its mana cost" (payCost manaCostOf),
  // Echo costs that aren't mana (echoProgram), and creatures blocking the enchanted creature (blockingAttachedToSource).
  let cards: Map<string, any>
  const NAMES = ['Parallax Dementia', 'Reality Acid', 'Disruption Aura', 'Essence Leak', 'Deepcavern Imp', 'Skizzik Surger', 'Coils of the Medusa',
    'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Mind Stone', 'Forest', 'Mountain', 'Island', 'Wall of Stone', 'Silvercoat Lion', 'Raging Goblin', 'Disenchant']
  const ZERO = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    // loadCommanderCardMap leaves out keywordValues (RULES.md §4.5).
    cards.get('Parallax Dementia').keywordValues = { Fading: 1 }
    cards.get('Reality Acid').keywordValues = { Vanishing: 3 }
  })
  const table = () => familyTable(cards) as any
  const size = (game: any, id: string) => { const view = game.view(game.find(id)); return [view.power, view.toughness] }
  const attach = (game: any, seatId: number, name: string, id: string, host: string) => { const card = game.put(seatId, name, id); card.attachedToCardId = host; return card }
  const upkeep = (game: any, answers: any[] = [], seatId = 1, mana: Record<string, number> = {}) => {
    game.step('untap', seatId); game.seats[seatId - 1].manaCounters = { ...ZERO, ...mana }; game.drain(answers)
  }
  const removeAura = (game: any, id: string) => {
    game.state.activeSeatId = 2
    const cast = game.cast('Disenchant', { targetCardId: id }, {}, 2)
    expect(cast.ok, cast.error).toBe(true); game.drain()
  }

  describe('B16D Parallax Dementia', () => {
    it('gives +3/+2 with fading 1; when it leaves, the enchanted creature is destroyed', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      game.run('Parallax Dementia', { targetCardId: 'giant' })
      expect(game.seats[0].manaCounters.black).toBe(19)
      const aura = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Parallax Dementia')
      expect(size(game, 'giant')).toEqual([6, 5])
      upkeep(game) // removes the fade counter
      expect(aura.fadeCounters ?? aura.counters?.fade ?? 0).toBe(0)
      expect(game.find('giant')).toBeTruthy()
      upkeep(game) // can't remove one: sacrificed, the creature is destroyed
      expect(game.find(aura.id)).toBeUndefined()
      expect(game.find('giant')).toBeUndefined()
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
    })
    it('destroys only the creature it enchanted', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears')
      attach(game, 1, 'Parallax Dementia', 'dementia', 'giant')
      removeAura(game, 'dementia')
      expect(game.find('giant')).toBeUndefined()
      expect(game.find('bears')).toBeTruthy()
    })
  })

  describe('B16D Reality Acid', () => {
    it('when it leaves, the enchanted permanent\'s controller sacrifices it (a land)', () => {
      const game = table()
      game.put(2, 'Forest', 'forest'); game.put(2, 'Mountain', 'mountain')
      game.run('Reality Acid', { targetCardId: 'forest' })
      expect(game.seats[0].manaCounters.blue).toBe(19)
      const acid = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Reality Acid')
      expect(acid.timeCounters ?? acid.counters?.time).toBe(3)
      removeAura(game, acid.id)
      expect(game.find('forest')).toBeUndefined()
      expect(game.zone(2, 'graveyardCards')).toContain('forest')
      expect(game.find('mountain')).toBeTruthy()
    })
  })

  describe('B16D Disruption Aura', () => {
    it('the enchanted artifact\'s controller pays its mana cost at their upkeep or sacrifices it', () => {
      const game = table()
      game.put(2, 'Mind Stone', 'stone')
      game.run('Disruption Aura', { targetCardId: 'stone' })
      expect(game.seats[0].manaCounters.blue).toBe(19)
      upkeep(game, [], 1)
      expect(game.find('stone')).toBeTruthy()
      upkeep(game, ['pay'], 2, { colorless: 2 })
      expect(game.find('stone')).toBeTruthy()
      expect(game.seats[1].manaCounters.colorless).toBe(0)
      upkeep(game, ['decline'], 2, { colorless: 1 })
      expect(game.find('stone')).toBeUndefined()
    })
    it('can\'t enchant a creature', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears')
      expect(game.cast('Disruption Aura', { targetCardId: 'bears' }).ok).toBe(false)
    })
  })

  describe('B16D Essence Leak', () => {
    it('a red or green permanent has the upkeep "pay its mana cost or sacrifice it"', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears')
      game.run('Essence Leak', { targetCardId: 'bears' })
      expect(game.seats[0].manaCounters.blue).toBe(19)
      upkeep(game, ['pay'], 2, { green: 1, colorless: 1 })
      expect(game.find('bears')).toBeTruthy()
      expect(game.seats[1].manaCounters.green).toBe(0)
      upkeep(game, ['decline'], 2, { green: 1, colorless: 1 })
      expect(game.find('bears')).toBeUndefined()
    })
    it('a permanent that is neither red nor green has no such ability', () => {
      const game = table()
      game.put(2, 'Silvercoat Lion', 'lion')
      attach(game, 1, 'Essence Leak', 'leak', 'lion')
      upkeep(game, [], 2)
      expect(game.find('lion')).toBeTruthy()
      expect(game.state.pendingKeywordChoice).toBeFalsy()
    })
  })

  describe('B16D Deepcavern Imp', () => {
    it('echo—discard a card at your next upkeep; a second upkeep asks nothing', () => {
      const game = table()
      game.run('Deepcavern Imp')
      expect(game.seats[0].manaCounters.black).toBe(19)
      const imp = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Deepcavern Imp')
      game.put(1, 'Island', 'h1', 'handCards')
      upkeep(game, ['h1'])
      expect(game.find(imp.id)).toBeTruthy()
      expect(game.zone(1, 'graveyardCards')).toContain('h1')
      game.put(1, 'Island', 'h2', 'handCards')
      upkeep(game)
      expect(game.find(imp.id)).toBeTruthy()
      expect(game.zone(1, 'handCards')).toContain('h2')
    })
    it('is sacrificed when no card is discarded', () => {
      const game = table()
      game.run('Deepcavern Imp')
      const imp = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Deepcavern Imp')
      game.seats[0].handCards = []
      upkeep(game)
      expect(game.find(imp.id)).toBeUndefined()
      // With a card in hand, declining sacrifices it too.
      const again = table()
      again.run('Deepcavern Imp'); again.put(1, 'Island', 'h1', 'handCards')
      const second = again.seats[0].battlefieldCards.find((card: any) => card.name === 'Deepcavern Imp')
      upkeep(again, ['decline'])
      expect(again.find(second.id)).toBeUndefined()
      expect(again.zone(1, 'handCards')).toContain('h1')
    })
  })

  describe('B16D Skizzik Surger', () => {
    it('echo—sacrifice two lands: two of three lands are sacrificed and it stays', () => {
      const game = table()
      game.put(1, 'Mountain', 'm1'); game.put(1, 'Mountain', 'm2'); game.put(1, 'Mountain', 'm3')
      game.run('Skizzik Surger')
      expect(game.seats[0].manaCounters.red).toBe(18)
      const surger = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Skizzik Surger')
      upkeep(game, ['pay', ['m1', 'm2']])
      expect(game.find(surger.id)).toBeTruthy()
      expect(game.find('m1')).toBeUndefined(); expect(game.find('m2')).toBeUndefined(); expect(game.find('m3')).toBeTruthy()
    })
    it('with one land it can\'t be paid: the Surger is sacrificed and the land stays', () => {
      const game = table()
      game.put(1, 'Mountain', 'm1')
      game.run('Skizzik Surger')
      const surger = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Skizzik Surger')
      upkeep(game)
      expect(game.find(surger.id)).toBeUndefined()
      expect(game.find('m1')).toBeTruthy()
    })
  })

  describe('B16D Coils of the Medusa', () => {
    it('+1/-1; sacrifice it: destroy all non-Wall creatures blocking the enchanted creature', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant'); attach(game, 1, 'Coils of the Medusa', 'coils', 'giant')
      game.put(2, 'Grizzly Bears', 'b1'); game.put(2, 'Silvercoat Lion', 'b2'); game.put(2, 'Wall of Stone', 'wall'); game.put(2, 'Raging Goblin', 'idle')
      expect(size(game, 'giant')).toEqual([4, 2])
      game.attack('giant'); game.runTo('declareBlockers')
      block(game, 'b1', 'giant'); block(game, 'b2', 'giant'); block(game, 'wall', 'giant'); finishBlocks(game); game.drain()
      game.act('coils')
      expect(game.find('coils')).toBeUndefined()
      expect(game.find('b1')).toBeUndefined(); expect(game.find('b2')).toBeUndefined()
      expect(game.find('wall')).toBeTruthy(); expect(game.find('idle')).toBeTruthy()
    })
  })
})

describe("b16e-enchanted-references", () => {
  // B16E (round 42): Kaima, the Fractured Calm; Enslave; Psychic Overload; Magnigoth Treefolk.
  let cards: Map<string, any>
  const NAMES = ['Kaima, the Fractured Calm', 'Enslave', 'Psychic Overload', 'Magnigoth Treefolk', 'Grizzly Bears', 'Hill Giant', 'Pacifism',
    'Rancor', 'Sol Ring', 'Ornithopter', 'Mind Stone', 'Island', 'Forest', 'Swamp', 'Plains', 'Mountain', 'Raging Goblin']
  const ZERO = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const attach = (game: any, seatId: number, name: string, id: string, host: string) => { const card = game.put(seatId, name, id); card.attachedToCardId = host; return card }

  describe('B16E Kaima, the Fractured Calm', () => {
    it('at your end step goads each opponent creature enchanted by your Auras and gets a counter for each (two: two counters)', () => {
      const game = table()
      game.put(1, 'Kaima, the Fractured Calm', 'kaima')
      game.put(2, 'Grizzly Bears', 'b1'); game.put(2, 'Hill Giant', 'b2'); game.put(2, 'Raging Goblin', 'free'); game.put(2, 'Grizzly Bears', 'theirAura')
      attach(game, 1, 'Pacifism', 'p1', 'b1'); attach(game, 1, 'Rancor', 'p2', 'b2'); attach(game, 2, 'Rancor', 'p3', 'theirAura')
      game.step('postcombatMain'); game.drain()
      expect(game.find('kaima').plusOneCounters).toBe(2)
      const goaded = (id: string) => JSON.stringify(game.find(id)).includes('goad')
      expect(goaded('b1')).toBe(true); expect(goaded('b2')).toBe(true)
      expect(goaded('free')).toBe(false); expect(goaded('theirAura')).toBe(false)
    })
    it('does nothing at an opponent\'s end step', () => {
      const game = table()
      game.put(1, 'Kaima, the Fractured Calm', 'kaima'); game.put(2, 'Grizzly Bears', 'b1'); attach(game, 1, 'Pacifism', 'p1', 'b1')
      game.step('postcombatMain', 2); game.drain()
      expect(game.find('kaima').plusOneCounters ?? 0).toBe(0)
    })
  })

  describe('B16E Enslave', () => {
    it('cast for {4}{B}{B}: you control the creature; at your upkeep it deals 1 damage to its owner', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      game.run('Enslave', { targetCardId: 'giant' })
      expect(game.seats[0].manaCounters.black).toBe(18)
      expect(game.seatOf('giant')).toBe(1)
      game.step('untap', 1); game.drain()
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('deals no damage at the opponent\'s upkeep', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant'); attach(game, 1, 'Enslave', 'enslave', 'giant')
      game.step('untap', 2); game.drain()
      expect(game.seats[1].lifeTotal).toBe(20)
    })
  })

  describe('B16E Psychic Overload', () => {
    it('taps the enchanted permanent, which doesn\'t untap; discarding two artifact cards untaps it', () => {
      const game = table()
      game.put(2, 'Sol Ring', 'ring')
      game.run('Psychic Overload', { targetCardId: 'ring' })
      expect(game.seats[0].manaCounters.blue).toBe(19)
      expect(game.find('ring').rotation).toBe(90)
      game.step('untap', 2); game.drain()
      expect(game.find('ring').rotation).toBe(90)
      game.put(2, 'Ornithopter', 'a1', 'handCards'); game.put(2, 'Mind Stone', 'a2', 'handCards'); game.put(2, 'Island', 'land', 'handCards')
      game.state.prioritySeatId = 2
      expect(game.activate('ring', { seatId: 2, index: 1, costPayments: [{ cardIds: ['a1', 'land'] }] }).ok).toBe(false)
      game.act('ring', { seatId: 2, index: 1, costPayments: [{ cardIds: ['a1', 'a2'] }] })
      expect(game.find('ring').rotation).toBe(0)
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['a1', 'a2']))
    })
  })

  describe('B16E Magnigoth Treefolk', () => {
    it('has landwalk of each basic land type among lands you control (two types: two landwalks)', () => {
      const game = table()
      game.put(1, 'Magnigoth Treefolk', 'tree'); game.put(1, 'Forest', 'f'); game.put(1, 'Swamp', 's')
      const keywords = game.view(game.find('tree')).keywords
      expect(keywords).toEqual(expect.arrayContaining(['Forestwalk', 'Swampwalk']))
      expect(keywords).not.toContain('Islandwalk')
      game.put(2, 'Swamp', 'theirSwamp'); game.put(2, 'Grizzly Bears', 'blocker')
      game.attack('tree'); game.runTo('declareBlockers')
      expect((declareBlocker as any)(game.seats, game.state, 2, 'blocker', 'tree').ok).toBe(false)
    })
    it('an opponent\'s lands give it no landwalk: it can be blocked by a player with only an Island', () => {
      const game = table()
      game.put(1, 'Magnigoth Treefolk', 'tree'); game.put(1, 'Forest', 'f'); game.put(2, 'Island', 'i'); game.put(2, 'Grizzly Bears', 'blocker')
      expect(game.view(game.find('tree')).keywords).not.toContain('Islandwalk')
      game.attack('tree'); game.runTo('declareBlockers')
      expect((declareBlocker as any)(game.seats, game.state, 2, 'blocker', 'tree').ok).toBe(true)
    })
  })
})

describe("b16f-outlast-reins-herald", () => {
  // B16F (round 42): Arcus Acolyte (granted outlast), Reins of the Vinesteed (returns attached to a creature sharing a type), Herald of Leshrac.
  let cards: Map<string, any>
  const NAMES = ['Arcus Acolyte', 'Reins of the Vinesteed', 'Herald of Leshrac', 'Grizzly Bears', 'Hill Giant', 'Elvish Mystic', 'Llanowar Elves',
    'Forest', 'Island', 'Swamp', 'Plains', 'Lightning Bolt']
  const ZERO = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const size = (game: any, id: string) => { const view = game.view(game.find(id)); return [view.power, view.toughness] }
  const attach = (game: any, seatId: number, name: string, id: string, host: string) => { const card = game.put(seatId, name, id); card.attachedToCardId = host; return card }
  const upkeep = (game: any, answers: any[] = []) => { game.step('untap', 1); game.drain(answers) }

  describe('B16F Arcus Acolyte', () => {
    it('has outlast {G/W}; each other creature you control without a +1/+1 counter has it too', () => {
      const game = table()
      game.put(1, 'Arcus Acolyte', 'acolyte'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'theirs')
      game.act('acolyte', { hybrid: ['green'] })
      expect(game.find('acolyte').plusOneCounters).toBe(1)
      expect(game.seats[0].manaCounters.green).toBe(19)
      game.act('bears', { hybrid: ['white'] })
      expect(game.find('bears').plusOneCounters).toBe(1)
      expect(game.seats[0].manaCounters.white).toBe(19)
      // Now with a counter: no outlast any more (and it is tapped).
      game.find('bears').rotation = 0
      expect(game.activate('bears', { hybrid: ['white'] }).ok).toBe(false)
      expect(game.activate('theirs', { seatId: 2, hybrid: ['white'] }).ok).toBe(false)
    })
    it('outlast only as a sorcery', () => {
      const game = table()
      game.put(1, 'Arcus Acolyte', 'acolyte'); game.state.step = 'upkeep'
      expect(game.activate('acolyte', { hybrid: ['green'] }).ok).toBe(false)
    })
  })

  describe('B16F Reins of the Vinesteed', () => {
    it('+2/+2; when the enchanted creature dies, may return attached to a creature sharing a creature type', () => {
      const game = table()
      game.put(1, 'Elvish Mystic', 'mystic'); game.put(1, 'Llanowar Elves', 'elves'); game.put(1, 'Grizzly Bears', 'bears')
      game.run('Reins of the Vinesteed', { targetCardId: 'mystic' })
      expect(game.seats[0].manaCounters.green).toBe(19)
      const reins = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Reins of the Vinesteed')
      expect(size(game, 'mystic')).toEqual([3, 3])
      // The state-based actions put the Aura into the graveyard before the trigger resolves (704.3).
      game.kill('mystic'); (performStateBasedActions as any)(game.seats, game.state); game.drain(['yes'])
      expect(game.find(reins.id)?.attachedToCardId).toBe('elves')
      expect(size(game, 'elves')).toEqual([3, 3])
    })
    it('a creature sharing no creature type is not offered; declining leaves it in the graveyard', () => {
      const game = table()
      game.put(1, 'Elvish Mystic', 'mystic'); game.put(1, 'Grizzly Bears', 'bears')
      const reins = attach(game, 1, 'Reins of the Vinesteed', 'reins', 'mystic')
      game.kill('mystic'); (performStateBasedActions as any)(game.seats, game.state); game.drain(['no'])
      expect(game.find('reins')).toBeUndefined()
      expect(game.zone(1, 'graveyardCards')).toContain('reins')
      expect(reins).toBeTruthy()
    })
  })

  describe('B16F Herald of Leshrac', () => {
    it('cumulative upkeep: gains control of a land you don\'t control per age counter (two: two lands); +1/+1 for each', () => {
      const game = table()
      game.put(1, 'Herald of Leshrac', 'herald'); game.put(2, 'Forest', 'f1'); game.put(2, 'Island', 'f2'); game.put(2, 'Swamp', 'f3'); game.put(2, 'Plains', 'f4')
      expect(size(game, 'herald')).toEqual([2, 4])
      upkeep(game, ['pay', ['f1']])
      expect(game.seatOf('f1')).toBe(1)
      expect(size(game, 'herald')).toEqual([3, 5])
      upkeep(game, ['pay', ['f2', 'f3']])
      expect(game.seatOf('f2')).toBe(1); expect(game.seatOf('f3')).toBe(1)
      expect(size(game, 'herald')).toEqual([5, 7])
      // When it leaves, each land goes back to its owner.
      game.state.activeSeatId = 2
      game.find('herald').damageMarked = 0
      game.kill('herald'); game.drain()
      expect(game.seatOf('f1')).toBe(2); expect(game.seatOf('f2')).toBe(2); expect(game.seatOf('f3')).toBe(2); expect(game.seatOf('f4')).toBe(2)
    })
    it('with too few lands you don\'t control it is sacrificed', () => {
      const game = table()
      game.put(1, 'Herald of Leshrac', 'herald'); game.put(1, 'Plains', 'mine')
      upkeep(game)
      expect(game.find('herald')).toBeUndefined()
      expect(game.seatOf('mine')).toBe(1)
    })
  })
})

describe("b16g-heart-of-bogardan", () => {
  // The live server answers a decision with the battlefield's trigger definitions (server.mjs), so the payment event triggers.
  const decline = (game: any) => {
    const answered: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'decline' }, getBattlefieldTriggeredAbilities)
    expect(answered.ok, answered.error).toBe(true)
  }

  // B16G (round 42): Heart of Bogardan: "When a player doesn't pay this enchantment's cumulative upkeep" (cumulativeUpkeepPayment, paid: false).
  let cards: Map<string, any>
  const NAMES = ['Heart of Bogardan', 'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Island']
  const ZERO = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    cards.get('Heart of Bogardan').keywordCosts = { 'Cumulative upkeep': { ...ZERO, generic: 2 } }
  })
  const table = () => familyTable(cards) as any
  const upkeep = (game: any, answers: any[] = [], mana: Record<string, number> = {}) => {
    game.step('untap', 1); game.seats[0].manaCounters = { ...ZERO, ...mana }; game.drain(answers)
  }

  describe('B16G Heart of Bogardan', () => {
    it('not paid with three age counters: 4 damage to the target player and each creature they control', () => {
      const game = table()
      game.run('Heart of Bogardan')
      expect(game.seats[0].manaCounters.red).toBe(18)
      const heart = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Heart of Bogardan')
      game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Craw Wurm', 'wurm'); game.put(1, 'Hill Giant', 'mine')
      upkeep(game, ['pay'], { colorless: 2 })
      upkeep(game, ['pay'], { colorless: 4 })
      expect(heart.ageCounters).toBe(2)
      expect(game.seats[1].lifeTotal).toBe(20)
      game.step('untap', 1); game.seats[0].manaCounters = { ...ZERO }
      game.resolve()
      decline(game)
      expect(game.find(heart.id)).toBeUndefined()
      expect(game.state.stack.length).toBe(1)
      game.drain(['2'])
      expect(game.seats[1].lifeTotal).toBe(16)
      expect(game.find('bears')).toBeUndefined()
      expect(game.find('wurm')).toBeUndefined() // Craw Wurm is 6/4: 4 damage is lethal
      expect(game.find('mine').damageMarked ?? 0).toBe(0)
    })
    it('does not trigger when the upkeep is paid; with one age counter X is 0', () => {
      const game = table()
      game.put(1, 'Heart of Bogardan', 'heart'); game.put(2, 'Grizzly Bears', 'bears')
      upkeep(game, ['pay'], { colorless: 2 })
      expect(game.state.stack).toHaveLength(0)
      expect(game.seats[1].lifeTotal).toBe(20)
      const once = table()
      once.put(1, 'Heart of Bogardan', 'heart'); once.put(2, 'Grizzly Bears', 'bears')
      once.step('untap', 1); once.seats[0].manaCounters = { ...ZERO }; once.resolve(); decline(once)
      expect(once.state.stack.length).toBe(1)
      once.drain(['2'])
      expect(once.seats[1].lifeTotal).toBe(20)
      expect(once.find('bears').damageMarked ?? 0).toBe(0)
    })
  })
})

describe("b17a-counters-and-uncounterable", () => {
  const NAMES = [
    'Counterbore', 'Grip of Amnesia', 'Exquisite Firecraft', 'Banefire', "Trickster's Stratagem",
    'Grizzly Bears', 'Hill Giant', 'Counterspell', 'Lightning Bolt', 'Divination', 'Island', 'Opt', 'Fog',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function putIn(game: any, seatId: number, name: string, id: string, zone: 'handCards' | 'graveyardCards' | 'mainDeck' | 'exileCards') {
    const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId }
    game.seats[seatId - 1][zone].push(card)
    return card
  }
  // Seat 2 casts a spell; seat 1 gets priority with it on the stack.
  function opponentCasts(game: any, name: string, targets: any = {}, choices: any = {}) {
    game.state.activeSeatId = 2
    const cast = game.cast(name, targets, choices, 2)
    expect(cast.ok, cast.error).toBe(true)
    game.state.prioritySeatId = 1
    return game.state.stack[game.state.stack.length - 1].id
  }
  const manaOf = (game: any, seatId: number) => game.seats[seatId - 1].manaCounters

  describe('B17A: counterspell variants and conditional uncounterable spells', () => {
    it('Counterbore counters the spell and exiles every card with its name from graveyard, hand and library ({3}{U}{U} paid)', () => {
      const game = familyTable(cards) as any
      putIn(game, 2, 'Grizzly Bears', 'gy-bear', 'graveyardCards')
      putIn(game, 2, 'Grizzly Bears', 'hand-bear', 'handCards')
      putIn(game, 2, 'Grizzly Bears', 'lib-bear', 'mainDeck')
      putIn(game, 2, 'Hill Giant', 'lib-giant', 'mainDeck')
      const spellId = opponentCasts(game, 'Grizzly Bears')
      const cast = game.cast('Counterbore', { targetStackObjectId: spellId, stackObjectId: spellId })
      expect(cast.ok, cast.error).toBe(true)
      expect(manaOf(game, 1).blue).toBe(18)
      expect(manaOf(game, 1).white + manaOf(game, 1).black + manaOf(game, 1).red + manaOf(game, 1).green + manaOf(game, 1).colorless + manaOf(game, 1).blue).toBe(115)
      game.drain()
      const exiled = game.zone(2, 'exileCards')
      // The countered card went to the graveyard first, so it is exiled too.
      expect(exiled).toEqual(expect.arrayContaining(['gy-bear', 'hand-bear', 'lib-bear', 'Grizzly Bears-spell']))
      expect(game.zone(2, 'mainDeck')).toContain('lib-giant')
      expect(game.seats[1].battlefieldCards.some((card: any) => card.name === 'Grizzly Bears')).toBe(false)
    })

    it('Grip of Amnesia: the controller exiles their graveyard to keep the spell, or it is countered; you draw either way', () => {
      const game = familyTable(cards) as any
      putIn(game, 2, 'Island', 'g1', 'graveyardCards')
      putIn(game, 2, 'Opt', 'g2', 'graveyardCards')
      const spellId = opponentCasts(game, 'Grizzly Bears')
      const hand = game.seats[0].handCards.length
      const cast = game.cast('Grip of Amnesia', { targetStackObjectId: spellId, stackObjectId: spellId })
      expect(cast.ok, cast.error).toBe(true)
      expect(manaOf(game, 1).blue).toBe(19)
      game.drain(['yes'])
      expect(game.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['g1', 'g2']))
      expect(game.seats[1].battlefieldCards.some((card: any) => card.name === 'Grizzly Bears')).toBe(true)
      expect(game.seats[0].handCards.length).toBe(hand + 1)

      const declined = familyTable(cards) as any
      putIn(declined, 2, 'Island', 'g1', 'graveyardCards')
      const otherId = opponentCasts(declined, 'Grizzly Bears')
      declined.cast('Grip of Amnesia', { targetStackObjectId: otherId, stackObjectId: otherId })
      declined.drain(['no'])
      expect(declined.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['g1', 'Grizzly Bears-spell']))
      expect(declined.seats[1].battlefieldCards.some((card: any) => card.name === 'Grizzly Bears')).toBe(false)
    })

    it('Exquisite Firecraft deals 4 damage; with spell mastery it cannot be countered, without it it can', () => {
      const game = familyTable(cards) as any
      putIn(game, 1, 'Opt', 'o1', 'graveyardCards')
      putIn(game, 1, 'Divination', 'o2', 'graveyardCards')
      const cast = game.cast('Exquisite Firecraft', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      expect(manaOf(game, 1).red).toBe(18)
      const id = game.state.stack[game.state.stack.length - 1].id
      game.state.prioritySeatId = 2
      expect(game.cast('Counterspell', { targetStackObjectId: id, stackObjectId: id }, {}, 2).ok).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(16)

      const noMastery = familyTable(cards) as any
      putIn(noMastery, 1, 'Opt', 'o1', 'graveyardCards')
      putIn(noMastery, 1, 'Island', 'l1', 'graveyardCards')
      noMastery.cast('Exquisite Firecraft', { targetSeatId: 2 })
      const id2 = noMastery.state.stack[noMastery.state.stack.length - 1].id
      noMastery.state.prioritySeatId = 2
      noMastery.cast('Counterspell', { targetStackObjectId: id2, stackObjectId: id2 }, {}, 2)
      noMastery.drain()
      expect(noMastery.seats[1].lifeTotal).toBe(20)
    })

    it('Banefire deals X damage; X of 5 or more cannot be countered and its damage cannot be prevented', () => {
      const game = familyTable(cards) as any
      const cast = game.cast('Banefire', { targetSeatId: 2 }, { xValue: 5 })
      expect(cast.ok, cast.error).toBe(true)
      expect(manaOf(game, 1).red).toBe(19)
      const id = game.state.stack[game.state.stack.length - 1].id
      game.state.prioritySeatId = 2
      game.cast('Fog', {}, {}, 2)
      game.resolve()
      game.cast('Counterspell', { targetStackObjectId: id, stackObjectId: id }, {}, 2)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(15)

      const small = familyTable(cards) as any
      small.cast('Banefire', { targetSeatId: 2 }, { xValue: 4 })
      const id2 = small.state.stack[small.state.stack.length - 1].id
      small.state.prioritySeatId = 2
      small.cast('Counterspell', { targetStackObjectId: id2, stackObjectId: id2 }, {}, 2)
      small.drain()
      expect(small.seats[1].lifeTotal).toBe(20)

      const fogged = familyTable(cards) as any
      fogged.cast('Banefire', { targetSeatId: 2 }, { xValue: 3 })
      fogged.state.prioritySeatId = 2
      fogged.cast('Fog', {}, {}, 2)
      fogged.resolve()
      fogged.drain()
      expect(fogged.seats[1].lifeTotal).toBe(17)
    })

    it("Trickster's Stratagem tucks the opponent's creature (owner's choice) and your creature connives", () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Grizzly Bears', 'bear')
      putIn(game, 1, 'Opt', 'draw-1', 'mainDeck')
      const cast = game.cast("Trickster's Stratagem", { targetCardId: 'giant', secondTargetCardId: 'bear' })
      expect(cast.ok, cast.error).toBe(true)
      expect(manaOf(game, 1).blue).toBe(19)
      // The owner chooses the bottom; the drawn Opt (nonland) is discarded: a +1/+1 counter.
      game.drain(['bottom'])
      const deck = game.zone(2, 'mainDeck')
      // The top of the library is the end of mainDeck.
      expect(deck[0]).toBe('giant')
      expect(game.zone(1, 'graveyardCards')).toContain('draw-1')
      expect(game.find('bear').plusOneCounters).toBe(1)

      // A land discarded: no counter.
      const land = familyTable(cards) as any
      land.put(2, 'Hill Giant', 'giant')
      land.put(1, 'Grizzly Bears', 'bear')
      land.run("Trickster's Stratagem", { targetCardId: 'giant', secondTargetCardId: 'bear' }, {}, ['bottom'])
      expect(land.zone(1, 'graveyardCards')).toContain('deck-1-4')
      expect(land.find('bear').plusOneCounters ?? 0).toBe(0)

      // Second from the top, no creature of yours chosen: nobody connives.
      const other = familyTable(cards) as any
      other.put(2, 'Hill Giant', 'giant')
      const hand = other.seats[0].handCards.length
      other.run("Trickster's Stratagem", { targetCardId: 'giant' }, {}, ['second'])
      const otherDeck = other.zone(2, 'mainDeck')
      expect(otherDeck[otherDeck.length - 2]).toBe('giant')
      expect(other.seats[0].handCards.length).toBe(hand)
      // Your own creature can't be the first target.
      const own = familyTable(cards) as any
      own.put(1, 'Grizzly Bears', 'bear')
      expect(own.cast("Trickster's Stratagem", { targetCardId: 'bear' }).ok).toBe(false)
    })
  })
})

describe("b17b-spell-target-cast-triggers", () => {
  const NAMES = [
    'Reflective Golem', 'Bill Potts', 'Prodigal Sorcerer', 'Loki, God of Lies', 'Vesuvan Duplimancy', 'Orvar, the All-Form',
    'Giant Growth', 'Prey Upon', 'Mind Rot', 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant', 'Isamaru, Hound of Konda', 'Ornithopter', 'Island',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const pool = (game: any, seatId = 1) => Object.values(game.seats[seatId - 1].manaCounters).reduce((total: number, value: any) => total + value, 0)
  const power = (game: any, id: string) => game.view(game.find(id)).power

  describe('B17B: cast triggers on what the spell targets', () => {
    it('Reflective Golem copies an instant or sorcery that targets only it when {2} is paid', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Reflective Golem', 'golem')
      const cast = game.cast('Giant Growth', { targetCardId: 'golem' })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.stacked('golem')).toBe(1)
      const before = pool(game)
      game.drain(['pay'])
      expect(pool(game)).toBe(before - 2)
      expect(power(game, 'golem')).toBe(8)

      // Declined: one Giant Growth.
      const declined = familyTable(cards) as any
      declined.put(1, 'Reflective Golem', 'golem')
      declined.run('Giant Growth', { targetCardId: 'golem' }, {}, ['decline'])
      expect(power(declined, 'golem')).toBe(5)

      // A spell with another target too, or another creature as its target: no trigger.
      const fight = familyTable(cards) as any
      fight.put(1, 'Reflective Golem', 'golem')
      fight.put(2, 'Grizzly Bears', 'bear')
      const prey = fight.cast('Prey Upon', { targetCardId: 'golem', secondTargetCardId: 'bear' })
      expect(prey.ok, prey.error).toBe(true)
      expect(fight.stacked('golem')).toBe(0)
      fight.put(1, 'Grizzly Bears', 'mine')
      const other = fight.cast('Giant Growth', { targetCardId: 'mine' })
      expect(fight.stacked('golem')).toBe(0)
    })

    it('Loki gains control of the single targeted creature; on your turn it untaps and gains haste', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Loki, God of Lies', 'loki')
      const giant = game.put(2, 'Hill Giant', 'giant')
      giant.rotation = 90
      game.run('Giant Growth', { targetCardId: 'giant' })
      expect(game.seatOf('giant')).toBe(1)
      expect(game.find('giant').rotation ?? 0).toBe(0)
      expect(game.view(game.find('giant')).keywords).toContain('Haste')

      // Not your turn: control, but no untap and no haste.
      const theirs = familyTable(cards) as any
      theirs.put(1, 'Loki, God of Lies', 'loki')
      const tapped = theirs.put(2, 'Hill Giant', 'giant')
      tapped.rotation = 90
      theirs.state.activeSeatId = 2
      theirs.run('Giant Growth', { targetCardId: 'giant' })
      expect(theirs.seatOf('giant')).toBe(1)
      expect(theirs.find('giant').rotation).toBe(90)
      expect(theirs.view(theirs.find('giant')).keywords).not.toContain('Haste')

      // Two creatures targeted: no trigger.
      const two = familyTable(cards) as any
      two.put(1, 'Loki, God of Lies', 'loki')
      two.put(1, 'Grizzly Bears', 'bear')
      two.put(2, 'Hill Giant', 'giant')
      const prey = two.cast('Prey Upon', { targetCardId: 'bear', secondTargetCardId: 'giant' })
      expect(two.stacked('loki')).toBe(0)
      // A player target: no trigger.
      const bolt = two.cast('Lightning Bolt', { targetSeatId: 2 })
      expect(two.stacked('loki')).toBe(0)
    })

    it('Vesuvan Duplimancy copies the single artifact or creature of yours that the spell targets, not legendary', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Vesuvan Duplimancy', 'vesuvan')
      game.put(1, 'Isamaru, Hound of Konda', 'isamaru')
      game.run('Giant Growth', { targetCardId: 'isamaru' })
      const copies = game.tokens(1, 'Isamaru, Hound of Konda')
      expect(copies).toHaveLength(1)
      expect(game.view(copies[0]).typeLine).not.toMatch(/Legendary/)
      expect(game.find('isamaru')).toBeTruthy()

      // An opponent's creature: no trigger.
      game.put(2, 'Grizzly Bears', 'bear')
      const cast = game.cast('Giant Growth', { targetCardId: 'bear' })
      expect(game.stacked('vesuvan')).toBe(0)
    })

    it('Orvar copies one of the other permanents of yours an instant or sorcery targets, and copies a permanent when an opponent makes you discard it', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Orvar, the All-Form', 'orvar')
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(2, 'Hill Giant', 'giant')
      game.run('Prey Upon', { targetCardId: 'bear', secondTargetCardId: 'giant' })
      expect(game.tokens(1, 'Grizzly Bears')).toHaveLength(1)
      expect(game.tokens(1, 'Hill Giant')).toHaveLength(0)

      // Only Orvar itself targeted, or only an opponent's permanent: no trigger.
      const self = game.cast('Giant Growth', { targetCardId: 'orvar' })
      expect(game.stacked('orvar')).toBe(0)
      game.drain()
      const theirs = game.cast('Giant Growth', { targetCardId: 'giant' })
      expect(game.stacked('orvar')).toBe(0)
      game.drain()

      // Discarded by an opponent's Mind Rot: a token copy of target permanent.
      const discard = familyTable(cards) as any
      discard.put(2, 'Ornithopter', 'thopter')
      const orvar = { ...structuredClone(cards.get('Orvar, the All-Form')), id: 'orvar-card', ownerSeatId: 1 }
      const island = { ...structuredClone(cards.get('Island')), id: 'island-card', ownerSeatId: 1 }
      discard.seats[0].handCards.push(orvar, island)
      discard.state.activeSeatId = 2
      const rot = discard.cast('Mind Rot', { targetSeatId: 1 }, {}, 2)
      expect(rot.ok, rot.error).toBe(true)
      discard.resolve()
      const first: any = discard.answer(1, { value: 'orvar-card' })
      const second: any = discard.answer(1, { value: 'island-card' })
      discard.trigger([...(first.events ?? []), ...(second.events ?? [])])
      expect(discard.zone(1, 'graveyardCards')).toContain('orvar-card')
      expect(discard.stacked('orvar-card')).toBe(1)
      discard.drain(['thopter'])
      expect(discard.tokens(1, 'Ornithopter')).toHaveLength(1)
    })

    it('Bill Potts copies the first instant/sorcery or activated ability each turn that targets only it', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Bill Potts', 'bill')
      game.run('Giant Growth', { targetCardId: 'bill' })
      expect(power(game, 'bill')).toBe(8)
      // Only once each turn: a second spell isn't copied.
      game.run('Giant Growth', { targetCardId: 'bill' })
      expect(power(game, 'bill')).toBe(11)

      // An activated ability that targets only Bill: copied (two damage).
      const ping = familyTable(cards) as any
      ping.put(1, 'Bill Potts', 'bill')
      ping.put(1, 'Prodigal Sorcerer', 'sorcerer')
      ping.act('sorcerer', { targetCardId: 'bill' })
      expect(ping.find('bill').damageMarked).toBe(2)
      // The ability is spent for the turn: a spell is no longer copied.
      ping.run('Giant Growth', { targetCardId: 'bill' })
      expect(power(ping, 'bill')).toBe(5)

      // A spell with another target, or that targets a player: no copy.
      const other = familyTable(cards) as any
      other.put(1, 'Bill Potts', 'bill')
      other.put(2, 'Hill Giant', 'giant')
      const prey = other.cast('Prey Upon', { targetCardId: 'bill', secondTargetCardId: 'giant' })
      expect(prey.ok, prey.error).toBe(true)
      expect(other.stacked('bill')).toBe(0)
      other.drain()
      other.put(1, 'Prodigal Sorcerer', 'sorcerer')
      other.act('sorcerer', { targetSeatId: 2 })
      expect(other.seats[1].lifeTotal).toBe(19)
    })
  })
})

describe("b17c-counter-by-targets", () => {
  const NAMES = [
    "Teferi's Response", 'Siren Stormtamer', 'Diplomatic Escort',
    'Icy Manipulator', 'Stone Rain', 'Prodigal Sorcerer', 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Opt',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const top = (game: any) => game.state.stack[game.state.stack.length - 1].id
  const inHand = (game: any, seatId: number, name: string, id: string) => {
    game.seats[seatId - 1].handCards.push({ ...structuredClone(cards.get(name)), id, ownerSeatId: seatId })
  }
  // Seat 2 activates an ability with a target; seat 1 then has priority.
  function opponentActivates(game: any, cardId: string, targets: any) {
    game.mana()
    game.state.prioritySeatId = 2
    const result = game.activate(cardId, { seatId: 2, ...targets })
    expect(result.ok, result.error).toBe(true)
    game.state.prioritySeatId = 1
    return top(game)
  }

  describe('B17C: counter target spell or ability by what it targets', () => {
    it("Teferi's Response counters an opponent's ability that targets your land and destroys its source; a spell is countered, nothing destroyed", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Forest', 'forest')
      game.put(2, 'Icy Manipulator', 'icy')
      const abilityId = opponentActivates(game, 'icy', { targetCardId: 'forest' })
      const hand = game.seats[0].handCards.length
      const cast = game.cast("Teferi's Response", { targetStackObjectId: abilityId, stackObjectId: abilityId })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.blue).toBe(19)
      game.drain()
      expect(game.find('icy')).toBeUndefined()
      expect(game.zone(2, 'graveyardCards')).toContain('icy')
      expect(game.find('forest').rotation ?? 0).toBe(0)
      expect(game.seats[0].handCards.length).toBe(hand + 2)

      // A spell (Stone Rain) is countered; its card stays in the graveyard.
      const rain = familyTable(cards) as any
      rain.put(1, 'Forest', 'forest')
      rain.state.activeSeatId = 2
      rain.cast('Stone Rain', { targetCardId: 'forest' }, {}, 2)
      const rainId = top(rain)
      rain.state.prioritySeatId = 1
      rain.run("Teferi's Response", { targetStackObjectId: rainId, stackObjectId: rainId })
      expect(rain.find('forest')).toBeTruthy()
      expect(rain.zone(2, 'graveyardCards')).toContain('Stone Rain-spell')

      // Not a land you control, or not an opponent's: illegal.
      const bad = familyTable(cards) as any
      bad.put(2, 'Forest', 'their-forest')
      bad.put(1, 'Grizzly Bears', 'bear')
      bad.put(2, 'Icy Manipulator', 'icy')
      const theirLand = opponentActivates(bad, 'icy', { targetCardId: 'their-forest' })
      expect(bad.cast("Teferi's Response", { targetStackObjectId: theirLand, stackObjectId: theirLand }).ok).toBe(false)
      bad.drain()
      bad.put(1, 'Forest', 'forest')
      bad.put(1, 'Icy Manipulator', 'my-icy')
      bad.mana()
      bad.state.prioritySeatId = 1
      expect(bad.activate('my-icy', { targetCardId: 'forest' }).ok).toBe(true)
      const mine = top(bad)
      expect(bad.cast("Teferi's Response", { targetStackObjectId: mine, stackObjectId: mine }).ok).toBe(false)
    })

    it('Siren Stormtamer counters a spell that targets you or an ability that targets your creature ({U} and sacrifice paid)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Siren Stormtamer', 'siren')
      game.state.activeSeatId = 2
      game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2)
      const boltId = top(game)
      game.state.prioritySeatId = 1
      game.act('siren', { targetStackObjectId: boltId })
      expect(game.zone(1, 'graveyardCards')).toContain('siren')
      expect(game.seats[0].lifeTotal).toBe(20)

      const ping = familyTable(cards) as any
      ping.put(1, 'Siren Stormtamer', 'siren')
      ping.put(1, 'Grizzly Bears', 'bear')
      ping.put(2, 'Prodigal Sorcerer', 'sorcerer')
      const pingId = opponentActivates(ping, 'sorcerer', { targetCardId: 'bear' })
      const paid = ping.activate('siren', { targetStackObjectId: pingId })
      expect(paid.ok, paid.error).toBe(true)
      expect(ping.seats[0].manaCounters.blue).toBe(19)
      expect(ping.zone(1, 'graveyardCards')).toContain('siren')
      ping.drain()
      expect(ping.find('bear').damageMarked ?? 0).toBe(0)

      // A spell that targets the opponent's creature: not a legal target.
      const theirs = familyTable(cards) as any
      theirs.put(1, 'Siren Stormtamer', 'siren')
      theirs.put(2, 'Hill Giant', 'giant')
      theirs.state.activeSeatId = 2
      theirs.cast('Lightning Bolt', { targetCardId: 'giant' }, {}, 2)
      const other = top(theirs)
      theirs.state.prioritySeatId = 1
      expect(theirs.activate('siren', { targetStackObjectId: other }).ok).toBe(false)
    })

    it('Diplomatic Escort counters a spell or ability that targets a creature ({U}, {T}, discard paid); one that targets a player is refused', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Diplomatic Escort', 'escort')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Prodigal Sorcerer', 'sorcerer')
      inHand(game, 1, 'Opt', 'discard-me')
      const pingId = opponentActivates(game, 'sorcerer', { targetCardId: 'giant' })
      const result = game.activate('escort', { targetStackObjectId: pingId, costPayments: [{ cardIds: ['discard-me'] }] })
      expect(result.ok, result.error).toBe(true)
      expect(game.zone(1, 'graveyardCards')).toContain('discard-me')
      expect(game.find('escort').rotation).toBe(90)
      game.drain()
      expect(game.state.stack).toHaveLength(0)
      expect(game.find('giant').damageMarked ?? 0).toBe(0)

      // A spell targeting a creature too.
      const bolt = familyTable(cards) as any
      bolt.put(1, 'Diplomatic Escort', 'escort')
      bolt.put(1, 'Grizzly Bears', 'bear')
      inHand(bolt, 1, 'Opt', 'discard-me')
      bolt.state.activeSeatId = 2
      bolt.cast('Lightning Bolt', { targetCardId: 'bear' }, {}, 2)
      const boltId = top(bolt)
      bolt.state.prioritySeatId = 1
      expect(bolt.activate('escort', { targetStackObjectId: boltId, costPayments: [{ cardIds: ['discard-me'] }] }).ok).toBe(true)
      bolt.drain()
      expect(bolt.find('bear')).toBeTruthy()

      const player = familyTable(cards) as any
      player.put(1, 'Diplomatic Escort', 'escort')
      player.put(2, 'Prodigal Sorcerer', 'sorcerer')
      inHand(player, 1, 'Opt', 'discard-me')
      const atPlayer = opponentActivates(player, 'sorcerer', { targetSeatId: 1 })
      expect(player.activate('escort', { targetStackObjectId: atPlayer, costPayments: [{ cardIds: ['discard-me'] }] }).ok).toBe(false)
    })
  })
})

describe("b17d-counterlash", () => {
  const NAMES = ['Counterlash', 'Lightning Bolt', 'Shock', 'Grizzly Bears', 'Hill Giant', 'Divination', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const top = (game: any) => game.state.stack[game.state.stack.length - 1].id
  const inHand = (game: any, name: string, id: string) => {
    game.seats[0].handCards.push({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1 })
  }

  describe('B17D: Counterlash', () => {
    it('counters the spell and offers a free spell from hand sharing a card type with it (instant with instant)', () => {
      const game = familyTable(cards) as any
      inHand(game, 'Shock', 'shock')
      inHand(game, 'Grizzly Bears', 'bears')
      inHand(game, 'Divination', 'div')
      game.state.activeSeatId = 2
      game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2)
      const boltId = top(game)
      game.state.prioritySeatId = 1
      const cast = game.cast('Counterlash', { targetStackObjectId: boltId, stackObjectId: boltId })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.blue).toBe(18)
      expect(game.seats[0].manaCounters.white + game.seats[0].manaCounters.black + game.seats[0].manaCounters.red
        + game.seats[0].manaCounters.green + game.seats[0].manaCounters.colorless).toBe(96)
      game.resolve()
      expect(game.zone(2, 'graveyardCards')).toContain('Lightning Bolt-spell')
      // Only the instant is offered (not the creature or the sorcery).
      expect(game.offered()).toContain('shock')
      expect(game.offered()).not.toContain('bears')
      expect(game.offered()).not.toContain('div')
      // Cast Shock for free from the offer.
      const shock = game.seats[0].handCards.find((card: any) => card.id === 'shock')
      const before = { ...game.seats[0].manaCounters }
      const free = castSpell(game.seats, game.state, 1, 'shock', getCardSpellDefinition(shock), { targetSeatId: 2 },
        getBattlefieldTriggeredAbilities, { sourceZone: 'effect' }) as any
      expect(free.ok, free.error).toBe(true)
      expect(game.seats[0].manaCounters).toEqual(before)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].lifeTotal).toBe(20)
    })

    it('a creature spell countered offers creature spells; nothing sharing a type: no offer', () => {
      const game = familyTable(cards) as any
      inHand(game, 'Shock', 'shock')
      inHand(game, 'Grizzly Bears', 'bears')
      game.state.activeSeatId = 2
      game.cast('Hill Giant', {}, {}, 2)
      const giantId = top(game)
      game.state.prioritySeatId = 1
      game.cast('Counterlash', { targetStackObjectId: giantId, stackObjectId: giantId })
      game.resolve()
      expect(game.offered()).toEqual(['bears'])

      const none = familyTable(cards) as any
      inHand(none, 'Shock', 'shock')
      none.state.activeSeatId = 2
      none.cast('Divination', {}, {}, 2)
      const divId = top(none)
      none.state.prioritySeatId = 1
      none.cast('Counterlash', { targetStackObjectId: divId, stackObjectId: divId })
      none.resolve()
      expect(none.choice()).toBeFalsy()
      expect(none.zone(2, 'graveyardCards')).toContain('Divination-spell')
    })
  })
})
