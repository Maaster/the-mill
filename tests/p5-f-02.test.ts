// Consolidated test suite (5 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardLandRulesDefinitions, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { resolveCombatDamage } from '../server/combat-rules.mjs'
import { activateKeywordAbility as __imp_1_activateKeywordAbility } from '../server/rules-casting.mjs'
import { activateKeywordAbility as __imp_0_activateKeywordAbility, activateLandAbility, castSpell } from '../server/rules-engine.mjs'
import { playBasicLand } from '../server/rules-mana.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { resolveInspection } from '../server/table/library-actions.mjs'
import { table as makeTable } from './support/c3-table'
import { kill } from './support/table-helpers'
import { advance, attack, block, dealCombatDamage, finishBlocks, settleToEndOfCombat, toBlockers } from './support/combat-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { twoFacedTable as table } from './support/table-helpers'
import { roomTable, siegeTable } from './support/tf3-table'

describe("f1e-transform", () => {
  const activateKeywordAbility = __imp_0_activateKeywordAbility
  const NAMES = [
    'Etali, Primal Conqueror // Etali, Primal Sickness',
    'Rona, Herald of Invasion // Rona, Tolarian Obliterator',
    'Kefka, Court Mage // Kefka, Ruler of Ruin',
    'Miles Morales // Ultimate Spider-Man',
    'Voldaren Pariah // Abolisher of Bloodlines',
    'Aang, at the Crossroads // Aang, Destined Savior',
    'Elbrus, the Binding Blade // Withengar Unbound',
    'Runo Stromkirk // Krothuss, Lord of the Deep',
    "Katilda, Dawnhart Martyr // Katilda's Rising Dawn",
    'Heirloom Mirror // Inherited Fiend',
    'Path of Mettle // Metzali, Tower of Triumph',
    'Grizzly Bears', 'Forest', 'Island', 'Mountain', 'Plains', 'Swamp', 'Sol Ring',
    'Lightning Bolt', 'Shock', 'Llanowar Elves', 'Serra Angel', 'Raging Goblin',
    'Stormtide Leviathan', 'Isamaru, Hound of Konda', 'Giant Spider',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function table() {
    const game: any = makeTable(cards)
    const seat = (id: number) => game.seats[id - 1]
    const zone = (id: number, z: string) => seat(id)[z].map((c: any) => c.id)
    const card = (id: string) => game.seats.flatMap((s: any) => [...s.battlefieldCards, ...s.handCards, ...s.graveyardCards, ...s.exileCards, ...s.mainDeck]).find((c: any) => c.id === id)
    const drain = (answers: string[] = []) => {
      const queue = [...answers]
      for (let guard = 0; guard < 80; guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (choice) {
          const next = queue.shift()
          if (choice.decision?.type === 'castOffer') {
            if (next && next !== 'decline') {
              const spell = card(next)
              const free: any = castSpell(game.seats, game.state, choice.chooserSeatId, next, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
              expect(free.ok, free.error).toBe(true)
              if (free.events?.length) game.trigger(free.events)
            } else {
              const ans = game.answer(choice.chooserSeatId, { value: 'decline' })
              if (ans?.events?.length) game.trigger(ans.events)
            }
            continue
          }
          const options = (choice.decision?.options ?? choice.options ?? []).map((o: any) => String(o.value ?? o.id ?? o.cardId))
          const ans = choice.decision?.type === 'chooseObjects'
            ? game.answer(choice.chooserSeatId, { values: next === undefined ? options.slice(0, 1) : next === '' ? [] : next.split(',') })
            : game.answer(choice.chooserSeatId, { value: next ?? options[0] ?? 'yes' })
          if (ans?.events?.length) game.trigger(ans.events)
          continue
        }
        if (!game.state.stack.length) break
        game.resolve()
      }
      const sba: any = performStateBasedActions(game.seats, game.state)
      game.trigger(sba?.events ?? [])
      if (game.state.stack.length || game.state.pendingKeywordChoice) drain(queue)
    }
    const disturb = (name: string, id: string, targets: any = {}, seatId = 1) => {
      const c = game.put(seatId, name, id, 'graveyardCards')
      game.state.prioritySeatId = seatId
      const res: any = castSpell(game.seats, game.state, seatId, id, getCardSpellDefinition(c), targets, getBattlefieldTriggeredAbilities, { sourceZone: 'disturb' })
      expect(res.ok, res.error).toBe(true)
      if (res.events?.length) game.trigger(res.events)
      return res
    }
    const cast = (seatId: number, name: string, id: string, targets: any = {}, choices?: any) => {
      const res = game.cast(seatId, name, id, targets, choices)
      expect(res.ok, res.error).toBe(true)
      if (res.events?.length) game.trigger(res.events)
      return res
    }
    const ready = (id: string) => {
      card(id).enteredTurnNumber = 0
      card(id).rotation = 0
      game.state.cardsEnteredOrChangedControlThisTurn = (game.state.cardsEnteredOrChangedControlThisTurn ?? []).filter((c: string) => c !== id)
    }
    return { ...game, seat, zone, card, drain, cast, disturb, ready }
  }

  describe('F1E: 11 two-faced transform and disturb cards', () => {
    it('Etali, Primal Conqueror // Etali, Primal Sickness: exiles until nonland for free cast, transforms, deals poison', () => {
      const game = table()
      game.seat(1).mainDeck = []
      game.seat(2).mainDeck = []
      game.put(1, 'Grizzly Bears', 'bears', 'mainDeck')
      game.put(1, 'Forest', 'f1', 'mainDeck')
      game.put(2, 'Sol Ring', 'ring', 'mainDeck')
      game.put(2, 'Island', 'i1', 'mainDeck')

      game.cast(1, 'Etali, Primal Conqueror // Etali, Primal Sickness', 'etali')
      game.drain(['ring', 'decline'])
      expect(game.zone(1, 'battlefieldCards')).toContain('etali')
      expect(game.zone(1, 'battlefieldCards')).toContain('ring')
      expect(game.zone(1, 'exileCards')).toContain('bears')

      // Transform paying {9}{G/P} with life (2 life + 9 generic)
      const tr = game.activate('etali', { index: 0, hybrid: ['life'] })
      expect(tr.ok, tr.error).toBe(true)
      game.drain()
      expect(game.card('etali').isTransformed).toBe(true)
      expect(game.seat(1).lifeTotal).toBe(18)

      // Back: combat damage gives 11 poison counters (and lethal poison eliminates seat 2)
      game.ready('etali')
      attack(game, 'etali')
      finishBlocks(game)
      dealCombatDamage(game)
      game.drain()
      expect(game.seat(2).poisonCounters).toBe(11)
      expect(game.seat(2).isEliminated).toBe(true)
    })

    it('Rona, Herald of Invasion // Rona, Tolarian Obliterator: loots, untaps on legendary cast, back exiles random hand card', () => {
      const game = table()
      game.put(1, 'Rona, Herald of Invasion // Rona, Tolarian Obliterator', 'rona')
      game.ready('rona')
      game.put(1, 'Forest', 'draw1', 'mainDeck')
      game.put(1, 'Island', 'inHand', 'handCards')
      const loot = game.activate('rona', { index: 0 })
      expect(loot.ok, loot.error).toBe(true)
      game.drain(['inHand'])
      expect(game.card('rona').rotation).toBe(90)
      expect(game.zone(1, 'handCards')).toContain('draw1')

      // Cast legendary spell -> untaps Rona
      game.cast(1, 'Isamaru, Hound of Konda', 'isa')
      game.drain()
      expect(game.card('rona').rotation).toBe(0)

      // Transform paying {5}{B}
      const tr = game.activate('rona', { index: 1, hybrid: ['black'] })
      expect(tr.ok, tr.error).toBe(true)
      game.drain()
      expect(game.card('rona').isTransformed).toBe(true)

      // Back: damaged by opponent's Shock -> exiles opponent's sole hand card (land -> put on battlefield under our control)
      game.put(2, 'Forest', 'oppLand', 'handCards')
      game.cast(2, 'Shock', 'shock', { targetCardId: 'rona' })
      game.drain(['yes'])
      expect(game.zone(1, 'battlefieldCards')).toContain('oppLand')

      // Damaged again when opponent holds nonland -> cast free
      game.put(2, 'Grizzly Bears', 'oppBear', 'handCards')
      game.cast(2, 'Shock', 'shock2', { targetCardId: 'rona' })
      game.drain(['oppBear'])
      expect(game.zone(1, 'battlefieldCards')).toContain('oppBear')
    })

    it('Kefka, Court Mage // Kefka, Ruler of Ruin: discards for distinct card types, transforms, draws on opp life loss your turn only', () => {
      const game = table()
      game.put(1, 'Forest', 'p1Land', 'handCards')
      game.put(2, 'Grizzly Bears', 'p2Bear', 'handCards')
      game.cast(1, 'Kefka, Court Mage // Kefka, Ruler of Ruin', 'kefka')
      game.drain(['p1Land', 'p2Bear'])
      expect(game.zone(1, 'handCards')).toHaveLength(2)

      // {8}: each opponent sacrifices a permanent, transform Kefka
      game.put(2, 'Grizzly Bears', 'oppSac')
      const tr = game.activate('kefka', { index: 0 })
      expect(tr.ok, tr.error).toBe(true)
      game.drain(['oppSac'])
      expect(game.zone(2, 'graveyardCards')).toContain('oppSac')
      expect(game.card('kefka').isTransformed).toBe(true)

      // Back: opponent loses 2 life on your turn -> draw 2
      const handBefore = game.zone(1, 'handCards').length
      game.cast(1, 'Shock', 's1', { targetSeatId: 2 })
      game.drain()
      expect(game.zone(1, 'handCards')).toHaveLength(handBefore + 2)

      // Opponent's turn: opponent loses life -> does NOT trigger
      game.state.activeSeatId = 2
      const handBeforeOppTurn = game.zone(1, 'handCards').length
      game.cast(1, 'Shock', 's2', { targetSeatId: 2 })
      game.drain()
      expect(game.zone(1, 'handCards')).toHaveLength(handBeforeOppTurn)
    })

    it('Miles Morales // Ultimate Spider-Man: ETB +1/+1 counters, transforms, camouflage, attack doubles counters on Spiders & Legendaries', () => {
      const game = table()
      game.put(1, 'Giant Spider', 'spider')
      game.put(1, 'Grizzly Bears', 'bear')
      game.cast(1, 'Miles Morales // Ultimate Spider-Man', 'miles')
      game.drain(['spider,bear'])
      expect(game.card('spider').plusOneCounters).toBe(1)
      expect(game.card('bear').plusOneCounters).toBe(1)

      // Transform
      const tr = game.activate('miles', { index: 0 })
      expect(tr.ok, tr.error).toBe(true)
      game.drain()
      expect(game.card('miles').isTransformed).toBe(true)

      // Back: Camouflage {2} -> +1/+1 counter, hexproof, colorless
      const camo = game.activate('miles', { index: 0 })
      expect(camo.ok, camo.error).toBe(true)
      game.drain()
      expect(game.card('miles').plusOneCounters).toBe(1)
      const chars = game.view(game.card('miles'))
      expect(chars.keywords).toContain('Hexproof')
      expect(chars.colors).toEqual([])

      // Attack -> doubles counters on Spider & Legendary (Miles & Spider), NOT Grizzly Bears
      game.ready('miles')
      attack(game, 'miles')
      game.drain()
      expect(game.card('miles').plusOneCounters).toBe(2)
      expect(game.card('spider').plusOneCounters).toBe(2)
      expect(game.card('bear').plusOneCounters).toBe(1)
    })

    it('Voldaren Pariah // Abolisher of Bloodlines: madness defined, sacrifices 3 other creatures to transform, opponent sacs 3', () => {
      const game = table()
      game.put(1, 'Voldaren Pariah // Abolisher of Bloodlines', 'pariah')
      expect(getCardSpellDefinition(game.card('pariah'))?.madnessCost).toEqual({ black: 3 })
      game.put(1, 'Grizzly Bears', 'c1')
      game.put(1, 'Grizzly Bears', 'c2')
      game.put(1, 'Grizzly Bears', 'c3')
      game.put(2, 'Grizzly Bears', 'o1')
      game.put(2, 'Grizzly Bears', 'o2')
      game.put(2, 'Grizzly Bears', 'o3')
      game.put(2, 'Grizzly Bears', 'o4')

      const tr = game.activate('pariah', { index: 0, costPayments: [{ cardIds: ['c1', 'c2', 'c3'] }] })
      expect(tr.ok, tr.error).toBe(true)
      game.drain(['2', 'o1,o2,o3'])
      expect(game.card('pariah').isTransformed).toBe(true)
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['c1', 'c2', 'c3']))
      expect(game.zone(2, 'battlefieldCards')).toEqual(['o4'])
    })

    it('Aang, at the Crossroads // Aang, Destined Savior: ETB digs top 5 for MV<=4 creature, transforms next upkeep on LTB, back earthbends + vigilance', () => {
      const game = table()
      game.seat(1).mainDeck = []
      game.put(1, 'Forest', 'l1', 'mainDeck')
      game.put(1, 'Forest', 'l2', 'mainDeck')
      game.put(1, 'Stormtide Leviathan', 'big', 'mainDeck')
      game.put(1, 'Grizzly Bears', 'bears', 'mainDeck')
      game.put(1, 'Island', 'l3', 'mainDeck')
      game.cast(1, 'Aang, at the Crossroads // Aang, Destined Savior', 'aang')
      game.drain(['bears'])
      expect(game.zone(1, 'battlefieldCards')).toContain('bears')

      // Another creature you control dies -> schedules transform at next upkeep
      game.cast(2, 'Lightning Bolt', 'bolt', { targetCardId: 'bears' })
      game.drain()
      expect(game.card('aang').isTransformed).toBeFalsy()

      // Advance to next upkeep -> Aang transforms
      game.state.activeSeatId = 1
      advance(game, 'untap', 1)
      game.drain()
      expect(game.card('aang').isTransformed).toBe(true)

      // Back: beginning of combat earthbends 2 on a land -> 0/0 land creature with 2 +1/+1 counters & Vigilance from Aang
      game.put(1, 'Forest', 'myLand')
      advance(game, 'precombatMain', 1)
      game.drain(['myLand'])
      expect(game.card('myLand').plusOneCounters).toBe(2)
      const landChars = game.view(game.card('myLand'))
      expect(landChars.typeLine).toMatch(/Creature/)
      expect(landChars.keywords).toContain('Vigilance')
    })

    it('Elbrus, the Binding Blade // Withengar Unbound: equips +1/+0, unattaches & transforms on combat damage, back gets 13 counters when player loses', () => {
      const game = table()
      game.put(1, 'Elbrus, the Binding Blade // Withengar Unbound', 'elbrus')
      game.put(1, 'Grizzly Bears', 'bears')
      game.ready('bears')
      const eq: any = activateKeywordAbility(game.seats, game.state, 1, 'elbrus', 'equip', 'bears')
      expect(eq.ok, eq.error).toBe(true)
      game.drain()
      expect(game.view(game.card('bears')).power).toBe(3)

      // Combat damage -> unattaches and transforms Elbrus
      attack(game, 'bears')
      finishBlocks(game)
      settleToEndOfCombat(game)
      game.drain()
      expect(game.card('elbrus').attachedToCardId).toBeUndefined()
      expect(game.card('elbrus').isTransformed).toBe(true)

      // Back: player loses game -> +13 +1/+1 counters
      game.trigger([{ type: 'player-lost', seatId: 2 }])
      game.drain()
      expect(game.card('elbrus').plusOneCounters).toBe(13)
    })

    it('Runo Stromkirk // Krothuss, Lord of the Deep: ETB puts GY creature on top, upkeep reveals MV>=6 to transform, back makes 2 copies of Leviathan', () => {
      const game = table()
      game.put(1, 'Stormtide Leviathan', 'levi', 'graveyardCards')
      game.cast(1, 'Runo Stromkirk // Krothuss, Lord of the Deep', 'runo')
      game.drain(['levi'])
      expect(game.seat(1).mainDeck.at(-1)?.id).toBe('levi')

      // Upkeep: reveal Stormtide Leviathan (MV 8 >= 6) -> transforms Runo
      advance(game, 'untap', 1)
      game.drain(['yes'])
      expect(game.card('runo').isTransformed).toBe(true)

      // Back: Krothuss attacks alongside a Leviathan -> creates 2 tapped & attacking copies
      game.put(1, 'Stormtide Leviathan', 'atkLevi')
      game.ready('runo')
      game.ready('atkLevi')
      attack(game, 'runo', 'atkLevi')
      game.drain(['atkLevi'])
      const copies = game.seat(1).battlefieldCards.filter((c: any) => c.isToken && c.name === 'Stormtide Leviathan')
      expect(copies).toHaveLength(2)
      expect(copies.every((c: any) => c.rotation === 90)).toBe(true)
    })

    it("Katilda, Dawnhart Martyr // Katilda's Rising Dawn: front CDA P/T, disturb casts transformed Aura back, exiles instead of GY", () => {
      const game = table()
      game.put(1, "Katilda, Dawnhart Martyr // Katilda's Rising Dawn", 'katilda')
      game.put(1, 'Path of Mettle // Metzali, Tower of Triumph', 'ench')
      const frontChars = game.view(game.card('katilda'))
      expect(frontChars.power).toBe(2)
      expect(frontChars.toughness).toBe(2)
      expect(frontChars.keywords).toContain('Protection from Vampires')

      // Cast Disturb from graveyard transformed onto Grizzly Bears
      const game2 = table()
      game2.put(1, 'Path of Mettle // Metzali, Tower of Triumph', 'ench')
      game2.put(1, 'Grizzly Bears', 'bears')
      game2.disturb("Katilda, Dawnhart Martyr // Katilda's Rising Dawn", 'katilda', { targetCardId: 'bears' })
      game2.drain()
      expect(game2.card('katilda').isTransformed).toBe(true)
      expect(game2.card('katilda').attachedToCardId).toBe('bears')
      const bearChars = game2.view(game2.card('bears'))
      expect(bearChars.power).toBe(4)
      expect(bearChars.toughness).toBe(4)
      expect(bearChars.keywords).toEqual(expect.arrayContaining(['Flying', 'Lifelink', 'Protection from Vampires']))

      // When enchanted creature dies, Katilda's Rising Dawn goes to exile instead of graveyard
      game2.cast(2, 'Lightning Bolt', 'b1', { targetCardId: 'bears' })
      game2.drain()
      game2.cast(2, 'Shock', 'b2', { targetCardId: 'bears' })
      game2.drain()
      expect(game2.zone(1, 'exileCards')).toContain('katilda')
    })

    it('Heirloom Mirror // Inherited Fiend: 3 ritual counters transforms, back exiles GY creature for +1/+1 counter', () => {
      const game = table()
      game.put(1, 'Heirloom Mirror // Inherited Fiend', 'mirror')
      for (let i = 0; i < 6; i += 1) game.put(1, 'Forest', `deck${i}`, 'mainDeck')
      game.put(1, 'Island', 'h1', 'handCards')
      game.put(1, 'Island', 'h2', 'handCards')
      game.put(1, 'Island', 'h3', 'handCards')

      for (const h of ['h1', 'h2', 'h3']) {
        game.card('mirror').rotation = 0
        const res = game.activate('mirror', { index: 0, discardCard: h })
        expect(res.ok, res.error).toBe(true)
        game.drain()
      }
      expect(game.card('mirror').isTransformed).toBe(true)
      expect(game.card('mirror').counters?.ritual ?? 0).toBe(0)

      // Back: {2}{B} exiles creature from graveyard and puts +1/+1 counter
      game.put(2, 'Grizzly Bears', 'gyBear', 'graveyardCards')
      const ex = game.activate('mirror', { index: 0, targetCardId: 'gyBear' })
      expect(ex.ok, ex.error).toBe(true)
      game.drain()
      expect(game.zone(2, 'exileCards')).toContain('gyBear')
      expect(game.card('mirror').plusOneCounters).toBe(1)
    })

    it('Path of Mettle // Metzali, Tower of Triumph: ETB pings non-keyword creatures, transforms on 2 keyword attackers, back pings & destroys random attacker', () => {
      const game = table()
      game.put(1, 'Serra Angel', 'angel')
      game.put(1, 'Raging Goblin', 'goblin')
      game.put(2, 'Llanowar Elves', 'elf')
      game.cast(1, 'Path of Mettle // Metzali, Tower of Triumph', 'mettle')
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('elf')
      expect(game.zone(1, 'battlefieldCards')).toContain('goblin')

      // Attack with 2 creatures with vigilance/haste -> transforms Path of Mettle
      game.ready('angel')
      game.ready('goblin')
      attack(game, 'angel', 'goblin')
      game.drain()
      expect(game.card('mettle').isTransformed).toBe(true)

      // Back: {T}: Add any color
      const redBefore = game.seat(1).manaCounters.red
      const m: any = game.activate('mettle', { index: 0, color: 'red' })
      expect(m.ok, m.error).toBe(true)
      game.drain()
      expect(game.seat(1).manaCounters.red).toBe(redBefore + 1)

      // {1}{R}, {T}: 2 damage to each opponent
      game.card('mettle').rotation = 0
      game.seat(1).manaCounters = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 }
      const burn = game.activate('mettle', { index: 1 })
      expect(burn.ok, burn.error).toBe(true)
      game.drain()
      expect(game.seat(2).lifeTotal).toBe(18)

      // {2}{W}, {T}: destroy a creature at random that attacked this turn
      game.card('mettle').rotation = 0
      const kill = game.activate('mettle', { index: 2 })
      expect(kill.ok, kill.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'graveyardCards').some((id: string) => id === 'angel' || id === 'goblin')).toBe(true)
    })
  })
})

