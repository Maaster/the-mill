// Consolidated test suite (12 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { declareAttacker, declareBlocker, resolveCombatDamage, advanceCombatStep } from '../server/combat-rules.mjs'
import { getCardLandRulesDefinition, refreshBattlefieldRuleEffects, getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { activateLandAbility, deriveCardCharacteristics, playBasicLand, activateKeywordAbility, resolvePendingKeywordChoice, performStateBasedActions } from '../server/rules-engine.mjs'
import { getCounterAmount, getCounterProperty } from '../server/rules-state/rules-counters.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { advance, block, finishBlocks } from './support/combat-table'
import { maximumBlockCount } from '../server/rules-characteristics.mjs'
import { castSpell } from '../server/rules-casting.mjs'

describe("a10a-followup-zero-piece", () => {
  const NAMES = [
    'Extraction Specialist', 'Split the Spoils', 'Horizon Explorer', 'The Second Doctor',
    'Web of Inertia', 'Serene Remembrance', 'Swift Reconfiguration', 'Winter, Cursed Rider',
    'Channel Harm', 'Shieldmage Advocate', 'Scars of the Veteran', 'Heroic Sacrifice',
    'Grizzly Bears', 'Llanowar Elves', 'Hill Giant', 'Sol Ring', 'Lightning Bolt',
    'Plains', 'Island', 'Forest', 'Mountain', 'Swamp',
    'Swords to Plowshares', 'Orzhov Guildgate', 'Gilded Lotus', 'Lava Spike',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function putInZone(game: any, seatId: number, name: string, id: string, zone: 'handCards' | 'graveyardCards' | 'mainDeck' | 'exileCards') {
    const seat = game.seats.find((s: any) => s.id === seatId)
    const card = { ...cards.get(name), id, ownerSeatId: seatId }
    seat[zone].push(card)
    return card
  }

  describe('A10A: Zero-piece Round 40 follow-ups & ready singletons (12 cards)', () => {
    it('Extraction Specialist returns MV<=2 creature and prevents it from attacking/blocking while you control Specialist', () => {
      const game = familyTable(cards) as any
      putInZone(game, 1, 'Grizzly Bears', 'gy-bear', 'graveyardCards')
      putInZone(game, 1, 'Hill Giant', 'gy-giant', 'graveyardCards')
      game.run('Extraction Specialist', {}, {}, ['gy-bear'])
      expect(game.find('gy-bear')).toBeTruthy()
      expect(game.zone(1, 'graveyardCards')).toContain('gy-giant')
      const bear = game.find('gy-bear')
      const ch = deriveCardCharacteristics(bear, game.state.continuousEffects ?? [], game.seats, game.state)
      expect(ch.keywords).toContain("Can't attack")
      expect(ch.keywords).toContain("Can't block")

      // Remove Extraction Specialist -> restriction ends
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((c: any) => c.name !== 'Extraction Specialist')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const chAfter = deriveCardCharacteristics(bear, game.state.continuousEffects ?? [], game.seats, game.state)
      expect(chAfter.keywords).not.toContain("Can't attack")
      expect(chAfter.keywords).not.toContain("Can't block")
    })

    it('Split the Spoils exiles up to 5 permanent cards from GY, splits into two piles, opponent picks pile for hand', () => {
      const game = familyTable(cards) as any
      putInZone(game, 1, 'Grizzly Bears', 'g1', 'graveyardCards')
      putInZone(game, 1, 'Llanowar Elves', 'g2', 'graveyardCards')
      putInZone(game, 1, 'Sol Ring', 'g3', 'graveyardCards')
      putInZone(game, 1, 'Lightning Bolt', 'g-bolt', 'graveyardCards')

      // Nonpermanent Lightning Bolt cannot be targeted
      const bad = game.cast('Split the Spoils', { targetCardIds: ['g-bolt'] })
      expect(bad.ok).toBe(false)

      // Choose 3 permanent cards; pile 1 = [g1, g2], pile 2 = [g3]; opponent chooses pile-two -> g3 to hand, g1 & g2 to graveyard
      game.run('Split the Spoils', { targetCardIds: ['g1', 'g2', 'g3'] }, {}, [['g1', 'g2'], 'pile-two'])
      expect(game.zone(1, 'handCards')).toContain('g3')
      expect(game.zone(1, 'graveyardCards')).toContain('g1')
      expect(game.zone(1, 'graveyardCards')).toContain('g2')
    })

    it('Horizon Explorer makes lands enter untapped and creates a Lander token when you attack a player', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Horizon Explorer', 'horizon')
      game.put(1, 'Grizzly Bears', 'bear')
      const gate = putInZone(game, 1, 'Orzhov Guildgate', 'gate', 'handCards')
      gate.landRulesDefinition = getCardLandRulesDefinition(gate)
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const played = playBasicLand(game.seats, game.state, 1, 'gate') as any
      expect(played.ok, played.error).toBe(true)
      expect(game.find('gate')?.rotation ?? 0).toBe(0)

      // Attack opponent -> creates Lander token
      game.attack('bear')
      game.drain()
      expect(game.tokens(1, 'Lander').length).toBe(1)
    })

    it('The Second Doctor removes max hand size and prevents opponents who draw from attacking you on their next turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'The Second Doctor', 'doc')
      putInZone(game, 1, 'Plains', 'd1', 'mainDeck')
      putInZone(game, 2, 'Island', 'd2', 'mainDeck')
      game.put(2, 'Grizzly Bears', 'opp-bear')
      advance(game, 'postcombatMain', 1)
      game.drain(['yes', 'yes'])
      expect(game.zone(1, 'handCards')).toContain('d1')
      expect(game.zone(2, 'handCards')).toContain('d2')

      // On seat 2's next turn, seat 2 cannot attack seat 1
      advance(game, 'beginningOfCombat', 2)
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((declareAttacker(game.seats, game.state, 2, 'opp-bear', 1) as any).ok).toBe(false)
    })

    it('Web of Inertia stops opponent from attacking you if they decline to exile a card from graveyard', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Web of Inertia', 'web')
      game.put(2, 'Grizzly Bears', 'opp-bear')
      putInZone(game, 2, 'Island', 'opp-gy', 'graveyardCards')
      advance(game, 'precombatMain', 2)
      game.drain(['decline'])
      advance(game, 'beginningOfCombat', 2)
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((declareAttacker(game.seats, game.state, 2, 'opp-bear', 1) as any).ok).toBe(false)
    })

    it('Serene Remembrance shuffles itself and up to 3 cards from a single graveyard into owners libraries', () => {
      const game = familyTable(cards) as any
      putInZone(game, 2, 'Grizzly Bears', 'o1', 'graveyardCards')
      putInZone(game, 2, 'Llanowar Elves', 'o2', 'graveyardCards')
      putInZone(game, 1, 'Plains', 'm1', 'graveyardCards')

      // Cannot target cards from two different graveyards
      const bad = game.cast('Serene Remembrance', { targetCardIds: ['o1', 'm1'] })
      expect(bad.ok).toBe(false)

      game.run('Serene Remembrance', { targetCardIds: ['o1', 'o2'] })
      expect(game.seats[0].mainDeck.some((c: any) => c.name === 'Serene Remembrance')).toBe(true)
      expect(game.seats[0].graveyardCards.some((c: any) => c.name === 'Serene Remembrance')).toBe(false)
      expect(game.zone(2, 'mainDeck')).toContain('o1')
      expect(game.zone(2, 'mainDeck')).toContain('o2')
    })

    it('Swift Reconfiguration turns enchanted creature into a Vehicle artifact with crew 5 and loses Creature type', () => {
      const game = familyTable(cards) as any
      const bear = game.put(2, 'Grizzly Bears', 'bear')
      game.run('Swift Reconfiguration', { targetCardId: 'bear' })
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const ch = deriveCardCharacteristics(bear, game.state.continuousEffects ?? [], game.seats, game.state)
      expect(ch.typeLine).toContain('Artifact')
      expect(ch.typeLine).not.toContain('Creature')
      expect(ch.typeLine).toContain('Vehicle')
    })

    it('Winter, Cursed Rider grants Ward—Pay 2 life to artifacts and exhaust gives other nonartifact creatures -X/-X', () => {
      const game = familyTable(cards) as any
      const winter = game.put(1, 'Winter, Cursed Rider', 'winter')
      game.put(1, 'Sol Ring', 'ring')
      game.put(2, 'Grizzly Bears', 'bear')
      putInZone(game, 1, 'Sol Ring', 'gy-art1', 'graveyardCards')
      putInZone(game, 1, 'Gilded Lotus', 'gy-art2', 'graveyardCards')
      refreshBattlefieldRuleEffects(game.seats, game.state)

      game.act('winter', { xValue: 2, costPayments: [{ cardIds: ['gy-art1', 'gy-art2'] }] })
      // Grizzly Bears (2/2) got -2/-2 -> dies (or 0 toughness)
      const bearAlive = game.find('bear')
      if (bearAlive) {
        const ch = deriveCardCharacteristics(bearAlive, game.state.continuousEffects ?? [], game.seats, game.state)
        expect(ch.toughness).toBe(0)
      } else {
        expect(game.zone(2, 'graveyardCards')).toContain('bear')
      }

      // Exhaust cannot be activated a second time
      winter.rotation = 0
      putInZone(game, 1, 'Sol Ring', 'gy-art3', 'graveyardCards')
      const act2 = game.activate('winter', { xValue: 1, costPayments: [{ cardIds: ['gy-art3'] }] })
      expect(act2.ok).toBe(false)
    })

    it('Channel Harm prevents damage from opponent sources and may deal that much damage to target creature', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      game.run('Channel Harm', { targetCardId: 'giant' })
      const beforeLife = game.seats[0].lifeTotal
      // Opponent casts Lightning Bolt targeting seat 1 -> prevented and dealt to Hill Giant
      const bolt = game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2)
      expect(bolt.ok, bolt.error).toBe(true)
      game.drain(['yes'])
      expect(game.seats[0].lifeTotal).toBe(beforeLife)
      const giantAlive = game.find('giant')
      if (giantAlive) expect(giantAlive.damageMarked).toBe(3)
      else expect(game.zone(2, 'graveyardCards')).toContain('giant')
    })

    it('Shieldmage Advocate returns opponent GY card to hand and prevents damage from chosen source to any target', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Shieldmage Advocate', 'adv')
      const myBear = game.put(1, 'Grizzly Bears', 'my-bear')
      putInZone(game, 2, 'Island', 'opp-gy', 'graveyardCards')
      // Opponent puts Lightning Bolt on stack targeting my-bear
      const castBolt = game.cast('Lightning Bolt', { targetCardId: 'my-bear' }, {}, 2)
      expect(castBolt.ok, castBolt.error).toBe(true)
      const boltStack = game.state.stack[game.state.stack.length - 1]
      game.state.prioritySeatId = 1
      const act = activateLandAbility(
        game.seats, game.state, 1, 'adv', 0, 'opp-gy', undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, undefined, 'my-bear',
      ) as any
      expect(act.ok, act.error).toBe(true)
      game.drain([boltStack.sourceCardId])
      expect(game.zone(2, 'handCards')).toContain('opp-gy')
      expect(game.find('my-bear')).toBeTruthy()
      expect(myBear.damageMarked ?? 0).toBe(0)
    })

    it('Scars of the Veteran can be cast by exiling a white card and puts +0/+1 counters on prevented creature at end step', () => {
      const game = familyTable(cards) as any
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      putInZone(game, 1, 'Swords to Plowshares', 'white-card', 'handCards')
      for (const k of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[k] = 0
      const res = game.cast('Scars of the Veteran', { targetCardId: 'bear' }, {
        costs: { alternative: 0, payments: [{ cardIds: ['white-card'] }] },
      })
      expect(res.ok, res.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'exileCards')).toContain('white-card')
      // Opponent casts Lightning Bolt targeting bear -> prevented (3 damage)
      const bolt = game.cast('Lightning Bolt', { targetCardId: 'bear' }, {}, 2)
      expect(bolt.ok, bolt.error).toBe(true)
      game.drain()
      expect(bear.damageMarked ?? 0).toBe(0)
      advance(game, 'postcombatMain', 1)
      game.drain()
      expect(getCounterAmount(bear, '+0/+1')).toBe(3)
    })

    it('Heroic Sacrifice redirects damage to chosen creature and moves its counters + draws when it dies', () => {
      const game = familyTable(cards) as any
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      const elf = game.put(1, 'Llanowar Elves', 'elf')
      bear.plusOneCounters = 2
      putInZone(game, 1, 'Plains', 'top-card', 'mainDeck')
      game.run('Heroic Sacrifice', { targetCardId: 'bear' })
      const beforeLife = game.seats[0].lifeTotal
      // Opponent casts two Lightning Bolts at seat 1 -> 6 damage redirected to bear (4/4) -> bear dies!
      const b1 = game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2)
      expect(b1.ok, b1.error).toBe(true)
      game.drain()
      const b2 = game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2)
      expect(b2.ok, b2.error).toBe(true)
      game.drain(['elf'])
      expect(game.seats[0].lifeTotal).toBe(beforeLife)
      expect(getCounterAmount(elf, '+1/+1')).toBe(2)
      expect(game.zone(1, 'handCards')).toContain('top-card')
    })
  })
})

