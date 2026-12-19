// Consolidated test suite (7 original files).
import '../server/engine/index.mjs'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, getMaximumHandSize, getPlayerStatics } from '../server/card-rules.mjs'
import { defaultRandomInt, resetRandomIntForTests, setRandomIntForTests } from '../server/engine/random.mjs'
import { castSpell as __imp_1_castSpell } from '../server/rules-casting.mjs'
import { findBattlefieldCard } from '../server/rules-characteristics.mjs'
import { adjustPermanentCounter, getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { destroyCreatureForRules } from '../server/rules-state/rules-destruction.mjs'
import { castSpell as __imp_0_castSpell, playBasicLand } from '../server/rules-engine.mjs'
import { sacrificePermanentForRules } from '../server/rules-state.mjs'
import { movePermanentForRules } from '../server/rules-state/rules-zone-moves.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { table } from './support/c3-table'
import { advance, ready } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("b14d-exile-play-and-top", () => {
  const castSpell = __imp_0_castSpell
  // B14D (14 cards): Lightstall Inquisitor, Kotose, the Silent Spider, One with the Multiverse,
  // Edgar, Master Machinist, Sudden Salvation, Syrix, Carrier of the Flame, Stitcher Geralf,
  // Nahiri, Forged in Fury, Cemetery Illuminator, Maralen, Fae Ascendant, Intrepid Paleontologist,
  // Falco Spara, Pactweaver, Durnan of the Yawning Portal, Evendo Brushrazer.
  const NAMES = [
    'Lightstall Inquisitor', 'Kotose, the Silent Spider', 'One with the Multiverse', 'Edgar, Master Machinist',
    'Sudden Salvation', 'Syrix, Carrier of the Flame', 'Stitcher Geralf', 'Nahiri, Forged in Fury',
    'Cemetery Illuminator', 'Maralen, Fae Ascendant', 'Intrepid Paleontologist', 'Falco Spara, Pactweaver',
    'Durnan of the Yawning Portal', 'Evendo Brushrazer',
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Lightning Bolt', 'Sol Ring', 'Mind Stone',
    'Swiftfoot Boots', 'Llanowar Elves', 'Colossal Dreadmaw', 'Chandra\'s Phoenix', 'Island', 'Mountain', 'Forest',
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
  const castFrom = (game: any, seatId: number, card: any, sourceZone: string, targets: any = {}, extra: any = {}) => {
    game.state.prioritySeatId = seatId
    return castSpell(game.seats, game.state, seatId, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, { sourceZone, ...extra }) as any
  }

  describe('B14D Lightstall Inquisitor', () => {
    it('exiles a card from opponent hand; spell cast that way costs {1} more; land played enters tapped', () => {
      const game = table()
      game.put(2, 'Lightning Bolt', 'opp-bolt', 'handCards')
      game.enter('Lightstall Inquisitor', 'inq')
      game.drain()
      expect(game.zone(2, 'exileCards')).toContain('opp-bolt')
      // Seat 2 tries to cast opp-bolt with only {R} -> REFUSED (needs {1}{R}!).
      game.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 }
      const exiledBolt = game.seats[1].exileCards.find((c: any) => c.id === 'opp-bolt')
      expect(castFrom(game, 2, exiledBolt, 'landImpulse', { targetSeatId: 1 }).ok).toBe(false)
      // With {1}{R} it succeeds!
      game.seats[1].manaCounters.colorless = 1
      const ok = castFrom(game, 2, exiledBolt, 'landImpulse', { targetSeatId: 1 })
      expect(ok.ok, ok.error).toBe(true)
      // Land played that way enters tapped.
      const g2 = table()
      g2.put(2, 'Mountain', 'opp-mtn', 'handCards')
      g2.enter('Lightstall Inquisitor', 'inq')
      g2.drain()
      Object.assign(g2.state, { activeSeatId: 2, prioritySeatId: 2, step: 'precombatMain' })
      const played = playBasicLand(g2.seats, g2.state, 2, 'opp-mtn', { sourceZone: 'landImpulse' }) as any
      expect(played.ok, played.error).toBe(true)
      expect(played.entersTapped).toBe(true)
    })
  })

  describe('B14D Kotose, the Silent Spider', () => {
    it('exiles target non-basic GY card + same-named cards, and lets you play one while you control Kotose with any color mana', () => {
      const game = table()
      game.put(2, 'Lightning Bolt', 'b1', 'graveyardCards')
      game.put(2, 'Lightning Bolt', 'b2', 'handCards')
      game.enter('Kotose, the Silent Spider', 'kotose')
      game.drain(['b1'])
      expect(game.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['b1', 'b2']))
      // Pay with {G} (any color mana) to cast b1; casting b1 ends b2's permission!
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 0 }
      const b1 = game.seats[1].exileCards.find((c: any) => c.id === 'b1')
      const cast = castFrom(game, 1, b1, 'landImpulse', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
      game.mana()
      const b2 = game.seats[1].exileCards.find((c: any) => c.id === 'b2')
      expect(castFrom(game, 1, b2, 'landImpulse', { targetSeatId: 2 }).ok).toBe(false)
    })
  })

  describe('B14D One with the Multiverse', () => {
    it('lets you cast a spell from hand or top of library free once per turn', () => {
      const game = table()
      game.put(1, 'One with the Multiverse', 'owm')
      const topAngel = onTop(game, 1, 'Serra Angel', 'top-angel')
      const handBear = game.put(1, 'Grizzly Bears', 'hand-bear', 'handCards')
      for (const c of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[c] = 0
      // Cast Serra Angel from top of library with 0 mana!
      const cast1 = castFrom(game, 1, topAngel, 'libraryTop')
      expect(cast1.ok, cast1.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('top-angel')
      // Second free cast same turn is refused (0 mana).
      expect(castFrom(game, 1, handBear, 'hand').ok).toBe(false)
    })
  })

  describe('B14D Edgar, Master Machinist', () => {
    it('casts an artifact from GY once per turn entering tapped, and gets +X/+0 on attack for greatest artifact MV', () => {
      const game = table()
      const edgar = game.put(1, 'Edgar, Master Machinist', 'edgar'); ready(game, 'edgar')
      const stone = game.put(1, 'Mind Stone', 'stone', 'graveyardCards') // MV 2
      game.mana()
      const cast = castFrom(game, 1, stone, 'graveyardPermission')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.find('stone').rotation).toBe(90)
      // Attack -> gets +2/+0 until end of turn.
      game.attack('edgar'); game.drain()
      expect(game.view(edgar).power).toBe(4)
    })
  })

  describe('B14D Sudden Salvation', () => {
    it('returns up to 3 permanent cards put into GYs from BF this turn tapped under owners control and draws for each opponent', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'my-bear'); game.put(2, 'Hill Giant', 'opp-giant')
      game.kill('my-bear'); game.kill('opp-giant'); game.drain()
      const handBefore = game.seats[0].handCards.length
      game.run('Sudden Salvation', { targetCardIds: ['my-bear', 'opp-giant'] })
      expect(game.find('my-bear').rotation).toBe(90)
      expect(game.find('opp-giant').rotation).toBe(90)
      expect(game.seatOf('opp-giant')).toBe(2)
      expect(game.seats[0].handCards.length).toBe(handBefore + 1)
    })
  })

  describe('B14D Stitcher Geralf', () => {
    it('mills 3 each, exiles up to 2 milled creatures, creates X/X Zombie with total power', () => {
      const game = table()
      game.put(1, 'Stitcher Geralf', 'geralf'); ready(game, 'geralf')
      onTop(game, 1, 'Grizzly Bears', 'm1') // 2/2
      onTop(game, 2, 'Hill Giant', 'm2')    // 3/3
      game.act('geralf', {}, [['m1', 'm2']])
      expect(game.zone(1, 'exileCards')).toContain('m1')
      expect(game.zone(2, 'exileCards')).toContain('m2')
      const z = game.tokens(1, 'Zombie')
      expect(z.length).toBe(1)
      expect(game.view(z[0])).toMatchObject({ power: 5, toughness: 5 })
    })
  })

  describe('B14D Nahiri, Forged in Fury', () => {
    it('equipped creature attack exiles top card; Equipment spells cast free this way, at their normal timing (301.1)', () => {
      const game = table()
      const bear = game.put(1, 'Grizzly Bears', 'bear'); ready(game, 'bear')
      const boots = game.put(1, 'Swiftfoot Boots', 'boots'); boots.attachedToCardId = 'bear'
      game.put(1, 'Nahiri, Forged in Fury', 'nahiri')
      onTop(game, 1, 'Swiftfoot Boots', 'top-boots')
      game.attack('bear'); game.drain()
      const exiledBoots = game.seats[0].exileCards.find((c: any) => c.id === 'top-boots')
      expect(exiledBoots).toBeDefined()
      for (const c of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[c] = 0
      expect(castFrom(game, 1, exiledBoots, 'landImpulse').ok).toBe(false)
      game.state.step = 'postcombatMain'
      const cast = castFrom(game, 1, exiledBoots, 'landImpulse')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('top-boots')
    })
  })

  describe('B14D Cemetery Illuminator', () => {
    it('exiles a GY card on entry and lets you cast a spell from top of library sharing a card type once/turn', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'gy-bear', 'graveyardCards')
      game.enter('Cemetery Illuminator', 'illum')
      game.drain()
      expect(game.zone(2, 'exileCards')).toContain('gy-bear')
      // Noncreature on top -> refused!
      const topBolt = onTop(game, 1, 'Lightning Bolt', 'top-bolt')
      game.mana()
      expect(castFrom(game, 1, topBolt, 'libraryTop', { targetSeatId: 2 }).ok).toBe(false)
      // Creature on top -> allowed!
      const topGiant = onTop(game, 1, 'Hill Giant', 'top-giant')
      const cast = castFrom(game, 1, topGiant, 'libraryTop')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('top-giant')
    })
  })

  describe('B14D Maralen, Fae Ascendant', () => {
    it('exiles top 2 of opponent library on entry and casts 1 spell free with MV <= Elves+Faeries exiled this turn', () => {
      const game = table()
      onTop(game, 2, 'Serra Angel', 'opp-angel') // MV 5
      onTop(game, 2, 'Lightning Bolt', 'opp-bolt') // MV 1
      game.enter('Maralen, Fae Ascendant', 'maralen')
      game.drain(['2'])
      expect(game.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['opp-bolt', 'opp-angel']))
      for (const c of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[c] = 0
      // Only 1 Elf/Faerie (Maralen) -> MV 5 refused, MV 1 allowed free!
      const angel = game.seats[1].exileCards.find((c: any) => c.id === 'opp-angel')
      const bolt = game.seats[1].exileCards.find((c: any) => c.id === 'opp-bolt')
      expect(castFrom(game, 1, angel, 'landImpulse').ok).toBe(false)
      const cast = castFrom(game, 1, bolt, 'landImpulse', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
    })
  })

  describe('B14D Intrepid Paleontologist', () => {
    it('exiles GY card and casts owned Dinosaur creature from linked exile with a finality counter', () => {
      const game = table()
      game.put(1, 'Intrepid Paleontologist', 'paleo')
      game.put(1, 'Colossal Dreadmaw', 'dino', 'graveyardCards')
      game.act('paleo', { index: 1, targetCardId: 'dino' })
      const dino = game.seats[0].exileCards.find((c: any) => c.id === 'dino')
      expect(dino).toBeDefined()
      game.mana()
      const cast = castFrom(game, 1, dino, 'landImpulse')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.find('dino').finalityCounters).toBe(1)
    })
  })

  describe('B14D Falco Spara, Pactweaver', () => {
    it('enters with a shield counter and casts top spell by removing a counter from a creature you control', () => {
      const game = table()
      game.run('Falco Spara, Pactweaver')
      const falco = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Falco Spara, Pactweaver')
      expect(falco.shieldCounters).toBe(1)
      const topBear = onTop(game, 1, 'Grizzly Bears', 'top-bear')
      game.mana()
      // Refused without paying the counter removal cost.
      expect(castFrom(game, 1, topBear, 'libraryTop').ok).toBe(false)
      // Allowed removing the shield counter from Falco!
      const cast = castFrom(game, 1, topBear, 'libraryTop', {}, { costs: { payments: [{ cardIds: [falco.id] }] } })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('top-bear')
    })
  })

  describe('B14D Durnan of the Yawning Portal', () => {
    it('attacks: exiles creature from top 4 and casts it from exile with undaunted ({1} less per opponent)', () => {
      const game = table()
      game.put(1, 'Durnan of the Yawning Portal', 'durnan'); ready(game, 'durnan')
      onTop(game, 1, 'Hill Giant', 'top-giant') // {3}{R} -> with 1 opponent costs {2}{R}
      game.attack('durnan'); game.drain([['top-giant']])
      const giant = game.seats[0].exileCards.find((c: any) => c.id === 'top-giant')
      expect(giant).toBeDefined()
      Object.assign(game.state, { step: 'postcombatMain', activeSeatId: 1, prioritySeatId: 1 })
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 2 }
      const cast = castFrom(game, 1, giant, 'landImpulse')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('top-giant')
    })
  })

  describe('B14D Evendo Brushrazer', () => {
    it('exiles top card when you sacrifice a nontoken permanent and lets you play it during your turn after sacrificing', () => {
      const game = table()
      game.put(1, 'Evendo Brushrazer', 'brush'); ready(game, 'brush')
      game.put(1, 'Mountain', 'm1')
      onTop(game, 1, 'Grizzly Bears', 'top-bear')
      // Activate {T}, Sacrifice a land: Add {R}{R} -> triggers nontoken sacrifice!
      game.act('brush', { index: 0, costPayments: [{ cardIds: ['m1'] }] })
      const bear = game.seats[0].exileCards.find((c: any) => c.id === 'top-bear')
      expect(bear).toBeDefined()
      game.mana()
      const cast = castFrom(game, 1, bear, 'landImpulse')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('top-bear')
    })
  })
})