describe("f2b-split-prepare-flip", () => {
  // F2B: Split, Aftermath, Prepare, MDFC land-back, and Flip cards.
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([
      'Response // Resurgence',
      'Driven // Despair',
      'Turntimber Symbiosis // Turntimber, Serpentine Wood',
      "Kuon, Ogre Ascendant // Kuon's Essence",
      'Lorehold Archivist // Restore Relic',
      'Naktamun Lorespinner // Wheel of Fortune',
      'Dirgur Focusmage // Braingeyser',
      'Push // Pull',
      "Rune-Tail, Kitsune Ascendant // Rune-Tail's Essence",
      'Grizzly Bears', 'Colossal Dreadmaw', 'Hill Giant', 'Sol Ring', 'Island', 'Mountain', 'Forest',
      'Lightning Bolt', 'Opt', 'Opportunity',
    ])
  })

  describe('F2B split, prepare, MDFC, and flip cards', () => {
    it('Response // Resurgence: deals 5 to attacking/blocking creature; Resurgence pumps keywords and grants extra combat + main', () => {
      const game = table(cards)
      const idle = game.put(2, 'Colossal Dreadmaw', 'idle')
      const attacker = game.put(2, 'Colossal Dreadmaw', 'attacker')
      game.put(1, 'Response // Resurgence', 'rr1', 'handCards')
      // Negative: non-attacking, non-blocking creature can't be targeted by Response.
      expect(game.castHalf(1, 'rr1', 0, { targetCardId: 'idle' }, { hybridManaPayments: ['white', 'red'] }).ok).toBe(false)
      game.state.activeSeatId = 2
      game.state.step = 'declareAttackers'
      game.state.attackers = [{ cardId: 'attacker', defenderSeatId: 1 }]
      game.ok(game.castHalf(1, 'rr1', 0, { targetCardId: 'attacker' }, { hybridManaPayments: ['white', 'white'] }))
      game.drain()
      expect(attacker.damageMarked).toBe(5)
      expect(idle.damageMarked).toBe(0)

      // Resurgence during your main phase gives first strike, vigilance, and extra combat + main.
      const game2 = table(cards)
      const bears = game2.put(1, 'Grizzly Bears', 'bears')
      game2.put(1, 'Response // Resurgence', 'rr2', 'handCards')
      game2.ok(game2.castHalf(1, 'rr2', 1))
      game2.drain()
      expect(game2.view(bears).keywords).toEqual(expect.arrayContaining(['First strike', 'Vigilance']))
      expect(game2.state.additionalCombatPhasesPending).toBe(1)
      expect(game2.state.additionalMainPhasesPending).toBe(1)
    })

    it('Driven // Despair: Driven grants trample + combat draw; Despair casts from graveyard via Aftermath for menace + discard', () => {
      const game = table(cards)
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      bears.enteredTurnNumber = 0
      game.stackLibrary(1, [['Island', 'i1']])
      game.put(2, 'Opt', 'oppCard', 'handCards')
      game.put(1, 'Driven // Despair', 'dd', 'handCards')
      // Negative: Despair can't be cast from hand.
      expect(game.castHalf(1, 'dd', 1).ok).toBe(false)

      game.ok(game.castHalf(1, 'dd', 0))
      game.drain()
      expect(game.view(bears).keywords).toContain('Trample')

      // Cast Despair from graveyard with Aftermath.
      game.ok(game.castHalf(1, 'dd', 1, {}, { sourceZone: 'aftermath' }))
      game.drain()
      expect(game.view(bears).keywords).toContain('Menace')
      expect(game.ids(game.seats[0].exileCards)).toEqual(['dd'])

      attack(game, 'bears')
      finishBlocks(game)
      settleToEndOfCombat(game, ['oppCard'])
      expect(game.ids(game.seats[0].handCards)).toContain('i1')
      expect(game.ids(game.seats[1].graveyardCards)).toContain('oppCard')
    })

    it('Turntimber Symbiosis // Turntimber, Serpentine Wood: puts MV<=3 creature with 3 counters, MV>3 with none, and plays as tapped/paid land', () => {
      const game = table(cards)
      game.stackLibrary(1, [['Colossal Dreadmaw', 'maw'], ['Grizzly Bears', 'bears']])
      game.put(1, 'Turntimber Symbiosis // Turntimber, Serpentine Wood', 'ts', 'handCards')
      game.ok(game.castFront(1, 'ts'))
      game.drain(['bears'])
      const bears = game.onBattlefield(1, 'bears')
      expect(bears).toBeTruthy()
      expect(game.view(bears)).toMatchObject({ power: 5, toughness: 5 })

      // MV > 3 gets no counters.
      const big = table(cards)
      big.stackLibrary(1, [['Colossal Dreadmaw', 'maw']])
      big.put(1, 'Turntimber Symbiosis // Turntimber, Serpentine Wood', 'ts2', 'handCards')
      big.ok(big.castFront(1, 'ts2'))
      big.drain(['maw'])
      const maw = big.onBattlefield(1, 'maw')
      expect(big.view(maw)).toMatchObject({ power: 6, toughness: 6 })

      // Back face played as a land (pay 3 life -> untapped).
      const landCard = big.put(1, 'Turntimber Symbiosis // Turntimber, Serpentine Wood', 'tsLand', 'handCards')
      landCard.landRulesDefinitions = getCardLandRulesDefinitions(landCard)
      const played = playBasicLand(big.seats, big.state, 1, 'tsLand', { faceIndex: 1, payLifeForUntapped: true }, getBattlefieldTriggeredAbilities) as any
      expect(played.ok, played.error).toBe(true)
      expect(big.seats[0].lifeTotal).toBe(17)
      expect(big.onBattlefield(1, 'tsLand').rotation).toBe(0)
    })

    it("Kuon, Ogre Ascendant // Kuon's Essence: flips at end step when 3+ creatures died; Essence makes upkeep player sacrifice", () => {
      const game = table(cards)
      const kuon = game.put(1, "Kuon, Ogre Ascendant // Kuon's Essence", 'kuon')
      game.put(1, 'Grizzly Bears', 'b1')
      game.put(1, 'Grizzly Bears', 'b2')
      kill(game, 'b1'); kill(game, 'b2')
      // Only 2 died: does not flip at end step.
      advance(game, 'postcombatMain', 1)
      expect(game.state.step).toBe('endStep')
      game.drain()
      expect(kuon.isTransformed).not.toBe(true)

      // 3rd creature dies -> flips at end step.
      game.put(2, 'Grizzly Bears', 'b3')
      kill(game, 'b3')
      game.state.step = 'postcombatMain'
      advance(game, 'postcombatMain', 1)
      game.drain()
      expect(kuon.isTransformed).toBe(true)
      expect(game.view(kuon).typeLine).toBe('Legendary Enchantment')

      // Opponent's upkeep: opponent sacrifices a creature.
      game.put(2, 'Hill Giant', 'giant')
      game.state.activeSeatId = 2
      game.state.step = 'untap'
      advance(game, 'untap', 2)
      expect(game.state.step).toBe('upkeep')
      game.drain(['giant'])
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
    })

    it('Lorehold Archivist // Restore Relic: prepares at upkeep with 3+ artifacts/creatures in graveyard; Restore Relic exiles and creates copy token', () => {
      const game = table(cards)
      const arch = game.put(1, 'Lorehold Archivist // Restore Relic', 'arch')
      game.put(1, 'Sol Ring', 'ring', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      // Only 2: does not prepare.
      game.state.step = 'untap'
      advance(game, 'untap', 1)
      game.drain()
      expect(game.isPrepared('arch')).toBe(false)

      // 3rd qualifying card: prepares at upkeep, casts Restore Relic copy targeting Sol Ring.
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      game.state.step = 'untap'
      advance(game, 'untap', 1)
      game.drain()
      expect(game.isPrepared('arch')).toBe(true)
      advance(game, 'upkeep', 1)
      advance(game, 'draw', 1)
      game.seats[0].manaCounters = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 }
      game.put(2, 'Sol Ring', 'theirRing', 'graveyardCards')
      expect(game.castCopy(1, { targetCardId: 'theirRing' }).ok).toBe(false)
      game.ok(game.castCopy(1, { targetCardId: 'ring' }))
      game.drain()
      expect(game.ids(game.seats[0].exileCards)).toContain('ring')
      expect(game.seats[0].battlefieldCards.some((card: any) => card.name === 'Sol Ring')).toBe(true)
    })

    it('Naktamun Lorespinner // Wheel of Fortune: prepares when a player has <= 1 card in hand; Wheel discards hands and draws 7', () => {
      const game = table(cards)
      game.put(1, 'Naktamun Lorespinner // Wheel of Fortune', 'lore')
      for (const id of ['a1', 'a2']) game.put(1, 'Opt', id, 'handCards')
      for (const id of ['b1', 'b2']) game.put(2, 'Opt', id, 'handCards')
      game.state.step = 'untap'
      advance(game, 'untap', 1)
      game.drain()
      expect(game.isPrepared('lore')).toBe(false)

      // Drop seat 2 to 1 card -> prepares and casts Wheel of Fortune copy.
      game.seats[1].handCards.pop()
      game.stackLibrary(1, Array.from({ length: 10 }, (_, i) => ['Island', `i${i}`]))
      game.stackLibrary(2, Array.from({ length: 7 }, (_, i) => ['Mountain', `m${i}`]))
      game.state.step = 'untap'
      advance(game, 'untap', 1)
      game.drain()
      expect(game.isPrepared('lore')).toBe(true)
      advance(game, 'upkeep', 1)
      advance(game, 'draw', 1)
      game.seats[0].manaCounters = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 }
      game.ok(game.castCopy(1))
      game.drain()
      expect(game.seats[0].handCards).toHaveLength(7)
      expect(game.seats[1].handCards).toHaveLength(7)
    })

    it('Dirgur Focusmage // Braingeyser: reduces instant/sorcery by {1}, prepares on MV>=5 from hand, and Braingeyser draws X', () => {
      const game = table(cards)
      game.put(1, 'Dirgur Focusmage // Braingeyser', 'dirgur')
      // Cast Lightning Bolt ({R}): MV 1 doesn't prepare.
      game.ok(game.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }))
      game.drain()
      expect(game.isPrepared('dirgur')).toBe(false)

      // Cast Opportunity ({4}{U}{U}, MV 6) paying {3}{U}{U} thanks to Dirgur's {1} reduction -> prepares!
      game.seats[0].manaCounters = { white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 3 }
      game.ok(game.cast(1, 'Opportunity', 'opp', { targetSeatId: 1 }))
      game.drain()
      expect(game.isPrepared('dirgur')).toBe(true)

      // Cast Braingeyser copy with X=2 targeting seat 2.
      game.stackLibrary(2, [['Mountain', 'm1'], ['Mountain', 'm2']])
      game.seats[0].manaCounters = { white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 2 }
      game.ok(game.castCopy(1, { targetSeatId: 2 }, { xValue: 2 }))
      game.drain()
      expect(game.seats[1].handCards).toHaveLength(2)
    })

    it('Push // Pull: Push destroys tapped creature only; Pull returns up to 2 from one graveyard with haste and sacrifices at end step', () => {
      const game = table(cards)
      const untapped = game.put(2, 'Grizzly Bears', 'untapped')
      const tapped = game.put(2, 'Hill Giant', 'tapped')
      tapped.rotation = 90
      game.put(1, 'Push // Pull', 'pp1', 'handCards')
      expect(game.castHalf(1, 'pp1', 0, { targetCardId: 'untapped' }, { hybridManaPayments: ['black'] }).ok).toBe(false)
      game.ok(game.castHalf(1, 'pp1', 0, { targetCardId: 'tapped' }, { hybridManaPayments: ['white'] }))
      game.drain()
      expect(game.onBattlefield(2, 'tapped')).toBeUndefined()
      expect(untapped).toBeTruthy()

      // Pull up to 2 from seat 2's graveyard (negative: 1 from seat 1 + 1 from seat 2 refused).
      game.put(1, 'Grizzly Bears', 'gMine', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'g1', 'graveyardCards')
      game.put(2, 'Colossal Dreadmaw', 'g2', 'graveyardCards')
      game.put(1, 'Push // Pull', 'pp2', 'handCards')
      expect(game.castHalf(1, 'pp2', 1, { targetCardIds: ['gMine', 'g1'] }, { hybridManaPayments: ['black', 'red'] }).ok).toBe(false)
      game.ok(game.castHalf(1, 'pp2', 1, { targetCardIds: ['g1', 'g2'] }, { hybridManaPayments: ['black', 'red'] }))
      game.drain()
      const g1 = game.onBattlefield(1, 'g1')
      const g2 = game.onBattlefield(1, 'g2')
      expect(g1 && g2).toBeTruthy()
      expect(game.view(g1).keywords).toContain('Haste')
      expect(game.view(g2).keywords).toContain('Haste')
      advance(game, 'postcombatMain', 1)
      expect(game.state.step).toBe('endStep')
      game.drain()
      expect(game.onBattlefield(1, 'g1')).toBeUndefined()
      expect(game.onBattlefield(1, 'g2')).toBeUndefined()
    })

    it("Rune-Tail, Kitsune Ascendant // Rune-Tail's Essence: flips at 30+ life and prevents all damage to your creatures", () => {
      const game = table(cards)
      const rt = game.put(1, "Rune-Tail, Kitsune Ascendant // Rune-Tail's Essence", 'rt')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.seats[0].lifeTotal = 29
      game.trigger([])
      expect(rt.isTransformed).not.toBe(true)

      game.seats[0].lifeTotal = 30
      game.trigger([])
      game.drain()
      expect(rt.isTransformed).toBe(true)
      expect(game.view(rt).typeLine).toBe('Legendary Enchantment')

      game.ok(game.cast(1, 'Lightning Bolt', 'bolt', { targetCardId: 'bears' }))
      game.drain()
      expect(bears.damageMarked).toBe(0)
      // Opponent's creature still takes damage.
      const theirs = game.put(2, 'Colossal Dreadmaw', 'theirs')
      game.ok(game.cast(1, 'Lightning Bolt', 'bolt2', { targetCardId: 'theirs' }))
      game.drain()
      expect(theirs.damageMarked).toBe(3)
    })
  })
})

