// Consolidated test suite (11 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { activateLandAbility, tapBasicLandForMana, resolveWardPayment, castSpell as __imp_castSpell_1 } from '../server/rules-engine.mjs'
import { declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { refreshBattlefieldRuleEffects, getBattlefieldTriggeredAbilities, getCardSpellDefinition, getCardSpell } from '../server/card-rules.mjs'
import { advance, runTo, pass } from './support/combat-table'
import { castSpell } from '../server/rules-casting.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'

describe("a3f-nth-counter", () => {
  // A3F: "when the Nth counter is put on" (Shang-Chi and the Ten Rings, Villainous Syndication).
  const NAMES = ['Shang-Chi and the Ten Rings', 'Villainous Syndication', 'Grizzly Bears', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const putCounters = (game: any, amount: number) => {
    const card = game.find('shang')
    card.plusOneCounters = (card.plusOneCounters ?? 0) + amount
    game.trigger([{ type: 'counter-added', cardId: 'shang', seatId: 1, counterType: '+1/+1', amount }])
    game.drain()
  }

  describe('A3F tenth counter', () => {
    it('draws five and gains 5 life when the tenth counter is put on, and only then', () => {
      const game = familyTable(cards) as any
      const shang = game.put(1, 'Shang-Chi and the Ten Rings', 'shang'); shang.plusOneCounters = 8; shang.showPlusOneCounters = true
      for (let index = 0; index < 8; index += 1) game.put(1, 'Shang-Chi and the Ten Rings', `lib${index}`, 'mainDeck')
      const hand = game.seats[0].handCards.length
      putCounters(game, 1)
      expect(game.seats[0].handCards.length).toBe(hand)
      putCounters(game, 1)
      expect(game.seats[0].handCards.length).toBe(hand + 5)
      expect(game.seats[0].lifeTotal).toBe(25)
      putCounters(game, 1)
      expect(game.seats[0].lifeTotal).toBe(25)
    })
    it('triggers when a larger putting passes ten', () => {
      const game = familyTable(cards) as any
      const shang = game.put(1, 'Shang-Chi and the Ten Rings', 'shang'); shang.plusOneCounters = 7
      putCounters(game, 4)
      expect(game.seats[0].lifeTotal).toBe(25)
    })
  })


  describe('A3F Shang-Chi draw trigger', () => {
    it('puts a +1/+1 counter when you draw, but not when an opponent draws', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Shang-Chi and the Ten Rings', 'shang')
      game.trigger([{ type: 'card-drawn', seatId: 2, cardId: 'x' }]); game.drain()
      expect(game.find('shang').plusOneCounters ?? 0).toBe(0)
      game.trigger([{ type: 'card-drawn', seatId: 1, cardId: 'y' }]); game.drain()
      expect(game.find('shang').plusOneCounters).toBe(1)
    })
  })

  describe('A3F Villainous Syndication', () => {
    it('puts a plan counter for each tapped Villain; the fourth sacrifices it and returns a creature card', () => {
      const game = familyTable(cards) as any
      const villain = game.put(1, 'Grizzly Bears', 'villain'); villain.type_line = 'Creature — Human Villain'
      const syn = game.put(1, 'Villainous Syndication', 'syn'); syn.planCounters = 3
      game.put(1, 'Hill Giant', 'dead', 'graveyardCards')
      game.state.step = 'precombatMain'
      game.act('syn', { index: 0, costPayments: [{ cardIds: ['villain'] }] }, ['dead'])
      expect(game.zone(1, 'battlefieldCards')).not.toContain('syn')
      expect(game.zone(1, 'battlefieldCards')).toContain('dead')
      expect(game.find('villain').rotation).toBe(90)
    })
    it('does nothing at the third counter', () => {
      const game = familyTable(cards) as any
      const villain = game.put(1, 'Grizzly Bears', 'villain'); villain.type_line = 'Creature — Human Villain'
      const syn = game.put(1, 'Villainous Syndication', 'syn'); syn.planCounters = 1
      game.put(1, 'Hill Giant', 'dead', 'graveyardCards')
      game.state.step = 'precombatMain'
      game.act('syn', { index: 0, costPayments: [{ cardIds: ['villain'] }] })
      expect(game.zone(1, 'battlefieldCards')).toContain('syn')
      expect(game.find('syn').planCounters).toBe(2)
    })
    it('cannot be activated outside a main phase or without an untapped Villain', () => {
      const game = familyTable(cards) as any
      const villain = game.put(1, 'Grizzly Bears', 'villain'); villain.type_line = 'Creature — Human Villain'
      game.put(1, 'Villainous Syndication', 'syn')
      game.state.step = 'declareAttackers'
      expect(game.activate('syn', { index: 0, costPayments: [{ cardIds: ['villain'] }] }).ok).toBe(false)
      game.state.step = 'precombatMain'
      villain.rotation = 90
      expect(game.activate('syn', { index: 0, costPayments: [{ cardIds: ['villain'] }] }).ok).toBe(false)
    })
  })
})

describe("a3g-toughness-greater-than-power", () => {
  // A3G: Immobilizer Eldrazi (the toughnessGreaterThanPower filter).
  const NAMES = ['Immobilizer Eldrazi', 'Grizzly Bears', 'Wall of Omens', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('A3G toughness greater than power', () => {
    it('stops each creature with toughness greater than its power from blocking this turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Immobilizer Eldrazi', 'eldrazi'); game.put(2, 'Wall of Omens', 'wall'); game.put(2, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant')
      game.act('eldrazi', { index: 0 })
      expect(game.find('wall').cantBlockTurnNumber).toBe(game.state.turnNumber)
      expect(game.find('bears').cantBlockTurnNumber).toBeUndefined()
      expect(game.find('giant').cantBlockTurnNumber).toBeUndefined()
    })
    it('includes your own creatures with toughness greater than power', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Immobilizer Eldrazi', 'eldrazi'); game.put(1, 'Wall of Omens', 'mine')
      game.act('eldrazi', { index: 0 })
      expect(game.find('mine').cantBlockTurnNumber).toBe(game.state.turnNumber)
    })
  })
})