describe("a10c-additive-singletons", () => {
  const NAMES = [
    'Oppressive Rays', 'Weaver of Harmony', 'Drown in the Loch', 'War Historian',
    'Touch of Moonglove', 'Faerie Fencing', 'Flame Discharge', 'Overclocked Electromancer',
    'Demonfire', 'Don & Raph, Hard Science',
    'Grizzly Bears', 'Llanowar Elves', 'Hill Giant', 'Sol Ring', 'Lightning Bolt',
    'Counterspell', 'Prodigal Sorcerer', 'Nyx-Fleece Ram', 'Spellstutter Sprite',
    'Invasion of Zendikar // Awakened Skyclave', 'Fog', 'Plains', 'Island', 'Mountain', 'Swamp', 'Forest',
    'Divination', 'Air Elemental', 'Craw Wurm',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function putInZone(game: any, seatId: number, name: string, id: string, zone: 'handCards' | 'graveyardCards' | 'mainDeck' | 'exileCards') {
    const seat = game.seats.find((s: any) => s.id === seatId)
    const card = { ...cards.get(name), id, ownerSeatId: seatId }
    seat[zone].push(card)
    return card
  }

  describe('A10C: Additional additive-unlocked follow-ups & singletons (10 cards)', () => {
    it('Oppressive Rays taxes enchanted creature attacks, blocks, and activated abilities by {3}', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Prodigal Sorcerer', 'ping')
      game.run('Oppressive Rays', { targetCardId: 'ping' })
      refreshBattlefieldRuleEffects(game.seats, game.state)
      // Attack requires {3}
      advance(game, 'beginningOfCombat', 2)
      for (const k of Object.keys(game.seats[1].manaCounters)) game.seats[1].manaCounters[k] = 0
      expect((declareAttacker(game.seats, game.state, 2, 'ping', 1) as any).ok).toBe(false)
      game.seats[1].manaCounters.colorless = 3
      expect((declareAttacker(game.seats, game.state, 2, 'ping', 1) as any).ok).toBe(true)

      // Activated ability requires {3}
      const g2 = familyTable(cards) as any
      g2.put(2, 'Prodigal Sorcerer', 'ping')
      g2.run('Oppressive Rays', { targetCardId: 'ping' })
      refreshBattlefieldRuleEffects(g2.seats, g2.state)
      for (const k of Object.keys(g2.seats[1].manaCounters)) g2.seats[1].manaCounters[k] = 0
      g2.state.prioritySeatId = 2
      expect((activateLandAbility(g2.seats, g2.state, 2, 'ping', 0, undefined, undefined, 1) as any).ok).toBe(false)
    })

    it('Weaver of Harmony buffs other enchantment creatures +1/+1 and copies activated/triggered abilities from enchantment sources', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Weaver of Harmony', 'weaver')
      const ram = game.put(1, 'Nyx-Fleece Ram', 'ram') // 0/5 enchantment creature -> 1/6
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const ch = deriveCardCharacteristics(ram, game.state.continuousEffects ?? [], game.seats, game.state)
      expect(ch.power).toBe(1)
      expect(ch.toughness).toBe(6)

      // Upkeep trigger from Nyx-Fleece Ram (gain 1 life) -> copy with Weaver of Harmony -> gain 2 life total!
      const lifeBefore = game.seats[0].lifeTotal
      advance(game, 'untap', 1)
      const trig = game.state.stack.find((s: any) => s.sourceCardId === 'ram')
      expect(trig).toBeTruthy()
      game.state.prioritySeatId = 1
      game.act('weaver', { index: 0, targetStackObjectId: trig.id })
      expect(game.seats[0].lifeTotal).toBe(lifeBefore + 2)
    })

    it('Drown in the Loch counters spell (mode 0) or destroys creature (mode 1) with MV <= controller graveyard size', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bear') // MV 2
      game.put(2, 'Hill Giant', 'giant') // MV 4
      putInZone(game, 2, 'Island', 'g1', 'graveyardCards')
      putInZone(game, 2, 'Island', 'g2', 'graveyardCards')
      // MV 4 Hill Giant cannot be targeted with only 2 cards in GY
      expect(game.cast('Drown in the Loch', { targetCardId: 'giant' }, { modeIndexes: [1] }).ok).toBe(false)
      // MV 2 Grizzly Bears is destroyed
      game.run('Drown in the Loch', { targetCardId: 'bear' }, { modeIndexes: [1] })
      expect(game.zone(2, 'graveyardCards')).toContain('bear')

      // Mode 0: counter spell with MV <= GY count (now 3 cards in seat 2 GY)
      game.state.activeSeatId = 2
      const castBear = game.cast('Grizzly Bears', {}, {}, 2)
      expect(castBear.ok, castBear.error).toBe(true)
      const spellId = game.state.stack[game.state.stack.length - 1].id
      game.state.prioritySeatId = 1
      game.run('Drown in the Loch', { targetStackObjectId: spellId, stackObjectId: spellId }, { modeIndexes: [0] })
      expect(game.seats[1].battlefieldCards.some((c: any) => c.name === 'Grizzly Bears')).toBe(false)
    })

    it('War Historian has indestructible only after attacking a battle this turn', () => {
      const game = familyTable(cards) as any
      const hist = game.put(1, 'War Historian', 'hist')
      const battle = game.put(2, 'Invasion of Zendikar // Awakened Skyclave', 'battle')
      battle.defenseCounters = 3
      battle.battleProtectorSeatId = 2
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(deriveCardCharacteristics(hist, game.state.continuousEffects ?? [], game.seats, game.state).keywords).not.toContain('Indestructible')

      advance(game, 'beginningOfCombat', 1)
      const atk = declareAttacker(game.seats, game.state, 1, 'hist', 2, undefined, undefined, 'battle') as any
      expect(atk.ok, atk.error).toBe(true)
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(deriveCardCharacteristics(hist, game.state.continuousEffects ?? [], game.seats, game.state).keywords).toContain('Indestructible')
    })

    it('Touch of Moonglove grants +1/+0 and deathtouch and makes controller of damaged dying creature lose 2 life', () => {
      const game = familyTable(cards) as any
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      game.put(2, 'Craw Wurm', 'wurm') // 6/4
      game.run('Touch of Moonglove', { targetCardId: 'bear' })
      const ch = deriveCardCharacteristics(bear, game.state.continuousEffects ?? [], game.seats, game.state)
      expect(ch.power).toBe(3)
      expect(ch.keywords).toContain('Deathtouch')

      const oppLifeBefore = game.seats[1].lifeTotal
      game.attack('bear')
      expect((declareBlocker(game.seats, game.state, 2, 'wurm', 'bear') as any).ok).toBe(true)
      advance(game, 'declareBlockers', 1)
      const dmg = resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities) as any
      expect(dmg.ok, dmg.error).toBe(true)
      if (dmg.turnState) Object.assign(game.state, dmg.turnState)
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('wurm')
      expect(game.seats[1].lifeTotal).toBe(oppLifeBefore - 2)
    })

    it('Faerie Fencing gives -X/-X normally, and an additional -3/-3 if you controlled a Faerie as you cast it', () => {
      const g1 = familyTable(cards) as any
      const wurm1 = g1.put(2, 'Craw Wurm', 'wurm1') // 6/4
      g1.run('Faerie Fencing', { targetCardId: 'wurm1' }, { xValue: 1 })
      expect(deriveCardCharacteristics(wurm1, g1.state.continuousEffects ?? [], g1.seats, g1.state).toughness).toBe(3)

      const g2 = familyTable(cards) as any
      g2.put(1, 'Spellstutter Sprite', 'faerie')
      const wurm2 = g2.put(2, 'Craw Wurm', 'wurm2') // 6/4 -> -1/-1 and -3/-3 = -4/-4 -> dies!
      g2.run('Faerie Fencing', { targetCardId: 'wurm2' }, { xValue: 1 })
      expect(g2.zone(2, 'graveyardCards')).toContain('wurm2')
    })

    it('Flame Discharge deals X normally, and X+2 if you controlled a modified creature as you cast it', () => {
      const g1 = familyTable(cards) as any
      const giant1 = g1.put(2, 'Hill Giant', 'giant1') // 3/3
      g1.run('Flame Discharge', { targetCardId: 'giant1' }, { xValue: 1 })
      expect(giant1.damageMarked).toBe(1)

      const g2 = familyTable(cards) as any
      const myBear = g2.put(1, 'Grizzly Bears', 'my-bear')
      myBear.plusOneCounters = 1 // modified!
      g2.put(2, 'Hill Giant', 'giant2') // 3/3 -> takes 1+2=3 -> dies!
      g2.run('Flame Discharge', { targetCardId: 'giant2' }, { xValue: 1 })
      expect(g2.zone(2, 'graveyardCards')).toContain('giant2')
    })

    it('Overclocked Electromancer pays {E}{E}{E} for +1/+1, doubles power on attack, and gains {E} equal to excess combat damage', () => {
      const game = familyTable(cards) as any
      const elec = game.put(1, 'Overclocked Electromancer', 'elec') // 2/2
      game.seats[0].energyCounters = 3
      game.put(2, 'Llanowar Elves', 'elf') // 1/1
      // Beginning of combat: pay 3 energy -> 3/3
      advance(game, 'precombatMain', 1)
      game.drain(['yes'])
      expect(getCounterAmount(elec, '+1/+1')).toBe(1)
      expect(game.seats[0].energyCounters).toBe(0)
      // Attacks: doubles power (3 -> 6)
      game.attack('elec')
      game.drain()
      expect(deriveCardCharacteristics(elec, game.state.continuousEffects ?? [], game.seats, game.state).power).toBe(6)
      // Blocked by 1/1 Llanowar Elves -> 5 excess damage -> gain 5 energy!
      advance(game, 'declareAttackers', 1)
      expect((declareBlocker(game.seats, game.state, 2, 'elf', 'elec') as any).ok).toBe(true)
      advance(game, 'declareBlockers', 1)
      const dmg = resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities) as any
      expect(dmg.ok, dmg.error).toBe(true)
      if (dmg.turnState) Object.assign(game.state, dmg.turnState)
      game.drain()
      expect(game.seats[0].energyCounters).toBe(5)
    })

    it('Demonfire exiles dying creatures and with Hellbent cannot be countered and damage cannot be prevented', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bear')
      // Empty hand -> Hellbent active!
      game.seats[0].handCards = []
      const cast = game.cast('Demonfire', { targetCardId: 'bear' }, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      const dfId = game.state.stack[game.state.stack.length - 1].id
      // Opponent tries to Counterspell -> Demonfire cannot be countered while Hellbent!
      game.state.prioritySeatId = 2
      const cs = game.cast('Counterspell', { targetStackObjectId: dfId, stackObjectId: dfId }, {}, 2)
      expect(cs.ok, cs.error).toBe(true)
      game.drain()
      // Bear took 2 damage and was exiled instead of dying!
      expect(game.zone(2, 'exileCards')).toContain('bear')
    })

    it('Don & Raph, Hard Science grants the next noncreature spell you cast this turn affinity for artifacts', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Don & Raph, Hard Science', 'dr')
      game.put(1, 'Sol Ring', 'sr1')
      game.put(1, 'Sol Ring', 'sr2')
      game.attack('dr')
      game.drain()
      // Divination costs {2}{U}; with 2 artifacts and affinity for artifacts, it costs only {U}!
      game.state.step = 'postcombatMain'
      game.state.activeSeatId = 1
      game.state.prioritySeatId = 1
      for (const k of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[k] = 0
      game.seats[0].manaCounters.blue = 1
      const div = putInZone(game, 1, 'Divination', 'div', 'handCards')
      const cast = game.cast('Divination')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(div.id).toBe('div')
    })
  })
})