describe("f2d-additive", () => {
  const nextTurn = (game: any) => {
    const active = game.state.activeSeatId
    advance(game, 'postcombatMain', active)
    advance(game, 'endStep', active)
    advance(game, 'cleanup', active)
  }

  // F2D: authored two-faced cards backed by minimal additive engine pieces or existing primitives.
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([
      'Moonshae Pixie // Pixie Dust',
      'Emerald Dragon // Dissonant Wave',
      'Kitsune Mystic // Autumn-Tail, Kitsune Sage',
      'Trial // Error',
      'Polluted Cistern // Dim Oubliette',
      'Reaper of Night // Harvest Fear',
      'Grizzly Bears', 'Colossal Dreadmaw', 'Hill Giant', 'Island', 'Mountain', 'Forest',
      'Shock', 'Lightning Bolt', 'Mind Stone', 'Pacifism', 'Holy Strength', 'Coiling Oracle',
    ])
  })

  describe('F2D two-faced cards and additive pieces', () => {
    it('Moonshae Pixie // Pixie Dust: Pixie Dust grants flying to up to 3 creatures; Pixie counts opponents dealt combat damage this turn', () => {
      const game = table(cards)
      const b1 = game.put(1, 'Grizzly Bears', 'b1')
      const b2 = game.put(1, 'Hill Giant', 'b2')
      const land = game.put(1, 'Island', 'land1')
      game.put(1, 'Moonshae Pixie // Pixie Dust', 'pixie', 'handCards')
      // Negative: noncreature cannot be targeted by Pixie Dust.
      expect(game.castFace(1, 'pixie', { targetCardIds: ['land1'] }).ok).toBe(false)
      expect(land).toBeTruthy()
      game.ok(game.castFace(1, 'pixie', { targetCardIds: ['b1', 'b2'] }))
      game.drain()
      expect(game.view(b1).keywords).toContain('Flying')
      expect(game.view(b2).keywords).toContain('Flying')

      // Noncombat damage alone does NOT count as combat damage dealt this turn.
      game.stackLibrary(1, [['Mountain', 'draw1'], ['Forest', 'draw2']])
      game.ok(game.cast(1, 'Shock', 'shock', { targetSeatId: 2 }))
      game.drain()
      game.ok(game.castFront(1, 'pixie', {}, { sourceZone: 'landImpulse' }))
      game.drain()
      expect(game.seats[0].handCards).toHaveLength(0)

      // Combat damage to opponent makes entering Moonshae Pixie draw 1 card, then resets on next turn.
      game.put(1, 'Grizzly Bears', 'atk')
      attack(game, 'atk')
      dealCombatDamage(game)
      expect(game.state.combatDamagedSeatIdsThisTurn).toContain(2)

      game.state.step = 'postcombatMain'
      game.state.prioritySeatId = 1
      game.seats[0].manaCounters = { white: 0, blue: 10, black: 0, red: 0, green: 0, colorless: 0 }
      game.put(1, 'Moonshae Pixie // Pixie Dust', 'pixie2', 'handCards')
      game.ok(game.castFront(1, 'pixie2'))
      game.drain()
      expect(game.ids(game.seats[0].handCards)).toEqual(['draw2'])

      nextTurn(game)
      expect(game.state.combatDamagedSeatIdsThisTurn).toEqual([])
      if (game.state.activeSeatId !== 1) nextTurn(game)
      game.state.step = 'precombatMain'
      game.state.prioritySeatId = 1
      game.seats[0].manaCounters = { white: 0, blue: 10, black: 0, red: 0, green: 0, colorless: 0 }
      game.put(1, 'Moonshae Pixie // Pixie Dust', 'pixie3', 'handCards')
      game.ok(game.castFront(1, 'pixie3'))
      game.drain()
      expect(game.ids(game.seats[0].handCards)).toEqual(['draw2'])
    })

    it('Emerald Dragon // Dissonant Wave: Wave counters noncreature-source ability (rejecting creature source); Dragon has flying & trample', () => {
      const game = table(cards)
      game.stackLibrary(2, [['Island', 'top2']])
      game.put(2, 'Mind Stone', 'stone')
      game.put(1, 'Emerald Dragon // Dissonant Wave', 'emerald', 'handCards')
      // Activate Mind Stone ({1}, {T}, Sacrifice Mind Stone: Draw a card.) -> noncreature activated ability.
      game.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 2, colorless: 2 }
      game.state.prioritySeatId = 2
      game.ok(activateLandAbility(game.seats, game.state, 2, 'stone', 1))
      const stoneTriggerId = game.state.stack[0].id
      game.state.prioritySeatId = 1
      game.ok(game.castFace(1, 'emerald', { stackObjectId: stoneTriggerId }))
      game.drain()
      expect(game.seats[1].handCards).toHaveLength(0)

      // Negative: Dissonant Wave cannot counter a creature's triggered ability on the stack.
      game.put(1, 'Emerald Dragon // Dissonant Wave', 'wave2', 'handCards')
      game.state.stack.push({
        id: 'coven-trig',
        kind: 'triggeredAbility',
        controllerSeatId: 2,
        sourceCardId: 'coven-perm',
        cardSnapshot: { id: 'coven-perm', name: 'Spellscorn Coven', type_line: 'Creature — Faerie Warlock' },
        label: 'ETB trigger',
        instructions: [{ type: 'effectProgram', label: 'No-op', program: [] }],
      })
      game.state.prioritySeatId = 1
      expect(game.castFace(1, 'wave2', { stackObjectId: 'coven-trig' }).ok).toBe(false)
      game.state.stack.pop()

      // Cast Emerald Dragon from exile.
      game.state.step = 'precombatMain'
      game.state.prioritySeatId = 1
      game.ok(game.castFront(1, 'emerald', {}, { sourceZone: 'landImpulse' }))
      game.drain()
      expect(game.view(game.onBattlefield(1, 'emerald')).keywords).toEqual(expect.arrayContaining(['Flying', 'Trample']))
    })

    it('Kitsune Mystic // Autumn-Tail, Kitsune Sage: flips with 2+ Auras at end step; Autumn-Tail moves Aura to another creature', () => {
      const game = table(cards)
      const mystic = game.put(1, 'Kitsune Mystic // Autumn-Tail, Kitsune Sage', 'mystic')
      const bearA = game.put(1, 'Grizzly Bears', 'bearA')
      game.put(1, 'Hill Giant', 'bearB')

      // Attach 1 Aura -> does NOT flip at end step.
      game.ok(game.cast(1, 'Holy Strength', 'aura1', { targetCardId: 'mystic' }))
      game.drain()
      advance(game, 'postcombatMain', 1)
      game.drain()
      expect(mystic.isTransformed).not.toBe(true)

      // Attach 2nd Aura -> flips at end step.
      game.state.step = 'precombatMain'
      game.state.prioritySeatId = 1
      game.seats[0].manaCounters = { white: 10, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      game.ok(game.cast(1, 'Pacifism', 'aura2', { targetCardId: 'mystic' }))
      game.drain()
      advance(game, 'postcombatMain', 1)
      game.drain()
      expect(mystic.isTransformed).toBe(true)
      expect(game.view(mystic).typeLine).toBe('Legendary Creature — Fox Wizard')

      // Negative: non-Aura creature cannot be targeted by Autumn-Tail's ability.
      game.state.step = 'precombatMain'
      game.state.prioritySeatId = 1
      game.seats[0].manaCounters = { white: 10, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      expect(game.activate('mystic', { targetCardId: 'bearA' }).ok).toBe(false)

      // Move Pacifism from Autumn-Tail to bearB (Autumn-Tail excluded as current host).
      game.ok(game.activate('mystic', { targetCardId: 'aura2' }))
      game.drain(['bearB'])
      expect(game.onBattlefield(1, 'aura2').attachedToCardId).toBe('bearB')
      expect(game.view(bearA).power).toBe(2)
    })

    it('Trial // Error: Trial bounces blocking/blocked creatures; Error counters multicolored spell only', () => {
      const game = table(cards)
      game.put(1, 'Colossal Dreadmaw', 'dread')
      game.put(1, 'Grizzly Bears', 'otherAtk')
      game.put(2, 'Grizzly Bears', 'blk1')
      game.put(2, 'Hill Giant', 'blk2')
      game.put(2, 'Grizzly Bears', 'otherBlk')
      attack(game, 'dread', 'otherAtk')
      toBlockers(game)
      block(game, 'blk1', 'dread', 2)
      block(game, 'blk2', 'dread', 2)
      block(game, 'otherBlk', 'otherAtk', 2)
      game.seats[0].manaCounters = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 }

      game.put(1, 'Trial // Error', 'split1', 'handCards')
      game.ok(game.castHalf(1, 'split1', 0, { targetCardId: 'dread' }))
      game.drain()
      expect(game.ids(game.seats[1].handCards).sort()).toEqual(['blk1', 'blk2'])
      expect(game.onBattlefield(2, 'otherBlk')).toBeTruthy()

      // Targeting the blocker returns the blocked attacker to its owner's hand.
      game.put(1, 'Trial // Error', 'split2', 'handCards')
      game.ok(game.castHalf(1, 'split2', 0, { targetCardId: 'otherBlk' }))
      game.drain()
      expect(game.ids(game.seats[0].handCards)).toContain('otherAtk')

      // Error: negative check on monocolored Lightning Bolt, then counters multicolored Coiling Oracle.
      game.put(1, 'Trial // Error', 'split3', 'handCards')
      game.state.step = 'precombatMain'
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 2
      game.seats[1].manaCounters = { white: 0, blue: 2, black: 0, red: 2, green: 2, colorless: 0 }
      game.ok(game.cast(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 }))
      const boltObjId = game.state.stack[0].id
      game.state.prioritySeatId = 1
      expect(game.castHalf(1, 'split3', 1, { stackObjectId: boltObjId }).ok).toBe(false)
      game.drain()

      game.state.prioritySeatId = 2
      game.ok(game.cast(2, 'Coiling Oracle', 'oracle'))
      const oracleObjId = game.state.stack[0].id
      game.state.prioritySeatId = 1
      game.ok(game.castHalf(1, 'split3', 1, { stackObjectId: oracleObjId }))
      game.drain()
      expect(game.onBattlefield(2, 'oracle')).toBeUndefined()
      expect(game.ids(game.seats[1].graveyardCards)).toContain('oracle')
    })

    it('Polluted Cistern // Dim Oubliette: Cistern drains per distinct card type milled; Dim Oubliette mills 3 and reanimates a creature', () => {
      const game = roomTable(cards)
      const pushLib = (name: string, id: string) => {
        const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: 1 }
        game.seats[0].mainDeck.push(card)
        return card
      }
      game.seats[0].mainDeck.length = 0
      pushLib('Forest', 'libLand2')
      pushLib('Shock', 'libInstant')
      pushLib('Mind Stone', 'libArtifact2')
      pushLib('Island', 'libLand')
      pushLib('Grizzly Bears', 'libCreature')
      pushLib('Mind Stone', 'libArtifact')

      // Locked Polluted Cistern does NOT trigger on mill when only Dim Oubliette is unlocked.
      const lockedRoom = game.putRoom(1, 'Polluted Cistern // Dim Oubliette', 'lockedRoom', [1])
      expect(lockedRoom.unlockedRoomDoors).toEqual([1])

      // Cast Polluted Cistern (door 0 unlocked), then unlock Dim Oubliette (door 1).
      game.castDoor(1, 'Polluted Cistern // Dim Oubliette', 'room', 0)
      game.drain()
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 10, red: 0, green: 0, colorless: 0 }
      game.ok(game.unlockDoor('room', 1))
      // Unlock mills 3 (Mind Stone = Artifact, Grizzly Bears = Creature, Island = Land),
      // reanimates Grizzly Bears, and Cistern drains 2 for the remaining types in graveyard (20 -> 18).
      game.drain()
      expect(game.onBattlefield(1, 'libCreature')).toBeTruthy()
      expect(game.seats[1].lifeTotal).toBe(18)

      // Cast Dim Oubliette (door 1) on a 2nd copy when top 3 are 3 distinct types (Artifact, Instant, Land) and 0 creatures in graveyard -> 3 life lost (18 -> 15).
      game.seats[0].graveyardCards.length = 0
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 10, red: 0, green: 0, colorless: 0 }
      game.castDoor(1, 'Polluted Cistern // Dim Oubliette', 'room2', 1)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(15)
    })

    it('Reaper of Night // Harvest Fear: Harvest Fear discards 2; Reaper checks defending player hand size at trigger & resolution', () => {
      const game = table(cards)
      game.put(2, 'Island', 'opp1', 'handCards')
      game.put(2, 'Mountain', 'opp2', 'handCards')
      game.put(2, 'Forest', 'opp3', 'handCards')
      game.put(2, 'Opt', 'opp4', 'handCards')
      game.put(2, 'Opt', 'opp5', 'handCards')
      game.put(1, 'Reaper of Night // Harvest Fear', 'reaper', 'handCards')

      // Negative: Harvest Fear targets an opponent, not yourself.
      expect(game.castFace(1, 'reaper', { targetSeatId: 1 }).ok).toBe(false)
      game.ok(game.castFace(1, 'reaper', { targetSeatId: 2 }))
      game.drain()
      expect(game.seats[1].handCards).toHaveLength(3)

      // Cast Reaper from exile and attack next turn while opponent has 3 cards -> does NOT gain flying.
      game.ok(game.castFront(1, 'reaper', {}, { sourceZone: 'landImpulse' }))
      game.drain()
      const reaper = game.onBattlefield(1, 'reaper')
      nextTurn(game)
      if (game.state.activeSeatId !== 1) nextTurn(game)
      attack(game, 'reaper')
      game.drain()
      expect(game.view(reaper).keywords).not.toContain('Flying')

      // Next combat when opponent has 2 cards -> trigger fires and Reaper gains flying until end of turn.
      nextTurn(game)
      if (game.state.activeSeatId !== 1) nextTurn(game)
      game.seats[1].handCards.pop()
      expect(game.seats[1].handCards).toHaveLength(2)
      attack(game, 'reaper')
      game.drain()
      expect(game.view(reaper).keywords).toContain('Flying')
    })
  })
})