describe("a4a-existing-pieces", () => {
  // A4A: Gyrus, Waker of Corpses; The Scarab God; Jyoti, Moag Ancient; Spectral Grasp.
  const NAMES = [
    'Gyrus, Waker of Corpses', 'The Scarab God', 'Jyoti, Moag Ancient', 'Spectral Grasp',
    'Grizzly Bears', 'Craw Wurm', 'Walking Corpse', 'Air Elemental', 'Island', 'Forest', 'Jace Beleren',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const totalMana = (game: any) => Object.values(game.seats[0].manaCounters).reduce((s: number, n: any) => s + n, 0) as number

  describe('A4A Gyrus, Waker of Corpses', () => {
    it('enters with +1/+1 counters equal to mana spent to cast it (X=0 -> 3; X=2 -> 5)', () => {
      const g0 = familyTable(cards) as any
      g0.mana(); const b0 = totalMana(g0)
      const c0 = g0.cast('Gyrus, Waker of Corpses', {}, { xValue: 0 }); expect(c0.ok, c0.error).toBe(true)
      expect(b0 - totalMana(g0)).toBe(3)
      g0.trigger(c0.events ?? []); g0.drain()
      expect(g0.find('Gyrus, Waker of Corpses-spell').plusOneCounters).toBe(3)
      expect(g0.view(g0.find('Gyrus, Waker of Corpses-spell')).power).toBe(3)

      const g2 = familyTable(cards) as any
      g2.mana(); const b2 = totalMana(g2)
      const c2 = g2.cast('Gyrus, Waker of Corpses', {}, { xValue: 2 }); expect(c2.ok, c2.error).toBe(true)
      expect(b2 - totalMana(g2)).toBe(5)
      g2.trigger(c2.events ?? []); g2.drain()
      expect(g2.find('Gyrus, Waker of Corpses-spell').plusOneCounters).toBe(5)
      expect(g2.view(g2.find('Gyrus, Waker of Corpses-spell')).power).toBe(5)
    })

    it('attacks: only targets creature card with lesser power in your graveyard; exiles, creates tapped attacking token copy, exiles token at end of combat; declining leaves card in graveyard', () => {
      const game = familyTable(cards) as any
      const gyrus = game.put(1, 'Gyrus, Waker of Corpses', 'gyrus')
      gyrus.plusOneCounters = 3 // power 3
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards') // power 2 (< 3: legal)
      game.put(1, 'Craw Wurm', 'wurm', 'graveyardCards') // power 6 (>= 3: illegal)
      game.put(2, 'Grizzly Bears', 'oppBears', 'graveyardCards') // opponent's gy: illegal

      game.attack('gyrus')
      // Only bears is offered (lesser power and your graveyard)
      expect(game.offered()).toEqual(['bears'])
      // Accept target 'bears', accept 'yes' to exile (single opponent: auto-attacks seat 2)
      game.drain(['bears', 'yes'])

      expect(game.zone(1, 'exileCards')).toContain('bears')
      const copies = game.seats[0].battlefieldCards.filter((c: any) => c.isToken && c.name === 'Grizzly Bears')
      expect(copies).toHaveLength(1)
      expect(copies[0].rotation).toBe(90)
      expect(game.state.attackers?.some((a: any) => a.cardId === copies[0].id)).toBe(true)

      // Advance to end of combat: token copy is exiled
      runTo(game, 'endOfCombat'); game.drain()
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.isToken && c.name === 'Grizzly Bears')).toHaveLength(0)

      // Declining "you may": card stays in graveyard, no token created
      const decline = familyTable(cards) as any
      const g = decline.put(1, 'Gyrus, Waker of Corpses', 'gyrus')
      g.plusOneCounters = 3
      decline.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      decline.attack('gyrus')
      decline.drain(['bears', 'no'])
      expect(decline.zone(1, 'graveyardCards')).toContain('bears')
      expect(decline.seats[0].battlefieldCards.filter((c: any) => c.isToken)).toHaveLength(0)
    })
  })

  describe('A4A The Scarab God', () => {
    it('upkeep: each opponent loses X life and you scry X for Zombies you control (tested with 2 Zombies)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'The Scarab God', 'god')
      game.put(1, 'Walking Corpse', 'z1')
      game.put(1, 'Walking Corpse', 'z2')
      game.put(2, 'Walking Corpse', 'oppZ')
      const lifeBefore = game.seats[1].lifeTotal
      advance(game, 'untap', 1)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(lifeBefore - 2)
      expect(game.seats[0].lifeTotal).toBe(20)
    })

    it('activated {2}{U}{B}: exiles creature from any graveyard, creates 4/4 black Zombie copy; refuses without mana or on noncreature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'The Scarab God', 'god')
      game.put(2, 'Air Elemental', 'elem', 'graveyardCards')
      game.put(2, 'Island', 'land', 'graveyardCards')
      // Refusal without mana
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const noMana = activateLandAbility(game.seats, game.state, 1, 'god', 0, 'elem') as any
      expect(noMana.ok).toBe(false)
      // Refusal on noncreature card
      game.mana()
      const badTarget = activateLandAbility(game.seats, game.state, 1, 'god', 0, 'land') as any
      expect(badTarget.ok).toBe(false)
      // Valid activation on opponent's Air Elemental
      const before = totalMana(game)
      const ok = activateLandAbility(game.seats, game.state, 1, 'god', 0, 'elem') as any
      expect(ok.ok, ok.error).toBe(true)
      expect(before - totalMana(game)).toBe(4)
      game.trigger(ok.events ?? []); game.drain()
      expect(game.zone(2, 'exileCards')).toContain('elem')
      const copies = game.seats[0].battlefieldCards.filter((c: any) => c.isToken && c.name === 'Air Elemental')
      expect(copies).toHaveLength(1)
      const view = game.view(copies[0])
      expect([view.power, view.toughness]).toEqual([4, 4])
      expect(view.colors).toEqual(['B'])
      expect(view.typeLine).toMatch(/Creature — Zombie/)
      expect(view.typeLine).not.toMatch(/Elemental/)
      expect((view.keywords ?? []).map((k: string) => k.toLowerCase())).toContain('flying')
    })

    it('dies: returns to owner hand at beginning of next end step', () => {
      const game = familyTable(cards) as any
      game.put(1, 'The Scarab God', 'god')
      game.state.step = 'precombatMain'; game.state.activeSeatId = 1; game.state.prioritySeatId = 1
      game.kill('god'); game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('god')
      runTo(game, 'endStep'); game.drain()
      expect(game.zone(1, 'handCards')).toContain('god')
    })
  })

  describe('A4A Jyoti, Moag Ancient', () => {
    it('enters: creates 1/1 green Forest Dryad land creature tokens for each commander cast (2 casts -> 2 tokens; 0 casts -> 0 tokens); each combat pumps land creatures by Jyoti power', () => {
      const g0 = familyTable(cards) as any
      g0.run('Jyoti, Moag Ancient')
      expect(g0.tokens(1, 'Forest Dryad')).toHaveLength(0)

      const game = familyTable(cards) as any
      game.seats[0].commanderCastCounts = { cmd1: 2 }
      game.run('Jyoti, Moag Ancient')
      const dryads = game.tokens(1, 'Forest Dryad')
      expect(dryads).toHaveLength(2)
      expect(game.view(dryads[0]).typeLine).toMatch(/Land Creature — Forest Dryad/)
      expect([game.view(dryads[0]).power, game.view(dryads[0]).toughness]).toEqual([1, 1])

      // Non-land creature is NOT pumped; land creatures ARE pumped by Jyoti's power (2)
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Forest', 'forest')
      game.state.step = 'precombatMain'; game.state.activeSeatId = 1; game.state.prioritySeatId = 1
      runTo(game, 'beginningOfCombat'); game.drain()
      expect([game.view(dryads[0]).power, game.view(dryads[0]).toughness]).toEqual([3, 3])
      expect([game.view(game.find('bears')).power, game.view(game.find('bears')).toughness]).toEqual([2, 2])

      // Affected by summoning sickness (cannot attack on the turn they entered)
      advance(game, 'beginningOfCombat', 1)
      const sickAtk = declareAttacker(game.seats, game.state, 1, dryads[0].id, 2) as any
      expect(sickAtk.ok).toBe(false)

      // Ends at end of turn, and the Forest Dryad can tap for {G}
      advance(game, 'endStep', 1)
      game.endTurn()
      expect([game.view(dryads[0]).power, game.view(dryads[0]).toughness]).toEqual([1, 1])
      dryads[0].enteredTurnNumber = 0
      game.state.prioritySeatId = 1
      const greenBefore = game.seats[0].manaCounters.green
      const tapOk = tapBasicLandForMana(game.seats, game.state, 1, dryads[0].id) as any
      expect(tapOk.ok, tapOk.error).toBe(true)
      expect(game.seats[0].manaCounters.green).toBe(greenBefore + 1)
    })
  })

  describe('A4A Spectral Grasp', () => {
    it('enchanted creature cannot attack Aura controller or their planeswalkers, and cannot block Aura controller creatures', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'oppBears')
      game.put(1, 'Jace Beleren', 'jace')
      game.put(1, 'Grizzly Bears', 'myBears')
      game.run('Spectral Grasp', { targetCardId: 'oppBears' })

      // Seat 2's turn: oppBears cannot attack seat 1 or seat 1's planeswalker
      advance(game, 'beginningOfCombat', 2)
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const atk1 = declareAttacker(game.seats, game.state, 2, 'oppBears', 1) as any
      expect(atk1.ok).toBe(false)
      const atkPw = declareAttacker(game.seats, game.state, 2, 'oppBears', 1, undefined, undefined, 'jace') as any
      expect(atkPw.ok).toBe(false)

      // Seat 1's turn: myBears attacks seat 2; oppBears CANNOT block myBears
      const gBlock = familyTable(cards) as any
      gBlock.put(2, 'Grizzly Bears', 'oppBears')
      gBlock.put(1, 'Grizzly Bears', 'myBears')
      gBlock.run('Spectral Grasp', { targetCardId: 'oppBears' })
      gBlock.attack('myBears')
      refreshBattlefieldRuleEffects(gBlock.seats, gBlock.state)
      const blk = declareBlocker(gBlock.seats, gBlock.state, 2, 'oppBears', 'myBears') as any
      expect(blk.ok).toBe(false)
    })
  })
})

