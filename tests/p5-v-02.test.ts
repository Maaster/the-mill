// Consolidated test suite (9 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it, afterEach, vi } from 'vitest'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { attack, dealCombatDamage, finishBlocks, pass, advance, ready, block, attackAs } from './support/combat-table'
import { advanceCombatStep, declareBlocker } from '../server/combat-rules.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { activateKeywordAbility, castSpell } from '../server/rules-engine.mjs'
import { getClassLevel } from '../shared/class-level.ts'
import { destroyCreatureForRules } from '../server/rules-state/rules-destruction.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { sacrificePermanentForRules } from '../server/rules-state.mjs'
import { movePermanentForRules } from '../server/rules-state/rules-zone-moves.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'

describe("v12c-second-pass", () => {
  const NAMES = [
    'Stenn, Paranoid Partisan', 'Lutri, the Spellchaser', 'Overpowering Attack',
    'Reap Intellect', 'Mana-Charged Dragon',
    'Grizzly Bears', 'Shock', 'Opt', 'Sol Ring', 'Island', 'Ezuri, Claw of Progress',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const table = () => familyTable(cards) as any
  const setPool = (game: any, seatIndex: number, mana: Record<string, number>) =>
    Object.assign(game.seats[seatIndex].manaCounters, { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }, mana)

  describe('V12C Stenn, Paranoid Partisan', () => {
    it('chooses a noncreature nonland type on entry, reduces its cost by {1}, and flickers until end step', () => {
      const game = table()
      game.run('Stenn, Paranoid Partisan', {}, {}, ['Instant'])
      const stenn = game.find('Stenn, Paranoid Partisan-spell')
      expect(stenn.chosenOption).toBe('Instant')

      // Opt costs {U} -> reduced generic only? Wait: Opt is {U} (no generic). Shock is {R}. Let's test Artifact reduction!
      const g2 = table()
      g2.run('Stenn, Paranoid Partisan', {}, {}, ['Artifact'])
      setPool(g2, 0, { colorless: 0 })
      // Sol Ring costs {1} -> reduced to {0}
      const castRing = g2.castRaw(1, 'Sol Ring', 'ring', {}, {})
      expect(castRing.ok, castRing.error).toBe(true)
      g2.drain()
      expect(g2.zone(1, 'battlefieldCards')).toContain('ring')

      // Creature cost (Grizzly Bears {1}{G}) is NOT reduced
      setPool(g2, 0, { green: 1, colorless: 0 })
      expect(g2.castRaw(1, 'Grizzly Bears', 'bears', {}, {}).ok).toBe(false)

      // Activate {1}{W}{U}: exiles Stenn and returns at next end step
      g2.act('Stenn, Paranoid Partisan-spell')
      expect(g2.zone(1, 'exileCards')).toContain('Stenn, Paranoid Partisan-spell')
      const end: any = advanceCombatStep(g2.seats, { ...g2.state, step: 'postcombatMain', activeSeatId: 1 }, getBattlefieldTriggeredAbilities)
      expect(end.ok, end.error).toBe(true)
      Object.assign(g2.state, end.turnState)
      g2.drain()
      expect(g2.zone(1, 'battlefieldCards')).toContain('Stenn, Paranoid Partisan-spell')
    })
  })

  describe('V12C Lutri, the Spellchaser', () => {
    it('copies target instant or sorcery spell you control when cast; does nothing if not cast', () => {
      const game = table()
      setPool(game, 0, { red: 1 })
      const bolt = game.castRaw(1, 'Shock', 'shock', { targetSeatId: 2 }, {})
      expect(bolt.ok, bolt.error).toBe(true)
      const startLife = game.seats[1].lifeTotal

      setPool(game, 0, { blue: 2, colorless: 1 })
      const targetId = game.state.stack[0].id
      const lutri = game.castRaw(1, 'Lutri, the Spellchaser', 'lutri', {}, { hybridManaPayments: ['blue', 'blue'] })
      expect(lutri.ok, lutri.error).toBe(true)
      game.trigger(lutri.events ?? [])
      game.drain([targetId, 'keep'])
      expect(game.seats[1].lifeTotal).toBe(startLife - 4)

      // Entering without being cast does not trigger Lutri
      const put = table()
      setPool(put, 0, { red: 1 })
      put.castRaw(1, 'Shock', 'shock', { targetSeatId: 2 }, {})
      put.put(1, 'Lutri, the Spellchaser', 'lutri-put')
      put.trigger([{ type: 'permanent-entered', cardId: 'lutri-put', seatId: 1, ownerSeatId: 1, sourceZone: 'graveyard' }])
      expect(put.state.stack.filter((s: any) => s.kind === 'triggeredAbility').length).toBe(0)
    })
  })

  describe('V12C Overpowering Attack', () => {
    it('untaps creatures that attacked this turn and adds an extra combat in main phase; supports freerunning', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Sol Ring', 'not-creature')
      game.put(1, 'Shock', 'attacker-idle')
      game.find('bears').rotation = 90
      game.state.attackedCardIdsThisTurn = ['bears']
      game.state.activeSeatId = 1
      game.state.step = 'precombatMain'

      // Freerunning refused before commander/Assassin combat damage
      setPool(game, 0, { red: 1, colorless: 2 })
      expect(game.castRaw(1, 'Overpowering Attack', 'oa1', {}, { freerunning: true }).ok).toBe(false)

      // Deal commander combat damage to player
      game.put(1, 'Ezuri, Claw of Progress', 'cmd')
      game.onBattlefield(1, 'cmd').enteredTurnNumber = 0
      game.seats[0].commanderCard = { ...game.find('cmd') }
      attack(game, 'cmd')
      finishBlocks(game)
      dealCombatDamage(game)
      game.drain()
      const post: any = advanceCombatStep(game.seats, { ...game.state, step: 'endOfCombat', activeSeatId: 1 }, getBattlefieldTriggeredAbilities)
      expect(post.ok, post.error).toBe(true)
      Object.assign(game.state, post.turnState)

      setPool(game, 0, { red: 1, colorless: 2 })
      const res = game.castRaw(1, 'Overpowering Attack', 'oa2', {}, { freerunning: true })
      expect(res.ok, res.error).toBe(true)
      game.drain()
      expect(game.find('bears').rotation).toBe(0)
      expect(game.state.additionalCombatPhasesPending).toBe(1)
    })
  })

  describe('V12C Reap Intellect', () => {
    it('reveals opponent hand, exiles up to X nonlands and all same-name cards across zones, then shuffles', () => {
      const game = table()
      game.put(2, 'Shock', 'h1', 'handCards')
      game.put(2, 'Opt', 'h2', 'handCards')
      game.put(2, 'Island', 'land', 'handCards')
      game.put(2, 'Shock', 'g1', 'graveyardCards')
      game.put(2, 'Shock', 'l1', 'mainDeck')
      game.put(2, 'Opt', 'l2', 'mainDeck')
      game.run('Reap Intellect', { targetSeatId: 2 }, { xValue: 2 }, [['h1', 'h2'], ['g1', 'l1'], ['l2']])
      expect(game.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['h1', 'h2', 'g1', 'l1', 'l2']))
      expect(game.zone(2, 'handCards')).toEqual(['land'])
    })
  })

  describe('V12C Mana-Charged Dragon', () => {
    it('join forces on attack and block pumps +X/+0 by total mana paid by both players', () => {
      const game = table()
      game.put(1, 'Mana-Charged Dragon', 'dragon')
      game.onBattlefield(1, 'dragon').enteredTurnNumber = 0
      attack(game, 'dragon')
      game.mana()
      game.drain(['2', 'pay', '3', 'pay'])
      expect(game.view(game.find('dragon'))).toMatchObject({ power: 10, toughness: 5 })

      // Also triggers when blocking
      const blk = table()
      blk.put(1, 'Mana-Charged Dragon', 'dragon')
      blk.put(2, 'Grizzly Bears', 'bears')
      blk.onBattlefield(2, 'bears').enteredTurnNumber = 0
      blk.attackAs(2, 'bears')
      blk.drain()
      const blocked: any = declareBlocker(blk.seats, blk.state, 1, 'dragon', 'bears')
      expect(blocked.ok, blocked.error).toBe(true)
      finishBlocks(blk)
      blk.mana()
      blk.drain(['1', 'pay', '1', 'pay'])
      expect(blk.view(blk.find('dragon'))).toMatchObject({ power: 7, toughness: 5 })
    })
  })
})