describe("b15a-draw-replacements", () => {
  // B15A: Sages of the Anima, Blood Scrivener, Tomorrow, Azami's Familiar, Obstinate Familiar,
  // Eruth, Tormented Prophet, Living Conundrum, Spirit of the Labyrinth, Chains of Mephistopheles,
  // Breathstealer's Crypt, Words of Worship, Words of Wilding, Words of Waste, Words of Wind.
  const NAMES = [
    'Sages of the Anima', 'Blood Scrivener', "Tomorrow, Azami's Familiar", 'Obstinate Familiar',
    'Eruth, Tormented Prophet', 'Living Conundrum', 'Spirit of the Labyrinth',
    'Chains of Mephistopheles', "Breathstealer's Crypt",
    'Words of Worship', 'Words of Wilding', 'Words of Waste', 'Words of Wind',
    'Divination', 'Grizzly Bears', 'Craw Wurm', 'Island', 'Mountain', 'Lightning Bolt',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function setDeck(game: any, seatId: number, entries: [string, string][]) {
    // mainDeck top is the last element (drawCard uses .pop()).
    const seat = game.seats[seatId - 1]
    seat.mainDeck = []
    for (const [name, id] of entries) game.put(seatId, name, id, 'mainDeck')
  }

  describe('B15A Sages of the Anima', () => {
    it('replaces a draw by revealing top 3, putting all creatures into hand and rest on bottom', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sages of the Anima', 'sages')
      // Top 3 are bear1, bolt1, wurm1 (last element is top)
      setDeck(game, 1, [['Island', 'bot1'], ['Craw Wurm', 'wurm1'], ['Lightning Bolt', 'bolt1'], ['Grizzly Bears', 'bear1']])

      game.step('upkeep', 1)
      game.drain()

      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['bear1', 'wurm1']))
      expect(game.zone(1, 'handCards')).not.toContain('bolt1')
      expect(game.zone(1, 'mainDeck')[0]).toBe('bolt1')
      expect(game.zone(1, 'mainDeck')).toEqual(['bolt1', 'bot1'])
    })

    it('puts nothing into hand when no creature cards are among the top 3', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sages of the Anima', 'sages')
      setDeck(game, 1, [['Island', 'i1'], ['Mountain', 'm1'], ['Lightning Bolt', 'b1']])

      game.step('upkeep', 1)
      game.drain([['i1', 'm1', 'b1']])

      expect(game.zone(1, 'handCards')).toEqual([])
      expect(game.zone(1, 'mainDeck').length).toBe(3)
    })
  })

  describe('B15A Blood Scrivener', () => {
    it('draws 2 cards and loses 1 life when drawing with an empty hand, and draws normally when hand is nonempty', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Blood Scrivener', 'scriv')
      setDeck(game, 1, [['Island', 'd1'], ['Mountain', 'd2'], ['Grizzly Bears', 'd3'], ['Craw Wurm', 'd4']])

      // Empty hand: draw step replaces 1 draw with 2 draws + lose 1 life (CR 614.5: doesn't recurse)
      game.step('upkeep', 1)
      game.drain()
      expect(game.zone(1, 'handCards')).toEqual(['d4', 'd3'])
      expect(game.seats[0].lifeTotal).toBe(19)

      // Hand is now nonempty: next draw is normal (1 card, no life loss)
      game.state.step = 'precombatMain'; game.state.prioritySeatId = 1
      game.run('Divination')
      expect(game.zone(1, 'handCards')).toEqual(['d4', 'd3', 'd2', 'd1'])
      expect(game.seats[0].lifeTotal).toBe(19)
    })
  })

  describe("B15A Tomorrow, Azami's Familiar", () => {
    it('replaces each draw of a multi-card draw with look at top 3, put 1 into hand and rest on bottom (CR 121.2)', () => {
      const game = familyTable(cards) as any
      game.put(1, "Tomorrow, Azami's Familiar", 'tomorrow')
      setDeck(game, 1, [
        ['Island', 'i1'], ['Mountain', 'm1'], ['Craw Wurm', 'w1'],
        ['Lightning Bolt', 'b1'], ['Grizzly Bears', 'g1'], ['Island', 'i2'],
      ])

      // Divination draws 2 -> two separate look-3-pick-1 choices
      const cast = game.cast('Divination')
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      // First draw looks at i2, g1, b1 -> pick g1, order rest [b1, i2]
      // Second draw looks at w1, m1, i1 -> pick w1, order rest [m1, i1]
      game.drain([['g1'], ['b1', 'i2'], ['w1'], ['m1', 'i1']])

      expect(game.zone(1, 'handCards')).toEqual(['g1', 'w1'])
      expect(game.zone(1, 'mainDeck').length).toBe(4)
    })
  })

  describe('B15A Obstinate Familiar', () => {
    it('may skip a draw or decline and draw normally, per card in a multi-card draw', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Obstinate Familiar', 'fam')
      setDeck(game, 1, [['Island', 'd1'], ['Mountain', 'd2']])

      // Divination draws 2: skip first ('yes'), draw second ('no')
      const cast = game.cast('Divination')
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain(['yes', 'no'])

      expect(game.zone(1, 'handCards')).toEqual(['d2'])
      expect(game.zone(1, 'mainDeck')).toEqual(['d1'])
    })
  })

  describe('B15A Eruth, Tormented Prophet', () => {
    it('exiles top 2 with play permission this turn instead of drawing', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Eruth, Tormented Prophet', 'eruth')
      setDeck(game, 1, [['Island', 'd1'], ['Grizzly Bears', 'd2'], ['Lightning Bolt', 'd3']])

      game.step('upkeep', 1)
      game.drain()

      expect(game.zone(1, 'handCards')).toEqual([])
      expect(game.zone(1, 'exileCards')).toEqual(['d3', 'd2'])
      expect(game.zone(1, 'mainDeck')).toEqual(['d1'])
    })
  })

  describe('B15A Living Conundrum', () => {
    it('skips drawing from an empty library and becomes 10/10 with flying and vigilance only while library is empty', () => {
      const game = familyTable(cards) as any
      const card = game.put(1, 'Living Conundrum', 'con')
      setDeck(game, 1, [['Island', 'd1']])

      // Library nonempty: 2/5 without flying/vigilance
      const v1 = game.view(card)
      expect([v1.power, v1.toughness]).toEqual([2, 5])
      expect(v1.keywords).not.toContain('Flying')

      // Draw the last card -> library becomes empty
      game.step('upkeep', 1)
      game.drain()
      expect(game.zone(1, 'mainDeck')).toEqual([])
      expect(game.seats[0].isEliminated).not.toBe(true)

      // Library empty: 10/10 with flying and vigilance
      const v2 = game.view(card)
      expect([v2.power, v2.toughness]).toEqual([10, 10])
      expect(v2.keywords).toEqual(expect.arrayContaining(['Flying', 'Vigilance']))

      // Attempting to draw from empty library is skipped (no loss!)
      game.state.step = 'precombatMain'; game.state.prioritySeatId = 1
      game.run('Divination')
      expect(game.seats[0].pendingLossReason).toBeUndefined()
      expect(game.seats[0].isEliminated).not.toBe(true)
    })
  })

  describe('B15A Spirit of the Labyrinth', () => {
    it('allows the first card drawn each turn and prevents any further draws that turn for each player', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Spirit of the Labyrinth', 'spirit')
      setDeck(game, 1, [['Island', 'd1'], ['Mountain', 'd2'], ['Grizzly Bears', 'd3']])

      // Divination tries to draw 2: draws 1 (d3), second is prohibited
      game.run('Divination')
      expect(game.zone(1, 'handCards')).toEqual(['d3'])
      expect(game.zone(1, 'mainDeck')).toEqual(['d1', 'd2'])

      // Opponent also capped at 1 card this turn
      setDeck(game, 2, [['Island', 'o1'], ['Mountain', 'o2']])
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      const oppDiv = game.cast('Divination', {}, {}, 2)
      expect(oppDiv.ok, oppDiv.error).toBe(true)
      game.trigger(oppDiv.events ?? []); game.drain()
      expect(game.zone(2, 'handCards')).toEqual(['o2'])
      expect(game.zone(2, 'mainDeck')).toEqual(['o1'])
    })
  })

  describe('B15A Chains of Mephistopheles', () => {
    it('does not replace the first draw of a draw step, replaces extra draws with discard-then-draw or mill if hand empty', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Chains of Mephistopheles', 'chains')
      setDeck(game, 1, [['Island', 'd1'], ['Mountain', 'd2'], ['Grizzly Bears', 'd3'], ['Craw Wurm', 'd4']])

      // First draw of draw step is NOT replaced
      game.step('upkeep', 1)
      game.drain()
      expect(game.zone(1, 'handCards')).toEqual(['d4'])
      expect(game.zone(1, 'graveyardCards')).toEqual([])

      // Second draw this turn (Divination, 2 cards):
      // Card 1: hand has d4 -> discard d4, then draw d3
      // Card 2: hand has d3 -> discard d3, then draw d2
      game.state.step = 'precombatMain'; game.state.prioritySeatId = 1
      const cast = game.cast('Divination')
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain(['d4', 'd3'])
      expect(game.zone(1, 'handCards')).toEqual(['d2'])
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['d4', 'd3']))

      // Empty hand: extra draw mills instead of drawing
      game.seats[0].handCards = []
      game.run('Divination')
      expect(game.zone(1, 'handCards')).toEqual([])
      expect(game.zone(1, 'graveyardCards')).toContain('d1')
    })
  })

  describe("B15A Breathstealer's Crypt", () => {
    it('draws noncreature normally, asks to pay 3 life for a creature, discards if declined or unable to pay', () => {
      const game = familyTable(cards) as any
      game.put(1, "Breathstealer's Crypt", 'crypt')
      setDeck(game, 1, [['Craw Wurm', 'wurm1'], ['Grizzly Bears', 'bear1'], ['Island', 'isle1']])

      // 1. Noncreature (isle1): drawn normally, no choice
      game.step('upkeep', 1)
      game.drain()
      expect(game.zone(1, 'handCards')).toEqual(['isle1'])
      expect(game.seats[0].lifeTotal).toBe(20)

      // 2. Divination draws bear1 (pay 3 life -> keep) then wurm1 (decline -> discard)
      game.state.step = 'precombatMain'; game.state.prioritySeatId = 1
      const cast = game.cast('Divination')
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain(['yes', 'no'])
      expect(game.seats[0].lifeTotal).toBe(17)
      expect(game.zone(1, 'handCards')).toEqual(['isle1', 'bear1'])
      expect(game.zone(1, 'graveyardCards')).toContain('wurm1')

      // 3. Life < 3: creature is automatically discarded without paying
      game.seats[0].lifeTotal = 2
      setDeck(game, 1, [['Island', 'safe1'], ['Grizzly Bears', 'bear2']])
      game.run('Divination')
      expect(game.zone(1, 'handCards')).not.toContain('bear2')
      expect(game.zone(1, 'graveyardCards')).toContain('bear2')
      expect(game.seats[0].lifeTotal).toBe(2)
    })
  })

  describe('B15A Words cycle (Worship, Wilding, Waste, Wind) & CR 616.1 ordering', () => {
    it('replaces only the next draw this turn with gain 5 life / 2/2 Bear / opponents discard / each bounces', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Words of Worship', 'worship')
      game.put(1, 'Words of Wilding', 'wilding')
      game.put(1, 'Words of Waste', 'waste')
      game.put(1, 'Words of Wind', 'wind')
      game.put(2, 'Island', 'oppHand', 'handCards')
      game.put(2, 'Grizzly Bears', 'oppBear')
      setDeck(game, 1, [['Island', 'd1'], ['Mountain', 'd2'], ['Island', 'd3'], ['Mountain', 'd4'], ['Island', 'd5']])

      // Activate Words of Worship, then draw 2 with Divination: first draw -> +5 life, second -> draws d5
      game.act('worship')
      game.run('Divination')
      expect(game.seats[0].lifeTotal).toBe(25)
      expect(game.zone(1, 'handCards')).toEqual(['d5'])

      // Activate Words of Wilding: next draw creates a 2/2 Bear
      game.act('wilding')
      game.step('upkeep', 1)
      game.drain()
      expect(game.tokens(1, 'Bear').length).toBe(1)
      expect(game.zone(1, 'handCards')).toEqual(['d5'])

      // Activate Words of Waste: next draw makes opponent discard oppHand
      game.state.step = 'precombatMain'; game.state.prioritySeatId = 1
      game.act('waste')
      game.run('Divination')
      expect(game.zone(2, 'handCards')).toEqual([])
      expect(game.zone(2, 'graveyardCards')).toContain('oppHand')
      expect(game.zone(1, 'handCards')).toEqual(['d5', 'd4'])

      // Activate Words of Wind: next draw makes each player bounce a permanent (opp has only oppBear -> auto-chosen)
      game.act('wind')
      const cast = game.cast('Divination')
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain([['wind']])
      expect(game.zone(1, 'handCards')).toContain('wind')
      expect(game.zone(2, 'handCards')).toContain('oppBear')
    })

    it('prompts CR 616.1 replacement ordering when Eruth and Words of Worship both apply to a draw', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Eruth, Tormented Prophet', 'eruth')
      game.put(1, 'Words of Worship', 'worship')
      setDeck(game, 1, [['Island', 'd1'], ['Mountain', 'd2'], ['Grizzly Bears', 'd3']])

      game.act('worship')
      const cast = game.cast('Divination')
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.resolve()
      // Should ask for CR 616.1 order between Eruth and Words of Worship
      expect(game.choice()?.decision?.type).toBe('orderObjects')
      const opts = game.choice().decision.options
      const worshipOpt = opts.find((o: any) => o.name.includes('Words of Worship'))
      const eruthOpt = opts.find((o: any) => o.name.includes('Eruth'))
      expect(worshipOpt).toBeTruthy()
      expect(eruthOpt).toBeTruthy()
      // Choose Words of Worship first -> first draw becomes +5 life; second draw uses Eruth (exiles top 2)
      game.answer(1, { values: [worshipOpt.id, eruthOpt.id] })
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(25)
      expect(game.zone(1, 'exileCards')).toEqual(['d3', 'd2'])
    })
  })
})

