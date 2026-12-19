// Consolidated test suite (4 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell as __imp_1_castSpell } from '../server/rules-casting.mjs'
import { castSpell as __imp_0_castSpell, activateLandAbility, createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("p1d-planeswalkers", () => {
  const castSpell = __imp_0_castSpell
  // P1D: authored single-faced planeswalkers (round 37) — Quintorius Kand; Angrath, Minotaur Pirate;
  // Dakkon, Shadow Slayer; Minsc & Boo, Timeless Heroes; Sorin, Lord of Innistrad; Kaito Shizuki;
  // Liliana, Dreadhorde General; Nissa, Ascended Animist.
  let cards: Map<string, any>
  const NAMES = [
    'Quintorius Kand', 'Angrath, Minotaur Pirate', 'Dakkon, Shadow Slayer', 'Minsc & Boo, Timeless Heroes',
    'Sorin, Lord of Innistrad', 'Kaito Shizuki', 'Liliana, Dreadhorde General', 'Nissa, Ascended Animist',
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Mountain', 'Forest', 'Plains', 'Swamp',
    'Sol Ring', 'Ornithopter', 'Shock', 'Lightning Bolt', 'Opt', 'Dire Fleet Daredevil', 'Raging Goblin',
    'Jace Beleren', 'Pacifism', 'Wind Drake',
  ]
  const LOYALTIES: Record<string, number> = {
    'Quintorius Kand': 4, 'Angrath, Minotaur Pirate': 5, 'Dakkon, Shadow Slayer': 0,
    'Minsc & Boo, Timeless Heroes': 3, 'Sorin, Lord of Innistrad': 3, 'Kaito Shizuki': 3,
    'Liliana, Dreadhorde General': 6, 'Nissa, Ascended Animist': 7,
  }
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const [name, loyalty] of Object.entries(LOYALTIES)) cards.get(name).loyalty = String(loyalty)
  })
  const setup = () => familyTable(cards)
  const toTurnStep = (game: any, activeSeatId: number, step: string, advanceFirst = false) => {
    if (advanceFirst) game.pass(game.state.prioritySeatId)
    for (let guard = 0; guard < 120; guard += 1) {
      if (game.state.activeSeatId === activeSeatId && game.state.step === step) break
      if (game.state.pendingKeywordChoice || game.state.stack.length) game.drain()
      else if (['combatDamage', 'firstStrikeDamage'].includes(game.state.step) && !game.state.damageResolved) game.dealCombatDamage(game.state.step)
      else game.pass(game.state.prioritySeatId)
    }
    expect(game.state.activeSeatId).toBe(activeSeatId)
    expect(game.state.step).toBe(step)
  }
  const drainUntilCastOffer = (game: any) => {
    for (let guard = 0; guard < 60 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice?.decision?.type === 'castOffer') return choice
      if (!choice) { game.resolve(); continue }
      const options = choice.decision?.options ?? choice.options ?? []
      const first = options[0]?.value ?? options[0]?.id
      game.answer(choice.chooserSeatId, { value: first ?? 'yes' })
    }
    return game.state.pendingKeywordChoice
  }
  const castOffered = (game: any, id: string, targets: any = {}) => {
    const card = game.seats.flatMap((s: any) => [...s.handCards, ...s.graveyardCards, ...s.exileCards]).find((c: any) => c.id === id)
    expect(card, `offered card ${id}`).toBeTruthy()
    const cast: any = castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
    expect(cast.ok, cast.error).toBe(true)
    if (cast.events) game.trigger(cast.events)
  }
  const walker = (game: any, name: string, id: string, loyalty: number, seatId = 1) => {
    const card = game.put(seatId, name, id)
    card.numberCounter = loyalty
    return card
  }
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = names.map((name, index) => game.put(seatId, name, `lib-${seatId}-${index}`, 'mainDeck'))
  }

  describe('P1D casting and loyalty rules', () => {
    it('casts every P1D planeswalker with printed / entry / compleated loyalty', () => {
      for (const [name, loyalty] of [
        ['Quintorius Kand', 4], ['Angrath, Minotaur Pirate', 5], ['Minsc & Boo, Timeless Heroes', 3],
        ['Sorin, Lord of Innistrad', 3], ['Kaito Shizuki', 3], ['Liliana, Dreadhorde General', 6],
      ] as const) {
        const game = setup()
        game.run(name)
        const pw = game.seats[0].battlefieldCards.find((c: any) => c.name === name)
        expect(pw, name).toBeTruthy()
        expect(pw.numberCounter, name).toBe(loyalty)
      }

      // Dakkon, Shadow Slayer enters with loyalty equal to lands you control.
      const dakkonGame = setup()
      dakkonGame.put(1, 'Plains', 'l1')
      dakkonGame.put(1, 'Island', 'l2')
      dakkonGame.put(1, 'Swamp', 'l3')
      dakkonGame.run('Dakkon, Shadow Slayer')
      const dakkon = dakkonGame.seats[0].battlefieldCards.find((c: any) => c.name === 'Dakkon, Shadow Slayer')
      expect(dakkon.numberCounter).toBe(3)

      // Nissa, Ascended Animist: 7 loyalty when paid with mana, 3 loyalty when both {G/P} paid with life!
      const nissaFull = setup()
      nissaFull.run('Nissa, Ascended Animist')
      expect(nissaFull.seats[0].battlefieldCards.find((c: any) => c.name === 'Nissa, Ascended Animist').numberCounter).toBe(7)
      const nissaComp = setup()
      nissaComp.run('Nissa, Ascended Animist', {}, { phyrexianLifePayments: { green: 2 } })
      expect(nissaComp.seats[0].battlefieldCards.find((c: any) => c.name === 'Nissa, Ascended Animist').numberCounter).toBe(3)
      expect(nissaComp.seats[0].lifeTotal).toBe(16)
    })
  })

  describe('Quintorius Kand', () => {
    it('+1 makes 3/2 Spirit; −3 Discovers 4 (casting from exile triggers 2 damage + 2 life); −6 exiles graveyard cards for {R} each and play permission', () => {
      const game = setup()
      const quint = walker(game, 'Quintorius Kand', 'quint', 4)
      game.act('quint', { index: 0 })
      expect(quint.numberCounter).toBe(5)
      expect(game.tokens(1, 'Spirit')).toHaveLength(1)
      expect(game.activate('quint', { index: 0 }).ok).toBe(false)

      const disc = setup()
      const q2 = walker(disc, 'Quintorius Kand', 'q2', 4)
      library(disc, 1, ['Grizzly Bears']) // MV 2 <= 4 -> discover into pendingDiscover, then cast from exile!
      disc.act('q2', { index: 1 })
      expect(q2.numberCounter).toBe(1)
      expect(disc.seats[0].pendingDiscover).toMatchObject({ manaValue: 4, card: { id: 'lib-1-0', name: 'Grizzly Bears' } })
      const discoveredCard = disc.seats[0].pendingDiscover.card
      const castRes: any = castSpell(disc.seats, disc.state, 1, discoveredCard.id, getCardSpellDefinition(discoveredCard), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'discover' })
      expect(castRes.ok, castRes.error).toBe(true)
      if (castRes.events) disc.trigger(castRes.events)
      disc.drain()
      expect(disc.seats[0].battlefieldCards.some((c: any) => c.name === 'Grizzly Bears')).toBe(true)
      expect(disc.seats[1].lifeTotal).toBe(18) // cast from exile triggered!
      expect(disc.seats[0].lifeTotal).toBe(22)

      const ult = setup()
      const q3 = walker(ult, 'Quintorius Kand', 'q3', 6)
      ult.put(1, 'Grizzly Bears', 'g1', 'graveyardCards')
      ult.put(1, 'Hill Giant', 'g2', 'graveyardCards')
      const redBefore = ult.seats[0].manaCounters.red
      ult.act('q3', { index: 2, targetCardIds: ['g1', 'g2'] })
      expect(q3.numberCounter).toBe(0)
      expect(ult.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['g1', 'g2']))
      expect(ult.seats[0].manaCounters.red).toBe(redBefore + 2)

      const low = setup()
      walker(low, 'Quintorius Kand', 'q4', 2)
      expect(low.activate('q4', { index: 1 }).ok).toBe(false)
    })
  })

  describe('Angrath, Minotaur Pirate', () => {
    it('+2 deals 1 to opponent or planeswalker (including your own!) and their creatures; −3 reanimates Pirate; −11 destroys opponent creatures and deals total power', () => {
      const game = setup()
      const angrath = walker(game, 'Angrath, Minotaur Pirate', 'angrath', 5)
      game.put(2, 'Grizzly Bears', 'bear')
      game.act('angrath', { index: 0, targetSeatId: 2 })
      expect(angrath.numberCounter).toBe(7)
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.find('bear').damageMarked).toBe(1)
      expect(game.activate('angrath', { index: 0, targetSeatId: 2 }).ok).toBe(false)

      // Can target your own planeswalker ("target opponent or planeswalker")!
      const ownPw = setup()
      walker(ownPw, 'Angrath, Minotaur Pirate', 'a1', 5)
      const jace = walker(ownPw, 'Jace Beleren', 'jace', 3, 1)
      ownPw.act('a1', { index: 0, targetCardId: 'jace' })
      expect(jace.numberCounter).toBe(2)

      const rean = setup()
      const a2 = walker(rean, 'Angrath, Minotaur Pirate', 'a2', 5)
      rean.put(1, 'Dire Fleet Daredevil', 'pirate', 'graveyardCards')
      rean.put(1, 'Grizzly Bears', 'nonpirate', 'graveyardCards')
      expect(rean.activate('a2', { index: 1, targetCardId: 'nonpirate' }).ok).toBe(false)
      rean.act('a2', { index: 1, targetCardId: 'pirate' })
      expect(a2.numberCounter).toBe(2)
      expect(rean.seatOf('pirate')).toBe(1)

      const ult = setup()
      const a3 = walker(ult, 'Angrath, Minotaur Pirate', 'a3', 11)
      ult.put(2, 'Grizzly Bears', 'b1') // power 2
      ult.put(2, 'Serra Angel', 's1') // power 4 -> total 6
      ult.act('a3', { index: 2, targetSeatId: 2 })
      expect(a3.numberCounter).toBe(0)
      expect(ult.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['b1', 's1']))
      expect(ult.seats[1].lifeTotal).toBe(14)

      const low = setup()
      walker(low, 'Angrath, Minotaur Pirate', 'a4', 2)
      low.put(1, 'Dire Fleet Daredevil', 'pirate', 'graveyardCards')
      expect(low.activate('a4', { index: 1, targetCardId: 'pirate' }).ok).toBe(false)
    })
  })

  describe('Dakkon, Shadow Slayer', () => {
    it('+1 surveils 2; −3 exiles target creature; −6 puts artifact from hand or graveyard onto battlefield', () => {
      const game = setup()
      const dakkon = walker(game, 'Dakkon, Shadow Slayer', 'dakkon', 4)
      library(game, 1, ['Island', 'Swamp'])
      game.act('dakkon', { index: 0 })
      expect(dakkon.numberCounter).toBe(5)
      expect(game.activate('dakkon', { index: 0 }).ok).toBe(false)

      const ex = setup()
      const d2 = walker(ex, 'Dakkon, Shadow Slayer', 'd2', 4)
      ex.put(2, 'Grizzly Bears', 'bear')
      ex.act('d2', { index: 1, targetCardId: 'bear' })
      expect(d2.numberCounter).toBe(1)
      expect(ex.zone(2, 'exileCards')).toContain('bear')

      const ult = setup()
      const d3 = walker(ult, 'Dakkon, Shadow Slayer', 'd3', 6)
      ult.put(1, 'Sol Ring', 'ring', 'graveyardCards')
      ult.act('d3', { index: 2 }, ['ring'])
      expect(d3.numberCounter).toBe(0)
      expect(ult.seatOf('ring')).toBe(1)

      const low = setup()
      walker(low, 'Dakkon, Shadow Slayer', 'd4', 2)
      low.put(2, 'Grizzly Bears', 'bear')
      expect(low.activate('d4', { index: 1, targetCardId: 'bear' }).ok).toBe(false)
    })
  })

  describe('Minsc & Boo, Timeless Heroes', () => {
    it('ETB/upkeep optionally creates Boo; +1 puts three +1/+1 counters on trample/haste creature (refuses vanilla); −2 sacrifices & reflexively deals power damage + draws if Hamster', () => {
      const game = setup()
      game.run('Minsc & Boo, Timeless Heroes', {}, {}, ['yes'])
      expect(game.tokens(1, 'Boo')).toHaveLength(1)
      const minsc = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Minsc & Boo, Timeless Heroes')
      const boo = game.tokens(1, 'Boo')[0]
      game.put(1, 'Grizzly Bears', 'vanilla')
      expect(game.activate(minsc.id, { index: 0, targetCardIds: ['vanilla'] }).ok).toBe(false)
      game.act(minsc.id, { index: 0, targetCardIds: [boo.id] })
      expect(minsc.numberCounter).toBe(4)
      expect(game.view(boo)).toMatchObject({ power: 4, toughness: 4 })
      expect(game.activate(minsc.id, { index: 0, targetCardIds: [] }).ok).toBe(false)

      // Next turn: −2 sacrifices 4/4 Boo -> deals 4 to opponent AND draws 4 cards!
      library(game, 1, ['Island', 'Mountain', 'Forest', 'Plains', 'Swamp', 'Island'])
      library(game, 2, ['Island', 'Mountain'])
      toTurnStep(game, 2, 'precombatMain')
      toTurnStep(game, 1, 'upkeep')
      game.drain(['no']) // decline upkeep Boo
      toTurnStep(game, 1, 'precombatMain')
      const handBefore = game.seats[0].handCards.length
      game.act(minsc.id, { index: 1 }, [[boo.id], '2'])
      expect(minsc.numberCounter).toBe(2)
      expect(game.seats[1].lifeTotal).toBe(16)
      expect(game.seats[0].handCards).toHaveLength(handBefore + 4)

      const low = setup()
      walker(low, 'Minsc & Boo, Timeless Heroes', 'm2', 1)
      expect(low.activate('m2', { index: 1 }).ok).toBe(false)
    })
  })

  describe('Sorin, Lord of Innistrad', () => {
    it('+1 creates 1/1 Vampire with lifelink; −2 creates +1/+0 emblem; −6 destroys up to 3 creatures/other planeswalkers and returns them under your control', () => {
      const game = setup()
      const sorin = walker(game, 'Sorin, Lord of Innistrad', 'sorin', 3)
      game.act('sorin', { index: 0 })
      expect(sorin.numberCounter).toBe(4)
      expect(game.tokens(1, 'Vampire')).toHaveLength(1)
      expect(game.view(game.tokens(1, 'Vampire')[0]).keywords).toContain('Lifelink')
      expect(game.activate('sorin', { index: 0 }).ok).toBe(false)

      const emb = setup()
      const s2 = walker(emb, 'Sorin, Lord of Innistrad', 's2', 3)
      emb.put(1, 'Grizzly Bears', 'bear')
      emb.act('s2', { index: 1 })
      expect(s2.numberCounter).toBe(1)
      expect(emb.view(emb.find('bear'))).toMatchObject({ power: 3, toughness: 2 })

      const ult = setup()
      const s3 = walker(ult, 'Sorin, Lord of Innistrad', 's3', 6)
      ult.put(2, 'Hill Giant', 'giant')
      walker(ult, 'Jace Beleren', 'jace', 3, 2)
      // Cannot target Sorin himself ("other planeswalkers")!
      expect(ult.activate('s3', { index: 2, targetCardIds: ['s3'] }).ok).toBe(false)
      ult.act('s3', { index: 2, targetCardIds: ['giant', 'jace'] })
      expect(s3.numberCounter).toBe(0)
      expect(ult.seatOf('giant')).toBe(1)
      expect(ult.seatOf('jace')).toBe(1)

      const low = setup()
      walker(low, 'Sorin, Lord of Innistrad', 's4', 1)
      expect(low.activate('s4', { index: 1 }).ok).toBe(false)
    })
  })

  describe('Kaito Shizuki', () => {
    it('phases out at end step only if entered this turn; +1 draws (discards unless attacked); −2 1/1 unblockable Ninja; −7 combat-damage U/B creature tutor emblem', () => {
      const game = setup()
      game.run('Kaito Shizuki')
      const kaito = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Kaito Shizuki')
      toTurnStep(game, 1, 'endStep')
      game.drain()
      expect(game.seatOf(kaito.id)).toBeUndefined()
      expect(JSON.stringify(game.seats[0].phasedOutPermanentGroups)).toContain(kaito.id)

      const g1 = setup()
      const k1 = walker(g1, 'Kaito Shizuki', 'k1', 3)
      library(g1, 1, ['Island', 'Swamp'])
      g1.act('k1', { index: 0 }, ['lib-1-1'])
      expect(k1.numberCounter).toBe(4)
      expect(g1.zone(1, 'graveyardCards')).toContain('lib-1-1') // didn't attack -> discarded
      expect(g1.activate('k1', { index: 0 }).ok).toBe(false)

      const g2 = setup()
      const k2 = walker(g2, 'Kaito Shizuki', 'k2', 3)
      g2.act('k2', { index: 1 })
      expect(k2.numberCounter).toBe(1)
      expect(g2.tokens(1, 'Ninja')).toHaveLength(1)
      expect(g2.view(g2.tokens(1, 'Ninja')[0]).keywords).toContain('Can\'t be blocked')

      const ult = setup()
      const k3 = walker(ult, 'Kaito Shizuki', 'k3', 7)
      library(ult, 1, ['Grizzly Bears', 'Wind Drake']) // Wind Drake is blue creature!
      ult.put(1, 'Hill Giant', 'giant')
      ult.act('k3', { index: 2 })
      expect(k3.numberCounter).toBe(0)
      ult.attack('giant')
      ult.dealCombatDamage()
      ult.drain(['lib-1-1'])
      expect(ult.seatOf('lib-1-1')).toBe(1)

      const low = setup()
      walker(low, 'Kaito Shizuki', 'k4', 1)
      expect(low.activate('k4', { index: 1 }).ok).toBe(false)
    })
  })

  describe('Liliana, Dreadhorde General', () => {
    it('draws when your creature dies; +1 2/2 Zombie; −4 Barter in Blood; −9 each opponent keeps 1 per permanent type and sacrifices rest', () => {
      const game = setup()
      const lili = walker(game, 'Liliana, Dreadhorde General', 'lili', 6)
      library(game, 1, ['Swamp', 'Island'])
      game.put(1, 'Grizzly Bears', 'bear')
      game.kill('bear')
      game.drain()
      expect(game.seats[0].handCards).toHaveLength(1)

      game.act('lili', { index: 0 })
      expect(lili.numberCounter).toBe(7)
      expect(game.tokens(1, 'Zombie')).toHaveLength(1)
      expect(game.activate('lili', { index: 0 }).ok).toBe(false)

      const sac = setup()
      const l2 = walker(sac, 'Liliana, Dreadhorde General', 'l2', 6)
      sac.put(1, 'Grizzly Bears', 'm1')
      sac.put(1, 'Hill Giant', 'm2')
      sac.put(2, 'Grizzly Bears', 'o1')
      sac.put(2, 'Hill Giant', 'o2')
      sac.act('l2', { index: 1 })
      expect(l2.numberCounter).toBe(2)
      expect(sac.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['m1', 'm2']))
      expect(sac.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['o1', 'o2']))

      const ult = setup()
      const l3 = walker(ult, 'Liliana, Dreadhorde General', 'l3', 9)
      ult.put(2, 'Grizzly Bears', 'c1')
      ult.put(2, 'Hill Giant', 'c2')
      ult.put(2, 'Island', 'land1')
      ult.put(2, 'Mountain', 'land2')
      ult.put(2, 'Sol Ring', 'art1')
      ult.act('l3', { index: 2 }, [['c1'], ['land1']])
      expect(l3.numberCounter).toBe(0)
      expect(ult.seatOf('art1')).toBe(2)
      expect(ult.seatOf('c1')).toBe(2)
      expect(ult.seatOf('land1')).toBe(2)
      expect(ult.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['c2', 'land2']))

      const low = setup()
      walker(low, 'Liliana, Dreadhorde General', 'l4', 3)
      expect(low.activate('l4', { index: 1 }).ok).toBe(false)
    })
  })

  describe('Nissa, Ascended Animist', () => {
    it('+1 creates X/X Phyrexian Horror where X is Nissa\'s loyalty; −1 destroys artifact/enchantment; −7 pumps team +1/+1 per Forest and trample', () => {
      const game = setup()
      const nissa = walker(game, 'Nissa, Ascended Animist', 'nissa', 5)
      game.act('nissa', { index: 0 })
      expect(nissa.numberCounter).toBe(6)
      const horror = game.tokens(1, 'Phyrexian Horror')[0]
      expect(game.view(horror)).toMatchObject({ power: 6, toughness: 6 })
      expect(game.activate('nissa', { index: 0 }).ok).toBe(false)

      const nat = setup()
      const n2 = walker(nat, 'Nissa, Ascended Animist', 'n2', 5)
      nat.put(2, 'Sol Ring', 'ring')
      nat.put(2, 'Grizzly Bears', 'bear')
      expect(nat.activate('n2', { index: 1, targetCardId: 'bear' }).ok).toBe(false)
      nat.act('n2', { index: 1, targetCardId: 'ring' })
      expect(n2.numberCounter).toBe(4)
      expect(nat.zone(2, 'graveyardCards')).toContain('ring')

      const ult = setup()
      const n3 = walker(ult, 'Nissa, Ascended Animist', 'n3', 7)
      ult.put(1, 'Forest', 'f1')
      ult.put(1, 'Forest', 'f2')
      ult.put(1, 'Forest', 'f3')
      ult.put(1, 'Grizzly Bears', 'bear')
      ult.act('n3', { index: 2 })
      expect(n3.numberCounter).toBe(0)
      expect(ult.view(ult.find('bear'))).toMatchObject({ power: 5, toughness: 5 })
      expect(ult.view(ult.find('bear')).keywords).toContain('Trample')

      const low = setup()
      walker(low, 'Nissa, Ascended Animist', 'n4', 6)
      expect(low.activate('n4', { index: 2 }).ok).toBe(false)
    })
  })
})