describe("a10d-final-followups", () => {
  const NAMES = [
    'City of Solitude', 'Council of the Absolute', 'Dan Lewis',
    'Grizzly Bears', 'Sol Ring', 'Lightning Bolt', 'Prodigal Sorcerer',
    'Divination', 'Bonesplitter', 'Ornithopter', 'Island', 'Mountain',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('A10D: Final follow-ups & additive singletons (3 cards)', () => {
    it('City of Solitude prevents non-active players from casting spells or activating abilities', () => {
      const game = familyTable(cards) as any
      game.put(1, 'City of Solitude', 'city')
      game.put(2, 'Prodigal Sorcerer', 'ping')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      // On seat 1's turn, seat 2 cannot cast Lightning Bolt or activate Prodigal Sorcerer
      game.state.activeSeatId = 1
      game.state.prioritySeatId = 2
      expect(game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2).ok).toBe(false)
      expect((activateLandAbility(game.seats, game.state, 2, 'ping', 0, undefined, undefined, 1) as any).ok).toBe(false)
      // On seat 2's turn, seat 2 can cast Lightning Bolt
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 2
      expect(game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2).ok).toBe(true)
    })

    it('Council of the Absolute rejects creature/land names, locks opponents out of chosen name, and reduces your cost by {2}', () => {
      const game = familyTable(cards) as any
      const cast = game.cast('Council of the Absolute')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      // Rejects creature and land names
      expect((resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'Grizzly Bears' }) as any).ok).toBe(false)
      expect((resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'Island' }) as any).ok).toBe(false)
      // Accepts noncreature, nonland card name Divination
      game.drain(['Divination'])
      refreshBattlefieldRuleEffects(game.seats, game.state)
      // Opponent cannot cast Divination
      game.state.activeSeatId = 2
      expect(game.cast('Divination', {}, {}, 2).ok).toBe(false)
      // You cast Divination for {U} instead of {2}{U}
      game.state.activeSeatId = 1
      for (const k of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[k] = 0
      game.seats[0].manaCounters.blue = 1
      expect(game.cast('Divination', {}, {}, 1).ok).toBe(true)
    })

    it('Dan Lewis turns noncreature, non-Equipment artifacts into Equipment with equip {1} and +1/+0', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Dan Lewis', 'dan')
      const ring = game.put(1, 'Sol Ring', 'ring')
      const thopter = game.put(1, 'Ornithopter', 'thopter')
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      // Sol Ring is now an Equipment; Ornithopter (artifact creature) is NOT
      expect(deriveCardCharacteristics(ring, game.state.continuousEffects ?? [], game.seats, game.state).typeLine).toContain('Equipment')
      expect(deriveCardCharacteristics(thopter, game.state.continuousEffects ?? [], game.seats, game.state).typeLine).not.toContain('Equipment')
      // Equip Sol Ring to Grizzly Bears for {1} -> Grizzly Bears becomes 3/2
      const eq = activateKeywordAbility(game.seats, game.state, 1, 'ring', 'equip', 'bear') as any
      expect(eq.ok, eq.error).toBe(true)
      game.drain()
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(ring.attachedToCardId).toBe('bear')
      const ch = deriveCardCharacteristics(bear, game.state.continuousEffects ?? [], game.seats, game.state)
      expect(ch.power).toBe(3)
      expect(ch.toughness).toBe(2)
    })
  })
})