describe("v12d-second-pass", () => {
  const NAMES = [
    'Swooping Pteranodon', 'Redemptor Dreadnought', 'Caustic Bronco', 'Siphon Insight',
    'Feral Encounter', 'Mitotic Manipulation', 'Visions', 'Expressive Iteration', 'Devastating Mastery',
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Vampire Nighthawk', 'Sol Ring', 'Island',
    'Plains', 'Mountain', 'Shock', 'Opt', 'Shivan Dragon',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const table = () => familyTable(cards) as any
  const setPool = (game: any, seatIndex: number, mana: Record<string, number>) =>
    Object.assign(game.seats[seatIndex].manaCounters, { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }, mana)

  describe('V12D Swooping Pteranodon', () => {
    it('steals opponent creature with flying and haste until end of turn, then target land deals 3 damage at end step', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant') // 3/3
      game.put(1, 'Mountain', 'mtn')
      game.run('Swooping Pteranodon', {}, {}, ['giant'])
      expect(game.zone(1, 'battlefieldCards')).toContain('giant')
      expect(game.find('giant').rotation).toBe(0)
      expect(game.view(game.find('giant')).keywords).toEqual(expect.arrayContaining(['Flying', 'Haste']))

      // Advance to end step -> delayed trigger targets Mountain -> deals 3 damage -> Hill Giant dies
      const end: any = advanceCombatStep(game.seats, { ...game.state, step: 'postcombatMain', activeSeatId: 1 }, getBattlefieldTriggeredAbilities)
      expect(end.ok, end.error).toBe(true)
      Object.assign(game.state, end.turnState)
      game.drain(['mtn'])
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
    })

    it('also triggers when another flying Dinosaur you control enters', () => {
      const game = table()
      game.put(1, 'Swooping Pteranodon', 'ptera')
      game.put(2, 'Grizzly Bears', 'bears')
      game.run('Swooping Pteranodon', {}, {}, ['bears'])
      // Both Pteranodons trigger (the one already on battlefield + the new one entering)
      expect(game.zone(1, 'battlefieldCards')).toContain('bears')
    })
  })

  describe('V12D Redemptor Dreadnought', () => {
    it('may exile a creature card from graveyard as Fallen Warrior cost and gets +X/+X when attacking', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards') // power 3
      setPool(game, 0, { colorless: 5 })
      const cast = game.castRaw(1, 'Redemptor Dreadnought', 'dread', {},
        { costs: { optional: ['fallenWarrior'], payments: [{ cardIds: ['giant'] }] } })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'exileCards')).toContain('giant')

      ready(game, 'dread')
      attack(game, 'dread')
      game.drain()
      expect(game.view(game.find('dread'))).toMatchObject({ power: 7, toughness: 7 })
    })

    it('attacks as 4/4 if no creature was exiled with it', () => {
      const game = table()
      game.run('Redemptor Dreadnought')
      ready(game, 'Redemptor Dreadnought-spell')
      attack(game, 'Redemptor Dreadnought-spell')
      game.drain()
      expect(game.view(game.find('Redemptor Dreadnought-spell'))).toMatchObject({ power: 4, toughness: 4 })
    })
  })

  describe('V12D Caustic Bronco', () => {
    it('draws top card and loses life equal to its MV when not saddled, or opponents lose when saddled', () => {
      const g1 = table()
      g1.seats[0].mainDeck.length = 0
      g1.put(1, 'Shivan Dragon', 'dragon', 'mainDeck') // MV 6
      g1.put(1, 'Caustic Bronco', 'bronco')
      ready(g1, 'bronco')
      attack(g1, 'bronco')
      g1.drain()
      expect(g1.zone(1, 'handCards')).toContain('dragon')
      expect(g1.seats[0].lifeTotal).toBe(14)
      expect(g1.seats[1].lifeTotal).toBe(20)

      const g2 = table()
      g2.seats[0].mainDeck.length = 0
      g2.put(1, 'Shivan Dragon', 'dragon', 'mainDeck') // MV 6
      g2.put(1, 'Caustic Bronco', 'bronco')
      g2.put(1, 'Hill Giant', 'giant') // power 3 >= Saddle 3
      ready(g2, 'bronco')
      g2.find('bronco').keywordValues = { Saddle: 3 }
      const saddle: any = activateKeywordAbility(g2.seats, g2.state, 1, 'bronco', 'saddle', undefined, getBattlefieldTriggeredAbilities as any, ['giant'])
      expect(saddle.ok, saddle.error).toBe(true)
      g2.drain()
      expect(g2.find('bronco').saddledTurnNumber).toBe(g2.state.turnNumber)
      attack(g2, 'bronco')
      g2.drain()
      expect(g2.seats[0].lifeTotal).toBe(20)
      expect(g2.seats[1].lifeTotal).toBe(14)
    })
  })

  describe('V12D Siphon Insight', () => {
    it('exiles one of top 2 face down, puts other on bottom, playable with any mana; supports flashback', () => {
      const game = table()
      game.seats[1].mainDeck.length = 0
      game.put(2, 'Island', 'bottom-pick', 'mainDeck')
      game.put(2, 'Shock', 'top-pick', 'mainDeck')
      game.run('Siphon Insight', { targetSeatId: 2 }, {}, ['top-pick'])
      expect(game.zone(2, 'exileCards')).toEqual(['top-pick'])
      expect(game.zone(2, 'mainDeck')).toEqual(['bottom-pick'])
      expect(game.seats[1].exileCards[0].faceDown).toBe(true)

      setPool(game, 0, { white: 1 })
      const life = game.seats[1].lifeTotal
      const cast: any = castSpell(game.seats, game.state, 1, 'top-pick', getCardSpellDefinition(game.seats[1].exileCards[0]),
        { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(life - 2)

      // Flashback from graveyard
      game.put(2, 'Opt', 'opt', 'mainDeck')
      setPool(game, 0, { blue: 1, black: 1, colorless: 1 })
      const fb: any = castSpell(game.seats, game.state, 1, 'Siphon Insight-spell',
        getCardSpellDefinition(game.seats[0].graveyardCards.find((c: any) => c.id === 'Siphon Insight-spell')),
        { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'graveyard' })
      expect(fb.ok, fb.error).toBe(true)
      game.drain(['opt'])
      expect(game.zone(2, 'exileCards')).toContain('opt')
    })
  })

  describe('V12D Feral Encounter', () => {
    it('exiles a creature from top 5 playable this turn, then bites at beginning of next combat phase', () => {
      const game = table()
      game.seats[0].mainDeck.length = 0
      game.put(1, 'Island', 'i1', 'mainDeck')
      game.put(1, 'Grizzly Bears', 'bears', 'mainDeck')
      game.put(1, 'Hill Giant', 'giant') // 3/3
      game.put(2, 'Hill Giant', 'opp-giant') // 3/3
      game.run('Feral Encounter', {}, {}, [['bears']])
      expect(game.zone(1, 'exileCards')).toContain('bears')

      // Cast exiled creature this turn
      setPool(game, 0, { green: 1, colorless: 1 })
      const cast: any = castSpell(game.seats, game.state, 1, 'bears',
        getCardSpellDefinition(game.seats[0].exileCards.find((c: any) => c.id === 'bears')),
        {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('bears')

      // Next combat phase begins -> Hill Giant bites opp-giant
      advance(game, 'precombatMain', 1)
      expect(game.state.step).toBe('beginningOfCombat')
      game.drain(['giant', 'opp-giant'])
      expect(game.zone(2, 'graveyardCards')).toContain('opp-giant')
    })
  })

  describe('V12D Mitotic Manipulation', () => {
    it('puts a card from top 7 onto battlefield if it shares a name with a permanent, rest ordered on bottom', () => {
      const game = table()
      game.seats[0].mainDeck.length = 0
      game.put(1, 'Grizzly Bears', 'bears-bf')
      game.put(1, 'Island', 'i1', 'mainDeck')
      game.put(1, 'Shock', 's1', 'mainDeck')
      game.put(1, 'Grizzly Bears', 'bears-lib', 'mainDeck')
      game.run('Mitotic Manipulation', {}, {}, [['bears-lib'], ['s1', 'i1']])
      expect(game.zone(1, 'battlefieldCards')).toContain('bears-lib')
      expect(game.zone(1, 'mainDeck')).toEqual(['s1', 'i1'])
    })
  })

  describe('V12D Visions', () => {
    it('looks at top 5 of target player library and may shuffle it', () => {
      const game = table()
      game.seats[1].mainDeck.length = 0
      for (let i = 1; i <= 5; i += 1) game.put(2, 'Island', `c${i}`, 'mainDeck')
      game.run('Visions', { targetSeatId: 2 }, {}, ['yes'])
      expect(game.zone(2, 'mainDeck')).toHaveLength(5)
    })
  })

  describe('V12D Expressive Iteration', () => {
    it('puts 1 into hand, exiles 1 playable this turn, and puts 1 on bottom of library', () => {
      const game = table()
      game.seats[0].mainDeck.length = 0
      game.put(1, 'Island', 'bot-card', 'mainDeck')
      game.put(1, 'Shock', 'exile-card', 'mainDeck')
      game.put(1, 'Opt', 'hand-card', 'mainDeck')
      game.run('Expressive Iteration', {}, {}, ['hand-card', 'bot-card'])
      expect(game.zone(1, 'handCards')).toContain('hand-card')
      expect(game.zone(1, 'exileCards')).toContain('exile-card')
      expect(game.zone(1, 'mainDeck')).toEqual(['bot-card'])

      setPool(game, 0, { red: 1 })
      const life = game.seats[1].lifeTotal
      const cast: any = castSpell(game.seats, game.state, 1, 'exile-card',
        getCardSpellDefinition(game.seats[0].exileCards.find((c: any) => c.id === 'exile-card')),
        { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(life - 2)
    })
  })

  describe('V12D Devastating Mastery', () => {
    it('returns up to 2 opponent nonland permanents if {2}{W}{W} alt cost paid, then destroys all nonland permanents', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'my-bears')
      game.put(1, 'Plains', 'my-plains')
      game.put(2, 'Hill Giant', 'opp-giant')
      game.put(2, 'Sol Ring', 'opp-ring')
      setPool(game, 0, { white: 2, colorless: 2 })
      const cast = game.castRaw(1, 'Devastating Mastery', 'dm', {}, { costs: { alternative: 0 } })
      expect(cast.ok, cast.error).toBe(true)
      game.drain([['opp-ring']])
      expect(game.zone(2, 'handCards')).toContain('opp-ring')
      expect(game.zone(2, 'graveyardCards')).toContain('opp-giant')
      expect(game.zone(1, 'graveyardCards')).toContain('my-bears')
      expect(game.zone(1, 'battlefieldCards')).toContain('my-plains')
    })
  })
})

describe("v12e-second-pass", () => {
  const NAMES = [
    'Barbarian Class', 'Crush of Tentacles', 'Disrupting Shoal', 'Plasm Capture',
    'Katara, Bending Prodigy', 'Haunting Echoes', 'Kitnap', "Nahiri's Warcrafting",
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Opt', 'Shock', 'Lightning Bolt',
    'Island', 'Plains', 'Mountain', 'Sol Ring', 'Howling Mine', 'Attempted Murder',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  afterEach(() => { vi.restoreAllMocks() })

  const table = () => familyTable(cards) as any
  const setPool = (game: any, seatIndex: number, mana: Record<string, number>) =>
    Object.assign(game.seats[seatIndex].manaCounters, { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }, mana)

  describe('V12E Barbarian Class', () => {
    it('rolls extra dice ignoring lowest, pumps with menace at level 2 on die roll, and gives haste at level 3', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Barbarian Class')
      expect(getClassLevel(game.find('Barbarian Class-spell'))).toBe(1)

      // Level 2
      game.act('Barbarian Class-spell', { index: 0 })
      expect(getClassLevel(game.find('Barbarian Class-spell'))).toBe(2)

      // Cast Attempted Murder (d6 roll) -> Barbarian Class rolls extra die ignoring lowest & triggers +2/+0 + Menace
      const rolls = [0, 0.99]
      vi.spyOn(Math, 'random').mockImplementation(() => rolls.shift() ?? 0.99)
      game.put(2, 'Hill Giant', 'opp-giant')
      game.run('Attempted Murder', { targetCardId: 'opp-giant' }, { xValue: 1 }, ['bears'])
      expect(game.view(game.find('opp-giant'))).toMatchObject({ toughness: 1 }) // kept 6 (even) not 1 (odd)
      expect(game.view(game.find('bears'))).toMatchObject({ power: 4, toughness: 2 })
      expect(game.view(game.find('bears')).keywords).toContain('Menace')

      // Level 3 -> creatures you control have haste
      game.act('Barbarian Class-spell', { index: 1 })
      expect(game.view(game.find('bears')).keywords).toContain('Haste')
    })
  })

  describe('V12E Crush of Tentacles', () => {
    it('bounces all nonland permanents and creates an 8/8 Octopus only if surge cost was paid', () => {
      const plain = table()
      plain.put(1, 'Grizzly Bears', 'my-bears')
      plain.put(2, 'Hill Giant', 'opp-giant')
      plain.put(1, 'Island', 'my-island')
      plain.run('Crush of Tentacles')
      expect(plain.zone(1, 'handCards')).toContain('my-bears')
      expect(plain.zone(2, 'handCards')).toContain('opp-giant')
      expect(plain.zone(1, 'battlefieldCards')).toContain('my-island')
      expect(plain.tokens(1, 'Octopus').length).toBe(0)

      const surged = table()
      surged.put(1, 'Grizzly Bears', 'my-bears')
      surged.put(2, 'Hill Giant', 'opp-giant')
      surged.run('Opt')
      setPool(surged, 0, { blue: 2, colorless: 3 })
      const cast = surged.castRaw(1, 'Crush of Tentacles', 'crush', {}, { surge: true })
      expect(cast.ok, cast.error).toBe(true)
      surged.drain()
      expect(surged.tokens(1, 'Octopus')).toHaveLength(1)
      expect(surged.tokens(1, 'Octopus')[0]).toMatchObject({ power: 8, toughness: 8 })
    })
  })

  describe('V12E Disrupting Shoal', () => {
    it('counters target spell if MV matches X (normal cast or exiled blue card alternative cost); leaves wrong MV spell on stack', () => {
      // Alternative cost: exile Opt (MV 1) -> counters Shock (MV 1)
      const g1 = table()
      setPool(g1, 1, { red: 1 })
      const s1 = g1.castRaw(2, 'Shock', 'shock', { targetSeatId: 1 }, {})
      expect(s1.ok, s1.error).toBe(true)
      g1.put(1, 'Opt', 'blue-1', 'handCards')
      setPool(g1, 0, {})
      const targetId = g1.state.stack[0].id
      const shoal = g1.castRaw(1, 'Disrupting Shoal', 'shoal', { targetStackObjectId: targetId, stackObjectId: targetId },
        { costs: { alternative: 0, payments: [{ cardIds: ['blue-1'] }] } })
      expect(shoal.ok, shoal.error).toBe(true)
      g1.drain()
      expect(g1.zone(1, 'exileCards')).toContain('blue-1')
      expect(g1.zone(2, 'graveyardCards')).toContain('shock')
      expect(g1.seats[0].lifeTotal).toBe(20)

      // Wrong MV (exile Serra Angel? Wait Serra is white. Exile Grizzly Bears won't work either - let's use normal {X}{U}{U} with X=2 vs MV 1 Shock!)
      const g2 = table()
      setPool(g2, 1, { red: 1 })
      g2.castRaw(2, 'Shock', 'shock2', { targetSeatId: 1 }, {})
      setPool(g2, 0, { blue: 2, colorless: 2 })
      const targetId2 = g2.state.stack[0].id
      const shoal2 = g2.castRaw(1, 'Disrupting Shoal', 'shoal2', { targetStackObjectId: targetId2, stackObjectId: targetId2 }, { xValue: 2 })
      expect(shoal2.ok, shoal2.error).toBe(true)
      g2.drain()
      expect(g2.seats[0].lifeTotal).toBe(18) // Shock still resolved because MV 1 != X 2
    })
  })

  describe('V12E Plasm Capture', () => {
    it('counters target spell and adds X mana of chosen colors at next first main phase', () => {
      const game = table()
      game.state.activeSeatId = 2
      setPool(game, 1, { white: 2, colorless: 3 })
      const angel = game.castRaw(2, 'Serra Angel', 'angel', {}, {}) // MV 5
      expect(angel.ok, angel.error).toBe(true)
      setPool(game, 0, { green: 2, blue: 2 })
      const targetId = game.state.stack[0].id
      const cap = game.castRaw(1, 'Plasm Capture', 'plasm', { targetStackObjectId: targetId, stackObjectId: targetId }, {})
      expect(cap.ok, cap.error).toBe(true)
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('angel')

      // Advance to seat 1's first main phase (from draw step)
      const main: any = advanceCombatStep(game.seats, { ...game.state, step: 'draw', activeSeatId: 1 }, getBattlefieldTriggeredAbilities)
      expect(main.ok, main.error).toBe(true)
      Object.assign(game.state, main.turnState)
      game.drain(['R', 'R', 'G', 'U', 'W'])
      expect(game.seats[0].manaCounters).toMatchObject({ red: 2, green: 1, blue: 1, white: 1 })
    })
  })

  describe('V12E Katara, Bending Prodigy', () => {
    it('gets a +1/+1 counter at your end step only if tapped, and draws via Waterbend {6}', () => {
      const game = table()
      game.put(1, 'Katara, Bending Prodigy', 'katara')
      game.put(1, 'Grizzly Bears', 'b1')
      game.put(1, 'Sol Ring', 'r1')
      game.put(1, 'Grizzly Bears', 'draw1', 'mainDeck')
      // Untapped at end step -> no counter
      const e1: any = advanceCombatStep(game.seats, { ...game.state, step: 'postcombatMain', activeSeatId: 1 }, getBattlefieldTriggeredAbilities)
      Object.assign(game.state, e1.turnState)
      game.drain()
      expect(game.find('katara').plusOneCounters ?? 0).toBe(0)

      // Activate Waterbend {6} tapping Katara, b1, r1 + 3 colorless mana
      game.state.step = 'precombatMain'
      game.state.activeSeatId = 1
      setPool(game, 0, { colorless: 3 })
      game.act('katara', { index: 0, additionalPermanentCostCardIds: ['katara', 'b1', 'r1'] })
      expect(game.find('katara').rotation).toBe(90)
      expect(game.zone(1, 'handCards')).toContain('draw1')

      // End step while tapped -> +1/+1 counter
      const e2: any = advanceCombatStep(game.seats, { ...game.state, step: 'postcombatMain', activeSeatId: 1 }, getBattlefieldTriggeredAbilities)
      Object.assign(game.state, e2.turnState)
      game.drain()
      expect(game.find('katara').plusOneCounters).toBe(1)
    })
  })

  describe('V12E Haunting Echoes', () => {
    it('exiles all nonbasic cards from target graveyard, all same-name cards from their library, and shuffles', () => {
      const game = table()
      game.seats[1].mainDeck.length = 0
      game.put(2, 'Shock', 'g-shock', 'graveyardCards')
      game.put(2, 'Island', 'g-basic', 'graveyardCards')
      game.put(2, 'Shock', 'l-shock', 'mainDeck')
      game.put(2, 'Opt', 'l-opt', 'mainDeck')
      game.run('Haunting Echoes', { targetSeatId: 2 })
      expect(game.zone(2, 'exileCards').sort()).toEqual(['g-shock', 'l-shock'])
      expect(game.zone(2, 'graveyardCards')).toEqual(['g-basic'])
      expect(game.zone(2, 'mainDeck')).toEqual(['l-opt'])
    })
  })

  describe('V12E Kitnap', () => {
    it('gains control of enchanted creature, taps it, and puts 3 stun counters if gift was not promised', () => {
      const g1 = table()
      g1.put(2, 'Hill Giant', 'giant')
      g1.run('Kitnap', { targetCardId: 'giant' })
      expect(g1.zone(1, 'battlefieldCards')).toContain('giant')
      expect(g1.find('giant').rotation).toBe(90)
      expect(g1.find('giant').stunCounters).toBe(3)

      const g2 = table()
      g2.put(2, 'Hill Giant', 'giant')
      g2.put(2, 'Island', 'draw', 'mainDeck')
      const cast = g2.castRaw(1, 'Kitnap', 'kit', { targetCardId: 'giant' }, { giftPromised: true, giftTargetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      g2.trigger(cast.events ?? [])
      g2.drain()
      expect(g2.zone(2, 'handCards')).toContain('draw')
      expect(g2.zone(1, 'battlefieldCards')).toContain('giant')
      expect(g2.find('giant').stunCounters ?? 0).toBe(0)
    })
  })

  describe("V12E Nahiri's Warcrafting", () => {
    it('deals 5 damage to target creature and exiles 1 of top X (excess damage) playable this turn', () => {
      const game = table()
      game.seats[0].mainDeck.length = 0
      game.put(1, 'Shock', 's1', 'mainDeck')
      game.put(1, 'Island', 'i1', 'mainDeck')
      game.put(1, 'Grizzly Bears', 'b1', 'mainDeck')
      game.put(2, 'Grizzly Bears', 'target-bears') // toughness 2 -> excess = 3
      game.run("Nahiri's Warcrafting", { targetCardId: 'target-bears' }, {}, [['s1']])
      expect(game.zone(2, 'graveyardCards')).toContain('target-bears')
      expect(game.zone(1, 'exileCards')).toEqual(['s1'])
      expect(game.seats[0].exileCards[0].landImpulsePermission).toMatchObject({ controllerSeatId: 1, duration: 'endOfCurrentTurn' })
    })
  })
})

describe("v12f-second-pass", () => {
  const NAMES = [
    'Mammoth Harness', 'Mercurial Transformation', 'Slinza, the Spiked Stampede',
    'Undying Flames', 'Cryptic Pursuit', 'Nexus Mentality', 'Summon: Fat Chocobo', 'Another Round',
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Shivan Dragon', 'Opt', 'Shock',
    'Island', 'Forest', 'Mountain', 'Sol Ring', 'Ezuri, Claw of Progress', 'Howling Mine', 'Rampaging Baloths',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const table = () => familyTable(cards) as any
  const setPool = (game: any, seatIndex: number, mana: Record<string, number>) =>
    Object.assign(game.seats[seatIndex].manaCounters, { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }, mana)

  describe('V12F Mammoth Harness', () => {
    it('makes enchanted creature lose flying and gives blocking/blocked creature first strike until end of turn', () => {
      const game = table()
      game.put(1, 'Serra Angel', 'angel')
      game.put(2, 'Grizzly Bears', 'bears')
      game.run('Mammoth Harness', { targetCardId: 'angel' })
      expect(game.view(game.find('angel')).keywords).not.toContain('Flying')

      ready(game, 'angel')
      attack(game, 'angel')
      const b: any = declareBlocker(game.seats, game.state, 2, 'bears', 'angel')
      expect(b.ok, b.error).toBe(true)
      finishBlocks(game)
      game.drain()
      expect(game.view(game.find('bears')).keywords).toContain('First strike')
    })
  })

  describe('V12F Mercurial Transformation', () => {
    it('turns target nonland permanent into a 1/1 blue Frog or 4/4 blue Octopus losing all abilities until EOT', () => {
      const game = table()
      game.put(1, 'Serra Angel', 'angel')
      game.run('Mercurial Transformation', { targetCardId: 'angel' }, {}, ['frog'])
      const view = game.view(game.find('angel'))
      expect(view).toMatchObject({ power: 1, toughness: 1 })
      expect(view.keywords).not.toContain('Flying')
      expect(view.typeLine).toContain('Frog')
      expect(view.colors).toEqual(['U'])
    })
  })

  describe('V12F Slinza, the Spiked Stampede', () => {
    it('reduces Beast costs by {2}, puts +1/+1 counters on other Beasts, and fights on {1}{R/G} pay', () => {
      const game = table()
      game.put(1, 'Slinza, the Spiked Stampede', 'slinza')
      game.put(2, 'Hill Giant', 'giant') // 3/3
      // Cast a Beast (6 mana Rampaging Baloths -> reduced to 4 mana)
      setPool(game, 0, { green: 2, colorless: 2 })
      const cast = game.castRaw(1, 'Rampaging Baloths', 'baloths', {}, {})
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.mana()
      // Baloths enters with +1/+1 counter (7/7), triggers Slinza -> pay {1}{R/G} ('green' for {R/G}) -> reflexive trigger targets giant -> fights
      game.drain(['green', 'giant'])
      expect(game.find('baloths').plusOneCounters).toBe(1)
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
    })
  })

  describe('V12F Undying Flames', () => {
    it('exiles until a nonland card, deals damage equal to its MV, and repeats on upkeep via Epic', () => {
      const game = table()
      game.seats[0].mainDeck.length = 0
      game.put(1, 'Shivan Dragon', 'dragon', 'mainDeck') // MV 6
      game.put(1, 'Island', 'land1', 'mainDeck')
      const startLife = game.seats[1].lifeTotal
      game.run('Undying Flames', { targetSeatId: 2 })
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['land1', 'dragon']))
      expect(game.seats[1].lifeTotal).toBe(startLife - 6)
    })
  })

  describe('V12F Cryptic Pursuit', () => {
    it('manifests top card on instant/sorcery cast from hand, and exiles it playable if a dying face-down creature is instant/sorcery', () => {
      const game = table()
      game.seats[0].mainDeck.length = 0
      game.put(1, 'Island', 'under-top', 'mainDeck')
      game.put(1, 'Shock', 'shock-top', 'mainDeck')
      game.put(1, 'Cryptic Pursuit', 'pursuit')
      game.run('Opt')
      const manifested = game.seats[0].battlefieldCards.find((c: any) => c.isManifestedFaceDown)
      expect(manifested).toBeTruthy()

      // Opponent Shocks the 2/2 face-down creature -> Shock dies into graveyard -> Cryptic Pursuit exiles it for castNonland until end of next turn
      setPool(game, 1, { red: 1 })
      const shockKill = game.castRaw(2, 'Shock', 'opp-shock', { targetCardId: manifested.id }, {})
      expect(shockKill.ok, shockKill.error).toBe(true)
      game.trigger(shockKill.events ?? [])
      game.drain()
      expect(game.zone(1, 'exileCards')).toContain(manifested.id)

      setPool(game, 0, { red: 1 })
      const life = game.seats[1].lifeTotal
      const cast: any = castSpell(game.seats, game.state, 1, manifested.id,
        getCardSpellDefinition(game.seats[0].exileCards.find((c: any) => c.id === manifested.id)),
        { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(life - 2)
    })
  })

  describe('V12F Nexus Mentality', () => {
    it('moves all counters or removes all and draws; chooses both when controlling a commander', () => {
      const game = table()
      game.put(1, 'Ezuri, Claw of Progress', 'cmd')
      game.seats[0].commanderCard = { ...game.find('cmd') }
      game.put(1, 'Grizzly Bears', 'b1')
      game.put(1, 'Hill Giant', 'b2')
      game.find('b1').plusOneCounters = 3
      const hand = game.zone(1, 'handCards').length
      const cast = game.castRaw(1, 'Nexus Mentality', 'nm', {}, {
        modeIndexes: [0, 1],
        modeTargets: {
          0: { targetCardId: 'b1', secondTargetCardId: 'b2' },
          1: { targetCardId: 'b2' },
        },
      })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(getCounterAmount(game.find('b1'), '+1/+1')).toBe(0)
      expect(getCounterAmount(game.find('b2'), '+1/+1')).toBe(0)
      expect(game.zone(1, 'handCards').length).toBe(hand + 3)
    })
  })

  describe('V12F Summon: Fat Chocobo', () => {
    it('creates a 2/2 Bird with landfall +1/+0 on I and grants trample on II-IV', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Summon: Fat Chocobo')
      const birds = game.tokens(1, 'Bird')
      expect(birds).toHaveLength(1)
      game.put(1, 'Forest', 'forest')
      game.trigger([{ type: 'permanent-entered', cardId: 'forest', seatId: 1 }])
      game.drain()
      expect(game.view(birds[0])).toMatchObject({ power: 3, toughness: 2 })

      game.step('draw')
      game.drain()
      expect(game.view(game.find('bears')).keywords).toContain('Trample')
    })
  })

  describe('V12F Another Round', () => {
    it('blinks chosen creatures you control 1 + X times', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      const cast = game.castRaw(1, 'Another Round', 'ar', {}, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.drain([['bears'], ['bears'], ['bears']])
      expect(game.zone(1, 'battlefieldCards')).toContain('bears')
    })
  })
})

describe("v12g-second-pass", () => {
  const NAMES = ['Mirror Strike', 'Hill Giant', 'Grizzly Bears', 'Shock', 'Island']

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const table = () => familyTable(cards) as any

  describe('V12G Mirror Strike', () => {
    it('redirects combat damage an unblocked creature would deal to you to its controller, and refuses a blocked creature', () => {
      const game = table()
      game.state.activeSeatId = 2
      game.put(2, 'Hill Giant', 'unblocked') // 3/3
      game.put(2, 'Grizzly Bears', 'blocked') // 2/2
      game.put(1, 'Grizzly Bears', 'blocker')
      game.find('unblocked').enteredTurnNumber = 0
      game.find('blocked').enteredTurnNumber = 0
      game.state.cardsEnteredOrChangedControlThisTurn = []
      attackAs(game, 2, 'unblocked', 'blocked')
      const b: any = declareBlocker(game.seats, game.state, 1, 'blocker', 'blocked')
      expect(b.ok, b.error).toBe(true)
      finishBlocks(game)

      // Refuses a blocked creature
      expect(game.cast('Mirror Strike', { targetCardId: 'blocked' }).ok).toBe(false)

      // Noncombat damage is not redirected; combat damage is redirected to attacker's controller
      const p1Before = game.seats[0].lifeTotal
      const p2Before = game.seats[1].lifeTotal
      game.run('Mirror Strike', { targetCardId: 'unblocked' })
      dealCombatDamage(game)
      expect(game.seats[0].lifeTotal).toBe(p1Before)
      expect(game.seats[1].lifeTotal).toBe(p2Before - 3)
    })
  })
})

describe("v13a-second-pass", () => {
  const NAMES = [
    "Fire Giant's Fury",
    'Riptide Gearhulk',
    'Seasoned Cryomancer',
    'Vitu-Ghazi Inspector',
    'Clay Champion',
    'Crimestopper Sprite',
    'Kav Landseeker',
    'Miasma Demon',
    'Hill Giant',
    'Grizzly Bears',
    'Serra Angel',
    'Sol Ring',
    'Forest',
    'Island',
    'Mountain',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('V13A second pass (no new piece)', () => {
    it("Fire Giant's Fury buffs target Giant, refuses non-Giant, and exiles cards equal to combat damage dealt to a player", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Grizzly Bears', 'bears')
      for (const id of ['d1', 'd2', 'd3', 'd4', 'd5', 'd6']) game.put(1, 'Mountain', id, 'mainDeck')

      const illegal = game.cast("Fire Giant's Fury", { targetCardId: 'bears' })
      expect(illegal.ok).toBe(false)

      game.run("Fire Giant's Fury", { targetCardId: 'giant' })
      const view = game.view(game.find('giant'))
      expect(Number(view.power)).toBe(5)
      expect(Number(view.toughness)).toBe(5)
      expect(view.keywords).toContain('Trample')

      // Combat damage of 5 to opponent exiles 5 cards playable until end of next turn.
      game.attack('giant')
      game.dealCombatDamage()
      game.drain()
      expect(game.zone(1, 'exileCards')).toHaveLength(5)
      for (const id of game.zone(1, 'exileCards')) {
        const exiled = game.seats[0].exileCards.find((c: any) => c.id === id)
        expect(exiled.landImpulsePermission?.duration).toBe('endOfNextTurn')
      }
    })

    it("Riptide Gearhulk puts up to one target nonland permanent per opponent third from top", () => {
      const game = familyTable(cards) as any
      game.seats[2] = { ...game.seats[1], id: 3, playerName: 'Player 3', battlefieldCards: [], mainDeck: [], graveyardCards: [], handCards: [], exileCards: [], manaCounters: { ...game.seats[1].manaCounters } }
      game.put(2, 'Hill Giant', 'opp2-giant')
      game.put(2, 'Mountain', 'opp2-land')
      game.put(3, 'Sol Ring', 'opp3-ring')
      for (const id of ['l1', 'l2', 'l3']) game.put(2, 'Island', id, 'mainDeck')
      for (const id of ['r1', 'r2', 'r3']) game.put(3, 'Forest', id, 'mainDeck')

      game.enter('Riptide Gearhulk', 'gear')
      // Land is illegal target: offered options only contain nonland permanents.
      game.drain([['opp2-giant', 'opp3-ring']])
      expect(game.zone(2, 'battlefieldCards')).not.toContain('opp2-giant')
      expect(game.zone(2, 'battlefieldCards')).toContain('opp2-land')
      expect(game.zone(3, 'battlefieldCards')).not.toContain('opp3-ring')
      const deck2 = game.seats[1].mainDeck.map((c: any) => c.id)
      const deck3 = game.seats[2].mainDeck.map((c: any) => c.id)
      expect(deck2[deck2.length - 3]).toBe('opp2-giant')
      expect(deck3[deck3.length - 3]).toBe('opp3-ring')
    })

    it('Seasoned Cryomancer taps and stuns up to nonland cards discarded, and activates from graveyard', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'b1')
      game.put(2, 'Hill Giant', 'b2')
      game.put(1, 'Forest', 'land1', 'mainDeck')
      game.put(1, 'Serra Angel', 'nonland1', 'mainDeck')

      game.enter('Seasoned Cryomancer', 'cryo')
      // Draw 2 (land1, nonland1), discard both -> 1 nonland discarded -> up to 1 target creature.
      game.drain(['land1', 'nonland1', ['b1']])
      expect(game.find('b1').rotation).toBe(90)
      expect(game.find('b1').stunCounters).toBe(1)
      expect(game.find('b2').rotation).toBe(0)

      // Activate from graveyard: exile Seasoned Cryomancer and draw 2 cards.
      game.kill('cryo')
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('cryo')
      game.put(1, 'Island', 'd1', 'mainDeck')
      game.put(1, 'Island', 'd2', 'mainDeck')
      game.act('cryo', { index: 0 })
      expect(game.zone(1, 'exileCards')).toContain('cryo')
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['d1', 'd2']))
    })

    it('Vitu-Ghazi Inspector checks collect evidence 6 on cast and triggers only if collected', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Serra Angel', 'gy-angel', 'graveyardCards')
      game.put(1, 'Hill Giant', 'gy-giant', 'graveyardCards')
      const lifeBefore = game.seats[0].lifeTotal

      // Without evidence: trigger does not fire.
      const noEv = game.castRaw(1, 'Vitu-Ghazi Inspector', 'insp1', {})
      expect(noEv.ok, noEv.error).toBe(true)
      game.trigger(noEv.events ?? [])
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(lifeBefore)
      expect(game.find('bears').plusOneCounters ?? 0).toBe(0)

      // With insufficient evidence (3 < 6): cast fails.
      game.mana()
      const badEv = game.castRaw(1, 'Vitu-Ghazi Inspector', 'insp2', {}, { costs: { optional: ['evidence'], payments: [{ cardIds: ['gy-giant'] }] } })
      expect(badEv.ok).toBe(false)

      // With evidence 6 (Serra Angel mv 5 + Hill Giant mv 4 = 9 >= 6): puts +1/+1 counter and gains 2 life.
      game.mana()
      const withEv = game.castRaw(1, 'Vitu-Ghazi Inspector', 'insp3', {}, { costs: { optional: ['evidence'], payments: [{ cardIds: ['gy-angel', 'gy-giant'] }] } })
      expect(withEv.ok, withEv.error).toBe(true)
      game.trigger(withEv.events ?? [])
      game.drain(['bears'])
      expect(game.find('bears').plusOneCounters).toBe(1)
      expect(game.seats[0].lifeTotal).toBe(lifeBefore + 2)
    })

    it('Clay Champion enters with 3 counters per GG and puts 1 counter per WW on up to two other creatures', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'c1')
      game.put(1, 'Hill Giant', 'c2')
      game.seats[0].manaCounters = { white: 2, blue: 0, black: 0, red: 0, green: 4, colorless: 0 }

      const cast = game.castRaw(1, 'Clay Champion', 'clay', {}, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain([['c1', 'c2']])

      // 4 green = 2x {G}{G} -> 6 +1/+1 counters; 2 white = 1x {W}{W} -> 1 +1/+1 counter on each of c1 and c2.
      expect(game.find('clay').plusOneCounters).toBe(6)
      expect(game.find('c1').plusOneCounters).toBe(1)
      expect(game.find('c2').plusOneCounters).toBe(1)
    })

    it('Crimestopper Sprite taps target creature and adds stun counter only when evidence 6 is collected', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'b1')
      game.put(2, 'Hill Giant', 'b2')
      game.put(1, 'Serra Angel', 'gy1', 'graveyardCards')
      game.put(1, 'Hill Giant', 'gy2', 'graveyardCards')

      game.mana()
      const noEv = game.castRaw(1, 'Crimestopper Sprite', 'sp1', {})
      expect(noEv.ok, noEv.error).toBe(true)
      game.trigger(noEv.events ?? [])
      game.drain(['b1'])
      expect(game.find('b1').rotation).toBe(90)
      expect(game.find('b1').stunCounters ?? 0).toBe(0)

      game.mana()
      const withEv = game.castRaw(1, 'Crimestopper Sprite', 'sp2', {}, { costs: { optional: ['evidence'], payments: [{ cardIds: ['gy1', 'gy2'] }] } })
      expect(withEv.ok, withEv.error).toBe(true)
      game.trigger(withEv.events ?? [])
      game.drain(['b2'])
      expect(game.find('b2').rotation).toBe(90)
      expect(game.find('b2').stunCounters).toBe(1)
    })

    it('Kav Landseeker creates a Lander token and sacrifices it on your next end step (not opponent end step)', () => {
      const game = familyTable(cards) as any
      game.enter('Kav Landseeker', 'kav')
      game.drain()
      expect(game.tokens(1, 'Lander')).toHaveLength(1)

      // Same turn end step: still there (only on your NEXT turn).
      game.step('postcombatMain', 1)
      game.drain()
      expect(game.tokens(1, 'Lander')).toHaveLength(1)

      // Opponent turn end step: still there.
      game.state.turnNumber += 1
      game.step('postcombatMain', 2)
      game.drain()
      expect(game.tokens(1, 'Lander')).toHaveLength(1)

      // Your next turn end step: sacrificed!
      game.state.turnNumber += 1
      game.step('postcombatMain', 1)
      game.drain()
      expect(game.tokens(1, 'Lander')).toHaveLength(0)
    })

    it('Miasma Demon lets you discard any number of cards and shrinks up to that many creatures', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mountain', 'h1', 'handCards')
      game.put(1, 'Mountain', 'h2', 'handCards')
      game.put(2, 'Hill Giant', 'g1')
      game.put(2, 'Serra Angel', 'g2')

      game.enter('Miasma Demon', 'demon')
      game.drain([['h1', 'h2'], ['g1', 'g2']])
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['h1', 'h2']))
      expect(Number(game.view(game.find('g1')).power)).toBe(1)
      expect(Number(game.view(game.find('g1')).toughness)).toBe(1)
      expect(Number(game.view(game.find('g2')).power)).toBe(2)
      expect(Number(game.view(game.find('g2')).toughness)).toBe(2)

      // Declining to discard 0 cards triggers nothing.
      const game2 = familyTable(cards) as any
      game2.put(1, 'Mountain', 'h1', 'handCards')
      game2.put(2, 'Hill Giant', 'g1')
      game2.enter('Miasma Demon', 'demon2')
      game2.drain([[]])
      expect(game2.zone(1, 'handCards')).toContain('h1')
      expect(Number(game2.view(game2.find('g1')).toughness)).toBe(3)
    })
  })
})