describe("b15b-draw-and-player-statics", () => {
  // B15B: Out of the Tombs, Urabrask, Heretic Praetor, Plagiarize, Archmage Ascension,
  // Reed Richards, Smartest Man, Alms Collector, Enduring Renewal, Zur's Weirding,
  // Wandering Eye, Telepathy, Platinum Emperion, Flare of Fortitude, Midnight Oil, Inspired Idea.
  const NAMES = [
    'Out of the Tombs', 'Urabrask, Heretic Praetor', 'Plagiarize', 'Archmage Ascension',
    'Reed Richards, Smartest Man', 'Alms Collector', 'Enduring Renewal', "Zur's Weirding",
    'Wandering Eye', 'Telepathy', 'Platinum Emperion', 'Flare of Fortitude',
    'Midnight Oil', 'Inspired Idea',
    'Divination', 'Grizzly Bears', 'Craw Wurm', 'Savannah Lions', 'Island', 'Mountain',
    'Lightning Bolt', 'Stream of Life', 'Sign in Blood', 'Mind Rot', 'Forest',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function setDeck(game: any, seatId: number, entries: [string, string][]) {
    const seat = game.seats[seatId - 1]
    seat.mainDeck = []
    for (const [name, id] of entries) game.put(seatId, name, id, 'mainDeck')
  }

  describe('B15B Out of the Tombs', () => {
    it('adds 2 eon counters and mills equal to eon counters on upkeep; replaces empty-library draw with creature return or loss', () => {
      const game = familyTable(cards) as any
      const tombs = game.put(1, 'Out of the Tombs', 'tombs')
      setDeck(game, 1, [['Island', 'd1'], ['Grizzly Bears', 'bear1']])

      // Upkeep: +2 eon counters, mills 2 (bear1 and d1) -> library is now empty!
      game.step('untap', 1)
      game.drain()
      expect(getCounterAmount(tombs, 'eon')).toBe(2)
      expect(game.zone(1, 'mainDeck')).toEqual([])
      expect(game.zone(1, 'graveyardCards')).toContain('bear1')

      // Draw step with empty library & creature in gy -> returns bear1 to battlefield
      game.step('upkeep', 1)
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('bear1')
      expect(game.seats[0].isEliminated).not.toBe(true)

      // Draw again with empty library & NO creature in gy -> loses the game
      game.state.step = 'precombatMain'; game.state.prioritySeatId = 1
      game.run('Divination')
      expect(game.seats[0].isEliminated || game.state.gameOver).toBe(true)
    })
  })

  describe('B15B Urabrask, Heretic Praetor', () => {
    it('exiles top card on your upkeep and replaces each opponent\'s first draw on their turn with impulse exile', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Urabrask, Heretic Praetor', 'urab')
      setDeck(game, 1, [['Island', 'my1'], ['Mountain', 'my2']])
      setDeck(game, 2, [['Island', 'opp1'], ['Mountain', 'opp2'], ['Grizzly Bears', 'opp3']])

      // Your upkeep: exiles top card (my2)
      game.step('untap', 1)
      game.drain()
      expect(game.zone(1, 'exileCards')).toEqual(['my2'])

      // Opponent's upkeep: adds 1-use draw replacement for opponent
      game.step('untap', 2)
      game.drain()
      // Opponent's draw step: first draw is replaced with exiling opp3
      game.step('upkeep', 2)
      game.drain()
      expect(game.zone(2, 'exileCards')).toEqual(['opp3'])
      expect(game.zone(2, 'handCards')).toEqual([])

      // Opponent's second draw this turn is normal (opp2 drawn into hand)
      game.state.step = 'precombatMain'; game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      const div = game.cast('Divination', {}, {}, 2)
      expect(div.ok, div.error).toBe(true)
      game.trigger(div.events ?? []); game.drain()
      expect(game.zone(2, 'handCards')).toEqual(['opp2', 'opp1'])
    })
  })

  describe('B15B Plagiarize', () => {
    it('replaces target player\'s draws this turn with you drawing instead', () => {
      const game = familyTable(cards) as any
      setDeck(game, 1, [['Island', 'my1'], ['Mountain', 'my2']])
      setDeck(game, 2, [['Island', 'opp1'], ['Mountain', 'opp2']])

      game.run('Plagiarize', { targetSeatId: 2 })
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      const div = game.cast('Divination', {}, {}, 2)
      expect(div.ok, div.error).toBe(true)
      game.trigger(div.events ?? []); game.drain()

      expect(game.zone(2, 'handCards')).toEqual([])
      expect(game.zone(1, 'handCards')).toEqual(['my2', 'my1'])
    })
  })

  describe('B15B Archmage Ascension', () => {
    it('adds quest counter at end step only if you drew 2+ cards; at 6+ quest counters replaces draw with optional library search', () => {
      const game = familyTable(cards) as any
      const asc = game.put(1, 'Archmage Ascension', 'asc')
      setDeck(game, 1, [['Craw Wurm', 'wurm1'], ['Island', 'i1'], ['Mountain', 'm1'], ['Forest', 'f1']])

      // End step with 0 draws: no trigger
      game.step('postcombatMain', 1)
      game.drain()
      expect(getCounterAmount(asc, 'quest')).toBe(0)

      // Draw 2 cards, then end step: may put quest counter -> 1
      game.state.step = 'precombatMain'; game.state.prioritySeatId = 1
      game.run('Divination')
      game.step('postcombatMain', 1)
      game.drain(['yes'])
      expect(getCounterAmount(asc, 'quest')).toBe(1)

      // Give it 6 quest counters: next draw asks to search library -> pick wurm1
      adjustPermanentCounter(asc, 'quest', 5)
      game.step('upkeep', 1)
      game.drain(['yes', 'wurm1'])
      expect(game.zone(1, 'handCards')).toContain('wurm1')
    })
  })

  describe('B15B Reed Richards, Smartest Man', () => {
    it('grants no max hand size and replaces only the first extra draw each turn with drawing 4', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Reed Richards, Smartest Man', 'reed')
      setDeck(game, 1, [
        ['Island', 'd1'], ['Island', 'd2'], ['Island', 'd3'], ['Island', 'd4'],
        ['Island', 'd5'], ['Island', 'd6'], ['Island', 'd7'],
      ])
      expect(getPlayerStatics(game.seats, game.state, 1).noMaximumHandSize).toBe(true)

      // First draw of draw step: normal (1 card: d7)
      game.step('upkeep', 1)
      game.drain()
      expect(game.zone(1, 'handCards')).toEqual(['d7'])

      // Divination (2 draws): first draw -> 4 cards (d6, d5, d4, d3), second draw -> 1 card (d2) = 5 new cards (6 total)
      game.state.step = 'precombatMain'; game.state.prioritySeatId = 1
      game.run('Divination')
      expect(game.zone(1, 'handCards').length).toBe(6)
      expect(game.zone(1, 'mainDeck')).toEqual(['d1'])
    })
  })

  describe('B15B Alms Collector', () => {
    it('replaces an opponent drawing 2+ cards with you and that opponent each drawing 1, leaving 1-card draws and your draws alone', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Alms Collector', 'alms')
      setDeck(game, 1, [['Island', 'my1'], ['Mountain', 'my2'], ['Forest', 'my3']])
      setDeck(game, 2, [['Island', 'opp1'], ['Mountain', 'opp2'], ['Forest', 'opp3']])

      // Opponent draws 1 in draw step: normal
      game.step('upkeep', 2)
      game.drain()
      expect(game.zone(2, 'handCards')).toEqual(['opp3'])
      expect(game.zone(1, 'handCards')).toEqual([])

      // Opponent casts Divination (2 cards): replaced -> seat 1 draws my3, seat 2 draws opp2
      game.state.step = 'precombatMain'; game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      const div = game.cast('Divination', {}, {}, 2)
      expect(div.ok, div.error).toBe(true)
      game.trigger(div.events ?? []); game.drain()
      expect(game.zone(1, 'handCards')).toEqual(['my3'])
      expect(game.zone(2, 'handCards')).toEqual(['opp3', 'opp2'])

      // Controller casts Divination (2 cards): NOT replaced -> draws 2
      game.state.activeSeatId = 1; game.state.prioritySeatId = 1
      game.run('Divination')
      expect(game.zone(1, 'handCards')).toEqual(['my3', 'my2', 'my1'])
    })
  })

  describe('B15B Enduring Renewal', () => {
    it('reveals your hand, replaces draws (creatures to gy, noncreatures drawn), and returns your dying creatures to hand', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Enduring Renewal', 'renewal')
      game.put(1, 'Grizzly Bears', 'bfBear')
      setDeck(game, 1, [['Island', 'isle1'], ['Craw Wurm', 'wurm1']])

      expect(getPlayerStatics(game.seats, game.state, 1).playWithHandRevealed).toBe(true)
      expect(getPlayerStatics(game.seats, game.state, 2).playWithHandRevealed).toBe(false)

      // Divination draws 2: top is wurm1 (creature -> gy), next is isle1 (noncreature -> drawn)
      game.run('Divination')
      expect(game.zone(1, 'graveyardCards')).toContain('wurm1')
      expect(game.zone(1, 'handCards')).toEqual(['isle1'])

      // Creature owned by you dies -> returned to hand
      game.kill('bfBear')
      game.drain()
      expect(game.zone(1, 'handCards')).toContain('bfBear')
    })
  })

  describe("B15B Zur's Weirding, Wandering Eye, Telepathy", () => {
    it("Zur's Weirding reveals all hands and lets another player pay 2 life to bin a drawn card", () => {
      const game = familyTable(cards) as any
      game.put(1, "Zur's Weirding", 'zw')
      setDeck(game, 1, [['Island', 'i1'], ['Mountain', 'm1']])

      expect(getPlayerStatics(game.seats, game.state, 1).playWithHandRevealed).toBe(true)
      expect(getPlayerStatics(game.seats, game.state, 2).playWithHandRevealed).toBe(true)

      // Divination draws 2: for m1 opponent pays 2 life -> gy; for i1 opponent declines -> drawn
      const cast = game.cast('Divination')
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain(['yes', 'no'])
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.zone(1, 'graveyardCards')).toContain('m1')
      expect(game.zone(1, 'handCards')).toEqual(['i1'])
    })

    it('Wandering Eye reveals all hands; Telepathy reveals only opponents\' hands', () => {
      const g1 = familyTable(cards) as any
      g1.put(1, 'Wandering Eye', 'eye')
      expect(getPlayerStatics(g1.seats, g1.state, 1).playWithHandRevealed).toBe(true)
      expect(getPlayerStatics(g1.seats, g1.state, 2).playWithHandRevealed).toBe(true)

      const g2 = familyTable(cards) as any
      g2.put(1, 'Telepathy', 'tele')
      expect(getPlayerStatics(g2.seats, g2.state, 1).playWithHandRevealed).toBe(false)
      expect(getPlayerStatics(g2.seats, g2.state, 2).playWithHandRevealed).toBe(true)
    })
  })

  describe('B15B Platinum Emperion & Flare of Fortitude', () => {
    it('Platinum Emperion prevents all life gain and life loss for its controller', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Platinum Emperion', 'emp')

      // Damage to you does not change life
      game.run('Lightning Bolt', { targetSeatId: 1 })
      expect(game.seats[0].lifeTotal).toBe(20)

      // Life gain does not change life
      game.run('Stream of Life', { targetSeatId: 1 }, { xValue: 5 })
      expect(game.seats[0].lifeTotal).toBe(20)

      // Opponent's life still changes normally
      const bolt2 = game.castRaw(1, 'Lightning Bolt', 'b2', { targetSeatId: 2 })
      expect(bolt2.ok, bolt2.error).toBe(true)
      game.trigger(bolt2.events ?? []); game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
    })

    it('Flare of Fortitude can be cast by sacrificing a nontoken white creature, freezes life total and grants hexproof & indestructible until EOT', () => {
      const game = familyTable(cards) as any
      const lions = game.put(1, 'Savannah Lions', 'lions')
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      for (const c of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[c] = 0

      // Cast for free via alternative cost (sacrifice nontoken white creature)
      const cast = game.castRaw(1, 'Flare of Fortitude', 'flare', {}, { costs: { alternative: 0, payments: [{ cardIds: [lions.id] }] } })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('lions')
      expect(game.view(bear).keywords).toEqual(expect.arrayContaining(['Hexproof', 'Indestructible']))

      // Life total can't change this turn
      game.mana()
      game.run('Lightning Bolt', { targetSeatId: 1 })
      expect(game.seats[0].lifeTotal).toBe(20)

      // Next turn, life total can change again
      game.endTurn()
      game.mana()
      game.state.activeSeatId = 1; game.state.prioritySeatId = 1; game.state.step = 'precombatMain'
      const bolt2 = game.castRaw(1, 'Lightning Bolt', 'b2', { targetSeatId: 1 })
      expect(bolt2.ok, bolt2.error).toBe(true)
      game.trigger(bolt2.events ?? []); game.drain()
      expect(game.seats[0].lifeTotal).toBe(17)
    })
  })

  describe('B15B Midnight Oil & Inspired Idea', () => {
    it('Midnight Oil enters with 7 hour counters, sets max hand size to hour counters, draws & removes 2 on draw step, and loses 1 life on discard', () => {
      const game = familyTable(cards) as any
      game.run('Midnight Oil')
      const oil = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Midnight Oil')
      expect(getCounterAmount(oil, 'hour')).toBe(7)
      expect(getMaximumHandSize(game.seats, 1, game.state)).toBe(7)

      // Draw step: draws 1 (turn draw) + 1 (oil trigger) and removes 2 hour counters -> 5
      game.step('upkeep', 1)
      game.drain()
      expect(getCounterAmount(oil, 'hour')).toBe(5)
      expect(getMaximumHandSize(game.seats, 1, game.state)).toBe(5)

      // Discarding a card loses 1 life (2 cards discarded via Mind Rot -> -2 life)
      game.state.step = 'precombatMain'; game.state.prioritySeatId = 1
      const rot = game.cast('Mind Rot', { targetSeatId: 1 })
      expect(rot.ok, rot.error).toBe(true)
      game.trigger(rot.events ?? []); game.resolve()
      while (game.choice()) {
        const ch = game.choice()
        const opt = ch.decision.options[0].value
        const ans = game.answer(ch.chooserSeatId, { value: opt })
        game.trigger(ans.events ?? [])
      }
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(18)
    })

    it('Inspired Idea reduces max hand size by 3 for the rest of the game unless cast for its Cleave cost', () => {
      const game = familyTable(cards) as any
      setDeck(game, 1, [
        ['Island', 'd1'], ['Island', 'd2'], ['Island', 'd3'],
        ['Island', 'd4'], ['Island', 'd5'], ['Island', 'd6'],
      ])
      // Cast cleaved -> draws 3, max hand size stays 7
      game.run('Inspired Idea', {}, { costs: { alternative: 0 } })
      expect(game.zone(1, 'handCards').length).toBe(3)
      expect(getMaximumHandSize(game.seats, 1, game.state)).toBe(7)

      // Cast normally -> draws 3, max hand size reduced by 3 (to 4) even after end of turn
      const c2 = game.castRaw(1, 'Inspired Idea', 'ii2')
      expect(c2.ok, c2.error).toBe(true)
      game.trigger(c2.events ?? []); game.drain()
      expect(game.zone(1, 'handCards').length).toBe(6)
      expect(getMaximumHandSize(game.seats, 1, game.state)).toBe(4)
      game.endTurn()
      expect(getMaximumHandSize(game.seats, 1, game.state)).toBe(4)
    })
  })
})