describe("a4b-defender-conditions", () => {
  // A4B: defending-player static conditions (`cantAttackUnlessDefender`, `cantBeBlockedIfDefender`, `hasMostCreatures`).
  const NAMES = [
    'Chained Throatseeker', 'Crown-Hunter Hireling', 'Nightkin Ambusher', 'Ayesha Tanaka, Armorer', 'Hooded Horror',
    'Grizzly Bears', 'Sol Ring', 'Arcane Signet', 'Darksteel Relic', 'Gilded Lotus', 'Lightning Bolt', 'Island',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('A4B Chained Throatseeker', () => {
    it('cannot attack unpoisoned defender; can attack once defender has a poison counter', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Chained Throatseeker', 'seeker')
      advance(game, 'beginningOfCombat', 1)
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((declareAttacker(game.seats, game.state, 1, 'seeker', 2) as any).ok).toBe(false)

      game.seats[1].poisonCounters = 1
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((declareAttacker(game.seats, game.state, 1, 'seeker', 2) as any).ok).toBe(true)
    })
  })

  describe('A4B Crown-Hunter Hireling', () => {
    it('enters making you the monarch; cannot attack non-monarch defender; can attack when defender is the monarch', () => {
      const game = familyTable(cards) as any
      game.run('Crown-Hunter Hireling')
      expect(game.state.monarchSeatId).toBe(1)

      const hireling = game.find('Crown-Hunter Hireling-spell')
      game.state.turnNumber += 1
      advance(game, 'beginningOfCombat', 1)
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((declareAttacker(game.seats, game.state, 1, hireling.id, 2) as any).ok).toBe(false)

      game.state.monarchSeatId = 2
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const okAtk = declareAttacker(game.seats, game.state, 1, hireling.id, 2) as any
      expect(okAtk.ok, okAtk.error).toBe(true)
    })
  })

  describe('A4B Nightkin Ambusher', () => {
    it('enters giving target player 4 rad counters; cannot be blocked while defender has a rad counter, can be blocked without; Ward {2} enforced', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'blocker')
      const cast = game.cast('Nightkin Ambusher', {}, {})
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.resolve(); game.trigger([])
      const targetOpt = game.offered().find((v: string) => String(v).includes('2'))
      expect(targetOpt).toBeTruthy()
      game.drain([targetOpt])
      expect(game.seats[1].radCounters).toBe(4)

      const ambusher = game.find('Nightkin Ambusher-spell')
      game.state.turnNumber += 1
      ambusher.keywordValues = { Ward: 2 }

      // Ward {2}: opponent's Lightning Bolt triggers ward; declining counters it
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      const bolt = game.cast('Lightning Bolt', { targetCardId: ambusher.id }, {}, 2)
      expect(bolt.ok, bolt.error).toBe(true)
      game.trigger(bolt.events ?? [])
      game.resolve()
      const wardRes = resolveWardPayment(game.seats, game.state, 2, false) as any
      expect(wardRes.ok, wardRes.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain(ambusher.id)

      // Defender has 4 rad counters -> unblockable
      game.attack(ambusher.id)
      expect(game.state.step).toBe('declareBlockers')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((declareBlocker(game.seats, game.state, 2, 'blocker', ambusher.id) as any).ok).toBe(false)

      // Defender has 0 rad counters -> blockable
      game.seats[1].radCounters = 0
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const okBlk = declareBlocker(game.seats, game.state, 2, 'blocker', ambusher.id) as any
      expect(okBlk.ok, okBlk.error).toBe(true)
    })
  })

  describe('A4B Ayesha Tanaka, Armorer', () => {
    it('attacks: puts any number of artifacts with MV <= power tapped from top 4 (filtering out MV > power); unblockable with >= 3 defender artifacts, blockable with 2', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ayesha Tanaka, Armorer', 'ayesha') // power 2
      game.put(2, 'Grizzly Bears', 'blocker')
      game.put(2, 'Sol Ring', 'a1')
      game.put(2, 'Arcane Signet', 'a2')
      game.seats[0].mainDeck = []
      // Top 4 (last 4 of mainDeck): Sol Ring (MV 1), Arcane Signet (MV 2), Gilded Lotus (MV 5 > 2), Island (not artifact)
      game.put(1, 'Island', 'd-land', 'mainDeck')
      game.put(1, 'Gilded Lotus', 'd-lotus', 'mainDeck')
      game.put(1, 'Arcane Signet', 'd-signet', 'mainDeck')
      game.put(1, 'Sol Ring', 'd-ring', 'mainDeck')

      game.attack('ayesha')
      game.resolve(); game.trigger([])
      expect(game.offered()).toContain('d-ring')
      expect(game.offered()).toContain('d-signet')
      expect(game.offered()).not.toContain('d-lotus')
      expect(game.offered()).not.toContain('d-land')
      game.drain([['d-ring', 'd-signet']])

      expect(game.zone(1, 'battlefieldCards')).toContain('d-ring')
      expect(game.zone(1, 'battlefieldCards')).toContain('d-signet')
      expect(game.find('d-ring').rotation).toBe(90)
      expect(game.find('d-signet').rotation).toBe(90)
      expect(game.seats[0].mainDeck.map((c: any) => c.id).sort()).toEqual(['d-land', 'd-lotus'])

      // Advance from declareAttackers to declareBlockers after trigger resolves
      if (game.state.step !== 'declareBlockers') { game.pass(1); game.pass(2) }
      expect(game.state.step).toBe('declareBlockers')

      // Defender has only 2 artifacts -> CAN block
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const okBlk = declareBlocker(game.seats, game.state, 2, 'blocker', 'ayesha') as any
      expect(okBlk.ok, okBlk.error).toBe(true)

      // Defender gets a 3rd artifact -> CANNOT block
      const g2 = familyTable(cards) as any
      g2.put(1, 'Ayesha Tanaka, Armorer', 'ayesha')
      g2.put(2, 'Grizzly Bears', 'blocker')
      g2.put(2, 'Sol Ring', 'a1'); g2.put(2, 'Arcane Signet', 'a2'); g2.put(2, 'Darksteel Relic', 'a3')
      g2.seats[0].mainDeck = []
      g2.attack('ayesha'); g2.drain()
      if (g2.state.step !== 'declareBlockers') { g2.pass(1); g2.pass(2) }
      expect(g2.state.step).toBe('declareBlockers')
      refreshBattlefieldRuleEffects(g2.seats, g2.state)
      expect((declareBlocker(g2.seats, g2.state, 2, 'blocker', 'ayesha') as any).ok).toBe(false)
    })
  })

  describe('A4B Hooded Horror', () => {
    it('unblockable when defender controls the most creatures or is tied for most; blockable when attacker controls strictly more', () => {
      // Tied (1 creature each): unblockable
      const tied = familyTable(cards) as any
      tied.put(1, 'Hooded Horror', 'horror')
      tied.put(2, 'Grizzly Bears', 'blocker')
      tied.attack('horror')
      refreshBattlefieldRuleEffects(tied.seats, tied.state)
      expect((declareBlocker(tied.seats, tied.state, 2, 'blocker', 'horror') as any).ok).toBe(false)

      // Attacker controls more (2 vs 1): blockable
      const more = familyTable(cards) as any
      more.put(1, 'Hooded Horror', 'horror')
      more.put(1, 'Grizzly Bears', 'extra')
      more.put(2, 'Grizzly Bears', 'blocker')
      more.attack('horror')
      refreshBattlefieldRuleEffects(more.seats, more.state)
      expect((declareBlocker(more.seats, more.state, 2, 'blocker', 'horror') as any).ok).toBe(true)
    })
  })
})

describe("a4c-costs", () => {
  // A4C: Oracle of Dust, Processor Assault, Void Attendant, Battlefield Scrounger, Induce Despair.
  const NAMES = [
    'Oracle of Dust', 'Processor Assault', 'Void Attendant', 'Battlefield Scrounger', 'Induce Despair',
    'Grizzly Bears', 'Craw Wurm', 'Hill Giant', 'Island', 'Forest',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const totalMana = (game: any) => Object.values(game.seats[0].manaCounters).reduce((s: number, n: any) => s + n, 0) as number

  describe('A4C Oracle of Dust', () => {
    it('is colorless (Devoid); puts an opponent exiled card into their graveyard to draw then discard; refuses own exiled card or missing mana', () => {
      const game = familyTable(cards) as any
      const oracle = game.put(1, 'Oracle of Dust', 'oracle')
      expect(game.view(oracle).colors).toEqual([])
      game.put(1, 'Island', 'myExiled', 'exileCards')
      game.put(2, 'Island', 'oppExiled', 'exileCards')
      game.put(1, 'Forest', 'inHand', 'handCards')

      // Refuses own exiled card
      const badOwn = game.activate('oracle', { costPayments: [{ cardIds: ['myExiled'] }] })
      expect(badOwn.ok).toBe(false)
      // Refuses without paying mana
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const noMana = activateLandAbility(game.seats, game.state, 1, 'oracle', 0, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, [{ cardIds: ['oppExiled'] }]) as any
      expect(noMana.ok).toBe(false)

      // Valid activation: spends {2}, moves oppExiled to opponent's graveyard, draws 1 then discards 1
      game.mana(); const before = totalMana(game); const handBefore = game.seats[0].handCards.length
      const ok = activateLandAbility(game.seats, game.state, 1, 'oracle', 0, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, [{ cardIds: ['oppExiled'] }]) as any
      expect(ok.ok, ok.error).toBe(true)
      expect(before - totalMana(game)).toBe(2)
      expect(game.zone(2, 'exileCards')).not.toContain('oppExiled')
      expect(game.zone(2, 'graveyardCards')).toContain('oppExiled')
      game.trigger(ok.events ?? []); game.drain(['inHand'])
      expect(game.seats[0].handCards.length).toBe(handBefore)
      expect(game.zone(1, 'graveyardCards')).toContain('inHand')
    })
  })

  describe('A4C Processor Assault', () => {
    it('requires putting an opponent exiled card into their graveyard; deals 5 damage to target creature; refuses own exiled card or no payment', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Craw Wurm', 'wurm') // 6/4
      game.put(1, 'Island', 'myExiled', 'exileCards')
      game.put(2, 'Island', 'oppExiled', 'exileCards')

      expect(game.cast('Processor Assault', { targetCardId: 'wurm' }, {}).ok).toBe(false)
      expect(game.cast('Processor Assault', { targetCardId: 'wurm' }, { costs: { payments: [{ cardIds: ['myExiled'] }] } }).ok).toBe(false)

      game.mana(); const before = totalMana(game)
      const cast = game.cast('Processor Assault', { targetCardId: 'wurm' }, { costs: { payments: [{ cardIds: ['oppExiled'] }] } })
      expect(cast.ok, cast.error).toBe(true)
      expect(before - totalMana(game)).toBe(2)
      expect(game.zone(2, 'graveyardCards')).toContain('oppExiled')
      game.trigger(cast.events ?? []); game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('wurm')
    })
  })

  describe('A4C Void Attendant', () => {
    it('pays {1}{G} and processes an opponent exiled card to create a 1/1 Eldrazi Scion that sacrifices for {C}', () => {
      const game = familyTable(cards) as any
      const va = game.put(1, 'Void Attendant', 'va')
      expect(game.view(va).colors).toEqual([])
      game.put(2, 'Island', 'oppExiled', 'exileCards')

      game.act('va', { costPayments: [{ cardIds: ['oppExiled'] }] })
      expect(game.zone(2, 'graveyardCards')).toContain('oppExiled')
      const scions = game.tokens(1, 'Eldrazi Scion')
      expect(scions).toHaveLength(1)
      expect([game.view(scions[0]).power, game.view(scions[0]).toughness]).toEqual([1, 1])

      // Sacrifice the Eldrazi Scion token to add {C}
      const cBefore = game.seats[0].manaCounters.colorless
      const sac = activateLandAbility(game.seats, game.state, 1, scions[0].id, 0) as any
      expect(sac.ok, sac.error).toBe(true)
      game.drain()
      expect(game.seats[0].manaCounters.colorless).toBe(cBefore + 1)
      expect(game.tokens(1, 'Eldrazi Scion')).toHaveLength(0)
    })
  })

  describe('A4C Battlefield Scrounger', () => {
    it('requires Threshold (7+ cards in graveyard), puts 3 graveyard cards on bottom of library for +3/+3 until EOT, once per turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Battlefield Scrounger', 'scrounger')
      for (let i = 1; i <= 6; i += 1) game.put(1, 'Island', `g${i}`, 'graveyardCards')

      // Only 6 cards in graveyard -> refused
      expect(game.activate('scrounger', { costPayments: [{ cardIds: ['g1', 'g2', 'g3'] }] }).ok).toBe(false)

      // 7th card enables Threshold
      game.put(1, 'Island', 'g7', 'graveyardCards')
      game.act('scrounger', { costPayments: [{ cardIds: ['g1', 'g2', 'g3'] }] })
      expect([game.view(game.find('scrounger')).power, game.view(game.find('scrounger')).toughness]).toEqual([6, 6])
      expect(game.zone(1, 'graveyardCards')).toHaveLength(4)
      expect(game.seats[0].mainDeck.slice(0, 3).map((c: any) => c.id)).toEqual(['g3', 'g2', 'g1'])

      // Once per turn: even with 7 cards again, second activation in same turn is refused
      for (let i = 8; i <= 10; i += 1) game.put(1, 'Island', `g${i}`, 'graveyardCards')
      expect(game.activate('scrounger', { costPayments: [{ cardIds: ['g4', 'g5', 'g6'] }] }).ok).toBe(false)
    })
  })

  describe('A4C Induce Despair', () => {
    it('reveals a creature card from hand as additional cost and gives target creature -X/-X where X is revealed card MV; refuses noncreature', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Craw Wurm', 'wurm') // 6/4
      game.put(1, 'Hill Giant', 'giant', 'handCards') // MV 4
      game.put(1, 'Island', 'land', 'handCards')

      // Refuses revealing noncreature
      expect(game.cast('Induce Despair', { targetCardId: 'wurm' }, { costs: { payments: [{ cardIds: ['land'] }] } }).ok).toBe(false)
      // Refuses with no reveal
      expect(game.cast('Induce Despair', { targetCardId: 'wurm' }, {}).ok).toBe(false)

      // Revealing Hill Giant (MV 4) gives -4/-4 -> kills 6/4 Craw Wurm, Hill Giant stays in hand
      const cast = game.cast('Induce Despair', { targetCardId: 'wurm' }, { costs: { payments: [{ cardIds: ['giant'] }] } })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.zone(1, 'handCards')).toContain('giant')
      expect(game.zone(2, 'graveyardCards')).toContain('wurm')
    })
  })
})