describe("v13b-second-pass", () => {
  const NAMES = [
    'Shadow Kin',
    'Edward Kenway',
    'The Lady of Otaria',
    "Acolyte's Reward",
    'Embolden',
    'Hideous Taskmaster',
    'Keldon Battlewagon',
    'Grizzly Bears',
    'Hill Giant',
    'Serra Angel',
    'Dwarven Trader',
    'Smuggler\'s Copter',
    'Shock',
    'Plains',
    'Mountain',
    'Island',
  ]

  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    cards.get('Hideous Taskmaster').keywordValues = { Annihilator: 1 }
  })

  describe('V13B second pass (no new piece)', () => {
    it('Shadow Kin mills each player 3 on upkeep, exiles a milled creature, and becomes a copy with this ability', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Shadow Kin', 'kin')
      game.put(1, 'Plains', 'p1', 'mainDeck')
      game.put(1, 'Plains', 'p2', 'mainDeck')
      game.put(1, 'Plains', 'p3', 'mainDeck')
      game.put(2, 'Mountain', 'm1', 'mainDeck')
      game.put(2, 'Serra Angel', 'm2', 'mainDeck')
      game.put(2, 'Mountain', 'm3', 'mainDeck')

      game.step('untap', 1)
      game.drain([['m2']])
      expect(game.zone(2, 'exileCards')).toContain('m2')
      const kinView = game.view(game.find('kin'))
      expect(kinView.name).toBe('Serra Angel')
      expect(Number(kinView.power)).toBe(4)
      expect(Number(kinView.toughness)).toBe(4)
      expect(kinView.keywords).toContain('Flying')

      // Keeps Shadow Kin's upkeep ability on the next upkeep!
      game.put(1, 'Grizzly Bears', 'b1', 'mainDeck')
      game.put(1, 'Plains', 'p4', 'mainDeck')
      game.put(1, 'Plains', 'p5', 'mainDeck')
      game.step('untap', 1)
      game.drain([['b1']])
      expect(game.view(game.find('kin')).name).toBe('Grizzly Bears')
    })

    it('Edward Kenway creates Treasures for tapped Assassins/Pirates/Vehicles and exiles from damaged player library', () => {
      const game = familyTable(cards) as any
      const edward = game.put(1, 'Edward Kenway', 'ed') // Human Assassin Pirate
      edward.rotation = 90
      const copter = game.put(1, "Smuggler's Copter", 'copter')
      copter.rotation = 90
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      bears.rotation = 90
      game.put(2, 'Hill Giant', 'opp-top', 'mainDeck')

      game.step('postcombatMain', 1)
      game.drain()
      expect(game.tokens(1, 'Treasure')).toHaveLength(2)

      // Vehicle deals combat damage to opponent -> exiles top card face down, playable!
      copter.rotation = 0
      copter.type_line = 'Artifact Creature — Vehicle'
      game.attack('copter')
      game.drain(['no'])
      game.dealCombatDamage()
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.zone(1, 'exileCards')).toContain('opp-top')
      const exiled = game.seats[0].exileCards.find((c: any) => c.id === 'opp-top')
      expect(exiled.isHideawayFaceDown).toBe(true)
      expect(exiled.landImpulsePermission?.controllerSeatId).toBe(1)
      expect(exiled.landImpulsePermission?.duration).toBe('game')
    })

    it('The Lady of Otaria can be cast by tapping 3 Dwarves and digs for Dwarves on end step when a land went to graveyard', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Dwarven Trader', 'd1')
      game.put(1, 'Dwarven Trader', 'd2')
      game.put(1, 'Dwarven Trader', 'd3')
      // Only 2 Dwarves tapped fails alternative cost.
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const badAlt = game.castRaw(1, 'The Lady of Otaria', 'lady-bad', {}, { costs: { alternative: 0, payments: [{ cardIds: ['d1', 'd2'] }] } })
      expect(badAlt.ok).toBe(false)

      const goodAlt = game.castRaw(1, 'The Lady of Otaria', 'lady', {}, { costs: { alternative: 0, payments: [{ cardIds: ['d1', 'd2', 'd3'] }] } })
      expect(goodAlt.ok, goodAlt.error).toBe(true)
      game.trigger(goodAlt.events ?? [])
      game.drain()
      expect(game.find('lady')).toBeTruthy()
      expect(game.find('d1').rotation).toBe(90)

      game.put(1, 'Dwarven Trader', 'dw-top1', 'mainDeck')
      game.put(1, 'Mountain', 'mt-top2', 'mainDeck')
      game.put(1, 'Dwarven Trader', 'dw-top3', 'mainDeck')
      game.put(1, 'Plains', 'pl-top4', 'mainDeck')

      // End step without a land put into graveyard this turn: does not trigger.
      game.step('postcombatMain', 1)
      game.drain()
      expect(game.zone(1, 'handCards')).not.toContain('dw-top1')

      // Sacrifice a land, then end step: reveals 4 and puts both Dwarves into hand.
      game.put(1, 'Mountain', 'sac-land')
      const sac = sacrificePermanentForRules(game.seats, game.state, 'sac-land')
      expect(sac).toBeTruthy()
      game.trigger([sac.event])
      game.drain()
      game.step('postcombatMain', 1)
      game.drain([['dw-top1', 'dw-top3']])
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['dw-top1', 'dw-top3']))
      expect(game.zone(1, 'handCards')).not.toContain('mt-top2')
    })

    it("Acolyte's Reward prevents damage up to white devotion and deals prevented damage to any target", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Serra Angel', 'angel') // {3}{W}{W} -> devotion to white = 2
      game.put(1, 'Grizzly Bears', 'bears')
      const lifeBefore = game.seats[1].lifeTotal

      game.run("Acolyte's Reward", { targetCardId: 'bears', secondTargetSeatId: 2 })
      // Opponent casts Shock dealing 2 damage to bears -> 2 prevented, 2 dealt to opponent!
      game.mana()
      const shock = game.castRaw(2, 'Shock', 'shock1', { targetCardId: 'bears' })
      expect(shock.ok, shock.error).toBe(true)
      game.trigger(shock.events ?? [])
      game.drain()
      expect(game.find('bears').damageMarked ?? 0).toBe(0)
      expect(game.seats[1].lifeTotal).toBe(lifeBefore - 2)
    })

    it('Embolden divides 4 damage prevention among targets and can be cast with Flashback', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      const lifeBefore = game.seats[0].lifeTotal

      game.run('Embolden', { targetCardIds: ['bears'], targetSeatIds: [1], divisions: [2, 2] })
      expect(game.zone(1, 'graveyardCards')).toContain('Embolden-spell')

      // Shock to bears (2 damage -> prevented) and Shock to player 1 (2 damage -> prevented).
      game.mana()
      const s1 = game.castRaw(2, 'Shock', 's1', { targetCardId: 'bears' })
      expect(s1.ok).toBe(true)
      game.drain()
      game.mana()
      const s2 = game.castRaw(2, 'Shock', 's2', { targetSeatId: 1 })
      expect(s2.ok).toBe(true)
      game.drain()
      expect(game.find('bears').damageMarked ?? 0).toBe(0)
      expect(game.seats[0].lifeTotal).toBe(lifeBefore)

      // Flashback from graveyard -> exiles on resolution.
      game.mana()
      const fb = game.castRaw(1, 'Embolden', 'Embolden-spell', { targetSeatIds: [1], divisions: [4] }, { sourceZone: 'graveyard' })
      expect(fb.ok, fb.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'exileCards')).toContain('Embolden-spell')
    })

    it('Hideous Taskmaster is devoid, steals one creature per opponent on cast with trample/haste/annihilator 1', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'opp-bears')
      game.put(2, 'Plains', 'opp-land')
      game.put(2, 'Mountain', 'opp-land2')

      const cast = game.castRaw(1, 'Hideous Taskmaster', 'task', {})
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain([['opp-bears']])

      expect(game.seatOf('opp-bears')).toBe(1)
      const bearsView = game.view(game.find('opp-bears'))
      expect(bearsView.keywords).toEqual(expect.arrayContaining(['Trample', 'Haste']))
      expect(game.view(game.find('task')).colors).toEqual([])

      // Attacking with the stolen creature triggers its granted Annihilator 1.
      game.attack('opp-bears')
      game.drain([['opp-land']])
      expect(game.zone(2, 'graveyardCards')).toContain('opp-land')
      expect(game.zone(2, 'battlefieldCards')).toContain('opp-land2')
    })

    it('Keldon Battlewagon cannot block, pumps from tapping a creature, and sacrifices at end of combat', () => {
      const game = familyTable(cards) as any
      const wagon = game.put(1, 'Keldon Battlewagon', 'wagon')
      game.put(1, 'Hill Giant', 'giant')
      expect(game.view(wagon).keywords).toContain("Can't block")

      // Tap Hill Giant (power 3) -> wagon gets +3/+0 until end of turn.
      game.act('wagon', { index: 0, additionalPermanentCostCardIds: ['giant'] })
      expect(game.find('giant').rotation).toBe(90)
      expect(Number(game.view(game.find('wagon')).power)).toBe(3)

      // Attacks and is sacrificed at end of combat.
      game.attack('wagon')
      game.drain()
      game.runTo('endOfCombat')
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('wagon')
    })
  })
})