describe("f3a-sieges-and-saga", () => {
  let cards: Map<string, any>
  const NAMES = [
    'Invasion of Kaldheim // Pyre of the World Tree',
    'The Legend of Roku // Avatar Roku',
    'Invasion of Ergamon // Truga Cliffcharger',
    'Invasion of Innistrad // Deluge of the Dead',
    'Invasion of Ikoria // Zilortha, Apex of Ikoria',
    'Invasion of Eldraine // Prickle Faeries',
    'Invasion of Pyrulea // Gargantuan Slabhorn',
    'Invasion of Regatha // Disciples of the Inferno',
    'Invasion of Theros // Ephara, Ever-Sheltering',
    'Invasion of Belenon // Belenon War Anthem',
    'Forest', 'Mountain', 'Island', 'Plains', 'Swamp',
    'Shock', 'Grizzly Bears', 'Hill Giant', 'Elite Vanguard', 'Pacifism', 'Sol Ring',
  ]
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const putBack = (game: any, name: string, id: string) => {
    const card = game.put(1, name, id)
    card.isTransformed = true
    performStateBasedActions(game.seats, game.state)
    return card
  }

  const defeatAndCastBack = (game: any, id: string, answers: string[] = []) => {
    game.defeat(id)
    game.resolve()
    expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
    game.ok(game.castOffered(id))
    game.drain(answers)
  }

  const chapter = (game: any, id: string, number: number) => {
    const card = game.onBattlefield(1, id)
    card.loreCounters = number
    game.trigger([{ type: 'saga-chapter', cardId: id, seatId: 1, chapterNumber: number }])
  }

  describe('F3A: 8 Sieges and The Legend of Roku', () => {
    it('Invasion of Kaldheim // Pyre of the World Tree: exiles hand to draw + play until end of next turn; back discards land to deal 2 and impulse-exiles', () => {
      const game = siegeTable(cards)
      game.put(1, 'Forest', 'h1', 'handCards')
      game.put(1, 'Shock', 'h2', 'handCards')
      game.seats[0].mainDeck = ['Island', 'Mountain', 'Plains'].map((n, i) => ({ ...structuredClone(cards.get(n)), id: `lib-${i}`, ownerSeatId: 1, rotation: 0 }))
      game.castSiege('Invasion of Kaldheim // Pyre of the World Tree', 'kaldheim')
      expect(game.seats[0].exileCards.map((c: any) => c.id)).toEqual(expect.arrayContaining(['h1', 'h2']))
      expect(game.seats[0].handCards).toHaveLength(2)
      const exiledShock = game.seats[0].exileCards.find((c: any) => c.id === 'h2')
      expect(exiledShock.landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'play', duration: 'endOfNextTurn' })

      // Defeat and cast transformed
      defeatAndCastBack(game, 'kaldheim')
      expect(game.onBattlefield(1, 'kaldheim').isTransformed).toBe(true)

      // Discard-a-land ability refused when no land in hand
      game.seats[0].handCards = []
      game.put(1, 'Shock', 'nonland', 'handCards')
      expect(activateLandAbility(game.seats, game.state, 1, 'kaldheim', 0, undefined, 2).ok).toBe(false)

      // With a land in hand, activates, deals 2, and triggers impulse exile
      const land = game.put(1, 'Forest', 'land1', 'handCards')
      game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Grizzly Bears')), id: 'top-bear', ownerSeatId: 1, rotation: 0 })
      const act: any = activateLandAbility(game.seats, game.state, 1, 'kaldheim', 0, undefined, undefined, 2, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, [{ cardIds: [land.id] }])
      game.ok(act)
      game.trigger(act.events ?? [])
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(18)
      const impulse = game.seats[0].exileCards.find((c: any) => c.id === 'top-bear')
      expect(impulse?.landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'play', duration: 'endOfCurrentTurn' })

      // Discarding a nonland card does NOT trigger Pyre
      const exileBefore = game.seats[0].exileCards.length
      game.trigger([{ type: 'card-discarded', seatId: 1, cardId: 'nonland', cardName: 'Shock', typeLine: 'Instant', discardedCard: cards.get('Shock') }])
      expect(game.state.stack).toHaveLength(0)
      expect(game.seats[0].exileCards).toHaveLength(exileBefore)
    })

    it('The Legend of Roku // Avatar Roku: chapters I-III transform; back has Firebending 4 and creates 4/4 Dragon with flying and firebending 4', () => {
      const game = siegeTable(cards)
      game.seats[0].mainDeck = ['Forest', 'Mountain', 'Island', 'Plains'].map((n, i) => ({ ...structuredClone(cards.get(n)), id: `lib-${i}`, ownerSeatId: 1, rotation: 0 }))
      game.ok(game.cast(1, 'The Legend of Roku // Avatar Roku', 'roku'))
      game.drain()
      // Chapter I exiled top 3 with endOfNextTurn permission
      expect(game.seats[0].exileCards).toHaveLength(3)
      expect(game.seats[0].exileCards[0].landImpulsePermission).toMatchObject({ kind: 'play', duration: 'endOfNextTurn' })

      // Chapter II: add one mana of any color
      const blueBefore = game.seats[0].manaCounters.blue
      chapter(game, 'roku', 2)
      game.drain(['U'])
      expect(game.seats[0].manaCounters.blue).toBe(blueBefore + 1)

      // Chapter III: exile and return transformed
      chapter(game, 'roku', 3)
      game.drain()
      performStateBasedActions(game.seats, game.state)
      const avatar = game.onBattlefield(1, 'roku')
      expect(avatar.isTransformed).toBe(true)
      expect(game.view(avatar)).toMatchObject({ power: 4, toughness: 4 })
      expect(game.view(avatar).keywords).toContain('Firebending')

      // Attack triggers Firebending 4 -> adds 4 red mana (next turn, no summoning sickness)
      game.state.turnNumber += 1
      attack(game, 'roku')
      game.drain()
      expect(game.seats[0].manaCounters.red).toBe(4)
      expect(game.seats[0].firebendingManaCounters?.red).toBe(4)

      // {8} creates 4/4 Dragon with Flying and Firebending 4; refused without {8}
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      expect(game.activate('roku', { index: 0 }).ok).toBe(false)
      game.seats[0].manaCounters.red = 8
      game.ok(game.activate('roku', { index: 0 }))
      game.drain()
      const dragon = game.seats[0].battlefieldCards.find((c: any) => c.isToken && c.name === 'Dragon')
      expect(dragon).toBeTruthy()
      expect(game.view(dragon)).toMatchObject({ power: 4, toughness: 4 })
      expect(game.view(dragon).keywords).toEqual(expect.arrayContaining(['Flying', 'Firebending']))
      expect(dragon.keywordValues?.Firebending).toBe(4)
    })

    it('Invasion of Ergamon // Truga Cliffcharger: Treasure + optional rummage; back optional discard searches land or battle', () => {
      const game = siegeTable(cards)
      game.put(1, 'Island', 'h1', 'handCards')
      game.seats[0].mainDeck = [
        { ...structuredClone(cards.get('Grizzly Bears')), id: 'lib-bear', ownerSeatId: 1, rotation: 0 },
        { ...structuredClone(cards.get('Invasion of Belenon // Belenon War Anthem')), id: 'lib-battle', ownerSeatId: 1, rotation: 0 },
        { ...structuredClone(cards.get('Mountain')), id: 'lib-draw', ownerSeatId: 1, rotation: 0 },
      ]
      game.castSiege('Invasion of Ergamon // Truga Cliffcharger', 'ergamon', ['h1'])
      expect(game.seats[0].battlefieldCards.some((c: any) => c.isToken && c.name === 'Treasure')).toBe(true)
      expect(game.seats[0].graveyardCards.map((c: any) => c.id)).toContain('h1')
      expect(game.seats[0].handCards.map((c: any) => c.id)).toContain('lib-draw')

      // Defeat and cast transformed -> discard Mountain -> search for Battle
      defeatAndCastBack(game, 'ergamon', ['lib-draw', 'lib-battle'])
      expect(game.seats[0].handCards.map((c: any) => c.id)).toContain('lib-battle')
      expect(game.view(game.onBattlefield(1, 'ergamon')).keywords).toContain('Trample')

      // Declining Ergamon discard draws nothing
      const declined = siegeTable(cards)
      declined.put(1, 'Island', 'h1', 'handCards')
      declined.castSiege('Invasion of Ergamon // Truga Cliffcharger', 'ergamon', ['decline'])
      expect(declined.seats[0].handCards.map((c: any) => c.id)).toEqual(['h1'])
    })

    it('Invasion of Innistrad // Deluge of the Dead: Flash + -13/-13 opponent creature; back makes 2 Zombies and exiles graveyard for Zombie if creature', () => {
      const game = siegeTable(cards)
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 1
      game.put(1, 'Grizzly Bears', 'mine')
      const theirs = game.put(2, 'Hill Giant', 'theirs')
      // Flash allows casting on opponent's turn
      game.ok(game.cast(1, 'Invasion of Innistrad // Deluge of the Dead', 'innistrad'))
      game.resolve()
      const offered = JSON.stringify(game.state.pendingKeywordChoice ?? {})
      expect(offered).not.toContain('"mine"')
      game.drain(['theirs'])
      // Hill Giant (3/3) got -13/-13 -> died to SBA as a -10/-10
      expect(game.seats[1].graveyardCards.map((c: any) => c.id)).toContain('theirs')
      expect(game.onBattlefield(2, 'theirs')).toBeUndefined()

      // Defeat and cast transformed -> 2 Zombies
      game.state.activeSeatId = 1
      defeatAndCastBack(game, 'innistrad')
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.isToken && c.name === 'Zombie')).toHaveLength(2)

      // Activate exiling a creature card -> +1 Zombie; exiling noncreature -> no Zombie
      game.put(2, 'Grizzly Bears', 'gy-bear', 'graveyardCards')
      game.put(2, 'Shock', 'gy-shock', 'graveyardCards')
      game.ok(game.activate('innistrad', { index: 0, targetCardId: 'gy-bear' }))
      game.drain()
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.isToken && c.name === 'Zombie')).toHaveLength(3)
      expect(game.seats[1].exileCards.map((c: any) => c.id)).toContain('gy-bear')

      game.ok(game.activate('innistrad', { index: 0, targetCardId: 'gy-shock' }))
      game.drain()
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.isToken && c.name === 'Zombie')).toHaveLength(3)
      expect(game.seats[1].exileCards.map((c: any) => c.id)).toContain('gy-shock')
    })

    it('Invasion of Ikoria // Zilortha, Apex of Ikoria: searches library/graveyard for non-Human MV <= X; back grants assignsDamageAsUnblocked to non-Humans', () => {
      const game = siegeTable(cards)
      game.put(1, 'Grizzly Bears', 'gy-bear', 'graveyardCards')
      game.put(1, 'Elite Vanguard', 'gy-human', 'graveyardCards')
      game.put(1, 'Hill Giant', 'gy-giant', 'graveyardCards')
      game.ok(game.cast(1, 'Invasion of Ikoria // Zilortha, Apex of Ikoria', 'ikoria', {}, { xValue: 2 }))
      game.resolve() // resolves Siege onto battlefield
      game.resolve() // starts ETB trigger -> graveyard choice
      const offered = JSON.stringify(game.state.pendingKeywordChoice ?? {})
      expect(offered).toContain('"gy-bear"')
      expect(offered).not.toContain('"gy-human"')
      expect(offered).not.toContain('"gy-giant"')
      game.drain(['gy-bear', 'no'])
      expect(game.onBattlefield(1, 'gy-bear')).toBeTruthy()

      // Defeat and cast transformed as Zilortha
      defeatAndCastBack(game, 'ikoria')
      const zilortha = game.onBattlefield(1, 'ikoria')
      expect(game.view(zilortha)).toMatchObject({ power: 8, toughness: 8 })
      expect(game.view(zilortha).keywords).toContain('Reach')
      const human = game.put(1, 'Elite Vanguard', 'bf-human')
      const blocker1 = game.put(2, 'Hill Giant', 'blk1')
      const blocker2 = game.put(2, 'Hill Giant', 'blk2')
      game.state.step = 'combatDamage'
      game.state.attackers = [{ cardId: 'gy-bear', defenderSeatId: 2 }, { cardId: human.id, defenderSeatId: 2 }]
      game.state.blockers = [{ cardId: blocker1.id, attackerId: 'gy-bear' }, { cardId: blocker2.id, attackerId: human.id }]
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const dmg: any = resolveCombatDamage(game.seats, game.state)
      game.ok(dmg)
      // Non-Human creature (Grizzly Bears) is offered unblocked combat damage assignment; Human (Elite Vanguard) is not!
      expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'yesNo', chooserSeatId: 1 })
      game.answer(1, { value: 'yes' })
      expect(game.state.pendingKeywordChoice ?? null).toBe(null)
      expect(game.seats[1].lifeTotal).toBe(18) // Grizzly Bears dealt 2 to opponent; Elite Vanguard did NOT deal unblocked damage
    })

    it('Invasion of Eldraine // Prickle Faeries: opponent discards 2; back deals 2 on opponent upkeep only if hand <= 2', () => {
      const game = siegeTable(cards)
      game.put(2, 'Forest', 'o1', 'handCards')
      game.put(2, 'Mountain', 'o2', 'handCards')
      game.put(2, 'Island', 'o3', 'handCards')
      game.put(2, 'Plains', 'o4', 'handCards')
      game.castSiege('Invasion of Eldraine // Prickle Faeries', 'eldraine', ['2', 'o1', 'o2'])
      expect(game.seats[1].handCards).toHaveLength(2)

      // Defeat and cast transformed as Prickle Faeries
      defeatAndCastBack(game, 'eldraine')
      expect(game.view(game.onBattlefield(1, 'eldraine')).keywords).toContain('Flying')

      // Opponent has 2 cards in hand -> triggers and deals 2 damage
      game.trigger([{ type: 'turn-upkeep-begins', seatId: 2 }])
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(18)

      // With 3 cards in hand -> intervening if fails, does not trigger
      game.put(2, 'Swamp', 'o5', 'handCards')
      game.trigger([{ type: 'turn-upkeep-begins', seatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
      expect(game.seats[1].lifeTotal).toBe(18)
    })

    it('Invasion of Pyrulea // Gargantuan Slabhorn: scry 3 + draw if land/DFC; back grants trample and ward {2} to other transformed permanents', () => {
      const game = siegeTable(cards)
      game.seats[0].mainDeck = [
        { ...structuredClone(cards.get('Grizzly Bears')), id: 'l1', ownerSeatId: 1, rotation: 0 },
        { ...structuredClone(cards.get('Shock')), id: 'l2', ownerSeatId: 1, rotation: 0 },
        { ...structuredClone(cards.get('Forest')), id: 'l3', ownerSeatId: 1, rotation: 0 },
      ]
      game.ok(game.cast(1, 'Invasion of Pyrulea // Gargantuan Slabhorn', 'pyrulea'))
      game.resolve() // resolves Siege onto battlefield
      game.resolve() // ETB triggers scry 3 -> pendingInspection
      expect(game.seats[0].pendingInspection).toBe('scry')
      expect(resolveInspection(game.seats[0], ['top', 'top', 'top'], [2, 1, 0]).ok).toBe(true)
      delete game.state.pendingInspectionSeatId
      delete game.state.pendingInspectionStackObjectId
      game.drain()
      // Top card after keeping order is Forest -> draws it
      expect(game.seats[0].handCards.map((c: any) => c.id)).toContain('l3')

      // Nonland single-faced on top -> does not draw
      const noDraw = siegeTable(cards)
      noDraw.seats[0].mainDeck = [{ ...structuredClone(cards.get('Grizzly Bears')), id: 'b1', ownerSeatId: 1, rotation: 0 }]
      noDraw.ok(noDraw.cast(1, 'Invasion of Pyrulea // Gargantuan Slabhorn', 'pyrulea'))
      noDraw.resolve()
      noDraw.resolve()
      expect(noDraw.seats[0].pendingInspection).toBe('scry')
      expect(resolveInspection(noDraw.seats[0], ['top'], [0]).ok).toBe(true)
      delete noDraw.state.pendingInspectionSeatId
      delete noDraw.state.pendingInspectionStackObjectId
      noDraw.drain()
      expect(noDraw.seats[0].handCards).toHaveLength(0)

      // Back face: grants Trample and Ward {2} to other transformed permanents you control, not untransformed ones
      const slabhorn = putBack(game, 'Invasion of Pyrulea // Gargantuan Slabhorn', 'slab')
      const otherTransformed = putBack(game, 'Invasion of Belenon // Belenon War Anthem', 'other-tf')
      const untransformed = game.put(1, 'Grizzly Bears', 'plain-bear')
      expect(game.view(slabhorn).keywords).toEqual(expect.arrayContaining(['Trample', 'Ward']))
      expect(game.view(otherTransformed).keywords).toContain('Trample')
      expect(game.view(otherTransformed).grantedWardAmounts).toContain(2)
      expect(game.view(untransformed).keywords).not.toContain('Trample')
      expect(game.view(untransformed).grantedWardAmounts ?? []).not.toContain(2)
    })

    it('Invasion of Regatha // Disciples of the Inferno: deals 4 to opponent/other battle and 1 to up to one creature; back adds +2 to noncreature damage', () => {
      const game = siegeTable(cards)
      const bear = game.put(2, 'Grizzly Bears', 'bear')
      game.ok(game.cast(1, 'Invasion of Regatha // Disciples of the Inferno', 'regatha'))
      game.resolve()
      const offered = JSON.stringify(game.state.pendingKeywordChoice ?? {})
      expect(offered).not.toContain('"regatha"')
      game.drain(['2', 'bear'])
      expect(game.seats[1].lifeTotal).toBe(16)
      expect(bear.damageMarked).toBe(1)

      // Back face: noncreature source (Shock) deals 2+2=4 to opponent, but NOT to yourself
      putBack(game, 'Invasion of Regatha // Disciples of the Inferno', 'disciples')
      game.ok(game.cast(1, 'Shock', 's1', { targetSeatId: 2 }))
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(12)
      expect(game.view(game.onBattlefield(1, 'disciples'))).toMatchObject({ power: 5, toughness: 5 }) // Prowess!

      game.ok(game.cast(1, 'Shock', 's2', { targetSeatId: 1 }))
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(18) // only 2 damage to self, not 4
    })

    it('Invasion of Theros // Ephara, Ever-Sheltering: searches Aura/God/Demigod; back gets lifelink+indestructible at 3 other enchantments and draws on enchantment ETB', () => {
      const game = siegeTable(cards)
      game.seats[0].mainDeck = [
        { ...structuredClone(cards.get('Grizzly Bears')), id: 'lib-bear', ownerSeatId: 1, rotation: 0 },
        { ...structuredClone(cards.get('Pacifism')), id: 'lib-aura', ownerSeatId: 1, rotation: 0 },
      ]
      game.castSiege('Invasion of Theros // Ephara, Ever-Sheltering', 'theros', ['lib-aura'])
      expect(game.seats[0].handCards.map((c: any) => c.id)).toContain('lib-aura')

      const ephara = putBack(game, 'Invasion of Theros // Ephara, Ever-Sheltering', 'ephara')
      game.put(1, 'Pacifism', 'e1')
      game.put(1, 'Pacifism', 'e2')
      expect(game.view(ephara).keywords).not.toContain('Indestructible')
      expect(game.view(ephara).keywords).not.toContain('Lifelink')

      // 3rd other enchantment -> gains both Lifelink and Indestructible, and triggers draw
      game.seats[0].mainDeck = [{ ...structuredClone(cards.get('Plains')), id: 'draw1', ownerSeatId: 1, rotation: 0 }]
      const handBefore = game.seats[0].handCards.length
      game.ok(game.cast(1, 'Pacifism', 'e3', { targetCardId: 'ephara' }))
      game.drain()
      expect(game.view(ephara).keywords).toEqual(expect.arrayContaining(['Lifelink', 'Indestructible']))
      expect(game.seats[0].handCards.length).toBe(handBefore + 1)

      // Non-enchantment entering does NOT trigger Ephara
      game.ok(game.cast(1, 'Grizzly Bears', 'not-ench'))
      game.drain()
      expect(game.seats[0].handCards.length).toBe(handBefore + 1)
    })
  })
})