describe("b15c-player-facts", () => {
  // B15C: Wild Mammoth, Thoughtbound Primoc, Loxodon Peacekeeper, No Witnesses, Preacher of the Schism,
  // Scourge of the Throne, Battle Angels of Tyr, Rix Maadi Guildmage, Keeper of the Mind, Keeper of the Light,
  // Keeper of the Flame, Namor, Atlantean King, Balancing Act, Tales of the Ancestors, Nerd Rage.
  const NAMES = [
    'Wild Mammoth', 'Thoughtbound Primoc', 'Loxodon Peacekeeper', 'No Witnesses',
    'Preacher of the Schism', 'Scourge of the Throne', 'Battle Angels of Tyr',
    'Rix Maadi Guildmage', 'Keeper of the Mind', 'Keeper of the Light', 'Keeper of the Flame',
    'Namor, Atlantean King', 'Balancing Act', 'Tales of the Ancestors', 'Nerd Rage',
    'Grizzly Bears', 'Fugitive Wizard', 'Island', 'Mountain', 'Lightning Bolt', 'Opt',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('B15C Wild Mammoth, Thoughtbound Primoc, Loxodon Peacekeeper', () => {
    it('Wild Mammoth changes control on upkeep only when one player strictly controls the most creatures', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Wild Mammoth', 'mam')
      game.put(2, 'Grizzly Bears', 'oppBear')

      // Tied 1-1: stays with seat 1
      game.step('untap', 1)
      game.drain()
      expect(game.seatOf('mam')).toBe(1)

      // Opponent has 2 creatures vs 1: opponent gains control
      game.put(2, 'Grizzly Bears', 'oppBear2')
      game.step('untap', 1)
      game.drain()
      expect(game.seatOf('mam')).toBe(2)
    })

    it('Thoughtbound Primoc changes control on upkeep only when one player strictly controls the most Wizards', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Thoughtbound Primoc', 'primoc')
      game.put(1, 'Fugitive Wizard', 'w1')
      game.put(2, 'Fugitive Wizard', 'w2')

      // Tied 1-1 Wizards: stays with seat 1
      game.step('untap', 1)
      game.drain()
      expect(game.seatOf('primoc')).toBe(1)

      // Seat 2 has 2 Wizards: gains control
      game.put(2, 'Fugitive Wizard', 'w3')
      game.step('untap', 1)
      game.drain()
      expect(game.seatOf('primoc')).toBe(2)
    })

    it('Loxodon Peacekeeper goes to the player with the lowest life total, or lets you choose on a tie', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Loxodon Peacekeeper', 'loxo')
      game.seats[0].lifeTotal = 20
      game.seats[1].lifeTotal = 15

      // Strictly lowest is seat 2 -> seat 2 gains control
      game.step('untap', 1)
      game.drain()
      expect(game.seatOf('loxo')).toBe(2)

      // Tied at 15-15 on seat 2's upkeep -> seat 2 chooses seat 1
      game.seats[0].lifeTotal = 15
      game.step('untap', 2)
      game.drain(['1'])
      expect(game.seatOf('loxo')).toBe(1)
    })
  })

  describe('B15C No Witnesses', () => {
    it('makes each player tied for most creatures investigate, then destroys all creatures', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'b1')
      game.put(2, 'Grizzly Bears', 'b2')

      game.run('No Witnesses')
      expect(game.tokens(1, 'Clue').length).toBe(1)
      expect(game.tokens(2, 'Clue').length).toBe(1)
      expect(game.find('b1')).toBeUndefined()
      expect(game.find('b2')).toBeUndefined()
    })
  })

  describe('B15C Preacher of the Schism & Scourge of the Throne', () => {
    it('Preacher triggers Vampire when attacking most-life player and draw/lose-1 when you have most life (both on tie)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Preacher of the Schism', 'preacher')
      game.seats[0].lifeTotal = 20
      game.seats[1].lifeTotal = 20

      // Tied 20-20: both triggers fire!
      game.attack('preacher')
      game.drain()
      expect(game.tokens(1, 'Vampire').length).toBe(1)
      expect(game.zone(1, 'handCards').length).toBe(1)
      expect(game.seats[0].lifeTotal).toBe(19)
    })

    it('Scourge of the Throne untaps attackers and grants an extra combat phase only when attacking the most-life player', () => {
      const game = familyTable(cards) as any
      const scourge = game.put(1, 'Scourge of the Throne', 'scourge')
      game.seats[0].lifeTotal = 18
      game.seats[1].lifeTotal = 20

      game.attack('scourge')
      game.drain()
      expect(scourge.rotation).toBe(0)
      expect(game.state.additionalCombatPhasesPending ?? 0).toBeGreaterThanOrEqual(1)
    })
  })

  describe('B15C Battle Angels of Tyr', () => {
    it('grants draw / Treasure / 3 life only for each category where the damaged player strictly leads', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Battle Angels of Tyr', 'angels')
      game.seats[0].lifeTotal = 18
      game.seats[1].lifeTotal = 25
      game.put(2, 'Island', 'oppHand', 'handCards')
      game.put(2, 'Island', 'oppLand1')
      game.put(1, 'Island', 'myLand1') // tied on lands!

      game.attack('angels')
      game.drain()
      game.dealCombatDamage()
      game.drain()
      // Seat 2 strictly leads in hand (1 > 0) and life (22 > 18), tied on lands (1 == 1)
      expect(game.zone(1, 'handCards').length).toBe(1)
      expect(game.tokens(1, 'Treasure').length).toBe(0)
      expect(game.seats[0].lifeTotal).toBe(21)
    })
  })

  describe('B15C Rix Maadi Guildmage & Keepers (Mind, Light, Flame)', () => {
    it('Rix Maadi Guildmage enforces blocking creature and lost-life-this-turn player target filters', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Rix Maadi Guildmage', 'rix')
      game.put(2, 'Grizzly Bears', 'oppBear')

      // Non-blocking creature refused for ability 0
      expect(game.activate('rix', { index: 0, targetCardId: 'oppBear' }).ok).toBe(false)
      // Player who hasn't lost life this turn refused for ability 1
      expect(game.activate('rix', { index: 1, targetSeatId: 2 }).ok).toBe(false)

      // After seat 2 loses life this turn, ability 1 succeeds
      game.run('Lightning Bolt', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(17)
      game.act('rix', { index: 1, targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(16)
    })

    it('Keepers of Mind, Light, and Flame enforce their opponent hand/life comparisons', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Keeper of the Mind', 'kmind')
      game.put(1, 'Keeper of the Light', 'klight')
      game.put(1, 'Keeper of the Flame', 'kflame')

      // Equal hand (0 vs 0) and equal life (20 vs 20) -> all refused
      expect(game.activate('kmind', { targetSeatId: 2 }).ok).toBe(false)
      expect(game.activate('klight', { targetSeatId: 2 }).ok).toBe(false)
      expect(game.activate('kflame', { targetSeatId: 2 }).ok).toBe(false)

      // Give opponent 2 cards in hand and 25 life -> all succeed
      game.put(2, 'Island', 'oh1', 'handCards')
      game.put(2, 'Mountain', 'oh2', 'handCards')
      game.seats[1].lifeTotal = 25

      game.act('kmind', { targetSeatId: 2 })
      expect(game.zone(1, 'handCards').length).toBe(1)

      game.act('klight', { targetSeatId: 2 })
      expect(game.seats[0].lifeTotal).toBe(23)

      game.act('kflame', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(23)
    })
  })

  describe('B15C Namor, Atlantean King', () => {
    it('creates a 1/1 Merfolk on noncreature cast and pumps other creatures attacking a higher-life player', () => {
      const game = familyTable(cards) as any
      const namor = game.put(1, 'Namor, Atlantean King', 'namor')
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      game.seats[0].lifeTotal = 18
      game.seats[1].lifeTotal = 25

      game.run('Opt')
      expect(game.tokens(1, 'Merfolk').length).toBe(1)

      game.attack('namor', 'bear')
      game.drain()
      expect(game.view(bear).power).toBe(4)
      expect(game.view(namor).power).toBe(2)
    })
  })

  describe('B15C Balancing Act, Tales of the Ancestors, Nerd Rage', () => {
    it('Balancing Act equalizes permanents by sacrificing and hands by discarding down to the fewest', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Island', 'p1a')
      game.put(1, 'Mountain', 'p1b')
      game.put(1, 'Grizzly Bears', 'p1c')
      game.put(2, 'Island', 'p2a')
      game.put(1, 'Island', 'h1a', 'handCards')
      game.put(1, 'Mountain', 'h1b', 'handCards')
      game.put(1, 'Grizzly Bears', 'h1c', 'handCards')
      game.put(2, 'Island', 'h2a', 'handCards')

      // Fewest permanents = 1 (seat 2), fewest hand = 1 (seat 2)
      // Seat 1 keeps p1a (sacrifices p1b, p1c), discards h1a, h1b
      game.run('Balancing Act', {}, {}, [['p1a'], 'h1a', 'h1b'])
      expect(game.zone(1, 'battlefieldCards')).toEqual(['p1a'])
      expect(game.zone(2, 'battlefieldCards')).toEqual(['p2a'])
      expect(game.zone(1, 'handCards')).toEqual(['h1c'])
      expect(game.zone(2, 'handCards')).toEqual(['h2a'])
    })

    it('Tales of the Ancestors draws cards for each player with fewer cards than the most, equal to the difference', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Island', 'h1', 'handCards')
      game.put(2, 'Island', 'h2a', 'handCards')
      game.put(2, 'Mountain', 'h2b', 'handCards')
      game.put(2, 'Grizzly Bears', 'h2c', 'handCards')

      game.run('Tales of the Ancestors')
      // Seat 1 had 1 card, seat 2 had 3 -> seat 1 draws 2 (now 3), seat 2 draws 0 (still 3)
      expect(game.zone(1, 'handCards').length).toBe(3)
      expect(game.zone(2, 'handCards').length).toBe(3)
    })

    it('Nerd Rage draws 2 on ETB, grants no max hand size, and pumps +10/+10 when attacking with 10+ cards in hand', () => {
      const game = familyTable(cards) as any
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      for (let i = 1; i <= 8; i += 1) game.put(1, 'Island', `h${i}`, 'handCards')

      // Cast Nerd Rage on bear -> ETB draws 2 -> 10 cards in hand!
      game.run('Nerd Rage', { targetCardId: 'bear' })
      expect(game.zone(1, 'handCards').length).toBe(10)
      expect(getPlayerStatics(game.seats, game.state, 1).noMaximumHandSize).toBe(true)

      // Attack with 10 cards in hand -> +10/+10 -> 12/12!
      game.attack('bear')
      game.drain()
      expect([game.view(bear).power, game.view(bear).toughness]).toEqual([12, 12])
    })
  })
})