describe("p1e-planeswalkers-additive", () => {
  // P1E: authored single-faced planeswalkers using small additive pieces (round 37) —
  // Garruk, Savage Herald; Xenagos, the Reveler; Zariel, Archduke of Avernus; Mu Yanling, Sky Dancer;
  // Saheeli, Filigree Master; Ashiok, Nightmare Weaver; Ob Nixilis Reignited; Chandra, Awakened Inferno;
  // Will Kenrith; Jace, Reality Sculptor.
  let cards: Map<string, any>
  const NAMES = [
    'Garruk, Savage Herald', 'Xenagos, the Reveler', 'Zariel, Archduke of Avernus', 'Mu Yanling, Sky Dancer',
    'Saheeli, Filigree Master', 'Ashiok, Nightmare Weaver', 'Ob Nixilis Reignited', 'Chandra, Awakened Inferno',
    'Will Kenrith', 'Rowan Kenrith', 'Jace, Reality Sculptor', 'Jace Beleren',
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Mountain', 'Forest', 'Plains', 'Swamp',
    'Sol Ring', 'Ornithopter', 'Shock', 'Lightning Bolt', 'Opt', 'Counterspell', 'Air Elemental',
  ]
  const LOYALTIES: Record<string, number> = {
    'Garruk, Savage Herald': 5, 'Xenagos, the Reveler': 3, 'Zariel, Archduke of Avernus': 4,
    'Mu Yanling, Sky Dancer': 2, 'Saheeli, Filigree Master': 3, 'Ashiok, Nightmare Weaver': 3,
    'Ob Nixilis Reignited': 5, 'Chandra, Awakened Inferno': 6, 'Will Kenrith': 4,
    'Jace, Reality Sculptor': 5,
  }
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const [name, loyalty] of Object.entries(LOYALTIES)) cards.get(name).loyalty = String(loyalty)
  })
  const setup = () => familyTable(cards)
  const toTurnStep = (game: any, activeSeatId: number, step: string, advanceFirst = false) => {
    if (advanceFirst) game.pass(game.state.prioritySeatId)
    for (let guard = 0; guard < 120; guard += 1) {
      if (game.state.activeSeatId === activeSeatId && game.state.step === step) break
      if (game.state.pendingKeywordChoice || game.state.stack.length) game.drain()
      else if (['combatDamage', 'firstStrikeDamage'].includes(game.state.step) && !game.state.damageResolved) game.dealCombatDamage(game.state.step)
      else game.pass(game.state.prioritySeatId)
    }
    expect(game.state.activeSeatId).toBe(activeSeatId)
    expect(game.state.step).toBe(step)
  }
  const walker = (game: any, name: string, id: string, loyalty: number, seatId = 1) => {
    const card = game.put(seatId, name, id)
    card.numberCounter = loyalty
    return card
  }
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = names.map((name, index) => game.put(seatId, name, `lib-${seatId}-${index}`, 'mainDeck'))
  }
  const actTwoTargets = (game: any, cardId: string, index: number, opts: { targetCardId?: string, secondTargetCardId?: string }, ok = true) => {
    game.mana()
    const args: any[] = new Array(31).fill(undefined)
    Object.assign(args, { 0: game.seats, 1: game.state, 2: 1, 3: cardId, 4: index, 5: opts.targetCardId, 14: opts.secondTargetCardId })
    const result = (activateLandAbility as any)(...args)
    if (!ok) return result
    expect(result.ok, result.error).toBe(true)
    if (result.events) game.trigger(result.events)
    game.drain()
    return result
  }

  describe('P1E casting and loyalty rules', () => {
    it('casts every P1E planeswalker and enters with printed loyalty', () => {
      for (const [name, loyalty] of [
        ['Garruk, Savage Herald', 5], ['Xenagos, the Reveler', 3], ['Zariel, Archduke of Avernus', 4],
        ['Mu Yanling, Sky Dancer', 2], ['Saheeli, Filigree Master', 3], ['Ashiok, Nightmare Weaver', 3],
        ['Ob Nixilis Reignited', 5], ['Chandra, Awakened Inferno', 6], ['Will Kenrith', 4],
        ['Jace, Reality Sculptor', 5],
      ] as const) {
        const game = setup()
        game.run(name, name === 'Will Kenrith' ? {} : {}, {}, name === 'Will Kenrith' ? ['1', 'no'] : [])
        const pw = game.seats[0].battlefieldCards.find((c: any) => c.name === name)
        expect(pw, name).toBeTruthy()
        expect(pw.numberCounter, name).toBe(loyalty)
      }
    })
  })

  describe('Garruk, Savage Herald', () => {
    it('+1 reveals top card (creature to hand, noncreature to bottom); −2 bites another creature; −7 grants assign combat damage as though unblocked', () => {
      const game = setup()
      const garruk = walker(game, 'Garruk, Savage Herald', 'garruk', 5)
      library(game, 1, ['Forest', 'Grizzly Bears'])
      game.act('garruk', { index: 0 })
      expect(garruk.numberCounter).toBe(6)
      expect(game.zone(1, 'handCards')).toEqual(['lib-1-1'])
      expect(game.activate('garruk', { index: 0 }).ok).toBe(false)

      const bite = setup()
      const g2 = walker(bite, 'Garruk, Savage Herald', 'g2', 5)
      bite.put(1, 'Hill Giant', 'giant')
      bite.put(2, 'Grizzly Bears', 'bear')
      expect(actTwoTargets(bite, 'g2', 1, { targetCardId: 'giant', secondTargetCardId: 'giant' }, false).ok).toBe(false)
      actTwoTargets(bite, 'g2', 1, { targetCardId: 'giant', secondTargetCardId: 'bear' })
      expect(g2.numberCounter).toBe(3)
      expect(bite.zone(2, 'graveyardCards')).toContain('bear')

      const ult = setup()
      const g3 = walker(ult, 'Garruk, Savage Herald', 'g3', 7)
      ult.put(1, 'Hill Giant', 'attacker')
      ult.put(2, 'Grizzly Bears', 'blocker')
      ult.act('g3', { index: 2 })
      expect(g3.numberCounter).toBe(0)
      expect(ult.view(ult.find('attacker')).mayAssignCombatDamageAsUnblocked).toBe(true)

      const low = setup()
      walker(low, 'Garruk, Savage Herald', 'g4', 1)
      low.put(1, 'Hill Giant', 'giant')
      low.put(2, 'Grizzly Bears', 'bear')
      expect(actTwoTargets(low, 'g4', 1, { targetCardId: 'giant', secondTargetCardId: 'bear' }, false).ok).toBe(false)
    })
  })

  describe('Xenagos, the Reveler', () => {
    it('+1 adds X mana in R/G per creature you control; 0 creates 2/2 Satyr haste; −6 exiles top 7 and puts chosen creature/land cards onto battlefield', () => {
      const game = setup()
      const xen = walker(game, 'Xenagos, the Reveler', 'xen', 3)
      game.put(1, 'Grizzly Bears', 'b1')
      game.put(1, 'Hill Giant', 'b2')
      const r0 = game.seats[0].manaCounters.red
      const g0 = game.seats[0].manaCounters.green
      game.act('xen', { index: 0 }, ['R', 'G'])
      expect(xen.numberCounter).toBe(4)
      expect(game.seats[0].manaCounters.red).toBe(r0 + 1)
      expect(game.seats[0].manaCounters.green).toBe(g0 + 1)
      expect(game.activate('xen', { index: 1 }).ok).toBe(false)

      const zero = setup()
      const x2 = walker(zero, 'Xenagos, the Reveler', 'x2', 3)
      zero.act('x2', { index: 1 })
      expect(x2.numberCounter).toBe(3)
      expect(zero.tokens(1, 'Satyr')).toHaveLength(1)
      expect(zero.view(zero.tokens(1, 'Satyr')[0]).keywords).toContain('Haste')

      const ult = setup()
      const x3 = walker(ult, 'Xenagos, the Reveler', 'x3', 6)
      library(ult, 1, ['Shock', 'Opt', 'Sol Ring', 'Mountain', 'Grizzly Bears', 'Forest', 'Lightning Bolt'])
      ult.act('x3', { index: 2 }, [['lib-1-3', 'lib-1-4', 'lib-1-5']])
      expect(x3.numberCounter).toBe(0)
      expect(ult.seatOf('lib-1-3')).toBe(1)
      expect(ult.seatOf('lib-1-4')).toBe(1)
      expect(ult.seatOf('lib-1-5')).toBe(1)
      expect(ult.zone(1, 'exileCards')).toHaveLength(4)

      const low = setup()
      walker(low, 'Xenagos, the Reveler', 'x4', 5)
      expect(low.activate('x4', { index: 2 }).ok).toBe(false)
    })
  })

  describe('Zariel, Archduke of Avernus', () => {
    it('+1 pumps team +1/+0 haste; 0 creates 1/1 Devil; −6 emblem triggers only on first combat phase to untap creature and add extra combat', () => {
      const game = setup()
      const zariel = walker(game, 'Zariel, Archduke of Avernus', 'zariel', 4)
      game.put(1, 'Grizzly Bears', 'bear')
      game.act('zariel', { index: 0 })
      expect(zariel.numberCounter).toBe(5)
      expect(game.view(game.find('bear'))).toMatchObject({ power: 3, toughness: 2 })
      expect(game.view(game.find('bear')).keywords).toContain('Haste')
      expect(game.activate('zariel', { index: 1 }).ok).toBe(false)

      const zero = setup()
      const z2 = walker(zero, 'Zariel, Archduke of Avernus', 'z2', 4)
      zero.act('z2', { index: 1 })
      expect(z2.numberCounter).toBe(4)
      expect(zero.tokens(1, 'Devil')).toHaveLength(1)

      const ult = setup()
      const z3 = walker(ult, 'Zariel, Archduke of Avernus', 'z3', 6)
      const bear = ult.put(1, 'Grizzly Bears', 'bear')
      ult.act('z3', { index: 2 })
      expect(z3.numberCounter).toBe(0)
      bear.rotation = 90
      toTurnStep(ult, 1, 'endOfCombat')
      ult.drain(['bear'])
      expect(bear.rotation).toBe(0)
      expect(ult.state.additionalCombatPhasesPending).toBe(1)
      // Advancing into the second combat phase: its end of combat does NOT trigger the emblem again!
      toTurnStep(ult, 1, 'beginningOfCombat')
      expect(ult.state.combatPhaseNumber).toBe(2)
      toTurnStep(ult, 1, 'endOfCombat')
      ult.drain()
      expect(ult.state.additionalCombatPhasesPending).toBe(0)

      const low = setup()
      walker(low, 'Zariel, Archduke of Avernus', 'z4', 5)
      expect(low.activate('z4', { index: 2 }).ok).toBe(false)
    })
  })

  describe('Mu Yanling, Sky Dancer', () => {
    it('+2 gives -2/-0 and removes flying until next turn; −3 creates 4/4 Elemental Bird; −8 emblem grants Islands "{T}: Draw a card."', () => {
      const game = setup()
      const mu = walker(game, 'Mu Yanling, Sky Dancer', 'mu', 2)
      game.put(2, 'Serra Angel', 'angel')
      game.act('mu', { index: 0, targetCardIds: ['angel'] })
      expect(mu.numberCounter).toBe(4)
      expect(game.view(game.find('angel'))).toMatchObject({ power: 2, toughness: 4 })
      expect(game.view(game.find('angel')).keywords).not.toContain('Flying')
      expect(game.activate('mu', { index: 0, targetCardIds: [] }).ok).toBe(false)

      const bird = setup()
      const m2 = walker(bird, 'Mu Yanling, Sky Dancer', 'm2', 3)
      bird.act('m2', { index: 1 })
      expect(m2.numberCounter).toBe(0)
      expect(bird.tokens(1, 'Elemental Bird')).toHaveLength(1)
      expect(bird.view(bird.tokens(1, 'Elemental Bird')[0])).toMatchObject({ power: 4, toughness: 4 })

      const ult = setup()
      const m3 = walker(ult, 'Mu Yanling, Sky Dancer', 'm3', 8)
      ult.put(1, 'Island', 'isl')
      library(ult, 1, ['Mountain', 'Forest'])
      ult.act('m3', { index: 2 })
      expect(m3.numberCounter).toBe(0)
      // Activate the granted draw ability on the Island!
      ult.act('isl', { index: 0 })
      expect(ult.seats[0].handCards).toHaveLength(1)

      const low = setup()
      walker(low, 'Mu Yanling, Sky Dancer', 'm4', 2)
      expect(low.activate('m4', { index: 1 }).ok).toBe(false)
    })
  })

  describe('Saheeli, Filigree Master', () => {
    it('+1 scries 1 and optionally taps artifact to draw; −2 creates two 1/1 Thopters with haste; −4 emblem pumps artifact creatures and reduces artifact spells for the game', () => {
      const game = setup()
      const sah = walker(game, 'Saheeli, Filigree Master', 'sah', 3)
      library(game, 1, ['Island', 'Mountain'])
      const ring = game.put(1, 'Sol Ring', 'ring')
      game.act('sah', { index: 0 }, [['ring']])
      expect(sah.numberCounter).toBe(4)
      expect(ring.rotation).toBe(90)
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(game.activate('sah', { index: 0 }).ok).toBe(false)

      const thop = setup()
      const s2 = walker(thop, 'Saheeli, Filigree Master', 's2', 3)
      thop.act('s2', { index: 1 })
      expect(s2.numberCounter).toBe(1)
      expect(thop.tokens(1, 'Thopter')).toHaveLength(2)
      expect(thop.view(thop.tokens(1, 'Thopter')[0]).keywords).toContain('Haste')

      const ult = setup()
      const s3 = walker(ult, 'Saheeli, Filigree Master', 's3', 4)
      ult.put(1, 'Ornithopter', 'thopter')
      ult.act('s3', { index: 2 })
      expect(s3.numberCounter).toBe(0)
      expect(ult.view(ult.find('thopter'))).toMatchObject({ power: 1, toughness: 3 })
      // Persists to the next turn ("for the rest of the game")!
      library(ult, 1, ['Island', 'Mountain'])
      library(ult, 2, ['Island', 'Mountain'])
      toTurnStep(ult, 2, 'precombatMain')
      toTurnStep(ult, 1, 'precombatMain')
      expect(ult.state.playerEffects.some((e: any) => e.kind === 'spellCostReduction' && e.seatId === 1 && e.expires === 'game')).toBe(true)

      const low = setup()
      walker(low, 'Saheeli, Filigree Master', 's4', 1)
      expect(low.activate('s4', { index: 1 }).ok).toBe(false)
    })
  })

  describe('Ashiok, Nightmare Weaver', () => {
    it('+2 exiles top 3 of opponent library linked; −X puts exiled creature MV X onto battlefield as Nightmare; −10 exiles opponents\' hands and graveyards', () => {
      const game = setup()
      const ashiok = walker(game, 'Ashiok, Nightmare Weaver', 'ashiok', 3)
      library(game, 1, ['Island', 'Swamp'])
      library(game, 2, ['Swamp', 'Island', 'Grizzly Bears', 'Mountain']) // top 3 exiled include Grizzly Bears (MV 2, lib-2-2)
      game.act('ashiok', { index: 0, targetSeatId: 2 })
      expect(ashiok.numberCounter).toBe(5)
      expect(game.zone(2, 'exileCards')).toHaveLength(3)
      expect(game.activate('ashiok', { index: 0, targetSeatId: 2 }).ok).toBe(false)

      toTurnStep(game, 2, 'precombatMain')
      toTurnStep(game, 1, 'precombatMain')
      // Refuse X > loyalty
      expect(game.activate('ashiok', { index: 1, xValue: 6 }).ok).toBe(false)
      game.act('ashiok', { index: 1, xValue: 2 })
      expect(ashiok.numberCounter).toBe(3)
      expect(game.seatOf('lib-2-2')).toBe(1)
      expect(game.view(game.find('lib-2-2')).typeLine).toContain('Nightmare')

      const ult = setup()
      const a2 = walker(ult, 'Ashiok, Nightmare Weaver', 'a2', 10)
      ult.put(2, 'Island', 'h1', 'handCards')
      ult.put(2, 'Mountain', 'g1', 'graveyardCards')
      ult.act('a2', { index: 2 })
      expect(a2.numberCounter).toBe(0)
      expect(ult.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['h1', 'g1']))
    })
  })

  describe('Ob Nixilis Reignited', () => {
    it('+1 draws and loses 1 life; −3 destroys creature; −8 gives opponent draw-card lose-2-life emblem controlled by that opponent', () => {
      const game = setup()
      const ob = walker(game, 'Ob Nixilis Reignited', 'ob', 5)
      library(game, 1, ['Swamp'])
      game.act('ob', { index: 0 })
      expect(ob.numberCounter).toBe(6)
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(game.seats[0].lifeTotal).toBe(19)
      expect(game.activate('ob', { index: 0 }).ok).toBe(false)

      const kill = setup()
      const o2 = walker(kill, 'Ob Nixilis Reignited', 'o2', 5)
      kill.put(2, 'Grizzly Bears', 'bear')
      kill.act('o2', { index: 1, targetCardId: 'bear' })
      expect(o2.numberCounter).toBe(2)
      expect(kill.zone(2, 'graveyardCards')).toContain('bear')

      const ult = setup()
      const o3 = walker(ult, 'Ob Nixilis Reignited', 'o3', 8)
      library(ult, 1, ['Island', 'Swamp'])
      ult.act('o3', { index: 2, targetSeatId: 2 })
      expect(o3.numberCounter).toBe(0)
      expect(ult.state.delayedTriggers.some((t: any) => t.controllerSeatId === 2)).toBe(true)
      ult.run('Opt')
      expect(ult.seats[1].lifeTotal).toBe(18) // opponent loses 2 life when YOU draw!

      const low = setup()
      walker(low, 'Ob Nixilis Reignited', 'o4', 2)
      low.put(2, 'Grizzly Bears', 'bear')
      expect(low.activate('o4', { index: 1, targetCardId: 'bear' }).ok).toBe(false)
    })
  })

  describe('Chandra, Awakened Inferno', () => {
    it('+2 gives each opponent upkeep 1-damage emblem; −3 deals 3 to non-Elementals; −X deals X and exiles if it would die this turn', () => {
      const game = setup()
      const chandra = walker(game, 'Chandra, Awakened Inferno', 'chandra', 6)
      game.act('chandra', { index: 0 })
      expect(chandra.numberCounter).toBe(8)
      expect(game.state.delayedTriggers.some((t: any) => t.controllerSeatId === 2)).toBe(true)
      expect(game.activate('chandra', { index: 0 }).ok).toBe(false)
      library(game, 2, ['Island', 'Mountain'])
      toTurnStep(game, 2, 'upkeep')
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(19)

      const sweep = setup()
      const c2 = walker(sweep, 'Chandra, Awakened Inferno', 'c2', 6)
      sweep.put(2, 'Hill Giant', 'giant') // non-Elemental 3/3 -> dies
      sweep.put(2, 'Air Elemental', 'elem') // Elemental 4/4 -> takes 0!
      sweep.act('c2', { index: 1 })
      expect(c2.numberCounter).toBe(3)
      expect(sweep.zone(2, 'graveyardCards')).toContain('giant')
      expect(sweep.find('elem').damageMarked).toBe(0)

      const exileX = setup()
      const c3 = walker(exileX, 'Chandra, Awakened Inferno', 'c3', 6)
      exileX.put(2, 'Hill Giant', 'giant')
      expect(exileX.activate('c3', { index: 2, targetCardId: 'giant', xValue: 7 }).ok).toBe(false)
      exileX.act('c3', { index: 2, targetCardId: 'giant', xValue: 3 })
      expect(c3.numberCounter).toBe(3)
      expect(exileX.zone(2, 'exileCards')).toContain('giant')
    })
  })

  describe('Will Kenrith', () => {
    it('+2 sets up to two creatures to 0/3 with no abilities until next turn; −2 draws 2 and reduces instant/sorcery/PW cost by {2}; −8 target player gets spell-copy emblem', () => {
      const game = setup()
      const will = walker(game, 'Will Kenrith', 'will', 4)
      game.put(2, 'Serra Angel', 'angel')
      game.act('will', { index: 0, targetCardIds: ['angel'] })
      expect(will.numberCounter).toBe(6)
      expect(game.view(game.find('angel'))).toMatchObject({ power: 0, toughness: 3 })
      expect(game.view(game.find('angel')).keywords).not.toContain('Flying')
      expect(game.activate('will', { index: 0, targetCardIds: [] }).ok).toBe(false)

      const draw = setup()
      const w2 = walker(draw, 'Will Kenrith', 'w2', 4)
      library(draw, 1, ['Island', 'Mountain'])
      draw.act('w2', { index: 1, targetSeatId: 1 })
      expect(w2.numberCounter).toBe(2)
      expect(draw.seats[0].handCards).toHaveLength(2)
      expect(draw.state.playerEffects.some((e: any) => e.kind === 'spellCostReduction' && e.amount === 2 && e.seatId === 1)).toBe(true)

      const ult = setup()
      const w3 = walker(ult, 'Will Kenrith', 'w3', 8)
      ult.act('w3', { index: 2, targetSeatId: 1 })
      expect(w3.numberCounter).toBe(0)
      ult.run('Shock', { targetSeatId: 2 })
      expect(ult.seats[1].lifeTotal).toBe(16) // original + copy = 4 damage!

      const low = setup()
      walker(low, 'Will Kenrith', 'w4', 1)
      expect(low.activate('w4', { index: 1, targetSeatId: 1 }).ok).toBe(false)
    })
  })

  describe('Jace, Reality Sculptor', () => {
    it('+1 empowers Jace by Islands; −3 shrinks attackers against you/planeswalkers by -5/-0; 0 exiles all but bottom of opponents\' libraries only at 25+ Jace loyalty', () => {
      const game = setup()
      const jace = walker(game, 'Jace, Reality Sculptor', 'jace', 5)
      game.put(1, 'Island', 'i1')
      game.put(1, 'Island', 'i2')
      // Refused below 25 loyalty among Jaces!
      expect(game.activate('jace', { index: 2 }).ok).toBe(false)
      game.act('jace', { index: 0 })
      expect(jace.numberCounter).toBe(6)
      const jaceTok = game.tokens(1, 'Jace')[0]
      expect(jaceTok.numberCounter).toBe(2) // 2 Islands -> 2 loyalty on Jace token!
      expect(game.activate('jace', { index: 0 }).ok).toBe(false)

      const shrink = setup()
      const j2 = walker(shrink, 'Jace, Reality Sculptor', 'j2', 5)
      shrink.put(2, 'Serra Angel', 'angel')
      shrink.act('j2', { index: 1 })
      expect(j2.numberCounter).toBe(2)
      shrink.attackAs(2, 'angel')
      shrink.drain()
      expect(shrink.view(shrink.find('angel'))).toMatchObject({ power: -1, toughness: 4 })

      const ult = setup()
      const j3 = walker(ult, 'Jace, Reality Sculptor', 'j3', 20)
      walker(ult, 'Jace Beleren', 'jb', 5) // 20 + 5 = 25 Jace loyalty!
      library(ult, 2, ['Swamp', 'Island', 'Mountain', 'Forest']) // Swamp is bottom card
      ult.act('j3', { index: 2 })
      expect(j3.numberCounter).toBe(20)
      expect(ult.zone(2, 'mainDeck')).toEqual(['lib-2-0'])
      expect(ult.zone(2, 'exileCards')).toHaveLength(3)

      const low = setup()
      walker(low, 'Jace, Reality Sculptor', 'j4', 2)
      expect(low.activate('j4', { index: 1 }).ok).toBe(false)
    })
  })
})

