// Consolidated test suite (4 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpell, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceCombatStep, advanceTurnWithCombat, declareAttacker, declareBlocker, resolveCombatDamage } from '../server/combat-rules.mjs'
import { getClassLevel } from '../shared/class-level.ts'
import { castSpell as __imp_1_castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics as __imp_2_deriveCardCharacteristics, hasKeyword } from '../server/rules-characteristics.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { castSpell as __imp_0_castSpell, deriveCardCharacteristics as __imp_3_deriveCardCharacteristics, activateKeywordAbility, activateLandAbility } from '../server/rules-engine.mjs'
import { tapBasicLandForMana } from '../server/rules-mana.mjs'
import { resolveRadCounters } from '../server/rules-state/rules-mill.mjs'
import { canSacrificePermanentForRules, performDrawEvent } from '../server/rules-state.mjs'
import { advance, pass, runTo } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("a5d-replacements-triggers-combat", () => {
  const castSpell = __imp_0_castSpell
  // A5D: 13 cards across replacements, triggers, combat requirements, and sacrificed/turn-history quantities.
  const NAMES = [
    'Spider-Sense', 'Blightbeetle', "Artist's Talent", 'Solemnity', 'Strong, the Brutish Thespian',
    'Siona, Captain of the Pyleas', 'Netherese Puzzle-Ward', 'Eddymurk Crab', 'Gorm the Great',
    'Cleaver Skaab', 'Fiery Bombardment', 'Voracious Bibliophile', 'Genesis of the Daleks',
    'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Goblin Guide', 'Shivan Dragon', 'Ball Lightning',
    'Walking Corpse', 'Shock', 'Lightning Bolt', 'Divination', 'Giant Growth', 'Pacifism',
    'Raise the Alarm', 'Mind Rot', 'Virulent Wound', 'Sol Ring', 'Virtus the Veiled',
    'Island', 'Forest', 'Mountain', 'Plains', 'Swamp', 'Llanowar Elves', 'Elvish Mystic',
    'Soul Warden', "Ajani's Pridemate", 'Arcane Signet', 'Visions of Duplicity',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const totalMana = (game: any) => Object.values(game.seats[0].manaCounters).reduce((s: number, n: any) => s + n, 0) as number

  const castCard = (game: any, seatId: number, card: any, targets: any = {}, choices: any = {}) =>
    castSpell(game.seats, game.state, seatId, card.id, getCardSpell(card), targets, getBattlefieldTriggeredAbilities, choices) as any

  describe('A5D Stack targeting & Web-slinging: Spider-Sense', () => {
    it('counters an instant, sorcery, or triggered ability; refuses creature spells; supports web-slinging {U}', () => {
      const game = familyTable(cards) as any
      // 1. Cast Spider-Sense via web-slinging {U} returning a tapped creature to counter opponent's Shock
      const tappedBear = game.put(1, 'Grizzly Bears', 'tappedBear')
      tappedBear.rotation = 90
      const shock = game.put(2, 'Shock', 'oppShock', 'handCards')
      const ss1 = game.put(1, 'Spider-Sense', 'ss1', 'handCards')
      game.mana(2)
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 2
      const castShock = castCard(game, 2, shock, { targetSeatId: 1 })
      expect(castShock.ok, castShock.error).toBe(true)
      const shockStackId = game.state.stack.at(-1).id
      game.mana(1)
      const beforeMana = totalMana(game)
      game.state.prioritySeatId = 1
      const castWeb = castCard(game, 1, ss1, { targetStackObjectId: shockStackId, stackObjectId: shockStackId }, {
        costs: { alternative: 0, payments: [{ cardIds: [tappedBear.id] }] },
      })
      expect(castWeb.ok, castWeb.error).toBe(true)
      expect(beforeMana - totalMana(game)).toBe(1) // paid {U} via web-slinging!
      expect(game.seats[0].handCards.some((c: any) => c.id === tappedBear.id)).toBe(true)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(20) // Shock was countered!

      // 2. Refuses a creature spell on the stack
      const g2 = familyTable(cards) as any
      const bears = g2.put(2, 'Grizzly Bears', 'oppBears', 'handCards')
      const ss2 = g2.put(1, 'Spider-Sense', 'ss2', 'handCards')
      g2.mana(2); g2.state.activeSeatId = 2; g2.state.prioritySeatId = 2
      expect(castCard(g2, 2, bears).ok).toBe(true)
      const bearsStackId = g2.state.stack.at(-1).id
      g2.mana(1); g2.state.prioritySeatId = 1
      expect(castCard(g2, 1, ss2, { targetStackObjectId: bearsStackId, stackObjectId: bearsStackId }).ok).toBe(false)

      // 3. Counters a triggered ability on the stack (Soul Warden lifegain trigger)
      const g3 = familyTable(cards) as any
      g3.put(2, 'Soul Warden', 'warden')
      const bears3 = g3.put(1, 'Grizzly Bears', 'b3', 'handCards')
      const ss3 = g3.put(1, 'Spider-Sense', 'ss3', 'handCards')
      g3.mana(1)
      expect(castCard(g3, 1, bears3).ok).toBe(true)
      g3.resolve()
      const trigObj = g3.state.stack.find((s: any) => s.kind === 'triggeredAbility')
      expect(trigObj).toBeDefined()
      g3.mana(1)
      g3.state.prioritySeatId = 1
      const counterTrig = castCard(g3, 1, ss3, { targetStackObjectId: trigObj.id, stackObjectId: trigObj.id })
      expect(counterTrig.ok, counterTrig.error).toBe(true)
      g3.drain()
      expect(g3.seats[1].lifeTotal).toBe(20) // Soul Warden trigger countered!
    })
  })

  describe('A5D Counter-placement prevention: Blightbeetle & Solemnity', () => {
    it('Blightbeetle prevents +1/+1 counters on opponents creatures, not your own, and has protection from green', () => {
      const game = familyTable(cards) as any
      const beetle = game.put(1, 'Blightbeetle', 'beetle')
      const oppPridemate = game.put(2, "Ajani's Pridemate", 'oppPride')
      const myPridemate = game.put(1, "Ajani's Pridemate", 'myPride')
      game.put(2, 'Soul Warden', 'oppWarden')
      game.put(1, 'Soul Warden', 'myWarden')
      refreshBattlefieldRuleEffects(game.seats, game.state)

      // Cast a creature -> both Soul Wardens trigger -> both Pridemates trigger
      game.run('Grizzly Bears')
      expect(myPridemate.plusOneCounters ?? 0).toBe(1) // your creature still gets +1/+1
      expect(oppPridemate.plusOneCounters ?? 0).toBe(0) // opponent's creature prevented by Blightbeetle!

      // Protection from green: green spell Giant Growth cannot target Blightbeetle
      const gg = game.put(2, 'Giant Growth', 'gg', 'handCards')
      game.mana(2); game.state.prioritySeatId = 2
      expect(castCard(game, 2, gg, { targetCardId: beetle.id }).ok).toBe(false)
    })

    it('Solemnity prevents counters on players and on artifacts, creatures, enchantments, and lands', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Solemnity', 'solemnity')
      const strong = game.put(1, 'Strong, the Brutish Thespian', 'strong')
      strong.keywordValues = { Ward: 2 }
      refreshBattlefieldRuleEffects(game.seats, game.state)

      // Deal damage to Strong via Shock -> Enrage tries to give 3 rad counters to player AND 3 +1/+1 counters to Strong
      const shock = game.put(1, 'Shock', 'sShock', 'handCards')
      game.mana(1)
      const cShock = castCard(game, 1, shock, { targetCardId: strong.id })
      expect(cShock.ok, cShock.error).toBe(true)
      game.trigger(cShock.events ?? [])
      game.drain()
      expect(game.seats[0].radCounters ?? 0).toBe(0) // players can't get counters!
      expect(strong.plusOneCounters ?? 0).toBe(0) // creatures can't get counters!

      // Enchantment (Saga) also can't get lore counters while Solemnity is out
      const genesis = game.put(1, 'Genesis of the Daleks', 'gen', 'handCards')
      game.mana(1)
      const castGen = castCard(game, 1, genesis)
      expect(castGen.ok, castGen.error).toBe(true)
      game.trigger(castGen.events ?? [])
      game.drain()
      const genPerm = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Genesis of the Daleks')
      expect(genPerm).toBeDefined()
      expect(genPerm.loreCounters ?? 0).toBe(0) // Saga gets 0 lore counters under Solemnity!
    })
  })

  describe("A5D Class with level-gated replacement: Artist's Talent", () => {
    it('L1 rummages on noncreature spell; L2 reduces noncreature cost by {1}; L3 adds +2 noncombat damage to opponents/permanents', () => {
      const game = familyTable(cards) as any
      for (let i = 0; i < 6; i++) game.put(1, 'Mountain', `m${i}`, 'mainDeck')
      const talent = game.put(1, "Artist's Talent", 'talent', 'handCards')
      const discardFodder = game.put(1, 'Island', 'fodder', 'handCards')
      game.mana(1)
      const cTalent = castCard(game, 1, talent)
      expect(cTalent.ok, cTalent.error).toBe(true)
      game.trigger(cTalent.events ?? [])
      game.drain()
      const talentPerm = game.seats[0].battlefieldCards.find((c: any) => c.name === "Artist's Talent")
      expect(getClassLevel(talentPerm)).toBe(1)

      // At Level 1: Shock deals 2 damage to opponent (no +2 yet) and triggers optional discard+draw
      const shock1 = game.put(1, 'Shock', 'shock1', 'handCards')
      game.mana(1)
      const cShock1 = castCard(game, 1, shock1, { targetSeatId: 2 })
      expect(cShock1.ok, cShock1.error).toBe(true)
      game.trigger(cShock1.events ?? [])
      game.drain([discardFodder.id])
      expect(game.seats[1].lifeTotal).toBe(18) // 2 damage at L1
      expect(game.seats[0].graveyardCards.some((c: any) => c.id === discardFodder.id)).toBe(true)

      // Level up to Level 2 ({2}{R})
      game.mana(1)
      const up2 = game.activate(talentPerm.id, { index: 0 })
      expect(up2.ok, up2.error).toBe(true)
      game.trigger(up2.events ?? [])
      game.drain()
      expect(getClassLevel(talentPerm)).toBe(2)
      refreshBattlefieldRuleEffects(game.seats, game.state)

      // At Level 2: Divination ({2}{U}) costs {1}{U} = 2 mana (reduced by {1})
      const div = game.put(1, 'Divination', 'div', 'handCards')
      game.mana(1)
      const beforeDiv = totalMana(game)
      const cDiv = castCard(game, 1, div)
      expect(cDiv.ok, cDiv.error).toBe(true)
      expect(beforeDiv - totalMana(game)).toBe(2)
      game.trigger(cDiv.events ?? [])
      game.drain(['decline']) // decline optional discard

      // Level up to Level 3 ({2}{R})
      game.mana(1)
      const up3 = game.activate(talentPerm.id, { index: 1 })
      expect(up3.ok, up3.error).toBe(true)
      game.trigger(up3.events ?? [])
      game.drain()
      expect(getClassLevel(talentPerm)).toBe(3)
      refreshBattlefieldRuleEffects(game.seats, game.state)

      // At Level 3: Shock deals 2 + 2 = 4 noncombat damage to opponent
      const shock2 = game.put(1, 'Shock', 'shock2', 'handCards')
      game.mana(1)
      const oppBefore = game.seats[1].lifeTotal
      const cShock2 = castCard(game, 1, shock2, { targetSeatId: 2 })
      expect(cShock2.ok, cShock2.error).toBe(true)
      game.trigger(cShock2.events ?? [])
      game.drain(['decline'])
      expect(game.seats[1].lifeTotal).toBe(oppBefore - 4) // 2 + 2!

      // Combat damage is NOT increased by L3
      const oppBeforeCombat = game.seats[1].lifeTotal
      const bear = game.put(1, 'Grizzly Bears', 'myBear')
      bear.enteredTurnNumber = 0
      game.attack(bear.id)
      game.dealCombatDamage()
      expect(game.seats[1].lifeTotal).toBe(oppBeforeCombat - 2)
    })
  })

  describe('A5D Radiation life replacement: Strong, the Brutish Thespian', () => {
    it('Enrage gives 3 rad counters and 3 +1/+1 counters; radiation gains life instead of losing life', () => {
      const game = familyTable(cards) as any
      const strong = game.put(1, 'Strong, the Brutish Thespian', 'strong')
      strong.keywordValues = { Ward: 2 }
      game.put(1, 'Forest', 'l1', 'mainDeck')
      game.put(1, 'Grizzly Bears', 'nl1', 'mainDeck')
      game.put(1, 'Hill Giant', 'nl2', 'mainDeck')
      refreshBattlefieldRuleEffects(game.seats, game.state)

      const shock = game.put(1, 'Shock', 'strongShock', 'handCards')
      game.mana(1)
      const cShock = castCard(game, 1, shock, { targetCardId: strong.id })
      expect(cShock.ok, cShock.error).toBe(true)
      game.trigger(cShock.events ?? [])
      game.drain()
      expect(game.seats[0].radCounters).toBe(3)
      expect(strong.plusOneCounters).toBe(3)

      // Resolve rad counters: mills 3 (2 nonland, 1 land) -> GAINS 2 life instead of losing 2!
      resolveRadCounters(game.seats, game.state, 1, [])
      expect(game.seats[0].lifeTotal).toBe(22)
      expect(game.seats[0].radCounters).toBe(1)

      // Without Strong on seat 2, radiation still loses life
      game.put(2, 'Grizzly Bears', 'oppNl', 'mainDeck')
      game.seats[1].radCounters = 1
      resolveRadCounters(game.seats, game.state, 2, [])
      expect(game.seats[1].lifeTotal).toBe(19)
    })
  })

  describe('A5D Aura attachment trigger: Siona, Captain of the Pyleas', () => {
    it('enters looks at top 7 for an Aura to hand; creates 1/1 Human Soldier when your Aura attaches to your creature (not opponent creature)', () => {
      const game = familyTable(cards) as any
      for (let i = 0; i < 6; i++) game.put(1, 'Plains', `p${i}`, 'mainDeck')
      const auraInDeck = game.put(1, 'Pacifism', 'pacDeck', 'mainDeck')
      const siona = game.put(1, 'Siona, Captain of the Pyleas', 'siona', 'handCards')
      game.mana(1)
      const cSiona = castCard(game, 1, siona)
      expect(cSiona.ok, cSiona.error).toBe(true)
      game.trigger(cSiona.events ?? [])
      game.drain([[auraInDeck.id]])
      expect(game.seats[0].handCards.some((c: any) => c.id === auraInDeck.id)).toBe(true)

      const sionaPerm = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Siona, Captain of the Pyleas')
      const oppBear = game.put(2, 'Grizzly Bears', 'oppBear')

      // Cast Pacifism targeting Siona (creature you control) -> creates 1/1 Human Soldier
      game.mana(1)
      const cPac1 = castCard(game, 1, auraInDeck, { targetCardId: sionaPerm.id })
      expect(cPac1.ok, cPac1.error).toBe(true)
      game.trigger(cPac1.events ?? [])
      game.drain()
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Human Soldier')).toHaveLength(1)

      // Cast Pacifism targeting opponent's creature -> does NOT trigger Siona
      const pac2 = game.put(1, 'Pacifism', 'pac2', 'handCards')
      game.mana(1)
      const cPac2 = castCard(game, 1, pac2, { targetCardId: oppBear.id })
      expect(cPac2.ok, cPac2.error).toBe(true)
      game.trigger(cPac2.events ?? [])
      game.drain()
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Human Soldier')).toHaveLength(1)
    })
  })

  describe('A5D Highest natural die result: Netherese Puzzle-Ward', () => {
    it('upkeep rolls d4 and scries X; draws a card ONLY when rolling highest natural result (4 on d4)', () => {
      const game = familyTable(cards) as any
      for (let i = 0; i < 8; i++) game.put(1, 'Island', `i${i}`, 'mainDeck')
      game.put(1, 'Netherese Puzzle-Ward', 'ward')

      // Advance to seat 1's next upkeep (turn 3) with Math.random mocked to 0.99 => rolls natural 4!
      advance(game, 'cleanup', 1)
      advance(game, 'cleanup', 2)
      const handStart = game.seats[0].handCards.length
      const spy = vi.spyOn(Math, 'random').mockReturnValue(0.99)
      try {
        runTo(game, 'upkeep', 1)
        game.drain()
        expect(game.seats[0].handCards.length).toBe(handStart + 1) // drew 1 for natural 4!
      } finally {
        spy.mockRestore()
      }

      // Advance to next seat 1 upkeep with Math.random mocked to 0.3 => rolls 2 (NOT highest natural result)
      advance(game, 'cleanup', 1)
      advance(game, 'cleanup', 2)
      const handBefore2 = game.seats[0].handCards.length
      const spy2 = vi.spyOn(Math, 'random').mockReturnValue(0.3)
      try {
        runTo(game, 'upkeep', 1)
        game.drain()
        expect(game.seats[0].handCards.length).toBe(handBefore2) // no draw on roll 2!
      } finally {
        spy2.mockRestore()
      }
    })
  })

  describe('A5D Self enters-tapped condition & GY cost reduction: Eddymurk Crab', () => {
    it('costs {1} less per instant/sorcery in GY, taps up to 2 creatures on ETB, enters untapped on your turn and tapped on opponent turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Shock', 'gy1', 'graveyardCards')
      game.put(1, 'Divination', 'gy2', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'gyBear', 'graveyardCards')
      const opp1 = game.put(2, 'Grizzly Bears', 'opp1')
      const opp2 = game.put(2, 'Hill Giant', 'opp2')

      // On your turn: costs {5}{U}{U} - {2} = 5 mana, enters UNTAPPED, taps 2 creatures
      const crab1 = game.put(1, 'Eddymurk Crab', 'crab1', 'handCards')
      game.mana(1)
      const before1 = totalMana(game)
      const c1 = castCard(game, 1, crab1)
      expect(c1.ok, c1.error).toBe(true)
      expect(before1 - totalMana(game)).toBe(5)
      game.trigger(c1.events ?? [])
      game.drain([[opp1.id, opp2.id]])
      const crab1Perm = game.seats[0].battlefieldCards.find((c: any) => c.id === crab1.id)
      expect(crab1Perm.rotation ?? 0).toBe(0)
      expect(opp1.rotation).toBe(90)
      expect(opp2.rotation).toBe(90)

      // On opponent's turn (Flash): enters TAPPED!
      const crab2 = game.put(1, 'Eddymurk Crab', 'crab2', 'handCards')
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 1
      game.mana(1)
      const c2 = castCard(game, 1, crab2)
      expect(c2.ok, c2.error).toBe(true)
      game.trigger(c2.events ?? [])
      game.drain([[]])
      const crab2Perm = game.seats[0].battlefieldCards.find((c: any) => c.id === crab2.id)
      expect(crab2Perm.rotation).toBe(90)
    })
  })

  describe('A5D Must be blocked by two or more creatures if able: Gorm the Great', () => {
    it('requires at least 2 blockers when defending player has 2+ able blockers, allows 1 when only 1 is able', () => {
      const game = familyTable(cards) as any
      const gorm = game.put(1, 'Gorm the Great', 'gorm')
      gorm.enteredTurnNumber = 0
      const blk1 = game.put(2, 'Grizzly Bears', 'blk1')
      const blk2 = game.put(2, 'Hill Giant', 'blk2')
      refreshBattlefieldRuleEffects(game.seats, game.state)

      runTo(game, 'declareAttackers', 1)
      expect(declareAttacker(game.seats, game.state, 1, gorm.id, 2).ok).toBe(true)
      advance(game, 'declareAttackers', 1)

      expect(advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities).ok).toBe(false)
      expect(declareBlocker(game.seats, game.state, 2, blk1.id, gorm.id).ok).toBe(true)
      expect(advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities).ok).toBe(false)
      expect(declareBlocker(game.seats, game.state, 2, blk2.id, gorm.id).ok).toBe(true)
      expect(advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities).ok).toBe(true)

      const g2 = familyTable(cards) as any
      const gorm2 = g2.put(1, 'Gorm the Great', 'gorm2')
      gorm2.enteredTurnNumber = 0
      const soloBlk = g2.put(2, 'Grizzly Bears', 'soloBlk')
      refreshBattlefieldRuleEffects(g2.seats, g2.state)
      runTo(g2, 'declareAttackers', 1)
      expect(declareAttacker(g2.seats, g2.state, 1, gorm2.id, 2).ok).toBe(true)
      advance(g2, 'declareAttackers', 1)
      expect(declareBlocker(g2.seats, g2.state, 2, soloBlk.id, gorm2.id).ok).toBe(true)
      expect(advanceCombatStep(g2.seats, g2.state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    })
  })

  describe('A5D Sacrificed-cost copy & red mana symbols: Cleaver Skaab & Fiery Bombardment', () => {
    it('Cleaver Skaab sacrifices another Zombie (refuses itself or non-Zombie) and creates two token copies of it', () => {
      const game = familyTable(cards) as any
      const skaab = game.put(1, 'Cleaver Skaab', 'skaab')
      skaab.enteredTurnNumber = 0
      const zombie = game.put(1, 'Walking Corpse', 'corpse')
      const bear = game.put(1, 'Grizzly Bears', 'bear')

      game.mana(1)
      expect(game.activate(skaab.id, { index: 0, costPayments: [{ cardIds: [skaab.id] }] }).ok).toBe(false)
      expect(game.activate(skaab.id, { index: 0, costPayments: [{ cardIds: [bear.id] }] }).ok).toBe(false)

      const act = game.activate(skaab.id, { index: 0, costPayments: [{ cardIds: [zombie.id] }] })
      expect(act.ok, act.error).toBe(true)
      game.trigger(act.events ?? [])
      game.drain()
      expect(game.seats[0].graveyardCards.some((c: any) => c.id === zombie.id)).toBe(true)
      const copies = game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Walking Corpse' && c.isToken)
      expect(copies).toHaveLength(2)
    })

    it('Fiery Bombardment deals damage equal to red mana symbols in sacrificed creature mana cost (3 for Ball Lightning, 0 for Grizzly Bears)', () => {
      const game = familyTable(cards) as any
      const bomb = game.put(1, 'Fiery Bombardment', 'bomb')
      const ball = game.put(1, 'Ball Lightning', 'ball')
      const bear = game.put(1, 'Grizzly Bears', 'bear')

      game.mana(1)
      const act1 = game.activate(bomb.id, { index: 0, targetSeatId: 2, costPayments: [{ cardIds: [ball.id] }] })
      expect(act1.ok, act1.error).toBe(true)
      game.trigger(act1.events ?? [])
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)

      game.mana(1)
      const act2 = game.activate(bomb.id, { index: 0, targetSeatId: 2, costPayments: [{ cardIds: [bear.id] }] })
      expect(act2.ok, act2.error).toBe(true)
      game.trigger(act2.events ?? [])
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
    })
  })

  describe('A5D Spell target count trigger: Voracious Bibliophile', () => {
    it('draws cards equal to target count on targeted spells, does not trigger on untargeted spells', () => {
      const game = familyTable(cards) as any
      for (let i = 0; i < 6; i++) game.put(1, 'Island', `i${i}`, 'mainDeck')
      game.put(1, 'Voracious Bibliophile', 'biblio')
      const b1 = game.put(2, 'Grizzly Bears', 'b1')
      const b2 = game.put(2, 'Hill Giant', 'b2')

      const h0 = game.seats[0].handCards.length
      game.run('Raise the Alarm')
      expect(game.seats[0].handCards.length).toBe(h0)

      const h1 = game.seats[0].handCards.length
      game.run('Shock', { targetSeatId: 2 })
      expect(game.seats[0].handCards.length).toBe(h1 + 1)

      const h2 = game.seats[0].handCards.length
      game.run('Visions of Duplicity', { targetCardId: b1.id, secondTargetCardId: b2.id })
      expect(game.seats[0].handCards.length).toBe(h2 + 2)
    })
  })

  describe('A5D Saga + total power died this turn: Genesis of the Daleks', () => {
    it('Ch I-III create 1, 2, 3 Dalek tokens; Ch IV villainous choice destroys Daleks and deals total dead Dalek power, or destroys non-Daleks', () => {
      const game = familyTable(cards) as any
      const saga = game.put(1, 'Genesis of the Daleks', 'gen', 'handCards')
      game.mana(1)
      const cSaga = castCard(game, 1, saga)
      expect(cSaga.ok, cSaga.error).toBe(true)
      game.trigger(cSaga.events ?? [])
      game.drain()
      const sagaPerm = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Genesis of the Daleks')
      expect(sagaPerm.loreCounters).toBe(1)
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Dalek')).toHaveLength(1)

      advance(game, 'cleanup', 1); advance(game, 'cleanup', 2); runTo(game, 'precombatMain', 1); game.drain()
      expect(sagaPerm.loreCounters).toBe(2)
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Dalek')).toHaveLength(3)

      advance(game, 'cleanup', 1); advance(game, 'cleanup', 2); runTo(game, 'precombatMain', 1); game.drain()
      expect(sagaPerm.loreCounters).toBe(3)
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Dalek')).toHaveLength(6)

      const oppBear = game.put(2, 'Grizzly Bears', 'oppBear')

      advance(game, 'cleanup', 1); advance(game, 'cleanup', 2); runTo(game, 'precombatMain', 1)
      game.drain(['2', 'daleks'])
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Dalek')).toHaveLength(0)
      expect(game.seats[1].battlefieldCards.some((c: any) => c.id === oppBear.id)).toBe(true)
      expect(game.seats[1].lifeTotal).toBe(2) // 20 - 18 = 2!

      const g2 = familyTable(cards) as any
      const s2 = g2.put(1, 'Genesis of the Daleks', 'gen2')
      s2.loreCounters = 3
      const d1 = g2.put(1, 'Grizzly Bears', 'myBear')
      const oppB = g2.put(2, 'Hill Giant', 'oppGiant')
      advance(g2, 'cleanup', 1); advance(g2, 'cleanup', 2); runTo(g2, 'precombatMain', 1)
      g2.drain(['2', 'nonDaleks'])
      expect(g2.seats[0].battlefieldCards.some((c: any) => c.id === d1.id)).toBe(false)
      expect(g2.seats[1].battlefieldCards.some((c: any) => c.id === oppB.id)).toBe(false)
      expect(g2.seats[1].lifeTotal).toBe(20)
    })
  })
})