describe("b17h-breeches-the-blastmaker", () => {
  // B17H: Breeches, the Blastmaker. The coins (node:crypto randomInt(2): 1 wins) are fixed per test.
  const coins = { queue: [] as number[] }
  beforeAll(() => {
    setRandomIntForTests((...args: any[]) => {
      if (args.length === 1 && args[0] === 2 && coins.queue.length > 0) return coins.queue.shift()
      return (defaultRandomInt as any)(...args)
    })
  })


  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Breeches, the Blastmaker', 'Lightning Bolt', 'Shock', 'Hill Giant', 'Sol Ring', 'Ornithopter', 'Island']) })
  beforeEach(() => { coins.queue = [] })

  function setup() {
    const game = familyTable(cards) as any
    game.put(1, 'Breeches, the Blastmaker', 'breeches')
    game.put(1, 'Ornithopter', 'thopter')
    game.run('Shock', { targetSeatId: 2 })
    expect(game.seats[1].lifeTotal).toBe(18)
    return game
  }

  describe('B17H: Breeches, the Blastmaker', () => {
    it('second spell, artifact sacrificed, flip won: the spell is copied', () => {
      const game = setup()
      coins.queue = [1]
      game.run('Lightning Bolt', { targetSeatId: 2 }, {}, ['thopter'])
      expect(game.zone(1, 'graveyardCards')).toContain('thopter')
      expect(game.seats[1].lifeTotal).toBe(12)
    })

    it('flip lost: damage equal to the spell\'s mana value to any target', () => {
      const game = setup()
      game.put(2, 'Hill Giant', 'giant')
      coins.queue = [0]
      // Sol Ring (mana value 1) as the second spell; the reflexive trigger targets the Giant... then a player.
      game.mana()
      const cast = game.castRaw(1, 'Sol Ring', 'ring')
      expect(cast.ok, cast.error).toBe(true)
      game.drain(['thopter', '2'])
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.find('ring')).toBeTruthy()
      expect(game.tokens(1, 'Sol Ring')).toHaveLength(0)
    })

    it('no artifact sacrificed: no flip; the first spell of the turn: no trigger', () => {
      const game = setup()
      coins.queue = [1]
      game.run('Lightning Bolt', { targetSeatId: 2 }, {}, [[]])
      expect(game.find('thopter')).toBeTruthy()
      expect(game.seats[1].lifeTotal).toBe(15)
      expect(coins.queue).toEqual([1])

      const first = familyTable(cards) as any
      first.put(1, 'Breeches, the Blastmaker', 'breeches')
      first.cast('Shock', { targetSeatId: 2 })
      expect(first.stacked('breeches')).toBe(0)
    })
  })
  afterAll(() => { resetRandomIntForTests() })
})