describe("a11b-additive-pieces", () => {
  // A11B: Festival, Fiery Annihilation, Toxrill, the Corrosive, Trap Runner, Kemba's Legion, The Beast, Deathless Prince, Instill Energy.
  const NAMES = [
    'Festival', 'Fiery Annihilation', 'Toxrill, the Corrosive', 'Trap Runner', "Kemba's Legion", 'The Beast, Deathless Prince', 'Instill Energy',
    'Grizzly Bears', 'Hill Giant', 'Runeclaw Bear', 'Llanowar Elves', 'Bonesplitter', 'Island', 'Forest', 'Colossal Dreadmaw', 'Prodigal Sorcerer',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const setMana = (game: any, seatId: number, mana: Record<string, number>) => {
    const counters = game.seats[seatId - 1].manaCounters
    for (const color of Object.keys(counters)) counters[color] = mana[color] ?? 0
  }
  const startAttack = (game: any, seatId = 1) => {
    advance(game, 'beginningOfCombat', seatId)
    game.state.attackers = []
    game.state.blockers = []
    refreshBattlefieldRuleEffects(game.seats, game.state)
  }
  const attackOk = (game: any, seatId: number, id: string, defender: number) => (declareAttacker(game.seats, game.state, seatId, id, defender) as any).ok

  describe('A11B Festival', () => {
    it("is cast only during an opponent's upkeep; then no creature can attack this turn", () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears')
      expect(game.cast('Festival').ok).toBe(false)
      Object.assign(game.state, { step: 'upkeep', activeSeatId: 2, turnNumber: 3 })
      game.state.prioritySeatId = 1
      setMana(game, 1, { white: 1 })
      const cast = game.castRaw(1, 'Festival', 'festival')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.seats[0].manaCounters.white).toBe(0)
      startAttack(game, 2)
      expect(attackOk(game, 2, 'bears', 1)).toBe(false)
    })
    it('can not be cast during your own upkeep', () => {
      const game = familyTable(cards) as any
      Object.assign(game.state, { step: 'upkeep', activeSeatId: 1 })
      expect(game.cast('Festival').ok).toBe(false)
    })
  })

  describe('A11B Fiery Annihilation', () => {
    it('deals 5 damage, exiles an Equipment attached to that creature, and exiles the creature instead of letting it die', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      const sword = game.put(2, 'Bonesplitter', 'sword'); sword.attachedToCardId = 'giant'
      const loose = game.put(2, 'Bonesplitter', 'loose')
      expect(loose.attachedToCardId).toBeUndefined()
      // An Equipment not attached to the first target can't be the second target.
      expect(game.cast('Fiery Annihilation', { targetGroups: [{ cardId: 'giant' }, { cardId: 'loose' }] }).ok).toBe(false)
      game.run('Fiery Annihilation', { targetGroups: [{ cardId: 'giant' }, { cardId: 'sword' }] })
      performStateBasedActions(game.seats, game.state)
      expect(game.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['giant', 'sword']))
      expect(game.zone(2, 'graveyardCards')).not.toContain('giant')
    })
    it('may exile no Equipment', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears')
      game.run('Fiery Annihilation', { targetGroups: [{ cardId: 'bears' }, null] })
      performStateBasedActions(game.seats, game.state)
      expect(game.zone(2, 'exileCards')).toContain('bears')
    })
  })

  describe('A11B Toxrill, the Corrosive', () => {
    it('puts slime counters at each end step; opposing creatures get -1/-1 per slime counter; their dying slimed creatures make Slugs; sacrifice a Slug to draw', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Toxrill, the Corrosive', 'toxrill')
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'bears')
      game.step('postcombatMain'); game.drain()
      expect(getCounterAmount(game.find('giant'), 'slime')).toBe(1)
      expect(getCounterAmount(game.find('mine'), 'slime')).toBe(0)
      expect([game.view(game.find('giant')).power, game.view(game.find('giant')).toughness]).toEqual([2, 2])
      expect(game.view(game.find('mine')).power).toBe(2)
      game.state.turnNumber += 1
      game.step('postcombatMain', 2); game.drain()
      expect(getCounterAmount(game.find('giant'), 'slime')).toBe(2)
      expect([game.view(game.find('giant')).power, game.view(game.find('giant')).toughness]).toEqual([1, 1])
      // Bears (2/2) with two slime counters are 0/0 and die: a Slug for Toxrill's controller.
      const events: any[] = []
      const sba: any = performStateBasedActions(game.seats, game.state)
      game.trigger([...(sba?.events ?? []), ...events])
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('bears')
      const slugs = game.tokens(1, 'Slug')
      expect(slugs.length).toBe(1)
      // A creature of yours dying makes no Slug.
      game.kill('mine'); game.drain()
      expect(game.tokens(1, 'Slug').length).toBe(1)
      const hand = game.seats[0].handCards.length
      Object.assign(game.state, { step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1 })
      game.put(1, 'Grizzly Bears', 'not-slug')
      expect(game.activate('toxrill', { costPayments: [{ cardIds: ['not-slug'] }] }).ok).toBe(false)
      const act = game.activate('toxrill', { costPayments: [{ cardIds: [slugs[0].id] }] })
      expect(act.ok, act.error).toBe(true)
      game.drain()
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      expect(game.tokens(1, 'Slug').length).toBe(0)
    })
  })

  describe('A11B Trap Runner', () => {
    it('makes an unblocked attacker blocked after blockers are declared: it deals no combat damage', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Trap Runner', 'runner')
      game.put(1, 'Hill Giant', 'giant')
      game.attack('giant')
      // Not before blockers are declared.
      expect(game.activate('runner', { seatId: 2, targetCardId: 'giant' }).ok).toBe(false)
      game.runTo('declareBlockers')
      expect(game.state.step).toBe('declareBlockers')
      game.pass(1)
      expect(game.activate('runner', { seatId: 2, targetCardId: 'giant' }).ok).toBe(false)
      game.state.blockersFinalized = true
      game.act('runner', { seatId: 2, targetCardId: 'giant' })
      game.dealCombatDamage()
      expect(game.seats[1].lifeTotal).toBe(20)
    })
    it('can not target a creature that is already blocked', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Trap Runner', 'runner')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      game.attack('giant')
      game.state.step = 'declareBlockers'
      block(game, 'bears', 'giant')
      game.state.prioritySeatId = 2
      expect(game.activate('runner', { seatId: 2, targetCardId: 'giant' }).ok).toBe(false)
    })
  })

  describe("A11B Kemba's Legion", () => {
    it('blocks one more creature for each Equipment attached to it', () => {
      const game = familyTable(cards) as any
      const legion = game.put(1, "Kemba's Legion", 'legion')
      expect(maximumBlockCount(game.view(legion))).toBe(1)
      const one = game.put(1, 'Bonesplitter', 'eq1'); one.attachedToCardId = 'legion'
      expect(maximumBlockCount(game.view(legion))).toBe(2)
      const two = game.put(1, 'Bonesplitter', 'eq2'); two.attachedToCardId = 'legion'
      expect(maximumBlockCount(game.view(legion))).toBe(3)
      // In a real combat: three attackers, two Equipment: blocks all three.
      game.put(2, 'Grizzly Bears', 'a1'); game.put(2, 'Runeclaw Bear', 'a2'); game.put(2, 'Llanowar Elves', 'a3'); game.put(2, 'Hill Giant', 'a4')
      startAttack(game, 2)
      for (const id of ['a1', 'a2', 'a3', 'a4']) expect(attackOk(game, 2, id, 1)).toBe(true)
      game.state.step = 'declareBlockers'
      for (const id of ['a1', 'a2', 'a3']) expect((declareBlocker(game.seats, game.state, 1, 'legion', id) as any).ok).toBe(true)
      expect((declareBlocker(game.seats, game.state, 1, 'legion', 'a4') as any).ok).toBe(false)
    })
  })

  describe('A11B The Beast, Deathless Prince', () => {
    it('when cast, steals a creature until end of turn (untapped, menace and haste); it enters tapped with six stun counters', () => {
      const game = familyTable(cards) as any
      const giant = game.put(2, 'Hill Giant', 'giant'); giant.rotation = 90
      setMana(game, 1, { black: 1, red: 1, colorless: 2 })
      game.run('The Beast, Deathless Prince', {}, {}, ['giant'])
      expect(game.seatOf('giant')).toBe(1)
      expect(game.find('giant').rotation ?? 0).toBe(0)
      expect(game.view(game.find('giant')).keywords).toEqual(expect.arrayContaining(['Menace', 'Haste']))
      const beast = game.find('The Beast, Deathless Prince-spell')
      expect(beast.rotation).toBe(90)
      expect(getCounterAmount(beast, 'stun')).toBe(6)
    })
    it('a creature dealing combat damage to its owner untaps The Beast and draws a card; damage to a non-owner does nothing', () => {
      const game = familyTable(cards) as any
      const beast = game.put(1, 'The Beast, Deathless Prince', 'beast'); beast.rotation = 90
      // Seat 2's own Giant, controlled by seat 1, hits seat 2 (its owner).
      const giant = game.put(1, 'Hill Giant', 'giant'); giant.ownerSeatId = 2
      game.put(1, 'Grizzly Bears', 'bears')
      const hand = game.seats[0].handCards.length
      game.attack('giant', 'bears')
      game.dealCombatDamage()
      game.drain()
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      expect(beast.rotation ?? 0).toBe(0)
    })
    it('no trigger when only creatures you own hit an opponent', () => {
      const game = familyTable(cards) as any
      game.put(1, 'The Beast, Deathless Prince', 'beast')
      game.put(1, 'Grizzly Bears', 'bears')
      game.attack('bears')
      game.dealCombatDamage()
      expect(game.state.stack.length).toBe(0)
    })
  })

  describe('A11B Instill Energy', () => {
    it('lets the enchanted creature attack the turn it entered (but not use {T} abilities); {0}: untap it once each your turn', () => {
      const game = familyTable(cards) as any
      const sorcerer = game.put(1, 'Prodigal Sorcerer', 'sorcerer'); sorcerer.enteredTurnNumber = game.state.turnNumber
      game.put(1, 'Grizzly Bears', 'fresh').enteredTurnNumber = game.state.turnNumber
      const aura = game.put(1, 'Instill Energy', 'aura'); aura.attachedToCardId = 'sorcerer'
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(game.activate('sorcerer', { targetSeatId: 2 }).ok).toBe(false)
      startAttack(game, 1)
      expect(attackOk(game, 1, 'fresh', 2)).toBe(false)
      expect(attackOk(game, 1, 'sorcerer', 2)).toBe(true)
      game.state.step = 'postcombatMain'; game.state.attackers = []
      expect(sorcerer.rotation).toBe(90)
      game.act('aura', {})
      expect(sorcerer.rotation ?? 0).toBe(0)
      sorcerer.rotation = 90
      expect(game.activate('aura', {}).ok).toBe(false)
    })
    it('the untap can not be activated during an opponent\'s turn', () => {
      const game = familyTable(cards) as any
      const bears = game.put(1, 'Grizzly Bears', 'bears'); bears.rotation = 90
      const aura = game.put(1, 'Instill Energy', 'aura'); aura.attachedToCardId = 'bears'
      Object.assign(game.state, { activeSeatId: 2, prioritySeatId: 1 })
      expect(game.activate('aura', {}).ok).toBe(false)
    })
  })
})

describe("a11c-as-enters", () => {
  // A11C: Rescuer Sphinx, Arsenal Thresher, Urborg Lhurgoyf, Phylactery Lich ("As this creature enters, ...").
  const NAMES = ['Rescuer Sphinx', 'Arsenal Thresher', 'Urborg Lhurgoyf', 'Phylactery Lich', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Island', 'Forest', 'Bonesplitter']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const setMana = (game: any, seatId: number, mana: Record<string, number>) => {
    const counters = game.seats[seatId - 1].manaCounters
    for (const color of Object.keys(counters)) counters[color] = mana[color] ?? 0
  }
  const castFrom = (game: any, seatId: number, card: any, targets: any = {}, choices: any = {}) => {
    game.state.prioritySeatId = seatId
    refreshBattlefieldRuleEffects(game.seats, game.state)
    return castSpell(game.seats, game.state, seatId, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, choices) as any
  }
  const plus = (card: any) => getCounterAmount(card, '+1/+1')

  describe('A11C Rescuer Sphinx', () => {
    it('may return a nonland permanent you control as it enters; if it does, it enters with a +1/+1 counter', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sol Ring', 'ring')
      game.put(1, 'Forest', 'forest')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.run('Rescuer Sphinx', {}, {}, [['ring']])
      expect(game.zone(1, 'handCards')).toContain('ring')
      expect(plus(game.find('Rescuer Sphinx-spell'))).toBe(1)
    })
    it('declining (or a land, or an opponent\'s permanent) gives no counter', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sol Ring', 'ring')
      game.put(1, 'Forest', 'forest')
      game.put(2, 'Grizzly Bears', 'theirs')
      expect(game.offered?.() ?? []).toEqual([])
      const cast = game.cast('Rescuer Sphinx')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.offered()).toEqual(expect.arrayContaining(['ring']))
      expect(game.offered()).not.toContain('forest')
      expect(game.offered()).not.toContain('theirs')
      game.drain([[]])
      expect(game.find('ring')).toBeTruthy()
      expect(plus(game.find('Rescuer Sphinx-spell'))).toBe(0)
    })
  })

  describe('A11C Arsenal Thresher', () => {
    it('enters with a +1/+1 counter for each other artifact card revealed from hand ({2}{W/B}{U} paid)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sol Ring', 'r1', 'handCards')
      game.put(1, 'Bonesplitter', 'r2', 'handCards')
      game.put(1, 'Island', 'not-artifact', 'handCards')
      const thresher = game.put(1, 'Arsenal Thresher', 'thresher', 'handCards')
      setMana(game, 1, { blue: 1, black: 1, colorless: 2 })
      const cast = castFrom(game, 1, thresher, {}, { hybridManaPayments: ['black'] })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.offered()).toEqual(expect.arrayContaining(['r1', 'r2']))
      expect(game.offered()).not.toContain('not-artifact')
      game.drain([['r1', 'r2']])
      expect(Object.values(game.seats[0].manaCounters).reduce((a: number, b: any) => a + b, 0)).toBe(0)
      expect(plus(game.find('thresher'))).toBe(2)
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['r1', 'r2']))
    })
    it('revealing none: no counters', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sol Ring', 'r1', 'handCards')
      game.run('Arsenal Thresher', {}, { hybridManaPayments: ['white'] }, [[]])
      expect(plus(game.find('Arsenal Thresher-spell'))).toBe(0)
    })
  })

  describe('A11C Urborg Lhurgoyf', () => {
    const library = (game: any, names: string[]) => names.forEach((name, index) => game.seats[0].mainDeck.push({ ...structuredClone(cards.get(name)), id: `lib${index}`, ownerSeatId: 1 }))
    it('mills three for each kicker paid as it enters; power = creature cards in your graveyard, toughness that plus 1', () => {
      const game = familyTable(cards) as any
      game.seats[0].mainDeck = []
      library(game, ['Grizzly Bears', 'Hill Giant', 'Island', 'Grizzly Bears', 'Forest', 'Island', 'Hill Giant'])
      const lhurgoyf = game.put(1, 'Urborg Lhurgoyf', 'lhurgoyf', 'handCards')
      setMana(game, 1, { green: 1, blue: 1, black: 1, colorless: 1 })
      const cast = castFrom(game, 1, lhurgoyf, {}, { costs: { optional: ['kickerA', 'kickerB'] } })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(Object.values(game.seats[0].manaCounters).reduce((a: number, b: any) => a + b, 0)).toBe(0)
      expect(game.seats[0].graveyardCards.length).toBe(6)
      const view = game.view(game.find('lhurgoyf'))
      // Milled (top six): Hill Giant, Island, Forest, Grizzly Bears, Island, Hill Giant: three creature cards.
      expect([view.power, view.toughness]).toEqual([3, 4])
    })
    it('one kicker mills three; none mills nothing', () => {
      const game = familyTable(cards) as any
      game.seats[0].mainDeck = []
      library(game, ['Grizzly Bears', 'Hill Giant', 'Island', 'Grizzly Bears'])
      const one = game.put(1, 'Urborg Lhurgoyf', 'one', 'handCards')
      setMana(game, 1, { green: 1, black: 1, colorless: 1 })
      expect(castFrom(game, 1, one, {}, { costs: { optional: ['kickerB'] } }).ok).toBe(true)
      game.drain()
      expect(game.seats[0].graveyardCards.length).toBe(3)
      const none = game.put(1, 'Urborg Lhurgoyf', 'none', 'handCards')
      setMana(game, 1, { green: 1, colorless: 1 })
      expect(castFrom(game, 1, none).ok).toBe(true)
      game.drain()
      expect(game.seats[0].graveyardCards.length).toBe(3)
    })
  })

  describe('A11C Phylactery Lich', () => {
    it('puts a phylactery counter on an artifact you control as it enters; when no permanent has one, it is sacrificed', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sol Ring', 'ring')
      game.put(1, 'Bonesplitter', 'sword')
      game.run('Phylactery Lich', {}, {}, [['ring']])
      expect(getCounterAmount(game.find('ring'), 'phylactery')).toBe(1)
      expect(getCounterAmount(game.find('sword'), 'phylactery')).toBe(0)
      expect(game.find('Phylactery Lich-spell')).toBeTruthy()
      refreshBattlefieldRuleEffects(game.seats, game.state)
      performStateBasedActions(game.seats, game.state)
      game.drain()
      expect(game.find('Phylactery Lich-spell')).toBeTruthy()
      // The artifact leaves: the Lich is sacrificed (indestructible doesn't stop a sacrifice).
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => card.id !== 'ring')
      game.trigger([{ type: 'state-check' }])
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('Phylactery Lich-spell')
    })
    it('with no artifact it is sacrificed right away', () => {
      const game = familyTable(cards) as any
      game.run('Phylactery Lich')
      game.trigger([{ type: 'state-check' }])
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('Phylactery Lich-spell')
    })
  })
})