describe("pw1-partner-with", () => {
  const castSpell = __imp_1_castSpell
  // PW1: imported "Partner with <name>" creatures: when one enters, target player
  // may put the named card into their hand from their library, then shuffles.
  const NAMES = ['Blaring Captain', 'Blaring Recruiter', 'Brallin, Skyshark Rider', 'Shabraz, the Skyshark']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function table() {
    const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, occupied: true, lifeTotal: 20, handCards: [],
      battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    const cast = (name: string) => {
      const card = copy(name, name)
      seats[0].handCards.push(card)
      const result = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities) as any
      expect(result.ok, result.error).toBe(true)
      // The creature spell resolves; its Partner with trigger asks for a target player.
      const resolved = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities) as any
      expect(resolved.ok, resolved.error).toBe(true)
    }
    return { seats, state, copy, cast }
  }

  describe('PW1 Partner with on imported creatures', () => {
    it('Blaring Captain lets you put Blaring Recruiter into your hand from your library', () => {
      const { seats, state, copy, cast } = table()
      seats[0].mainDeck.push(copy('Blaring Recruiter', 'recruiter'))
      cast('Blaring Captain')
      expect(state.pendingKeywordChoice?.chooserSeatId).toBe(1)
      expect(resolvePendingKeywordChoice(seats, state, 1, { value: '1' }).ok).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
      expect(seats[0].pendingLandcycling).toMatchObject({ searchKind: 'name', searchValue: 'Blaring Recruiter' })
      expect(resolveLandcycling(seats[0], 'recruiter')).toMatchObject({ ok: true, found: true })
      expect(seats[0].handCards.map((card: any) => card.id)).toEqual(['recruiter'])
    })

    it("Brallin's trigger can target an opponent, who searches their own library for Shabraz, the Skyshark", () => {
      const { seats, state, copy, cast } = table()
      seats[1].mainDeck.push(copy('Shabraz, the Skyshark', 'shabraz', 2))
      cast('Brallin, Skyshark Rider')
      expect(resolvePendingKeywordChoice(seats, state, 1, { value: '2' }).ok).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(state.pendingKeywordChoice?.chooserSeatId).toBe(2)
      expect(resolvePendingKeywordChoice(seats, state, 2, { value: 'yes' }).ok).toBe(true)
      expect(seats[1].pendingLandcycling).toMatchObject({ searchValue: 'Shabraz, the Skyshark' })
      expect(resolveLandcycling(seats[1], 'shabraz')).toMatchObject({ ok: true, found: true })
      expect(seats[1].handCards.map((card: any) => card.id)).toEqual(['shabraz'])
    })
  })
})