describe("b18a-exile-replacements", () => {
  const castSpell = __imp_1_castSpell
  // B18A: "if it would leave the battlefield, exile it instead of putting it anywhere else" and "would die" exile
  // replacements linked to their source, played through the rules engine.
  const NAMES = ['Moira and Teshar', 'Gruesome Encore', 'Head of the Hunt', 'Nemata, Primeval Warden', 'Gisa, Glorious Resurrector',
    'Llanowar Greenwidow', 'From the Catacombs', 'Hill Giant', 'Grizzly Bears', 'Sol Ring', 'Shock', 'Juggernaut', 'Forest', 'Plains', 'Island', 'Swamp', 'Mountain']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  function drain(game: any, answers: any[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 60; guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching) {
        // The initiative's Secret Entrance: find nothing.
        const found: any = resolveLandcycling(searching, null, undefined, false, game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
        continue
      }
      if (game.state.pendingKeywordChoice) {
        const choice = game.state.pendingKeywordChoice
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        const wanted = queue.shift()
        const answered = game.answer(choice.chooserSeatId, typeof wanted === 'object' ? wanted : { value: wanted ?? options[0] ?? 'yes' })
        game.trigger(answered.events ?? [])
      } else if (game.state.stack.length) game.resolve()
      else break
    }
  }
  const kill = (game: any, id: string) => {
    const events: any[] = []
    destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, id), {}, events)
    game.trigger(events)
    return events
  }
  const sacrifice = (game: any, id: string) => {
    const left: any = sacrificePermanentForRules(game.seats, game.state, id)
    game.trigger([left.event])
    return left
  }
  const bounce = (game: any, id: string) => {
    const events: any[] = []
    const target = findBattlefieldCard(game.seats, id)
    const error = movePermanentForRules(game.seats, game.state, { controllerSeatId: 1 }, target, game.view(target.card), 'returnPermanent', {}, events)
    expect(error).toBeUndefined()
    game.trigger(events)
    return events
  }
  const toUpkeep = (game: any) => { advance(game, 'untap', 1); drain(game) }
  const toEndStep = (game: any) => { advance(game, 'postcombatMain', 1); drain(game) }
  const named = (game: any, seat: number, name: string) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.name === name)
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  const pool = (game: any, seat = 1) => ({ ...game.seats[seat - 1].manaCounters })

  describe('B18A leave-the-battlefield exile mark', () => {
    it('Moira and Teshar returns a nonland permanent card when you cast a historic spell; it is exiled at the end step', () => {
      const game = table(cards)
      game.put(1, 'Moira and Teshar', 'moira')
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      game.put(1, 'Forest', 'forest', 'graveyardCards')
      const cast = game.cast(1, 'Sol Ring', 'ring')
      expect(cast.ok, cast.error).toBe(true)
      expect(game.state.stack.length).toBe(2)
      // The trigger can't target a land card.
      const options = game.state.pendingKeywordChoice.decision.options.map((option: any) => option.value)
      expect(options).toEqual(['giant'])
      drain(game)
      const giant = game.onBattlefield(1, 'giant')
      expect(giant).toBeTruthy()
      expect(game.view(giant).keywords).toContain('Haste')
      expect(ids(game.seats[0].graveyardCards)).toEqual(['forest'])
      toEndStep(game)
      expect(game.onBattlefield(1, 'giant')).toBeUndefined()
      expect(ids(game.seats[0].exileCards)).toContain('giant')
    })

    it('Moira and Teshar: the returned permanent is exiled if it would die or be returned to a hand; a nonhistoric spell does not trigger', () => {
      const game = table(cards)
      game.put(1, 'Moira and Teshar', 'moira')
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      expect(game.cast(1, 'Shock', 'shock', { targetSeatId: 2 }).ok).toBe(true)
      expect(game.state.stack.length).toBe(1)
      drain(game)
      expect(game.cast(1, 'Sol Ring', 'ring').ok).toBe(true)
      drain(game)
      const returned = game.seats[0].battlefieldCards.find((card: any) => ['giant', 'bears'].includes(card.id))
      const events = kill(game, returned.id)
      expect(events[0].type).toBe('creature-exiled')
      expect(ids(game.seats[0].exileCards)).toContain(returned.id)
      expect(ids(game.seats[0].graveyardCards)).not.toContain(returned.id)
      expect(game.seats[0].exileCards.find((card: any) => card.id === returned.id).leaveBattlefieldExile).toBeUndefined()
      // A second historic spell: the other card returns; bounced, it is exiled instead of going to the hand.
      expect(game.cast(1, 'Juggernaut', 'jugg').ok).toBe(true)
      drain(game)
      const other = game.seats[0].battlefieldCards.find((card: any) => ['giant', 'bears'].includes(card.id))
      bounce(game, other.id)
      expect(ids(game.seats[0].handCards)).not.toContain(other.id)
      expect(ids(game.seats[0].exileCards)).toContain(other.id)
    })

    it('Gruesome Encore takes a creature card from an opponent\'s graveyard; sacrificed, it is exiled; it cannot target your own graveyard', () => {
      const game = table(cards)
      game.put(2, 'Hill Giant', 'theirs', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'mine', 'graveyardCards')
      const illegal = game.cast(1, 'Gruesome Encore', 'encore-bad', { targetCardId: 'mine' })
      expect(illegal.ok).toBe(false)
      game.seats[0].handCards = []
      const before = pool(game)
      const cast = game.cast(1, 'Gruesome Encore', 'encore', { targetCardId: 'theirs' })
      expect(cast.ok, cast.error).toBe(true)
      expect(pool(game).black).toBe(before.black - 1)
      expect(Object.values(pool(game)).reduce((a: number, b: any) => a + b, 0)).toBe(Object.values(before).reduce((a: number, b: any) => a + b, 0) - 3)
      drain(game)
      const giant = game.onBattlefield(1, 'theirs')
      expect(giant).toBeTruthy()
      expect(game.view(giant).keywords).toContain('Haste')
      sacrifice(game, 'theirs')
      expect(ids(game.seats[1].exileCards)).toEqual(['theirs'])
      expect(game.seats[1].graveyardCards.length).toBe(0)
    })

    it('Gruesome Encore: the creature is exiled at the beginning of the next end step', () => {
      const game = table(cards)
      game.put(2, 'Hill Giant', 'theirs', 'graveyardCards')
      expect(game.cast(1, 'Gruesome Encore', 'encore', { targetCardId: 'theirs' }).ok).toBe(true)
      drain(game)
      toEndStep(game)
      expect(game.onBattlefield(1, 'theirs')).toBeUndefined()
      expect(ids(game.seats[1].exileCards)).toEqual(['theirs'])
    })

    it('Llanowar Greenwidow returns from your graveyard tapped for {7}{G} minus domain; leaving again, it is exiled', () => {
      const game = table(cards)
      const widow = game.put(1, 'Llanowar Greenwidow', 'widow', 'graveyardCards')
      game.put(1, 'Forest', 'f1'); game.put(1, 'Plains', 'p1'); game.put(1, 'Swamp', 's1')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 5, colorless: 0 }
      expect(widow).toBeTruthy()
      const activated = game.activate('widow')
      expect(activated.ok, activated.error).toBe(true)
      // {7}{G} costs {1} less for each of three basic land types: {4}{G}.
      expect(game.seats[0].manaCounters.green).toBe(0)
      drain(game)
      const back = game.onBattlefield(1, 'widow')
      expect(back).toBeTruthy()
      expect(back.rotation).toBe(90)
      kill(game, 'widow')
      expect(ids(game.seats[0].exileCards)).toEqual(['widow'])
      expect(game.seats[0].graveyardCards.length).toBe(0)
    })

    it('Llanowar Greenwidow can\'t be activated without enough mana after the domain reduction', () => {
      const game = table(cards)
      game.put(1, 'Llanowar Greenwidow', 'widow', 'graveyardCards')
      game.put(1, 'Forest', 'f1')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 5, colorless: 0 }
      // {7}{G} minus one basic land type is {6}{G}: five mana isn't enough.
      expect(game.activate('widow').ok).toBe(false)
      expect(ids(game.seats[0].graveyardCards)).toEqual(['widow'])
    })
  })

  describe('B18A From the Catacombs', () => {
    it('puts a creature card from any graveyard onto the battlefield with a corpse counter, you take the initiative, and it is exiled if it would leave', () => {
      const game = table(cards)
      game.put(2, 'Hill Giant', 'theirs', 'graveyardCards')
      const before = pool(game)
      const cast = game.cast(1, 'From the Catacombs', 'catacombs', { targetCardId: 'theirs' })
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(before).reduce((a: number, b: any) => a + b, 0) - Object.values(pool(game)).reduce((a: number, b: any) => a + b, 0)).toBe(5)
      drain(game)
      const giant = game.onBattlefield(1, 'theirs')
      expect(giant).toBeTruthy()
      expect(getCounterAmount(giant, 'corpse')).toBe(1)
      expect(game.state.initiativeSeatId).toBe(1)
      bounce(game, 'theirs')
      expect(ids(game.seats[1].exileCards)).toEqual(['theirs'])
      expect(game.seats[1].handCards.length).toBe(0)
    })

    it('escape: {3}{B}{B} and five other cards exiled from your graveyard; not with four', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'target', 'graveyardCards')
      const spell = game.put(1, 'From the Catacombs', 'catacombs', 'graveyardCards')
      for (const index of [1, 2, 3, 4, 5]) game.put(1, 'Forest', `fodder-${index}`, 'graveyardCards')
      const escape = (fodder: string[]) => castSpell(game.seats, game.state, 1, 'catacombs', getCardSpellDefinition(spell), { targetCardId: 'target' },
        getBattlefieldTriggeredAbilities, { sourceZone: 'escape', escapeCardIds: fodder }) as any
      expect(escape(['fodder-1', 'fodder-2', 'fodder-3', 'fodder-4']).ok).toBe(false)
      const before = pool(game)
      const result = escape(['fodder-1', 'fodder-2', 'fodder-3', 'fodder-4', 'fodder-5'])
      expect(result.ok, result.error).toBe(true)
      expect(before.black - pool(game).black).toBe(2)
      expect(ids(game.seats[0].exileCards).sort()).toEqual(['fodder-1', 'fodder-2', 'fodder-3', 'fodder-4', 'fodder-5'])
      drain(game)
      expect(game.onBattlefield(1, 'target')).toBeTruthy()
    })
  })

  describe('B18A dies exile replacements with a source link or a reflexive trigger', () => {
    it('Head of the Hunt exiles an opponent\'s dying creature and makes a 2/2 Wolf for each; your own creature dies normally', () => {
      const game = table(cards)
      game.put(1, 'Head of the Hunt', 'head')
      game.put(2, 'Hill Giant', 'g1'); game.put(2, 'Grizzly Bears', 'g2'); game.put(1, 'Grizzly Bears', 'mine')
      game.view(game.onBattlefield(1, 'head'))
      const events = kill(game, 'g1')
      expect(events[0].type).toBe('creature-exiled')
      sacrifice(game, 'g2')
      drain(game)
      expect(ids(game.seats[1].exileCards).sort()).toEqual(['g1', 'g2'])
      const wolves = named(game, 1, 'Wolf')
      expect(wolves.length).toBe(2)
      expect(game.view(wolves[0]).power).toBe(2)
      expect(game.view(wolves[0]).toughness).toBe(2)
      kill(game, 'mine'); drain(game)
      expect(ids(game.seats[0].graveyardCards)).toEqual(['mine'])
      expect(named(game, 1, 'Wolf').length).toBe(2)
    })

    it('Nemata makes a Saproling for each opponent\'s creature it exiles; its Saproling abilities pay their costs', () => {
      const game = table(cards)
      const nemata = game.put(1, 'Nemata, Primeval Warden', 'nemata')
      game.put(2, 'Hill Giant', 'g1'); game.put(2, 'Grizzly Bears', 'g2'); game.put(2, 'Grizzly Bears', 'g3')
      game.view(nemata)
      kill(game, 'g1'); kill(game, 'g2'); sacrifice(game, 'g3'); drain(game)
      expect(ids(game.seats[1].exileCards).sort()).toEqual(['g1', 'g2', 'g3'])
      const saprolings = named(game, 1, 'Saproling')
      expect(saprolings.length).toBe(3)
      const before = pool(game)
      const pump = game.activate('nemata', { index: 0, costPayments: [{ cardIds: [saprolings[0].id] }] })
      expect(pump.ok, pump.error).toBe(true)
      expect(pool(game).green).toBe(before.green - 1)
      drain(game)
      expect(game.view(nemata).power).toBe(5)
      expect(game.view(nemata).toughness).toBe(6)
      expect(named(game, 1, 'Saproling').length).toBe(2)
      const hand = game.seats[0].handCards.length
      const drawBefore = pool(game)
      const draw = game.activate('nemata', { index: 1, costPayments: [{ cardIds: [saprolings[1].id, saprolings[2].id] }] })
      expect(draw.ok, draw.error).toBe(true)
      expect(pool(game).black).toBe(drawBefore.black - 1)
      drain(game)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      expect(named(game, 1, 'Saproling').length).toBe(0)
      // Without Saprolings the abilities can't be activated.
      expect(game.activate('nemata', { index: 0 }).ok).toBe(false)
    })

    it('Gisa exiles opponents\' dying creatures with her and puts them onto the battlefield under your control with decayed at your upkeep', () => {
      const game = table(cards)
      const gisa = game.put(1, 'Gisa, Glorious Resurrector', 'gisa')
      game.put(2, 'Hill Giant', 'g1'); game.put(2, 'Grizzly Bears', 'g2'); game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Juggernaut', 'other-exile', 'exileCards')
      game.view(gisa)
      kill(game, 'g1'); sacrifice(game, 'g2'); kill(game, 'mine'); drain(game)
      expect(ids(game.seats[1].exileCards).sort()).toEqual(['g1', 'g2', 'other-exile'])
      expect(game.seats[1].exileCards.find((card: any) => card.id === 'g1').exiledWithCardId).toBe('gisa')
      expect(ids(game.seats[0].graveyardCards)).toEqual(['mine'])
      toUpkeep(game)
      for (const id of ['g1', 'g2']) {
        const back = game.onBattlefield(1, id)
        expect(back, id).toBeTruthy()
        expect(game.view(back).keywords).toContain('Decayed')
      }
      // A card exiled some other way stays in exile.
      expect(ids(game.seats[1].exileCards)).toEqual(['other-exile'])
    })
  })
})