describe("a8n-noted-additive-n3", () => {
  const castSpell = __imp_1_castSpell
  const deriveCardCharacteristics = __imp_2_deriveCardCharacteristics
  // A8N: Round 40 N3 noted additive pieces & optional-first-target cards (12 names).

  const NAMES = [
    'Kenessos, Priest of Thassa', 'Eligeth, Crossroads Augur', 'Outmaneuver', 'Rot-Curse Rakshasa',
    'Forsworn Paladin', 'Party Thrasher', "Jinnie Fay, Jetmir's Second", 'Zurzoth, Chaos Rider',
    'Orcish Mine', "Old Fat Spider Can't See Me", 'The Watcher in the Water', 'The Spot, Living Portal',
    'Opt', 'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Stormtide Leviathan', 'Raise the Alarm',
    'Shock', 'Divination', 'Forest', 'Island', 'Mountain', 'Swamp', 'Plains', 'Sol Ring',
    'Murder',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const ready = (game: any, card: any) => {
    game.state.cardsEnteredOrChangedControlThisTurn = (game.state.cardsEnteredOrChangedControlThisTurn ?? []).filter((id: string) => id !== card.id)
    return card
  }
  const toChoice = (game: any) => {
    for (let guard = 0; guard < 25 && !game.state.pendingKeywordChoice && game.state.stack.length; guard += 1) game.resolve()
  }
  const answer = (game: any, ...answers: any[]) => {
    for (const next of answers) {
      toChoice(game)
      const choice = game.state.pendingKeywordChoice
      expect(choice, `no choice for ${JSON.stringify(next)}`).toBeTruthy()
      if (Array.isArray(next) || choice.decision?.type === 'chooseObjects') {
        game.answer(choice.chooserSeatId, { values: [next].flat(), cardIds: [next].flat() })
      } else {
        game.answer(choice.chooserSeatId, { value: next })
      }
    }
  }

  describe('A8N Kenessos, Priest of Thassa & Eligeth, Crossroads Augur (scry-replacement)', () => {
    it('Kenessos replaces scry N with scry N+1 and its {3}{G/U} ability puts a sea monster onto the battlefield or non-monster on bottom', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Kenessos, Priest of Thassa', 'ken')
      game.put(1, 'Island', 'd1', 'mainDeck')
      game.put(1, 'Forest', 'd2', 'mainDeck')
      game.put(1, 'Mountain', 'd3', 'mainDeck')
      expect(game.cast('Opt', {}).ok).toBe(true)
      game.resolve()
      expect(game.seats[0].pendingInspection).toBe('scry')
      expect(game.seats[0].pendingInspectionCount).toBe(2)

      // Clear inspection and test {3}{G/U} with Stormtide Leviathan on top.
      game.seats[0].pendingInspection = null
      game.seats[0].pendingInspectionCount = 0
      game.state.pendingInspectionSeatId = null
      game.state.stack = []
      game.put(1, 'Stormtide Leviathan', 'lev', 'mainDeck')
      const act1 = game.activate('ken', { index: 0, hybrid: ['blue'] })
      expect(act1.ok, act1.error).toBe(true)
      answer(game, 'yes')
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('lev')

      // Non-sea-monster on top: cannot put onto BF, may put on bottom.
      game.put(1, 'Grizzly Bears', 'bearsTop', 'mainDeck')
      const act2 = game.activate('ken', { index: 0, hybrid: ['green'] })
      expect(act2.ok, act2.error).toBe(true)
      answer(game, 'yes')
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).not.toContain('bearsTop')
      expect(game.seats[0].mainDeck[0]?.id).toBe('bearsTop')
    })

    it('Eligeth replaces scry N with draw N; Kenessos + Eligeth offers CR 616.1 order choice', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Eligeth, Crossroads Augur', 'eli')
      game.put(1, 'Island', 'd1', 'mainDeck')
      game.put(1, 'Forest', 'd2', 'mainDeck')
      game.put(1, 'Mountain', 'd3', 'mainDeck')
      game.put(1, 'Plains', 'd4', 'mainDeck')
      const handBefore = game.seats[0].handCards.length
      expect(game.cast('Opt', {}).ok).toBe(true)
      game.drain()
      // Opt scries 1 (replaced by draw 1) + draws 1 = 2 cards drawn, no scry inspection.
      expect(game.seats[0].pendingInspection).toBeFalsy()
      expect(game.seats[0].handCards.length).toBe(handBefore + 2)

      // Now add Kenessos too -> CR 616.1 choice between draw 2 (modifyFirst) or draw 1 (drawFirst) for the scry 1.
      game.put(1, 'Kenessos, Priest of Thassa', 'ken')
      game.put(1, 'Island', 'd5', 'mainDeck')
      game.put(1, 'Forest', 'd6', 'mainDeck')
      game.put(1, 'Mountain', 'd7', 'mainDeck')
      const handBefore2 = game.seats[0].handCards.length
      expect(game.cast('Opt', {}).ok).toBe(true)
      answer(game, 'modifyFirst')
      game.drain()
      // Scry 1 -> +1 -> draw 2, plus Opt's draw 1 = 3 cards drawn.
      expect(game.seats[0].handCards.length).toBe(handBefore2 + 3)
    })
  })

  describe('A8N Outmaneuver (exact-counted-targets + blocked filter)', () => {
    it('makes X target blocked creatures assign combat damage as though unblocked, and refuses unblocked or wrong count', () => {
      const game = familyTable(cards) as any
      const a1 = ready(game, game.put(1, 'Hill Giant', 'a1')) // 3/3
      const a2 = ready(game, game.put(1, 'Grizzly Bears', 'a2')) // 2/2
      const a3 = ready(game, game.put(1, 'Grizzly Bears', 'a3')) // unblocked
      ready(game, game.put(2, 'Craw Wurm', 'b1'))
      ready(game, game.put(2, 'Craw Wurm', 'b2'))
      game.attack(a1.id, a2.id, a3.id)
      expect(declareBlocker(game.seats, game.state, 2, 'b1', a1.id).ok).toBe(true)
      expect(declareBlocker(game.seats, game.state, 2, 'b2', a2.id).ok).toBe(true)
      // Refusal: unblocked creature a3 is not a legal target.
      expect(game.cast('Outmaneuver', { targetCardIds: ['a3'] }, { xValue: 1 }).ok).toBe(false)
      // Refusal: X=2 with only 1 target.
      expect(game.cast('Outmaneuver', { targetCardIds: ['a1'] }, { xValue: 2 }).ok).toBe(false)
      // Positive: X=2 targeting a1 and a2.
      const cast = game.cast('Outmaneuver', { targetCardIds: ['a1', 'a2'] }, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      const lifeBefore = game.seats[1].lifeTotal
      game.runTo('combatDamage')
      const dmg = resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities) as any
      expect(dmg.ok, dmg.error).toBe(true)
      game.drain(['yes', 'yes'])
      // a1 (3) + a2 (2) + a3 (2) = 7 combat damage to player 2!
      expect(game.seats[1].lifeTotal).toBe(lifeBefore - 7)
    })
  })

  describe('A8N Rot-Curse Rakshasa (exact-counted-targets on activated ability + decayed counter)', () => {
    it('Renew puts a decayed counter on each of X target creatures (granting Decayed), refuses wrong count and instant speed', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Rot-Curse Rakshasa', 'rak', 'graveyardCards')
      const c1 = ready(game, game.put(2, 'Grizzly Bears', 'c1'))
      const c2 = ready(game, game.put(2, 'Hill Giant', 'c2'))
      // Refusal: X=2 with only 1 target.
      expect(game.activate('rak', { index: 0, xValue: 2, targetCardIds: ['c1'] }).ok).toBe(false)
      // Refusal: not sorcery speed (opponent's turn).
      game.state.activeSeatId = 2
      expect(game.activate('rak', { index: 0, xValue: 2, targetCardIds: ['c1', 'c2'] }).ok).toBe(false)
      // Positive: sorcery speed, X=2, 2 targets.
      game.state.activeSeatId = 1
      const ok = game.activate('rak', { index: 0, xValue: 2, targetCardIds: ['c1', 'c2'] })
      expect(ok.ok, ok.error).toBe(true)
      expect(game.zone(1, 'exileCards')).toContain('rak')
      game.drain()
      expect(getCounterAmount(c1, 'decayed')).toBe(1)
      expect(getCounterAmount(c2, 'decayed')).toBe(1)
      expect(hasKeyword(deriveCardCharacteristics(c1, game.state.continuousEffects ?? [], game.seats, game.state), 'Decayed')).toBe(true)
      expect(hasKeyword(deriveCardCharacteristics(c2, game.state.continuousEffects ?? [], game.seats, game.state), 'Decayed')).toBe(true)
    })
  })

  describe('A8N Forsworn Paladin (ability-mana-spent)', () => {
    it('creates a Treasure with ability 1, grants +2/+0 without Treasure mana and +2/+0 + deathtouch with Treasure mana', () => {
      const game = familyTable(cards) as any
      const pal = ready(game, game.put(1, 'Forsworn Paladin', 'pal'))
      const bears = ready(game, game.put(1, 'Grizzly Bears', 'bears'))
      const lifeBefore = game.seats[0].lifeTotal
      const makeT = game.activate(pal.id, { index: 0 })
      expect(makeT.ok, makeT.error).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(lifeBefore - 1)
      game.drain()
      const treasure = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Treasure')
      expect(treasure).toBeTruthy()

      // Activate pump WITHOUT Treasure mana -> +2/+0 only, no deathtouch.
      const pump1 = game.activate(pal.id, { index: 1, targetCardId: bears.id })
      expect(pump1.ok, pump1.error).toBe(true)
      game.drain()
      const ch1 = deriveCardCharacteristics(bears, game.state.continuousEffects ?? [], game.seats, game.state)
      expect(ch1.power).toBe(4)
      expect(hasKeyword(ch1, 'Deathtouch')).toBe(false)

      // Empty pool, crack Treasure for {B}, add {2} non-treasure, activate pump -> gains deathtouch!
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
      game.seats[0].landManaPool = []
      const sacT = activateLandAbility(game.seats, game.state, 1, treasure.id, 0, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'black') as any
      expect(sacT.ok, sacT.error).toBe(true)
      game.drain()
      const pump2 = activateLandAbility(game.seats, game.state, 1, pal.id, 1, bears.id) as any
      expect(pump2.ok, pump2.error).toBe(true)
      game.drain()
      const ch2 = deriveCardCharacteristics(bears, game.state.continuousEffects ?? [], game.seats, game.state)
      expect(ch2.power).toBe(6)
      expect(hasKeyword(ch2, 'Deathtouch')).toBe(true)
    })
  })

  describe('A8N Party Thrasher (grant-spell-keyword-from-exile)', () => {
    it('grants Convoke to noncreature spells cast from exile (not from hand, not creature spells) and runs first-main impulse trigger', () => {
      const game = familyTable(cards) as any
      const pt = ready(game, game.put(1, 'Party Thrasher', 'pt'))
      const bears = ready(game, game.put(1, 'Grizzly Bears', 'bears'))
      game.put(1, 'Shock', 'handShock', 'handCards')
      game.put(1, 'Divination', 'exileDiv', 'mainDeck')
      game.put(1, 'Hill Giant', 'exileGiant', 'mainDeck')

      // Trigger first main phase: may discard -> exile top 2 -> choose Divination.
      game.trigger([{ type: 'first-main-phase-begins', seatId: 1 }])
      answer(game, 'yes', 'handShock', ['exileDiv'])
      game.drain()
      expect(game.zone(1, 'exileCards')).toContain('exileDiv')
      expect(game.zone(1, 'exileCards')).toContain('exileGiant')

      // Cast Divination ({2}{U}) from exile using Convoke (tapping 2 creatures + paying {U}).
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 }
      const exiledDiv = game.seats[0].exileCards.find((c: any) => c.id === 'exileDiv')
      const castDiv = castSpell(game.seats, game.state, 1, 'exileDiv', getCardSpellDefinition(exiledDiv), {}, getBattlefieldTriggeredAbilities, {
        sourceZone: 'landImpulse', convokeCardIds: [pt.id, bears.id],
      }) as any
      expect(castDiv.ok, castDiv.error).toBe(true)
      expect(pt.rotation).toBe(90)
      expect(bears.rotation).toBe(90)

      // Refusal: noncreature spell cast from HAND does NOT have Convoke.
      pt.rotation = 0
      const handDiv = game.put(1, 'Divination', 'handDiv', 'handCards')
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 1 }
      const badHand = castSpell(game.seats, game.state, 1, handDiv.id, getCardSpellDefinition(handDiv), {}, getBattlefieldTriggeredAbilities, {
        convokeCardIds: [pt.id],
      }) as any
      expect(badHand.ok).toBe(false)

      // Refusal: creature spell cast from EXILE does NOT have Convoke.
      const exCreature = game.put(1, 'Grizzly Bears', 'exBears', 'exileCards')
      exCreature.landImpulsePermission = { controllerSeatId: 1, sourceCardId: pt.id, kind: 'play', duration: 'endOfCurrentTurn', turnNumber: game.state.turnNumber }
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 0 }
      const badCreature = castSpell(game.seats, game.state, 1, exCreature.id, getCardSpellDefinition(exCreature), {}, getBattlefieldTriggeredAbilities, {
        sourceZone: 'landImpulse', convokeCardIds: [pt.id],
      }) as any
      expect(badCreature.ok).toBe(false)
    })
  })

  describe("A8N Jinnie Fay, Jetmir's Second (token-replacement-choice)", () => {
    it('lets you replace token creation with 2/2 haste Cats, 3/1 vigilance Dogs, or keep original; does not replace opponent tokens', () => {
      const game = familyTable(cards) as any
      game.put(1, "Jinnie Fay, Jetmir's Second", 'jf')
      // Choice 1: Cats (token:0)
      const r1 = game.cast('Raise the Alarm', {})
      expect(r1.ok, r1.error).toBe(true)
      answer(game, 'token:0')
      game.drain()
      const cats = game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Cat')
      expect(cats.length).toBe(2)
      expect(Number(cats[0].power)).toBe(2)
      expect(Number(cats[0].toughness)).toBe(2)
      expect(cats[0].keywords).toContain('Haste')

      // Choice 2: Dogs (token:1)
      const r2 = game.cast('Raise the Alarm', {})
      expect(r2.ok, r2.error).toBe(true)
      answer(game, 'token:1')
      game.drain()
      const dogs = game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Dog')
      expect(dogs.length).toBe(2)
      expect(Number(dogs[0].power)).toBe(3)
      expect(Number(dogs[0].toughness)).toBe(1)
      expect(dogs[0].keywords).toContain('Vigilance')

      // Choice 3: Keep original (keep)
      const r3 = game.cast('Raise the Alarm', {})
      expect(r3.ok, r3.error).toBe(true)
      answer(game, 'keep')
      game.drain()
      const soldiers = game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Soldier')
      expect(soldiers.length).toBe(2)

      // Refusal: opponent creating tokens is NOT offered replacement.
      const oppAlarm = game.put(2, 'Raise the Alarm', 'oppAlarm', 'handCards')
      expect(game.castRaw(2, 'Raise the Alarm', oppAlarm.id, {}).ok).toBe(true)
      game.drain()
      expect(game.state.pendingKeywordChoice).toBeFalsy()
      expect(game.seats[1].battlefieldCards.filter((c: any) => c.name === 'Soldier').length).toBe(2)
    })
  })

  describe('A8N Zurzoth, Chaos Rider (opponent-first-draw-not-their-turn + Devils attack)', () => {
    it('creates a Devil on opponent first draw during your turn (not second, not their turn) and triggers draw + random discard when Devils attack a player', () => {
      const game = familyTable(cards) as any
      const zurzoth = ready(game, game.put(1, 'Zurzoth, Chaos Rider', 'zur'))
      game.put(2, 'Island', 'o1', 'mainDeck')
      game.put(2, 'Island', 'o2', 'mainDeck')
      game.put(2, 'Island', 'o3', 'mainDeck')
      game.put(1, 'Mountain', 'm1', 'mainDeck')
      game.put(1, 'Mountain', 'm2', 'mainDeck')
      game.state.activeSeatId = 1

      // Opponent draws 1st card on your turn -> triggers Devil token!
      const draw1 = performDrawEvent(game.seats, game.state, 2, 1, null)
      expect(draw1.ok).toBe(true)
      game.trigger(draw1.events)
      game.drain()
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Devil').length).toBe(1)

      // Opponent draws 2nd card on your turn -> does NOT trigger!
      const draw2 = performDrawEvent(game.seats, game.state, 2, 1, null)
      game.trigger(draw2.events)
      game.drain()
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Devil').length).toBe(1)

      // Opponent's own turn: 1st draw does NOT trigger!
      game.state.activeSeatId = 2
      game.state.cardsDrawnThisTurnBySeat = {}
      const draw3 = performDrawEvent(game.seats, game.state, 2, 1, null)
      game.trigger(draw3.events)
      game.drain()
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Devil').length).toBe(1)

      // Attack player 2 with Zurzoth (a Devil) -> both you and player 2 draw 1, then discard 1 at random.
      game.state.activeSeatId = 1
      const h1 = game.seats[0].handCards.length
      const h2 = game.seats[1].handCards.length
      const g1 = game.seats[0].graveyardCards.length
      const g2 = game.seats[1].graveyardCards.length
      game.attack(zurzoth.id)
      game.drain()
      expect(game.seats[0].handCards.length).toBe(h1)
      expect(game.seats[1].handCards.length).toBe(h2)
      expect(game.seats[0].graveyardCards.length).toBe(g1 + 1)
      expect(game.seats[1].graveyardCards.length).toBe(g2 + 1)
    })
  })

  describe('A8N Orcish Mine (last-counter-removed-trigger)', () => {
    it('enters with 3 ore counters, removes on upkeep and enchanted land tap, and destroys land + deals 2 on last ore counter', () => {
      const game = familyTable(cards) as any
      const oppLand = game.put(2, 'Forest', 'oppForest')
      const otherLand = game.put(2, 'Island', 'oppIsland')
      const cast = game.cast('Orcish Mine', { targetCardId: oppLand.id })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      const mine = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Orcish Mine')
      expect(mine).toBeTruthy()
      expect(getCounterAmount(mine, 'ore')).toBe(3)

      // Tapping a different land does NOT remove an ore counter.
      game.state.prioritySeatId = 2
      const tOther = tapBasicLandForMana(game.seats, game.state, 2, otherLand.id) as any
      if (tOther.events) game.trigger(tOther.events)
      game.drain()
      expect(getCounterAmount(mine, 'ore')).toBe(3)

      // Upkeep trigger removes 1 ore counter (3 -> 2).
      game.trigger([{ type: 'upkeep-begins', seatId: 1, cardId: mine.id }])
      game.drain()
      expect(getCounterAmount(mine, 'ore')).toBe(2)

      // Tap enchanted land -> removes 1 ore counter (2 -> 1), land NOT destroyed.
      game.state.prioritySeatId = 2
      const tap1 = tapBasicLandForMana(game.seats, game.state, 2, oppLand.id) as any
      expect(tap1.ok, tap1.error).toBe(true)
      game.trigger(tap1.events ?? [])
      game.drain()
      expect(getCounterAmount(mine, 'ore')).toBe(1)
      expect(game.zone(2, 'battlefieldCards')).toContain(oppLand.id)

      // Untap and tap again -> 1 -> 0 -> destroys enchanted land & deals 2 damage to its controller!
      const lifeBefore = game.seats[1].lifeTotal
      oppLand.rotation = 0
      game.state.prioritySeatId = 2
      const tap2 = tapBasicLandForMana(game.seats, game.state, 2, oppLand.id) as any
      expect(tap2.ok, tap2.error).toBe(true)
      game.trigger(tap2.events ?? [])
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain(oppLand.id)
      expect(game.seats[1].lifeTotal).toBe(lifeBefore - 2)
    })
  })

  describe("A8N Old Fat Spider Can't See Me (prevent-damage-while-source)", () => {
    it('grants hexproof (I), prevents all damage by target creature while on BF (II), draws on III/IV, and ends both when Saga leaves', () => {
      const game = familyTable(cards) as any
      const yours = ready(game, game.put(1, 'Grizzly Bears', 'yours'))
      const foe = ready(game, game.put(2, 'Hill Giant', 'foe'))
      game.put(1, 'Island', 'd1', 'mainDeck')
      game.put(1, 'Island', 'd2', 'mainDeck')
      const cast = game.cast("Old Fat Spider Can't See Me", {})
      expect(cast.ok, cast.error).toBe(true)
      // Chapter I triggers on entry: choose your creature.
      answer(game, yours.id)
      game.drain()
      const saga = game.seats[0].battlefieldCards.find((c: any) => c.name === "Old Fat Spider Can't See Me")
      expect(saga).toBeTruthy()
      expect(hasKeyword(deriveCardCharacteristics(yours, game.state.continuousEffects ?? [], game.seats, game.state), 'Hexproof')).toBe(true)

      // Advance to next precombat main -> Chapter II triggers: choose foe.
      game.runTo('firstMain', 1)
      answer(game, foe.id)
      game.drain()

      // Foe attacks: damage is prevented while Saga is on BF!
      const lifeBefore = game.seats[0].lifeTotal
      game.attackAs(2, foe.id)
      game.dealCombatDamage()
      expect(game.seats[0].lifeTotal).toBe(lifeBefore)

      // Chapter III & Chapter IV -> Saga sacrificed as SBA -> hexproof and damage prevention BOTH end!
      const handBefore = game.seats[0].handCards.length
      game.runTo('firstMain', 1)
      game.drain()
      game.runTo('firstMain', 1)
      game.drain()
      expect(game.seats[0].handCards.length).toBeGreaterThanOrEqual(handBefore + 2)
      expect(game.zone(1, 'graveyardCards')).toContain(saga.id)
      expect(hasKeyword(deriveCardCharacteristics(yours, game.state.continuousEffects ?? [], game.seats, game.state), 'Hexproof')).toBe(false)

      // Now foe deals combat damage normally!
      foe.rotation = 0
      game.attackAs(2, foe.id)
      game.dealCombatDamage()
      expect(game.seats[0].lifeTotal).toBe(lifeBefore - 3)
    })
  })

  describe('A8N The Watcher in the Water (B5 targetGroups optional first group)', () => {
    it('enters tapped with 9 stun counters, creates Tentacle on opponent-turn draw, and Tentacle dies allows declining Kraken while stunning nonland permanent', () => {
      const game = familyTable(cards) as any
      const foeArt = game.put(2, 'Sol Ring', 'foeRing')
      game.put(1, 'Island', 'd1', 'mainDeck')
      game.put(1, 'Island', 'd2', 'mainDeck')
      const cast = game.cast('The Watcher in the Water', {})
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      const watcher = game.seats[0].battlefieldCards.find((c: any) => c.name === 'The Watcher in the Water')
      expect(watcher.rotation).toBe(90)
      expect(getCounterAmount(watcher, 'stun')).toBe(9)

      // Draw on your own turn -> NO Tentacle.
      game.state.activeSeatId = 1
      const dOwn = performDrawEvent(game.seats, game.state, 1, 1, null)
      game.trigger(dOwn.events)
      game.drain()
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Tentacle').length).toBe(0)

      // Draw on opponent's turn -> creates 1/1 blue Tentacle!
      game.state.activeSeatId = 2
      const dOpp = performDrawEvent(game.seats, game.state, 1, 1, null)
      game.trigger(dOpp.events)
      game.drain()
      const tentacle = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Tentacle')
      expect(tentacle).toBeTruthy()

      // Kill Tentacle -> dies trigger offers optional first target (Kraken): decline it, choose Sol Ring for second target!
      game.kill(tentacle.id)
      answer(game, 'decline', foeArt.id)
      game.drain()
      expect(getCounterAmount(watcher, 'stun')).toBe(9) // untouched because we declined Kraken
      expect(getCounterAmount(foeArt, 'stun')).toBe(1) // stunned!
    })
  })

  describe('A8N The Spot, Living Portal (B5 targetGroups optional first group + dies return)', () => {
    it('exiles optional permanent + optional graveyard card, and on death puts self on library bottom and returns exiled cards to hands', () => {
      const game = familyTable(cards) as any
      const foeBear = game.put(2, 'Grizzly Bears', 'foeBear')
      const gyArt = game.put(2, 'Sol Ring', 'gyRing', 'graveyardCards')
      const cast = game.cast('The Spot, Living Portal', {})
      expect(cast.ok, cast.error).toBe(true)
      // Choose both targets on ETB.
      answer(game, foeBear.id, gyArt.id)
      game.drain()
      const spot = game.seats[0].battlefieldCards.find((c: any) => c.name === 'The Spot, Living Portal')
      expect(spot).toBeTruthy()
      expect(game.zone(2, 'exileCards')).toContain(foeBear.id)
      expect(game.zone(2, 'exileCards')).toContain(gyArt.id)

      // Kill The Spot -> dies trigger puts Spot on bottom of owner's library and returns exiled cards to player 2's hand!
      game.kill(spot.id)
      game.drain()
      expect(game.zone(1, 'mainDeck')).toContain(spot.id)
      expect(game.zone(2, 'handCards')).toContain(foeBear.id)
      expect(game.zone(2, 'handCards')).toContain(gyArt.id)

      // Test optional first target declined: cast another Spot, decline battlefield permanent, exile graveyard card.
      const gyBear = game.put(2, 'Hill Giant', 'gyGiant', 'graveyardCards')
      const cast2 = game.cast('The Spot, Living Portal', {})
      expect(cast2.ok, cast2.error).toBe(true)
      answer(game, 'decline', gyBear.id)
      game.drain()
      expect(game.zone(2, 'exileCards')).toContain(gyBear.id)
    })
  })
})