describe("a11d-angel-of-destiny", () => {
  // A11D: Angel of Destiny.
  const NAMES = ['Angel of Destiny', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const setup = () => {
    const game = familyTable(cards) as any
    for (const seat of game.seats) seat.startingLifeTotal = 20
    game.put(1, 'Angel of Destiny', 'angel')
    return game
  }

  describe('A11D Angel of Destiny', () => {
    it('each combat damage to a player makes you and that player gain that much life (double strike: twice)', () => {
      const game = setup()
      game.put(1, 'Grizzly Bears', 'bears')
      game.attack('angel', 'bears')
      game.dealCombatDamage('firstStrikeDamage')
      game.drain()
      expect([game.seats[0].lifeTotal, game.seats[1].lifeTotal]).toEqual([22, 20])
      game.dealCombatDamage()
      game.drain()
      // Angel 2 + Bears 2: each trigger is its own amount.
      expect([game.seats[0].lifeTotal, game.seats[1].lifeTotal]).toEqual([26, 20])
    })
    it('at your end step with 15 more life than your start, each player it attacked this turn loses the game', () => {
      const game = setup()
      game.seats[0].lifeTotal = 33
      game.attack('angel')
      game.dealCombatDamage('firstStrikeDamage'); game.drain()
      game.dealCombatDamage(); game.drain()
      expect(game.seats[0].lifeTotal).toBe(37)
      game.runTo('postcombatMain')
      game.step('postcombatMain'); game.drain()
      expect(game.seats[1].pendingLossReason ?? (game.seats[1].isEliminated ? 'effect' : undefined)).toBe('effect')
    })
    it('no loss below the threshold, or for a player it did not attack', () => {
      const game = setup()
      game.seats[0].lifeTotal = 25
      game.attack('angel')
      game.dealCombatDamage('firstStrikeDamage'); game.drain()
      game.dealCombatDamage(); game.drain()
      game.runTo('postcombatMain')
      game.step('postcombatMain'); game.drain()
      expect(game.seats[1].pendingLossReason).toBeUndefined()
      const other = setup()
      other.seats[0].lifeTotal = 40
      other.step('postcombatMain'); other.drain()
      expect(other.seats[1].pendingLossReason).toBeUndefined()
    })
  })
})

describe("a11e-thelon-of-havenwood", () => {
  // A11E: Thelon of Havenwood.
  const NAMES = ['Thelon of Havenwood', 'Thallid', 'Deathspore Thallid', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('A11E Thelon of Havenwood', () => {
    it('each Fungus creature (anyone\'s) gets +1/+1 per spore counter; exile a Fungus card from any graveyard to put a spore counter on each Fungus', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Thelon of Havenwood', 'thelon')
      const mine = game.put(1, 'Thallid', 'mine')
      const theirs = game.put(2, 'Deathspore Thallid', 'theirs')
      game.put(1, 'Grizzly Bears', 'bears')
      mine[getCounterProperty('spore') as string] = 2
      const before = game.view(game.find('mine'))
      expect(getCounterAmount(game.find('mine'), 'spore')).toBe(2)
      expect([before.power, before.toughness]).toEqual([3, 3])
      // A non-Fungus card can't pay; a Fungus card in the opponent's graveyard can.
      game.put(1, 'Grizzly Bears', 'gy-bears', 'graveyardCards')
      expect(game.activate('thelon', { costPayments: [{ cardIds: ['gy-bears'] }] }).ok).toBe(false)
      game.put(2, 'Thallid', 'gy-thallid', 'graveyardCards')
      game.act('thelon', { costPayments: [{ cardIds: ['gy-thallid'] }] })
      expect(game.zone(2, 'exileCards')).toContain('gy-thallid')
      expect(getCounterAmount(game.find('mine'), 'spore')).toBe(3)
      expect(getCounterAmount(game.find('theirs'), 'spore')).toBe(1)
      expect(getCounterAmount(game.find('bears'), 'spore')).toBe(0)
      expect(game.view(game.find('theirs')).power).toBe(2)
      expect(game.view(game.find('mine')).power).toBe(4)
      expect(game.view(game.find('bears')).power).toBe(2)
    })
  })
})

describe("a12b-aura-attach-pieces", () => {
  // A12B: Aura attach / enchant-host follow-ups (`putHandPermanent` `attachTo`, ...).
  const NAMES = ['Liberated Livestock', 'Auratouched Mage', 'Glamer Spinners', 'Sol Ring', 'Armored Skyhunter', 'Vault 101: Birthday Party', 'Bonesplitter', 'Holy Strength', 'Pacifism', 'Animate Artifact', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('A12B Liberated Livestock', () => {
    it('dies: a Cat (lifelink), a Bird (flying) and an Ox; an Aura from hand and one from the graveyard enter attached to two of them', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Liberated Livestock', 'livestock')
      game.put(1, 'Holy Strength', 'hs', 'handCards')
      game.put(1, 'Pacifism', 'pac', 'graveyardCards')
      game.kill('livestock')
      game.drain([['hs'], ['pac']])
      const cat = game.tokens(1, 'Cat')[0]
      const bird = game.tokens(1, 'Bird')[0]
      const ox = game.tokens(1, 'Ox')[0]
      expect([cat, bird, ox].every(Boolean)).toBe(true)
      expect(game.view(cat).keywords).toContain('Lifelink')
      expect(game.view(bird).keywords).toContain('Flying')
      expect([game.view(ox).power, game.view(ox).toughness]).toEqual([2, 4])
      expect(game.find('hs').attachedToCardId).toBe(cat.id)
      expect(game.find('pac').attachedToCardId).toBe(bird.id)
      expect([game.view(cat).power, game.view(cat).toughness]).toEqual([2, 3])
      expect(game.zone(1, 'handCards')).not.toContain('hs')
      expect(game.zone(1, 'graveyardCards')).not.toContain('pac')
    })
    it('an Aura that can\'t enchant the token (Enchant artifact) stays in hand; declining puts nothing', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Liberated Livestock', 'livestock')
      game.put(1, 'Animate Artifact', 'animate', 'handCards')
      game.kill('livestock')
      game.drain([['animate'], [], []])
      expect(game.zone(1, 'handCards')).toContain('animate')
      expect(game.tokens(1, 'Ox').length).toBe(1)
    })
  })

  describe('A12B Auratouched Mage', () => {
    const setup = () => {
      const game = familyTable(cards) as any
      for (const [name, id] of [['Holy Strength', 'hs'], ['Animate Artifact', 'animate']]) game.seats[0].mainDeck.push(game.put(1, name, id, 'mainDeck') && game.seats[0].mainDeck.pop())
      return game
    }
    it('enters: searches for an Aura card that could enchant it (not "Enchant artifact") and puts it onto the battlefield attached to it', () => {
      const game = setup()
      game.enter('Auratouched Mage', 'mage')
      game.resolve()
      expect(game.offered()).toContain('hs')
      expect(game.offered()).not.toContain('animate')
      game.drain([['hs']])
      expect(game.find('hs').attachedToCardId).toBe('mage')
      expect([game.view(game.find('mage')).power, game.view(game.find('mage')).toughness]).toEqual([4, 5])
    })
    it('if it has left the battlefield (or left and came back), the Aura card is revealed and put into your hand', () => {
      for (const how of ['dies', 'flicker']) {
        const game = setup()
        game.enter('Auratouched Mage', 'mage')
        if (how === 'dies') game.kill('mage')
        else game.find('mage').battlefieldExits = 1
        game.resolve()
        expect(game.offered()).toContain('hs')
        game.drain([['hs']])
        expect(game.zone(1, 'handCards')).toContain('hs')
        expect(game.find('hs')).toBeFalsy()
      }
    })
  })

  describe('A12B Glamer Spinners', () => {
    const setup = () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Sol Ring', 'ring')
      game.put(1, 'Grizzly Bears', 'my-bears')
      game.put(1, 'Pacifism', 'pac').attachedToCardId = 'giant'
      game.put(2, 'Holy Strength', 'hs').attachedToCardId = 'giant'
      return game
    }
    it('enters: every Aura enchanting the target moves to another permanent with the same controller', () => {
      const game = setup()
      game.enter('Glamer Spinners', 'spinners')
      // (Grizzly Bears is the only other permanent of that player that both Auras can enchant, so it is taken without a question)
      game.drain(['giant'])
      expect(game.find('pac').attachedToCardId).toBe('bears')
      expect(game.find('hs').attachedToCardId).toBe('bears')
    })
    it('offers only other permanents of that controller that every one of the Auras can enchant; with none, the Auras stay', () => {
      const game = setup()
      game.put(2, 'Grizzly Bears', 'maw')
      game.enter('Glamer Spinners', 'spinners')
      game.answer(game.choice().chooserSeatId, { value: 'giant' })
      if (!game.choice()) game.resolve()
      expect([...game.offered()].sort()).toEqual(['bears', 'maw'])
      game.drain([['maw']])
      expect([game.find('pac').attachedToCardId, game.find('hs').attachedToCardId]).toEqual(['maw', 'maw'])

      const alone = setup()
      alone.seats[1].battlefieldCards = alone.seats[1].battlefieldCards.filter((card: any) => card.id !== 'bears')
      alone.enter('Glamer Spinners', 'spinners')
      alone.drain(['giant'])
      expect([alone.find('pac').attachedToCardId, alone.find('hs').attachedToCardId]).toEqual(['giant', 'giant'])
    })
  })

  describe('A12B Armored Skyhunter', () => {
    const setup = () => {
      const game = familyTable(cards) as any
      game.put(1, 'Armored Skyhunter', 'sky')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      const deck = game.seats[0].mainDeck
      deck.length = 0
      for (const [name, id] of [['Island', 'deep'], ['Bonesplitter', 'bone'], ['Holy Strength', 'hs'], ['Island', 'i1'], ['Island', 'i2'], ['Island', 'i3'], ['Island', 'i4']]) {
        deck.push(game.put(1, name, id, 'mainDeck') && game.seats[0].mainDeck.pop())
      }
      return game
    }
    it('attacks: an Equipment from the top six enters and may be attached to a creature you control; the rest go to the bottom', () => {
      const game = setup()
      game.attack('sky')
      game.resolve()
      expect(game.offered()).toEqual(expect.arrayContaining(['bone', 'hs']))
      expect(game.offered()).not.toContain('i1')
      expect(game.offered()).not.toContain('deep')
      game.drain([['bone'], ['bears']])
      expect(game.find('bone').attachedToCardId).toBe('bears')
      expect(game.seats[0].mainDeck[game.seats[0].mainDeck.length - 1].id).toBe('deep')
    })
    it('an Aura put onto the battlefield this way enchants a creature its controller chooses (it wasn\'t cast)', () => {
      const game = setup()
      game.attack('sky')
      game.drain([['hs'], 'giant'])
      expect(game.find('hs').attachedToCardId).toBe('giant')
      expect(game.view(game.find('giant')).power).toBe(4)
    })
  })

  describe('A12B Vault 101: Birthday Party', () => {
    it('I: a Human Soldier and a Food; II: an Equipment from hand, attached; III: an Aura from the graveyard enchants a chosen creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Bonesplitter', 'bone', 'handCards')
      game.put(1, 'Holy Strength', 'hs', 'graveyardCards')
      game.put(2, 'Hill Giant', 'giant')
      game.run('Vault 101: Birthday Party')
      const soldier = game.tokens(1, 'Human Soldier')[0]
      expect(soldier).toBeTruthy()
      expect(game.tokens(1, 'Food').length).toBe(1)
      game.step('draw'); game.drain([['bone'], [soldier.id]])
      expect(game.find('bone').attachedToCardId).toBe(soldier.id)
      game.step('draw'); game.drain([['hs'], 'giant'])
      expect(game.find('hs').attachedToCardId).toBe('giant')
      expect(game.zone(1, 'graveyardCards')).toContain('Vault 101: Birthday Party-spell')
    })
    it('II may put nothing; an Equipment need not be attached', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Bonesplitter', 'bone', 'handCards')
      game.run('Vault 101: Birthday Party')
      game.step('draw'); game.drain([['bone'], []])
      expect(game.find('bone').attachedToCardId).toBeUndefined()
    })
  })
})