describe("f3b-sieges-and-sagas", () => {
  const activateKeywordAbility = __imp_1_activateKeywordAbility
  let cards: Map<string, any>
  const NAMES = [
    'Invasion of Lorwyn // Winnowing Forces',
    'Invasion of Tarkir // Defiant Thundermaw',
    'Invasion of New Capenna // Holy Frazzle-Cannon',
    "The Long Reach of Night // Animus of Night's Reach",
    "Azusa's Many Journeys // Likeness of the Seeker",
    'The Kami War // O-Kagachi Made Manifest',
    'The Restoration of Eiganjo // Architect of Restoration',
    'Invasion of Muraganda // Primordial Plasm',
    'Invasion of Azgol // Ashen Reaper',
    'Forest', 'Mountain', 'Island', 'Plains', 'Swamp',
    'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Llanowar Elves', 'Shivan Dragon', 'Sol Ring', 'Shock', 'Elite Vanguard', 'Serra Angel',
  ]
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const defeatAndCastBack = (game: any, id: string, answers: string[] = []) => {
    game.defeat(id)
    game.resolve()
    expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
    game.ok(game.castOffered(id))
    game.drain(answers)
  }

  const chapter = (game: any, id: string, number: number) => {
    const card = game.onBattlefield(1, id)
    card.loreCounters = number
    game.trigger([{ type: 'saga-chapter', cardId: id, seatId: 1, chapterNumber: number }])
  }

  describe('F3B: 5 Sieges and 4 Transforming Sagas', () => {
    it('Invasion of Lorwyn // Winnowing Forces: destroys opponent non-Elf with power <= lands; back is */* = lands you control', () => {
      const game = siegeTable(cards)
      game.put(1, 'Forest', 'l1')
      game.put(1, 'Swamp', 'l2')
      game.put(2, 'Llanowar Elves', 'opp-elf')
      game.put(2, 'Grizzly Bears', 'opp-bear')
      game.put(2, 'Hill Giant', 'opp-giant')
      game.ok(game.cast(1, 'Invasion of Lorwyn // Winnowing Forces', 'lorwyn'))
      game.resolve()
      const offered = JSON.stringify(game.state.pendingKeywordChoice ?? {})
      expect(offered).toContain('"opp-bear"')
      expect(offered).not.toContain('"opp-elf"')
      expect(offered).not.toContain('"opp-giant"')
      game.drain(['opp-bear'])
      expect(game.seats[1].graveyardCards.map((c: any) => c.id)).toContain('opp-bear')

      defeatAndCastBack(game, 'lorwyn')
      const forces = game.onBattlefield(1, 'lorwyn')
      expect(game.view(forces)).toMatchObject({ power: 2, toughness: 2 })
      game.put(1, 'Forest', 'l3')
      expect(game.view(forces)).toMatchObject({ power: 3, toughness: 3 })
    })

    it('Invasion of Tarkir // Defiant Thundermaw: reveals X Dragons -> reflexive X+2 damage to any other target; back triggers on Dragon attacking', () => {
      const game = siegeTable(cards)
      game.put(1, 'Shivan Dragon', 'd1', 'handCards')
      game.put(1, 'Shivan Dragon', 'd2', 'handCards')
      game.put(1, 'Grizzly Bears', 'b1', 'handCards')
      game.ok(game.cast(1, 'Invasion of Tarkir // Defiant Thundermaw', 'tarkir'))
      game.resolve()
      game.resolve() // reveal Dragons choice
      const revealedChoice = JSON.stringify(game.state.pendingKeywordChoice ?? {})
      expect(revealedChoice).toContain('"d1"')
      expect(revealedChoice).not.toContain('"b1"')
      game.answer(1, { values: ['d1', 'd2'] })
      // Reflexive trigger asks for any other target (cannot target tarkir itself)
      const targetChoice = JSON.stringify(game.state.pendingKeywordChoice ?? {})
      expect(targetChoice).not.toContain('"tarkir"')
      game.drain(['2'])
      expect(game.seats[1].lifeTotal).toBe(16) // 2 revealed + 2 = 4 damage

      defeatAndCastBack(game, 'tarkir')
      const maw = game.onBattlefield(1, 'tarkir')
      expect(game.view(maw)).toMatchObject({ power: 4, toughness: 4 })
      expect(game.view(maw).keywords).toEqual(expect.arrayContaining(['Flying', 'Trample']))
      game.state.turnNumber += 1
      attack(game, 'tarkir')
      game.drain(['2'])
      expect(game.seats[1].lifeTotal).toBe(14)
    })

    it('Invasion of New Capenna // Holy Frazzle-Cannon: optional sac -> reflexive exile; back puts +1/+1 on equipped and same-type creatures', () => {
      const game = siegeTable(cards)
      game.put(1, 'Sol Ring', 'my-ring')
      game.put(2, 'Grizzly Bears', 'opp-bear')
      game.put(2, 'Forest', 'opp-land')
      game.ok(game.cast(1, 'Invasion of New Capenna // Holy Frazzle-Cannon', 'capenna'))
      game.resolve()
      game.resolve()
      game.answer(1, { values: ['my-ring'] })
      expect(game.seats[0].graveyardCards.map((c: any) => c.id)).toContain('my-ring')
      const exileChoice = JSON.stringify(game.state.pendingKeywordChoice ?? {})
      expect(exileChoice).toContain('"opp-bear"')
      expect(exileChoice).not.toContain('"opp-land"')
      game.drain(['opp-bear'])
      expect(game.seats[1].exileCards.map((c: any) => c.id)).toContain('opp-bear')

      defeatAndCastBack(game, 'capenna')
      const bear1 = game.put(1, 'Grizzly Bears', 'b1')
      const bear2 = game.put(1, 'Grizzly Bears', 'b2')
      const giant = game.put(1, 'Hill Giant', 'g1')
      game.ok(activateKeywordAbility(game.seats, game.state, 1, 'capenna', 'equip', 'b1', getBattlefieldTriggeredAbilities))
      game.drain()
      expect(game.onBattlefield(1, 'capenna').attachedToCardId).toBe('b1')

      game.state.turnNumber += 1
      attack(game, 'b1')
      game.drain()
      expect(bear1.plusOneCounters).toBe(1)
      expect(bear2.plusOneCounters).toBe(1)
      expect(giant.plusOneCounters ?? 0).toBe(0)
    })

    it("The Long Reach of Night // Animus of Night's Reach: I/II sac unless discard; III transforms; back pumps by creature cards in defender's graveyard", () => {
      const game = siegeTable(cards)
      game.put(2, 'Grizzly Bears', 'o-bear')
      game.put(2, 'Island', 'o-hand', 'handCards')
      game.ok(game.cast(1, "The Long Reach of Night // Animus of Night's Reach", 'reach'))
      game.drain(['discard', 'o-hand'])
      expect(game.seats[1].graveyardCards.map((c: any) => c.id)).toContain('o-hand')
      expect(game.onBattlefield(2, 'o-bear')).toBeTruthy()

      // Chapter II: opponent now has empty hand -> forced to sacrifice creature
      chapter(game, 'reach', 2)
      game.drain(['o-bear'])
      expect(game.seats[1].graveyardCards.map((c: any) => c.id)).toContain('o-bear')

      // Chapter III: return transformed
      chapter(game, 'reach', 3)
      game.drain()
      performStateBasedActions(game.seats, game.state)
      const animus = game.onBattlefield(1, 'reach')
      expect(animus.isTransformed).toBe(true)
      expect(game.view(animus).keywords).toContain('Menace')

      // Put a 2nd creature in opponent's graveyard (2 creatures + 1 land = +2/+0)
      game.put(2, 'Hill Giant', 'o-giant', 'graveyardCards')
      game.state.turnNumber += 1
      attack(game, 'reach')
      game.drain()
      expect(game.view(animus)).toMatchObject({ power: 2, toughness: 4 })
    })

    it("Azusa's Many Journeys // Likeness of the Seeker: extra land play, gain 3, transform; back untaps up to 3 lands when blocked", () => {
      const game = siegeTable(cards)
      game.ok(game.cast(1, "Azusa's Many Journeys // Likeness of the Seeker", 'azusa'))
      game.drain()
      // Can play 2 lands this turn
      game.put(1, 'Forest', 'f1', 'handCards')
      game.put(1, 'Forest', 'f2', 'handCards')
      game.put(1, 'Forest', 'f3', 'handCards')
      game.ok(playBasicLand(game.seats, game.state, 1, 'f1'))
      game.ok(playBasicLand(game.seats, game.state, 1, 'f2'))
      expect(playBasicLand(game.seats, game.state, 1, 'f3').ok).toBe(false)

      chapter(game, 'azusa', 2)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(23)

      chapter(game, 'azusa', 3)
      game.drain()
      performStateBasedActions(game.seats, game.state)
      const seeker = game.onBattlefield(1, 'azusa')
      expect(seeker.isTransformed).toBe(true)
      expect(game.view(seeker)).toMatchObject({ power: 3, toughness: 3 })

      // Tap both lands, attack and get blocked -> untap up to 3 lands
      game.onBattlefield(1, 'f1').rotation = 90
      game.onBattlefield(1, 'f2').rotation = 90
      game.put(2, 'Grizzly Bears', 'blocker')
      game.state.turnNumber += 1
      attack(game, 'azusa')
      block(game, 'blocker', 'azusa')
      finishBlocks(game)
      game.drain(['f1,f2'])
      expect(game.onBattlefield(1, 'f1').rotation).toBe(0)
      expect(game.onBattlefield(1, 'f2').rotation).toBe(0)
    })

    it('The Kami War // O-Kagachi Made Manifest: I exiles opp nonland; II bounces other nonland + opp discards; III transforms; back returns defender-chosen gy nonland and gets +MV/+0', () => {
      const game = siegeTable(cards)
      game.put(2, 'Grizzly Bears', 'o-bear')
      game.put(2, 'Sol Ring', 'o-ring')
      game.put(2, 'Forest', 'o-land')
      game.put(2, 'Mountain', 'o-hand', 'handCards')
      game.ok(game.cast(1, 'The Kami War // O-Kagachi Made Manifest', 'kami'))
      game.resolve()
      const ch1 = JSON.stringify(game.state.pendingKeywordChoice ?? {})
      expect(ch1).not.toContain('"o-land"')
      game.drain(['o-bear'])
      expect(game.seats[1].exileCards.map((c: any) => c.id)).toContain('o-bear')

      // Chapter II: bounce o-ring (cannot target kami itself), then opponent discards
      chapter(game, 'kami', 2)
      const ch2 = JSON.stringify(game.state.pendingKeywordChoice ?? {})
      expect(ch2).not.toContain('"kami"')
      game.drain(['o-ring', 'o-hand'])
      expect(game.seats[1].handCards.map((c: any) => c.id)).toContain('o-ring')
      expect(game.seats[1].graveyardCards.map((c: any) => c.id)).toContain('o-hand')

      chapter(game, 'kami', 3)
      game.drain()
      performStateBasedActions(game.seats, game.state)
      const okagachi = game.onBattlefield(1, 'kami')
      expect(okagachi.isTransformed).toBe(true)
      expect(game.view(okagachi).colors).toEqual(expect.arrayContaining(['W', 'U', 'B', 'R', 'G']))
      expect(game.view(okagachi).keywords).toEqual(expect.arrayContaining(['Flying', 'Trample']))

      game.put(1, 'Hill Giant', 'gy-giant', 'graveyardCards') // MV 4
      game.put(1, 'Shock', 'gy-shock', 'graveyardCards') // MV 1
      game.put(1, 'Forest', 'gy-land', 'graveyardCards')
      game.state.turnNumber += 1
      attack(game, 'kami')
      game.resolve()
      const atkChoice = JSON.stringify(game.state.pendingKeywordChoice ?? {})
      expect(atkChoice).toContain('"gy-giant"')
      expect(atkChoice).toContain('"gy-shock"')
      expect(atkChoice).not.toContain('"gy-land"')
      game.drain(['gy-giant'])
      expect(game.seats[0].handCards.map((c: any) => c.id)).toContain('gy-giant')
      expect(game.view(okagachi)).toMatchObject({ power: 10, toughness: 6 })
    })

    it('The Restoration of Eiganjo // Architect of Restoration: I searches basic Plains; II optional discard -> reflexive reanimate MV<=2 tapped; III transforms; back makes Spirit on attack/block', () => {
      const game = siegeTable(cards)
      game.seats[0].mainDeck = [
        { ...structuredClone(cards.get('Forest')), id: 'lib-f', ownerSeatId: 1, rotation: 0 },
        { ...structuredClone(cards.get('Plains')), id: 'lib-p', ownerSeatId: 1, rotation: 0 },
      ]
      game.ok(game.cast(1, 'The Restoration of Eiganjo // Architect of Restoration', 'eiganjo'))
      game.drain(['lib-p'])
      expect(game.seats[0].handCards.map((c: any) => c.id)).toContain('lib-p')

      // Chapter II: discard lib-p, return Grizzly Bears (MV 2) tapped (Hill Giant MV 4 not offered)
      game.put(1, 'Grizzly Bears', 'gy-bear', 'graveyardCards')
      game.put(1, 'Hill Giant', 'gy-giant', 'graveyardCards')
      chapter(game, 'eiganjo', 2)
      game.resolve()
      game.answer(1, { value: 'lib-p' })
      const reanimChoice = JSON.stringify(game.state.pendingKeywordChoice ?? {})
      expect(reanimChoice).toContain('"gy-bear"')
      expect(reanimChoice).not.toContain('"gy-giant"')
      game.drain(['gy-bear'])
      expect(game.onBattlefield(1, 'gy-bear')?.rotation).toBe(90)

      chapter(game, 'eiganjo', 3)
      game.drain()
      performStateBasedActions(game.seats, game.state)
      const arch = game.onBattlefield(1, 'eiganjo')
      expect(arch.isTransformed).toBe(true)
      expect(game.view(arch).keywords).toContain('Vigilance')
      game.state.turnNumber += 1
      attack(game, 'eiganjo')
      game.drain()
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.isToken && c.name === 'Spirit')).toHaveLength(1)
    })

    it('Invasion of Muraganda // Primordial Plasm: +1/+1 then optional fight; back gives another creature +2/+2 and loses all abilities', () => {
      const game = siegeTable(cards)
      const mine = game.put(1, 'Grizzly Bears', 'mine')
      const theirs = game.put(2, 'Grizzly Bears', 'theirs')
      game.castSiege('Invasion of Muraganda // Primordial Plasm', 'muraganda', ['mine', 'theirs'])
      // Mine became 3/3 (2/2 + +1/+1), fought 2/2 theirs: theirs took 3 lethal damage, mine took 2
      expect(mine.plusOneCounters).toBe(1)
      expect(mine.damageMarked).toBe(2)
      expect(game.seats[1].graveyardCards.map((c: any) => c.id)).toContain('theirs')

      defeatAndCastBack(game, 'muraganda')
      const angel = game.put(1, 'Serra Angel', 'angel')
      expect(game.view(angel).keywords).toEqual(expect.arrayContaining(['Flying', 'Vigilance']))
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      const offered = JSON.stringify(game.state.pendingKeywordChoice ?? {})
      expect(offered).not.toContain('"muraganda"')
      game.drain(['angel'])
      expect(game.view(angel)).toMatchObject({ power: 6, toughness: 6 })
      expect(game.view(angel).keywords).toEqual([])
    })

    it('Invasion of Azgol // Ashen Reaper: target player sacs creature/PW and loses 1 life; back gets +1/+1 on end step only if permanent died this turn', () => {
      const game = siegeTable(cards)
      game.put(2, 'Grizzly Bears', 'o-bear')
      game.castSiege('Invasion of Azgol // Ashen Reaper', 'azgol', ['2', 'o-bear'])
      expect(game.seats[1].graveyardCards.map((c: any) => c.id)).toContain('o-bear')
      expect(game.seats[1].lifeTotal).toBe(19)

      defeatAndCastBack(game, 'azgol')
      const reaper = game.onBattlefield(1, 'azgol')
      expect(game.view(reaper).keywords).toContain('Menace')
      // o-bear was put into graveyard from battlefield this turn -> gets +1/+1 counter
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      game.drain()
      expect(reaper.plusOneCounters).toBe(1)

      // Next turn with no permanent dying -> does NOT get a counter
      game.state.turnNumber += 1
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      game.drain()
      expect(reaper.plusOneCounters).toBe(1)
    })
  })
})