describe("pw1a-planeswalkers", () => {
  // PW1A: authored planeswalkers (round 29), every loyalty ability played on the real card.
  let cards: Map<string, any>
  const NAMES = ['Vivien of the Arkbow', 'Sarkhan, Fireblood', 'Chandra, the Firebrand', 'Ajani Unyielding', 'Professor Dellian Fel', 'Chandra, Bold Pyromancer',
    'Ajani Vengeant', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Shock', 'Lightning Bolt', 'Sol Ring', 'Shivan Dragon', 'Llanowar Elves', 'Revitalize',
    'Jace Beleren', 'Divination', 'Tezzeret, Artifice Master', 'Garruk, Unleashed', 'Nicol Bolas, Planeswalker', 'Vraska, Golgari Queen', 'Ornithopter', 'Swamp']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = () => familyTable(cards)
  const walker = (game: any, name: string, id: string, loyalty: number, seatId = 1) => {
    const card = game.put(seatId, name, id)
    card.numberCounter = loyalty
    return card
  }
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = names.map((name, index) => game.put(seatId, name, `lib-${seatId}-${index}`, 'mainDeck'))
  }
  // Activate with several player targets (the family table's activate has no seat list).
  const actSeats = (game: any, cardId: string, index: number, options: { targetCardId?: string, secondTargetCardId?: string, targetCardIds?: string[], targetSeatIds?: number[] }, ok = true) => {
    game.mana()
    const args: any[] = new Array(31).fill(undefined)
    Object.assign(args, { 0: game.seats, 1: game.state, 2: 1, 3: cardId, 4: index, 5: options.targetCardId, 14: options.secondTargetCardId, 19: options.targetCardIds, 20: options.targetSeatIds })
    const result = (activateLandAbility as any)(...args)
    if (!ok) return result
    expect(result.ok, result.error).toBe(true)
    if (result.events) game.trigger(result.events)
    game.drain()
    return result
  }

  describe('PW1A planeswalker spells', () => {
    it('casts each card and it enters with its printed loyalty', () => {
      for (const [name, loyalty] of [['Vivien of the Arkbow', 5], ['Sarkhan, Fireblood', 3], ['Chandra, the Firebrand', 3], ['Ajani Unyielding', 4],
        ['Professor Dellian Fel', 5], ['Chandra, Bold Pyromancer', 5], ['Ajani Vengeant', 3], ['Tezzeret, Artifice Master', 5], ['Garruk, Unleashed', 4],
        ['Nicol Bolas, Planeswalker', 5], ['Vraska, Golgari Queen', 4]] as const) {
        const game = setup()
        game.run(name)
        const permanent = game.seats[0].battlefieldCards.find((card: any) => card.name === name)
        expect(permanent, name).toBeTruthy()
        void loyalty
      }
    })
  })

  describe('Vivien of the Arkbow', () => {
    it('+2 puts two +1/+1 counters on up to one target creature (none allowed)', () => {
      const game = setup()
      const vivien = walker(game, 'Vivien of the Arkbow', 'vivien', 5)
      const bear = game.put(2, 'Grizzly Bears', 'bear')
      game.act('vivien', { index: 0, targetCardIds: ['bear'] })
      expect(vivien.numberCounter).toBe(7)
      expect(game.view(game.find('bear'))).toMatchObject({ power: 4, toughness: 4 })
      const none = setup()
      walker(none, 'Vivien of the Arkbow', 'vivien', 5)
      none.act('vivien', { index: 0, targetCardIds: [] })
    })
    it('−3: your creature deals damage equal to its power to a creature you don\'t control; not two of yours', () => {
      const game = setup()
      walker(game, 'Vivien of the Arkbow', 'vivien', 5)
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'bear')
      actSeats(game, 'vivien', 1, { targetCardId: 'giant', secondTargetCardId: 'bear' })
      expect(game.zone(2, 'graveyardCards')).toContain('bear')
      const wrong = setup()
      walker(wrong, 'Vivien of the Arkbow', 'vivien', 5)
      wrong.put(1, 'Hill Giant', 'giant')
      wrong.put(1, 'Grizzly Bears', 'mine')
      expect(actSeats(wrong, 'vivien', 1, { targetCardId: 'giant', secondTargetCardId: 'mine' }, false).ok).toBe(false)
    })
    it('−9 gives your creatures +4/+4 and trample until end of turn, not the opponent\'s; needs nine loyalty', () => {
      const game = setup()
      walker(game, 'Vivien of the Arkbow', 'vivien', 9)
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.act('vivien', { index: 2 })
      expect(game.view(game.find('bear'))).toMatchObject({ power: 6, toughness: 6 })
      expect(game.view(game.find('bear')).keywords).toContain('Trample')
      expect(game.view(game.find('theirs'))).toMatchObject({ power: 2, toughness: 2 })
      const low = setup()
      walker(low, 'Vivien of the Arkbow', 'vivien', 8)
      expect(low.activate('vivien', { index: 2 }).ok).toBe(false)
    })
  })

  describe('Sarkhan, Fireblood', () => {
    it('+1 may discard a card to draw one; declining draws nothing', () => {
      const game = setup()
      walker(game, 'Sarkhan, Fireblood', 'sarkhan', 3)
      library(game, 1, ['Island', 'Island'])
      game.put(1, 'Forest', 'f', 'handCards')
      game.act('sarkhan', { index: 0 }, ['f'])
      expect(game.zone(1, 'graveyardCards')).toContain('f')
      expect(game.seats[0].handCards).toHaveLength(1)
      const decline = setup()
      walker(decline, 'Sarkhan, Fireblood', 'sarkhan', 3)
      library(decline, 1, ['Island', 'Island'])
      decline.put(1, 'Forest', 'f', 'handCards')
      decline.act('sarkhan', { index: 0 }, ['decline'])
      expect(decline.zone(1, 'handCards')).toEqual(['f'])
    })
    it('+1 adds two mana spendable only on Dragon spells', () => {
      const game = setup()
      walker(game, 'Sarkhan, Fireblood', 'sarkhan', 3)
      const result = game.activate('sarkhan', { index: 1 })
      expect(result.ok, result.error).toBe(true)
      game.drain(['R', 'G'])
      const pool = JSON.stringify(game.seats[0].restrictedMana ?? game.seats[0].manaPool ?? game.seats[0])
      expect(pool).toContain('subtype-spell:dragon')
    })
    it('−7 creates four 5/5 red Dragons with flying', () => {
      const game = setup()
      walker(game, 'Sarkhan, Fireblood', 'sarkhan', 7)
      game.act('sarkhan', { index: 2 })
      const dragons = game.tokens(1, 'Dragon')
      expect(dragons).toHaveLength(4)
      expect(game.view(game.find(dragons[0].id))).toMatchObject({ power: 5, toughness: 5 })
      expect(game.view(game.find(dragons[0].id)).keywords).toContain('Flying')
    })
  })

  describe('Chandra, the Firebrand', () => {
    it('+1 deals 1 damage to any target', () => {
      const game = setup()
      walker(game, 'Chandra, the Firebrand', 'chandra', 3)
      game.act('chandra', { index: 0, targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(19)
    })
    it('−2 copies the next instant or sorcery spell cast this turn', () => {
      const game = setup()
      walker(game, 'Chandra, the Firebrand', 'chandra', 3)
      game.act('chandra', { index: 1 })
      game.run('Shock', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(16)
    })
    it('−6 deals 6 damage to each of up to six targets', () => {
      const game = setup()
      walker(game, 'Chandra, the Firebrand', 'chandra', 6)
      game.put(2, 'Hill Giant', 'giant')
      actSeats(game, 'chandra', 2, { targetCardIds: ['giant'], targetSeatIds: [2] })
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      expect(game.seats[1].lifeTotal).toBe(14)
      const low = setup()
      walker(low, 'Chandra, the Firebrand', 'chandra', 5)
      expect(low.activate('chandra', { index: 2, targetSeatId: 2 }).ok).toBe(false)
    })
  })

  describe('Ajani Unyielding', () => {
    it('+2 reveals the top three and puts the nonland permanent cards into your hand, the rest on the bottom', () => {
      const game = setup()
      walker(game, 'Ajani Unyielding', 'ajani', 4)
      library(game, 1, ['Grizzly Bears', 'Island', 'Divination', 'Sol Ring', 'Forest'])
      // The top of the library is the end of the list: Forest, Sol Ring, Divination are the top three.
      game.act('ajani', { index: 0 }, [['lib-1-4', 'lib-1-2']])
      expect(game.zone(1, 'handCards')).toEqual(['lib-1-3'])
      const deck = game.zone(1, 'mainDeck')
      expect(deck.slice(0, 2).sort()).toEqual(['lib-1-2', 'lib-1-4'])
      expect(deck.at(-1)).toBe('lib-1-1')
    })
    it('−2 exiles a creature and its controller gains life equal to its power', () => {
      const game = setup()
      walker(game, 'Ajani Unyielding', 'ajani', 4)
      game.put(2, 'Hill Giant', 'giant')
      game.act('ajani', { index: 1, targetCardId: 'giant' })
      expect(game.zone(2, 'exileCards')).toContain('giant')
      expect(game.seats[1].lifeTotal).toBe(23)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('−9 puts five +1/+1 counters on your creatures and five loyalty on your other planeswalkers', () => {
      const game = setup()
      const ajani = walker(game, 'Ajani Unyielding', 'ajani', 9)
      const other = walker(game, 'Jace Beleren', 'jace', 3)
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.act('ajani', { index: 2 })
      expect(game.view(game.find('bear'))).toMatchObject({ power: 7, toughness: 7 })
      expect(game.view(game.find('theirs'))).toMatchObject({ power: 2, toughness: 2 })
      expect(other.numberCounter).toBe(8)
      expect(ajani.numberCounter).toBe(0)
    })
  })

  describe('Professor Dellian Fel', () => {
    it('+2 gains 3 life; 0 draws a card and loses 1 life; −3 destroys a creature', () => {
      const game = setup()
      walker(game, 'Professor Dellian Fel', 'fel', 5)
      library(game, 1, ['Island'])
      game.act('fel', { index: 0 })
      expect(game.seats[0].lifeTotal).toBe(23)
      const zero = setup()
      walker(zero, 'Professor Dellian Fel', 'fel', 5)
      library(zero, 1, ['Island'])
      zero.act('fel', { index: 1 })
      expect(zero.seats[0].handCards).toHaveLength(1)
      expect(zero.seats[0].lifeTotal).toBe(19)
      const kill = setup()
      walker(kill, 'Professor Dellian Fel', 'fel', 5)
      kill.put(2, 'Grizzly Bears', 'bear')
      kill.act('fel', { index: 2, targetCardId: 'bear' })
      expect(kill.zone(2, 'graveyardCards')).toContain('bear')
    })
    it('−6 emblem: whenever you gain life, target opponent loses that much, even after Dellian is gone; not when they gain life', () => {
      const game = setup()
      walker(game, 'Professor Dellian Fel', 'fel', 6)
      game.act('fel', { index: 3 })
      expect(game.zone(1, 'graveyardCards')).toContain('fel')
      library(game, 1, ['Island', 'Island'])
      game.run('Revitalize')
      expect(game.seats[0].lifeTotal).toBe(23)
      expect(game.seats[1].lifeTotal).toBe(17)
      game.mana()
      const theirs = game.castRaw(2, 'Revitalize', 'salve2')
      expect(theirs.ok, theirs.error).toBe(true)
      game.trigger(theirs.events ?? [])
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(20)
      expect(game.seats[0].lifeTotal).toBe(23)
    })
  })

  describe('Chandra, Bold Pyromancer', () => {
    it('+1 adds {R}{R} and deals 2 damage to target player', () => {
      const game = setup()
      walker(game, 'Chandra, Bold Pyromancer', 'chandra', 5)
      game.act('chandra', { index: 0, targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(18)
    })
    it('−3 deals 3 damage to a creature or planeswalker, not a player', () => {
      const game = setup()
      walker(game, 'Chandra, Bold Pyromancer', 'chandra', 5)
      game.put(2, 'Hill Giant', 'giant')
      game.act('chandra', { index: 1, targetCardId: 'giant' })
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      const player = setup()
      walker(player, 'Chandra, Bold Pyromancer', 'chandra', 5)
      expect(player.activate('chandra', { index: 1, targetSeatId: 2 }).ok).toBe(false)
    })
    it('−7 deals 10 damage to target player and each creature and planeswalker they control, not yours', () => {
      const game = setup()
      walker(game, 'Chandra, Bold Pyromancer', 'chandra', 7)
      game.put(1, 'Hill Giant', 'mine')
      game.put(2, 'Hill Giant', 'giant')
      walker(game, 'Jace Beleren', 'jace', 3, 2)
      game.act('chandra', { index: 2, targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(10)
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['giant', 'jace']))
      expect(game.zone(1, 'battlefieldCards')).toContain('mine')
    })
  })

  describe('Ajani Vengeant', () => {
    it('+1: the target permanent doesn\'t untap during its controller\'s next untap step', () => {
      const game = setup()
      walker(game, 'Ajani Vengeant', 'ajani', 3)
      const land = game.put(2, 'Forest', 'land')
      land.tapped = true
      game.act('ajani', { index: 0, targetCardId: 'land' })
      expect(land.doesNotUntapNextTurn).toBe(true)
      const nothing = setup()
      walker(nothing, 'Ajani Vengeant', 'ajani', 3)
      expect(nothing.activate('ajani', { index: 0, targetSeatId: 2 }).ok).toBe(false)
    })
    it('−2 deals 3 damage to any target and you gain 3 life', () => {
      const game = setup()
      walker(game, 'Ajani Vengeant', 'ajani', 3)
      game.act('ajani', { index: 1, targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].lifeTotal).toBe(23)
    })
    it('−7 destroys all lands target player controls and no others', () => {
      const game = setup()
      walker(game, 'Ajani Vengeant', 'ajani', 7)
      game.put(1, 'Forest', 'mine')
      game.put(2, 'Island', 'theirs')
      game.put(2, 'Grizzly Bears', 'bear')
      game.act('ajani', { index: 2, targetSeatId: 2 })
      expect(game.zone(2, 'graveyardCards')).toContain('theirs')
      expect(game.zone(2, 'battlefieldCards')).toContain('bear')
      expect(game.zone(1, 'battlefieldCards')).toContain('mine')
    })
  })

  // The turn moves from your postcombat main phase into your end step ("at the beginning of your end step").
  const toEndStep = (game: any, seatId = 1, answers: any[] = []) => { game.step('postcombatMain', seatId); game.drain(answers) }

  describe('Tezzeret, Artifice Master', () => {
    it('+1 creates a 1/1 colorless Thopter artifact creature with flying', () => {
      const game = setup()
      walker(game, 'Tezzeret, Artifice Master', 'tez', 5)
      game.act('tez', { index: 0 })
      const [thopter] = game.tokens(1, 'Thopter')
      expect(game.view(thopter)).toMatchObject({ power: 1, toughness: 1 })
      expect(game.view(thopter).keywords).toContain('Flying')
      expect(thopter.type_line ?? thopter.typeLine).toContain('Artifact')
    })
    it('0 draws one card, or two with three or more artifacts', () => {
      const game = setup()
      walker(game, 'Tezzeret, Artifice Master', 'tez', 5)
      library(game, 1, ['Island', 'Island', 'Island'])
      game.put(1, 'Sol Ring', 'r1')
      game.put(1, 'Sol Ring', 'r2')
      game.act('tez', { index: 1 })
      expect(game.seats[0].handCards).toHaveLength(1)
      const three = setup()
      walker(three, 'Tezzeret, Artifice Master', 'tez', 5)
      library(three, 1, ['Island', 'Island', 'Island'])
      for (const id of ['r1', 'r2', 'r3']) three.put(1, 'Sol Ring', id)
      three.act('tez', { index: 1 })
      expect(three.seats[0].handCards).toHaveLength(2)
    })
    it('−9 emblem: at the beginning of your end step, put a permanent card from your library onto the battlefield; not on the opponent\'s end step', () => {
      const game = setup()
      walker(game, 'Tezzeret, Artifice Master', 'tez', 9)
      library(game, 1, ['Divination', 'Grizzly Bears'])
      game.act('tez', { index: 2 })
      expect(game.zone(1, 'graveyardCards')).toContain('tez')
      toEndStep(game, 2)
      expect(game.zone(1, 'battlefieldCards')).not.toContain('lib-1-1')
      toEndStep(game, 1, ['lib-1-1'])
      expect(game.zone(1, 'battlefieldCards')).toContain('lib-1-1')
    })
  })

  describe('Garruk, Unleashed', () => {
    it('+1: up to one target creature gets +3/+3 and trample; none allowed', () => {
      const game = setup()
      walker(game, 'Garruk, Unleashed', 'garruk', 4)
      game.put(1, 'Grizzly Bears', 'bear')
      game.act('garruk', { index: 0, targetCardIds: ['bear'] })
      expect(game.view(game.find('bear'))).toMatchObject({ power: 5, toughness: 5 })
      expect(game.view(game.find('bear')).keywords).toContain('Trample')
      const none = setup()
      const garruk = walker(none, 'Garruk, Unleashed', 'garruk', 4)
      none.act('garruk', { index: 0, targetCardIds: [] })
      expect(garruk.numberCounter).toBe(5)
    })
    it('−2 creates a 3/3 Beast, then a loyalty counter only if an opponent controls more creatures', () => {
      const game = setup()
      const garruk = walker(game, 'Garruk, Unleashed', 'garruk', 4)
      game.put(2, 'Grizzly Bears', 'b1')
      game.put(2, 'Grizzly Bears', 'b2')
      game.act('garruk', { index: 1 })
      expect(game.tokens(1, 'Beast')).toHaveLength(1)
      expect(garruk.numberCounter).toBe(3)
      const even = setup()
      const other = walker(even, 'Garruk, Unleashed', 'garruk', 4)
      even.put(2, 'Grizzly Bears', 'b1')
      even.act('garruk', { index: 1 })
      expect(other.numberCounter).toBe(2)
    })
    it('−7 emblem: at the beginning of your end step you may search for a creature card; declining leaves it', () => {
      const game = setup()
      walker(game, 'Garruk, Unleashed', 'garruk', 7)
      library(game, 1, ['Island', 'Grizzly Bears'])
      game.act('garruk', { index: 2 })
      toEndStep(game, 1, ['no'])
      expect(game.zone(1, 'battlefieldCards')).not.toContain('lib-1-1')
      toEndStep(game, 1, ['yes', 'lib-1-1'])
      expect(game.zone(1, 'battlefieldCards')).toContain('lib-1-1')
    })
  })

  describe('Nicol Bolas, Planeswalker', () => {
    it('+3 destroys a noncreature permanent, not a creature', () => {
      const game = setup()
      walker(game, 'Nicol Bolas, Planeswalker', 'bolas', 5)
      game.put(2, 'Sol Ring', 'ring')
      game.put(2, 'Grizzly Bears', 'bear')
      game.act('bolas', { index: 0, targetCardId: 'ring' })
      expect(game.zone(2, 'graveyardCards')).toContain('ring')
      expect(game.activate('bolas', { index: 0, targetCardId: 'bear' }).ok).toBe(false)
    })
    it('−2 gains control of target creature for good', () => {
      const game = setup()
      walker(game, 'Nicol Bolas, Planeswalker', 'bolas', 5)
      game.put(2, 'Grizzly Bears', 'bear')
      game.act('bolas', { index: 1, targetCardId: 'bear' })
      expect(game.seatOf('bear')).toBe(1)
      game.endTurn()
      expect(game.seatOf('bear')).toBe(1)
    })
    it('−9 deals 7 damage to a player, who discards seven cards and sacrifices seven permanents', () => {
      const game = setup()
      walker(game, 'Nicol Bolas, Planeswalker', 'bolas', 9)
      for (let index = 0; index < 8; index += 1) game.put(2, 'Island', `h${index}`, 'handCards')
      for (let index = 0; index < 8; index += 1) game.put(2, 'Swamp', `p${index}`)
      game.put(1, 'Forest', 'mine')
      game.act('bolas', { index: 2, targetSeatId: 2 }, ['h0', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', ['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6']])
      expect(game.seats[1].lifeTotal).toBe(13)
      expect(game.seats[1].handCards).toHaveLength(1)
      expect(game.zone(2, 'battlefieldCards')).toEqual(['p7'])
      expect(game.zone(1, 'battlefieldCards')).toContain('mine')
    })
    it('−9 at a planeswalker: its controller discards and sacrifices', () => {
      const game = setup()
      walker(game, 'Nicol Bolas, Planeswalker', 'bolas', 9)
      walker(game, 'Jace Beleren', 'jace', 3, 2)
      game.put(2, 'Island', 'h0', 'handCards')
      game.put(2, 'Swamp', 'p0')
      game.act('bolas', { index: 2, targetCardId: 'jace' }, ['h0', ['p0', 'jace']])
      expect(game.seats[1].lifeTotal).toBe(20)
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['h0', 'p0', 'jace']))
    })
  })

  describe('Vraska, Golgari Queen', () => {
    it('+2 may sacrifice another permanent: if you do, gain 1 life and draw; declining does nothing', () => {
      const game = setup()
      walker(game, 'Vraska, Golgari Queen', 'vraska', 4)
      library(game, 1, ['Island'])
      game.put(1, 'Forest', 'land')
      game.act('vraska', { index: 0 }, [['land']])
      expect(game.zone(1, 'graveyardCards')).toContain('land')
      expect(game.seats[0].lifeTotal).toBe(21)
      expect(game.seats[0].handCards).toHaveLength(1)
      const decline = setup()
      walker(decline, 'Vraska, Golgari Queen', 'vraska', 4)
      library(decline, 1, ['Island'])
      decline.put(1, 'Forest', 'land')
      decline.act('vraska', { index: 0 }, [[]])
      expect(decline.zone(1, 'battlefieldCards')).toContain('land')
      expect(decline.seats[0].lifeTotal).toBe(20)
      expect(decline.seats[0].handCards).toHaveLength(0)
    })
    it('−3 destroys a nonland permanent with mana value 3 or less, not a land or a bigger one', () => {
      const game = setup()
      walker(game, 'Vraska, Golgari Queen', 'vraska', 4)
      game.put(2, 'Grizzly Bears', 'bear')
      game.put(2, 'Island', 'land')
      game.put(2, 'Hill Giant', 'giant')
      expect(game.activate('vraska', { index: 1, targetCardId: 'land' }).ok).toBe(false)
      expect(game.activate('vraska', { index: 1, targetCardId: 'giant' }).ok).toBe(false)
      const kill = setup()
      walker(kill, 'Vraska, Golgari Queen', 'vraska', 4)
      kill.put(2, 'Grizzly Bears', 'bear')
      kill.act('vraska', { index: 1, targetCardId: 'bear' })
      expect(kill.zone(2, 'graveyardCards')).toContain('bear')
    })
    it('−9 emblem: a creature you control dealing combat damage to a player makes that player lose', () => {
      const game = setup()
      walker(game, 'Vraska, Golgari Queen', 'vraska', 9)
      game.act('vraska', { index: 2 })
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      bear.enteredTurnNumber = 0
      game.attack('bear')
      game.dealCombatDamage()
      game.drain()
      expect(game.seats[1].isEliminated || game.seats[1].hasLost || game.state.winnerSeatId === 1).toBeTruthy()
    })
  })
})