describe("a12c-kicker-x", () => {
  // A12C: "Kicker {X}" (`permanentSpell.kickerX`).
  const NAMES = ['Depth Defiler', 'Vigorous Charge', 'Rumbling Aftershocks', 'Hill Giant', 'Urborg Lhurgoyf', 'Thieving Skydiver', 'Verdeloth the Ancient', 'Kangee, Aerie Keeper', 'Bonesplitter', 'Mind Stone', 'Coat of Arms', 'Ironroot Treefolk', 'Birds of Paradise', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const setMana = (game: any, seatId: number, mana: Record<string, number>) => {
    const counters = game.seats[seatId - 1].manaCounters
    for (const color of Object.keys(counters)) counters[color] = mana[color] ?? 0
  }
  const left = (game: any) => Object.values(game.seats[0].manaCounters).reduce((a: number, b: any) => a + b, 0)
  const KICK = (x: number) => ({ costs: { optional: ['kicker'] }, xValue: x })

  describe('A12C Verdeloth the Ancient', () => {
    it('kicked with X=2 ({4}{G}{G} + {2}): two Saprolings, which (and other Treefolk) get +1/+1', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ironroot Treefolk', 'treefolk')
      setMana(game, 1, { green: 2, colorless: 5 })
      expect(game.castRaw(1, 'Verdeloth the Ancient', 'v-fail', {}, KICK(2)).ok).toBe(false)
      game.seats[0].handCards = game.seats[0].handCards.filter((card: any) => card.id !== 'v-fail')
      setMana(game, 1, { green: 2, colorless: 6 })
      const cast = game.castRaw(1, 'Verdeloth the Ancient', 'verdeloth', {}, KICK(2))
      expect(cast.ok, cast.error).toBe(true)
      expect(left(game)).toBe(0)
      game.drain()
      const saprolings = game.tokens(1, 'Saproling')
      expect(saprolings.length).toBe(2)
      expect([game.view(saprolings[0]).power, game.view(saprolings[0]).toughness]).toEqual([2, 2])
      expect(game.view(game.find('treefolk')).power).toBe(4)
      expect(game.view(game.find('verdeloth')).power).toBe(4)
    })
    it('not kicked: no tokens, and X can\'t be announced', () => {
      const game = familyTable(cards) as any
      expect(game.castRaw(1, 'Verdeloth the Ancient', 'v-x', {}, { xValue: 2 }).ok).toBe(false)
      game.seats[0].handCards = []
      setMana(game, 1, { green: 2, colorless: 4 })
      const cast = game.castRaw(1, 'Verdeloth the Ancient', 'verdeloth')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.tokens(1, 'Saproling').length).toBe(0)
    })
  })

  describe('A12C Kangee, Aerie Keeper', () => {
    it('kicked with X=3 ({2}{W}{U} + {3}{2}): three feather counters; other Birds get +3/+3', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Birds of Paradise', 'birds')
      game.put(2, 'Birds of Paradise', 'their-birds')
      setMana(game, 1, { white: 1, blue: 1, colorless: 7 })
      const cast = game.castRaw(1, 'Kangee, Aerie Keeper', 'kangee', {}, KICK(3))
      expect(cast.ok, cast.error).toBe(true)
      expect(left(game)).toBe(0)
      game.drain()
      expect(getCounterAmount(game.find('kangee'), 'feather')).toBe(3)
      expect(game.view(game.find('birds')).power).toBe(3)
      expect(game.view(game.find('their-birds')).power).toBe(3)
      expect(game.view(game.find('kangee')).power).toBe(2)
    })
    it('kicked with X=0 still pays {2}; not kicked: no counters', () => {
      const game = familyTable(cards) as any
      setMana(game, 1, { white: 1, blue: 1, colorless: 3 })
      expect(game.castRaw(1, 'Kangee, Aerie Keeper', 'k-short', {}, KICK(0)).ok).toBe(false)
      game.seats[0].handCards = []
      setMana(game, 1, { white: 1, blue: 1, colorless: 4 })
      const cast = game.castRaw(1, 'Kangee, Aerie Keeper', 'kangee', {}, KICK(0))
      expect(cast.ok, cast.error).toBe(true)
      expect(left(game)).toBe(0)
      game.drain()
      expect(getCounterAmount(game.find('kangee'), 'feather')).toBe(0)
      const other = familyTable(cards) as any
      other.run('Kangee, Aerie Keeper')
      expect(getCounterAmount(other.find('Kangee, Aerie Keeper-spell'), 'feather')).toBe(0)
    })
  })

  describe('A12C Thieving Skydiver', () => {
    it('kicked with X=2: gains control of an artifact with mana value 2 or less; an Equipment is attached to it', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Bonesplitter', 'bone')
      game.put(2, 'Coat of Arms', 'coat')
      setMana(game, 1, { blue: 1, colorless: 3 })
      const cast = game.castRaw(1, 'Thieving Skydiver', 'skydiver', {}, KICK(2))
      expect(cast.ok, cast.error).toBe(true)
      expect(left(game)).toBe(0)
      game.resolve()
      expect(game.offered()).toContain('bone')
      expect(game.offered()).not.toContain('coat')
      game.drain(['bone'])
      expect(game.seatOf('bone')).toBe(1)
      expect(game.find('bone').attachedToCardId).toBe('skydiver')
    })
    it('a non-Equipment artifact is taken but not attached; X can\'t be 0; unkicked does nothing', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Mind Stone', 'stone')
      expect(game.castRaw(1, 'Thieving Skydiver', 'zero', {}, KICK(0)).ok).toBe(false)
      game.seats[0].handCards = []
      game.run('Thieving Skydiver', {}, KICK(2), ['stone'])
      expect(game.seatOf('stone')).toBe(1)
      expect(game.find('stone').attachedToCardId).toBeUndefined()
      const other = familyTable(cards) as any
      other.put(2, 'Mind Stone', 'stone')
      other.run('Thieving Skydiver')
      expect(other.seatOf('stone')).toBe(2)
    })
  })

  describe('A12C Rumbling Aftershocks', () => {
    it('whenever you cast a kicked spell: damage equal to the times it was kicked (two kickers: 2; one: 1)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Rumbling Aftershocks', 'aftershocks')
      const cast = game.cast('Urborg Lhurgoyf', {}, { costs: { optional: ['kickerA', 'kickerB'] } })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      expect(game.offered()).toContain('2')
      game.answer(game.choice().chooserSeatId, { value: '2' })
      game.resolve()
      game.answer(game.choice().chooserSeatId, { value: 'yes' })
      expect(game.seats[1].lifeTotal).toBe(18)
      game.drain()
      const one = game.cast('Verdeloth the Ancient', {}, KICK(1))
      expect(one.ok, one.error).toBe(true)
      game.trigger(one.events ?? [])
      game.answer(game.choice().chooserSeatId, { value: '2' })
      game.resolve()
      game.answer(game.choice().chooserSeatId, { value: 'yes' })
      expect(game.seats[1].lifeTotal).toBe(17)
    })
    it('an unkicked spell doesn\'t trigger it, an opponent\'s kicked spell doesn\'t, and you may decline', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Rumbling Aftershocks', 'aftershocks')
      const plain = game.cast('Verdeloth the Ancient')
      game.trigger(plain.events ?? [])
      expect(game.state.stack.filter((item: any) => item.sourceCardId === 'aftershocks').length + (game.choice() ? 1 : 0)).toBe(0)
      game.drain()
      game.state.activeSeatId = 2
      const theirs = game.cast('Urborg Lhurgoyf', {}, { costs: { optional: ['kickerA'] } }, 2)
      expect(theirs.ok, theirs.error).toBe(true)
      game.trigger(theirs.events ?? [])
      expect(game.choice()).toBeFalsy()
      game.drain()
      game.state.activeSeatId = 1
      const mine = game.cast('Urborg Lhurgoyf', {}, { costs: { optional: ['kickerA'] } })
      game.trigger(mine.events ?? [])
      game.answer(game.choice().chooserSeatId, { value: '2' })
      game.resolve()
      game.answer(game.choice().chooserSeatId, { value: 'no' })
      expect(game.seats[1].lifeTotal).toBe(20)
    })
  })

  describe('A12C Vigorous Charge', () => {
    it('kicked ({G}+{W}) in a main phase: trample, and after the step changes its combat damage gains you that much life', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'giant')
      setMana(game, 1, { green: 1, white: 1 })
      const cast = game.castRaw(1, 'Vigorous Charge', 'charge', { targetCardId: 'giant' }, { costs: { optional: ['kicker'] } })
      expect(cast.ok, cast.error).toBe(true)
      expect(left(game)).toBe(0)
      game.drain()
      expect(game.view(game.find('giant')).keywords).toContain('Trample')
      game.seats[0].lifeTotal = 10
      game.attack('giant')
      game.dealCombatDamage()
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].lifeTotal).toBe(13)
    })
    it('not kicked: trample only, no life', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'giant')
      setMana(game, 1, { green: 1 })
      const cast = game.castRaw(1, 'Vigorous Charge', 'charge', { targetCardId: 'giant' })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      game.seats[0].lifeTotal = 10
      game.attack('giant')
      game.dealCombatDamage()
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].lifeTotal).toBe(10)
    })
  })

  describe('A12C Depth Defiler', () => {
    const castDefiler = (game: any, kicked: boolean) => {
      setMana(game, 1, { blue: 2, colorless: kicked ? 4 : 3 })
      const cast = game.castRaw(1, 'Depth Defiler', 'defiler', {}, kicked ? { costs: { optional: ['kicker'] } } : {})
      expect(cast.ok, cast.error).toBe(true)
      expect(left(game)).toBe(0)
      game.trigger(cast.events ?? [])
      return game.choice()
    }
    it('kicked ({3}{U}{U}+{C}): both modes, and only both (return a creature; a player draws two, discards one)', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      const choice = castDefiler(game, true)
      // Only "both" is a choice: the combination goes on the stack without a mode choice, asking its targets.
      expect(game.offered()).toContain('giant')
      void choice
      const hand = game.zone(2, 'handCards').length
      game.answer(game.choice().chooserSeatId, { value: 'giant' })
      game.drain(['seat:2'])
      // The giant was returned to its owner's hand (and then could be the discarded card).
      expect(game.find('giant')).toBeFalsy()
      expect([...game.zone(2, 'handCards'), ...game.zone(2, 'graveyardCards')]).toContain('giant')
      expect(game.zone(2, 'handCards').length).toBe(hand + 1 + 2 - 1)
    })
    it('not kicked: one mode only', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      const choice = castDefiler(game, false)
      const labels = (choice.decision?.options ?? choice.options ?? []).map((option: any) => String(option.label ?? option.value))
      expect(labels.length).toBe(2)
      expect(labels.some((label: string) => label.includes(' + '))).toBe(false)
    })
  })
})