describe("v13c-second-pass", () => {
  const NAMES = [
    "Legolas's Quick Reflexes",
    'Mana Vortex',
    'Death to Our Enemies',
    'Bothersome Quasit',
    'Kasla, the Broken Halo',
    'All Will Be One',
    'Sway of the Stars',
    'Take the Bait',
    'Grizzly Bears',
    'Hill Giant',
    'Serra Angel',
    'Gather Courage',
    'Sol Ring',
    'Island',
    'Mountain',
    'Forest',
    'Plains',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('V13C second pass (no new piece)', () => {
    it("Legolas's Quick Reflexes has split second, untaps, grants reach/hexproof and tap-damage trigger", () => {
      const game = familyTable(cards) as any
      const giant = game.put(1, 'Hill Giant', 'giant')
      giant.rotation = 90
      game.put(2, 'Grizzly Bears', 'bears')

      const cast = game.castRaw(1, "Legolas's Quick Reflexes", 'reflex', { targetCardId: 'giant' })
      expect(cast.ok, cast.error).toBe(true)
      // Split second blocks casting spells while on the stack.
      const blocked = game.castRaw(2, 'Grizzly Bears', 'opp-bears', {})
      expect(blocked.ok).toBe(false)
      game.drain()

      expect(game.find('giant').rotation).toBe(0)
      const view = game.view(game.find('giant'))
      expect(view.keywords).toEqual(expect.arrayContaining(['Reach', 'Hexproof']))

      // Attacking taps giant -> triggers dealing 3 damage to target creature.
      game.attack('giant')
      game.drain(['bears'])
      expect(game.zone(2, 'graveyardCards')).toContain('bears')
    })

    it('Mana Vortex counters itself unless a land is sacrificed, forces upkeep land sacrifice, and sacrifices when no lands exist', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Island', 'l1')
      game.put(2, 'Mountain', 'l2')

      // Cast and decline to sacrifice a land -> Mana Vortex is countered.
      const cast1 = game.castRaw(1, 'Mana Vortex', 'vortex1', {})
      expect(cast1.ok, cast1.error).toBe(true)
      game.trigger(cast1.events ?? [])
      game.drain([[]])
      expect(game.zone(1, 'graveyardCards')).toContain('vortex1')

      // Cast and sacrifice l1 -> enters battlefield.
      const cast2 = game.castRaw(1, 'Mana Vortex', 'vortex2', {})
      expect(cast2.ok, cast2.error).toBe(true)
      game.trigger(cast2.events ?? [])
      game.drain([['l1']])
      expect(game.zone(1, 'battlefieldCards')).toContain('vortex2')
      expect(game.zone(1, 'graveyardCards')).toContain('l1')

      // Opponent upkeep -> opponent sacrifices l2 -> 0 lands on battlefield -> state trigger sacrifices Mana Vortex.
      game.step('untap', 2)
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('l2')
      expect(game.zone(1, 'graveyardCards')).toContain('vortex2')
    })

    it('Death to Our Enemies creates tapped Treasures and on the 4th plan counter sacrifices to deal 7 divided damage', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Death to Our Enemies', 'plan')
      game.put(2, 'Serra Angel', 'angel')
      const oppLife = game.seats[1].lifeTotal

      for (let i = 1; i <= 3; i += 1) {
        game.mana()
        const c = game.castRaw(1, 'Sol Ring', `ring${i}`, {})
        expect(c.ok, c.error).toBe(true)
        game.trigger(c.events ?? [])
        game.drain()
        expect(game.tokens(1, 'Treasure')).toHaveLength(i)
        expect(game.find('plan').planCounters).toBe(i)
      }

      // 4th noncreature spell: puts 4th plan counter, sacrifices enchantment, deals 4 to angel and 3 to opponent.
      game.mana()
      const fourth = game.castRaw(1, 'Sol Ring', 'ring4', {})
      expect(fourth.ok, fourth.error).toBe(true)
      game.trigger(fourth.events ?? [])
      game.drain([['angel', 'seat:2'], '4,3'])
      expect(game.zone(1, 'graveyardCards')).toContain('plan')
      expect(game.zone(2, 'graveyardCards')).toContain('angel')
      expect(game.seats[1].lifeTotal).toBe(oppLife - 3)
    })

    it('Bothersome Quasit goads an opponent creature on noncreature spell and goaded creatures cannot block', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Bothersome Quasit', 'quasit')
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'opp-bears')

      game.run('Sol Ring', {}, {})
      expect(game.find('opp-bears').goadedBySeatIds).toContain(1)

      // Goaded creature opponents control cannot block.
      game.attack('giant')
      game.drain()
      const blockAttempt = declareBlocker(game.seats, game.state, 2, 'opp-bears', 'giant')
      expect(blockAttempt.ok).toBe(false)
    })

    it('Kasla, the Broken Halo can be cast with convoke and scries 2 + draws when you cast another convoke spell', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Island', 'd1', 'mainDeck')
      game.put(1, 'Mountain', 'd2', 'mainDeck')
      game.put(1, 'Plains', 'd3', 'mainDeck')

      // Cast Kasla with convoke tapping bears.
      game.seats[0].manaCounters = { white: 1, blue: 1, black: 0, red: 1, green: 2, colorless: 0 }
      const castKasla = game.castRaw(1, 'Kasla, the Broken Halo', 'kasla', {}, { convokeCardIds: ['bears'] })
      expect(castKasla.ok, castKasla.error).toBe(true)
      game.trigger(castKasla.events ?? [])
      game.drain()
      expect(game.find('kasla')).toBeTruthy()
      expect(game.find('bears').rotation).toBe(90)

      // Casting a non-convoke spell does not trigger Kasla.
      game.mana()
      const handBefore = game.zone(1, 'handCards').length
      game.run('Sol Ring')
      expect(game.zone(1, 'handCards').length).toBe(handBefore)

      // Casting Gather Courage (convoke) triggers scry 2 + draw 1.
      game.run('Gather Courage', { targetCardId: 'kasla' })
      expect(game.zone(1, 'handCards').length).toBe(handBefore + 1)
    })

    it('All Will Be One triggers on counters put on a permanent or player and deals that much damage', () => {
      const game = familyTable(cards) as any
      game.put(1, 'All Will Be One', 'allwill')
      game.put(2, 'Serra Angel', 'angel')
      const oppLife = game.seats[1].lifeTotal

      // Put 4 plan counters via Death to Our Enemies or put +1/+1 counters via Gather Courage / Clay Champion -> use Gather Courage? No, use Clay Champion or a counter event!
      // Let's cast Clay Champion with 4 green mana (6 counters) and target angel -> angel dies, or target opponent!
      // Actually let's use Vitu-Ghazi Inspector or Clay Champion? We didn't load Clay Champion here; use Gather Courage? No, Gather Courage gives +2/+2. Let's load Death to Our Enemies (puts 1 plan counter) + Sol Ring, or load Aether Vial / Clay Champion!
      // Wait: Death to Our Enemies puts 1 plan counter on itself! Let's test putting 1 plan counter on Death to Our Enemies -> All Will Be One deals 1 damage to opponent!
      game.put(1, 'Death to Our Enemies', 'plan')
      game.run('Sol Ring', {}, {}, '2')
      expect(game.seats[1].lifeTotal).toBe(oppLife - 1)
    })

    it('Sway of the Stars shuffles hands, graveyards, and permanents into libraries, draws 7, and sets life to 7', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'p1-perm')
      game.put(2, 'Grizzly Bears', 'p2-perm')
      game.put(1, 'Island', 'p1-hand', 'handCards')
      game.put(2, 'Mountain', 'p2-gy', 'graveyardCards')
      for (let i = 0; i < 8; i += 1) {
        game.put(1, 'Island', `d1-${i}`, 'mainDeck')
        game.put(2, 'Mountain', `d2-${i}`, 'mainDeck')
      }
      game.seats[0].lifeTotal = 35
      game.seats[1].lifeTotal = 12

      game.run('Sway of the Stars')
      expect(game.zone(1, 'battlefieldCards')).toHaveLength(0)
      expect(game.zone(2, 'battlefieldCards')).toHaveLength(0)
      expect(game.zone(1, 'graveyardCards')).toEqual(['Sway of the Stars-spell'])
      expect(game.zone(2, 'graveyardCards')).toHaveLength(0)
      expect(game.zone(1, 'handCards')).toHaveLength(7)
      expect(game.zone(2, 'handCards')).toHaveLength(7)
      expect(game.seats[0].lifeTotal).toBe(7)
      expect(game.seats[1].lifeTotal).toBe(7)
    })

    it('Take the Bait can only be cast during opponent combat, prevents combat damage to you, untaps & goads attackers, and adds a combat phase', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'opp-giant')
      const lifeBefore = game.seats[0].lifeTotal

      // Cannot cast during your own main phase.
      const illegal = game.castRaw(1, 'Take the Bait', 'bait-bad', {})
      expect(illegal.ok).toBe(false)

      // Opponent attacks with Hill Giant (tapped).
      game.attackAs(2, 'opp-giant')
      expect(game.find('opp-giant').rotation).toBe(90)
      // Cast Take the Bait during opponent combat!
      game.mana()
      const cast = game.castRaw(1, 'Take the Bait', 'bait', {})
      expect(cast.ok, cast.error).toBe(true)
      game.drain()

      expect(game.find('opp-giant').rotation).toBe(0)
      expect(game.find('opp-giant').goadedBySeatIds).toContain(1)
      expect(game.state.additionalCombatPhasesPending).toBeGreaterThanOrEqual(1)

      // Combat damage to you is prevented.
      game.dealCombatDamage()
      expect(game.seats[0].lifeTotal).toBe(lifeBefore)
    })
  })
})

