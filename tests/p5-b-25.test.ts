// Consolidated test suite (3 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { getCardLandRulesDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { declareAttacker } from '../server/combat-rules.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { playBasicLand as __imp_0_playBasicLand } from '../server/rules-engine.mjs'
import { playBasicLand as __imp_1_playBasicLand } from '../server/rules-mana.mjs'
import { restoreControlLinkedPermanents } from '../server/rules-state.mjs'
import { block, settleBlocks, settleToEndOfCombat, toBlockers } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("b9a-enter-tapped-and-cleanup", () => {
  const playBasicLand = __imp_0_playBasicLand
  const NAMES = [
    'Mystic Veil', 'Soar', 'Spider Climb', 'Ward of Lights', 'Parapet',
    'Due Respect', 'Cone of Cold', "Nahiri's Lithoforming", 'Spelunking', 'The Wandering Minstrel', 'Archelos, Lagoon Mystic',
    'Waylay', 'Bounty of the Hunt',
    'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Island', 'Mountain', 'Forest', 'Plains',
    'Bojuka Bog', 'Hidden Courtyard', 'Treno, Dark City',
    'Llanowar Elves', 'Lightning Bolt',
  ]

  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })
  const table = () => familyTable(cards) as any

  describe('B9A flash-cleanup sacrifice cards (5)', () => {
    it('Mystic Veil, Soar, Spider Climb, Ward of Lights, Parapet: sorcery-speed stay, flash-cast sacrifice at next cleanup', () => {
      const game = table()
      const bear1 = game.put(1, 'Grizzly Bears', 'bear1')
      const bear2 = game.put(1, 'Grizzly Bears', 'bear2')
      const giant = game.put(1, 'Hill Giant', 'giant')
      const ring = game.put(1, 'Sol Ring', 'ring')

      // Rule says no: Auras cannot enchant noncreatures.
      expect(game.cast('Mystic Veil', { targetCardId: 'ring' }).ok).toBe(false)
      expect(game.cast('Soar', { targetCardId: 'ring' }).ok).toBe(false)

      // Cast Parapet & Mystic Veil at sorcery speed -> stay through cleanup!
      game.run('Parapet')
      game.run('Mystic Veil', { targetCardId: 'bear1' })
      expect(game.view(bear1).keywords).toContain('Shroud')
      expect(game.view(bear1).toughness).toBe(3) // 2 + 1 from Parapet

      // Cast Soar, Spider Climb, Ward of Lights at instant speed (declareAttackers) -> sacrificed at cleanup!
      game.state.step = 'declareAttackers'
      game.run('Soar', { targetCardId: 'bear2' })
      game.run('Spider Climb', { targetCardId: 'giant' })
      const wardCast = game.cast('Ward of Lights', { targetCardId: 'bear2' })
      expect(wardCast.ok, wardCast.error).toBe(true)
      game.drain(['R'])

      expect(game.view(bear2).keywords).toContain('Flying')
      expect(game.view(bear2).keywords).toContain('Protection from red')
      expect(game.view(bear2).toughness).toBe(4) // 2 + 1 Parapet + 1 Soar
      expect(game.view(giant).keywords).toContain('Reach')
      expect(game.view(giant).toughness).toBe(7) // 3 + 1 Parapet + 3 Spider Climb

      // Advance endStep -> cleanup: flash-cast Auras sacrificed, sorcery-speed Parapet & Mystic Veil stay!
      game.step('endStep', 1)
      expect(game.zone(1, 'battlefieldCards')).toContain('Parapet-spell')
      expect(game.zone(1, 'battlefieldCards')).toContain('Mystic Veil-spell')
      expect(game.zone(1, 'graveyardCards')).toContain('Soar-spell')
      expect(game.zone(1, 'graveyardCards')).toContain('Spider Climb-spell')
      expect(game.zone(1, 'graveyardCards')).toContain('Ward of Lights-spell')
    })
  })

  describe('B9A enter-tapped & enter-untapped rules (6)', () => {
    it('Due Respect: permanents enter tapped this turn and draws a card; next turn they enter untapped', () => {
      const game = table()
      const handBefore = game.seats[0].handCards.length
      game.run('Due Respect')
      expect(game.seats[0].handCards.length).toBe(handBefore + 1)

      // Both players' permanents enter tapped this turn.
      game.run('Grizzly Bears')
      expect(game.find('Grizzly Bears-spell').rotation).toBe(90)
      const oppLand = game.put(2, 'Island', 'opp-land', 'handCards')
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 2
      const played = playBasicLand(game.seats, game.state, 2, oppLand.id)
      expect(played.ok, played.error).toBe(true)
      expect(game.find('opp-land').rotation).toBe(90)

      // Next turn: Due Respect has expired, permanents enter untapped.
      game.step('cleanup', 1)
      game.state.step = 'precombatMain'
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 2
      const oppCast = game.cast('Hill Giant', {}, {}, 2)
      expect(oppCast.ok, oppCast.error).toBe(true)
      game.drain()
      expect(game.find('Hill Giant-spell').rotation).toBe(0)
    })

    it('Cone of Cold: d20 1-9 taps only, 10-19 prevents untap, 20 also makes opponents creatures enter tapped until your next turn', () => {
      const spy = vi.spyOn(Math, 'random')
      try {
        // Roll 5: tap only, untaps normally on opponent's turn.
        const g1 = table()
        const opp1 = g1.put(2, 'Grizzly Bears', 'opp1')
        const mine1 = g1.put(1, 'Hill Giant', 'mine1')
        spy.mockReturnValue(0.2) // floor(0.2 * 20) + 1 = 5
        g1.run('Cone of Cold')
        expect(opp1.rotation).toBe(90)
        expect(mine1.rotation).toBe(0)
        g1.step('cleanup', 1) // advances to seat 2 untap
        expect(opp1.rotation).toBe(0)

        // Roll 20: taps, prevents untap, and opponents' creatures enter tapped until seat 1's next turn.
        const g2 = table()
        const opp2 = g2.put(2, 'Grizzly Bears', 'opp2')
        spy.mockReturnValue(0.99) // floor(0.99 * 20) + 1 = 20
        g2.run('Cone of Cold')
        expect(opp2.rotation).toBe(90)
        g2.step('cleanup', 1) // seat 2's turn begins
        expect(opp2.rotation).toBe(90) // did not untap!
        g2.state.step = 'precombatMain'
        g2.state.activeSeatId = 2
        g2.state.prioritySeatId = 2
        const oppSpell = g2.cast('Hill Giant', {}, {}, 2)
        expect(oppSpell.ok, oppSpell.error).toBe(true)
        g2.drain()
        expect(g2.find('Hill Giant-spell').rotation).toBe(90) // entered tapped!
        // Noncreature (Sol Ring) is NOT tapped by Cone of Cold!
        const oppRing = g2.cast('Sol Ring', {}, {}, 2)
        expect(oppRing.ok, oppRing.error).toBe(true)
        g2.drain()
        expect(g2.find('Sol Ring-spell').rotation).toBe(0)
        // Seat 1's next turn begins -> Cone of Cold expires!
        g2.step('cleanup', 2)
        expect(g2.state.activeSeatId).toBe(1)
      } finally {
        spy.mockRestore()
      }
    })

    it("Nahiri's Lithoforming: sacrifices X lands, draws X, grants X additional land plays, and lands you control enter tapped this turn", () => {
      const game = table()
      game.put(1, 'Mountain', 'm1')
      game.put(1, 'Mountain', 'm2')
      game.put(1, 'Mountain', 'm3')
      game.put(1, 'Island', 'h1', 'handCards')
      game.put(1, 'Island', 'h2', 'handCards')
      const handBefore = game.seats[0].handCards.length
      game.run("Nahiri's Lithoforming", {}, { xValue: 2 }, [['m1', 'm2']])
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['m1', 'm2']))
      expect(game.seats[0].handCards.length).toBe(handBefore + 2)
      expect(game.state.additionalLandPlaysThisTurn).toBe(2)
      // Play two lands this turn -> both allowed and enter tapped!
      expect(playBasicLand(game.seats, game.state, 1, 'h1').ok).toBe(true)
      expect(playBasicLand(game.seats, game.state, 1, 'h2').ok).toBe(true)
      expect(game.find('h1').rotation).toBe(90)
      expect(game.find('h2').rotation).toBe(90)
    })

    it('Spelunking: draws, puts a Cave from hand onto battlefield gaining 4 life, and makes lands you control enter untapped', () => {
      const game = table()
      const cave = game.put(1, 'Hidden Courtyard', 'cave', 'handCards')
      const gate = game.put(1, 'Bojuka Bog', 'gate', 'handCards')
      gate.landRulesDefinition = getCardLandRulesDefinition(gate)
      const oppGate = game.put(2, 'Bojuka Bog', 'opp-gate', 'handCards')
      oppGate.landRulesDefinition = getCardLandRulesDefinition(oppGate)
      const lifeBefore = game.seats[0].lifeTotal

      game.run('Spelunking', {}, {}, [cave.id])
      expect(game.zone(1, 'battlefieldCards')).toContain('cave')
      expect(game.find('cave').rotation).toBe(0) // Cave enters untapped thanks to Spelunking!
      expect(game.seats[0].lifeTotal).toBe(lifeBefore + 4)

      // Normally-tapped Guildgate enters untapped for seat 1, still tapped for seat 2!
      game.view(game.find('Spelunking-spell')) // refresh continuous effects
      const p1 = playBasicLand(game.seats, game.state, 1, gate.id)
      expect(p1.ok, p1.error).toBe(true)
      expect(game.find('gate').rotation).toBe(0)
      game.step('cleanup', 1)
      game.state.step = 'precombatMain'
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 2
      const p2 = playBasicLand(game.seats, game.state, 2, oppGate.id)
      expect(p2.ok, p2.error).toBe(true)
      expect(game.find('opp-gate').rotation).toBe(90)
    })

    it('The Wandering Minstrel: lands enter untapped, creates all-colors 2/2 Elemental with 5+ Towns, and pumps other creatures by Towns count', () => {
      const game = table()
      const minstrel = game.put(1, 'The Wandering Minstrel', 'minstrel')
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      const gate = game.put(1, 'Bojuka Bog', 'gate', 'handCards')
      gate.landRulesDefinition = getCardLandRulesDefinition(gate)
      game.view(minstrel)
      const p1 = playBasicLand(game.seats, game.state, 1, gate.id)
      expect(p1.ok, p1.error).toBe(true)
      expect(game.find('gate').rotation).toBe(0)

      // Rule says no: with only 4 Towns, beginning of combat does NOT trigger!
      for (let i = 1; i <= 4; i += 1) game.put(1, 'Treno, Dark City', `town-${i}`)
      game.step('precombatMain', 1)
      expect(game.tokens(1, 'Elemental').length).toBe(0)

      // With 5 Towns, beginning of combat creates a 2/2 all-colors Elemental token!
      game.put(1, 'Treno, Dark City', 'town-5')
      game.step('precombatMain', 1)
      game.drain()
      const elems = game.tokens(1, 'Elemental')
      expect(elems.length).toBe(1)
      expect(elems[0].colors).toEqual(['W', 'U', 'B', 'R', 'G'])

      // Activated ability pumps OTHER creatures you control by +5/+5 (not Minstrel itself).
      game.act(minstrel.id)
      expect(game.view(bear).power).toBe(7)
      expect(game.view(bear).toughness).toBe(7)
      expect(game.view(minstrel).power).toBe(1)
      expect(game.view(minstrel).toughness).toBe(3)
    })

    it('Archelos, Lagoon Mystic: untapped makes other permanents enter untapped; tapped makes other permanents enter tapped', () => {
      const game = table()
      const archelos = game.put(1, 'Archelos, Lagoon Mystic', 'archelos')
      game.view(archelos)
      // Untapped Archelos: opponent's normally-tapped Guildgate enters untapped!
      const oppGate = game.put(2, 'Bojuka Bog', 'opp-gate', 'handCards')
      oppGate.landRulesDefinition = getCardLandRulesDefinition(oppGate)
      game.step('cleanup', 1)
      game.state.step = 'precombatMain'
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 2
      const p2 = playBasicLand(game.seats, game.state, 2, oppGate.id)
      expect(p2.ok, p2.error).toBe(true)
      expect(game.find('opp-gate').rotation).toBe(0)
      game.state.activeSeatId = 1
      game.state.prioritySeatId = 1

      // Tap Archelos: other permanents enter tapped!
      archelos.rotation = 90
      game.run('Grizzly Bears')
      expect(game.find('Grizzly Bears-spell').rotation).toBe(90)
    })
  })

  describe('B9A cleanup-step delayed triggers (2)', () => {
    it('Waylay: creates three 2/2 white Knights and exiles them at the beginning of the next cleanup step', () => {
      const game = table()
      game.run('Waylay')
      expect(game.tokens(1, 'Knight').length).toBe(3)
      // End step does NOT exile them!
      game.step('postcombatMain', 1)
      game.drain()
      expect(game.tokens(1, 'Knight').length).toBe(3)
      // Cleanup step queues the delayed trigger; resolving exiles them!
      game.step('endStep', 1)
      game.drain()
      expect(game.tokens(1, 'Knight').length).toBe(0)
    })

    it('Bounty of the Hunt: can be cast by exiling a green card from hand, distributes 3 +1/+1 counters, removes them at next cleanup', () => {
      const game = table()
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      const giant = game.put(1, 'Hill Giant', 'giant')
      const greenCard = game.put(1, 'Llanowar Elves', 'elf', 'handCards')
      const redCard = game.put(1, 'Lightning Bolt', 'bolt', 'handCards')

      // Rule says no: cannot pay alternative cost with a red card!
      const bad = game.cast('Bounty of the Hunt', { targetCardIds: ['bear'], divisions: [3] },
        { costs: { alternative: 0, payments: [{ cardIds: [redCard.id] }] } })
      expect(bad.ok).toBe(false)

      // Cast via alternative cost (exiling greenCard) splitting 2 counters on bear, 1 on giant.
      const cast = game.cast('Bounty of the Hunt', { targetCardIds: ['bear', 'giant'], divisions: [2, 1] },
        { costs: { alternative: 0, payments: [{ cardIds: [greenCard.id] }] } })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'exileCards')).toContain('elf')
      expect(getCounterAmount(bear, '+1/+1')).toBe(2)
      expect(getCounterAmount(giant, '+1/+1')).toBe(1)

      // End step keeps the counters; cleanup step removes them!
      game.step('postcombatMain', 1)
      game.drain()
      expect(getCounterAmount(bear, '+1/+1')).toBe(2)
      game.step('endStep', 1)
      game.drain()
      expect(getCounterAmount(bear, '+1/+1')).toBe(0)
      expect(getCounterAmount(giant, '+1/+1')).toBe(0)
    })
  })
})