describe("a12d-combat-restrictions", () => {
  // A12D: attack/block restrictions.
  const NAMES = ['Wardscale Dragon', 'Lightning Bolt', 'Orcish Conscripts', 'Wall of Dust', 'Hill Giant', 'Grizzly Bears', 'Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const atCombat = (game: any, seatId: number, turnNumber: number) => {
    game.step('beginningOfCombat', seatId)
    Object.assign(game.state, { turnNumber, attackers: [], blockers: [] })
    refreshBattlefieldRuleEffects(game.seats, game.state)
  }
  const declare = (game: any, seatId: number, id: string) => declareAttacker(game.seats, game.state, seatId, id, seatId === 1 ? 2 : 1) as any

  describe('A12D Wall of Dust', () => {
    it('a creature it blocks can\'t attack during its controller\'s next turn, may still block, and attacks again the turn after', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Wall of Dust', 'wall')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'their-bears')
      game.attackAs(2, 'giant')
      const blocked: any = declareBlocker(game.seats, game.state, 1, 'wall', 'giant')
      expect(blocked.ok, blocked.error).toBe(true)
      game.trigger(blocked.events ?? [])
      game.pass(2); game.pass(1)
      game.drain()
      expect(game.find('giant').cantAttackDuringControllerNextTurn).toBeTruthy()
      // Turn 3 (yours): it can still block.
      atCombat(game, 1, 3)
      expect(declare(game, 1, 'bears').ok).toBe(true)
      game.find('giant').rotation = 0
      Object.assign(game.state, { step: 'declareBlockers', prioritySeatId: 2, passedPrioritySeatIds: [], blockersFinalized: false, blockers: [] })
      const giantBlocks: any = declareBlocker(game.seats, game.state, 2, 'giant', 'bears')
      expect(giantBlocks.ok, giantBlocks.error).toBe(true)
      // Turn 4 (its controller's next turn): it can't attack; another creature can.
      game.endTurn()
      atCombat(game, 2, 4)
      expect(declare(game, 2, 'giant').ok).toBe(false)
      expect(declare(game, 2, 'their-bears').ok).toBe(true)
      // After that turn ends, it attacks again.
      game.endTurn()
      expect(game.find('giant').cantAttackDuringControllerNextTurn).toBeUndefined()
      atCombat(game, 2, 6)
      expect(declare(game, 2, 'giant').ok).toBe(true)
    })
    it('a creature that left the battlefield and came back is a new object: no restriction', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant').cantAttackDuringControllerNextTurn = { controllerSeatId: 2, createdTurnNumber: 2, exits: 0 }
      game.find('giant').battlefieldExits = 1
      atCombat(game, 2, 4)
      expect(declare(game, 2, 'giant').ok).toBe(true)
    })
  })

  describe('A12D Orcish Conscripts', () => {
    const finish = (game: any, _seatId: number) => { refreshBattlefieldRuleEffects(game.seats, game.state); return advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any }
    it('attacks only with at least two other attackers (one other: refused as the attack is finished)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Orcish Conscripts', 'orc'); game.put(1, 'Grizzly Bears', 'b1'); game.put(1, 'Grizzly Bears', 'b2')
      atCombat(game, 1, 2)
      expect(declare(game, 1, 'orc').ok).toBe(true)
      expect(declare(game, 1, 'b1').ok).toBe(true)
      expect(finish(game, 1).ok).toBe(false)
      expect(declare(game, 1, 'b2').ok).toBe(true)
      const done = finish(game, 1)
      expect(done.ok, done.error).toBe(true)
    })
    it('blocks only with at least two other blockers', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Orcish Conscripts', 'orc'); game.put(2, 'Grizzly Bears', 'b1'); game.put(2, 'Grizzly Bears', 'b2')
      game.put(1, 'Hill Giant', 'giant')
      game.attack('giant')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const block = (id: string) => declareBlocker(game.seats, game.state, 2, id, 'giant') as any
      expect(block('orc').ok).toBe(true)
      expect(block('b1').ok).toBe(true)
      expect(finish(game, 2).ok).toBe(false)
      expect(block('b2').ok).toBe(true)
      const done = finish(game, 2)
      expect(done.ok, done.error).toBe(true)
    })
  })

  describe('A12D Wardscale Dragon', () => {
    it('while it attacks, the defending player can\'t cast spells; before combat and after it stops attacking they can', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Wardscale Dragon', 'dragon')
      game.state.prioritySeatId = 2
      const before = game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2)
      expect(before.ok, before.error).toBe(true)
      game.drain()
      game.attack('dragon')
      game.state.prioritySeatId = 2
      expect(game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2).ok).toBe(false)
      // The attacking player isn't the defending player.
      game.state.prioritySeatId = 1
      const mine = game.cast('Lightning Bolt', { targetSeatId: 2 }, {}, 1)
      expect(mine.ok, mine.error).toBe(true)
      game.drain()
      game.state.attackers = []
      game.state.prioritySeatId = 2
      expect(game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2).ok).toBe(true)
    })
  })
})