describe("a4d-replacements", () => {
  // A4D: Winding Constrictor, Lae'zel, Vlaakith's Champion, Sawhorn Nemesis.
  const NAMES = [
    'Winding Constrictor', "Lae'zel, Vlaakith's Champion", 'Sawhorn Nemesis',
    'Grizzly Bears', 'Craw Wurm', 'Sol Ring', 'Jace Beleren', 'Lightning Bolt',
    'Attune with Aether', 'Phyresis Outbreak', 'Battlegrowth', 'Island', 'Forest',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('A4D Winding Constrictor', () => {
    it('adds +1 to counters put on your artifacts/creatures and to energy/poison counters you get (even from opponents), not opponents counters', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Winding Constrictor', 'snake')
      game.put(1, 'Craw Wurm', 'bears')
      game.put(2, 'Craw Wurm', 'oppBears')
      game.put(1, 'Forest', 'libForest', 'mainDeck')

      // You get energy (Attune with Aether gives 2 -> replaced to 3)
      game.run('Attune with Aether', {}, {}, ['libForest'])
      expect(game.seats[0].energyCounters).toBe(3)

      // Opponent casts Phyresis Outbreak (each opponent gets 1 poison -> Winding Constrictor replaces 1 to 2!)
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      const po = game.cast('Phyresis Outbreak', {}, {}, 2)
      expect(po.ok, po.error).toBe(true)
      game.trigger(po.events ?? []); game.drain()
      expect(game.seats[0].poisonCounters).toBe(2)
      expect(game.seats[1].poisonCounters ?? 0).toBe(0)

      // +1/+1 counter put on your creature (1 -> 2), not opponent's creature (1 -> 1)
      game.state.activeSeatId = 1; game.state.prioritySeatId = 1
      game.run('Battlegrowth', { targetCardId: 'bears' })
      expect(game.find('bears').plusOneCounters).toBe(2)
      const c2 = game.castRaw(1, 'Battlegrowth', 'bg2', { targetCardId: 'oppBears' })
      expect(c2.ok, c2.error).toBe(true)
      game.trigger(c2.events ?? []); game.drain()
      expect(game.find('oppBears').plusOneCounters).toBe(1)
    })
  })

  describe("A4D Lae'zel, Vlaakith's Champion", () => {
    it('adds +1 when YOU put counters on yourself or your creatures/planeswalkers, NOT when an opponent gives you poison', () => {
      const game = familyTable(cards) as any
      game.put(1, "Lae'zel, Vlaakith's Champion", 'laezel')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Forest', 'libForest', 'mainDeck')

      // You get energy from your own spell (2 -> 3)
      game.run('Attune with Aether', {}, {}, ['libForest'])
      expect(game.seats[0].energyCounters).toBe(3)

      // You put +1/+1 counter on your creature (1 -> 2)
      game.run('Battlegrowth', { targetCardId: 'bears' })
      expect(game.find('bears').plusOneCounters).toBe(2)

      // Opponent casts Phyresis Outbreak: opponent is putting the poison counter on you, NOT you -> stays 1!
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      const po = game.cast('Phyresis Outbreak', {}, {}, 2)
      expect(po.ok, po.error).toBe(true)
      game.trigger(po.events ?? []); game.drain()
      expect(game.seats[0].poisonCounters).toBe(1)
    })
  })

  describe('A4D Sawhorn Nemesis', () => {
    it('doubles damage dealt to the chosen player and permanents they control, not to unchosen players or their permanents', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Craw Wurm', 'oppWurm') // 6/4
      game.put(1, 'Craw Wurm', 'myWurm') // 6/4
      const cast = game.cast('Sawhorn Nemesis', {}, {})
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.resolve()
      expect(game.choice()?.decision?.type).toBe('choosePlayer')
      game.answer(1, { seatId: 2 })
      game.drain()

      // Lightning Bolt to chosen player (seat 2): 3 -> 6 damage
      const lifeBefore2 = game.seats[1].lifeTotal
      game.run('Lightning Bolt', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(lifeBefore2 - 6)

      // Lightning Bolt to chosen player's 6/4 Craw Wurm: 3 -> 6 damage (lethal!)
      const b2 = game.castRaw(1, 'Lightning Bolt', 'bolt2', { targetCardId: 'oppWurm' })
      expect(b2.ok, b2.error).toBe(true)
      game.trigger(b2.events ?? []); game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('oppWurm')

      // Lightning Bolt to unchosen player (seat 1): stays 3 damage; to unchosen player's 6/4: survives (3 damage)
      const lifeBefore1 = game.seats[0].lifeTotal
      const b3 = game.castRaw(1, 'Lightning Bolt', 'bolt3', { targetSeatId: 1 })
      expect(b3.ok, b3.error).toBe(true)
      game.trigger(b3.events ?? []); game.drain()
      expect(game.seats[0].lifeTotal).toBe(lifeBefore1 - 3)
      const b4 = game.castRaw(1, 'Lightning Bolt', 'bolt4', { targetCardId: 'myWurm' })
      expect(b4.ok, b4.error).toBe(true)
      game.trigger(b4.events ?? []); game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('myWurm')
    })
  })
})