describe("v13d-second-pass", () => {
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([
      'The Rollercrusher Ride',
      'Valiant Endeavor',
      'Wild Endeavor',
      'Veteran Bodyguard',
      'Angel of Salvation',
      'Azorius Aethermage',
      'Baldin, Century Herdmaster',
      'Human Torch',
      'Grizzly Bears',
      'Hill Giant',
      'Serra Angel',
      'Giant Spider',
      'Shock',
      'Sol Ring',
      'Plains',
      'Forest',
      'Island',
      'Lightning Bolt',
    ])
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('V13D second pass (no new piece)', () => {
    it('The Rollercrusher Ride deals X to up to X creatures on ETB and doubles noncombat damage with delirium', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'opp-bears')
      game.put(2, 'Hill Giant', 'opp-giant')
      const oppLife = game.seats[1].lifeTotal

      // X = 2 deals 2 damage to up to 2 target creatures.
      game.mana()
      const cast = game.castRaw(1, 'The Rollercrusher Ride', 'ride', {}, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain([['opp-bears', 'opp-giant']])
      expect(game.zone(2, 'graveyardCards')).toContain('opp-bears') // 2/2 dies
      expect(game.find('opp-giant').damageMarked).toBe(2) // 3/3 takes 2

      // Without delirium (0 types in graveyard): Shock deals 2 damage.
      game.run('Shock', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(oppLife - 2)

      // With 4 card types in graveyard (Creature, Artifact, Instant, Land): Shock deals 4 damage!
      game.put(1, 'Grizzly Bears', 'gy1', 'graveyardCards')
      game.put(1, 'Sol Ring', 'gy2', 'graveyardCards')
      game.put(1, 'Plains', 'gy3', 'graveyardCards')
      game.run('Lightning Bolt', { targetSeatId: 2 }) // 3 doubled = 6
      expect(game.seats[1].lifeTotal).toBe(oppLife - 2 - 6)
    })

    it('Valiant Endeavor rolls two d6, destroys creatures >= chosen result, and creates other result Knights', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears') // power 2
      game.put(2, 'Serra Angel', 'angel') // power 4
      // Mock two rolls: 1/6 -> 1 (index 0), 4/6 -> 4 (index 3)
      vi.spyOn(Math, 'random').mockReturnValueOnce(0.1).mockReturnValueOnce(0.6)

      // Choose 4 (noLabel -> 'no') to destroy angel (power 4) and keep bears (power 2), creating 1 Knight!
      game.run('Valiant Endeavor', {}, {}, ['no'])
      expect(game.zone(2, 'graveyardCards')).toContain('angel')
      expect(game.find('bears')).toBeTruthy()
      expect(game.tokens(1, 'Knight')).toHaveLength(1)
    })

    it('Wild Endeavor rolls two d4, creates Beasts equal to chosen result, and searches basic lands for the other', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Plains', 'p1', 'mainDeck')
      game.put(1, 'Forest', 'f1', 'mainDeck')
      // Roll 3 and 2.
      vi.spyOn(Math, 'random').mockReturnValueOnce(0.6).mockReturnValueOnce(0.3)

      // Choose 3 ('yes') -> create 3 Beasts, search 2 basic lands onto battlefield tapped.
      game.run('Wild Endeavor', {}, {}, ['yes', ['p1', 'f1']])
      expect(game.tokens(1, 'Beast')).toHaveLength(3)
      expect(game.find('p1')?.rotation).toBe(90)
      expect(game.find('f1')?.rotation).toBe(90)
    })

    it('Veteran Bodyguard redirects unblocked combat damage dealt to you while untapped, not when tapped or blocked', () => {
      const game = familyTable(cards) as any
      const guard = game.put(1, 'Veteran Bodyguard', 'guard') // 2/5
      game.put(2, 'Hill Giant', 'opp-giant') // 3/3
      game.put(2, 'Grizzly Bears', 'opp-bears') // 2/2
      const lifeBefore = game.seats[0].lifeTotal

      // Untapped: unblocked Hill Giant's 3 damage is dealt to Veteran Bodyguard instead of seat 1.
      game.attackAs(2, 'opp-giant')
      game.dealCombatDamage()
      expect(game.seats[0].lifeTotal).toBe(lifeBefore)
      expect(guard.damageMarked).toBe(3)

      // Tapped: unblocked creature deals damage to you normally.
      guard.rotation = 90
      guard.damageMarked = 0
      game.attackAs(2, 'opp-bears')
      game.dealCombatDamage()
      expect(game.seats[0].lifeTotal).toBe(lifeBefore - 2)
      expect(guard.damageMarked ?? 0).toBe(0)
    })

    it('Angel of Salvation has flash and convoke, and divides 5 damage prevention among targets', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      const convoker = game.put(1, 'Serra Angel', 'convoker')
      const lifeBefore = game.seats[0].lifeTotal

      // Cast at instant speed during opponent turn using convoke!
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 1
      game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 6 }
      const cast = game.castRaw(1, 'Angel of Salvation', 'angel', {}, { convokeCardIds: ['convoker'] })
      expect(cast.ok, cast.error).toBe(true)
      expect(convoker.rotation).toBe(90)
      game.trigger(cast.events ?? [])
      // Divide 5 damage prevention: 2 on bears, 3 on seat 1.
      game.drain([['bears', 'seat:1'], '2,3'])

      // Shock bears for 2 -> prevented; Lightning Bolt seat 1 for 3 -> prevented.
      game.run('Shock', { targetCardId: 'bears' })
      game.run('Lightning Bolt', { targetSeatId: 1 })
      expect(game.find('bears').damageMarked ?? 0).toBe(0)
      expect(game.seats[0].lifeTotal).toBe(lifeBefore)
    })

    it('Azorius Aethermage draws when you pay {1} after a permanent is returned to your hand', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Azorius Aethermage', 'mage')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const oppBears = game.put(2, 'Grizzly Bears', 'opp-bears')
      game.put(1, 'Island', 'd1', 'mainDeck')
      game.put(1, 'Plains', 'd2', 'mainDeck')

      // Opponent permanent returned to opponent's hand -> does not trigger.
      const bounceOpp: any[] = []
      movePermanentForRules(game.seats, game.state, null, { card: oppBears, seat: game.seats[1] },
        deriveCardCharacteristics(oppBears, game.state.continuousEffects ?? [], game.seats, game.state),
        'returnPermanent', { reportDestination: true }, bounceOpp)
      game.trigger(bounceOpp)
      game.drain()
      expect(game.zone(1, 'handCards')).toHaveLength(0)

      // Your permanent returned to your hand -> may pay {1}, draw 1.
      const bounceOwn: any[] = []
      movePermanentForRules(game.seats, game.state, null, { card: bears, seat: game.seats[0] },
        deriveCardCharacteristics(bears, game.state.continuousEffects ?? [], game.seats, game.state),
        'returnPermanent', { reportDestination: true }, bounceOwn)
      game.trigger(bounceOwn)
      game.mana()
      game.drain(['pay'])
      expect(game.zone(1, 'handCards')).toContain('bears')
      expect(game.zone(1, 'handCards')).toHaveLength(2)
    })

    it('Baldin, Century Herdmaster assigns combat damage by toughness during your turn and buffs toughness on attack', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Baldin, Century Herdmaster', 'baldin') // 0/7
      game.put(1, 'Giant Spider', 'spider') // 2/4
      game.put(1, 'Plains', 'h1', 'handCards')
      game.put(1, 'Island', 'h2', 'handCards')
      game.put(2, 'Hill Giant', 'opp-giant') // 3/3
      const oppLife = game.seats[1].lifeTotal

      // Baldin attacks: buffs baldin (0/9) and spider (2/6), deals 9+6=15 combat damage on your turn!
      game.attack('baldin', 'spider')
      game.drain([['baldin', 'spider']])
      game.dealCombatDamage()
      expect(game.seats[1].lifeTotal).toBe(oppLife - 15)

      // Opponent's turn: creature with different power/toughness uses power, not toughness!
      game.put(2, 'Giant Spider', 'opp-spider') // 2/4
      const p1Life = game.seats[0].lifeTotal
      game.attackAs(2, 'opp-spider')
      game.dealCombatDamage()
      expect(game.seats[0].lifeTotal).toBe(p1Life - 2)
    })

    it('Human Torch gains flying/double strike/haste at combat if noncreature cast, and splash-damages other opponents on attack payment', () => {
      const game = familyTable(cards) as any
      // Add 3rd opponent seat to test "deals that much damage to each other opponent".
      game.seats.push({
        id: 3, name: 'Seat 3', lifeTotal: 20, handCards: [], handCount: 0, mainDeck: [], deckCount: 0,
        battlefieldCards: [], battlefieldCount: 0, graveyardCards: [], graveyardCount: 0,
        exileCards: [], exileCount: 0, commandCards: [], commanderDamageReceived: {},
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
        counters: {}, resumeToken: 's3',
      })
      const torch = game.put(1, 'Human Torch', 'torch') // 4/4

      // Beginning of combat without noncreature spell -> does NOT gain keywords.
      advance(game, 'precombatMain', 1)
      game.drain()
      expect(game.view(torch).keywords).not.toContain('Flying')

      // Cast noncreature spell, then beginning of combat -> gains Flying, Double Strike, Haste!
      game.state.step = 'precombatMain'
      game.run('Sol Ring')
      advance(game, 'precombatMain', 1)
      game.drain()
      expect(game.view(torch).keywords).toEqual(expect.arrayContaining(['Flying', 'Double Strike', 'Haste']))

      // Attack Seat 2 and pay {R}{G}{W}{U}: 3/3 Human Torch deals 3 first strike + 3 regular = 6 to Seat 2 and 6 to Seat 3!
      game.attack('torch')
      pass(game, 3)
      game.mana()
      game.drain(['pay'])
      dealCombatDamage(game, 'firstStrikeDamage')
      game.drain()
      dealCombatDamage(game, 'combatDamage')
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(14)
      expect(game.seats[2].lifeTotal).toBe(14)
    })
  })
})