describe("b9c-delayed-triggers-helper", () => {
  const B9C_NAMES = [
    'Gaze of Pain',
    'Kudzu',
    'Coffin Queen',
    'Necropotence',
    'Infinite Authority',
    "Shirei, Shizo's Caretaker",
    'Roads Go Ever, Ever On',
    'Avatar Destiny',
    'Triton Tactics',
  ]
  const OTHERS = [
    'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Serra Angel', 'Llanowar Elves',
    'Elite Vanguard', 'Walking Corpse', 'Forest', 'Plains', 'Island', 'Swamp',
    'Mountain', 'Shock', 'Control Magic', 'Mind Rot', 'Darksteel Myr',
  ]

  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([...B9C_NAMES, ...OTHERS])
  })

  function table() {
    const game = familyTable(cards)
    const life = (seatId: number) => game.seats[seatId - 1].lifeTotal
    const hand = (seatId = 1) => game.seats[seatId - 1].handCards.length
    const counters = (id: string) => game.find(id)?.counters?.['+1/+1'] ?? game.find(id)?.plusOneCounters ?? 0
    const power = (id: string) => game.view(game.find(id)).power
    const toughness = (id: string) => game.view(game.find(id)).toughness
    const chapter = (answers: any[] = []) => {
      game.step('draw')
      game.state.step = 'precombatMain'
      game.mana()
      game.drain(answers)
    }
    return { ...game, life, hand, counters, power, toughness, chapter }
  }

  describe('B9C delayed triggers & zero-piece cards', () => {
    it('Gaze of Pain: unblocked creature may deal power damage to target creature and assigns no combat damage; declining deals combat damage normally', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant') // 3/3
      game.put(2, 'Grizzly Bears', 'bears') // 2/2
      game.run('Gaze of Pain')
      game.attack('giant')
      toBlockers(game)
      settleBlocks(game, ['bears', 'yes'])
      // Giant dealt 3 damage to Bears (destroying it) and assigns no combat damage.
      expect(game.find('bears')).toBeUndefined()
      game.dealCombatDamage()
      expect(game.life(2)).toBe(20)

      // Rule-says-no: declining the may deals normal combat damage; next turn Gaze of Pain expired.
      const game2 = table()
      game2.put(1, 'Hill Giant', 'giant')
      game2.put(2, 'Grizzly Bears', 'bears')
      game2.run('Gaze of Pain')
      game2.attack('giant')
      toBlockers(game2)
      settleBlocks(game2, ['bears', 'no'])
      expect(game2.find('bears')).toBeTruthy()
      game2.dealCombatDamage()
      expect(game2.life(2)).toBe(17)
    })

    it('Kudzu: destroys enchanted land when tapped and its controller may attach Kudzu to another land (or decline)', () => {
      const game = table()
      game.put(2, 'Forest', 'f1')
      game.put(2, 'Island', 'i1')
      game.run('Kudzu', { targetCardId: 'f1' })
      const kudzu = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Kudzu')
      expect(kudzu?.attachedToCardId).toBe('f1')
      // Seat 2 taps Forest -> Kudzu triggers, destroys Forest, seat 2 attaches Kudzu to Island.
      game.find('f1').rotation = 90
      game.trigger([{ type: 'permanent-became-tapped', cardId: 'f1', seatId: 2 }])
      game.drain([['i1']])
      expect(game.find('f1')).toBeUndefined()
      expect(game.zone(2, 'graveyardCards')).toContain('f1')
      expect(kudzu.attachedToCardId).toBe('i1')

      // Rule-says-no: if seat 2 declines to attach Kudzu when Island taps (even with another land available), Kudzu isn't attached to Mountain.
      game.put(2, 'Mountain', 'm1')
      game.find('i1').rotation = 90
      game.trigger([{ type: 'permanent-became-tapped', cardId: 'i1', seatId: 2 }])
      game.drain([[]])
      expect(game.find('i1')).toBeUndefined()
      expect(kudzu.attachedToCardId).not.toBe('m1')
    })

    it('Coffin Queen: may choose not to untap; reanimates creature from graveyard and exiles it when Coffin Queen untaps or leaves/loses control', () => {
      const game = table()
      game.put(1, 'Coffin Queen', 'queen')
      game.put(2, 'Hill Giant', 'giant', 'graveyardCards')
      game.act('queen', { targetCardId: 'giant' })
      expect(game.seatOf('giant')).toBe(1)
      expect(game.find('queen').rotation).toBe(90)

      // Untapping Coffin Queen triggers exile of the reanimated creature.
      game.find('queen').rotation = 0
      game.trigger([{ type: 'permanent-became-untapped', cardId: 'queen', seatId: 1 }])
      game.drain()
      expect(game.find('giant')).toBeUndefined()
      expect(game.zone(2, 'exileCards')).toContain('giant')

      // Losing control (leaving battlefield) also exiles the reanimated creature.
      const game2 = table()
      game2.put(1, 'Coffin Queen', 'queen')
      game2.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game2.act('queen', { targetCardId: 'bears' })
      expect(game2.seatOf('bears')).toBe(1)
      game2.kill('queen')
      game2.drain()
      expect(game2.find('bears')).toBeUndefined()
      expect(game2.zone(1, 'exileCards')).toContain('bears')
    })

    it('Necropotence: skips draw step, exiles discarded cards, and Pay 1 life exiles top face down and returns at your next end step', () => {
      const game = table()
      game.put(1, 'Necropotence', 'necro')
      game.put(1, 'Forest', 'top1', 'mainDeck')
      game.put(1, 'Island', 'top2', 'mainDeck')
      game.put(1, 'Swamp', 'disc', 'graveyardCards')
      refreshBattlefieldRuleEffects(game.seats, game.state)

      // Discard trigger exiles the discarded card from graveyard (only when you discard, not opponent).
      game.put(2, 'Mountain', 'oppDisc', 'graveyardCards')
      game.trigger([
        { type: 'card-discarded', seatId: 1, cardId: 'disc' },
        { type: 'card-discarded', seatId: 2, cardId: 'oppDisc' },
      ])
      game.drain()
      expect(game.zone(1, 'exileCards')).toContain('disc')
      expect(game.zone(2, 'graveyardCards')).toContain('oppDisc')

      // Pay 1 life twice: exiles top 2 cards face down; opponent's end step does NOT return them; your end step DOES.
      game.act('necro')
      game.act('necro')
      expect(game.life(1)).toBe(18)
      const exiledTop = game.seats[0].exileCards.filter((c: any) => c.id === 'top1' || c.id === 'top2')
      expect(exiledTop).toHaveLength(2)
      expect(exiledTop.every((c: any) => c.faceDown === true)).toBe(true)

      // Opponent's end step: cards stay in exile.
      game.step('postcombatMain', 2)
      game.drain()
      expect(game.zone(1, 'handCards')).toEqual([])

      // Your end step: both cards return face up to your hand.
      game.step('postcombatMain', 1)
      game.drain()
      expect(game.zone(1, 'handCards').sort()).toEqual(['top1', 'top2'])
    })

    it('Infinite Authority: destroys toughness <= 3 blocker/attacker at end of combat and puts +1/+1 counter at next end step; skips toughness > 3', () => {
      const game = table()
      game.put(1, 'Craw Wurm', 'wurm') // 6/4
      game.put(2, 'Grizzly Bears', 'bears') // 2/2 (toughness <= 3)
      game.run('Infinite Authority', { targetCardId: 'wurm' })
      game.attack('wurm')
      toBlockers(game)
      block(game, 'bears', 'wurm')
      settleBlocks(game)
      settleToEndOfCombat(game)
      game.step('postcombatMain', 1)
      game.drain()
      // Bears died in combat damage before end of combat, so Infinite Authority's end-of-combat destroy didn't destroy it -> 0 counters!
      expect(game.counters('wurm')).toBe(0)

      // 2) 1/1 Elite Vanguard (enchanted) blocked by 0/3? Let's put a 0/1 creature or a creature with 2 toughness that survives combat:
      // Wait: Grizzly Bears (2/2) enchanted with Infinite Authority blocks a 1/3? No, Bears deals 2 to a 1/3 so 1/3 survives combat damage,
      // THEN at end of combat Infinite Authority destroys the 1/3 -> at next end step Bears gets a +1/+1 counter!
      const game2 = table()
      game2.put(1, 'Hill Giant', 'giant') // 3/3
      game2.put(2, 'Grizzly Bears', 'bears') // 2/2
      game2.put(2, 'Llanowar Elves', 'elves') // 1/1
      game2.run('Infinite Authority', { targetCardId: 'elves' }) // Enchant opponent's 1/1 (or our 1/1)
      // Better: our Llanowar Elves (1/1) enchanted with Infinite Authority blocks opponent's Hill Giant (3/3)? Giant kills Elves.
      // Wait: Grizzly Bears (2/2) enchanted with Infinite Authority attacks and is blocked by Hill Giant (3/3):
      // Both survive? No, Giant kills Bears.
      // What if Craw Wurm (6/4) attacks and is blocked by... a 2/2? 2/2 dies in combat damage.
      // What if a 1/4? Let's just use Darksteel Myr (0/1) enchanted with Infinite Authority blocking Hill Giant (3/3)!
      // Myr (0/1 indestructible) deals 0 to Hill Giant (3/3), Giant survives combat damage, Myr survives combat damage (indestructible),
      // then at end of combat Infinite Authority destroys Hill Giant (toughness 3 <= 3), and at end step Myr gets +1/+1 counter!
      const game3 = table()
      game3.put(1, 'Darksteel Myr', 'myr') // 0/1 indestructible
      game3.put(2, 'Hill Giant', 'giant') // 3/3
      game3.run('Infinite Authority', { targetCardId: 'myr' })
      game3.attackAs(2, 'giant')
      toBlockers(game3)
      block(game3, 'myr', 'giant', 1)
      settleBlocks(game3)
      settleToEndOfCombat(game3)
      expect(game3.find('giant')).toBeUndefined()
      expect(game3.find('myr')).toBeTruthy()
      expect(game3.counters('myr')).toBe(0) // Counter doesn't go on until end step!
      game3.step('postcombatMain', 2)
      game3.drain()
      expect(game3.counters('myr')).toBe(1)

      // Rule-says-no: toughness 4 (Craw Wurm 6/4) does NOT trigger Infinite Authority.
      const game4 = table()
      game4.put(1, 'Darksteel Myr', 'myr')
      game4.put(2, 'Craw Wurm', 'wurm') // 6/4
      game4.run('Infinite Authority', { targetCardId: 'myr' })
      game4.attackAs(2, 'wurm')
      toBlockers(game4)
      block(game4, 'myr', 'wurm', 1)
      settleBlocks(game4)
      settleToEndOfCombat(game4)
      expect(game4.find('wurm')).toBeTruthy()
    })

    it("Shirei, Shizo's Caretaker: returns power <= 1 creature at next end step if Shirei stays; skips power >= 2 and skips if Shirei leaves", () => {
      const game = table()
      game.put(1, "Shirei, Shizo's Caretaker", 'shirei')
      game.put(1, 'Llanowar Elves', 'elves') // 1/1
      game.put(1, 'Grizzly Bears', 'bears') // 2/2
      game.kill('elves')
      game.kill('bears')
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('elves')
      expect(game.zone(1, 'graveyardCards')).toContain('bears')

      // At next end step, Elves returns (may -> yes); Bears (power 2) stays in graveyard.
      game.step('postcombatMain', 1)
      game.drain(['yes'])
      expect(game.seatOf('elves')).toBe(1)
      expect(game.zone(1, 'graveyardCards')).toContain('bears')

      // Rule-says-no: if Shirei leaves the battlefield before the end step, the creature does NOT return.
      game.kill('elves')
      game.drain()
      game.kill('shirei')
      game.drain()
      game.step('postcombatMain', 1)
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('elves')
    })

    it('Roads Go Ever, Ever On: I searches up to 2 basic Plains to exile & gains 2; II/III returns exiled card to hand; IV pumps on attack per Plains', () => {
      const game = table()
      game.put(1, 'Plains', 'p1', 'mainDeck')
      game.put(1, 'Plains', 'p2', 'mainDeck')
      game.put(1, 'Island', 'i1', 'mainDeck')
      game.put(1, 'Plains', 'bf-p1')
      game.put(1, 'Plains', 'bf-p2')
      game.put(1, 'Grizzly Bears', 'bears')

      // Chapter I: exile 2 basic Plains, gain 2 life.
      game.run('Roads Go Ever, Ever On', {}, {}, [['p1', 'p2']])
      expect(game.life(1)).toBe(22)
      expect(game.zone(1, 'exileCards').sort()).toEqual(['p1', 'p2'])

      // Chapter II: put one exiled card into hand.
      game.chapter([['p1']])
      expect(game.zone(1, 'handCards')).toContain('p1')
      expect(game.zone(1, 'exileCards')).toEqual(['p2'])

      // Chapter III: put the other exiled card into hand (sole option auto-picked).
      game.chapter()
      expect(game.zone(1, 'handCards').sort()).toEqual(['p1', 'p2'])

      // Chapter IV: whenever you attack this turn, target creature you control gets +1/+1 per Plains (2 Plains -> +2/+2).
      game.chapter()
      game.attack('bears')
      game.drain(game.offered().includes('bears') ? ['bears'] : [])
      expect([game.power('bears'), game.toughness('bears')]).toEqual([4, 4])
    })

    it('Avatar Destiny: grants +1/+1 per creature in graveyard and Avatar subtype; when host dies, mills power, returns Aura to hand and up to one milled creature to battlefield', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears') // 2/2
      game.put(1, 'Llanowar Elves', 'gy1', 'graveyardCards')
      game.put(1, 'Elite Vanguard', 'gy2', 'graveyardCards')
      // Deck (top is end of array): 4 cards milled (Bears is 2+2 = 4/4)
      game.put(1, 'Forest', 'd1', 'mainDeck')
      game.put(1, 'Hill Giant', 'd2', 'mainDeck')
      game.put(1, 'Island', 'd3', 'mainDeck')
      game.put(1, 'Serra Angel', 'd4', 'mainDeck')

      // Rule-says-no: cannot enchant an opponent's creature ("Enchant creature you control").
      game.put(2, 'Walking Corpse', 'theirs')
      expect(game.cast('Avatar Destiny', { targetCardId: 'theirs' }).ok).toBe(false)

      game.run('Avatar Destiny', { targetCardId: 'bears' })
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect([game.power('bears'), game.toughness('bears')]).toEqual([4, 4])
      expect(game.view(game.find('bears')).typeLine).toContain('Avatar')

      // Kill enchanted Bears (power 4) -> mills 4 cards, returns Avatar Destiny to hand, returns Serra Angel to battlefield.
      game.kill('bears')
      game.drain([['d4']])
      expect(game.seats[0].handCards.some((c: any) => c.name === 'Avatar Destiny')).toBe(true)
      expect(game.seatOf('d4')).toBe(1)
      expect(game.zone(1, 'graveyardCards')).toContain('d2')
    })

    it("Triton Tactics: gives up to two targets +0/+3 and untaps them; at next end of combat taps creatures they blocked and prevents untap", () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'b1').rotation = 90
      game.put(1, 'Llanowar Elves', 'b2').rotation = 90
      game.put(2, 'Craw Wurm', 'wurm') // 6/4
      game.put(2, 'Hill Giant', 'giant') // 3/3

      game.attackAs(2, 'wurm', 'giant')
      toBlockers(game)
      // Cast Triton Tactics on b1 and b2
      game.run('Triton Tactics', { targetCardIds: ['b1', 'b2'] })
      expect(game.find('b1').rotation).toBe(0)
      expect(game.find('b2').rotation).toBe(0)
      expect(game.toughness('b1')).toBe(5)
      expect(game.toughness('b2')).toBe(4)

      // b1 blocks giant (untap giant to verify Triton Tactics taps it too). b2 doesn't block wurm.
      game.find('giant').rotation = 0
      block(game, 'b1', 'giant', 1)
      settleBlocks(game)
      settleToEndOfCombat(game)
      // Giant was blocked by b1 -> tapped and doesn't untap during seat 2's next untap step!
      expect(game.find('giant').rotation).toBe(90)
      // Verify behavior during seat 2's next untap step: Giant stays tapped while Wurm untaps!
      game.step('cleanup', 1)
      expect(game.find('giant').rotation).toBe(90)
      expect(game.find('wurm').rotation).toBe(0)
    })
  })
})