describe("a4g-statics", () => {
  const NAMES = [
    'Radagast of Rhosgobel', 'Pestilent Spirit', 'Soulless Jailer', 'Kunoros, Hound of Athreos',
    'Forensic Gadgeteer', 'Terror of the Peaks',
    'Grizzly Bears', 'Craw Wurm', 'Hill Giant', 'Shock', 'Lightning Bolt', 'Opt', 'Prodigal Sorcerer',
    'Zombify', 'Think Twice', 'Sol Ring', 'Mind Stone', 'Island', 'Battlegrowth',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const totalMana = (game: any, seatIndex = 0) =>
    Object.values(game.seats[seatIndex].manaCounters as Record<string, number>).reduce((a, b) => a + b, 0)

  describe('A4G Radagast of Rhosgobel', () => {
    it('reduces first creature spell each turn by {2} and grants it flash (noncreature spell first does not consume it); second creature pays full cost and lacks flash', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Radagast of Rhosgobel', 'radagast')

      // Noncreature spell cast first does NOT consume the first creature spell bonus
      game.run('Opt')

      // Opponent turn -> first creature spell CAN be cast with flash and costs {2} less (Hill Giant {3}{R} -> {1}{R} = 2 mana)
      game.state.activeSeatId = 2; game.state.prioritySeatId = 1
      game.mana()
      const before1 = totalMana(game, 0)
      const c1 = game.castRaw(1, 'Hill Giant', 'giant1', {})
      expect(c1.ok, c1.error).toBe(true)
      expect(before1 - totalMana(game, 0)).toBe(2)
      game.trigger(c1.events ?? []); game.drain()

      // Second creature spell on same opponent turn CANNOT be cast with flash!
      const c2Opp = game.castRaw(1, 'Hill Giant', 'giant2', {})
      expect(c2Opp.ok).toBe(false)

      // Even on your own main phase, second creature spell on same turn costs full {3}{R} (4 mana)
      game.state.activeSeatId = 1; game.state.prioritySeatId = 1
      game.mana()
      const before2 = totalMana(game, 0)
      const c2Main = game.castRaw(1, 'Hill Giant', 'giant2b', {})
      expect(c2Main.ok, c2Main.error).toBe(true)
      expect(before2 - totalMana(game, 0)).toBe(4)
    })
  })

  describe('A4G Pestilent Spirit', () => {
    it('gives instant and sorcery spells you control deathtouch (Shock kills Craw Wurm), NOT opponent spells or permanent abilities', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Pestilent Spirit', 'spirit')
      game.put(1, 'Prodigal Sorcerer', 'tim')
      game.put(1, 'Craw Wurm', 'myWurm')
      game.put(2, 'Craw Wurm', 'oppWurm1')
      game.put(2, 'Craw Wurm', 'oppWurm2')

      // Permanent ability (Prodigal Sorcerer, 1 damage) does NOT get deathtouch
      game.act('tim', { targetCardId: 'oppWurm1' })
      expect(game.zone(2, 'battlefieldCards')).toContain('oppWurm1')
      expect(game.find('oppWurm1').deathtouchDamageMarked).not.toBe(true)

      // Opponent's Shock on your Craw Wurm does NOT get deathtouch
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2; game.mana()
      const oppShock = game.castRaw(2, 'Shock', 'oppShock', { targetCardId: 'myWurm' })
      expect(oppShock.ok, oppShock.error).toBe(true)
      game.trigger(oppShock.events ?? []); game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('myWurm')

      // Your Shock (2 damage) on opponent's 6/4 Craw Wurm HAS deathtouch -> kills it!
      game.state.activeSeatId = 1; game.state.prioritySeatId = 1; game.mana()
      game.run('Shock', { targetCardId: 'oppWurm2' })
      expect(game.zone(2, 'graveyardCards')).toContain('oppWurm2')
    })
  })

  describe('A4G Soulless Jailer', () => {
    it('stops permanent cards entering from graveyards and stops casting noncreature spells from graveyards or exile, while allowing creature spells from exile', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Soulless Jailer', 'jailer')
      game.put(1, 'Craw Wurm', 'gyWurm', 'graveyardCards')
      const gyOpt = game.put(1, 'Think Twice', 'gyTT', 'graveyardCards')
      const exOpt = game.put(1, 'Opt', 'exOpt', 'exileCards')
      exOpt.landImpulsePermission = { controllerSeatId: 1, sourceCardId: 'jailer', kind: 'play', duration: 'turn', grantedAtTurnNumber: game.state.turnNumber }
      const exBears = game.put(1, 'Grizzly Bears', 'exBears', 'exileCards')
      exBears.landImpulsePermission = { controllerSeatId: 1, sourceCardId: 'jailer', kind: 'play', duration: 'turn', grantedAtTurnNumber: game.state.turnNumber }

      // Zombify fails to move Craw Wurm from graveyard onto battlefield
      game.run('Zombify', { targetCardId: 'gyWurm' })
      expect(game.zone(1, 'graveyardCards')).toContain('gyWurm')
      expect(game.zone(1, 'battlefieldCards')).not.toContain('gyWurm')

      // Casting noncreature spell from graveyard (Flashback Think Twice) is REFUSED
      game.mana()
      const castGy = castSpell(game.seats, game.state, 1, 'gyTT', getCardSpellDefinition(gyOpt), {},
        getBattlefieldTriggeredAbilities, { sourceZone: 'graveyard' }) as any
      expect(castGy.ok).toBe(false)

      // Casting noncreature spell from exile (Opt) is REFUSED
      const castExNoncre = castSpell(game.seats, game.state, 1, 'exOpt', getCardSpellDefinition(exOpt), {},
        getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' }) as any
      expect(castExNoncre.ok).toBe(false)

      // Casting CREATURE spell from exile (Grizzly Bears) IS ALLOWED!
      const castExCre = castSpell(game.seats, game.state, 1, 'exBears', getCardSpellDefinition(exBears), {},
        getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' }) as any
      expect(castExCre.ok, castExCre.error).toBe(true)
    })
  })

  describe('A4G Kunoros, Hound of Athreos', () => {
    it('stops creature cards entering from graveyards and stops casting any spell from graveyards, while allowing spells from exile', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Kunoros, Hound of Athreos', 'kunoros')
      game.put(1, 'Craw Wurm', 'gyWurm', 'graveyardCards')
      const gyTT = game.put(1, 'Think Twice', 'gyTT', 'graveyardCards')
      const exOpt = game.put(1, 'Opt', 'exOpt', 'exileCards')
      exOpt.landImpulsePermission = { controllerSeatId: 1, sourceCardId: 'kunoros', kind: 'play', duration: 'turn', grantedAtTurnNumber: game.state.turnNumber }

      // Creature cannot enter from graveyard
      game.run('Zombify', { targetCardId: 'gyWurm' })
      expect(game.zone(1, 'graveyardCards')).toContain('gyWurm')

      // Spell from graveyard is REFUSED
      game.mana()
      const castGy = castSpell(game.seats, game.state, 1, 'gyTT', getCardSpellDefinition(gyTT), {},
        getBattlefieldTriggeredAbilities, { sourceZone: 'graveyard' }) as any
      expect(castGy.ok).toBe(false)

      // Spell from exile IS ALLOWED
      const castEx = castSpell(game.seats, game.state, 1, 'exOpt', getCardSpellDefinition(exOpt), {},
        getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' }) as any
      expect(castEx.ok, castEx.error).toBe(true)
    })
  })

  describe('A4G Forensic Gadgeteer', () => {
    it('investigates when you cast an artifact spell (not non-artifact); reduces artifact ability cost by {1} to minimum 1 (yours only, not opponents)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Forensic Gadgeteer', 'gadgeteer')
      game.put(1, 'Mind Stone', 'myStone') // {1}, {T}, Sacrifice: Draw a card (stays 1 mana!)
      game.put(2, 'Forensic Gadgeteer', 'oppGad')
      // Remove opp Gadgeteer so seat 2 has NO cost reduction
      game.seats[1].battlefieldCards = []

      // Non-artifact spell does NOT investigate
      game.run('Opt')
      expect(game.tokens(1, 'Clue')).toHaveLength(0)

      // Artifact spell creates a Clue token
      game.run('Sol Ring')
      const clues = game.tokens(1, 'Clue')
      expect(clues).toHaveLength(1)

      // Your Clue ({2}, Sacrifice: Draw a card) costs only {1} (1 mana spent!)
      game.mana()
      const beforeClue = totalMana(game, 0)
      game.act(clues[0].id)
      expect(beforeClue - totalMana(game, 0)).toBe(1)

      // Your Mind Stone draw ability ({1}, {T}, Sacrifice) stays {1} (cannot reduce below 1 mana!)
      game.mana()
      const beforeStone = totalMana(game, 0)
      const stoneRes = game.activate('myStone', { index: 1 })
      expect(stoneRes.ok, stoneRes.error).toBe(true)
      expect(beforeStone - totalMana(game, 0)).toBe(1)
      game.drain()

      // Opponent's Clue still costs full {2}
      const oppClue = { ...structuredClone(clues[0]), id: 'oppClue', ownerSeatId: 2 }
      game.seats[1].battlefieldCards.push(oppClue)
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2; game.mana()
      const beforeOpp = totalMana(game, 1)
      const oppRes = activateLandAbility(game.seats, game.state, 2, 'oppClue', 0) as any
      expect(oppRes.ok, oppRes.error).toBe(true)
      expect(beforeOpp - totalMana(game, 1)).toBe(2)
    })
  })

  describe('A4G Terror of the Peaks', () => {
    it('opponents pay 3 extra life to target it (refused below 3 life; your spells and non-targeting spells pay 0); deals entering creature power to any target', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Terror of the Peaks', 'terror')
      game.put(1, 'Grizzly Bears', 'myBears')

      // Opponent casts Shock targeting Grizzly Bears -> 0 extra life paid
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2; game.mana()
      const sBears = game.castRaw(2, 'Shock', 'shockBears', { targetCardId: 'myBears' })
      expect(sBears.ok, sBears.error).toBe(true)
      expect(game.seats[1].lifeTotal).toBe(20)
      game.trigger(sBears.events ?? []); game.drain()

      // Opponent casts Shock targeting Terror of the Peaks -> pays 3 life (20 -> 17)!
      game.mana()
      const sTerror = game.castRaw(2, 'Shock', 'shockTerror', { targetCardId: 'terror' })
      expect(sTerror.ok, sTerror.error).toBe(true)
      expect(game.seats[1].lifeTotal).toBe(17)
      game.trigger(sTerror.events ?? []); game.drain()

      // Opponent at 2 life cannot cast Shock targeting Terror of the Peaks
      game.seats[1].lifeTotal = 2
      game.mana()
      const sBlocked = game.castRaw(2, 'Shock', 'shockBlocked', { targetCardId: 'terror' })
      expect(sBlocked.ok).toBe(false)
      game.seats[1].lifeTotal = 20

      // YOU casting Battlegrowth targeting your own Terror -> 0 extra life paid
      game.state.activeSeatId = 1; game.state.prioritySeatId = 1; game.mana()
      const myBuff = game.castRaw(1, 'Battlegrowth', 'myBuff', { targetCardId: 'terror' })
      expect(myBuff.ok, myBuff.error).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(20)
      game.trigger(myBuff.events ?? []); game.drain()

      // Another creature you control enters (Craw Wurm, power 6) -> Terror deals 6 damage to seat 2!
      game.enter('Craw Wurm', 'wurm', 1)
      game.drain(['2'])
      expect(game.seats[1].lifeTotal).toBe(14)

      // Opponent's creature entering does NOT trigger Terror
      game.enter('Craw Wurm', 'oppWurm', 2)
      expect(game.state.stack).toHaveLength(0)
    })
  })
})