describe("a9a-caps-lures-evasion", () => {
  const deriveCardCharacteristics = __imp_3_deriveCardCharacteristics
  const NAMES = [
    'Talruum Piper', 'Marble Priest', 'Pompous Gadabout', 'Scarred Puma',
    'Bloodthirster', 'Port Razer', 'Veiling Oddity',
    'Caverns of Despair', 'Dueling Grounds', 'Silent Arbiter',
    'Tomik, Orzhov Lawmage', 'Mirri, Weatherlight Duelist',
    'Grizzly Bears', 'Wind Drake', 'Wall of Omens', 'Runeclaw Bear', 'Llanowar Elves', 'Jace Beleren',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function replaceState(game: any, next: any) {
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next)
  }

  function stepForward(game: any) {
    const res = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any
    expect(res.ok, res.error).toBe(true)
    replaceState(game, res.turnState)
  }

  function addSeat(game: any, id: number) {
    game.seats.push({
      id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 },
    })
  }

  function startDeclareAttackers(game: any, seatId = 1) {
    advance(game, 'beginningOfCombat', seatId)
    game.state.attackers = []
    game.state.blockers = []
    refreshBattlefieldRuleEffects(game.seats, game.state)
  }

  describe('A9A filtered lures (Talruum Piper, Marble Priest)', () => {
    it('Talruum Piper forces all able flyers to block it while ground creatures need not', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Talruum Piper', 'piper')
      game.put(2, 'Wind Drake', 'flyer')
      game.put(2, 'Grizzly Bears', 'bear')
      game.attack('piper')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any).ok).toBe(false)
      expect((declareBlocker(game.seats, game.state, 2, 'flyer', 'piper') as any).ok).toBe(true)
      const ok = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any
      expect(ok.ok, ok.error).toBe(true)
    })

    it('Marble Priest forces all able Walls to block it and prevents combat damage from Walls', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Marble Priest', 'priest')
      const wall = game.put(2, 'Wall of Omens', 'wall')
      wall.power = '2'
      game.put(2, 'Grizzly Bears', 'bear')
      game.attack('priest')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any).ok).toBe(false)
      expect((declareBlocker(game.seats, game.state, 2, 'wall', 'priest') as any).ok).toBe(true)
      stepForward(game)
      const dmg = resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities) as any
      expect(dmg.ok, dmg.error).toBe(true)
      expect(game.find('priest').damageMarked ?? 0).toBe(0)
    })
  })

  describe('A9A Pompous Gadabout & Scarred Puma', () => {
    it('Pompous Gadabout has hexproof only on your turn and cannot be blocked by nameless/face-down creatures', () => {
      const game = familyTable(cards) as any
      const gad = game.put(1, 'Pompous Gadabout', 'gad')
      const fd = game.put(2, 'Grizzly Bears', 'fd')
      fd.isMorphedFaceDown = true
      game.put(2, 'Runeclaw Bear', 'named')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(deriveCardCharacteristics(gad, game.state.continuousEffects ?? [], game.seats, game.state).keywords).toContain('Hexproof')
      game.state.activeSeatId = 2
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(deriveCardCharacteristics(gad, game.state.continuousEffects ?? [], game.seats, game.state).keywords).not.toContain('Hexproof')
      game.state.activeSeatId = 1
      game.attack('gad')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((declareBlocker(game.seats, game.state, 2, 'fd', 'gad') as any).ok).toBe(false)
      expect((declareBlocker(game.seats, game.state, 2, 'named', 'gad') as any).ok).toBe(true)
    })

    it('Scarred Puma cannot attack alone but can attack alongside a green creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Scarred Puma', 'puma')
      game.put(1, 'Llanowar Elves', 'elf')
      startDeclareAttackers(game, 1)
      expect((declareAttacker(game.seats, game.state, 1, 'puma', 2) as any).ok).toBe(true)
      expect((advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any).ok).toBe(false)
      expect((declareAttacker(game.seats, game.state, 1, 'elf', 2) as any).ok).toBe(true)
      const ok = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any
      expect(ok.ok, ok.error).toBe(true)
    })
  })

  describe('A9A Bloodthirster & Port Razer', () => {
    it('Bloodthirster untaps and adds an extra combat on player combat damage, and cannot attack the same player twice in one turn', () => {
      const game = familyTable(cards) as any
      addSeat(game, 3)
      game.put(1, 'Bloodthirster', 'bt')
      startDeclareAttackers(game, 1)
      expect((declareAttacker(game.seats, game.state, 1, 'bt', 2) as any).ok).toBe(true)
      stepForward(game) // declareBlockers
      stepForward(game) // combatDamage
      const dmg = resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities) as any
      expect(dmg.ok, dmg.error).toBe(true)
      game.drain()
      expect(game.find('bt').rotation ?? 0).toBe(0)
      expect(game.state.additionalCombatPhasesPending).toBe(1)
      game.state.damageResolved = true
      stepForward(game) // endOfCombat
      stepForward(game) // beginningOfCombat (2nd)
      stepForward(game) // declareAttackers (2nd)
      game.state.attackers = []
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((declareAttacker(game.seats, game.state, 1, 'bt', 2) as any).ok).toBe(false)
      expect((declareAttacker(game.seats, game.state, 1, 'bt', 3) as any).ok).toBe(true)
    })

    it('Port Razer untaps all creatures you control, adds an extra combat, and cannot attack the same player twice', () => {
      const game = familyTable(cards) as any
      addSeat(game, 3)
      game.put(1, 'Port Razer', 'razer')
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      bear.rotation = 90
      startDeclareAttackers(game, 1)
      expect((declareAttacker(game.seats, game.state, 1, 'razer', 2) as any).ok).toBe(true)
      stepForward(game)
      stepForward(game)
      const dmg = resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities) as any
      expect(dmg.ok, dmg.error).toBe(true)
      game.drain()
      expect(game.find('razer').rotation ?? 0).toBe(0)
      expect(game.find('bear').rotation ?? 0).toBe(0)
      expect(game.state.additionalCombatPhasesPending).toBe(1)
      game.state.damageResolved = true
      stepForward(game)
      stepForward(game)
      stepForward(game)
      game.state.attackers = []
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((declareAttacker(game.seats, game.state, 1, 'razer', 2) as any).ok).toBe(false)
      expect((declareAttacker(game.seats, game.state, 1, 'razer', 3) as any).ok).toBe(true)
    })
  })

  describe('A9A Veiling Oddity', () => {
    it('when last time counter is removed while exiled, creatures (including ones entering later) cannot be blocked this turn', () => {
      const game = familyTable(cards) as any
      const card = game.put(1, 'Veiling Oddity', 'oddity', 'handCards')
      expect(activateKeywordAbility(game.seats, game.state, 1, card.id, 'suspend').ok).toBe(true)
      const exiled = game.seats[0].exileCards.find((c: any) => c.id === 'oddity')
      exiled.timeCounters = 1
      game.put(2, 'Grizzly Bears', 'blocker')
      game.state.turnNumber += 1
      game.step('untap')
      game.drain(['decline'])
      // Creature entering AFTER trigger resolves is still unblockable this turn (CR 611.2c)
      const late = game.put(1, 'Grizzly Bears', 'late')
      late.enteredTurnNumber = 0
      game.attack('late')
      expect((declareBlocker(game.seats, game.state, 2, 'blocker', 'late') as any).ok).toBe(false)
    })
  })

  describe('A9A global attacker/blocker caps (Caverns of Despair, Dueling Grounds, Silent Arbiter)', () => {
    it('Dueling Grounds and Silent Arbiter limit combat to 1 attacker and 1 blocker', () => {
      for (const capName of ['Dueling Grounds', 'Silent Arbiter']) {
        const game = familyTable(cards) as any
        game.put(1, capName, 'cap')
        game.put(1, 'Grizzly Bears', 'a1')
        game.put(1, 'Runeclaw Bear', 'a2')
        game.put(2, 'Grizzly Bears', 'b1')
        game.put(2, 'Runeclaw Bear', 'b2')
        startDeclareAttackers(game, 1)
        expect((declareAttacker(game.seats, game.state, 1, 'a1', 2) as any).ok).toBe(true)
        expect((declareAttacker(game.seats, game.state, 1, 'a2', 2) as any).ok).toBe(false)
        stepForward(game)
        expect((declareBlocker(game.seats, game.state, 2, 'b1', 'a1') as any).ok).toBe(true)
        expect((declareBlocker(game.seats, game.state, 2, 'b2', 'a1') as any).ok).toBe(false)
      }
    })

    it('Caverns of Despair limits combat to 2 attackers and 2 blockers', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Caverns of Despair', 'caverns')
      game.put(1, 'Grizzly Bears', 'a1')
      game.put(1, 'Runeclaw Bear', 'a2')
      game.put(1, 'Llanowar Elves', 'a3')
      game.put(2, 'Grizzly Bears', 'b1')
      game.put(2, 'Runeclaw Bear', 'b2')
      game.put(2, 'Llanowar Elves', 'b3')
      startDeclareAttackers(game, 1)
      expect((declareAttacker(game.seats, game.state, 1, 'a1', 2) as any).ok).toBe(true)
      expect((declareAttacker(game.seats, game.state, 1, 'a2', 2) as any).ok).toBe(true)
      expect((declareAttacker(game.seats, game.state, 1, 'a3', 2) as any).ok).toBe(false)
      stepForward(game)
      expect((declareBlocker(game.seats, game.state, 2, 'b1', 'a1') as any).ok).toBe(true)
      expect((declareBlocker(game.seats, game.state, 2, 'b2', 'a2') as any).ok).toBe(true)
      expect((declareBlocker(game.seats, game.state, 2, 'b3', 'a1') as any).ok).toBe(false)
    })
  })

  describe('A9A Tomik, Orzhov Lawmage & Mirri, Weatherlight Duelist', () => {
    it('Tomik caps attackers on each planeswalker you control to 1 and grants flying to a creature with a +1/+1 counter', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Tomik, Orzhov Lawmage', 'tomik')
      game.put(2, 'Jace Beleren', 'jace')
      const bear = game.put(2, 'Grizzly Bears', 'bear')
      game.put(1, 'Grizzly Bears', 'a1')
      game.put(1, 'Runeclaw Bear', 'a2')
      startDeclareAttackers(game, 1)
      expect((declareAttacker(game.seats, game.state, 1, 'a1', 2, undefined, undefined, 'jace') as any).ok).toBe(true)
      expect((declareAttacker(game.seats, game.state, 1, 'a2', 2, undefined, undefined, 'jace') as any).ok).toBe(false)
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2; game.state.step = 'precombatMain'
      expect((activateLandAbility(game.seats, game.state, 2, 'tomik', 0, 'bear') as any).ok).toBe(false)
      bear.plusOneCounters = 1
      const act = activateLandAbility(game.seats, game.state, 2, 'tomik', 0, 'bear') as any
      expect(act.ok, act.error).toBe(true)
      game.drain()
      expect(deriveCardCharacteristics(bear, game.state.continuousEffects ?? [], game.seats, game.state).keywords).toContain('Flying')
    })

    it('Mirri caps each opponent to 1 blocker when attacking, and caps attackers on you to 1 while tapped', () => {
      const game = familyTable(cards) as any
      const mirri = game.put(1, 'Mirri, Weatherlight Duelist', 'mirri')
      game.put(2, 'Grizzly Bears', 'b1')
      game.put(2, 'Runeclaw Bear', 'b2')
      game.attack('mirri')
      game.drain()
      pass(game, 1); pass(game, 2) // advance to declareBlockers
      expect(game.state.step).toBe('declareBlockers')
      expect((declareBlocker(game.seats, game.state, 2, 'b1', 'mirri') as any).ok).toBe(true)
      expect((declareBlocker(game.seats, game.state, 2, 'b2', 'mirri') as any).ok).toBe(false)

      // Next combat on seat 2's turn: while Mirri is tapped, seat 2 can attack seat 1 with at most 1 creature
      mirri.rotation = 90
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2; game.state.step = 'declareAttackers'
      game.state.attackers = []; game.state.blockers = []; game.state.attackersFinalized = false
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((declareAttacker(game.seats, game.state, 2, 'b1', 1) as any).ok).toBe(true)
      expect((declareAttacker(game.seats, game.state, 2, 'b2', 1) as any).ok).toBe(false)
    })
  })
})