describe("b9d-additive-pieces", () => {
  const playBasicLand = __imp_1_playBasicLand
  const B9D_NAMES = [
    'Seasinger',
    "Conjurer's Ban",
    'The Clone Saga',
    'Mardu Siegebreaker',
    'Flickerform',
    'Jocasta, Automaton Avenger',
    'Capricopian',
    'Nemesis Phoenix',
    'Swallow Whole',
  ]
  const OTHERS = [
    'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Serra Angel', 'Llanowar Elves',
    'Elite Vanguard', 'Walking Corpse', 'Forest', 'Plains', 'Island', 'Swamp',
    'Mountain', 'Pacifism', 'Shock', 'Isamaru, Hound of Konda', 'Jace Beleren',
  ]

  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([...B9D_NAMES, ...OTHERS])
  })

  function table() {
    const game = familyTable(cards)
    const hand = (seatId = 1) => game.seats[seatId - 1].handCards.length
    const counters = (id: string) => game.find(id)?.counters?.['+1/+1'] ?? game.find(id)?.plusOneCounters ?? 0
    const chapter = (answers: any[] = []) => {
      game.step('draw')
      game.state.step = 'precombatMain'
      game.mana()
      game.drain(answers)
    }
    return { ...game, hand, counters, chapter }
  }

  describe('B9D additive pieces and cards', () => {
    it('Seasinger: steals creature whose controller controls an Island while tapped; rejects target without Island; sacrifices if you control no Islands', () => {
      const game = table()
      game.put(1, 'Island', 'my-island')
      game.put(1, 'Seasinger', 'singer')
      game.put(2, 'Grizzly Bears', 'bears')

      // Rule-says-no: opponent controls no Islands -> cannot target Bears.
      expect(game.activate('singer', { targetCardId: 'bears' }).ok).toBe(false)

      // Opponent plays an Island -> can target Bears and gain control while Seasinger stays tapped.
      game.put(2, 'Island', 'their-island')
      game.act('singer', { targetCardId: 'bears' })
      expect(game.seatOf('bears')).toBe(1)

      // Untapping Seasinger returns Bears to seat 2.
      game.find('singer').rotation = 0
      restoreControlLinkedPermanents(game.seats, 'singer')
      expect(game.seatOf('bears')).toBe(2)

      // Control no Islands -> state trigger sacrifices Seasinger.
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((c: any) => c.id !== 'my-island')
      game.trigger([{ type: 'permanent-left-battlefield', cardId: 'my-island', seatId: 1 }])
      game.drain()
      expect(game.find('singer')).toBeUndefined()
    })

    it("Conjurer's Ban: bans chosen spell name and land name until your next turn, then draws a card", () => {
      const game = table()
      game.put(1, 'Plains', 'draw1', 'mainDeck')
      game.put(2, 'Mountain', 'm1', 'handCards')
      game.put(2, 'Forest', 'f1', 'handCards')
      game.run("Conjurer's Ban", {}, {}, ['Mountain'])
      expect(game.zone(1, 'handCards')).toContain('draw1')

      // Seat 2's turn: cannot play Mountain, CAN play Forest.
      game.step('cleanup', 1)
      game.state.step = 'precombatMain'
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 2
      const blocked: any = playBasicLand(game.seats, game.state, 2, 'm1', { x: 0, y: 0 })
      expect(blocked.ok).toBe(false)
      const allowed: any = playBasicLand(game.seats, game.state, 2, 'f1', { x: 0, y: 0 })
      expect(allowed.ok).toBe(true)

      // Spell ban check: ban Grizzly Bears, cannot cast it until seat 1's next turn.
      const game2 = table()
      game2.put(1, 'Plains', 'draw1', 'mainDeck')
      game2.run("Conjurer's Ban", {}, {}, ['Grizzly Bears'])
      expect(game2.cast('Grizzly Bears').ok).toBe(false)
      expect(game2.cast('Hill Giant').ok).toBe(true)
    })

    it('The Clone Saga: I surveils 3; II copies next creature spell nonlegendary; III draws when chosen-name creature deals combat damage', () => {
      const game = table()
      game.put(1, 'Forest', 'd1', 'mainDeck')
      game.put(1, 'Island', 'd2', 'mainDeck')
      game.put(1, 'Plains', 'd3', 'mainDeck')
      game.put(1, 'Swamp', 'd4', 'mainDeck')
      // Chapter I: Surveil 3
      game.run('The Clone Saga')

      // Chapter II: next creature spell you cast this turn is copied, nonlegendary.
      game.chapter()
      game.run('Isamaru, Hound of Konda')
      const hounds = game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Isamaru, Hound of Konda')
      expect(hounds).toHaveLength(2)
      expect(hounds.some((c: any) => c.isToken && !/\bLegendary\b/.test(game.view(c).typeLine))).toBe(true)
      // Only the NEXT creature spell: casting another creature doesn't copy.
      game.run('Grizzly Bears')
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Grizzly Bears')).toHaveLength(1)

      // Chapter III: next turn (so creatures can attack), choose a card name ("Grizzly Bears"); combat damage from Bears draws, damage from Isamaru does not.
      game.state.turnNumber += 1
      game.chapter(['Grizzly Bears'])
      const bearsId = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Grizzly Bears').id
      const houndId = hounds[0].id
      const handBefore = game.hand(1)
      game.attack(bearsId, houndId)
      game.dealCombatDamage()
      game.drain()
      expect(game.hand(1)).toBe(handBefore + 1)
    })

    it('Mardu Siegebreaker: exiles another creature you control until LTB; on attack creates tapped attacking token copy per opponent, sacrificed at next end step', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant')
      game.run('Mardu Siegebreaker', {}, {}, [['giant']])
      const breaker = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Mardu Siegebreaker')
      expect(breaker).toBeTruthy()
      expect(game.zone(1, 'exileCards')).toContain('giant')

      // Attack with Mardu Siegebreaker -> creates tapped attacking token copy of Hill Giant.
      game.attack(breaker.id)
      game.drain()
      const giantTokens = game.tokens(1, 'Hill Giant')
      expect(giantTokens).toHaveLength(1)
      expect(giantTokens[0].rotation).toBe(90)
      expect(game.state.attackers.some((a: any) => a.cardId === giantTokens[0].id && a.defenderSeatId === 2)).toBe(true)

      // At next end step, token is sacrificed.
      game.step('postcombatMain', 1)
      game.drain()
      expect(game.tokens(1, 'Hill Giant')).toHaveLength(0)

      // When Mardu Siegebreaker leaves, exiled Hill Giant returns.
      game.kill(breaker.id)
      game.drain()
      expect(game.seatOf('giant')).toBe(1)
    })

    it('Flickerform: exiles enchanted creature and all Auras attached to it; returns host and Auras attached to it at next end step', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Flickerform', { targetCardId: 'bears' })
      game.run('Pacifism', { targetCardId: 'bears' })
      const flicker = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Flickerform')
      const pacifism = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Pacifism')
      expect(flicker.attachedToCardId).toBe('bears')
      expect(pacifism.attachedToCardId).toBe('bears')

      // Activate Flickerform -> exiles Bears, Flickerform, and Pacifism.
      game.act(flicker.id)
      expect(game.find('bears')).toBeUndefined()
      expect(game.zone(1, 'exileCards')).toContain('bears')
      expect(game.zone(1, 'exileCards')).toContain(flicker.id)
      expect(game.zone(1, 'exileCards')).toContain(pacifism.id)

      // At next end step -> all three return, with both Auras attached to Bears!
      game.step('postcombatMain', 1)
      game.drain()
      expect(game.seatOf('bears')).toBe(1)
      expect(game.find(flicker.id)?.attachedToCardId).toBe('bears')
      expect(game.find(pacifism.id)?.attachedToCardId).toBe('bears')
    })

    it('Jocasta, Automaton Avenger: gets +1/+1 counter when your commander deals combat damage; returns from graveyard tapped and attacking when commander attacks', () => {
      const game = table()
      const cmd = game.put(1, 'Hill Giant', 'cmd')
      cmd.isCommander = true
      game.seats[0].commanderCard = cmd
      game.put(1, 'Jocasta, Automaton Avenger', 'jocasta')

      // Commander deals combat damage -> Jocasta gets +1/+1 counter.
      game.attack('cmd')
      game.dealCombatDamage()
      game.drain()
      expect(game.counters('jocasta')).toBe(1)

      // Kill Jocasta -> in graveyard; when commander attacks, may return tapped and attacking.
      game.kill('jocasta')
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('jocasta')
      game.find('cmd').rotation = 0
      game.attack('cmd')
      game.drain(['yes'])
      expect(game.seatOf('jocasta')).toBe(1)
      expect(game.find('jocasta').rotation).toBe(90)
      expect(game.state.attackers.some((a: any) => a.cardId === 'jocasta' && a.defenderSeatId === 2)).toBe(true)
    })

    it('Capricopian: enters with X +1/+1 counters; only defending player may activate during declare attackers, adds counter and redirects only to players', () => {
      const game = table()
      // Add a 3rd player (seat 3) so seat 2 can redirect Capricopian to seat 3, plus a planeswalker to verify playersOnly!
      game.seats.push({ ...structuredClone(game.seats[1]), id: 3, playerName: 'Seat 3', battlefieldCards: [], handCards: [], graveyardCards: [], exileCards: [], mainDeck: [] })
      game.put(3, 'Jace Beleren', 'jace')
      game.run('Capricopian', {}, { xValue: 2 })
      const goat = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Capricopian')
      expect(game.counters(goat.id)).toBe(2)

      // Rule-says-no: cannot activate outside declare attackers step.
      expect(game.activate(goat.id, { seatId: 2 }).ok).toBe(false)

      // Enter declare attackers step on the next turn (past summoning sickness) with Capricopian attacking seat 2.
      game.state.turnNumber += 1
      game.step('beginningOfCombat', 1)
      game.state.attackers = []
      expect((declareAttacker(game.seats, game.state, 1, goat.id, 2) as any).ok).toBe(true)
      // Rule-says-no: seat 1 (controller) and seat 3 (not being attacked) cannot activate.
      expect(game.activate(goat.id, { seatId: 1 }).ok).toBe(false)
      expect(game.activate(goat.id, { seatId: 3 }).ok).toBe(false)

      // Seat 2 (defending player) activates -> adds +1/+1 counter and redirects to seat 3 (Jace is NOT offered).
      game.state.prioritySeatId = 2
      const res = game.activate(goat.id, { seatId: 2 })
      expect(res.ok, res.error).toBe(true)
      game.resolve()
      expect(game.offered()).toContain('seat:3')
      expect(game.offered()).not.toContain('jace')
      game.drain(['seat:3'])
      expect(game.counters(goat.id)).toBe(3)
      expect(game.state.attackers.find((a: any) => a.cardId === goat.id)?.defenderSeatId).toBe(3)
    })

    it('Nemesis Phoenix: returns from graveyard tapped and attacking only during declare attackers when attacking 2+ opponents', () => {
      const game = table()
      game.seats.push({ ...structuredClone(game.seats[1]), id: 3, playerName: 'Seat 3', battlefieldCards: [], handCards: [], graveyardCards: [], exileCards: [], mainDeck: [] })
      game.put(1, 'Nemesis Phoenix', 'phoenix', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'b1')
      game.put(1, 'Hill Giant', 'b2')

      game.step('beginningOfCombat', 1)
      game.state.attackers = []
      declareAttacker(game.seats, game.state, 1, 'b1', 2)
      // Rule-says-no: attacking only 1 opponent -> cannot activate.
      expect(game.activate('phoenix').ok).toBe(false)

      // Attack a 2nd opponent (seat 3) -> can activate!
      declareAttacker(game.seats, game.state, 1, 'b2', 3)
      game.act('phoenix', {}, ['seat:2'])
      expect(game.seatOf('phoenix')).toBe(1)
      expect(game.find('phoenix').rotation).toBe(90)
      expect(game.state.attackers.some((a: any) => a.cardId === 'phoenix' && a.defenderSeatId === 2)).toBe(true)
    })

    it('Swallow Whole: taps untapped creature as additional cost, exiles target tapped creature, puts +1/+1 counter on the tapped creature', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'helper')
      game.put(2, 'Hill Giant', 'target-untapped')
      game.put(2, 'Craw Wurm', 'target-tapped').rotation = 90

      // Rule-says-no: cannot target untapped creature.
      expect(game.cast('Swallow Whole', { targetCardId: 'target-untapped' }, { costs: { payments: [{ cardIds: ['helper'] }] } }).ok).toBe(false)

      // Cast targeting tapped Craw Wurm, tapping Grizzly Bears -> exiles Wurm and puts +1/+1 counter on Bears.
      game.run('Swallow Whole', { targetCardId: 'target-tapped' }, { costs: { payments: [{ cardIds: ['helper'] }] } })
      expect(game.find('target-tapped')).toBeUndefined()
      expect(game.zone(2, 'exileCards')).toContain('target-tapped')
      expect(game.find('helper').rotation).toBe(90)
      expect(game.counters('helper')).toBe(1)
    })
  })
})