describe("a5e-keyword-events-and-misc", () => {
  const castSpell = __imp_castSpell_1
  // A5E: 7 cards across creature keyword events (exploit, connive, evolve, enlist), Interdict, and Prairie Dog.
  const NAMES = [
    'Skull Skaab', 'Colonel Autumn', 'Ultron, Unlimited', 'Watchful Radstag',
    'Guardian of New Benalia', 'Interdict', 'Prairie Dog',
    'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Isamaru, Hound of Konda',
    'Raise the Alarm', 'Shock', 'Prodigal Sorcerer', 'Jace Beleren',
    'Island', 'Plains', 'Swamp', 'Forest', 'Mountain',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const castCard = (game: any, seatId: number, card: any, targets: any = {}, choices: any = {}) =>
    castSpell(game.seats, game.state, seatId, card.id, getCardSpell(card), targets, getBattlefieldTriggeredAbilities, choices) as any

  // Like game.drain(), but also forwards events produced when resolving a pending choice to queueTriggeredAbilities.
  const drainAll = (game: any, answers: any[] = []) => {
    const queue = [...answers]
    for (let guard = 0; guard < 60 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (!choice) { game.resolve(); continue }
      const decision = choice.decision
      const options = decision?.options ?? choice.options ?? []
      const next = queue.shift()
      const first = options[0]?.value ?? options[0]?.id
      const res = Array.isArray(next)
        ? game.answer(choice.chooserSeatId, { values: next, cardIds: next })
        : game.answer(choice.chooserSeatId, { value: next ?? first ?? 'yes' })
      game.trigger(res.events ?? [])
    }
    expect(queue).toEqual([])
  }

  describe('A5E Exploit events: Skull Skaab & Colonel Autumn', () => {
    it('Skull Skaab creates a 2/2 Zombie when exploiting a nontoken creature, NOT when exploiting a token', () => {
      const game = familyTable(cards) as any
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      const skaab1 = game.put(1, 'Skull Skaab', 'skaab1', 'handCards')
      game.mana(1)
      const c1 = castCard(game, 1, skaab1)
      expect(c1.ok, c1.error).toBe(true)
      game.trigger(c1.events ?? [])
      // Exploit the nontoken Grizzly Bears -> creates 2/2 Zombie
      drainAll(game, [[bear.id]])
      expect(game.seats[0].graveyardCards.some((c: any) => c.id === bear.id)).toBe(true)
      expect(game.tokens(1, 'Zombie')).toHaveLength(1)

      // Exploit a token (the Zombie token!) -> does NOT trigger Skull Skaab!
      const zombieTok = game.tokens(1, 'Zombie')[0]
      const skaab2 = game.put(1, 'Skull Skaab', 'skaab2', 'handCards')
      game.mana(1)
      const c2 = castCard(game, 1, skaab2)
      expect(c2.ok, c2.error).toBe(true)
      game.trigger(c2.events ?? [])
      drainAll(game, [[zombieTok.id]])
      expect(game.tokens(1, 'Zombie')).toHaveLength(0) // sacrificed the token, no new Zombie created!
    })

    it('Colonel Autumn grants Exploit to other legendary creatures you control and puts +1/+1 on each creature you control on exploit', () => {
      const game = familyTable(cards) as any
      const autumn = game.put(1, 'Colonel Autumn', 'autumn')
      const fodder = game.put(1, 'Grizzly Bears', 'fodder')
      const isamaru = game.put(1, 'Isamaru, Hound of Konda', 'isa', 'handCards')
      refreshBattlefieldRuleEffects(game.seats, game.state)

      game.mana(1)
      const cIsa = castCard(game, 1, isamaru)
      expect(cIsa.ok, cIsa.error).toBe(true)
      game.trigger(cIsa.events ?? [])
      // Isamaru has granted Exploit! Sacrifice fodder -> +1/+1 counter on both Autumn and Isamaru!
      drainAll(game, [[fodder.id]])
      expect(game.seats[0].graveyardCards.some((c: any) => c.id === fodder.id)).toBe(true)
      const isaPerm = game.seats[0].battlefieldCards.find((c: any) => c.id === isamaru.id)
      expect(autumn.plusOneCounters).toBe(1)
      expect(isaPerm.plusOneCounters).toBe(1)
    })
  })

  describe('A5E Connive event: Ultron, Unlimited', () => {
    it('connives on attack (+1/+1 if nonland discarded) and offers paying {1} to create a 2/2 Robot Villain token', () => {
      const game = familyTable(cards) as any
      for (let i = 0; i < 4; i++) game.put(1, 'Grizzly Bears', `deck${i}`, 'mainDeck')
      const ultron = game.put(1, 'Ultron, Unlimited', 'ultron')
      ultron.enteredTurnNumber = 0
      const nonland = game.put(1, 'Shock', 'nlCard', 'handCards')

      game.attack(ultron.id)
      game.mana(1)
      // Answer discard with nonland Shock, then pay {1} ('pay') for Robot Villain token
      drainAll(game, [nonland.id, 'pay'])
      expect(ultron.plusOneCounters).toBe(1)
      expect(game.tokens(1, 'Robot Villain')).toHaveLength(1)
    })
  })

  describe('A5E Evolve event: Watchful Radstag', () => {
    it('creates a token copy of itself whenever it evolves (and not when a smaller creature enters)', () => {
      const game = familyTable(cards) as any
      const stag = game.put(1, 'Watchful Radstag', 'stag') // 2/2

      // Smaller/equal creature (Grizzly Bears 2/2) -> does NOT evolve, no copy
      game.run('Grizzly Bears')
      expect(stag.plusOneCounters ?? 0).toBe(0)
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Watchful Radstag')).toHaveLength(1)

      // Larger creature (Hill Giant 3/3) -> evolves (+1/+1) AND creates a token copy!
      game.run('Hill Giant')
      expect(stag.plusOneCounters).toBe(1)
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Watchful Radstag' && c.isToken)).toHaveLength(1)
    })
  })

  describe('A5E Enlist event: Guardian of New Benalia', () => {
    it('enlisting triggers scry 2; discarding a card grants indestructible EOT and taps it', () => {
      const game = familyTable(cards) as any
      for (let i = 0; i < 4; i++) game.put(1, 'Plains', `p${i}`, 'mainDeck')
      const guard = game.put(1, 'Guardian of New Benalia', 'guard')
      guard.enteredTurnNumber = 0
      const helper = game.put(1, 'Hill Giant', 'helper') // 3/3 without summoning sickness
      helper.enteredTurnNumber = 0

      runTo(game, 'declareAttackers', 1)
      const decl = declareAttacker(game.seats, game.state, 1, guard.id, 2, helper.id) as any
      expect(decl.ok, decl.error).toBe(true)
      expect(helper.rotation).toBe(90)
      expect(guard.enlistPowerBonus).toBe(3)
      pass(game, 1)
      pass(game, 2)
      // Enlist trigger queued on stack!
      expect(game.state.stack.some((s: any) => s.kind === 'triggeredAbility' && s.sourceCardId === guard.id)).toBe(true)
      game.drain()

      // Activated ability: Discard a card -> indestructible EOT and taps Guardian
      const fodder = game.put(1, 'Plains', 'fodder', 'handCards')
      const guard2 = game.put(1, 'Guardian of New Benalia', 'guard2')
      const act = game.activate(guard2.id, { index: 0, costPayments: [{ cardIds: [fodder.id] }] })
      expect(act.ok, act.error).toBe(true)
      game.trigger(act.events ?? [])
      game.drain()
      expect(game.seats[0].graveyardCards.some((c: any) => c.id === fodder.id)).toBe(true)
      expect(guard2.rotation).toBe(90)
      expect(game.view(guard2).keywords).toContain('Indestructible')
    })
  })

  describe('A5E Multi-source ability counter & lock: Interdict', () => {
    it('counters an activated ability from a creature, prevents its activations this turn, draws a card, and refuses planeswalker abilities', () => {
      const game = familyTable(cards) as any
      for (let i = 0; i < 3; i++) game.put(1, 'Island', `i${i}`, 'mainDeck')
      const tim = game.put(2, 'Prodigal Sorcerer', 'tim')
      tim.enteredTurnNumber = 0
      const interdict = game.put(1, 'Interdict', 'interdict', 'handCards')

      // Opponent activates Prodigal Sorcerer ({T}: deal 1 damage to any target)
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      const act = activateLandAbility(game.seats, game.state, 2, tim.id, 0, undefined, undefined, 1) as any
      expect(act.ok, act.error).toBe(true)
      const abId = game.state.stack.at(-1).id

      // Seat 1 casts Interdict targeting Tim's activated ability
      const handBefore = game.seats[0].handCards.length // includes interdict
      game.mana(1); game.state.prioritySeatId = 1
      const cInt = castCard(game, 1, interdict, { targetStackObjectId: abId, stackObjectId: abId })
      expect(cInt.ok, cInt.error).toBe(true)
      game.trigger(cInt.events ?? [])
      game.drain()

      expect(game.seats[0].lifeTotal).toBe(20) // Tim's ping was countered!
      expect(game.seats[0].handCards.length).toBe(handBefore) // -1 Interdict +1 draw = same
      // Untap Tim and try activating again this turn -> refused!
      tim.rotation = 0
      game.state.prioritySeatId = 2
      expect(activateLandAbility(game.seats, game.state, 2, tim.id, 0, undefined, undefined, 1).ok).toBe(false)
    })
  })

  describe('A5E Hand-cast turn history & EOT counter replacement: Prairie Dog', () => {
    it('gets +1/+1 at end step if no spell cast from hand this turn (not if cast); {4}{W} adds +1/+1 replacement until EOT', () => {
      const game = familyTable(cards) as any
      const dog = game.put(1, 'Prairie Dog', 'dog')

      // Turn with NO spell cast from hand -> +1/+1 counter at end step
      runTo(game, 'endStep', 1)
      game.drain()
      expect(dog.plusOneCounters).toBe(1)

      // Next turn: activate {4}{W} replacement BEFORE end step (no spell cast from hand!) -> end step puts 1+1 = 2 counters!
      advance(game, 'cleanup', 1); advance(game, 'cleanup', 2)
      runTo(game, 'precombatMain', 1)
      game.mana(1)
      const act = game.activate(dog.id, { index: 0 })
      expect(act.ok, act.error).toBe(true)
      game.trigger(act.events ?? [])
      game.drain()
      runTo(game, 'endStep', 1)
      game.drain()
      expect(dog.plusOneCounters).toBe(3) // 1 + (1 + 1) = 3!

      // Next turn: cast a spell from hand (Raise the Alarm) -> end step does NOT put a counter
      advance(game, 'cleanup', 1); advance(game, 'cleanup', 2)
      runTo(game, 'precombatMain', 1)
      game.run('Raise the Alarm')
      runTo(game, 'endStep', 1)
      game.drain()
      expect(dog.plusOneCounters).toBe(3) // unchanged because a spell was cast from hand!
    })
  })
})

describe("a6a-existing-pieces", () => {
  const NAMES = ['Relentless Assault', 'Curse of Vengeance', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Island', 'Plains']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function addSeat3(game: any) {
    game.seats.push({
      id: 3, resumeToken: 'seat-3', lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
      mainDeck: [],
      manaCounters: { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 20 },
    })
  }

  describe('A6A Relentless Assault', () => {
    it('untaps all creatures that attacked this turn and queues both an additional combat phase and an additional main phase in a main phase', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'opp-attacker')
      game.find('bears').attackedThisTurn = true
      game.find('bears').rotation = 90
      game.find('giant').rotation = 90
      game.find('opp-attacker').attackedThisTurn = true
      game.find('opp-attacker').rotation = 90
      game.state.attackedCardIdsThisTurn = ['bears', 'opp-attacker']
      game.state.step = 'postcombatMain'

      const cast = game.cast('Relentless Assault')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()

      expect(game.find('bears').rotation).toBe(0)
      expect(game.find('opp-attacker').rotation).toBe(0)
      expect(game.find('giant').rotation).toBe(90)
      expect(game.state.additionalCombatPhasesPending).toBe(1)
      expect(game.state.additionalMainPhasesPending).toBe(1)
    })

    it('untaps attackers without adding combat/main phases if resolved outside a main phase', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.find('bears').attackedThisTurn = true
      game.find('bears').rotation = 90
      game.state.attackedCardIdsThisTurn = ['bears']

      const cast = game.cast('Relentless Assault')
      expect(cast.ok, cast.error).toBe(true)
      game.state.step = 'combatDamage'
      game.drain()

      expect(game.find('bears').rotation).toBe(0)
      expect(game.state.additionalCombatPhasesPending ?? 0).toBe(0)
      expect(game.state.additionalMainPhasesPending ?? 0).toBe(0)
    })
  })

  describe('A6A Curse of Vengeance', () => {
    it('adds spite counters when enchanted player casts spells, then uses last-known counters when enchanted player loses via SBA', () => {
      const game = familyTable(cards) as any
      addSeat3(game)
      const curse = game.cast('Curse of Vengeance', { targetSeatId: 2 })
      expect(curse.ok, curse.error).toBe(true)
      game.drain()

      // Non-enchanted player (seat 3) casts a spell -> no spite counter.
      game.state.activeSeatId = 3
      game.state.prioritySeatId = 3
      expect(game.castRaw(3, 'Grizzly Bears', 's3-bears').ok).toBe(true)
      game.drain()
      const curseCard = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Curse of Vengeance')
      expect(curseCard.spiteCounters ?? 0).toBe(0)

      // Enchanted player (seat 2) casts two spells -> 2 spite counters.
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 2
      expect(game.castRaw(2, 'Grizzly Bears', 's2-bears-1').ok).toBe(true)
      game.drain()
      expect(game.castRaw(2, 'Grizzly Bears', 's2-bears-2').ok).toBe(true)
      game.drain()
      expect(curseCard.spiteCounters).toBe(2)

      // Enchanted player loses the game via SBA; Curse goes to graveyard in the same SBA pass, yet its trigger resolves using last-known spite counters.
      const lifeBefore = game.seats[0].lifeTotal
      const handBefore = game.seats[0].handCards.length
      game.seats[1].lifeTotal = 0
      const sba = performStateBasedActions(game.seats, game.state)
      expect(game.seats[1].isEliminated).toBe(true)
      expect(game.zone(1, 'graveyardCards')).toContain(curseCard.id)
      queueTriggeredAbilities(game.seats, game.state, sba.events, getBattlefieldTriggeredAbilities)
      game.drain()

      expect(game.seats[0].lifeTotal).toBe(lifeBefore + 2)
      expect(game.seats[0].handCards.length).toBe(handBefore + 2)
    })

    it('does not trigger when a different (non-enchanted) player loses the game', () => {
      const game = familyTable(cards) as any
      addSeat3(game)
      expect(game.cast('Curse of Vengeance', { targetSeatId: 2 }).ok).toBe(true)
      game.drain()
      const curseCard = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Curse of Vengeance')
      curseCard.spiteCounters = 3

      const lifeBefore = game.seats[0].lifeTotal
      const handBefore = game.seats[0].handCards.length
      game.seats[2].lifeTotal = 0
      const sba = performStateBasedActions(game.seats, game.state)
      queueTriggeredAbilities(game.seats, game.state, sba.events, getBattlefieldTriggeredAbilities)
      game.drain()

      expect(game.seats[0].lifeTotal).toBe(lifeBefore)
      expect(game.seats[0].handCards.length).toBe(handBefore)
      expect(game.zone(1, 'battlefieldCards')).toContain(curseCard.id)
    })
  })
})