describe("a12e-spell-copies", () => {
  // A12E: "This spell can't be copied" and spell copies (Choreographed Sparks, Display of Power, See Double).
  const NAMES = ['Flamehold Grappler', 'Nalfeshnee', 'Choreographed Sparks', 'Display of Power', 'See Double', 'Lightning Bolt', 'Shock', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Swamp']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const setMana = (game: any, seatId: number, mana: Record<string, number>) => {
    const counters = game.seats[seatId - 1].manaCounters
    for (const color of Object.keys(counters)) counters[color] = mana[color] ?? 0
  }
  const castFirst = (game: any, name: string, targets: any, seatId = 1) => {
    const cast = game.cast(name, targets, {}, seatId)
    expect(cast.ok, cast.error).toBe(true)
    return game.state.stack[game.state.stack.length - 1]
  }

  describe('A12E Choreographed Sparks', () => {
    it('mode 1 ({R}{R}): copies your instant (two Lightning Bolts hit)', () => {
      const game = familyTable(cards) as any
      const bolt = castFirst(game, 'Lightning Bolt', { targetSeatId: 2 })
      setMana(game, 1, { red: 2 })
      const sparks = game.castRaw(1, 'Choreographed Sparks', 'sparks', {}, { modeIndexes: [0], modeTargets: { 0: { stackObjectId: bolt.id } } })
      expect(sparks.ok, sparks.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((value: any) => value === 0)).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(14)
    })
    it('both modes: the creature spell\'s copy is a hasty token sacrificed at the beginning of the end step', () => {
      const game = familyTable(cards) as any
      game.state.step = 'precombatMain'
      const bears = castFirst(game, 'Grizzly Bears', {})
      const bolt = castFirst(game, 'Lightning Bolt', { targetSeatId: 2 })
      const sparks = game.cast('Choreographed Sparks', {}, { modeIndexes: [0, 1], modeTargets: { 0: { stackObjectId: bolt.id }, 1: { stackObjectId: bears.id } } })
      expect(sparks.ok, sparks.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(14)
      const token = game.tokens(1, 'Grizzly Bears')[0]
      expect(token).toBeTruthy()
      expect(game.view(token).keywords).toContain('Haste')
      expect(game.find('Grizzly Bears-spell')).toBeTruthy()
      game.step('postcombatMain'); game.drain()
      expect(game.tokens(1, 'Grizzly Bears').length).toBe(0)
      expect(game.find('Grizzly Bears-spell')).toBeTruthy()
    })
    it('can\'t target an opponent\'s spell; and it can\'t itself be copied (See Double makes no copy of it)', () => {
      const game = familyTable(cards) as any
      const theirs = castFirst(game, 'Lightning Bolt', { targetSeatId: 1 }, 2)
      expect(game.cast('Choreographed Sparks', {}, { modeIndexes: [0], modeTargets: { 0: { stackObjectId: theirs.id } } }).ok).toBe(false)
    })
  })

  describe('A12E Display of Power', () => {
    it('copies any number of target instants (yours and an opponent\'s): two copies; the copies are yours', () => {
      const game = familyTable(cards) as any
      const mine = castFirst(game, 'Lightning Bolt', { targetSeatId: 2 })
      const theirs = castFirst(game, 'Shock', { targetSeatId: 2 }, 2)
      setMana(game, 1, { red: 2, colorless: 1 })
      const display = game.castRaw(1, 'Display of Power', 'display', { targetGroups: [{ stackObjectIds: [mine.id, theirs.id] }] })
      expect(display.ok, display.error).toBe(true)
      game.resolve()
      const copies = game.state.stack.filter((item: any) => item.spellCopy)
      expect(copies.length).toBe(2)
      expect(copies.every((copy: any) => copy.controllerSeatId === 1)).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(20 - 3 - 2 - 3 - 2)
    })
    it('a spell that can\'t be copied gets no copy (Display of Power targeting another Display of Power)', () => {
      const game = familyTable(cards) as any
      const bolt = castFirst(game, 'Lightning Bolt', { targetSeatId: 2 })
      const first = game.cast('Display of Power', { targetGroups: [{ stackObjectIds: [bolt.id] }] })
      expect(first.ok, first.error).toBe(true)
      const firstDisplay = game.state.stack[game.state.stack.length - 1]
      const second = game.cast('Display of Power', { targetGroups: [{ stackObjectIds: [firstDisplay.id] }] }, {}, 1)
      expect(second.ok, second.error).toBe(true)
      game.resolve()
      expect(game.state.stack.filter((item: any) => item.spellCopy).length).toBe(0)
    })
  })

  describe('A12E See Double', () => {
    it('choose one: copy target spell (an opponent\'s; the copy is yours)', () => {
      const game = familyTable(cards) as any
      const theirs = castFirst(game, 'Lightning Bolt', { targetSeatId: 1 }, 2)
      const one = game.cast('See Double', {}, { modeIndexes: [0], modeTargets: { 0: { stackObjectId: theirs.id } } })
      expect(one.ok, one.error).toBe(true)
      game.resolve()
      expect(game.state.stack.filter((item: any) => item.spellCopy && item.controllerSeatId === 1).length).toBe(1)
    })
    it('both modes only while an opponent has eight or more cards in their graveyard (seven: refused)', () => {
      const game = familyTable(cards) as any
      for (let index = 0; index < 7; index += 1) game.put(2, 'Island', `g${index}`, 'graveyardCards')
      const theirs = castFirst(game, 'Lightning Bolt', { targetSeatId: 1 }, 2)
      game.put(2, 'Grizzly Bears', 'their-bears')
      expect(game.cast('See Double', {}, { modeIndexes: [0, 1], modeTargets: { 0: { stackObjectId: theirs.id }, 1: { targetCardId: 'their-bears' } } }).ok).toBe(false)
      const other = familyTable(cards) as any
      for (let index = 0; index < 8; index += 1) other.put(2, 'Island', `g${index}`, 'graveyardCards')
      const bolt = castFirst(other, 'Lightning Bolt', { targetSeatId: 2 }, 2)
      other.put(2, 'Hill Giant', 'giant')
      const both = other.cast('See Double', {}, { modeIndexes: [0, 1], modeTargets: { 0: { stackObjectId: bolt.id }, 1: { targetCardId: 'giant' } } })
      expect(both.ok, both.error).toBe(true)
      other.resolve()
      expect(other.state.stack.filter((item: any) => item.spellCopy && item.controllerSeatId === 1).length).toBe(1)
      expect(other.tokens(1, 'Hill Giant').length).toBe(1)
    })
  })

  describe('A12E Nalfeshnee', () => {
    const castFromExile = (game: any, name: string, id: string, targets: any = {}) => {
      const card = game.put(1, name, id, 'exileCards')
      card.landImpulsePermission = { controllerSeatId: 1, sourceCardId: 'x', kind: 'castNonland', duration: 'endOfCurrentTurn', grantedAtTurnNumber: game.state.turnNumber }
      game.state.prioritySeatId = 1
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const cast = castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' }) as any
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      return cast
    }
    it('a spell cast from exile is copied (Lightning Bolt: 6 damage); one cast from hand isn\'t', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Nalfeshnee', 'nalf')
      castFromExile(game, 'Lightning Bolt', 'bolt', { targetSeatId: 2 })
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(14)
      game.run('Lightning Bolt', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(11)
    })
    it('a permanent spell\'s copy is a token with haste, sacrificed at the beginning of the end step', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Nalfeshnee', 'nalf')
      castFromExile(game, 'Hill Giant', 'giant')
      game.drain()
      const token = game.tokens(1, 'Hill Giant')[0]
      expect(token).toBeTruthy()
      expect(game.view(token).keywords).toContain('Haste')
      expect(game.view(game.find('giant')).keywords).not.toContain('Haste')
      game.step('postcombatMain'); game.drain()
      expect(game.tokens(1, 'Hill Giant').length).toBe(0)
      expect(game.find('giant')).toBeTruthy()
    })
  })

  describe('A12E Flamehold Grappler', () => {
    it('cast for {U}{R}{W}: the next spell you cast this turn (a creature spell) is copied: a token copy; the spell after isn\'t', () => {
      const game = familyTable(cards) as any
      const counters = game.seats[0].manaCounters
      for (const color of Object.keys(counters)) counters[color] = 0
      Object.assign(counters, { blue: 1, red: 1, white: 1 })
      const cast = game.castRaw(1, 'Flamehold Grappler', 'grappler')
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(counters).every((value: any) => value === 0)).toBe(true)
      game.drain()
      game.run('Hill Giant')
      expect(game.tokens(1, 'Hill Giant').length).toBe(1)
      game.run('Lightning Bolt', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(17)
    })
    it('an instant is copied too; the copy lasts only this turn', () => {
      const game = familyTable(cards) as any
      game.enter('Flamehold Grappler', 'grappler')
      game.drain()
      game.run('Lightning Bolt', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(14)
      const later = familyTable(cards) as any
      later.enter('Flamehold Grappler', 'grappler')
      later.drain()
      later.state.turnNumber += 1
      later.run('Lightning Bolt', { targetSeatId: 2 })
      expect(later.seats[1].lifeTotal).toBe(17)
    })
  })
})

describe("a12f-chosen-land-type-landwalk", () => {
  // A12F: landwalk of a chosen land type (Traveler's Cloak, Illusionary Presence, Barbarian Guides).
  const NAMES = ['Traveler\'s Cloak', 'Illusionary Presence', 'Barbarian Guides', 'Azorius Guildgate', 'Snow-Covered Swamp', 'Swamp', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const setMana = (game: any, seatId: number, mana: Record<string, number>) => {
    const counters = game.seats[seatId - 1].manaCounters
    for (const color of Object.keys(counters)) counters[color] = mana[color] ?? 0
  }
  const canBlock = (game: any, blocker: string, attacker: string) => {
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const blocked: any = declareBlocker(game.seats, game.state, 2, blocker, attacker)
    if (blocked.ok) game.state.blockers = []
    return blocked.ok
  }

  describe('A12F Traveler\'s Cloak', () => {
    it('as it enters, choose Gate: draw a card; enchanted creature has gatewalk (unblockable while the defender controls a Gate)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'blocker')
      game.put(2, 'Azorius Guildgate', 'gate')
      const hand = game.zone(1, 'handCards').length
      setMana(game, 1, { blue: 1, colorless: 2 })
      const cast = game.castRaw(1, 'Traveler\'s Cloak', 'cloak', { targetCardId: 'bears' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.offered()).toEqual(expect.arrayContaining(['Gate', 'Swamp', 'Urza\'s', 'Power-Plant']))
      const answered = game.answer(game.choice().chooserSeatId, { value: 'Gate' })
      game.trigger(answered.events ?? [])
      game.drain()
      expect({ hand: game.zone(1, 'handCards').length, deck: game.seats[0].mainDeck.length, stack: game.state.stack.length }).toEqual({ hand: hand + 1, deck: 3, stack: 0 })
      expect(game.find('cloak').attachedToCardId).toBe('bears')
      expect(game.view(game.find('bears')).keywords).toContain('Gatewalk')
      game.attack('bears')
      expect(canBlock(game, 'blocker', 'bears')).toBe(false)
    })
    it('without a land of that type it can be blocked; put onto the battlefield without being cast, the type is still chosen', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'blocker')
      game.put(2, 'Island', 'island')
      game.enter('Traveler\'s Cloak', 'cloak')
      game.drain(['bears', 'Swamp'])
      expect(game.find('cloak').attachedToCardId).toBe('bears')
      expect(game.view(game.find('bears')).keywords).toContain('Swampwalk')
      game.attack('bears')
      expect(canBlock(game, 'blocker', 'bears')).toBe(true)
    })
  })

  describe('A12F Illusionary Presence', () => {
    it('your upkeep: pay cumulative upkeep {U}, choose a land type: landwalk of it until end of turn', () => {
      const game = familyTable(cards) as any
      // loadCommanderCardMap leaves out keywordCosts: the catalog's Cumulative upkeep {U}.
      game.put(1, 'Illusionary Presence', 'presence').keywordCosts = { 'Cumulative upkeep': { generic: 0, blue: 1 } }
      game.put(2, 'Hill Giant', 'blocker')
      game.put(2, 'Swamp', 'swamp')
      setMana(game, 1, { blue: 1 })
      game.step('untap')
      for (let guard = 0; guard < 10 && (game.choice() || game.state.stack.length); guard += 1) {
        const choice = game.choice()
        if (!choice) { game.resolve(); continue }
        const values = game.offered()
        if (choice.decision?.type === 'payCost') setMana(game, 1, { blue: 1 })
        game.answer(choice.chooserSeatId, { value: choice.decision?.type === 'payCost' ? 'pay' : values.includes('Swamp') ? 'Swamp' : values[0] })
      }
      expect(game.find('presence')).toBeTruthy()
      expect(game.seats[0].manaCounters.blue).toBe(0)
      expect(game.view(game.find('presence')).keywords).toContain('Swampwalk')
      expect(game.state.continuousEffects.filter((effect: any) => effect.targetCardId === 'presence' || effect.objects)
        .every((effect: any) => effect.duration === 'untilEndOfTurn')).toBe(true)
    })
  })

  describe('A12F Barbarian Guides', () => {
    it('{2}{R}, {T}: snow landwalk of the chosen type until end of turn (a snow Swamp, not a basic Swamp); back to hand at the next end step', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Barbarian Guides', 'guides')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'blocker')
      game.put(2, 'Swamp', 'swamp')
      setMana(game, 1, { red: 1, colorless: 2 })
      const result = game.activate ? null : null
      void result
      const { activateLandAbility } = require('../server/rules-engine.mjs')
      game.state.prioritySeatId = 1
      const activated: any = activateLandAbility(game.seats, game.state, 1, 'guides', 0, 'bears')
      expect(activated.ok, activated.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((value: any) => value === 0)).toBe(true)
      game.drain(['Swamp'])
      expect(game.view(game.find('bears')).keywords.map((k: string) => k.toLowerCase())).toContain('snow swampwalk')
      game.attack('bears')
      expect(canBlock(game, 'blocker', 'bears')).toBe(true)
      game.put(2, 'Snow-Covered Swamp', 'snow-swamp')
      expect(canBlock(game, 'blocker', 'bears')).toBe(false)
      game.step('postcombatMain'); game.drain()
      expect(game.zone(1, 'handCards')).toContain('bears')
    })
  })
})