describe("a9b-taxes-and-restrictions", () => {
  const deriveCardCharacteristics = __imp_3_deriveCardCharacteristics
  const NAMES = [
    'Archangel of Tithes', 'War Cadence', 'Summon: Yojimbo', 'Call for Aid', 'Willie Lumpkin, Postman',
    'Intimidation Bolt', 'Overencumbered', 'Johan', 'Tromokratis', 'Ironclaw Curse',
    'Frenzied Saddlebrute', 'Weathered Sentinels', 'Arboria', 'Mystic Barrier', 'Pramikon, Sky Rampart',
    'Grizzly Bears', 'Runeclaw Bear', 'Llanowar Elves', 'Sol Ring', 'Hill Giant', 'Craw Wurm', 'Wind Drake',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function replaceState(game: any, next: any) {
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next)
  }
  function addSeat(game: any, id: number) {
    game.seats.push({
      id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 },
    })
  }
  function clearMana(seat: any) {
    for (const k of Object.keys(seat.manaCounters)) seat.manaCounters[k] = 0
  }
  function startDeclareAttackers(game: any, seatId = 1) {
    advance(game, 'beginningOfCombat', seatId)
    game.state.attackers = []
    game.state.blockers = []
    refreshBattlefieldRuleEffects(game.seats, game.state)
  }

  describe('A9B attack & block taxes (Archangel of Tithes, War Cadence, Summon: Yojimbo)', () => {
    it('Archangel of Tithes taxes attackers while untapped and taxes blockers while attacking', () => {
      const game = familyTable(cards) as any
      const angel = game.put(2, 'Archangel of Tithes', 'angel')
      game.put(1, 'Grizzly Bears', 'bear')
      clearMana(game.seats[0])
      startDeclareAttackers(game, 1)
      expect((declareAttacker(game.seats, game.state, 1, 'bear', 2) as any).ok).toBe(false)
      game.seats[0].manaCounters.colorless = 1
      expect((declareAttacker(game.seats, game.state, 1, 'bear', 2) as any).ok).toBe(true)

      // Now seat 2 attacks with Archangel; seat 1 must pay {1} to block (use Wind Drake since Archangel has flying)
      clearMana(game.seats[0])
      game.put(1, 'Wind Drake', 'flyer')
      startDeclareAttackers(game, 2)
      expect((declareAttacker(game.seats, game.state, 2, 'angel', 1) as any).ok).toBe(true)
      const step = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any
      replaceState(game, step.turnState)
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((declareBlocker(game.seats, game.state, 1, 'flyer', 'angel') as any).ok).toBe(false)
      game.seats[0].manaCounters.colorless = 1
      expect((declareBlocker(game.seats, game.state, 1, 'flyer', 'angel') as any).ok).toBe(true)
      expect(angel.id).toBe('angel')
    })

    it('War Cadence taxes blockers by {X} this turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'War Cadence', 'cadence')
      game.put(1, 'Grizzly Bears', 'atk')
      game.put(2, 'Grizzly Bears', 'blk')
      game.act('cadence', { xValue: 2 })
      clearMana(game.seats[1])
      game.attack('atk')
      expect((declareBlocker(game.seats, game.state, 2, 'blk', 'atk') as any).ok).toBe(false)
      game.seats[1].manaCounters.colorless = 2
      expect((declareBlocker(game.seats, game.state, 2, 'blk', 'atk') as any).ok).toBe(true)
    })

    it('Summon: Yojimbo exiles artifact/enchantment/tapped creature (I), taxes attacks {2} until next turn (II/III), creates Treasures (IV)', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Sol Ring', 'ring')
      game.put(2, 'Craw Wurm', 'wurm') // power 6 >= 4
      game.run('Summon: Yojimbo')
      expect(game.zone(2, 'exileCards')).toContain('ring')

      // Chapter II via draw -> precombatMain (adds 2nd lore counter)
      game.step('draw', 1)
      game.drain()
      game.put(2, 'Grizzly Bears', 'b2')
      clearMana(game.seats[1])
      startDeclareAttackers(game, 2)
      expect((declareAttacker(game.seats, game.state, 2, 'b2', 1) as any).ok).toBe(false)
      game.seats[1].manaCounters.colorless = 2
      expect((declareAttacker(game.seats, game.state, 2, 'b2', 1) as any).ok).toBe(true)

      // Chapters III & IV via draw -> precombatMain
      game.step('draw', 1); game.drain()
      game.step('draw', 1); game.drain()
      expect(game.tokens(1, 'Treasure').length).toBe(1)
    })
  })

  describe('A9B Call for Aid, Willie Lumpkin, Intimidation Bolt', () => {
    it('Call for Aid steals opponent creatures with haste, prevents attacking that player and sacrificing them', () => {
      const game = familyTable(cards) as any
      addSeat(game, 3)
      const bear = game.put(2, 'Grizzly Bears', 'b2')
      bear.rotation = 90
      const cast = game.cast('Call for Aid', { targetSeatId: 2 }, {})
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.zone(1, 'battlefieldCards')).toContain('b2')
      expect(bear.rotation).toBe(0)
      expect(canSacrificePermanentForRules(game.seats, 'b2')).toBe(false)
      startDeclareAttackers(game, 1)
      expect((declareAttacker(game.seats, game.state, 1, 'b2', 2) as any).ok).toBe(false)
      expect((declareAttacker(game.seats, game.state, 1, 'b2', 3) as any).ok).toBe(true)
    })

    it('Willie Lumpkin is unblockable and if opponent draws on combat damage, they cannot attack you next turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Willie Lumpkin, Postman', 'willie')
      game.put(2, 'Grizzly Bears', 'b2')
      game.attack('willie')
      expect((declareBlocker(game.seats, game.state, 2, 'b2', 'willie') as any).ok).toBe(false)
      game.dealCombatDamage()
      game.drain(['yes'])
      // Seat 2's next turn: cannot attack seat 1
      const nextTurn = advanceTurnWithCombat(game.seats, game.state) as any
      replaceState(game, nextTurn)
      startDeclareAttackers(game, 2)
      expect((declareAttacker(game.seats, game.state, 2, 'b2', 1) as any).ok).toBe(false)
    })

    it('Intimidation Bolt deals 3 damage to target creature and prevents other creatures from attacking this turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Craw Wurm', 'wurm')
      game.put(1, 'Grizzly Bears', 'other')
      const cast = game.cast('Intimidation Bolt', { targetCardId: 'wurm' }, {})
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.find('wurm').damageMarked).toBe(3)
      startDeclareAttackers(game, 1)
      expect((declareAttacker(game.seats, game.state, 1, 'other', 2) as any).ok).toBe(false)
      expect((declareAttacker(game.seats, game.state, 1, 'wurm', 2) as any).ok).toBe(true)
    })
  })

  describe('A9B Overencumbered & Johan', () => {
    it('Overencumbered creates Clue/Food/Junk for enchanted opponent and stops attacks if they decline to pay', () => {
      const game = familyTable(cards) as any
      const aura = game.put(1, 'Overencumbered', 'over')
      aura.attachedToSeatId = 2
      game.put(2, 'Grizzly Bears', 'b2')
      game.trigger([{ type: 'permanent-entered', cardId: 'over', seatId: 1 }])
      game.drain()
      expect(game.tokens(2, 'Clue').length).toBe(1)
      expect(game.tokens(2, 'Food').length).toBe(1)
      expect(game.tokens(2, 'Junk').length).toBe(1)
      // Seat 2's beginning of combat -> decline payment -> creatures can't attack
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      game.trigger([{ type: 'beginning-of-combat', seatId: 2 }])
      game.drain(['decline'])
      startDeclareAttackers(game, 2)
      expect((declareAttacker(game.seats, game.state, 2, 'b2', 1) as any).ok).toBe(false)
    })

    it('Johan can give himself cant-attack until end of combat so attacking creatures do not tap while he is untapped', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Johan', 'johan')
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      game.drain(['yes'])
      startDeclareAttackers(game, 1)
      expect((declareAttacker(game.seats, game.state, 1, 'johan', 2) as any).ok).toBe(false)
      expect((declareAttacker(game.seats, game.state, 1, 'bear', 2) as any).ok).toBe(true)
      expect(bear.rotation ?? 0).toBe(0)
    })
  })

  describe('A9B Tromokratis, Ironclaw Curse, Frenzied Saddlebrute, Weathered Sentinels', () => {
    it('Tromokratis has hexproof unless attacking/blocking and cannot be blocked unless all defender creatures block it', () => {
      const game = familyTable(cards) as any
      const tromo = game.put(1, 'Tromokratis', 'tromo')
      game.put(2, 'Grizzly Bears', 'b1')
      game.put(2, 'Runeclaw Bear', 'b2')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(deriveCardCharacteristics(tromo, game.state.continuousEffects ?? [], game.seats, game.state).keywords).toContain('Hexproof')
      game.attack('tromo')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(deriveCardCharacteristics(tromo, game.state.continuousEffects ?? [], game.seats, game.state).keywords).not.toContain('Hexproof')
      // Blocking with only 1 of 2 defender creatures fails finalization; blocking with both succeeds
      expect((declareBlocker(game.seats, game.state, 2, 'b1', 'tromo') as any).ok).toBe(true)
      expect((advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any).ok).toBe(false)
      expect((declareBlocker(game.seats, game.state, 2, 'b2', 'tromo') as any).ok).toBe(true)
      expect((advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any).ok).toBe(true)
    })

    it('Ironclaw Curse gives -0/-1 and prevents blocking creatures with power >= enchanted toughness', () => {
      const game = familyTable(cards) as any
      const curse = game.put(1, 'Ironclaw Curse', 'curse')
      const blocker = game.put(2, 'Hill Giant', 'giant') // 3/3 -> 3/2 with curse
      curse.attachedToCardId = 'giant'
      game.put(1, 'Grizzly Bears', 'p2') // power 2 >= 2 (blocked? NO!)
      game.put(1, 'Llanowar Elves', 'p1') // power 1 < 2 (can block!)
      game.attack('p2', 'p1')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(deriveCardCharacteristics(blocker, game.state.continuousEffects ?? [], game.seats, game.state).toughness).toBe(2)
      expect((declareBlocker(game.seats, game.state, 2, 'giant', 'p2') as any).ok).toBe(false)
      expect((declareBlocker(game.seats, game.state, 2, 'giant', 'p1') as any).ok).toBe(true)
    })

    it('Frenzied Saddlebrute lets summoning-sick creatures attack your opponents as though they had haste (not you)', () => {
      const game = familyTable(cards) as any
      addSeat(game, 3)
      game.put(1, 'Frenzied Saddlebrute', 'brute')
      const sick = game.put(2, 'Grizzly Bears', 'sick')
      sick.enteredTurnNumber = game.state.turnNumber
      startDeclareAttackers(game, 2)
      // Cannot attack seat 1 (brute's controller), CAN attack seat 3 (brute's opponent)
      expect((declareAttacker(game.seats, game.state, 2, 'sick', 1) as any).ok).toBe(false)
      expect((declareAttacker(game.seats, game.state, 2, 'sick', 3) as any).ok).toBe(true)
    })

    it('Weathered Sentinels can attack a player who attacked you during their last turn and gets +3/+3 & indestructible', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Weathered Sentinels', 'sentinels')
      game.put(2, 'Grizzly Bears', 'b2')
      // Initially seat 2 has not attacked seat 1 -> defender stops attack
      startDeclareAttackers(game, 1)
      expect((declareAttacker(game.seats, game.state, 1, 'sentinels', 2) as any).ok).toBe(false)
      // Seat 2 attacks seat 1 on seat 2's turn, then turn passes back to seat 1
      replaceState(game, advanceTurnWithCombat(game.seats, game.state))
      startDeclareAttackers(game, 2)
      expect((declareAttacker(game.seats, game.state, 2, 'b2', 1) as any).ok).toBe(true)
      replaceState(game, advanceTurnWithCombat(game.seats, game.state))
      startDeclareAttackers(game, 1)
      expect((declareAttacker(game.seats, game.state, 1, 'sentinels', 2) as any).ok).toBe(true)
      pass(game, 1); pass(game, 2)
      game.drain()
      const stats = deriveCardCharacteristics(game.find('sentinels'), game.state.continuousEffects ?? [], game.seats, game.state)
      expect(stats.power).toBe(5)
      expect(stats.keywords).toContain('Indestructible')
    })
  })

  describe('A9B Arboria, Mystic Barrier, Pramikon', () => {
    it('Arboria prevents attacking a player who did not cast a spell or put a nontoken permanent onto the battlefield last turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Arboria', 'arboria')
      game.put(1, 'Grizzly Bears', 'bear')
      // Seat 2 takes a turn doing nothing -> cannot be attacked on seat 1's turn
      replaceState(game, advanceTurnWithCombat(game.seats, game.state))
      replaceState(game, advanceTurnWithCombat(game.seats, game.state))
      startDeclareAttackers(game, 1)
      expect((declareAttacker(game.seats, game.state, 1, 'bear', 2) as any).ok).toBe(false)
      // Seat 2 takes a turn and casts a spell -> CAN be attacked on seat 1's next turn
      replaceState(game, advanceTurnWithCombat(game.seats, game.state))
      game.state.spellCastSeatIdsThisTurn = [2]
      replaceState(game, advanceTurnWithCombat(game.seats, game.state))
      startDeclareAttackers(game, 1)
      expect((declareAttacker(game.seats, game.state, 1, 'bear', 2) as any).ok).toBe(true)
    })

    it('Mystic Barrier and Pramikon restrict attacks to the nearest opponent in the chosen direction', () => {
      const game = familyTable(cards) as any
      addSeat(game, 3)
      game.put(1, 'Mystic Barrier', 'barrier')
      game.put(1, 'Grizzly Bears', 'bear')
      game.trigger([{ type: 'permanent-entered', cardId: 'barrier', seatId: 1 }])
      game.drain(['left'])
      startDeclareAttackers(game, 1)
      // Left of seat 1 is seat 2; attacking seat 3 is refused
      expect((declareAttacker(game.seats, game.state, 1, 'bear', 3) as any).ok).toBe(false)
      expect((declareAttacker(game.seats, game.state, 1, 'bear', 2) as any).ok).toBe(true)

      // Pramikon with Right chosen -> right of seat 1 is seat 3; seat 2 is refused
      const game2 = familyTable(cards) as any
      addSeat(game2, 3)
      const pram = game2.put(1, 'Pramikon, Sky Rampart', 'pram')
      pram.chosenOption = 'Right'
      game2.put(1, 'Grizzly Bears', 'bear')
      startDeclareAttackers(game2, 1)
      expect((declareAttacker(game2.seats, game2.state, 1, 'bear', 2) as any).ok).toBe(false)
      expect((declareAttacker(game2.seats, game2.state, 1, 'bear', 3) as any).ok).toBe(true)
    })
  })
})