describe("a6b-treasure-mana", () => {
  const NAMES = [
    'Devour Intellect', 'Mastermind Plum', 'Smaug, Wicked Worm',
    'Grizzly Bears', 'Sol Ring', 'Lightning Bolt', 'Island', 'Swamp',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function addTreasure(game: any, seatId: number, id: string) {
    const token = {
      id,
      name: 'Treasure',
      type_line: 'Token Artifact — Treasure',
      oracle_text: '{T}, Sacrifice this token: Add one mana of any color.',
      colors: [],
      keywords: [],
      isToken: true,
      ownerSeatId: seatId,
      rotation: 0,
      damageMarked: 0,
      enteredTurnNumber: 0,
    }
    game.seats[seatId - 1].battlefieldCards.push(token)
    return token
  }

  function zeroMana(seat: any) {
    for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = 0
    seat.landManaProvenance = []
  }

  function crackTreasure(game: any, seatId: number, cardId: string, color: string) {
    const res = activateLandAbility(
      game.seats, game.state, seatId, cardId, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, color,
    ) as any
    expect(res.ok, res.error).toBe(true)
    game.drain()
  }

  describe('A6B Devour Intellect', () => {
    it('without Treasure mana, forces target opponent to choose and discard a card', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Swamp', 'opp-land', 'handCards')
      game.put(2, 'Grizzly Bears', 'opp-bears', 'handCards')
      zeroMana(game.seats[0])
      game.seats[0].manaCounters.black = 1

      const cast = game.castRaw(1, 'Devour Intellect', 'di-1', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      // Opponent chooses to discard Swamp (not forced to discard nonland).
      expect(game.state.pendingKeywordChoice?.chooserSeatId).toBe(2)
      game.answer(2, { value: 'opp-land' })
      game.drain()

      expect(game.zone(2, 'graveyardCards')).toContain('opp-land')
      expect(game.zone(2, 'handCards')).toContain('opp-bears')
    })

    it('with Treasure mana, reveals opponent hand and lets you choose a nonland card for them to discard', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Swamp', 'opp-land', 'handCards')
      game.put(2, 'Grizzly Bears', 'opp-bears', 'handCards')
      game.put(2, 'Lightning Bolt', 'opp-bolt', 'handCards')
      zeroMana(game.seats[0])
      addTreasure(game, 1, 'tr-1')
      crackTreasure(game, 1, 'tr-1', 'black')
      expect(game.seats[0].manaCounters.black).toBe(1)

      const cast = game.castRaw(1, 'Devour Intellect', 'di-2', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      // Controller (seat 1) chooses a nonland card from opponent's hand; Swamp is not an option.
      expect(game.state.pendingKeywordChoice?.chooserSeatId).toBe(1)
      const optionIds = (game.state.pendingKeywordChoice?.decision?.options ?? []).map((o: any) => o.id ?? o.value)
      expect(optionIds).toContain('opp-bears')
      expect(optionIds).toContain('opp-bolt')
      expect(optionIds).not.toContain('opp-land')
      game.answer(1, { values: ['opp-bears'], cardIds: ['opp-bears'] })
      game.drain()

      expect(game.zone(2, 'graveyardCards')).toContain('opp-bears')
      expect(game.zone(2, 'handCards')).toContain('opp-bolt')
      expect(game.zone(2, 'handCards')).toContain('opp-land')
    })
  })

  describe('A6B Mastermind Plum', () => {
    it('exiles an artifact from a graveyard on attack to create a Treasure, and triggers draw + lose 1 life only when Treasure mana is spent', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mastermind Plum', 'plum')
      game.put(2, 'Sol Ring', 'gy-art', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'gy-cr', 'graveyardCards')

      // Attack and exile artifact -> creates Treasure token.
      game.attack('plum')
      game.drain(['gy-art'])
      expect(game.zone(2, 'exileCards')).toContain('gy-art')
      const treasures = game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Treasure')
      expect(treasures).toHaveLength(1)

      // Cast a spell WITHOUT Treasure mana -> does NOT trigger Plum.
      game.state.step = 'postcombatMain'
      zeroMana(game.seats[0])
      game.seats[0].manaCounters.red = 1
      const handBeforeNoTr = game.seats[0].handCards.length
      const lifeBeforeNoTr = game.seats[0].lifeTotal
      expect(game.castRaw(1, 'Lightning Bolt', 'bolt-no-tr', { targetSeatId: 2 }).ok).toBe(true)
      game.drain()
      expect(game.seats[0].handCards.length).toBe(handBeforeNoTr)
      expect(game.seats[0].lifeTotal).toBe(lifeBeforeNoTr)

      // Spend Treasure mana to cast a spell -> draws 1 and loses 1 life.
      crackTreasure(game, 1, treasures[0].id, 'red')
      const handBeforeTr = game.seats[0].handCards.length
      const lifeBeforeTr = game.seats[0].lifeTotal
      expect(game.castRaw(1, 'Lightning Bolt', 'bolt-tr', { targetSeatId: 2 }).ok).toBe(true)
      game.drain()
      expect(game.seats[0].handCards.length).toBe(handBeforeTr + 1)
      expect(game.seats[0].lifeTotal).toBe(lifeBeforeTr - 1)
    })

    it('does not create a Treasure when exiling a non-artifact card from a graveyard', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mastermind Plum', 'plum')
      game.put(2, 'Grizzly Bears', 'gy-cr', 'graveyardCards')
      game.attack('plum')
      game.drain(['gy-cr'])
      expect(game.zone(2, 'exileCards')).toContain('gy-cr')
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Treasure')).toHaveLength(0)
    })
  })

  describe('A6B Smaug, Wicked Worm', () => {
    it('enters creating tapped Treasures equal to opponents artifacts (not yours) and triggers draw + lose 1 life only when Treasure mana is spent', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sol Ring', 'my-art')
      game.put(2, 'Sol Ring', 'opp-art-1')
      game.put(2, 'Sol Ring', 'opp-art-2')

      expect(game.cast('Smaug, Wicked Worm').ok).toBe(true)
      game.drain()

      const treasures = game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Treasure')
      expect(treasures).toHaveLength(2)
      expect(treasures.every((t: any) => t.rotation === 90)).toBe(true)

      // Untap one Treasure and use it to cast a spell -> triggers draw + lose 1 life.
      treasures[0].rotation = 0
      zeroMana(game.seats[0])
      crackTreasure(game, 1, treasures[0].id, 'red')
      const handBefore = game.seats[0].handCards.length
      const lifeBefore = game.seats[0].lifeTotal
      expect(game.castRaw(1, 'Lightning Bolt', 'bolt-tr', { targetSeatId: 2 }).ok).toBe(true)
      game.drain()
      expect(game.seats[0].handCards.length).toBe(handBefore + 1)
      expect(game.seats[0].lifeTotal).toBe(lifeBefore - 1)

      // Cast without Treasure mana -> no trigger.
      game.seats[0].manaCounters.red = 1
      const handAfter = game.seats[0].handCards.length
      const lifeAfter = game.seats[0].lifeTotal
      expect(game.castRaw(1, 'Lightning Bolt', 'bolt-no-tr', { targetSeatId: 2 }).ok).toBe(true)
      game.drain()
      expect(game.seats[0].handCards.length).toBe(handAfter)
      expect(game.seats[0].lifeTotal).toBe(lifeAfter)
    })
  })
})