describe("b19d-cost-reads", () => {
  // B19D: Fade Away, Night Soil (a single graveyard), Mind Extraction (the sacrificed creature's colors), Stormscale Anarch (random discard read).
  beforeAll(() => {
    setRandomIntForTests(() => 0)
  })
  const NAMES = ['Fade Away', 'Night Soil', 'Mind Extraction', 'Stormscale Anarch', 'Grizzly Bears', 'Hill Giant', 'Forest', 'Island', 'Shock',
    'Opt', 'Scathe Zombies', 'Lightning Helix', 'Doom Blade', 'Giant Growth', 'Dark Ritual', 'Llanowar Elves']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const total = (seat: any) => Object.values(seat.manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number

  describe('B19D Fade Away', () => {
    it('each player pays {1} or sacrifices a permanent for each creature they control (two creatures: one paid, one sacrificed)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'a'); game.put(1, 'Hill Giant', 'b'); game.put(1, 'Forest', 'land')
      game.put(2, 'Grizzly Bears', 'x'); game.put(2, 'Island', 'y')
      game.mana()
      for (const color of Object.keys(game.seats[1].manaCounters)) game.seats[1].manaCounters[color] = 0
      const result = game.cast('Fade Away')
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      const before = total(game.seats[0])
      // Seat 1: pays for one, declines for the other and sacrifices the Forest. Seat 2 can't pay: sacrifices the Island.
      game.drain(['pay', 'decline', ['land'], 'decline', ['y']])
      expect(total(game.seats[0])).toBe(before - 1)
      expect(game.zone(1, 'battlefieldCards').sort()).toEqual(['a', 'b'])
      expect(game.zone(2, 'battlefieldCards')).toEqual(['x'])
    })
  })

  describe('B19D Night Soil', () => {
    it('exiles two creature cards from one graveyard (yours or an opponent\'s) for a Saproling; two graveyards refused', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Night Soil', 'soil')
      game.put(1, 'Grizzly Bears', 'g1', 'graveyardCards'); game.put(2, 'Hill Giant', 'g2', 'graveyardCards'); game.put(2, 'Grizzly Bears', 'g3', 'graveyardCards')
      game.put(2, 'Shock', 'g4', 'graveyardCards')
      expect(game.activate('soil', { costPayments: [{ cardIds: ['g1', 'g2'] }] }).ok).toBe(false)
      expect(game.activate('soil', { costPayments: [{ cardIds: ['g2', 'g4'] }] }).ok).toBe(false)
      game.act('soil', { costPayments: [{ cardIds: ['g2', 'g3'] }] })
      expect(game.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['g2', 'g3']))
      expect(game.tokens(1, 'Saproling').length).toBe(1)
      expect(game.seats[0].manaCounters).toBeTruthy()
    })
  })

  describe('B19D Mind Extraction', () => {
    it('discards all cards sharing a color with the sacrificed creature (black: Doom Blade and Dark Ritual), keeps the rest', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Scathe Zombies', 'zombie'); game.put(1, 'Grizzly Bears', 'bear')
      for (const [name, id] of [['Doom Blade', 'h1'], ['Dark Ritual', 'h2'], ['Shock', 'h3'], ['Lightning Helix', 'h4'], ['Island', 'h5']]) game.put(2, name, id, 'handCards')
      game.mana()
      expect(game.castRaw(1, 'Mind Extraction', 'bad', { targetSeatId: 2 }, { costs: { payments: [{ cardIds: [] }] } }).ok).toBe(false)
      const result = game.castRaw(1, 'Mind Extraction', 'extract', { targetSeatId: 2 }, { costs: { payments: [{ cardIds: ['zombie'] }] } })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.zone(2, 'graveyardCards').sort()).toEqual(['h1', 'h2'])
      expect(game.zone(2, 'handCards').sort()).toEqual(['h3', 'h4', 'h5'])
      // A green creature: nothing green in hand; a red/white Helix stays when the creature is green.
      const green = familyTable(cards) as any
      green.put(1, 'Grizzly Bears', 'bear'); green.put(2, 'Giant Growth', 'gg', 'handCards'); green.put(2, 'Lightning Helix', 'h4', 'handCards')
      green.mana()
      const second = green.castRaw(1, 'Mind Extraction', 'extract', { targetSeatId: 2 }, { costs: { payments: [{ cardIds: ['bear'] }] } })
      expect(second.ok, second.error).toBe(true)
      green.trigger(second.events ?? []); green.drain()
      expect(green.zone(2, 'graveyardCards')).toEqual(['gg'])
    })
  })

  describe('B19D Stormscale Anarch', () => {
    it('{2}{R}, discard at random: 2 damage, 4 if the discarded card was multicolored; no card, no activation', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Stormscale Anarch', 'anarch')
      expect(game.activate('anarch', { targetSeatId: 2 }).ok).toBe(false)
      game.put(1, 'Shock', 'h1', 'handCards')
      game.act('anarch', { targetSeatId: 2 })
      expect(game.zone(1, 'graveyardCards')).toContain('h1')
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(total(game.seats[0])).toBe(117)
      game.put(1, 'Lightning Helix', 'h2', 'handCards')
      game.act('anarch', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(14)
    })
  })
  afterAll(() => { resetRandomIntForTests() })
})