describe("a6c-divided-amount-x", () => {
  const NAMES = [
    'Broodlord', "Aurelia's Fury", 'Undercity Upheaval', "Serra's Hymn",
    'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Island',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('A6C Broodlord', () => {
    it('enters with X counters via Ravenous, draws at X >= 5, and distributes X +1/+1 counters among other creatures you control (not itself)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'ally-1')
      game.put(1, 'Hill Giant', 'ally-2')
      const handBefore = game.seats[0].handCards.length

      const cast = game.cast('Broodlord', {}, { xValue: 5 })
      expect(cast.ok, cast.error).toBe(true)
      // Resolve Broodlord spell -> Ravenous draw trigger + Brood Telepathy trigger go on stack.
      game.resolve()
      // Target choice for Brood Telepathy must exclude Broodlord itself!
      const pending = game.state.pendingKeywordChoice
      expect(pending).toBeTruthy()
      const candidateIds = (pending.candidateCards ?? pending.decision?.options ?? []).map((o: any) => o.id ?? o.value)
      expect(candidateIds).toContain('ally-1')
      expect(candidateIds).toContain('ally-2')
      const broodlord = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Broodlord')
      expect(candidateIds).not.toContain(broodlord.id)

      // Choose both allies, then divide 5 as 3 and 2.
      game.drain([['ally-1', 'ally-2'], '3,2'])

      expect(broodlord.plusOneCounters).toBe(5)
      expect(game.find('ally-1').plusOneCounters).toBe(3)
      expect(game.find('ally-2').plusOneCounters).toBe(2)
      expect(game.seats[0].handCards.length).toBe(handBefore + 1)
    })

    it('handles X = 0 cleanly without requiring targets or drawing a card', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'ally-1')
      const handBefore = game.seats[0].handCards.length

      const cast = game.cast('Broodlord', {}, { xValue: 0 })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()

      const broodlord = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Broodlord')
      expect(broodlord.plusOneCounters ?? 0).toBe(0)
      expect(game.find('ally-1').plusOneCounters ?? 0).toBe(0)
      expect(game.seats[0].handCards.length).toBe(handBefore)
    })
  })

  describe("A6C Aurelia's Fury", () => {
    it('divides X damage among creatures and players, taps damaged creatures, and stops damaged players from casting noncreature spells (but allows creature spells)', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant') // 3/3

      // Refuses 0 targets when X > 0 (CR 601.2d) and refuses bad division sum.
      expect(game.cast("Aurelia's Fury", { targetCardIds: [] }, { xValue: 3 }).ok).toBe(false)
      expect(game.cast("Aurelia's Fury", { targetCardIds: ['giant'], targetSeatIds: [2], divisions: [2, 2] }, { xValue: 3 }).ok).toBe(false)

      // Valid: 1 damage to giant (3/3 -> survives and taps), 2 damage to opponent (seat 2 -> 18 life and can't cast noncreature spells).
      const cast = game.cast("Aurelia's Fury", { targetCardIds: ['giant'], targetSeatIds: [2], divisions: [1, 2] }, { xValue: 3 })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()

      expect(game.find('giant').damageMarked).toBe(1)
      expect(game.find('giant').rotation).toBe(90)
      expect(game.seats[1].lifeTotal).toBe(18)

      // Opponent cannot cast a noncreature spell this turn, but can still cast a creature spell.
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 2
      expect(game.castRaw(2, 'Lightning Bolt', 'opp-bolt', { targetSeatId: 1 }).ok).toBe(false)
      expect(game.castRaw(2, 'Grizzly Bears', 'opp-bears').ok).toBe(true)
    })

    it('allows X = 0 with 0 targets and rejects targeting when X = 0', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast("Aurelia's Fury", { targetCardIds: ['giant'], divisions: [1] }, { xValue: 0 }).ok).toBe(false)
      const cast = game.cast("Aurelia's Fury", {}, { xValue: 0 })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.find('giant').rotation).toBe(0)
    })
  })

  describe('A6C Undercity Upheaval', () => {
    it('distributes +1/+1 counters equal to creature cards in your graveyard as cast (ignoring noncreatures) and grants vigilance', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'ally-1')
      game.put(1, 'Hill Giant', 'ally-2')
      game.put(1, 'Grizzly Bears', 'gy-cr-1', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'gy-cr-2', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'gy-cr-3', 'graveyardCards')
      game.put(1, 'Lightning Bolt', 'gy-noncr', 'graveyardCards')

      // Refuses wrong sum (must divide 3, not 4) and refuses 0 targets when X = 3.
      expect(game.cast('Undercity Upheaval', { targetCardIds: ['ally-1'], divisions: [4] }).ok).toBe(false)
      expect(game.cast('Undercity Upheaval', { targetCardIds: [] }).ok).toBe(false)

      // Valid: divide 3 counters as 2 and 1.
      const cast = game.cast('Undercity Upheaval', { targetCardIds: ['ally-1', 'ally-2'], divisions: [2, 1] })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()

      expect(game.find('ally-1').plusOneCounters).toBe(2)
      expect(game.find('ally-2').plusOneCounters).toBe(1)
      expect(game.view(game.find('ally-1')).keywords).toContain('Vigilance')
      expect(game.view(game.find('ally-2')).keywords).toContain('Vigilance')
    })

    it('with 0 creature cards in graveyard, casts with 0 targets and still grants vigilance', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'ally-1')
      game.put(1, 'Lightning Bolt', 'gy-noncr', 'graveyardCards')

      expect(game.cast('Undercity Upheaval', { targetCardIds: ['ally-1'], divisions: [1] }).ok).toBe(false)
      const cast = game.cast('Undercity Upheaval', {})
      expect(cast.ok, cast.error).toBe(true)
      game.drain()

      expect(game.find('ally-1').plusOneCounters ?? 0).toBe(0)
      expect(game.view(game.find('ally-1')).keywords).toContain('Vigilance')
    })
  })

  describe("A6C Serra's Hymn", () => {
    const activateHymn = (game: any, cardId: string, targetCardIds: string[], selectedTargetSeatIdsInput: number[], targetDivisions?: number[]) =>
      activateLandAbility(
        game.seats, game.state, 1, cardId, 0,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, undefined,
        targetCardIds, selectedTargetSeatIdsInput,
        undefined, undefined, undefined, undefined, undefined, undefined, targetDivisions,
      ) as any

    it('adds verse counters on upkeep (optional) and sacrifices to divide damage prevention equal to verse counters', () => {
      const game = familyTable(cards) as any
      const hymn = game.put(1, "Serra's Hymn", 'hymn')
      game.put(1, 'Hill Giant', 'giant')

      // Upkeep trigger adds a verse counter when accepted, none when declined.
      game.trigger([{ type: 'upkeep-begins', seatId: 1, cardId: 'hymn' }])
      game.drain(['yes'])
      expect(hymn.verseCounters).toBe(1)

      game.trigger([{ type: 'upkeep-begins', seatId: 1, cardId: 'hymn' }])
      game.drain(['no'])
      expect(hymn.verseCounters).toBe(1)

      // Set verse counters to 3.
      hymn.verseCounters = 3

      // Refuses 0 targets when verse counters = 3, and refuses sum != 3.
      expect(activateHymn(game, 'hymn', [], []).ok).toBe(false)
      expect(activateHymn(game, 'hymn', ['giant'], [1], [2, 2]).ok).toBe(false)

      // Divide 3 prevention: 1 to giant, 2 to seat 1.
      const act = activateHymn(game, 'hymn', ['giant'], [1], [1, 2])
      expect(act.ok, act.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('hymn')

      // Lightning Bolt (3 damage) to seat 1 -> 2 prevented, only 1 dealt (19 life).
      expect(game.cast('Lightning Bolt', { targetSeatId: 1 }).ok).toBe(true)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(19)

      // Lightning Bolt (3 damage) to giant (3/3) -> 1 prevented, 2 dealt -> survives with 2 damage marked.
      expect(game.cast('Lightning Bolt', { targetCardId: 'giant' }).ok).toBe(true)
      game.drain()
      expect(game.find('giant').damageMarked).toBe(2)
    })

    it('allows 0 targets when verse counters = 0 and rejects targeting when 0', () => {
      const game = familyTable(cards) as any
      game.put(1, "Serra's Hymn", 'hymn-0')
      game.put(1, 'Hill Giant', 'giant')

      expect(activateHymn(game, 'hymn-0', ['giant'], [], [1]).ok).toBe(false)
      const ok = activateHymn(game, 'hymn-0', [], [], [])
      expect(ok.ok, ok.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('hymn-0')
    })
  })
})
